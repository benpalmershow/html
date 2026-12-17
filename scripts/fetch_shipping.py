#!/usr/bin/env python3
"""
Fetch the weekly Freightos Baltic Index (FBX) global composite container
freight rate from Forwarder News' public CSV download and update the
"shipping-container-rate" indicator (agency == "Freightos") in
json/financials-data.json.

Forwarder News publishes a freely downloadable CSV of container freight
rates at https://forwardernews.com/trackers/container-freight-rates/data.csv
(no login or API key required). This fetcher downloads it, selects the most
recent "Freightos Baltic Index global (FBX)" reading, and stores it as
``$3,483`` (USD per 40ft container).

Usage:
    python3 scripts/fetch_shipping.py            # fetch and update
    python3 scripts/fetch_shipping.py --dry-run  # preview changes
"""
from __future__ import annotations

import csv
import io
import sys
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import (
    atomic_write_json,
    find_indicator,
    http_get_text,
    load_json,
    set_monthly_value,
)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

INDICATOR_ID = "shipping-container-rate"
AGENCY = "Freightos"

CSV_URL = (
    "https://forwardernews.com/trackers/container-freight-rates/data.csv"
)

FBX_LABEL = "Freightos Baltic Index global (FBX)"


def fetch_fbx():
    """Download the Forwarder News CSV and return (date_str, value_usd).

    Returns the most recent row whose metric is the global FBX composite,
    or (None, None) when none is found.
    """
    text = http_get_text(CSV_URL, timeout=40)
    reader = csv.DictReader(io.StringIO(text))
    rows = [
        (r.get("date", "").strip(), r.get("value", "").strip())
        for r in reader
        if (r.get("metric") or "").strip() == FBX_LABEL
    ]
    if not rows:
        return None, None
    rows.sort(key=lambda x: x[0])
    date_str, value = rows[-1]
    try:
        value_usd = int(float(value.replace(",", "")))
    except (TypeError, ValueError):
        return None, None
    return date_str, value_usd


def format_value(value_usd):
    """Format as ``$3,483``."""
    return f"${value_usd:,}"


def main(dry_run=False):
    date_str, value_usd = fetch_fbx()
    if not date_str or value_usd is None:
        print("  No usable FBX global reading found in CSV; skipping")
        return

    year, month_num, _day = date_str.split("-")
    year = int(year)
    month_num = int(month_num)
    month = __import__("calendar").month_name[month_num].lower()
    value = format_value(value_usd)
    print(f"  FBX global {date_str}: {value}")

    if dry_run:
        import json

        print(json.dumps({str(year): {month: value}}, indent=2))
        return

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, INDICATOR_ID, AGENCY)
    if indicator is None:
        print(f"  Indicator '{INDICATOR_ID}' (agency={AGENCY}) not found in JSON")
        sys.exit(1)

    changed = set_monthly_value(indicator, year, month, value)
    if changed:
        now = datetime.now(timezone.utc)
        indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        indicator["releaseTimeISO"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        print(f"  Set {year} {month} = {value}")
    else:
        print(f"  {year} {month} already {value}; no change")
        return

    data["lastUpdated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_json(FINANCIALS_PATH, data)
    print(f"\nSaved to {FINANCIALS_PATH}")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)
