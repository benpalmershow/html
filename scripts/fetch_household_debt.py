#!/usr/bin/env python3
"""
Fetch the New York Fed Quarterly Report on Household Debt and Credit total
household debt balance and update the "household-debt" indicator
(agency == "New York Fed") in json/financials-data.json.

The NY Fed publishes an underlying-data XLSX each quarter
(https://www.newyorkfed.org/microeconomics/hhdc). This fetcher discovers the
latest quarterly XLSX, parses "Page 3 Data -- Total Debt Balance and Its
Composition", and records the Total balance (trillions of $) for the latest
quarter.

Usage:
    python3 scripts/fetch_household_debt.py            # fetch and update
    python3 scripts/fetch_household_debt.py --dry-run  # preview changes
"""
from __future__ import annotations

import re
import sys
from datetime import datetime, timezone
from pathlib import Path

try:  # openpyxl is a hard dependency for this fetcher.
    import openpyxl
except ImportError:  # pragma: no cover
    openpyxl = None  # type: ignore

from fetch_utils import (
    atomic_write_json,
    find_indicator,
    http_get,
    load_json,
    set_monthly_value,
)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

INDICATOR_ID = "household-debt"
AGENCY = "New York Fed"

BASE_URL = (
    "https://www.newyorkfed.org/medialibrary/interactives/householdcredit/"
    "data/xls/HHD_C_Report_{year}Q{q}.xlsx"
)


def latest_hhd_url():
    """Return the URL of the latest NY Fed household-debt underlying-data XLSX.

    Tries predictable quarterly URL patterns for recent quarters and returns
    the first one that downloads successfully (newest first).
    """
    now = datetime.now(timezone.utc)
    candidates = []
    for year in (now.year, now.year - 1):
        for q in (4, 3, 2, 1):
            candidates.append(BASE_URL.format(year=year, q=q))
    for url in candidates:
        try:
            resp = http_get(url, timeout=30)
            if (
                resp.status_code == 200
                and resp.content
                and resp.content[:2] == b"PK"  # XLSX is a ZIP archive
            ):
                return url
        except Exception:
            continue
    return None


def parse_hhd(xlsx_bytes):
    """Parse the HHD XLSX bytes and return (quarter, total_trillions).

    Reads "Page 3 Data", takes the last non-empty data row, and returns the
    quarter label (e.g. "26:Q3") and the Total balance (last column).
    Returns (None, None) when no usable data is found.
    """
    if openpyxl is None:
        raise RuntimeError("openpyxl is required. Install with: pip install openpyxl")

    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False) as tmp:
        tmp.write(xlsx_bytes)
        tmp_path = tmp.name
    try:
        wb = openpyxl.load_workbook(tmp_path, data_only=True, read_only=True)
    finally:
        Path(tmp_path).unlink(missing_ok=True)

    if "Page 3 Data" not in wb.sheetnames:
        return None, None
    ws = wb["Page 3 Data"]
    rows = list(ws.iter_rows(values_only=True))

    last = None
    for row in rows:
        if row and row[0] is not None and str(row[0]).strip():
            last = row
    if last is None or len(last) < 8:
        return None, None

    label = str(last[0]).strip()
    m = re.match(r"(\d{2,4}):Q([1-4])", label)
    if not m:
        return None, None
    yy = int(m.group(1))
    q = int(m.group(2))
    year = 2000 + yy if yy < 100 else yy

    total = last[7]
    if total is None:
        return None, None
    try:
        total = float(total)
    except (TypeError, ValueError):
        return None, None

    quarter = f"q{q}"
    return quarter, year, total


def format_value(total_trillions):
    """Format total debt as e.g. '19.105T'."""
    return f"{total_trillions:.3f}T"


def main(dry_run=False):
    if openpyxl is None:
        print("openpyxl is required. Install with: pip install openpyxl")
        sys.exit(1)

    url = latest_hhd_url()
    if not url:
        print("  Could not locate a recent NY Fed household-debt XLSX; skipping")
        return

    print(f"Fetching HHD report: {url}")
    try:
        resp = http_get(url, timeout=60)
        resp.raise_for_status()
        xlsx_bytes = resp.content
    except Exception as e:
        print(f"  Error downloading HHD report: {e}")
        return

    parsed = parse_hhd(xlsx_bytes)
    if not parsed:
        print("  No usable household-debt data parsed from report")
        return

    quarter, year, total = parsed
    value = format_value(total)
    print(f"  Total household debt {year} {quarter}: {value}")

    if dry_run:
        import json

        print(json.dumps({str(year): {quarter: value}}, indent=2))
        return

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, INDICATOR_ID, AGENCY)
    if indicator is None:
        print(f"  Indicator '{INDICATOR_ID}' (agency={AGENCY}) not found in JSON")
        sys.exit(1)

    changed = set_monthly_value(indicator, year, quarter, value)
    if changed:
        now = datetime.now(timezone.utc)
        indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        indicator["releaseTimeISO"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        print(f"  Set {year} {quarter} = {value}")
    else:
        print(f"  {year} {quarter} already {value}; no change")
        return

    data["lastUpdated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    atomic_write_json(FINANCIALS_PATH, data)
    print(f"\nSaved to {FINANCIALS_PATH}")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)
