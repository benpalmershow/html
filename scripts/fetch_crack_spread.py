#!/usr/bin/env python3
import json, re, sys
from datetime import datetime, timezone
from pathlib import Path
import requests
ROOT = Path(__file__).resolve().parent.parent
FIN = ROOT / "json" / "financials-data.json"
def main():
    r = requests.get("https://www.eia.gov/todayinEnergy/prices.php", timeout=30)
    r.raise_for_status()
    m = re.search(r"3:2:1 Crack Spread.*?Gulf Coast \(LLS\).*?d1\">([\d.]+)", r.text, re.S)
    if not m:
        print("could not parse crack spread"); sys.exit(1)
    val = m.group(1)
    data = json.loads(FIN.read_text())
    for ind in data["indices"]:
        if ind.get("id") == "crack-margin":
            now = datetime.now(timezone.utc)
            ind.setdefault(now.strftime("%Y"), {})
            ind[now.strftime("%Y")][now.strftime("%B").lower()] = val
            ind["lastUpdated"] = now.strftime("%Y-%m-%dT%H:00:00Z")
            ind["explanation"] = ind["explanation"].split("Current Gulf Coast")[0] + f"Current Gulf Coast (LLS) 3:2:1 crack spread: ${val}/barrel."
            print("updated crack spread to", val)
    FIN.write_text(json.dumps(data, indent=2))
if __name__ == "__main__":
    main()
