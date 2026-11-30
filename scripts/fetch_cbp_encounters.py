#!/usr/bin/env python3
"""Fetch and update monthly Southwest Land Border Encounters from CBP."""
from __future__ import annotations

import argparse
import csv
import io
import json
import logging
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import atomic_write_json, http_get

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
DATASET_PAGE = "https://www.cbp.gov/document/stats/southwest-land-border-encounters"
SOURCE_URL = "https://www.cbp.gov/newsroom/stats/southwest-land-border-encounters"
CSV_LINK_RE = re.compile(
    r"""href=["']([^"']*sbo-encounters[^"']*\.csv)["']""",
    re.IGNORECASE,
)

MONTHS = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)
MONTH_NUMBERS = {month[:3].upper(): index for index, month in enumerate(MONTHS, 1)}
REQUIRED_COLUMNS = {"Fiscal Year", "Month (abbv)", "Encounter Count"}

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def find_dataset_url(html: str) -> str:
    """Return the first (current) CBP encounters CSV linked from its dataset page."""
    for match in CSV_LINK_RE.finditer(html):
        url = match.group(1)
        if url.startswith("/"):
            return f"https://www.cbp.gov{url}"
        if url.startswith("https://www.cbp.gov/"):
            return url
    raise ValueError("No Southwest Land Border Encounters CSV link found on CBP dataset page")


def fiscal_period_to_calendar(fiscal_year: int, month: int) -> tuple[int, str]:
    """Map a fiscal-year month into the calendar-year/month JSON bucket."""
    calendar_year = fiscal_year - 1 if month >= 10 else fiscal_year
    return calendar_year, MONTHS[month - 1]


def parse_csv(text: str) -> dict[tuple[int, str], int]:
    """Aggregate disjoint CBP detail rows into monthly encounter totals."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    if not reader.fieldnames or not REQUIRED_COLUMNS.issubset(reader.fieldnames):
        raise ValueError(f"CBP CSV is missing required columns: {sorted(REQUIRED_COLUMNS)}")

    totals: dict[tuple[int, str], int] = defaultdict(int)
    row_count = 0
    for row in reader:
        fiscal_year_match = re.match(r"^\s*(\d{4})", row["Fiscal Year"] or "")
        month_number = MONTH_NUMBERS.get((row["Month (abbv)"] or "").strip().upper())
        if not fiscal_year_match or month_number is None:
            raise ValueError(f"Unrecognized CBP fiscal year/month row: {row}")
        try:
            count = int(row["Encounter Count"])
        except (TypeError, ValueError) as error:
            raise ValueError(f"Invalid CBP encounter count: {row}") from error
        if count < 0:
            raise ValueError(f"Negative CBP encounter count: {row}")

        period = fiscal_period_to_calendar(int(fiscal_year_match.group(1)), month_number)
        totals[period] += count
        row_count += 1

    if row_count == 0 or not totals:
        raise ValueError("CBP CSV contains no encounter records")
    return dict(totals)


def update_indicator(indicator: dict, totals: dict[tuple[int, str], int], now_iso: str) -> list[str]:
    changes = []
    added_month = False

    for (year, month), count in sorted(totals.items()):
        year_key = str(year)
        bucket = indicator.setdefault(year_key, {})
        value = f"{count:,}"
        existing = bucket.get(month)
        if existing == value:
            continue

        bucket[month] = value
        if existing is None:
            added_month = True
            changes.append(f"{year} {month}: {value} (new)")
        else:
            changes.append(f"{year} {month}: {existing} -> {value}")

    if changes:
        indicator["lastUpdated"] = now_iso
        indicator["releaseTimeISO"] = now_iso
        indicator["newMonth"] = added_month

    return changes


def fetch_totals() -> dict[tuple[int, str], int]:
    page_response = http_get(DATASET_PAGE)
    if page_response.status_code == 404:
        raise RuntimeError(f"CBP dataset page not found: {DATASET_PAGE}")
    csv_url = find_dataset_url(page_response.text)
    logger.info("Fetching CBP encounters CSV: %s", csv_url)

    csv_response = http_get(csv_url)
    if csv_response.status_code == 404:
        raise RuntimeError(f"CBP encounters CSV not found: {csv_url}")
    return parse_csv(csv_response.text)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    totals = fetch_totals()
    data = json.loads(FINANCIALS_PATH.read_text(encoding="utf-8"))
    indicator = next(
        (
            item for item in data.get("indices", [])
            if item.get("id") == "southern-border-encounters" and item.get("agency") == "CBP"
        ),
        None,
    )
    if indicator is None:
        raise ValueError("Southern Border Encounters (CBP) indicator not found in financials-data.json")

    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    changes = update_indicator(indicator, totals, now_iso)

    if args.dry_run:
        print(json.dumps(changes, indent=2))
        return
    if not changes:
        logger.info("No CBP encounter data changes; skipping write")
        return

    indicator["url"] = SOURCE_URL
    data["lastUpdated"] = now_iso
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated CBP encounters (%d month change(s))", len(changes))
    for change in changes:
        logger.info("%s", change)


if __name__ == "__main__":
    main()
