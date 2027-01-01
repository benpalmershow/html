#!/usr/bin/env python3
"""Fetch the Chicago Fed real-time unemployment rate forecast and update the
"realtime-unemployment-forecast" indicator.

Source: Chicago Fed Labor Market Indicators (CFLMI) public table.csv, whose
"Latest Release" row carries the Advance real-time forecast for the estimate
month (the "Previous Month" row restates the prior month). No API key required.
"""
from fetch_utils import MONTH_MAP, atomic_write_json, find_indicator, http_get_text, load_json, set_monthly_value
import argparse
import csv
import io
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
TABLE_CSV = "https://api.data.chicagofed.org/CFLMI/table.csv"
VALUE_COLUMN = "Real-Time Unemployment Rate Forecast"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def parse_period(period_date):
    """'2026-12' -> (2026, 'december')."""
    year_str, month_str = period_date.strip().split("-")
    return int(year_str), MONTH_MAP[month_str.zfill(2)]


def fetch_latest_forecasts():
    """Return {period_type: (year, month, value)} for Latest/Previous rows."""
    rows = list(csv.DictReader(io.StringIO(http_get_text(TABLE_CSV))))
    found = {}
    for row in rows:
        period_type = (row.get("Period Type") or "").strip()
        if period_type not in ("Latest Release", "Previous Month"):
            continue
        raw = (row.get(VALUE_COLUMN) or "").strip()
        if not raw:
            continue
        year, month = parse_period(row["Period Date"])
        found[period_type] = (year, month, f"{float(raw):.2f}")
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    forecasts = fetch_latest_forecasts()
    latest = forecasts.get("Latest Release")
    if not latest:
        logger.error("Could not parse CFLMI real-time unemployment forecast")
        sys.exit(1)
    year, month, value = latest
    logger.info("Parsed %s %s = %s", year, month, value)

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "realtime-unemployment-forecast", "Chicago Fed")
    if indicator is None:
        logger.error("realtime-unemployment-forecast (Chicago Fed) indicator not found")
        sys.exit(1)

    had_new_month = indicator.get(str(year), {}).get(month) is None

    changed = set_monthly_value(indicator, year, month, value)
    # The Previous Month row restates the prior month's estimate; apply any
    # revision (e.g. Dec release restating November).
    previous = forecasts.get("Previous Month")
    if previous:
        prev_year, prev_month, prev_value = previous
        if set_monthly_value(indicator, prev_year, prev_month, prev_value):
            logger.info("Revised %s %s = %s", prev_year, prev_month, prev_value)
            changed = True

    if args.dry_run:
        print(json.dumps({str(year): {month: value}}, indent=2))
        return

    if not changed:
        logger.info("No real-time unemployment forecast changes; skipping write")
        return

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    indicator["newMonth"] = had_new_month
    indicator["lastUpdated"] = now_iso
    data["lastUpdated"] = now_iso
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()
