#!/usr/bin/env python3
"""Fetch NAR median existing-home price and update the "median-home-price" indicator.

Source: NAR existing-home-sales news release (latest), which reports
"Median Sales Price in <Month>: $X". No API key required.
"""
from fetch_utils import MONTH_MAP, MONTH_MAP_ABBR, atomic_write_json, find_indicator, http_get, load_json, set_monthly_value
import argparse
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
DATA_PAGE = "https://www.nar.realtor/research-and-statistics/housing-statistics/existing-home-sales"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def fetch_latest_price():
    html = http_get(DATA_PAGE).text
    m = re.search(r'href="(https://www\.nar\.realtor/newsroom/existing-home-sales[^"]+)"', html)
    if not m:
        return None, None
    release_url = m.group(1)
    text = http_get(release_url).text
    mm = re.search(r"Median Sales Price in (\w+).*?\$\s*([\d,]+)", text, re.IGNORECASE | re.DOTALL)
    if not mm:
        return None, None
    month = MONTH_MAP_ABBR.get(mm.group(1)[:3].lower())
    if not month:
        return None, None
    return month, "$" + mm.group(2)


def reference_year(month, now):
    """Calendar year for a reference month named in a release dated `now`.

    Releases report the prior month's data, so a January release naming
    November/December belongs to the previous year.
    """
    month_num = {name: int(num) for num, name in MONTH_MAP.items()}[month]
    return now.year - 1 if month_num > now.month else now.year


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)

    month, value = fetch_latest_price()
    if not month:
        logger.error("Could not parse median home price")
        sys.exit(1)
    year_key = str(reference_year(month, now))
    logger.info("Parsed %s %s = %s", year_key, month, value)

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "median-home-price", "NAR")
    if indicator is None:
        logger.error("median-home-price (NAR) indicator not found")
        sys.exit(1)

    changed = set_monthly_value(indicator, year_key, month, value)
    indicator["newMonth"] = changed

    if args.dry_run:
        print(json.dumps({year_key: {month: value}}, indent=2))
        return

    if not changed:
        logger.info("No median home price changes; skipping write")
        return

    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()
