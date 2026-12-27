#!/usr/bin/env python3
"""Sync the songs of a YouTube Music playlist in json/media.json.

Uses yt-dlp to read the playlist's current track list and writes it back to the
matching media entry. Curated song strings (custom artist names or formatting)
are preserved when their title matches a playlist track, and new tracks are
added in playlist order. Tracks missing from the playlist are removed.

Example:
    python3 scripts/fetch_playlist_songs.py \
        --url "https://music.youtube.com/playlist?list=..." \
        --slug xmas

Requires yt-dlp (2026.12.12 or newer):
    python3 -m pip install yt-dlp==2026.12.12
"""
import argparse
import datetime
import json
import logging
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
YT_DLP_VERSION = "2026.12.12"

logging.basicConfig(level=logging.INFO, format="%(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def normalize(text):
    """Case/accent/whitespace-insensitive key for matching titles and artists."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(char for char in text if not unicodedata.combining(char))
    return re.sub(r"\s+", " ", text).casefold().strip()


def split_song(song):
    """Return (title, artist) from a media.json song string or object."""
    if isinstance(song, dict):
        return song.get("title") or "", song.get("artist") or ""
    separator = song.rfind(" - ")
    if separator == -1:
        return song, ""
    return song[:separator], song[separator + 3 :]


def clean_artist(uploader):
    """Strip YouTube auto-generated channel suffixes from an uploader name."""
    artist = (uploader or "").strip()
    artist = re.sub(r"\s*-\s*(Topic|Official)\s*$", "", artist, flags=re.IGNORECASE)
    return artist.strip()


def playlist_entries(dump):
    """Build (title, artist) pairs from yt-dlp JSON output, in playlist order."""
    entries = []
    seen_ids = set()
    for line in dump.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue
        if item.get("_type") == "playlist" or not item.get("id"):
            continue
        if item["id"] in seen_ids:
            continue
        seen_ids.add(item["id"])

        title = (item.get("title") or "").strip()
        if not title:
            continue

        artist = (item.get("artist") or "").strip()
        # Comma-separated artist metadata is often messy; fall back to the
        # channel/uploader name, which is cleaner for those tracks.
        if "," in artist or ";" in artist:
            artist = clean_artist(item.get("uploader"))
        if not artist:
            artist = clean_artist(item.get("uploader"))

        # Some videos prefix the artist to the title (e.g.
        # "Alanis Morissette - Ave Maria"); strip that duplicate prefix.
        if artist:
            prefix = artist + " - "
            if title.casefold().startswith(prefix.casefold()):
                title = title[len(prefix) :].strip()

        entries.append({"title": title, "artist": artist, "id": item["id"]})
    return entries


def find_match(curated_title, curated_artist, entries):
    """Return (index, kind) of the playlist entry for a curated song, or None.

    kind is 'exact' when title and artist both match, 'title' when only the
    (unique) title matches and the curated artist spelling is preserved.
    """
    title_key = normalize(curated_title)
    artist_key = normalize(curated_artist)

    for index, entry in enumerate(entries):
        if normalize(entry["title"]) == title_key and normalize(entry["artist"]) == artist_key:
            return index, "exact"

    same_title = [
        index for index, entry in enumerate(entries) if normalize(entry["title"]) == title_key
    ]
    if len(same_title) == 1:
        # Curated artist differs (e.g. a live recording or uploader channel),
        # but the title is unambiguous, so keep the curated spelling.
        return same_title[0], "title"

    return None


def format_song(entry):
    if entry["artist"]:
        return f"{entry['title']} - {entry['artist']}"
    return entry["title"]


def version_key(version):
    match = re.fullmatch(r"(\d{8})([a-z])", version or "")
    if not match:
        return ("00000000", "a")
    return (match.group(1), match.group(2))


def next_version(current):
    """Increment a date+letter cache version such as 20261224e."""
    match = re.fullmatch(r"(\d{8})([a-z])", current or "")
    if not match:
        return datetime.date.today().strftime("%Y%m%d") + "a"
    day, letter = match.group(1), match.group(2)
    if letter == "z":
        following = datetime.datetime.strptime(day, "%Y%m%d").date() + datetime.timedelta(days=1)
        return following.strftime("%Y%m%d") + "a"
    return day + chr(ord(letter) + 1)


def bump_media_version(root):
    """Bump MEDIA_DATA_VERSION and the media.html script URL together."""
    media_js = root / "js" / "media.js"
    media_html = root / "media.html"

    js_text = media_js.read_text(encoding="utf-8")
    html_text = media_html.read_text(encoding="utf-8")

    versions = re.findall(r"MEDIA_DATA_VERSION\s*=\s*'([^']+)'", js_text)
    versions += re.findall(r"js/media\.js\?v=([^'\"\s]+)", html_text)
    current = max(versions, key=version_key) if versions else ""
    updated = next_version(current)

    js_text, count_js = re.subn(
        r"(MEDIA_DATA_VERSION\s*=\s*')[^']+(')", rf"\g<1>{updated}\g<2>", js_text
    )
    html_text, count_html = re.subn(
        r"(js/media\.js\?v=)[^'\"\s]+", rf"\g<1>{updated}", html_text
    )
    if count_js != 1 or count_html != 2:
        logger.error("Could not locate media version strings (js=%d, html=%d)", count_js, count_html)
        return None

    media_js.write_text(js_text, encoding="utf-8")
    media_html.write_text(html_text, encoding="utf-8")
    logger.info("Bumped media cache version %s -> %s", current or "(none)", updated)
    return updated


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", required=True, help="YouTube Music playlist URL")
    parser.add_argument("--slug", required=True, help="slug of the playlist entry in json/media.json")
    parser.add_argument("--root", type=Path, default=ROOT, help="repository root (default: auto-detected)")
    parser.add_argument("--dry-run", action="store_true", help="report changes without writing")
    parser.add_argument("--yt-dlp", default="yt-dlp", help="path to the yt-dlp executable")
    parser.add_argument("--cookies", help="path to a Netscape-format cookies file for yt-dlp")
    args = parser.parse_args()

    root = args.root.resolve()
    media_json = root / "json" / "media.json"
    if not media_json.exists():
        logger.error("Not found: %s", media_json)
        return 1

    yt_dlp = args.yt_dlp
    if shutil.which(yt_dlp) is None and not Path(yt_dlp).is_file():
        logger.error("yt-dlp not found: %s", yt_dlp)
        logger.error("Install it with: python3 -m pip install yt-dlp==%s", YT_DLP_VERSION)
        return 1

    logger.info("Fetching playlist: %s", args.url)
    yt_dlp_args = [
        yt_dlp,
        "--ignore-errors",
        "--no-warnings",
        "--skip-download",
        "--dump-json",
    ]
    if args.cookies:
        yt_dlp_args += ["--cookies", args.cookies]
    yt_dlp_args.append(args.url)
    result = subprocess.run(
        yt_dlp_args,
        capture_output=True,
        text=True,
    )
    if result.returncode not in (0, 1):
        logger.error("yt-dlp failed (exit %d): %s", result.returncode, result.stderr.strip()[:500])
        return 1

    entries = playlist_entries(result.stdout)
    if not entries:
        logger.error("No tracks returned from playlist: %s", result.stderr.strip()[:500])
        return 1
    if result.returncode == 1:
        logger.warning("yt-dlp reported unavailable or failed tracks; continuing with %d", len(entries))

    data = json.loads(media_json.read_text(encoding="utf-8"))
    item = next((entry for entry in data if entry.get("slug") == args.slug), None)
    if item is None:
        logger.error("No media.json entry with slug %r", args.slug)
        return 1
    if item.get("mediaType") != "playlist":
        logger.error("media.json entry %r is not a playlist", args.slug)
        return 1

    previous_songs = item.get("songs") or []
    entry_for_curated = [None] * len(entries)
    match_kind = [None] * len(entries)
    unmatched_curated = []

    for curated_index, song in enumerate(previous_songs):
        title, artist = split_song(song)
        found = find_match(title, artist, entries)
        if found is None:
            unmatched_curated.append(song)
        else:
            entry_index, kind = found
            if entry_for_curated[entry_index] is None:
                entry_for_curated[entry_index] = curated_index
                match_kind[entry_index] = kind

    kept_indices = {index for index in entry_for_curated if index is not None}
    new_songs = []
    added = []
    kept_notes = []
    for entry_index, entry in enumerate(entries):
        curated_index = entry_for_curated[entry_index]
        derived = format_song(entry)
        if curated_index is None:
            new_songs.append(derived)
            added.append(derived)
        else:
            curated = previous_songs[curated_index]
            new_songs.append(curated)
            if match_kind[entry_index] == "title" or curated != derived:
                kept_notes.append((curated, derived))

    removed = [
        song for curated_index, song in enumerate(previous_songs) if curated_index not in kept_indices
    ]
    order_changed = [normalize(split_song(song)[0]) for song in new_songs] != [
        normalize(split_song(song)[0]) for song in previous_songs
    ]

    logger.info("Playlist %s: %d tracks", args.slug, len(entries))
    logger.info(
        "Songs: %d kept, %d added, %d removed",
        len(kept_indices),
        len(added),
        len(removed),
    )
    for song in added:
        logger.info("  + %s", song)
    for song in removed:
        logger.info("  - %s", song)
    for curated, derived in kept_notes:
        logger.info("  ~ kept curated: %s (playlist: %s)", curated, derived)

    if new_songs == previous_songs:
        logger.info("No song changes; media.json left unchanged")
        return 0

    if args.dry_run:
        logger.info("Dry run: would update %s and bump the media cache version", media_json)
        return 0

    item = next(entry for entry in data if entry.get("slug") == args.slug)
    item["songs"] = new_songs
    media_json.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    logger.info("Updated %s", media_json)

    if bump_media_version(root):
        logger.info("Updated js/media.js and media.html cache versions")
    else:
        logger.error("Songs were written, but the media cache version could not be bumped")
        return 1

    if order_changed:
        logger.info("Song order now follows the playlist")
    return 0


if __name__ == "__main__":
    sys.exit(main())