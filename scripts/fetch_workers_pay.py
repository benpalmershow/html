#!/usr/bin/env python3
"""
Fetch the workers-pay share of gross domestic income (labor share) from FRED
(BEA NIPA series) and update json/financials-data.json.

"Commerce" source: the underlying series is published by the Bureau of
Economic Analysis (U.S. Department of Commerce) and distributed via FRED, so
this fetcher uses the existing FRED_API_KEY from .env.

The share is computed quarterly as:

    compensation of employees (GDICOMP, SAAR) / gross domestic income (GDI, SAAR)

Both are quarterly, seasonally adjusted annual-rate series in billions of
dollars. Each quarter is stored under its year key with a q1..q4 sub-key
(e.g. "2026": {"q3": "49.6"}). The older annual history (a single "january"
value per year, from A4002E1A156NBEA) is left untouched.

Updates the "workers-pay-gdi" indicator (category: Employment Indicators,
agency: FRED) with quarterly_levels set so the card renders QoQ/YoY changes.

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
COMP_SERIES_ID = "GDICOMP"  # Compensation of employees, GDI basis (SAAR, $B)
GDI_SERIES_ID = "GDI"       # Gross domestic income (SAAR, $B)
INDICATOR_ID = "workers-pay-gdi"
INDICATOR_NAME = "Workers Pay % of Gross Domestic Income"
FRED_OBS_URL = "https://api.stlouisfed.org/fred/series/observations"

# Keep quarterly history bounded to roughly the current and previous year.
QUARTER_YEARS_BACK = 1

QUARTER_BY_MONTH = {
    "01": "q1", "02": "q1", "03": "q1",
    "04": "q2", "05": "q2", "06": "q2",
    "07": "q3", "08": "q3", "09": "q3",
    "10": "q4", "11": "q4", "12": "q4",
}

INDICATOR_TEMPLATE = {
    "id": INDICATOR_ID,
    "category": "Employment Indicators",
    "color": "#1abc9c",
    "agency": "FRED",
    "name": INDICATOR_NAME,
    "url": f"https://fred.stlouisfed.org/series/{COMP_SERIES_ID}",
    "source_url": "https://apps.bea.gov/iTable/index.cfm",
    "change": "",
    "explanation": (
        "Compensation of employees (wages, salaries, and supplements) as a "
        "share of gross domestic income, published by the Bureau of Economic "
        "Analysis (U.S. Department of Commerce) and distributed via FRED. "
        "Tracks how much of national income goes to workers versus capital, "
        "taxes, and profits."
    ),
    "quarterly_levels": True,
}

if not FRED_API_KEY:
    print("Error: FRED_API_KEY environment variable not set.")
    print("Set it in .env (FRED_API_KEY=...) or export it before running.")
    sys.exit(1)


def fetch_observations(series_id, limit=12):
    """Return {date: float} for the latest observations of a FRED series."""
    params = {
        "series_id": series_id,
        "api_key": FRED_API_KEY,
        "file_type": "json",
        "limit": limit,
        "sort_order": "desc",
    }
    try:
        resp = requests.get(FRED_OBS_URL, params=params, timeout=30)
        resp.raise_for_status()
        out = {}
        for obs in resp.json().get("observations", []):
            val = obs.get("value")
            if not val or val == ".":
                continue
            try:
                out[obs["date"]] = float(val)
            except ValueError:
                continue
        return out
    except Exception as e:
        print(f"  Error fetching {series_id}: {e}")
        return {}


def find_indicator(data):
    for idx in data.get("indices", []):
        if idx.get("id") == INDICATOR_ID and idx.get("agency") == "FRED":
            return idx
    return None


def format_value(value, existing_value):
    """Format a percent observation with one decimal, mirroring existing style."""
    decimals = 1
    if existing_value:
        try:
            if "." in existing_value:
                decimals = len(existing_value.split(".")[1].rstrip("%"))
        except Exception:
            decimals = 1
    return f"{round(value, decimals):.{decimals}f}"


def main(dry_run=False):
    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    current_year = now.year
    earliest_year = current_year - QUARTER_YEARS_BACK

    comp = fetch_observations(COMP_SERIES_ID)
    gdi = fetch_observations(GDI_SERIES_ID)
    if not comp or not gdi:
        print("No data returned from FRED; nothing to update.")
        return

    indicator = find_indicator(data)
    created = False
    if indicator is None:
        indicator = dict(INDICATOR_TEMPLATE)
        data.setdefault("indices", []).append(indicator)
        created = True
    indicator["quarterly_levels"] = True

    changes = []
    for date_str in sorted(comp):
        year_str = date_str[:4]
        try:
            year_num = int(year_str)
        except ValueError:
            continue
        if year_num < earliest_year:
            continue
        if date_str not in gdi or gdi[date_str] == 0:
            continue
        share = comp[date_str] / gdi[date_str] * 100.0
        quarter_key = QUARTER_BY_MONTH.get(date_str[5:7])
        if not quarter_key:
            continue

        year_obj = indicator.setdefault(year_str, {})
        existing_value = year_obj.get(quarter_key)
        formatted = format_value(share, existing_value)

        # Preserve values already present; only fill in missing quarters.
        if existing_value is None:
            year_obj[quarter_key] = formatted
            changes.append(f"{INDICATOR_NAME} ({year_str} {quarter_key}): {formatted} (new)")
        elif existing_value != formatted:
            print(f"{INDICATOR_NAME} ({year_str} {quarter_key}): keeping {existing_value} "
                  f"(API has {formatted}; existing value preserved)")

    if changes:
        indicator["newMonth"] = True
        indicator["lastUpdated"] = now_iso
        data["lastUpdated"] = now_iso
    elif created:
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