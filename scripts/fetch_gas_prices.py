#!/usr/bin/env python3
"""
Fetch U.S. retail gasoline prices from EIA API v2 and update financials-data.json.

Uses EIA Open Data API v2 endpoint: /v2/petroleum/pri/gnd/data
Series: EMM_EPM0_PTE_NUS_DPG (U.S. All Grades All Formulations Retail Gasoline
Prices, weekly, dollars per gallon). Weekly readings are averaged by month,
matching the convention used for U.S. Petroleum Exports.
"""
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

from fetch_utils import atomic_write_json

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

EIA_API_BASE = "https://api.eia.gov/v2/petroleum/pri/gnd/data"
SERIES_ID = "EMM_EPM0_PTE_NUS_DPG"
MONTH_MAP = {
    "01": "january", "02": "february", "03": "march", "04": "april",
    "05": "may", "06": "june", "07": "july", "08": "august",
    "09": "september", "10": "october", "11": "november", "12": "december",
}


def fetch_eia_weekly(api_key: Optional[str] = None, limit: int = 520) -> List[Dict[str, Any]]:
    """Fetch latest weekly observations from EIA API v2."""
    params = {
        "frequency": "weekly",
        "data[0]": "value",
        "facets[series][]": SERIES_ID,
        "sort[0][column]": "period",
        "sort[0][direction]": "desc",
        "length": str(limit),
    }
    if api_key:
        params["api_key"] = api_key

    resp = requests.get(EIA_API_BASE, params=params, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    return data.get("response", {}).get("data", [])


def get_latest_monthly_averages(observations: List[Dict[str, Any]]) -> Dict[Tuple[int, int], float]:
    """Group weekly observations by month and compute monthly averages."""
    monthly: dict[tuple[int, int], list[float]] = {}
    for obs in observations:
        period = obs.get("period")
        val = obs.get("value")
        if not period or val is None:
            continue
        try:
            year = int(period[:4])
            month = int(period[5:7])
            fval = float(val)
        except (ValueError, IndexError):
            continue
        monthly.setdefault((year, month), []).append(fval)

    averages = {}
    for (year, month), values in monthly.items():
        if values:
            averages[(year, month)] = sum(values) / len(values)
    return averages


def format_value(value: float) -> str:
    """Format value as dollars per gallon with two decimals."""
    return f"{value:.2f}"


def find_indicator(data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Find the retail gasoline indicator in financials-data.json."""
    for idx in data.get("indices", []):
        if idx.get("id") == "retail-gasoline":
            return idx
    return None


def main() -> int:
    api_key = os.environ.get("EIA_API_KEY")
    if not api_key:
        print("Error: EIA_API_KEY environment variable not set.")
        print("Get your free key at https://www.eia.gov/opendata/register.php")
        return 1
    print(f"Fetching {SERIES_ID} from EIA API...")

    try:
        observations = fetch_eia_weekly(api_key, limit=520)  # ~10 years of weekly data
    except Exception as e:
        print(f"Error fetching from EIA API: {e}")
        return 1

    if not observations:
        print("No data returned from EIA API")
        return 1

    monthly_averages = get_latest_monthly_averages(observations)
    if not monthly_averages:
        print("No monthly averages computed")
        return 1

    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    indicator = find_indicator(data)
    if not indicator:
        print("Indicator 'retail-gasoline' not found in JSON")
        return 1

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    updated_months = []
    for (year, month), avg_value in sorted(monthly_averages.items(), reverse=True):
        year_str = str(year)
        month_key = MONTH_MAP[f"{month:02d}"]
        formatted = format_value(avg_value)

        if year_str not in indicator:
            indicator[year_str] = {}

        existing = indicator[year_str].get(month_key)
        if existing != formatted:
            indicator[year_str][month_key] = formatted
            updated_months.append(f"{year_str} {month_key}: {formatted}")

    if updated_months:
        indicator["lastUpdated"] = now_iso
        indicator["newMonth"] = True
        data["lastUpdated"] = now_iso

        atomic_write_json(FINANCIALS_PATH, data)

        print(f"Updated {len(updated_months)} months:")
        for m in updated_months:
            print(f"  {m}")
        print(f"Saved to {FINANCIALS_PATH}")
    else:
        print("No changes (data already up to date)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
