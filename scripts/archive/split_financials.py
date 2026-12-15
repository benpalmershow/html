#!/usr/bin/env python3
"""
Split financials-data.json into:
- financials-data.json (non-prediction market indicators)
- financials-prediction-markets.json (prediction market indicators)
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_PATH = ROOT / "json" / "financials-data.json"
PRED_PATH = ROOT / "json" / "financials-prediction-markets.json"

with open(SRC_PATH, "r") as f:
    data = json.load(f)

prediction_markets = []
regular_indicators = []

for idx in data.get("indices", []):
    if idx.get("category") == "Prediction Markets":
        prediction_markets.append(idx)
    else:
        regular_indicators.append(idx)

# Write prediction markets file
pred_data = {
    "lastUpdated": data.get("lastUpdated"),
    "indices": prediction_markets
}
with open(PRED_PATH, "w") as f:
    json.dump(pred_data, f, indent=2)
print(f"Written {len(prediction_markets)} prediction market indicators to {PRED_PATH}")

# Write regular indicators back to financials-data.json
regular_data = {
    "lastUpdated": data.get("lastUpdated"),
    "indices": regular_indicators
}
with open(SRC_PATH, "w") as f:
    json.dump(regular_data, f, indent=2)
print(f"Written {len(regular_indicators)} regular indicators to {SRC_PATH}")