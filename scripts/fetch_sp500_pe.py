#!/usr/bin/env python3
"""
Fetch S&P 500 P/E Ratio from historyofmarket.com API and update the
"sp500-pe-ratio" indicator in json/financials-data.json.

Source: https://historyofmarket.com/api/sp500/forward-pe.json
- The `trailing` array is a cap-weighted trailing P/E computed daily from the
  500 constituents, seeded with a long-run monthly series back to 1871.
- The older /api/sp500/pe.json monthly series stopped updating in March 2026;
  the `trailing` series continues the same methodology and matches it on
  overlapping months, so we take the last (month-end) value per month.
- We store monthly keys (january, february, etc.).

Usage:
  python3 scripts/fetch_sp500_pe.py            # fetch and update the JSON
  python3 scripts/fetch_sp500_pe.py --dry-run  # preview changes without writing
"""
from fetch_utils import atomic_write_json, find_indicator, http_get, load_json, set_monthly_value
import argparse
import json
import logging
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

API_URL = "https://historyofmarket.com/api/sp500/forward-pe.json"

MONTH_KEYS = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december"
]

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def fetch_pe_data():
    resp = http_get(API_URL)
    if resp.status_code != 200:
        logger.error("API returned status %s", resp.status_code)
        return None
    return resp.json()


def parse_monthly(data):
    """
    Extract monthly values from the trailing P/E series.
    Returns dict: {year_str: {month_key: value_str}}
    """
    monthly = data.get("trailing", [])
    if not monthly:
        return {}

    # Filter to entries with valid numeric values and dates
    valid_entries = []
    for entry in monthly:
        date_str = entry.get("date")
        value = entry.get("value")
        if not date_str or value is None:
            continue
        try:
            dt = datetime.fromisoformat(date_str.replace("Z", "+00:00"))
            val = float(value)
            valid_entries.append((dt, val))
        except (ValueError, TypeError):
            continue

    if not valid_entries:
        return {}

    # Sort by date
    valid_entries.sort(key=lambda x: x[0])

    # Group by year and month, taking the latest value for each month
    yearly = {}
    for dt, val in valid_entries:
        year = dt.year
        month_idx = dt.month - 1
        month_key = MONTH_KEYS[month_idx]
        year_str = str(year)
        if year_str not in yearly:
            yearly[year_str] = {}
        # Overwrite so we get the latest value for each month
        yearly[year_str][month_key] = f"{val:.2f}"

    return yearly


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    current_year = now.year

    # Load current financials data
    financials = load_json(FINANCIALS_PATH)

    indicator = find_indicator(financials, "sp500-pe-ratio")

    if indicator is None:
        logger.error("sp500-pe-ratio indicator not found in financials-data.json")
        sys.exit(1)

    # Monthly cadence: S&P 500 P/E is a monthly series. Only refresh when a new
    # month has started since the last update so it doesn't rewrite on every run.
    last_updated = indicator.get("lastUpdated")
    if last_updated:
        try:
            last_dt = datetime.fromisoformat(last_updated.replace("Z", "+00:00"))
            if (last_dt.year, last_dt.month) == (now.year, now.month):
                logger.info("Already updated %s this month (%s); skipping fetch", indicator["id"], last_updated)
                return
        except (ValueError, TypeError):
            pass

    logger.info("Fetching S&P 500 P/E ratio from %s", API_URL)
    data = fetch_pe_data()
    if not data:
        logger.error("No data returned from API")
        sys.exit(1)

    yearly = parse_monthly(data)
    if not yearly:
        logger.error("Could not parse monthly data")
        sys.exit(1)

    logger.info("Parsed %d years of monthly data", len(yearly))

    # Only update current year and previous year (like other monthly fetchers)
    target_years = {str(current_year), str(current_year - 1)}
    yearly = {y: m for y, m in yearly.items() if y in target_years}
    logger.info("Updating years: %s", ", ".join(sorted(yearly.keys())))

    changed = False
    for year_str, months in yearly.items():
        for month_key, value in months.items():
            if set_monthly_value(indicator, year_str, month_key, value):
                changed = True
                logger.info("Set %s %s = %s", year_str, month_key, value)

    if args.dry_run:
        print(json.dumps(yearly, indent=2))
        return

    if not changed:
        logger.info("No S&P 500 P/E data changes; skipping write")
        indicator["newMonth"] = False
        return

    indicator["newMonth"] = True
    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    indicator["releaseTimeISO"] = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    atomic_write_json(FINANCIALS_PATH, financials)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()