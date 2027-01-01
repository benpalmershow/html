#!/usr/bin/env python3
"""Fetch the USDA AMS urea price and update the "urea-price" indicator.

Source: USDA AMS Oklahoma Production Cost Report (ams_3621.pdf), a bi-weekly
report whose Fertilizer table lists the Urea (46-0-0) distributor average.
The stored monthly value is the latest report in the month (the bi-weekly
report overwrites mid-month, then the month-end report is final). No API key
required.
"""
from fetch_utils import MONTH_MAP, atomic_write_json, find_indicator, http_get, load_json, set_monthly_value
import argparse
import io
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import pdfplumber
except ImportError:
    print("pdfplumber is required. Install with: pip install pdfplumber")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
REPORT_URL = "https://www.ams.usda.gov/mnreports/ams_3621.pdf"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def format_value(raw):
    value = float(raw.replace(",", ""))
    if value == int(value):
        return str(int(value))
    return f"{value:.2f}".rstrip("0")


def parse_urea_report(text):
    """Parse (year, month, urea_average) from extracted AMS report text."""
    date_match = re.search(r"week ending (\d{1,2})/(\d{1,2})/(\d{4})", text, re.IGNORECASE)
    urea_match = re.search(
        r"Urea \(46-0-0\)\s+Ask\s+[\d,]+\.\d+\s+-\s+[\d,]+\.\d+\s+([\d,]+\.\d+)", text
    )
    if not date_match or not urea_match:
        return None, None, None
    month_num, _day, year = (int(group) for group in date_match.groups())
    return year, MONTH_MAP[f"{month_num:02d}"], format_value(urea_match.group(1))


def fetch_latest_urea():
    """Return (year, month, value) from the latest AMS report PDF."""
    pdf_bytes = http_get(REPORT_URL, timeout=60).content
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
    return parse_urea_report(text)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "urea-price", "USDA")
    if indicator is None:
        logger.error("urea-price (USDA) indicator not found")
        sys.exit(1)

    # Daily gate (like fetch_crack_spread): the AMS report is bi-weekly, so
    # re-downloading the PDF every 5 minutes within a day is wasteful.
    now = datetime.now(timezone.utc)
    if not args.dry_run:
        try:
            last = datetime.fromisoformat(indicator["lastUpdated"].replace("Z", "+00:00"))
            if last.date() == now.date():
                logger.info("Urea updated today; skipping fetch")
                return
        except (KeyError, ValueError):
            pass

    year, month, value = fetch_latest_urea()
    if not month:
        logger.error("Could not parse urea price from AMS report")
        sys.exit(1)
    logger.info("Parsed %s %s = %s", year, month, value)

    had_new_month = indicator.get(str(year), {}).get(month) is None
    changed = set_monthly_value(indicator, year, month, value)
    indicator["newMonth"] = had_new_month if changed else False

    if args.dry_run:
        print(json.dumps({str(year): {month: value}}, indent=2))
        return

    if not changed:
        logger.info("No urea price changes; skipping write")
        return

    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    data["lastUpdated"] = indicator["lastUpdated"]
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()
