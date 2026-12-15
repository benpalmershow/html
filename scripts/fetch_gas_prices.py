#!/usr/bin/env python3
"""
Fetch U.S. retail gasoline prices from EIA API v2 and update financials-data.json.

Uses EIA Open Data API v2 endpoint: /v2/petroleum/pri/gnd/data
Series: EMM_EPM0_PTE_NUS_DPG (U.S. All Grades All Formulations Retail Gasoline
Prices, weekly, dollars per gallon). Weekly readings are averaged by month,
matching the convention used for U.S. Petroleum Exports.
"""
import sys
from datetime import datetime, timezone
from pathlib import Path

from eia_utils import MONTH_NAMES, fetch_eia_series, require_api_key, weekly_to_monthly_averages
from fetch_utils import atomic_write_json, find_indicator, load_json, set_monthly_value

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"

EIA_ROUTE = "petroleum/pri/gnd"
SERIES_ID = "EMM_EPM0_PTE_NUS_DPG"


def format_value(value: float) -> str:
    """Format value as dollars per gallon with two decimals."""
    return f"{value:.2f}"


def main() -> int:
    api_key = require_api_key()
    if not api_key:
        print("Error: EIA_API_KEY environment variable not set.")
        print("Get your free key at https://www.eia.gov/opendata/register.php")
        return 1
    print(f"Fetching {SERIES_ID} from EIA API...")

    try:
        observations = fetch_eia_series(EIA_ROUTE, SERIES_ID, api_key, limit=520)  # ~10 years of weekly data
    except Exception as e:
        print(f"Error fetching from EIA API: {e}")
        return 1

    if not observations:
        print("No data returned from EIA API")
        return 1

    monthly_averages = weekly_to_monthly_averages(observations)
    if not monthly_averages:
        print("No monthly averages computed")
        return 1

    data = load_json(FINANCIALS_PATH)

    indicator = find_indicator(data, "retail-gasoline")
    if not indicator:
        print("Indicator 'retail-gasoline' not found in JSON")
        return 1

    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")

    updated_months = []
    for (year, month), avg_value in sorted(monthly_averages.items(), reverse=True):
        formatted = format_value(avg_value)
        if set_monthly_value(indicator, year, MONTH_NAMES[month - 1], formatted):
            updated_months.append(f"{year} {MONTH_NAMES[month - 1]}: {formatted}")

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
