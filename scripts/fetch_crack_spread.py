#!/usr/bin/env python3
"""Fetch the EIA 3:2:1 Gulf Coast crack spread and update financials-data.json."""
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import ALT_USER_AGENT, atomic_write_json, find_indicator, http_get, load_json, set_monthly_value

ROOT = Path(__file__).resolve().parent.parent
FIN = ROOT / "json" / "financials-data.json"
PRICES_URL = "https://www.eia.gov/todayinEnergy/prices.php"


def main() -> int:
    data = load_json(FIN)
    indicator = find_indicator(data, "crack-margin")
    if indicator is None:
        print("Indicator 'crack-margin' not found in JSON")
        return 1

    now = datetime.now(timezone.utc)
    current_month = now.strftime("%B").lower()

    last_updated_str = indicator.get("lastUpdated")
    if last_updated_str:
        try:
            last_updated = datetime.fromisoformat(last_updated_str.replace("Z", "+00:00"))
            if last_updated.year == now.year and last_updated.month == now.month:
                if (now - last_updated).total_seconds() < 24 * 3600:
                    print("crack spread updated today; skipping fetch")
                    return 0
        except ValueError:
            pass

    resp = http_get(PRICES_URL, headers={"User-Agent": ALT_USER_AGENT}, timeout=30)
    resp.raise_for_status()
    match = re.search(r"3:2:1 Crack Spread.*?Gulf Coast \(LLS\).*?d1\">([\d.]+)", resp.text, re.S)
    if not match:
        print("could not parse crack spread")
        return 1
    val = match.group(1)

    changed = set_monthly_value(indicator, now.year, current_month, val)
    if not changed:
        print("crack spread unchanged; skipping write")
        return 0

    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:00:00Z")
    indicator["explanation"] = (
        indicator["explanation"].split("Current Gulf Coast")[0]
        + f"Current Gulf Coast (LLS) 3:2:1 crack spread: ${val}/barrel."
    )
    print("updated crack spread to", val)
    atomic_write_json(FIN, data)
    return 0


if __name__ == "__main__":
    sys.exit(main())
