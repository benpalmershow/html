#!/usr/bin/env python3
"""
Fetch S&P Global US Composite PMI (Flash & Final) from the Helious API
and update json/financials-data.json.

Source: https://api.helious.io/v1/series/sp-global-pmi  (keyless, no API key)
Attribution: Helious, https://helious.io/data/sp-global-pmi

The Helious API returns the latest print with:
  - prints[0].actual            : PMI value (string, e.g. "51.3")
  - prints[0].created_at        : ISO timestamp of the release
  - prints[0].previous          : prior value (string)
  - consensus_history.rows[0].period : data month in "YYYY-MM" format
  - consensus_history.rows[0].preliminary : True for flash, False for final

Updates the indicator with id ``composite-pmi-flash`` (agency: S&P Global)
in ``json/financials-data.json`` with the latest print value.

Flash prints land ~3rd week of the data month; final prints land early the
following month and revise the same month bucket. Both are captured because
each run processes whatever print is currently "latest".

Usage:
    python3 scripts/fetch_sp_global_pmi.py [--dry-run]
"""

import sys
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import (
    MONTH_MAP,
    atomic_write_json,
    find_indicator,
    http_get,
    load_json,
)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
HELIOUS_URL = "https://api.helious.io/v1/series/sp-global-pmi"
INDICATOR_ID = "composite-pmi-flash"


def fetch_latest_print():
    """Return {value, year, month, released_at, previous} for the latest PMI print."""
    resp = http_get(HELIOUS_URL, timeout=30)
    resp.raise_for_status()
    data = resp.json()

    series = data.get("data", {})
    prints = series.get("prints") or []
    if not prints:
        print("  No prints returned by Helious API")
        return None

    latest = prints[0]
    actual = latest.get("actual")
    if not actual:
        print("  No actual value in latest print")
        return None

    # Determine the data month from consensus_history period ("YYYY-MM"),
    # falling back to the release date if period is unavailable.
    consensus = series.get("consensus_history") or {}
    rows = consensus.get("rows") or []
    period = rows[0].get("period") if rows else None

    if period:
        try:
            year_str, month_num = period.split("-", 1)
        except ValueError:
            print(f"  Unparseable period {period!r}")
            return None
        month_key = MONTH_MAP.get(month_num)
        if not month_key:
            print(f"  Unknown month number {month_num!r} in period {period!r}")
            return None
    else:
        created = latest.get("created_at", "")
        try:
            dt = datetime.fromisoformat(created.replace("Z", "+00:00"))
        except ValueError:
            print(f"  Unparseable created_at {created!r}")
            return None
        year_str = str(dt.year)
        month_key = MONTH_MAP.get(f"{dt.month:02d}")

    return {
        "value": str(actual),
        "year": year_str,
        "month": month_key,
        "released_at": latest.get("created_at"),
        "previous": latest.get("previous"),
    }


def main(dry_run=False):
    data = load_json(FINANCIALS_PATH)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    print(f"Fetching {INDICATOR_ID} from Helious API...")
    print_info = fetch_latest_print()
    if not print_info:
        return

    print(
        f"  Latest print: {print_info['value']} for "
        f"{print_info['year']} {print_info['month']} "
        f"(released {print_info['released_at']})"
    )

    indicator = find_indicator(data, indicator_id=INDICATOR_ID)
    if not indicator:
        print(f"  Indicator '{INDICATOR_ID}' not found in JSON; skipping")
        return

    year_str = print_info["year"]
    month_key = print_info["month"]
    new_value = print_info["value"]

    if year_str not in indicator:
        indicator[year_str] = {}

    bucket = indicator[year_str]
    existing = bucket.get(month_key)

    if existing == new_value:
        print(f"  {year_str} {month_key} already {new_value}; no change")
        indicator["newMonth"] = False
    else:
        is_new_month = month_key not in bucket
        bucket[month_key] = new_value
        indicator["newMonth"] = is_new_month
        indicator["lastUpdated"] = now_iso
        if is_new_month:
            print(f"  Added {year_str} {month_key} = {new_value} (new month)")
        else:
            print(f"  Updated {year_str} {month_key}: {existing} -> {new_value}")

    if dry_run:
        print("Dry run: JSON not written.")
        return

    if existing != new_value:
        data["lastUpdated"] = now_iso
        atomic_write_json(FINANCIALS_PATH, data)
        print(f"\nSaved to {FINANCIALS_PATH}")
    else:
        print("\nNo changes; skipping write")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)