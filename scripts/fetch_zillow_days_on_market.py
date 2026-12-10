#!/usr/bin/env python3
"""
Fetch Zillow mean days to pending ("Number of Days on Market (Median)") and
update json/financials-data.json.

Source: Zillow Research public CSV, no API key required:
  https://files.zillowstatic.com/research/public_csvs/mean_doz_pending/
  Metro_mean_doz_pending_uc_sfrcondo_sm_month.csv

The CSV is wide: identifier columns followed by one column per month-end date.
We read the "United States" row and write each month's value into the
days-on-market indicator's year buckets.

Usage:
  python3 scripts/fetch_zillow_days_on_market.py            # fetch and update JSON
  python3 scripts/fetch_zillow_days_on_market.py --dry-run  # preview, no write
"""
from fetch_utils import atomic_write_json, http_get
import argparse
import csv
import io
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

ZILLOW_CSV_URL = (
    "https://files.zillowstatic.com/research/public_csvs/"
    "mean_doz_pending/Metro_mean_doz_pending_uc_sfrcondo_sm_month.csv"
)

MONTHS = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]
MONTH_RE = re.compile(r"^(\d{4})-(\d{2})-\d{2}$")

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def find_indicator(data, indicator_id, agency):
    for idx in data.get("indices", []):
        if idx.get("id") == indicator_id and idx.get("agency") == agency:
            return idx
    return None


def parse_value(raw):
    """Convert a CSV cell to a clean string, or None if missing."""
    if raw is None:
        return None
    raw = raw.strip()
    if raw == "" or raw.lower() in ("null", "nan", "-", "n/a"):
        return None
    try:
        f = float(raw)
    except ValueError:
        return None
    if f.is_integer():
        return str(int(f))
    return str(f)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    data = json.loads(FINANCIALS_PATH.read_text())
    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    indicator = find_indicator(data, "days-on-market", "Zillow")
    if not indicator:
        logger.error("days-on-market indicator (agency Zillow) not found in financials-data.json")
        sys.exit(1)

    resp = http_get(ZILLOW_CSV_URL)
    if resp.status_code == 404:
        logger.error("Zillow median days-to-pending CSV not found: %s", ZILLOW_CSV_URL)
        sys.exit(1)
    resp.raise_for_status()

    reader = csv.reader(io.StringIO(resp.text))
    rows = list(reader)
    if not rows:
        logger.error("Empty Zillow CSV")
        sys.exit(1)

    header = rows[0]
    date_cols = []
    for i, col in enumerate(header):
        m = MONTH_RE.match(col.strip())
        if m:
            date_cols.append((i, int(m.group(1)), int(m.group(2)), col.strip()))

    if not date_cols:
        logger.error("No date columns found in Zillow CSV header")
        sys.exit(1)

    # Find the United States row (RegionName == "United States")
    target_row = None
    for row in rows[1:]:
        if len(row) > 2 and row[2] == "United States":
            target_row = row
            break
    if target_row is None:
        logger.error("No 'United States' row found in Zillow CSV")
        sys.exit(1)

    updates = []
    for idx, year, month_num, col_date in date_cols:
        if month_num < 1 or month_num > 12:
            continue
        month = MONTHS[month_num - 1]
        value = parse_value(target_row[idx] if idx < len(target_row) else "")
        if value is None:
            continue
        year_key = str(year)
        bucket = indicator.setdefault(year_key, {})
        if bucket.get(month) == value:
            continue
        bucket[month] = value
        indicator["newMonth"] = True
        updates.append(f"days-on-market: {year} {month} = {value}")

    if not updates:
        logger.info("No days-on-market changes; skipping write")
        return

    if args.dry_run:
        print(json.dumps(updates, indent=2))
        return

    indicator["lastUpdated"] = now_iso
    indicator["releaseTimeISO"] = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    data["lastUpdated"] = now_iso
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated days-on-market (%d changes)", len(updates))


if __name__ == "__main__":
    main()
