#!/usr/bin/env python3
"""
Fetch economic indicators from the BLS Public Data API and update
financials-data.json.

Requires BLS_API_KEY environment variable.
Get a key at: https://www.bls.gov/developers/

Updates indicators sourced from BLS. PPI is mapped to WPUFD4, the
seasonally adjusted Final Demand Producer Price Index (the BLS source
series for the headline PPI).
"""

import json
from fetch_utils import atomic_write_json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

from dotenv import load_dotenv
load_dotenv()

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
BLS_API_KEY = os.environ.get("BLS_API_KEY")

if not BLS_API_KEY:
    print("Error: BLS_API_KEY environment variable not set.")
    print("Get a key at https://www.bls.gov/developers/")
    sys.exit(1)

# Indicator name -> BLS series ID.
# PPI is intentionally excluded: it is sourced from FRED (PPIFIS, seasonally
# adjusted) via scripts/fetch_fred.py. BLS WPUFD4 carries a different vintage
# (preliminary) value than FRED PPIFIS, so the BLS workflow must not clobber it.
INDICATOR_MAP = {
    # JOLTS is not exposed under the short FRED-style IDs in the public API;
    # use the flat-file series ID for Job Openings: Total Nonfarm (SA, level
    # in thousands). The same series is JTSJOL on FRED.
    "Job Openings": "JTS000000000000000JOL",
    # Employment Situation (released first Friday 8:30 AM ET)
    # Unemployment Rate, SA (LNS14000000)
    "Unemployment Rate": "LNS14000000",
    # Nonfarm Payrolls / Total Nonfarm Employment, SA (CES0000000001) - in thousands
    "Jobs": "CES0000000001",
    # Average Hourly Earnings, SA (CES0500000003) - in dollars
    "Average Hourly Earnings": "CES0500000003",
}

# Indicators whose BLS values are reported in thousands and need *1000 to match
# the stored units (e.g. Job Openings stored as "7,240,000", Jobs stored as "159,293,000").
THOUSANDS_INDICATORS = {"Job Openings", "Jobs"}

# Per-indicator decimal precision for BLS values (overrides generic .3f default)
BLS_DECIMALS = {
    "Unemployment Rate": 1,
    "Average Hourly Earnings": 2,
}

# Per-indicator metadata for source URLs and explanations
INDICATOR_META = {
    "Job Openings": {
        "source_url": "https://www.bls.gov/jlt/",
        "explanation": "Job Openings and Labor Turnover Survey (JOLTS): Job Openings, Total Nonfarm, level. Sourced from the BLS JOLTS release (series JTSJOL).",
    },
    "Unemployment Rate": {
        "source_url": "https://www.bls.gov/cps/",
        "explanation": "The official unemployment rate (U-3) from the Current Population Survey (CPS), seasonally adjusted. Published monthly in the BLS Employment Situation report. Represents the percentage of the labor force that is jobless and actively seeking work.",
    },
    "Jobs": {
        "source_url": "https://www.bls.gov/ces/",
        "explanation": "Total nonfarm payroll employment from the Current Employment Statistics (CES) survey, seasonally adjusted. Published monthly in the BLS Employment Situation report. The key measure of net job creation in the U.S. economy.",
    },
    "Average Hourly Earnings": {
        "source_url": "https://www.bls.gov/ces/",
        "explanation": "Average hourly earnings of all employees on private nonfarm payrolls, seasonally adjusted. Published monthly in the BLS Employment Situation report. A key indicator of wage growth and labor market tightness.",
    },
}

MONTH_MAP = {
    "01": "january", "02": "february", "03": "march", "04": "april",
    "05": "may", "06": "june", "07": "july", "08": "august",
    "09": "september", "10": "october", "11": "november", "12": "december",
}


def fetch_bls_series(series_id, start_year, end_year):
    """Return the BLS observations for a series as a list of dicts."""
    url = "https://api.bls.gov/publicAPI/v2/timeseries/data/"
    payload = {
        "seriesid": [series_id],
        "registrationkey": BLS_API_KEY,
        "startyear": str(start_year),
        "endyear": str(end_year),
    }
    try:
        resp = requests.post(url, json=payload, timeout=30)
        resp.raise_for_status()
    except Exception as e:
        print(f"  Error fetching {series_id}: {e}")
        return []
    data = resp.json()
    if data.get("status") != "REQUEST_SUCCEEDED":
        print(f"  BLS API error for {series_id}: {data.get('message')}")
        return []
    series = data.get("Results", {}).get("series", [])
    if not series:
        return []
    return series[0].get("data", [])


def update_financials():
    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    this_year = now.year

    updates = []

    for indicator_name, series_id in INDICATOR_MAP.items():
        print(f"Fetching {indicator_name} ({series_id})...")

        observations = fetch_bls_series(series_id, this_year - 1, this_year)
        if not observations:
            print(f"  No data for {indicator_name}")
            continue

        # Rebuild monthly storage as nested year -> month -> value.
        by_year = {}
        for obs in observations:
            val = obs.get("value")
            if not val or val == ".":
                continue
            year = obs.get("year")
            period = obs.get("period", "")
            if not period.startswith("M"):
                continue
            month = MONTH_MAP.get(period[1:])
            if not month or not year:
                continue
            try:
                fval = float(val)
            except ValueError:
                continue
            if indicator_name in THOUSANDS_INDICATORS:
                fval = fval * 1000.0
                by_year.setdefault(year, {})[month] = f"{int(round(fval)):,}"
            else:
                decimals = BLS_DECIMALS.get(indicator_name, 3)
                by_year.setdefault(year, {})[month] = f"{fval:.{decimals}f}"

        found = False
        for idx in data.get("indices", []):
            if idx.get("name") == indicator_name:
                before = {k: v for k, v in idx.items() if k.isdigit() or k in MONTH_MAP.values()}
                had_new_month = any(
                    month not in (idx.get(year) or {})
                    for year, months in by_year.items()
                    for month in months
                )
                # Drop any stale flat month keys (march, april, ...) and
                # replace monthly storage with consistent nested year objects.
                for k in list(idx.keys()):
                    if k in MONTH_MAP.values():
                        del idx[k]
                idx.update(by_year)
                after = {k: v for k, v in idx.items() if k.isdigit()}

                meta = INDICATOR_META.get(indicator_name, {})
                idx["agency"] = "BLS"
                idx["source_url"] = meta.get("source_url", "https://www.bls.gov/")
                idx["explanation"] = meta.get("explanation", "")
                idx["change"] = ""
                found = True
                if before != after:
                    idx["lastUpdated"] = now_iso
                    idx["newMonth"] = had_new_month
                    updates.append(
                        f"{indicator_name}: updated from BLS ({series_id})"
                    )
                break

        if not found:
            print(f"  Indicator '{indicator_name}' not found in JSON")

    print(f"\nUpdated {len(updates)} indicator(s):")
    for u in updates:
        print(f"  - {u}")

    if not updates:
        print("\nNo BLS data changes; skipping write")
        return

    data["lastUpdated"] = now_iso

    atomic_write_json(FINANCIALS_PATH, data)

    print(f"\nSaved to {FINANCIALS_PATH}")


if __name__ == "__main__":
    update_financials()
