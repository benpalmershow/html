#!/usr/bin/env python3
"""
Fetch the Challenger Gray & Christmas Job Cuts Report and update the
"job-cuts-report" indicator (agency == "Challenger Gray & Christmas") in
json/financials-data.json.

Source: Challenger Gray's public WordPress REST API, which publishes the
monthly job cuts press release. No API key required. The headline job-cuts
figure is parsed from the post content ("<number> job cuts in <Month>").

The fetcher pulls the most recent posts and backfills any missing months in
the corresponding year's nested year object. Prior-month values are
overwritten with the latest (revised) figures, matching the convention used
by scripts/fetch_manheim.py.

Usage:
  python3 scripts/fetch_challenger.py            # fetch and update the JSON
  python3 scripts/fetch_challenger.py --dry-run  # preview changes without writing
"""
from fetch_utils import atomic_write_json, http_get
import argparse
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

WP_POSTS_URL = (
    "https://www.challengergray.com/wp-json/wp/v2/posts"
    "?categories=61&per_page=5&orderby=date&order=desc"
    "&_fields=date,slug,title,content"
)

MONTHS = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]

# Matches e.g. "U.S.-based employers announced 43,994 job cuts in October".
JOB_CUTS_RE = re.compile(
    r"([\d,]+)\s+job\s+cuts\s+in\s+([A-Za-z]+)", re.IGNORECASE
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def parse_post(post):
    """Return (month_name, year, value_str) from a post, or None."""
    content = (post.get("content") or {}).get("rendered", "")
    match = JOB_CUTS_RE.search(content)
    if not match:
        return None
    value = match.group(1)
    month = match.group(2).lower()
    if month not in MONTHS:
        return None
    # The report is for the month preceding publication; infer the year from
    # the post's publish date.
    publish = post.get("date", "")
    try:
        year = str(datetime.fromisoformat(publish).year)
    except ValueError:
        year = str(datetime.now(timezone.utc).year)
    return month, year, value


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)

    try:
        resp = http_get(WP_POSTS_URL)
        posts = resp.json()
    except requests.RequestException as e:
        logger.error("Could not fetch Challenger Gray posts: %s", e)
        sys.exit(1)

    if not isinstance(posts, list) or not posts:
        logger.error("No Challenger Gray posts returned")
        sys.exit(1)

    data = json.loads(FINANCIALS_PATH.read_text())
    indicator = None
    for idx in data.get("indices", []):
        if idx.get("id") == "job-cuts-report" and idx.get("agency") == "Challenger Gray & Christmas":
            indicator = idx
            break
    if indicator is None:
        logger.error("job-cuts-report (Challenger Gray & Christmas) indicator not found")
        sys.exit(1)

    changes = []
    latest_release = None

    for post in posts:
        parsed = parse_post(post)
        if not parsed:
            continue
        month, year, value = parsed
        year_obj = indicator.setdefault(year, {})
        if year_obj.get(month) != value:
            year_obj[month] = value
            changes.append((year, month, value))
            logger.info("Set %s %s = %s", year, month, value)
        publish = post.get("date", "")
        if latest_release is None or publish > latest_release:
            latest_release = publish

    if changes:
        indicator["newMonth"] = True
    else:
        indicator["newMonth"] = False

    if args.dry_run:
        if changes:
            print("Dry run changes:")
            for year, month, value in changes:
                print(f"  {year} {month} = {value}")
        else:
            print("No changes.")
        return

    if not changes:
        logger.info("No Challenger data changes; skipping write")
        return

    if latest_release:
        release_iso = latest_release if latest_release.endswith("Z") else latest_release + "Z"
    else:
        release_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    indicator["lastUpdated"] = release_iso
    indicator["releaseTimeISO"] = release_iso
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()
