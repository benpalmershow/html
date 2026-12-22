#!/usr/bin/env python3
"""
Fetch Conference Board Consumer Confidence Index from press releases and update
the "consumer-confidence" indicator (agency == "Conference Board") in
json/financials-data.json.

The Conference Board publishes press releases on the last Tuesday of each month
at 10:00 AM ET. The press release URL pattern uses an "edition" parameter
with the release date in YYYYMMDD format.

Usage:
    python3 scripts/fetch_consumer_confidence.py            # fetch and update
    python3 scripts/fetch_consumer_confidence.py --dry-run  # preview changes
"""
from fetch_utils import MONTH_MAP_TITLE, atomic_write_json, find_indicator, http_get_text, load_json, set_monthly_value
import argparse
import json
import logging
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

BASE_URL = "https://www.conference-board.org/topics/consumer-confidence/"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def generate_recent_edition_dates(max_lookback_days=60):
    """Generate recent edition dates (YYYYMMDD) for the last Tuesday of each month."""
    now = datetime.now(timezone.utc)
    dates = []
    for i in range(max_lookback_days):
        d = now - timedelta(days=i)
        # Check if it's a Tuesday (weekday 1)
        if d.weekday() == 1:  # Tuesday
            dates.append(d.strftime("%Y%m%d"))
    return dates


def fetch_press_release(edition_date):
    """Fetch a press release page for a given edition date."""
    url = f"{BASE_URL}?edition={edition_date}"
    try:
        resp = http_get_text(url)
        return resp
    except Exception as e:
        logger.debug("Failed to fetch %s: %s", url, e)
        return None


def clean_html(html):
    """Clean up HTML entities and tags for easier matching."""
    cleaned = html
    cleaned = re.sub(r'<sup>&reg;</sup>', '®', cleaned)
    cleaned = re.sub(r'&mdash;', '—', cleaned)
    cleaned = re.sub(r'&rsquo;', "'", cleaned)
    cleaned = re.sub(r'&lsquo;', "'", cleaned)
    cleaned = re.sub(r'&ldquo;', '"', cleaned)
    cleaned = re.sub(r'&rdquo;', '"', cleaned)
    cleaned = re.sub(r'&nbsp;', ' ', cleaned)
    cleaned = re.sub(r'<[^>]+>', '', cleaned)  # strip remaining tags
    return cleaned


def parse_press_release(html):
    """Parse the Consumer Confidence Index value and month from press release HTML."""
    # The press release contains text like:
    # "The Conference Board Consumer Confidence Index® rose by 11.4 points to 103.3 (1985=100) in November, up from 91.9 in October."
    cleaned = clean_html(html)

    # Verbs vary across releases ("rose/fell/increased/decreased/declined/...").
    pattern = (
        r'Consumer Confidence Index.{0,120}?'
        r'(?:rose|fell|increased|decreased|declined|dropped|slipped|edged|ticked|climbed|jumped|plunged|retreated|improved|worsened)'
        r'(?:\s+\w+)?\s+by\s+[\d.]+\s+points?\s+to\s+([\d.]+)\s+\(1985=100\)\s+in\s+(\w+)'
    )
    match = re.search(pattern, cleaned, re.IGNORECASE | re.DOTALL)
    if match:
        value = match.group(1)
        month_name = match.group(2)
        month = MONTH_MAP_TITLE.get(month_name)
        if month:
            return month, value

    return None, None


def parse_prior_month(html):
    """Parse the prior-month reference, e.g. 'up from 91.9 in October'.

    The Conference Board revises the prior month's index in each new release,
    so this lets us backfill corrections the headline-only parse would miss.
    """
    cleaned = clean_html(html)
    match = re.search(
        r'Consumer Confidence Index.{0,600}?(?:up|down) from ([\d.]+) in (\w+)',
        cleaned, re.IGNORECASE | re.DOTALL,
    )
    if match:
        month = MONTH_MAP_TITLE.get(match.group(2))
        if month:
            return month, match.group(1)
    return None, None


PRESS_URLS = [
    "https://www.conference-board.org/topics/consumer-confidence/press/us-consumer-confidence",
    "https://www.conference-board.org/press/us-consumer-confidence",
]


def parse_release_date(html):
    """Parse the release date from the press page (e.g. 'Tuesday, December 22, 2026')."""
    cleaned = clean_html(html)
    m = re.search(
        r'(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+'
        r'(January|February|March|April|May|June|July|August|September|October|November|December)'
        r'\s+(\d{1,2}),\s+(20\d{2})',
        cleaned,
    )
    if not m:
        return None
    month_name, day, year = m.group(1), m.group(2), m.group(3)
    return datetime.strptime(f"{month_name} {day} {year}", "%B %d %Y").replace(tzinfo=timezone.utc)


def fetch_latest():
    """Fetch the latest available press release data."""
    # Prefer the stable press URL (current release) over edition-dated topic pages,
    # which may no longer contain the release body.
    for url in PRESS_URLS:
        try:
            logger.info("Trying press URL %s", url)
            html = http_get_text(url)
        except Exception as e:
            logger.debug("Failed to fetch %s: %s", url, e)
            continue

        month, value = parse_press_release(html)
        if not (month and value):
            continue

        release_dt = parse_release_date(html)
        now = datetime.now(timezone.utc)
        if release_dt is None:
            release_dt = now
        year = str(release_dt.year)
        # If the reported month is ahead of the release month (rare), it's prior year.
        if MONTH_MAP_TITLE.get(month) and release_dt.month == 1 and month == "december":
            year = str(release_dt.year - 1)
        edition = release_dt.strftime("%Y%m%d")
        prev_month, prev_value = parse_prior_month(html)
        logger.info("Found data: %s %s = %s (prior: %s = %s)", year, month, value, prev_month, prev_value)
        return year, month, value, edition, prev_month, prev_value

    # Fallback: legacy edition-dated URLs.
    edition_dates = generate_recent_edition_dates()
    for edition in edition_dates:
        logger.info("Trying edition %s", edition)
        html = fetch_press_release(edition)
        if not html:
            continue

        month, value = parse_press_release(html)
        if month and value:
            year = edition[:4]
            prev_month, prev_value = parse_prior_month(html)
            logger.info("Found data: %s %s = %s (prior: %s = %s)", year, month, value, prev_month, prev_value)
            return year, month, value, edition, prev_month, prev_value

    return None, None, None, None, None, None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    year, month, value, edition, prev_month, prev_value = fetch_latest()
    if not (year and month and value):
        logger.error("No Consumer Confidence data found in recent press releases")
        sys.exit(1)

    if args.dry_run:
        print(json.dumps({year: {month: value}}, indent=2))
        return

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "consumer-confidence", "Conference Board")
    if indicator is None:
        logger.error("consumer-confidence (Conference Board) indicator not found")
        sys.exit(1)

    changed = False
    if set_monthly_value(indicator, year, month, value):
        logger.info("Set %s %s = %s", year, month, value)
        changed = True

    # Backfill the prior month: each release restates it ("up from 91.9 in
    # October"), which can revise the value captured by that month's own release.
    if prev_month and prev_value:
        prev_year = int(year)
        if month == "january" and prev_month == "december":
            prev_year -= 1
        prev_existing = indicator.get(str(prev_year), {}).get(prev_month)
        if set_monthly_value(indicator, prev_year, prev_month, prev_value):
            logger.info("Revised %s %s: %s -> %s", prev_year, prev_month, prev_existing, prev_value)
            changed = True

    if not changed:
        logger.info("%s %s already %s; no change", year, month, value)
        return

    now = datetime.now(timezone.utc)
    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    # Use edition date (release date) for releaseTimeISO at 10:00 AM ET (15:00 UTC)
    release_dt = datetime(int(edition[:4]), int(edition[4:6]), int(edition[6:8]), 15, 0, 0, tzinfo=timezone.utc)
    indicator["releaseTimeISO"] = release_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()