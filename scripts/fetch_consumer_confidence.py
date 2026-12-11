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
from fetch_utils import atomic_write_json, http_get_text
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

MONTH_MAP = {
    "January": "january", "February": "february", "March": "march",
    "April": "april", "May": "may", "June": "june",
    "July": "july", "August": "august", "September": "september",
    "October": "october", "November": "november", "December": "december",
}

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
    
    # Pattern: "rose by X points to Y (1985=100) in MONTH" or "fell by X points to Y (1985=100) in MONTH"
    # Also handles "increased by" / "decreased by"
    patterns = [
        r'Consumer Confidence Index[^>]*\s*rose by [\d.]+ points to ([\d.]+) \(1985=100\) in (\w+)',
        r'Consumer Confidence Index[^>]*\s*fell by [\d.]+ points to ([\d.]+) \(1985=100\) in (\w+)',
        r'Consumer Confidence Index[^>]*\s*increased by [\d.]+ points to ([\d.]+) \(1985=100\) in (\w+)',
        r'Consumer Confidence Index[^>]*\s*decreased by [\d.]+ points to ([\d.]+) \(1985=100\) in (\w+)',
        # More flexible pattern
        r'Consumer Confidence Index[^>]*\s*(?:rose|fell|increased|decreased) by [\d.]+ points to ([\d.]+) \(1985=100\) in (\w+)',
    ]
    
    for pattern in patterns:
        match = re.search(pattern, cleaned, re.IGNORECASE | re.DOTALL)
        if match:
            value = match.group(1)
            month_name = match.group(2)
            month = MONTH_MAP.get(month_name)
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
        month = MONTH_MAP.get(match.group(2))
        if month:
            return month, match.group(1)
    return None, None


def fetch_latest():
    """Fetch the latest available press release data."""
    edition_dates = generate_recent_edition_dates()
    
    for edition in edition_dates:
        logger.info("Trying edition %s", edition)
        html = fetch_press_release(edition)
        if not html:
            continue
        
        month, value = parse_press_release(html)
        if month and value:
            # Determine year from edition date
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

    data = json.loads(FINANCIALS_PATH.read_text())
    indicator = None
    for idx in data.get("indices", []):
        if idx.get("id") == "consumer-confidence" and idx.get("agency") == "Conference Board":
            indicator = idx
            break
    if indicator is None:
        logger.error("consumer-confidence (Conference Board) indicator not found")
        sys.exit(1)

    year_obj = indicator.setdefault(year, {})
    changed = False
    if year_obj.get(month) != value:
        logger.info("Set %s %s = %s", year, month, value)
        year_obj[month] = value
        changed = True

    # Backfill the prior month: each release restates it ("up from 91.9 in
    # October"), which can revise the value captured by that month's own release.
    if prev_month and prev_value:
        prev_year = int(year)
        if month == "january" and prev_month == "december":
            prev_year -= 1
        prev_year_obj = indicator.setdefault(str(prev_year), {})
        if prev_year_obj.get(prev_month) != prev_value:
            logger.info("Revised %s %s: %s -> %s", prev_year, prev_month, prev_year_obj.get(prev_month), prev_value)
            prev_year_obj[prev_month] = prev_value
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