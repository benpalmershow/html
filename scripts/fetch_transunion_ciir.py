#!/usr/bin/env python3
"""
Fetch the TransUnion Credit Industry Insights Report (CIIR) average credit
card balance per borrower and update json/financials-data.json.

The CIIR is published quarterly (roughly 5-7 weeks after each quarter ends)
as a press release on the TransUnion newsroom. Each release contains a
"Credit Card Trends" table with an "Average Debt Per Borrower" row showing
the latest quarter plus the same quarter for the three prior years.

There is no public API, so this fetcher:
  1. Scrapes the newsroom sitemap to find all CIIR press-release URLs.
  2. Extracts quarter/year from each URL (handles custom slugs like
     "k-shaped-q1-2026-ciir").
  3. Selects the most recent quarter's CIIR.
  4. Fetches that page and parses the "Average Debt Per Borrower" row
     (first occurrence = credit card; the second is unsecured personal
     loans).
  5. Writes all four quarter values (handles TransUnion revisions).

Updates the "average-credit-card-balance" indicator (category: Consumer
Indicators, agency: TransUnion) with quarterly_levels set so the card
renders QoQ/YoY changes.

Usage:
    python3 scripts/fetch_transunion_ciir.py            # update the JSON
    python3 scripts/fetch_transunion_ciir.py --dry-run  # preview without writing
"""

import argparse
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import atomic_write_json, http_get

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

SITEMAP_URL = "https://newsroom.transunion.com/sitemap.xml"
INDICATOR_ID = "average-credit-card-balance"
INDICATOR_AGENCY = "TransUnion"

QUARTER_KEY = {1: "q1", 2: "q2", 3: "q3", 4: "q4"}

# Extract quarter/year from CIIR URLs like:
#   q3-2026-ciir, Q2-2026-CIIR, k-shaped-q1-2026-ciir, q4-2025-ciir
CIIR_QUARTER_RE = re.compile(r"q([1-4])-(\d{4})", re.IGNORECASE)

# Dollar amounts inside the "Average Debt Per Borrower" table row.
DOLLAR_RE = re.compile(r"\$([\d,]+)")

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def fetch_text(url):
    return http_get(url).text


def parse_sitemap_ciir_entries(sitemap_xml):
    """Return list of {url, year, quarter, lastmod} for CIIR press releases."""
    entries = []
    url_blocks = re.findall(r"<url>(.*?)</url>", sitemap_xml, re.DOTALL | re.IGNORECASE)
    for block in url_blocks:
        if "ciir" not in block.lower():
            continue
        loc = re.search(r"<loc>(.*?)</loc>", block, re.DOTALL | re.IGNORECASE)
        lastmod = re.search(r"<lastmod>(.*?)</lastmod>", block, re.DOTALL | re.IGNORECASE)
        if not loc:
            continue
        url = loc.group(1).strip()
        qm = CIIR_QUARTER_RE.search(url)
        if not qm:
            continue
        quarter_num = int(qm.group(1))
        year = int(qm.group(2))
        entries.append({
            "url": url,
            "year": year,
            "quarter_num": quarter_num,
            "quarter": QUARTER_KEY[quarter_num],
            "lastmod": lastmod.group(1).strip() if lastmod else "",
        })
    # De-duplicate by (year, quarter_num), keeping the entry with the latest lastmod.
    by_key = {}
    for e in entries:
        key = (e["year"], e["quarter_num"])
        existing = by_key.get(key)
        if existing is None or e["lastmod"] > existing["lastmod"]:
            by_key[key] = e
    # Sort by (year, quarter_num) descending so the most recent quarter is first.
    return sorted(by_key.values(), key=lambda e: (e["year"], e["quarter_num"]), reverse=True)


def parse_average_debt_per_borrower(html):
    """Extract the 4 dollar values from the first 'Average Debt Per Borrower' row.

    The first occurrence in the page is the credit-card table; the second is
    the unsecured-personal-loan table. Values are ordered latest quarter first,
    then the same quarter for the three prior years.
    """
    idx = html.find("Average Debt Per Borrower")
    if idx < 0:
        return []
    tr_start = html.rfind("<tr", 0, idx)
    tr_end = html.find("</tr>", idx)
    if tr_start < 0 or tr_end < 0:
        return []
    row_html = html[tr_start:tr_end + 5]
    amounts = DOLLAR_RE.findall(row_html)
    # Normalize: strip commas, keep as strings like "6,678" for JSON consistency.
    return [a for a in amounts if a]


def find_indicator(data):
    for idx in data.get("indices", []):
        if idx.get("id") == INDICATOR_ID and idx.get("agency") == INDICATOR_AGENCY:
            return idx
    return None


def main():
    parser = argparse.ArgumentParser(
        description="Fetch TransUnion CIIR average credit card balance into financials-data.json.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview changes without writing financials-data.json",
    )
    args = parser.parse_args()

    # 1. Find the latest CIIR press release from the sitemap.
    try:
        sitemap_xml = fetch_text(SITEMAP_URL)
    except requests.RequestException as e:
        logger.error("Could not fetch sitemap %s: %s", SITEMAP_URL, e)
        return

    ciir_entries = parse_sitemap_ciir_entries(sitemap_xml)
    if not ciir_entries:
        logger.warning("No CIIR press releases found in sitemap; nothing to update.")
        return

    latest = ciir_entries[0]
    logger.info(
        "Latest CIIR: %s %d Q%d (%s)",
        latest["quarter"], latest["year"], latest["quarter_num"], latest["url"],
    )

    # 2. Fetch the CIIR page and parse the credit-card average debt row.
    try:
        html = fetch_text(latest["url"])
    except requests.RequestException as e:
        logger.error("Could not fetch CIIR page %s: %s", latest["url"], e)
        return

    amounts = parse_average_debt_per_borrower(html)
    if len(amounts) < 1:
        logger.warning("Could not parse 'Average Debt Per Borrower' from %s; layout may have changed.", latest["url"])
        return

    # 3. Load JSON and update the indicator.
    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    indicator = find_indicator(data)
    if indicator is None:
        logger.error("Indicator '%s' (%s) not found in financials-data.json", INDICATOR_ID, INDICATOR_AGENCY)
        return

    # Ensure quarterly_levels is set for QoQ/YoY rendering.
    indicator["quarterly_levels"] = True

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    # The 4 amounts correspond to: latest quarter, year-1, year-2, year-3 (same quarter).
    changes = []
    for i, amount in enumerate(amounts[:4]):
        year = latest["year"] - i
        q_key = latest["quarter"]
        year_str = str(year)
        year_obj = indicator.setdefault(year_str, {})
        # Re-insert comma formatting for JSON consistency.
        formatted = f"{int(amount.replace(',', '')):,}"
        existing = year_obj.get(q_key)
        if existing != formatted:
            year_obj[q_key] = formatted
            changes.append(f"{year_str} {q_key}: {existing} -> {formatted}")

    if not changes:
        logger.info("No changes; latest CIIR data already up to date.")
        return

    # Update metadata.
    indicator["lastUpdated"] = now_iso
    indicator["url"] = latest["url"]
    # Use the sitemap lastmod date as the release timestamp (date-only, set to noon UTC).
    release_iso = f"{latest['lastmod']}T12:00:00Z" if latest["lastmod"] else now_iso
    indicator["releaseTimeISO"] = release_iso
    indicator["releaseTimeZone"] = "America/Chicago"
    indicator["newMonth"] = True
    data["lastUpdated"] = now_iso

    if args.dry_run:
        print("Dry run: JSON not written.")
        for c in changes:
            print("  -", c)
        return

    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s (%d change(s))", FINANCIALS_PATH, len(changes))
    for c in changes:
        print("  -", c)


if __name__ == "__main__":
    main()
