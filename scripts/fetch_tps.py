#!/usr/bin/env python3
"""
Fetch USCIS Form I-821 (Temporary Protected Status) applications approved
from the quarterly USCIS data library XLSX and update the
"tps-applications-approved" indicator (agency == "USCIS") in
json/financials-data.json.

USCIS publishes quarterly "Form I-821 ... Receipts, Approvals, Denials, and
Pending by Country of Designation" reports as XLSX files. This fetcher
discovers the latest report link on the USCIS Immigration and Citizenship
Data page, downloads it, and records the TOTAL approved count for the most
recent quarter that has data.

Usage:
    python3 scripts/fetch_tps.py            # fetch and update
    python3 scripts/fetch_tps.py --dry-run  # preview changes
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

from bs4 import BeautifulSoup
from fetch_utils import (
    atomic_write_json,
    find_indicator,
    http_get,
    http_get_text,
    load_json,
    set_monthly_value,
)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

INDICATOR_ID = "tps-applications-approved"
AGENCY = "USCIS"

USCIS_DATA_PAGE = (
    "https://www.uscis.gov/tools/reports-and-studies/immigration-and-citizenship-data"
)

# Quarter -> (quarter-end month name, fiscal quarter label)
QUARTER_MONTH = {
    1: "december",
    2: "march",
    3: "june",
    4: "september",
}

# Sheet column layout on the TOTAL row:
# 0=Country, then per quarter: Received, Approved, Denied, Pending.
Q_INDEX = {
    1: {"approved": 2},
    2: {"approved": 6},
    3: {"approved": 10},
    4: {"approved": 14},
}


def latest_i821_url():
    """Return the URL of the latest USCIS I-821 TPS quarterly XLSX.

    Scrapes the USCIS Immigration and Citizenship Data page for XLSX links
    whose text mentions Form I-821 / Temporary Protected Status and returns
    the first (newest) match. Falls back to a handful of predictable URL
    patterns if the page scrape fails.
    """
    try:
        html = http_get_text(USCIS_DATA_PAGE, timeout=30)
    except Exception as e:
        print(f"  Could not fetch USCIS data page: {e}")
        html = ""

    if html:
        soup = BeautifulSoup(html, "html.parser")
        for a in soup.find_all("a", href=True):
            href = a["href"]
            text = a.get_text(" ", strip=True)
            if "i821" in href.lower() and href.lower().endswith(".xlsx"):
                full = href if href.startswith("http") else "https://www.uscis.gov" + href
                if "temporary protected status" in text.lower() or "radp" in href.lower():
                    return full

    # Fallback: try predictable recent URL patterns.
    folders = ("document/data", "document/reports")
    suffixes = ("_v1.xlsx", ".xlsx")
    years = (2026, 2025)
    quarters = (4, 3, 2, 1)
    for year in years:
        for q in quarters:
            for folder in folders:
                for suffix in suffixes:
                    url = (
                        f"https://www.uscis.gov/sites/default/files/{folder}/"
                        f"i821_radp_fy{year}_q{q}{suffix}"
                    )
                    try:
                        resp = http_get(url, timeout=20)
                        if resp.status_code == 200 and resp.content:
                            print(f"  Fallback URL resolved: {url}")
                            return url
                    except Exception:
                        continue
    return None


def parse_i821(xlsx_bytes):
    """Parse the I-821 XLSX bytes and return (quarter_label, approved_count).

    ``quarter_label`` is like ``"Q4 FY2026"`` and ``approved_count`` is the
    TOTAL approved applications for that quarter, or (None, None) when no
    usable data is found.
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

    sheet_name = wb.sheetnames[0]
    ws = wb[sheet_name]
    rows = list(ws.iter_rows(values_only=True))

    # Find the header row containing "Country of Designation" and the period
    # row containing the fiscal year range.
    header_idx = None
    period_text = ""
    for i, row in enumerate(rows[:12]):
        joined = " ".join(str(c) for c in row if c is not None)
        if "Country of Designation" in joined:
            header_idx = i
        m = re.search(r"(October 1, \d{4}) - (September 30, \d{4})", joined)
        if m:
            period_text = m.group(0)

    if header_idx is None:
        return None, None

    # Determine fiscal year end from the period text: "October 1, 2025 -
    # September 30, 2026" -> FY2026 (year in which the fiscal year ends).
    fy_end = None
    m = re.search(r"September 30, (\d{4})", period_text)
    if m:
        fy_end = int(m.group(1))

    # Locate the TOTAL row immediately after the header.
    total_row = None
    for row in rows[header_idx + 1: header_idx + 4]:
        if row and str(row[0]).strip().upper() == "TOTAL":
            total_row = row
            break
    if total_row is None:
        return None, None

    # Pick the latest quarter with a non-zero approved count.
    for q in (4, 3, 2, 1):
        approved = total_row[Q_INDEX[q]["approved"]]
        if approved is not None:
            try:
                approved = int(approved)
            except (TypeError, ValueError):
                continue
            if approved > 0:
                quarter_label = f"Q{q} FY{fy_end}" if fy_end else f"Q{q}"
                return quarter_label, approved

    return None, None


def format_value(quarter_label, approved):
    """Build the stored value string, e.g. '8,741 (Q4 FY2026)'."""
    m = re.match(r"Q(\d) FY(\d{4})", quarter_label)
    if not m:
        return f"{approved:,} ({quarter_label})"
    q, fy = int(m.group(1)), int(m.group(2))
    month = QUARTER_MONTH[q]
    # Quarter-end calendar year: Q4 ends in Sep of FY end year; Q1 ends in Dec
    # of the prior calendar year, etc.
    if q == 1:
        year = fy - 1
    else:
        # Q2 ends Mar, Q3 ends Jun, Q4 ends Sep of FY end year.
        year = fy
    return month, year, f"{approved:,} ({quarter_label})"


def main(dry_run=False):
    if openpyxl is None:
        print("openpyxl is required. Install with: pip install openpyxl")
        sys.exit(1)

    url = latest_i821_url()
    if not url:
        print("  Could not locate a USCIS I-821 XLSX report; skipping")
        return

    print(f"Fetching TPS report: {url}")
    try:
        resp = http_get(url, timeout=60)
        resp.raise_for_status()
        xlsx_bytes = resp.content
    except Exception as e:
        print(f"  Error downloading I-821 report: {e}")
        return

    quarter_label, approved = parse_i821(xlsx_bytes)
    if not quarter_label or approved is None:
        print("  No usable TPS data parsed from report")
        return

    month, year, value = format_value(quarter_label, approved)
    print(f"  TPS {quarter_label} total approved: {approved:,} -> {value}")

    if dry_run:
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
    import json

    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)
