#!/usr/bin/env python3
"""
Fetch-health watchdog.

Reads json/fetch-status.json (written by the fetch workflows via
scripts/update_fetch_status.py) and fails when a source has not run within its
expected cadence. This turns a silently-broken scheduler or source into a loud
red workflow instead of a quietly stale dataset.

Usage:
  python3 scripts/check_fetch_health.py              # exit 1 if anything is stale
  python3 scripts/check_fetch_health.py --warn-only   # report but always exit 0
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from fetch_utils import load_json

ROOT = Path(__file__).resolve().parent.parent
STATUS_PATH = ROOT / "json" / "fetch-status.json"

# workflow -> max age (hours) before it is considered stale.
EXPECTED = {
    "fetch-fred-daily": 26,
    "fetch-fred-weekly": 200,
    "fetch-fred-monthly": 960,
    "fetch-adp": 960,
    "fetch-bls": 960,
    "fetch-challenger": 960,
    "fetch-census": 960,
    "fetch-treasury": 26,
    "fetch-usda": 500,
    "fetch-other-indicators": 26,
    "fetch-cbp-encounters": 26,
    "fetch-manheim": 960,
    "fetch-housing-sentiment": 960,
    "fetch-transunion-ciir": 960,
    "fetch-earnings": 240,
    "fetch-13f": 2400,
    "fetch-fec": 300,
    "fetch-tps": 26,
    "fetch-household-debt": 26,
    "fetch-wasde": 26,
    "fetch-shipping": 26,
    "fetch-port-teu": 26,
    "fetch-crack-spread": 200,
    "fetch-petroleum-exports": 200,
    "fetch-gas-prices": 200,
    "fetch-consumer-confidence": 960,
    "fetch-sp500-pe": 960,
    "fetch-sce": 960,
    "fetch-zillow-days-on-market": 960,
    "fetch-median-home-price": 960,
    "fetch-realtime-unemployment": 960,
    "fetch-urea-price": 960,
    "fetch-copper-futures": 960,
    "fetch-workers-pay": 960,
    "fetch-sp-global-pmi": 960,
    "fetch-ism-manufacturing-pmi": 960,
    "fetch-ism-services-pmi": 960,
    "update-nfl-odds": 72,
    "fetch-world-cup": 6,
}

# Seasonal workflows are only checked inside their active months.
SEASONAL = {
    "update-nfl-odds": lambda m: 9 <= m <= 12 or m <= 2,
    "fetch-world-cup": lambda m: 6 <= m <= 7,
}

MONTH_INDEX = {
    "january": 1, "february": 2, "march": 3, "april": 4,
    "may": 5, "june": 6, "july": 7, "august": 8,
    "september": 9, "october": 10, "november": 11, "december": 12,
}

# indicator_id -> max allowed months between the latest data month stored in
# json/financials-data.json and the current month. Only automated monthly
# sources belong here; manual, paywalled, quarterly, and legitimately lagged
# series are intentionally excluded to avoid false positives. A value of 2
# means the indicator may lag one full release cycle before it is flagged.
EXPECTED_DATA = {
    "consumer-confidence": 2,
    "cpi": 2,
    "ppi": 2,
    "monthly-retail-sales": 2,
    "housing-starts": 2,
    "building-permits": 2,
    "industrial-production-index": 2,
    "capacity-utilization": 2,
    "small-business-optimism-index": 2,
    "affordability-index": 2,
    # PCE and Case-Shiller publish with longer lags (PCE ~4-6 weeks,
    # Case-Shiller ~2 months), so allow one extra month before flagging.
    "personal-consumption-expenditures": 3,
    "case-shiller-index": 3,
    "new-home-sales": 2,
    "consumer-sentiment": 2,
    "lumber": 2,
    "existing-home-sales": 2,
    "manufacturing-pmi": 2,
    "services-pmi": 2,
    "composite-pmi-flash": 2,
    "retail-gasoline": 2,
    "used-vehicle-value-index": 2,
    "pending-home-sales-index": 2,
    "housing-market-index": 2,
    "median-home-price": 2,
    "chicago-fed-survey": 2,
    "realtime-unemployment-forecast": 2,
    "redbook-retail-sales": 2,
    "copper-futures": 2,
    "private-employment": 2,
    "unemployment-rate": 2,
    "total-nonfarm-employment": 2,
    "average-hourly-earnings": 2,
    "job-cuts-report": 2,
    "trade-deficit": 2,
    "new-orders": 2,
    "construction-spending": 2,
    "treasury-debt-level": 2,
    "monthly-budget-deficit": 2,
    "interest-on-debt": 2,
    "tariff-revenue": 2,
    "crack-margin": 2,
    "sp500-pe-ratio": 2,
    "sce-inflation-1yr": 2,
    "days-on-market": 2,
    "us-petroleum-exports": 2,
    "wasde-agricultural-supply": 2,
    "shipping-container-rate": 2,
    "port-teu-volume": 2,
    # USDA NASS and CBP publishes irregularly / with longer lags.
    "beef-price": 3,
    "soybeans-price": 3,
    "wheat-price": 3,
    "urea-price": 3,
    "southern-border-encounters": 3,
}

# Intentionally manual-only indicators (not automated, excluded from EXPECTED_DATA to avoid false positives):
#   - Waymo Trips per Week
#   - Leading Economic Indicator
#   - Lagging Economic Index

FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
PRED_MARKETS_PATH = ROOT / "json" / "financials-prediction-markets.json"
FEC_PATH = ROOT / "json" / "fec-data.json"

# Maximum age (days) for polymarket odds on an uncalled FEC race before it is
# flagged as stale. Called races are excluded since their odds are historical.
FEC_ODDS_MAX_AGE_DAYS = 7


def parse_iso(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--warn-only", action="store_true")
    args = parser.parse_args()

    if not STATUS_PATH.exists():
        print(f"ERROR: {STATUS_PATH} missing; no fetch has recorded status yet.")
        sys.exit(1)

    status = json.loads(STATUS_PATH.read_text())
    workflows = status.get("workflows", {})
    now = datetime.now(timezone.utc)
    month = now.month

    stale = []
    for name, max_hours in EXPECTED.items():
        if name in SEASONAL and not SEASONAL[name](month):
            continue
        entry = workflows.get(name)
        if not entry:
            stale.append(f"{name}: never recorded")
            continue
        last = parse_iso(entry.get("lastRun"))
        if last is None:
            stale.append(f"{name}: invalid lastRun")
            continue
        age_h = (now - last).total_seconds() / 3600.0
        if age_h > max_hours:
            stale.append(f"{name}: last run {age_h:.1f}h ago (> {max_hours}h)")
        if entry.get("status") == "failed":
            stale.append(f"{name}: last run status=failed")

    # Data-recency sweep: catch indicators whose fetcher reports ok but whose
    # upstream source has silently stopped publishing (e.g. a dead API).
    all_indices = []
    if FINANCIALS_PATH.exists():
        financials = load_json(FINANCIALS_PATH)
        all_indices.extend(financials.get("indices", []))
    if PRED_MARKETS_PATH.exists():
        pred = load_json(PRED_MARKETS_PATH)
        all_indices.extend(pred.get("indices", []))
    by_id = {idx.get("id"): idx for idx in all_indices}
    current_month_idx = now.year * 12 + now.month
    for indicator_id, max_behind in EXPECTED_DATA.items():
            indicator = by_id.get(indicator_id)
            if indicator is None:
                stale.append(f"data:{indicator_id}: indicator missing from financials JSON files")
                continue
            latest = None
            for year_key, months in indicator.items():
                if not year_key.isdigit() or not isinstance(months, dict):
                    continue
                for month_key in months:
                    if month_key in MONTH_INDEX:
                        candidate = int(year_key) * 12 + MONTH_INDEX[month_key]
                        if latest is None or candidate > latest:
                            latest = candidate
            if latest is None:
                stale.append(f"data:{indicator_id}: no monthly data found")
                continue
            behind = current_month_idx - latest
            if behind > max_behind:
                stale.append(
                    f"data:{indicator_id}: latest data month is {behind} months old "
                    f"(> {max_behind})"
                )

    # FEC odds freshness: flag uncalled races whose polymarket odds are stale.
    if FEC_PATH.exists():
        try:
            fec = load_json(FEC_PATH)
        except Exception:
            fec = None
        if fec:
            now = datetime.now(timezone.utc)
            for race in fec.get("races", []):
                label = race.get("label") or race.get("state") or "?"
                if race.get("result") == "called":
                    continue
                pm = race.get("polymarket") or {}
                updated_at = parse_iso(pm.get("updated_at") or "")
                if updated_at is None:
                    stale.append(f"fec:{label}: no polymarket updated_at")
                    continue
                age_days = (now - updated_at).total_seconds() / 86400.0
                if age_days > FEC_ODDS_MAX_AGE_DAYS:
                    stale.append(
                        f"fec:{label}: polymarket odds {age_days:.1f} days old "
                        f"(> {FEC_ODDS_MAX_AGE_DAYS}d)"
                    )

    if stale:
        print("Fetch health: STALE")
        for s in stale:
            print(f"  - {s}")
        if not args.warn_only:
            sys.exit(1)
    else:
        print("Fetch health: OK (all expected sources fresh).")


if __name__ == "__main__":
    main()