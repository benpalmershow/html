#!/usr/bin/env python3
"""
Fetch ADP Private Employment (Total Nonfarm Private Payroll Employment) from
FRED (series ADPMNUSNERSA, seasonally adjusted, monthly) and update the
"private-employment" indicator (agency == "ADP") in json/financials-data.json.

FRED serves the series as a public CSV with no API key required:
  https://fred.stlouisfed.org/graph/fredgraph.csv?id=ADPMNUSNERSA

The CSV contains the full revised history, so both the current and previous
calendar years are refreshed each run to catch revisions to prior-year months.

Usage:
  python3 scripts/fetch_adp.py            # fetch and update the JSON
  python3 scripts/fetch_adp.py --dry-run  # preview changes without writing
"""
from fetch_utils import ALT_USER_AGENT, MONTH_MAP, atomic_write_json, find_indicator, http_get, load_json, set_monthly_value
import argparse
import csv
import io
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
CSV_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=ADPMNUSNERSA"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def fetch_csv():
    resp = http_get(CSV_URL, headers={"User-Agent": ALT_USER_AGENT}, timeout=30)
    resp.raise_for_status()
    return resp.text


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    text = fetch_csv()
    reader = csv.DictReader(io.StringIO(text))
    rows = list(reader)

    now = datetime.now(timezone.utc)
    target_years = {str(now.year), str(now.year - 1)}

    # Collect latest value per month for the current and previous year so
    # revisions to prior-year months are picked up as well.
    updates = {}  # year -> {month: value}
    for r in rows:
        date_str = r.get("observation_date") or r.get("DATE") or r.get("date")
        val = r.get("ADPMNUSNERSA") or r.get("value")
        if not date_str or val in (None, "", "."):
            continue
        y, m = date_str.split("-")[:2]
        if y not in target_years:
            continue
        # FRED reports persons; format with thousands separators.
        try:
            n = int(float(val))
        except ValueError:
            continue
        updates.setdefault(y, {})[MONTH_MAP[m]] = f"{n:,}"

    if not updates:
        logger.warning("No ADP data found for recent years; FRED may not have published yet. Skipping write.")
        return

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "private-employment", "ADP")
    if indicator is None:
        logger.error("private-employment (ADP) indicator not found")
        sys.exit(1)

    changed = False
    for year_key, year_updates in updates.items():
        for month, value in year_updates.items():
            if set_monthly_value(indicator, year_key, month, value):
                changed = True
                logger.info("Set %s %s = %s", year_key, month, value)

    if args.dry_run:
        print(json.dumps(updates, indent=2))
        return

    if not changed:
        logger.info("No ADP data changes; skipping write")
        return

    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    iso = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    indicator["releaseTimeISO"] = iso
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()