#!/usr/bin/env python3
"""
Fetch the latest monthly total TEU container volume for the Port of Los
Angeles from FetchSeries' public XLSX mirror and update the
"port-teu-volume" indicator (agency == "Port of LA/Long Beach") in
json/financials-data.json.

FetchSeries mirrors the Port of Los Angeles' official monthly container
statistics as a freely downloadable XLSX
(https://fetchseries.com/shipping/los-angeles-port/los-angeles-port.xlsx),
no login or API key required. This fetcher downloads it, reads the
"Total throughput" sheet, and records the latest month's Total TEUs.

Usage:
    python3 scripts/fetch_port_teu.py            # fetch and update
    python3 scripts/fetch_port_teu.py --dry-run  # preview changes
"""
from __future__ import annotations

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

INDICATOR_ID = "port-teu-volume"
AGENCY = "Port of LA/Long Beach"

XLSX_URL = (
    "https://fetchseries.com/shipping/los-angeles-port/los-angeles-port.xlsx"
)


def fetch_latest_teu(xlsx_bytes):
    """Return (year, month_name, total_teus) for the latest month.

    Reads the "Total throughput" sheet and takes the last data row.
    Returns (None, None, None) when no usable data is found.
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

    if "Total throughput" not in wb.sheetnames:
        return None, None, None
    ws = wb["Total throughput"]
    rows = list(ws.iter_rows(values_only=True))

    # Find the header row ("Date string" / "Total TEUs").
    header_idx = None
    for i, row in enumerate(rows[:8]):
        if row and str(row[0]).strip() == "Date string":
            header_idx = i
            break
    if header_idx is None:
        return None, None, None

    # Last non-empty data row.
    last = None
    for row in rows[header_idx + 1:]:
        if row and row[0] is not None and str(row[0]).strip():
            last = row
    if last is None or len(last) < 3:
        return None, None, None

    date_cell = last[0]
    total = last[2]
    if total is None:
        return None, None, None

    # date_cell may be a datetime or an ISO date string.
    from datetime import datetime as _dt

    if isinstance(date_cell, _dt):
        dt = date_cell
    else:
        try:
            dt = _dt.strptime(str(date_cell).strip()[:10], "%Y-%m-%d")
        except (TypeError, ValueError):
            return None, None, None

    try:
        total = float(total)
    except (TypeError, ValueError):
        return None, None, None

    month = __import__("calendar").month_name[dt.month].lower()
    return dt.year, month, total


def format_value(total_teus):
    """Format as ``1,026,871.65`` (comma + 2 decimals)."""
    return f"{total_teus:,.2f}"


def main(dry_run=False):
    if openpyxl is None:
        print("openpyxl is required. Install with: pip install openpyxl")
        sys.exit(1)

    print(f"Fetching Port of LA TEU data: {XLSX_URL}")
    try:
        resp = http_get(XLSX_URL, timeout=60)
        resp.raise_for_status()
        xlsx_bytes = resp.content
    except Exception as e:
        print(f"  Error downloading XLSX: {e}")
        return

    parsed = fetch_latest_teu(xlsx_bytes)
    if not parsed[0]:
        print("  No usable TEU data parsed from XLSX")
        return

    year, month, total = parsed
    value = format_value(total)
    print(f"  Total TEUs {year} {month}: {value}")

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
