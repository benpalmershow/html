#!/usr/bin/env python3
"""
Fetch the latest USDA World Agricultural Supply and Demand Estimates (WASDE)
report and update the "wasde-agricultural-supply" indicator (agency == "USDA")
in json/financials-data.json.

The USDA National Agricultural Library (ESMIS) publishes each monthly WASDE
report as a public .txt file (no API key required). This fetcher discovers the
latest report from the ESMIS WASDE publication page, downloads the .txt, and
records the U.S. ending stocks (million bushels) for corn, soybeans, and wheat
from the latest projection column.

Stored value format: ``Corn: 1,858mb / Soy: 300mb / Wheat: 748mb``

Usage:
    python3 scripts/fetch_wasde.py            # fetch and update
    python3 scripts/fetch_wasde.py --dry-run  # preview changes
"""
from __future__ import annotations

import gzip
import csv
import io
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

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

INDICATOR_ID = "wasde-agricultural-supply"
AGENCY = "USDA"

ESMIS_PAGE = (
    "https://esmis.nal.usda.gov/publication/world-agricultural-supply-and-demand-estimates"
    "?items_per_page=20&page=0"
)

# Full-history WASDE values mirror (official USDA ESMIS data, July 2010 - present),
# one gzipped CSV download with no API key. Used only for backfilling history.
WASDE_CSV_URL = (
    "https://github.com/rossi-diego/usda-reports-dashboard/"
    "releases/download/data-2026-12/wasde__values__v1.csv.gz"
)

# Crops to track, mapped to (section header, optional sub-marker). The
# sub-marker is used when a section contains multiple balance sheets (e.g.
# Feed Grains then Corn) and we want the specific crop's table.
CROPS = [
    ("Corn", "U.S. Feed Grain and Corn Supply and Use", "CORN"),
    ("Soybeans", "U.S. Soybeans and Products Supply and Use", None),
    ("Wheat", "U.S. Wheat Supply and Use", None),
]


def latest_wasde_url():
    """Return the URL of the latest WASDE .txt report from ESMIS."""
    try:
        html = http_get_text(ESMIS_PAGE, timeout=30)
    except Exception as e:
        print(f"  Could not fetch ESMIS WASDE page: {e}")
        return None

    soup = BeautifulSoup(html, "html.parser")
    # Links are sorted newest first; take the first .txt match.
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if "release-files" not in href:
            continue
        if href.lower().endswith(".txt") and "wasde" in href.lower():
            return "https://esmis.nal.usda.gov" + href if href.startswith("/") else href
    return None


def _last_int_on_line(line):
    """Return the last integer on a line, or None."""
    nums = re.findall(r"\d[\d,]*", line)
    if not nums:
        return None
    return int(nums[-1].replace(",", ""))


def _crop_ending_stocks(text, section_header, sub_marker=None):
    """Find a crop's U.S. ending stocks (million bushels) within its section.

    Returns the last projection-column value (latest), or None. The first
    ``Ending Stocks`` row after the section (and sub-marker, when given) is
    the main U.S. balance sheet; later ones belong to by-class/by-type
    breakdowns and are ignored.
    """
    idx = text.find(section_header)
    if idx == -1:
        return None
    window = text[idx: idx + 6000]
    if sub_marker:
        sub_idx = window.find(sub_marker)
        if sub_idx != -1:
            window = window[sub_idx:]
    for line in window.splitlines():
        if "Ending Stocks" in line:
            value = _last_int_on_line(line)
            if value is not None:
                return value
    return None


def parse_wasde(text):
    """Parse corn/soy/wheat US ending stocks from WASDE report text.

    Returns a dict {crop: ending_stocks_mb} for any crops found.
    """
    result = {}
    for crop, header, sub_marker in CROPS:
        value = _crop_ending_stocks(text, header, sub_marker)
        if value is not None:
            result[crop] = value
    return result


def format_value(stocks):
    """Build the stored value string, e.g. 'Corn: 1,858mb / Soy: 300mb / Wheat: 748mb'."""
    parts = []
    for crop in ("Corn", "Soybeans", "Wheat"):
        label = {"Corn": "Corn", "Soybeans": "Soy", "Wheat": "Wheat"}[crop]
        if crop in stocks:
            parts.append(f"{label}: {stocks[crop]:,}mb")
    return " / ".join(parts)


def main(dry_run=False):
    url = latest_wasde_url()
    if not url:
        print("  Could not locate a recent WASDE .txt report; skipping")
        return

    print(f"Fetching WASDE report: {url}")
    try:
        resp = http_get(url, timeout=60)
        resp.raise_for_status()
        text = resp.text
    except Exception as e:
        print(f"  Error downloading WASDE report: {e}")
        return

    stocks = parse_wasde(text)
    if not stocks:
        print("  No usable WASDE data parsed from report")
        return

    value = format_value(stocks)
    print(f"  WASDE ending stocks (mb): {value}")

    # Report date from the URL: wasde1226.txt -> December 2026.
    m = re.search(r"wasde(\d{2})(\d{2})\.txt", url)
    if m:
        month_num = int(m.group(1))
        year = 2000 + int(m.group(2))
    else:
        now = datetime.now(timezone.utc)
        month_num, year = now.month, now.year

    from calendar import month_name
    month = month_name[month_num].lower()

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
