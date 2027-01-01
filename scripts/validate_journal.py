#!/usr/bin/env python3
"""
Validate journal.json entries before publishing.
Checks:
- Each entry has tags
- Each entry has a video (iframe embed)
- No duplicate titles across journal.json and markdown files
"""
import argparse
import json
import re
import sys
from pathlib import Path

JOURNAL_PATH = Path("json/journal.json")
ARTICLE_SOURCE_DIRS = [
    Path("article"),
    Path("article/posts"),
    Path("article/docs"),
    Path("article/archive/posts"),
]
EXCLUDED_DIRS = {Path("article/draft")}

CATEGORIES = {"economy", "policy", "trade", "society", "dispatches"}
DATE_RE = re.compile(r"^\d{2}/\d{2}/\d{2}$")
TIME_RE = re.compile(r"^(\d{1,2}:\d{2} (AM|PM)|\d{1,2}:\d{2})$")
TAG_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
EMOJI_RE = re.compile(r"^[\U0001F1E0-\U0001F1FF\U0001F300-\U0001FAFF\U00002600-\U000027BF]")

def load_journal():
    with open(JOURNAL_PATH) as f:
        return json.load(f)

def extract_frontmatter_tags(filepath):
    """Extract tags from markdown frontmatter."""
    data = read_markdown_frontmatter(filepath)
    tags = data.get("tags", [])
    if isinstance(tags, list):
        return [str(tag).strip() for tag in tags if str(tag).strip()]
    if isinstance(tags, str):
        return [part.strip().strip("'\"") for part in tags.strip("[]").split(",") if part.strip()]
    return []


def read_markdown_frontmatter(filepath):
    try:
        with open(filepath) as f:
            content = f.read()
    except Exception:
        return {}
    match = re.match(r'^---\n(.*?)\n---', content, re.DOTALL)
    if not match:
        return {}
    fm = match.group(1)
    data = {}
    title_match = re.search(r'^title:\s*"?([^"\n]+)"?', fm, re.MULTILINE)
    if title_match:
        data["title"] = title_match.group(1).strip()
    tags_match = re.search(r'tags:\s*(\[.*?\])', fm, re.DOTALL)
    if tags_match:
        data["tags"] = re.findall(r'"([^"]+)"', tags_match.group(1))
    return data

def iter_article_markdown_files():
    files = []
    for directory in ARTICLE_SOURCE_DIRS:
        if not directory.exists():
            continue
        for md_file in directory.glob("*.md"):
            if any(part in EXCLUDED_DIRS for part in [md_file.parent, *md_file.parents]):
                continue
            rel = md_file
            if any(str(rel).startswith(str(excluded) + '/') or str(rel) == str(excluded) for excluded in EXCLUDED_DIRS):
                continue
            files.append(md_file)
    # de-dupe while preserving order
    seen = set()
    out = []
    for f in files:
        key = str(f)
        if key in seen:
            continue
        seen.add(key)
        out.append(f)
    return out


def markdown_title(md_file):
    try:
        content = md_file.read_text()
    except Exception:
        return ''
    meta = read_markdown_frontmatter(md_file)
    title = str(meta.get('title', '')).strip()
    if title:
        return title
    match = re.search(r'^#\s+(.+)$', content, re.MULTILINE)
    if match:
        return match.group(1).strip()
    return ''


def check_duplicate_titles(journal_data):
    """Check for duplicate titles in journal.json and markdown files."""
    all_titles = {}
    duplicates = []

    # Check journal.json
    for day in journal_data:
        for entry in day['entries']:
            title = entry.get('title', '').strip()
            if title:
                key = title.lower()
                if key in all_titles:
                    duplicates.append({
                        'title': title,
                        'locations': [all_titles[key], f"journal.json ({day['date']})"]
                    })
                else:
                    all_titles[key] = f"journal.json ({day['date']})"

    # Check markdown files (same published source surface as build-article-index.js)
    for md_file in iter_article_markdown_files():
        title = markdown_title(md_file).strip()
        if not title:
            continue
        key = title.lower()
        location = str(md_file)
        if key in all_titles:
            duplicates.append({
                'title': title,
                'locations': [all_titles[key], location]
            })
        else:
            all_titles[key] = location

    return duplicates

def validate_entries(journal_data):
    """Validate each entry has tags, video, and structure."""
    errors = []
    warnings = []

    for day_idx, day in enumerate(journal_data):
        date = day.get('date', '')
        if not DATE_RE.match(date):
            errors.append(f"day {day_idx}: Invalid date format '{date}' (expected MM/DD/YY)")

        for entry_idx, entry in enumerate(day['entries']):
            title = entry.get('title', '').strip()
            loc = f"{date} entry {entry_idx}"

            # Emoji prefix in title
            if not EMOJI_RE.match(title):
                warnings.append(f"{loc}: Title missing emoji prefix - '{title}'")

            # Tags
            tags = entry.get('tags', [])
            if not tags and 'file' in entry:
                md_tags = extract_frontmatter_tags(entry['file'])
                if md_tags:
                    tags = md_tags
            if not tags:
                errors.append(f"{loc}: Missing tags - '{title}'")
            else:
                # Tags are the classification (entries no longer carry a type); cap at six.
                if len(tags) > 6:
                    errors.append(f"{loc}: Too many tags ({len(tags)}) - '{title}'")
                for t in tags:
                    if not TAG_RE.match(str(t)):
                        warnings.append(f"{loc}: Invalid tag '{t}' - '{title}'")

            # Category/subcategory
            cat = entry.get('category')
            if cat is not None and cat not in CATEGORIES:
                errors.append(f"{loc}: Invalid category '{cat}' - '{title}'")

            # Time format
            time = entry.get('time')
            if time is not None and not TIME_RE.match(str(time)):
                warnings.append(f"{loc}: Invalid time '{time}' - '{title}'")

            # File exists / required
            if 'file' in entry:
                if not Path(entry['file']).exists():
                    errors.append(f"{loc}: Missing file '{entry['file']}' - '{title}'")
            else:
                warnings.append(f"{loc}: Entry is not file-backed (missing 'file') - '{title}'")

            # Video embed
            content = entry.get('content', '')
            has_video = any(marker in content for marker in ('iframe', '<video', 'youtube.com/', 'youtu.be/', 'vimeo.com/', 'embed/'))
            if not has_video and not entry.get('file'):
                warnings.append(f"{loc}: Missing video embed - '{title}'")

            # File-backed entries keep their prose/links in the markdown
            # file, so scan it alongside the entry content below.
            scan_content = content
            if 'file' in entry:
                try:
                    scan_content += '\n' + Path(entry['file']).read_text()
                except Exception:
                    pass

            # Em dash check
            blob = (title + ' ' + scan_content)
            if '—' in blob:
                warnings.append(f"{loc}: Em dash found in prose - '{title}'")

            # External link attributes (once per entry, not once per link,
            # to keep the warning list readable).
            warned_target = warned_rel = False
            for m in re.finditer(r'<a\s+[^>]*href="(https?://[^"]+)"[^>]*>', scan_content):
                tag = m.group(0)
                if not warned_target and "target='_blank'" not in tag and 'target="_blank"' not in tag:
                    warnings.append(f"{loc}: External link missing target=_blank - '{title}'")
                    warned_target = True
                if not warned_rel and "rel='noopener noreferrer'" not in tag and 'rel="noopener noreferrer"' not in tag:
                    warnings.append(f"{loc}: External link missing rel=noopener - '{title}'")
                    warned_rel = True

            # Previous entry reference for update entries
            # File-backed entries keep their prose in the markdown file, so
            # check that content too or every file-backed update warns.
            ref_content = content
            if 'file' in entry:
                try:
                    ref_content += '\n' + Path(entry['file']).read_text()
                except Exception:
                    pass
            low = title.lower()
            if 'update' in low or 'follow' in low:
                if not any(ref in ref_content for ref in ('journal.html#', 'index.html#', '/#', 'article.html?slug=')):
                    warnings.append(f"{loc}: Update entry missing previous-entry reference - '{title}'")

    return errors, warnings

ENTRY_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T12:00:00Z$")
FINANCIALS_PATHS = [
    Path("json/financials-data.json"),
    Path("json/financials-prediction-markets.json"),
]


def parse_entry_frontmatter(text):
    match = re.match(r"^---\r?\n(.*?)\r?\n---\r?\n?", text, re.DOTALL)
    if not match:
        return {}, text
    data = {}
    for line in match.group(1).splitlines():
        if not line.strip() or line.lstrip().startswith("#") or ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip()
        value = value.strip()
        if value.startswith("[") and value.endswith("]"):
            data[key] = [
                quoted or single
                for quoted, single in re.findall(r'"([^"]*)"|\'([^\']*)\'', value)
            ]
        elif (value.startswith('"') and value.endswith('"')) or (
            value.startswith("'") and value.endswith("'")
        ):
            data[key] = value[1:-1]
        else:
            data[key] = value
    return data, text[match.end() :]


def normalize_entry_title(title):
    return EMOJI_RE.sub("", title.strip()).lower()


def entry_indicator_exists(name):
    pattern = re.compile(r'"name"\s*:\s*"' + re.escape(name) + r'"')
    return any(pattern.search(path.read_text()) for path in FINANCIALS_PATHS if path.exists())


def entry_section(body, heading):
    pattern = re.compile(
        rf"^###\s+{re.escape(heading)}\s*$(.*?)(?=^###\s+|\Z)", re.MULTILINE | re.DOTALL
    )
    match = pattern.search(body)
    return match.group(1).strip() if match else None


def entry_bullets(section):
    return [
        re.sub(r"^\s*[-*]\s+", "", line).strip()
        for line in section.splitlines()
        if re.match(r"^\s*[-*]\s+", line)
    ]


def entry_non_source_links(body):
    body = re.sub(r"\[Source\]\([^)]*\)", "", body)
    return [url for _, url in re.findall(r"\[([^\]]*)\]\((https?://[^)\s]+)\)", body)]


def check_entry(path, journal_entries):
    errors = []
    warnings = []
    text = Path(path).read_text()
    meta, body = parse_entry_frontmatter(text)

    if not body.strip():
        return ["empty body"], warnings

    summary = meta.get("summary", "")
    if not summary:
        errors.append("missing summary")
    elif len(summary) > 200:
        errors.append(f"summary is {len(summary)} chars (max 200)")

    tags = meta.get("tags", [])
    if not isinstance(tags, list) or not 1 <= len(tags) <= 5:
        errors.append("tags must be 1-5 entries")
    else:
        for tag in tags:
            if not TAG_RE.match(str(tag)):
                errors.append(f"invalid tag '{tag}' (expected lowercase kebab-case)")

    category = meta.get("category", "")
    if category not in CATEGORIES:
        errors.append(f"invalid category '{category}'")

    date = meta.get("date", "")
    if not ENTRY_DATE_RE.match(date):
        errors.append("date must be YYYY-MM-DDTH12:00:00Z")
    filename_date = re.match(r"^(\d{4}-\d{2}-\d{2})-", Path(path).name)
    if not filename_date or filename_date.group(1) != date[:10]:
        errors.append("filename date does not match frontmatter date")

    iframes = re.findall(r"<iframe\b[^>]*>", body, flags=re.IGNORECASE)
    if len(iframes) > 1:
        errors.append("more than one video iframe")
    if iframes:
        iframe = iframes[0]
        src = re.search(r'src="([^"]+)"', iframe)
        title = re.search(r'title="([^"]*)"', iframe)
        if not src or not re.match(
            r"https://(www\.)?youtube\.com/embed/[A-Za-z0-9_-]+|https://player\.vimeo\.com/video/\d+",
            src.group(1),
        ):
            errors.append("video iframe is not a YouTube/Vimeo embed")
        if not title or not title.group(1).strip():
            errors.append("video iframe is missing a title")
    else:
        note = meta.get("note_video", "")
        if not note or not re.search(r"no video", note, re.IGNORECASE):
            errors.append("no video iframe and no note_video explaining why")

    numbers = entry_section(body, "Numbers to watch:")
    companies = entry_section(body, "Companies to watch:")
    headings = re.findall(r"^###\s+(.+?)\s*$", body, flags=re.MULTILINE)
    for heading in headings:
        if heading not in {"Numbers to watch:", "Companies to watch:"}:
            errors.append(f"unexpected heading '{heading}'")

    if numbers is not None:
        bullets = entry_bullets(numbers)
        if not 1 <= len(bullets) <= 3:
            errors.append("Numbers to watch must have 1-3 bullets")
        for bullet in bullets:
            links = re.findall(r"\[([^\]]*)\]\(([^)]+)\)", bullet)
            if len(links) != 1 or not links[0][1].startswith("financials.html?indicator="):
                errors.append(f"Numbers bullet needs exactly one indicator deep link: {bullet[:80]}")
        charts = re.findall(r"\{\{chart:([^}]+)\}\}", numbers)
        if len(charts) != len(bullets):
            errors.append("chart embed count must match Numbers bullet count")
        for name in charts:
            if not entry_indicator_exists(name):
                errors.append(f"chart indicator not found in financials JSONs: {name}")
    else:
        note = meta.get("note_numbers", "")
        if not note or not re.search(r"no numbers|no exact|no indicator", note, re.IGNORECASE):
            errors.append("no Numbers section and no note_numbers explaining why")

    if companies is not None:
        bullets = entry_bullets(companies)
        if not 2 <= len(bullets) <= 3:
            errors.append("Companies to watch must have 2-3 tickers")
        tickers = []
        for bullet in bullets:
            match = re.fullmatch(
                r"\[([A-Z][A-Z0-9.-]{0,9})\]\(https://www\.perplexity\.ai/finance/\1\)",
                bullet,
            )
            if not match:
                errors.append(f"Companies bullet must be a bare Perplexity ticker link: {bullet[:80]}")
            else:
                tickers.append(match.group(1))
        if len(set(tickers)) != len(tickers):
            errors.append("Companies to watch contains duplicate tickers")
    else:
        note = meta.get("note_companies", "")
        if not note or not re.search(r"no companies|fewer than 2|less than 2", note, re.IGNORECASE):
            errors.append("no Companies section and no note_companies explaining why")

    if re.search(r"<a\b|target\s*=|rel\s*=", body, flags=re.IGNORECASE):
        errors.append("raw anchors or target/rel attributes are not allowed")
    stripped = re.sub(r"<iframe\b.*?</iframe>", "", body, flags=re.IGNORECASE | re.DOTALL)
    if re.search(r"<[^>]+>", stripped):
        errors.append("HTML other than the video iframe is not allowed")
    if "—" in body:
        errors.append("em dash found in prose")

    source_matches = list(re.finditer(r"^\[Source\]\(https?://[^)\s]+\)\s*$", body, re.MULTILINE))
    if len(source_matches) != 1:
        errors.append("expected exactly one final [Source](url) link")
    else:
        source = source_matches[0]
        if body[source.end() :].strip():
            errors.append("content follows the source link")
        positions = []
        if iframes:
            positions.append(body.find(iframes[0]))
        if numbers is not None:
            positions.append(body.find("### Numbers to watch:"))
        if companies is not None:
            positions.append(body.find("### Companies to watch:"))
        positions.append(source.start())
        if positions != sorted(positions):
            errors.append("body order is not prose, video, Numbers, Companies, source")

    if not entry_non_source_links(body) and not re.search(
        r"no links", meta.get("note_links", ""), re.IGNORECASE
    ):
        errors.append("no non-source reader link and no note_links explaining why")

    words = re.sub(r"<iframe\b.*?</iframe>", "", body, flags=re.IGNORECASE | re.DOTALL)
    words = re.sub(r"^\[Source\]\(https?://[^)\s]+\)\s*$", "", words, flags=re.MULTILINE)
    words = re.sub(
        r"^### (?:Numbers to watch|Companies to watch):.*?(?=^###\s+|\Z)",
        "",
        words,
        flags=re.MULTILINE | re.DOTALL,
    )
    words = re.sub(r"\{\{chart:[^}]*\}\}", "", words)
    words = re.sub(r"^#{1,6}\s.*$", "", words, flags=re.MULTILINE)
    word_count = len(re.findall(r"\S+", words))
    if word_count > 200:
        errors.append(f"prose is {word_count} words (hard cap 200)")
    elif word_count < 100:
        warnings.append(f"prose is {word_count} words (target 100-180)")

    if journal_entries is not None:
        entry = next(
            (
                item
                for item in journal_entries
                if Path(item.get("file", "")).resolve() == Path(path).resolve()
            ),
            None,
        )
        if entry is None:
            errors.append("file is not in json/journal.json")
        else:
            title = entry.get("title", "")
            if not title:
                errors.append("journal entry has no title")
            elif any(
                other is not entry
                and normalize_entry_title(other.get("title", "")) == normalize_entry_title(title)
                for other in journal_entries
            ):
                errors.append(f"duplicate title: {title}")
            if set(entry.get("tags", [])) != set(tags):
                errors.append("journal.json tags do not match frontmatter tags")
            if entry.get("category") != category:
                errors.append("journal.json category does not match frontmatter category")

    return errors, warnings


def entry_main(files, journal_path):
    journal_entries = None
    journal_file = Path(journal_path)
    if journal_file.exists():
        data = json.loads(journal_file.read_text())
        journal_entries = [entry for day in data for entry in day.get("entries", [])]

    passed = 0
    failed = 0
    for file in files:
        errors, warnings = check_entry(file, journal_entries)
        if errors:
            failed += 1
            print(f"FAIL {file}")
            for error in errors:
                print(f"  - {error}")
        else:
            passed += 1
            print(f"PASS {file}")
        for warning in warnings:
            print(f"  ! {warning}")

    print(f"\n{passed} passed, {failed} failed")
    sys.exit(1 if failed else 0)


def main():
    print("Validating journal.json...")
    journal = load_journal()

    # Check duplicates
    duplicates = check_duplicate_titles(journal)
    if duplicates:
        print("\n❌ DUPLICATE TITLES FOUND:")
        for dup in duplicates:
            print(f"  Title: {dup['title']}")
            for loc in dup['locations']:
                print(f"    - {loc}")
        print()
    else:
        print("✅ No duplicate titles found")

    # Validate entries
    errors, warnings = validate_entries(journal)

    if errors:
        print(f"\n❌ ERRORS ({len(errors)}):")
        for err in errors:
            print(f"  {err}")
    else:
        print("✅ All entries have tags")

    if warnings:
        print(f"\n⚠️  WARNINGS ({len(warnings)}):")
        for warn in warnings:
            print(f"  {warn}")
    else:
        print("✅ All entries have video embeds")

    # Summary
    total_entries = sum(len(d['entries']) for d in journal)
    entries_with_tags = sum(1 for d in journal for e in d['entries'] if e.get('tags'))
    entries_with_video = sum(1 for d in journal for e in d['entries'] if 'iframe' in e.get('content', ''))
    
    print(f"\n📊 SUMMARY:")
    print(f"  Total entries: {total_entries}")
    print(f"  With tags: {entries_with_tags} ({entries_with_tags/total_entries*100:.0f}%)")
    print(f"  With video: {entries_with_video} ({entries_with_video/total_entries*100:.0f}%)")

    # Exit with error code if errors found
    if errors:
        sys.exit(1)
    sys.exit(0)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--entry", nargs="+")
    parser.add_argument("--journal", default="json/journal.json")
    args = parser.parse_args()
    if args.entry:
        entry_main(args.entry, args.journal)
    else:
        main()
