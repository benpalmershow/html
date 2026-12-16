#!/usr/bin/env python3
"""
Fetch ISM Manufacturing PMI from the Helious API
and update json/financials-data.json.

Source: https://api.helious.io/v1/series/ism-manufacturing  (keyless, no API key)
Attribution: Helious, https://helious.io/data/ism-manufacturing

The Helious API returns:
  - latest_card.actual          : latest PMI value (string, e.g. "55.4")
  - latest_card.date            : ISO timestamp of the release
  - latest_card.previous        : prior month's value as reported in this release

ISM Manufacturing PMI is released on the first business day of the month
covering the PRIOR month. So a Dec 1 release covers November data.

Updates the indicator with id ``manufacturing-pmi`` (agency: ISM)
in ``json/financials-data.json``.

Usage:
    python3 scripts/fetch_ism_manufacturing_pmi.py [--dry-run]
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
HELIOUS_URL = "https://api.helious.io/v1/series/ism-manufacturing"
INDICATOR_ID = "manufacturing-pmi"


def month_offset(year: int, month: int, offset: int):
    """Return (year, month) offset by ``offset`` months (can be negative)."""
    total = year * 12 + (month - 1) + offset
    return total // 12, total % 12 + 1


def fetch_latest_print():
    """Return info dict for the latest ISM Manufacturing PMI print."""
    resp = http_get(HELIOUS_URL, timeout=30)
    resp.raise_for_status()
    data = resp.json()

    card = data.get("data", {}).get("latest_card")
    if not card:
        print("  No latest_card returned by Helious API")
        return None

    actual = card.get("actual")
    released_at = card.get("date")
    previous = card.get("previous")

    if not actual or not released_at:
        print("  Missing actual or date in latest_card")
        return None

    # ISM PMI covers the prior month. Release date is first business day of
    # the following month.
    try:
        rel = datetime.fromisoformat(released_at.replace("Z", "+00:00"))
    except ValueError:
        print(f"  Unparseable released_at {released_at!r}")
        return None

    data_year, data_month = month_offset(rel.year, rel.month, -1)
    data_month_key = MONTH_MAP[f"{data_month:02d}"]
    data_year_str = str(data_year)

    # Previous month's value (2 months before release). Captures revisions to
    # the month that was "latest" last cycle.
    prev_year, prev_month = month_offset(rel.year, rel.month, -2)
    prev_month_key = MONTH_MAP[f"{prev_month:02d}"]
    prev_year_str = str(prev_year)

    return {
        "value": str(actual),
        "year": data_year_str,
        "month": data_month_key,
        "released_at": released_at,
        "previous": str(previous) if previous else None,
        "previous_year": prev_year_str,
        "previous_month": prev_month_key,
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
    if print_info["previous"]:
        print(
            f"  Previous month ({print_info['previous_year']} {print_info['previous_month']}): "
            f"{print_info['previous']}"
        )

    indicator = find_indicator(data, indicator_id=INDICATOR_ID)
    if not indicator:
        print(f"  Indicator '{INDICATOR_ID}' not found in JSON; skipping")
        return

    changed = False

    # Write/update the current data month (release - 1 month)
    year_str = print_info["year"]
    month_key = print_info["month"]
    new_value = print_info["value"]

    if year_str not in indicator:
        indicator[year_str] = {}

    bucket = indicator[year_str]
    existing = bucket.get(month_key)

    if existing != new_value:
        is_new_month = month_key not in bucket
        bucket[month_key] = new_value
        changed = True
        if is_new_month:
            print(f"  Added {year_str} {month_key} = {new_value} (new month)")
        else:
            print(f"  Updated {year_str} {month_key}: {existing} -> {new_value}")
    else:
        print(f"  {year_str} {month_key} already {new_value}; no change")

    # Write/update the previous month from the "previous" field (captures revisions)
    prev_value = print_info["previous"]
    if prev_value:
        py = print_info["previous_year"]
        pm = print_info["previous_month"]
        if py not in indicator:
            indicator[py] = {}
        pbucket = indicator[py]
        pexisting = pbucket.get(pm)
        if pexisting != prev_value:
            is_new_pmonth = pm not in pbucket
            pbucket[pm] = prev_value
            changed = True
            if is_new_pmonth:
                print(f"  Added {py} {pm} = {prev_value} (prior month from release)")
            else:
                print(f"  Updated {py} {pm}: {pexisting} -> {prev_value} (revision)")

    if changed:
        indicator["newMonth"] = True
        indicator["lastUpdated"] = now_iso
    else:
        indicator["newMonth"] = False

    if dry_run:
        print("Dry run: JSON not written.")
        return

    if changed:
        data["lastUpdated"] = now_iso
        atomic_write_json(FINANCIALS_PATH, data)
        print(f"\nSaved to {FINANCIALS_PATH}")
    else:
        print("\nNo changes; skipping write")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)