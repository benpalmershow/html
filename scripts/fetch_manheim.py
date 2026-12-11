#!/usr/bin/env python3
"""
Fetch the Manheim Used Vehicle Value Index (MUVVI) and update the
"used-vehicle-value-index" indicator (agency == "Manheim") in
json/financials-data.json.

Source: Cox Automotive's monthly "Manheim Used Vehicle Value Index: <Month>
<Year> Trends" insights article, which publishes the official full-month index
on the fifth business day of the following month. The article links a full
historical .xlsx ("Download the Data") whose DATA sheet contains every monthly
index value; Cox revises prior months in that sheet, so we rewrite the two most
recent calendar years from it to catch revisions. If the workbook is
unavailable we fall back to parsing the article sentence
"MUVVI) in <Month> was <value>".

Usage:
  python3 scripts/fetch_manheim.py            # fetch and update the JSON
  python3 scripts/fetch_manheim.py --dry-run  # preview changes without writing
"""
from fetch_utils import atomic_write_json, http_get
import argparse
import io
import json
import logging
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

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

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

INSIGHTS_URL_TEMPLATE = (
    "https://www.coxautoinc.com/insights/"
    "manheim-used-vehicle-value-index-{month}-{year}-trends/"
)

MONTHS = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]

# Matches e.g. "MUVVI) in October was 206.8" (full-month official reading).
VALUE_RE = re.compile(
    r"MUVVI\)\s+in\s+([A-Za-z]+)\s+was\s+(\d+(?:\.\d+)?)", re.IGNORECASE
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def previous_month(now):
    """Return (month_name, year) for the month before ``now``."""
    first_of_this_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    last_day_prev = first_of_this_month.replace(day=1) - timedelta(days=1)
    return MONTHS[last_day_prev.month - 1], last_day_prev.year


def fetch_article(url):
    resp = http_get(url)
    if resp.status_code == 404:
        # Article for the target month is not published yet (release is the
        # fifth business day of the following month). Treat as "nothing to do".
        return None
    return resp.text


def parse_full_month(html):
    """Return (month_name, value_str) from the article HTML, or (None, None)."""
    match = VALUE_RE.search(html)
    if not match:
        return None, None
    month = match.group(1).lower()
    value = match.group(2)
    return month, value


def find_data_xlsx_url(html):
    """Extract the 'Download the Data' .xlsx URL from the article HTML."""
    match = re.search(r'href="([^"]*Manheim[^"]*\.xlsx)"', html, re.IGNORECASE)
    if not match:
        return None
    url = match.group(1)
    if url.startswith("/"):
        url = "https://www.coxautoinc.com" + url
    return url


def parse_xlsx(content):
    """Parse the MUVVI workbook DATA sheet.

    Returns a list of (year, month_name, value_str) for every monthly row.
    """
    wb = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    ws = wb["DATA"] if "DATA" in wb.sheetnames else wb.worksheets[0]
    rows = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        dt, index_value = row[0], row[1]
        if isinstance(dt, datetime) and index_value is not None:
            rows.append((dt.year, MONTHS[dt.month - 1], f"{float(index_value):g}"))
    wb.close()
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    current_year = str(now.year)

    month_name, year = previous_month(now)
    url = INSIGHTS_URL_TEMPLATE.format(month=month_name, year=year)
    logger.info("Fetching %s", url)

    try:
        html = fetch_article(url)
    except requests.RequestException as e:
        logger.error("Could not fetch Manheim article %s: %s", url, e)
        sys.exit(1)

    if html is None:
        logger.info("Manheim article for %s %s not published yet; nothing to do", month_name, year)
        return

    # Prefer the full-history workbook linked from the article: it contains
    # revised values for prior months, unlike the single-month article text.
    updates = {}  # year -> {month: value}
    xlsx_url = find_data_xlsx_url(html)
    if xlsx_url:
        logger.info("Fetching MUVVI workbook %s", xlsx_url)
        try:
            resp = http_get(xlsx_url)
            rows = parse_xlsx(resp.content)
        except Exception as e:
            logger.warning("Could not fetch/parse workbook %s: %s", xlsx_url, e)
            rows = []
        if rows:
            latest_year = max(r[0] for r in rows)
            # Rewrite the two most recent calendar years so revisions (which
            # can touch the prior December/January boundary) are captured.
            keep_years = {latest_year, latest_year - 1}
            for row_year, row_month, row_value in rows:
                if row_year in keep_years:
                    updates.setdefault(str(row_year), {})[row_month] = row_value
            logger.info("Workbook provided %d month rows", len(rows))

    if not updates:
        # Fallback: parse the single full-month value from the article text.
        data_month, value = parse_full_month(html)
        if not data_month:
            logger.error("Could not parse full-month MUVVI value from %s", url)
            sys.exit(1)

        # Trust the month parsed from the article, falling back to the URL month.
        if data_month not in MONTHS:
            data_month = month_name
        data_year = current_year if year == now.year else str(year)
        updates[data_year] = {data_month: value}
        logger.info("Parsed %s %s = %s", data_year, data_month, value)

    data = json.loads(FINANCIALS_PATH.read_text())
    indicator = None
    for idx in data.get("indices", []):
        if idx.get("id") == "used-vehicle-value-index" and idx.get("agency") == "Manheim":
            indicator = idx
            break
    if indicator is None:
        logger.error("used-vehicle-value-index (Manheim) indicator not found")
        sys.exit(1)

    changed = False
    new_month_set = False
    for year_key, months in updates.items():
        year_obj = indicator.setdefault(year_key, {})
        for month_key, month_value in months.items():
            if year_obj.get(month_key) != month_value:
                if month_key not in year_obj:
                    new_month_set = True
                year_obj[month_key] = month_value
                changed = True
                logger.info("Set %s %s = %s", year_key, month_key, month_value)
    indicator["newMonth"] = new_month_set

    if args.dry_run:
        print(json.dumps(updates, indent=2))
        return

    if not changed:
        logger.info("No Manheim data changes; skipping write")
        return

    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    indicator["releaseTimeISO"] = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()