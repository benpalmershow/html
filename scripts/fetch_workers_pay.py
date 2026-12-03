#!/usr/bin/env python3
"""
Fetch the workers-pay share of gross domestic income (labor share) from FRED
(BEA NIPA series) and update json/financials-data.json.

"Commerce" source: the underlying series is published by the Bureau of
Economic Analysis (U.S. Department of Commerce) and distributed via FRED, so
this fetcher uses the existing FRED_API_KEY from .env.

Series: A4002E1A156NBEA -- "Shares of gross domestic income: Compensation of
employees, paid" (Percent, Annual).

Updates the "workers-pay-gdi" indicator (category: Employment Indicators,
agency: FRED), storing each annual release under its year key (e.g.
"2025": {"january": "49.6"}).

Usage:
    python3 scripts/fetch_workers_pay.py            # update the JSON
    python3 scripts/fetch_workers_pay.py --dry-run  # preview without writing
"""

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from fetch_utils import atomic_write_json

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

load_dotenv()

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

FRED_API_KEY = os.environ.get("FRED_API_KEY")
SERIES_ID = "A4002E1A156NBEA"
INDICATOR_ID = "workers-pay-gdi"
INDICATOR_NAME = "Workers Pay % of Gross Domestic Income"
FRED_OBS_URL = "https://api.stlouisfed.org/fred/series/observations"

MONTH_MAP = {
    "01": "january", "02": "february", "03": "march", "04": "april",
    "05": "may", "06": "june", "07": "july", "08": "august",
    "09": "september", "10": "october", "11": "november", "12": "december",
}

INDICATOR_TEMPLATE = {
    "id": INDICATOR_ID,
    "category": "Employment Indicators",
    "color": "#1abc9c",
    "agency": "FRED",
    "name": INDICATOR_NAME,
    "url": f"https://fred.stlouisfed.org/series/{SERIES_ID}",
    "source_url": "https://apps.bea.gov/iTable/index.cfm",
    "change": "",
    "explanation": (
        "Compensation of employees (wages, salaries, and supplements) as a "
        "share of gross domestic income, published by the Bureau of Economic "
        "Analysis (U.S. Department of Commerce) and distributed via FRED. "
        "Tracks how much of national income goes to workers versus capital, "
        "taxes, and profits."
    ),
}

if not FRED_API_KEY:
    print("Error: FRED_API_KEY environment variable not set.")
    print("Set it in .env (FRED_API_KEY=...) or export it before running.")
    sys.exit(1)


def fetch_observations(limit=10):
    """Return the latest observations for SERIES_ID from the FRED API."""
    params = {
        "series_id": SERIES_ID,
        "api_key": FRED_API_KEY,
        "file_type": "json",
        "limit": limit,
        "sort_order": "desc",
    }
    try:
        resp = requests.get(FRED_OBS_URL, params=params, timeout=30)
        resp.raise_for_status()
        return resp.json().get("observations", [])
    except Exception as e:
        print(f"  Error fetching {SERIES_ID}: {e}")
        return []


def find_indicator(data):
    for idx in data.get("indices", []):
        if idx.get("id") == INDICATOR_ID and idx.get("agency") == "FRED":
            return idx
    return None


def format_value(value, existing_value):
    """Format a percent observation with one decimal, mirroring existing style."""
    val = float(value)
    decimals = 1
    if existing_value:
        try:
            if "." in existing_value:
                decimals = len(existing_value.split(".")[1].rstrip("%"))
        except Exception:
            decimals = 1
    return f"{round(val, decimals):.{decimals}f}"


def main(dry_run=False):
    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    observations = fetch_observations()
    if not observations:
        print("No data returned from FRED; nothing to update.")
        return

    indicator = find_indicator(data)
    created = False
    if indicator is None:
        indicator = dict(INDICATOR_TEMPLATE)
        data.setdefault("indices", []).append(indicator)
        created = True

    changes = []
    for obs in observations:
        val = obs.get("value")
        if not val or val == ".":
            continue
        try:
            fval = float(val)
        except ValueError:
            continue
        date_str = obs.get("date")
        year_str = date_str[:4]
        month_key = MONTH_MAP.get(date_str[5:7], "january")

        year_obj = indicator.setdefault(year_str, {})
        existing_value = year_obj.get(month_key)
        formatted = format_value(fval, existing_value)

        # Preserve values already present (e.g. a manually-seeded current
        # year). Only fill in missing years / new releases from the API.
        if existing_value is None:
            year_obj[month_key] = formatted
            changes.append(f"{INDICATOR_NAME} ({year_str} {month_key}): {formatted} (new)")
        elif existing_value != formatted:
            print(f"{INDICATOR_NAME} ({year_str} {month_key}): keeping {existing_value} "
                  f"(API has {formatted}; existing value preserved)")

    if changes:
        indicator["newMonth"] = True
        indicator["lastUpdated"] = now_iso
        data["lastUpdated"] = now_iso
    elif created:
        # Brand-new indicator with no data fetched yet.
        indicator["lastUpdated"] = now_iso
        data["lastUpdated"] = now_iso

    if dry_run:
        print("Dry run: JSON not written.")
        for c in changes:
            print("  -", c)
        return

    if not changes and not created:
        print("No change; skipping write")
        return

    atomic_write_json(FINANCIALS_PATH, data)
    print(f"\nSaved to {FINANCIALS_PATH}")
    for c in changes:
        print("  -", c)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Fetch workers-pay share of gross domestic income (FRED/BEA) into financials-data.json.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview changes without writing financials-data.json",
    )
    args = parser.parse_args()
    main(dry_run=args.dry_run)
