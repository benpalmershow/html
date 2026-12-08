#!/usr/bin/env python3
"""
Fetch Survey of Consumer Expectations (SCE) data from NY Fed and update financials-data.json.

The NY Fed publishes the SCE data as an Excel workbook at:
https://www.newyorkfed.org/medialibrary/interactives/sce/sce/downloads/data/frbny-sce-data.xlsx

The workbook contains multiple sheets with monthly data starting from June 2013.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from io import BytesIO

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

try:
    from openpyxl import load_workbook
except ImportError:
    print("openpyxl is required. Install with: pip install openpyxl")
    sys.exit(1)

from fetch_utils import atomic_write_json

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

SCE_URL = "https://www.newyorkfed.org/medialibrary/interactives/sce/sce/downloads/data/frbny-sce-data.xlsx"

MONTH_MAP = {
    "01": "january", "02": "february", "03": "march", "04": "april",
    "05": "may", "06": "june", "07": "july", "08": "august",
    "09": "september", "10": "october", "11": "november", "12": "december",
}

# Only SCE Inflation Expectations (1-Year)
SCE_INDICATORS = [
    # Inflation expectations (sheet: 'Inflation expectations')
    # Col 1: Median one-year ahead expected inflation rate
    ("Inflation expectations", 5, 1, "sce-inflation-1yr", "SCE Inflation Expectations (1-Year)", "Consumer Indicators", "#e74c3c", "NY Fed SCE", "Median one-year-ahead inflation expectations from the NY Fed Survey of Consumer Expectations"),
]


def parse_yyyymm(val):
    """Parse YYYYMM integer to (year, month_name)."""
    if val is None:
        return None, None
    try:
        yyyymm = int(val)
        year = yyyymm // 100
        month = yyyymm % 100
        if 1 <= month <= 12:
            return str(year), MONTH_MAP[f"{month:02d}"]
    except (ValueError, TypeError):
        pass
    return None, None


def fetch_sce_workbook():
    """Download and parse the SCE Excel workbook."""
    print(f"Fetching SCE data from {SCE_URL}...")
    resp = requests.get(SCE_URL, timeout=60, headers={"User-Agent": "howdy-stranger/1.0"})
    resp.raise_for_status()
    return load_workbook(BytesIO(resp.content))


def extract_series(ws, start_row, value_col):
    """Extract a time series from a worksheet starting at a given row and column."""
    series = {}
    for row in ws.iter_rows(min_row=start_row, values_only=True):
        date_val = row[0]
        if date_val is None:
            break
        year, month = parse_yyyymm(date_val)
        if year is None:
            continue
        value = row[value_col] if len(row) > value_col else None
        if value is not None:
            try:
                series[(year, month)] = float(value)
            except (ValueError, TypeError):
                continue
    return series


def format_value(value, decimals=1):
    """Format a numeric value with specified decimals."""
    if value == int(value):
        return f"{int(value):.0f}"
    return f"{value:.{decimals}f}".rstrip('0').rstrip('.')


def update_financials():
    wb = fetch_sce_workbook()

    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    updates = []
    indices = data.setdefault("indices", [])

    for (sheet_name, start_row, value_col, indicator_id, indicator_name, category, color, agency, description) in SCE_INDICATORS:
        if sheet_name not in wb.sheetnames:
            print(f"  Sheet '{sheet_name}' not found in workbook")
            continue

        ws = wb[sheet_name]
        series = extract_series(ws, start_row, value_col)
        if not series:
            print(f"  No data extracted from {sheet_name} col {value_col}")
            continue

        # Find or create indicator
        indicator = None
        for idx in indices:
            if idx.get("id") == indicator_id:
                indicator = idx
                break

        if indicator is None:
            indicator = {
                "id": indicator_id,
                "name": indicator_name,
                "category": category,
                "color": color,
                "agency": agency,
                "description": description,
                "explanation": "The NY Fed Survey of Consumer Expectations tracks median one-year-ahead inflation expectations from a nationally representative consumer panel. Because consumers' inflation beliefs drive wage demands and pricing behavior, this measure signals whether inflation expectations remain anchored near the Fed's 2% target or risk becoming unanchored.",
                "url": "https://www.newyorkfed.org/microeconomics/sce",
            }
            indices.append(indicator)
            print(f"  Created new indicator: {indicator_name}")

        had_new_month = False
        for (year, month), value in sorted(series.items(), reverse=True):
            existing = indicator.get(year, {}).get(month)
            formatted = format_value(value, decimals=1)
            if existing is None:
                if year not in indicator:
                    indicator[year] = {}
                indicator[year][month] = formatted
                had_new_month = True
                updates.append(f"{indicator_name} ({year} {month}): {formatted} (new)")
            elif existing != formatted:
                indicator[year][month] = formatted
                updates.append(f"{indicator_name} ({year} {month}): {existing} -> {formatted}")

        if had_new_month:
            indicator["newMonth"] = True
            indicator["lastUpdated"] = now_iso
        else:
            indicator["newMonth"] = False

    print(f"\nUpdated {len(updates)} values:")
    for u in updates:
        print(f"  - {u}")

    if not updates:
        print("\nNo SCE data changes; skipping write")
        return

    data["lastUpdated"] = now_iso
    atomic_write_json(FINANCIALS_PATH, data)
    print(f"\nSaved to {FINANCIALS_PATH}")


if __name__ == "__main__":
    update_financials()