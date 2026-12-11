#!/usr/bin/env python3
"""
Best-effort discovery of current NFL games from Polymarket's gamma API.

Lists every event in Polymarket's NFL series (series_id=12185) and appends any
games missing from data/nfl-games.yml. New entries are added WITHOUT odds
(polymarket_slug, teams, time, week are set; _win_odds fields are left absent)
so the odds fetcher can populate them next.

The /sports/nfl page only renders a handful of featured games, so discovery
uses the gamma API events endpoint instead, which lists the full slate.
Completed weeks will not appear as active events and cannot be
auto-discovered here. Treat discovery as best-effort: review added entries
before committing.

Usage:
    python3 scripts/discover-nfl-games.py [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import random
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    import yaml
except ImportError:
    print("PyYAML is required. Install with: pip install pyyaml")
    raise SystemExit(1)

try:
    from bs4 import BeautifulSoup
except ImportError:
    print("beautifulsoup4 is required. Install with: pip install beautifulsoup4")
    raise SystemExit(1)

from fetch_utils import http_get, atomic_write_text


ET = ZoneInfo("America/New_York")
SLUG_RE = re.compile(r"nfl-([a-z]+)-([a-z]+)-(\d{4}-\d{2}-\d{2})$")
SCHED_RE = re.compile(r"scheduled for (\w+ \d{1,2}) at (\d{1,2}):(\d{2})\s*(AM|PM)\s*ET", re.IGNORECASE)

# Default season bounds (used when YAML has no games yet).
DEFAULT_SEASON_START = datetime(2026, 9, 10, tzinfo=timezone.utc)
DEFAULT_SEASON_END = datetime(2027, 2, 28, tzinfo=timezone.utc)

# Polymarket slug abbreviation -> canonical team abbreviation.
# Some slugs use short forms (e.g. "la" for Rams vs "lac" for Chargers).
SLUG_ABBREV_MAP = {
    "la": "LAR",
}

# Team abbreviation -> full name (authoritative, from existing YAML).
ABBREV_TO_FULL = {
    "ARI": "Arizona Cardinals",
    "ATL": "Atlanta Falcons",
    "BAL": "Baltimore Ravens",
    "BUF": "Buffalo Bills",
    "CAR": "Carolina Panthers",
    "CHI": "Chicago Bears",
    "CIN": "Cincinnati Bengals",
    "CLE": "Cleveland Browns",
    "DAL": "Dallas Cowboys",
    "DEN": "Denver Broncos",
    "DET": "Detroit Lions",
    "GB": "Green Bay Packers",
    "HOU": "Houston Texans",
    "IND": "Indianapolis Colts",
    "JAX": "Jacksonville Jaguars",
    "KC": "Kansas City Chiefs",
    "LV": "Las Vegas Raiders",
    "LAC": "Los Angeles Chargers",
    "LAR": "Los Angeles Rams",
    "MIA": "Miami Dolphins",
    "MIN": "Minnesota Vikings",
    "NE": "New England Patriots",
    "NO": "New Orleans Saints",
    "NYG": "New York Giants",
    "NYJ": "New York Jets",
    "PHI": "Philadelphia Eagles",
    "PIT": "Pittsburgh Steelers",
    "SF": "San Francisco 49ers",
    "SEA": "Seattle Seahawks",
    "TB": "Tampa Bay Buccaneers",
    "TEN": "Tennessee Titans",
    "WAS": "Washington Commanders",
}

ROOT = Path(__file__).resolve().parent.parent
YAML_PATH = ROOT / "data" / "nfl-games.yml"
POLYPAGE_URL = "https://polymarket.com/sports/nfl"

# Polymarket gamma API: NFL series id (from /sports endpoint, sport="nfl").
NFL_SERIES_ID = "12185"
GAMMA_EVENTS_URL = "https://gamma-api.polymarket.com/events"

# Week numbers must be anchored to the real week-1 Thursday. Deriving the
# anchor from the YAML's earliest remaining game breaks once early-season
# games are removed by --replace-completed, so we use the fixed season start
# (update DEFAULT_SEASON_START each season alongside the schedule).
def first_thursday_on_or_after(dt):
    d = dt.replace(hour=0, minute=0, second=0, microsecond=0)
    while d.weekday() != 3:
        d += timedelta(days=1)
    return d


WEEK1_THURSDAY = first_thursday_on_or_after(DEFAULT_SEASON_START)


def load_yaml():
    if not YAML_PATH.exists():
        return {"games": []}
    with open(YAML_PATH, "r") as f:
        return yaml.safe_load(f) or {"games": []}


def save_yaml(doc, dry_run=False):
    rendered = yaml.safe_dump(doc, sort_keys=False, allow_unicode=True, width=1000)
    if dry_run:
        print("--- dry run: YAML would be written ---")
        print(rendered)
        return
    atomic_write_text(YAML_PATH, rendered)


def derive_season_bounds(games):
    """Derive SEASON_START/SEASON_END from existing game dates, falling back
    to defaults when the YAML is empty."""
    dates = []
    for g in games:
        iso = g.get("game_time_iso")
        if not iso:
            continue
        try:
            dates.append(datetime.fromisoformat(iso.replace("Z", "+00:00")))
        except ValueError:
            continue
    if not dates:
        return DEFAULT_SEASON_START, DEFAULT_SEASON_END
    season_start = min(dates)
    season_end = max(dates) + timedelta(days=180)  # allow ~6 months after last game
    return season_start, season_end


def abbrev_full(abbr):
    """Return (abbrev, full_name) for a team abbreviation, or (None, None)."""
    abbr = abbr.upper()
    # Resolve slug shorthand (e.g. "la" -> "LAR") before looking up full name.
    abbr = SLUG_ABBREV_MAP.get(abbr.lower(), abbr)
    full = ABBREV_TO_FULL.get(abbr)
    if not full:
        return None, None
    return abbr, full


def parse_iso(value):
    if not value:
        return None
    try:
        if value.endswith("Z"):
            value = value[:-1] + "+00:00"
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def nfl_week(game_dt, season_start):
    """Compute NFL week (1-based) from a game datetime. Week 1 = first Thursday
    on/after season_start; a game's week is the week of the Thursday on or
    before its date."""
    if game_dt is None:
        return None
    thursday = game_dt
    while thursday.weekday() != 3:
        thursday -= timedelta(days=1)
    thursday = thursday.replace(hour=0, minute=0, second=0, microsecond=0)
    season_thursday = season_start.replace(hour=0, minute=0, second=0, microsecond=0)
    if thursday < season_thursday:
        thursday = season_thursday
    return ((thursday - season_thursday).days // 7) + 1


def fetch_nfl_events(timeout=30):
    """Fetch all events in Polymarket's NFL series via the gamma API.

    Paginates with offset until a short/empty page is returned. The sports
    page HTML only lists a few featured games, while the events endpoint
    returns the full slate (~800 events per season).
    """
    events = []
    offset = 0
    while True:
        url = f"{GAMMA_EVENTS_URL}?series_id={NFL_SERIES_ID}&limit=100&offset={offset}"
        try:
            resp = http_get(url, timeout=timeout)
            page = json.loads(resp.text)
        except Exception as e:
            print(f"  gamma API error at offset {offset}: {e}")
            break
        if not page:
            break
        events.extend(page)
        offset += len(page)
        if len(page) < 100:
            break
        time.sleep(random.uniform(0.2, 0.5))
    return events


def extract_game_links(events):
    """Extract unique (away_abbr, home_abbr, date_str) tuples from event slugs."""
    found = set()
    for event in events:
        m = SLUG_RE.search(event.get("slug") or "")
        if m:
            away = m.group(1).upper()
            home = m.group(2).upper()
            date_str = m.group(3)
            found.add((away, home, date_str))
    return found


def canon_abbrev(abbr):
    """Normalize a team abbreviation (slug or API) to the canonical form."""
    abbr = (abbr or "").upper()
    return SLUG_ABBREV_MAP.get(abbr.lower(), abbr)


def parse_iso_utc(value):
    """Parse an ISO-ish timestamp to a UTC datetime, or None."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace(" ", "T").replace("+00", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def event_game_time_utc(event):
    """Scheduled game time (UTC) from an event.

    Prefers the event-level startTime ('2026-12-22T01:15:00Z'), then falls
    back to any market's gameStartTime ('2026-12-22 01:15:00+00').
    """
    dt = parse_iso_utc(event.get("startTime"))
    if dt is not None:
        return dt
    for market in event.get("markets") or []:
        dt = parse_iso_utc(market.get("gameStartTime"))
        if dt is not None:
            return dt
    return None


def event_week(event):
    """Authoritative NFL week from the event's eventWeek field, or None."""
    try:
        return int(event.get("eventWeek"))
    except (TypeError, ValueError):
        return None


def normalize_record(record):
    """'7-6-0' -> '7-6' (drop a zero tie count to match existing YAML style)."""
    if not record:
        return None
    parts = str(record).split("-")
    if len(parts) == 3 and parts[2] in ("0", "0.0"):
        return f"{parts[0]}-{parts[1]}"
    return str(record)


def event_team_info(event):
    """Map canonical team abbrev -> {record, color} from event['teams']."""
    info = {}
    for team in event.get("teams") or []:
        abbr = canon_abbrev(team.get("abbreviation"))
        if not abbr:
            continue
        info[abbr] = {
            "record": normalize_record(team.get("record")),
            "color": team.get("color"),
        }
    return info


def fetch_market_scheduled_time(slug, date_str, timeout=30):
    """Fetch Polymarket market page and extract scheduled game time -> UTC datetime."""
    url = f"https://polymarket.com/sports/nfl/{slug}"
    try:
        resp = http_get(url, timeout=timeout)
    except Exception as e:
        print(f"  market page fetch error {slug}: {e}")
        return None
    html = resp.text
    soup = BeautifulSoup(html, "lxml")
    for string in soup.stripped_strings:
        m = SCHED_RE.search(string)
        if m:
            month_day = m.group(1)
            hour = int(m.group(2))
            minute = int(m.group(3))
            ampm = m.group(4).upper()
            year = date_str.split("-")[0]
            text = f"{month_day} {year} {hour}:{minute:02d} {ampm}"
            try:
                dt = datetime.strptime(text, "%B %d %Y %I:%M %p")
            except ValueError:
                try:
                    dt = datetime.strptime(text, "%b %d %Y %I:%M %p")
                except ValueError:
                    return None
            dt = dt.replace(tzinfo=ET)
            return dt.astimezone(timezone.utc)
    return None


def main(dry_run=False, target_week=None):
    doc = load_yaml()
    games = doc.setdefault("games", [])

    # Derive season bounds from existing games (falls back to defaults).
    season_start, season_end = derive_season_bounds(games)

    # Index existing entries by slug and by (away, home, date) to avoid dupes.
    existing_slugs = {g.get("polymarket_slug") for g in games if g.get("polymarket_slug")}
    existing_keys = {
        (g.get("away"), g.get("home"), g.get("game_time_iso")) for g in games
    }

    events = fetch_nfl_events()
    if not events:
        print("  Could not fetch Polymarket events; aborting.")
        return 1

    events_by_slug = {e.get("slug"): e for e in events if e.get("slug")}
    links = extract_game_links(events)
    print(f"  Found {len(links)} unique game link(s) in Polymarket NFL series.")

    added = 0
    for away, home, date_str in sorted(links):
        slug = f"nfl-{away.lower()}-{home.lower()}-{date_str}"
        event = events_by_slug.get(slug)

        away_abbr, away_full = abbrev_full(away)
        home_abbr, home_full = abbrev_full(home)
        if not away_abbr or not home_abbr:
            print(f"  could not map {away}/{home} to full name; skipping")
            continue

        try:
            game_dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            print(f"  could not parse date {date_str}; skipping")
            continue

        if game_dt < season_start or game_dt > season_end:
            continue

        # Scheduled game time: event startTime, then market gameStartTime,
        # then (rare fallback) the market page scrape.
        sched_utc = event_game_time_utc(event) if event else None
        if sched_utc is None:
            sched_utc = fetch_market_scheduled_time(slug, date_str)
            # Rate limit between market-page fetches to be polite to Polymarket.
            time.sleep(random.uniform(0.2, 0.6))
        if sched_utc is not None:
            game_dt = sched_utc

        # Week: prefer Polymarket's authoritative eventWeek; fall back to the
        # computed Thursday-anchored week for events lacking the field.
        computed_week = (event_week(event) if event else None) or nfl_week(game_dt, WEEK1_THURSDAY)
        if target_week is not None and computed_week != target_week:
            continue

        game_time = game_dt.astimezone(ET).strftime("%b %d, %Y %-I:%M %p ET")
        game_time_iso = game_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

        game_id = f"{away.lower()}-{home.lower()}-{date_str}"

        if slug in existing_slugs:
            continue
        if (away_abbr, home_abbr, game_time_iso) in existing_keys:
            continue

        new_game = {
            "id": game_id,
            "week": computed_week,
            "away": away_abbr,
            "home": home_abbr,
            "away_full": away_full,
            "home_full": home_full,
            "away_pm_name": away_abbr,
            "home_pm_name": home_abbr,
            "game_time": game_time,
            "game_time_iso": game_time_iso,
            "url": f"https://polymarket.com/sports/nfl/{slug}",
            "polymarket_slug": slug,
        }

        # Enrich with team records/colors when the event exposes them.
        if event:
            team_info = event_team_info(event)
            for side, abbr in (("away", away_abbr), ("home", home_abbr)):
                info = team_info.get(abbr) or {}
                if info.get("record"):
                    new_game[f"{side}_record"] = info["record"]
                if info.get("color"):
                    new_game[f"{side}_color"] = info["color"]

        games.append(new_game)
        existing_slugs.add(slug)
        existing_keys.add((away_abbr, home_abbr, game_time_iso))
        added += 1
        print(f"  + {away_abbr} @ {home_abbr} ({date_str}) week {computed_week} -> {slug}")

    print(f"\nScanned Polymarket NFL series; added {added} new game(s).")
    save_yaml(doc, dry_run=dry_run)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Discover missing NFL games from Polymarket and add to data/nfl-games.yml.")
    parser.add_argument("--dry-run", action="store_true", help="Preview changes without writing YAML")
    parser.add_argument("--week", type=int, help="Only add games whose NFL week equals this number (uses Polymarket eventWeek when available).")
    args = parser.parse_args()
    raise SystemExit(main(dry_run=args.dry_run, target_week=args.week))
