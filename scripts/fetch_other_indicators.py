#!/usr/bin/env python3
"""
Fetch indicators from sources without a dedicated workflow.

Uses a per-source registry (SOURCE_REGISTRY) keyed by indicator id. Each entry
declares the source type (polymarket or kalshi), the API identifier (slug or
ticker), and a mapping from API outcome names to the indicator's JSON field
names. Fetchers write into json/financials-data.json or
json/financials-prediction-markets.json (depending on where the indicator
lives) following the same conventions as the other fetch scripts:

  - probabilities[YYYY-MM-DD] = {outcome_field: "XX\u00a2", ...}
    Binary yes/no markets use the canonical keys "yes"/"no"; other market
    shapes use their own keys (e.g. "Democratic Party", "rate_hold_odds",
    "PIT_win_odds").
  - top-level odds fields (yes_odds, no_odds, rate_hold_odds, ...)
  - lastUpdated timestamp

Implemented sources:
  - Polymarket (public gamma API, no key): https://gamma-api.polymarket.com/events?slug=<slug>
  - Kalshi (public trade API, no key): https://api.elections.kalshi.com/trade/api/v2/markets/<ticker>

Unimplemented sources (NAR, Freightos, Port of LA/Long Beach, Chicago
Fed, EIA, CME, USCIS, CBP, Manheim, Windward, NAHB, Conference Board, ADP,
Challenger Gray, ISM, S&P Global, Robotaxi Tracker, USDA Urea) are listed in
SOURCE_REGISTRY with ``implemented: False`` and a ``note`` explaining what is
needed to wire them up. They are skipped by the fetcher with a clear message.

Usage:
    python3 scripts/fetch_other_indicators.py [--dry-run]
"""

import json
import re
from fetch_utils import atomic_write_json, find_indicator, http_get, load_json
from polymarket_utils import fetch_first_event
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
PREDICTION_MARKETS_PATH = ROOT / "json" / "financials-prediction-markets.json"

# Kalshi public trade API (public, no key required for market quotes).
KALSHI_API_BASE = "https://www.kalshi.com/trade/api/v2/markets"

CENT = "\u00a2"


def _parse_json_list(value):
    """Parse Polymarket's JSON-encoded string list fields, e.g.
    outcomes='[\"Yes\", \"No\"]' or outcomePrices='[\"0.065\", \"0.935\"]'.
    Passes through real lists unchanged."""
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return parsed
        except (ValueError, TypeError):
            pass
    return []


def price_to_cents(value):
    """Convert a decimal price (0.20) or cents number (20) to "20\u00a2"."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    # Polymarket gamma API returns prices as decimals in [0, 1] (1.0 = 100%).
    # Treat v <= 1 as a decimal fraction; v > 1 as an already-computed cent value.
    cents = v * 100.0 if v <= 1.0 else v
    return f"{int(round(cents))}{CENT}"


def todays_date_key():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def fetch_polymarket(slug, market_configs, max_retries=3):
    """Fetch a Polymarket event and return {field_name: price_str, ...} plus updatedAt.

    Each entry in ``market_configs`` is a dict with:
      - question_contains: substring to match in the market question (optional)
      - outcome_map: mapping from Polymarket outcome name -> indicator field name
    """
    try:
        event = fetch_first_event(slug, max_retries=max_retries)
    except Exception as e:
        print(f"  Polymarket API error for slug {slug}: {e}")
        return None
    if not event:
        print(f"  No Polymarket event for slug {slug}")
        return None
    updated_at = event.get("updatedAt") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    outcomes = {}
    for market in event.get("markets") or []:
        question = market.get("question") or ""
        for cfg in market_configs:
            qc = cfg.get("question_contains")
            if qc and qc.lower() not in question.lower():
                continue
            market_outcomes = _parse_json_list(market.get("outcomes"))
            market_prices = _parse_json_list(market.get("outcomePrices"))
            if len(market_outcomes) != len(market_prices):
                continue
            for name, price in zip(market_outcomes, market_prices):
                field = cfg["outcome_map"].get(name)
                if not field:
                    continue
                formatted = price_to_cents(price)
                if formatted is not None:
                    outcomes[field] = formatted
    return {"outcomes": outcomes, "updatedAt": updated_at}


def fetch_kalshi(ticker, max_retries=3):
    """Fetch a Kalshi market and return {outcome_name: price_str, ...} plus updatedAt."""
    url = f"{KALSHI_API_BASE}/{ticker}"
    try:
        resp = http_get(url, timeout=30, retries=max_retries)
        resp.raise_for_status()
        data = resp.json()
    except Exception as e:
        print(f"  Kalshi API error for ticker {ticker}: {e}")
        return None

    market = data.get("market") or data
    # Kalshi may return "yes_bid"/"no_bid" or a list of outcomes with prices.
    outcomes = {}
    updated_at = market.get("last_updated") or market.get("updatedAt") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    # Try the outcomes list first (newer API shape).
    for outcome in market.get("outcomes") or []:
        name = outcome.get("name") or outcome.get("outcome")
        price = outcome.get("price") or outcome.get("last_price") or outcome.get("bid")
        if name and price is not None:
            outcomes[name] = price_to_cents(price)

    # Fallback: yes/no bid fields.
    if not outcomes:
        yes_bid = market.get("yes_bid")
        no_bid = market.get("no_bid")
        if yes_bid is not None:
            outcomes["Yes"] = price_to_cents(yes_bid)
        if no_bid is not None:
            outcomes["No"] = price_to_cents(no_bid)

    if not outcomes:
        print(f"  No parseable outcomes for Kalshi ticker {ticker}")
        return None

    return {"outcomes": outcomes, "updatedAt": updated_at}


def fetch_tradingeconomics(url, event_name="Existing Home Sales"):
    """Fetch a Trading Economics calendar-table release (e.g. Existing Home Sales).

    Parses the latest released calendar row (release date, reference month,
    actual value) from the page's HTML table. The reference column is either
    a month abbreviation ("Nov") or, for weekly series like Redbook, a
    reference week ("Dec/19").

    Returns (release_date_str, month_name, actual_value_str, month_num) or None.
    """
    resp = http_get(url)
    html = resp.text

    ROW_RE = re.compile(
        r"<tr[^>]*>\s*"
        r"<td[^>]*>(\d{4}-\d{2}-\d{2})</td>\s*"
        r"<td[^>]*>\s*\d{2}:\d{2}\s*(?:AM|PM)</td>\s*"
        rf"<td>\s*<div class='d-none'>\s*{re.escape(event_name)}\s*</div>\s*</td>\s*"
        r"<td id=\"reference\"[^>]*>\s*([A-Za-z]{3}(?:/\d{1,2})?)\s*</span>\s*</td>\s*"
        r"<td id=\"actual\"[^>]*>\s*([\d.\-+]+(?:M|%)?)\s*</td>",
        re.DOTALL,
    )

    matches = ROW_RE.findall(html)
    if not matches:
        return None

    month_map = {
        "Jan": "january", "Feb": "february", "Mar": "march",
        "Apr": "april", "May": "may", "Jun": "june",
        "Jul": "july", "Aug": "august", "Sep": "september",
        "Oct": "october", "Nov": "november", "Dec": "december",
    }

    # Return the newest row by release date (rows not guaranteed newest-first)
    newest = None
    for release_date, reference, actual in matches:
        actual = actual.strip()
        if not actual:
            continue
        month = month_map.get(reference[:3])
        if not month:
            continue
        month_num = list(month_map.values()).index(month) + 1
        if newest is None or release_date > newest[0]:
            newest = (release_date, month, actual, month_num)

    return newest





# ---------------------------------------------------------------------------
# Indicator registry. Each entry maps an indicator id to its fetch config.
# ---------------------------------------------------------------------------
#
# Fields:
#   id           - indicator "id" in financials-data.json
#   agency       - indicator "agency" (used to confirm the match)
#   source       - "polymarket" or "kalshi"
#   api_id       - Polymarket event slug or Kalshi market ticker
#   outcome_map  - dict mapping API outcome name -> snapshot key used in
#                  "probabilities" (e.g. {"Yes": "yes", "No": "no"}). If omitted,
#                  only the "probabilities" time-series is updated.
#   top_level_map- dict mapping snapshot key -> list of top-level indicator
#                  fields that mirror the current odds (e.g.
#                  {"yes": ["yes_odds", "yes_probability"]}). If omitted, the
#                  top-level field name matches the snapshot key.
#   implemented  - False means the source/API is not yet wired; skipped with a note.
#   note         - human-readable note about what is needed to implement.
SOURCE_REGISTRY = {
    # --- Polymarket prediction markets (implemented via gamma API) ---
    # FOMC switched from Kalshi to Polymarket: Kalshi's public API returns a
    # Cloudflare challenge (429) for unauthenticated requests and cannot be
    # polled from GitHub Actions. Polymarket's gamma API is public and works.
    "fomc-rate-decision-january-2027": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "fed-decision-in-january-20260729233815502",
        "market_configs": [
            {"question_contains": "decrease interest rates by 50+ bps", "outcome_map": {"Yes": "rate_cut_50_bps_odds"}},
            {"question_contains": "decrease interest rates by 25 bps", "outcome_map": {"Yes": "rate_cut_odds"}},
            {"question_contains": "no change in Fed interest rates", "outcome_map": {"Yes": "rate_hold_odds"}},
            {"question_contains": "increase interest rates by 25 bps", "outcome_map": {"Yes": "rate_hike_odds"}},
            {"question_contains": "increase interest rates by 50+ bps", "outcome_map": {"Yes": "rate_hike_50_bps_odds"}},
        ],
        "implemented": True,
    },
    # Cuba markets (added 2026-12-28): date-ladder events use readable
    # snapshot labels ("By Dec 31, 2026") that the multi-outcome renderer
    # prints verbatim; top_level_map mirrors them to snake_case odds fields.
    # Closed legs (e.g. Diaz-Canel out by Mar/Jun 2026) are intentionally
    # not mapped.
    "cuban-regime-falls": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "cuban-regime-falls-in-2026",
        "market_configs": [
            {"question_contains": "falls by December 31, 2026", "outcome_map": {"Yes": "By Dec 31, 2026"}},
            {"question_contains": "falls by January 31, 2027", "outcome_map": {"Yes": "By Jan 31, 2027"}},
            {"question_contains": "falls by March 31, 2027", "outcome_map": {"Yes": "By Mar 31, 2027"}},
            {"question_contains": "falls by June 30, 2027", "outcome_map": {"Yes": "By Jun 30, 2027"}},
            {"question_contains": "falls by December 31, 2027", "outcome_map": {"Yes": "By Dec 31, 2027"}},
        ],
        "top_level_map": {
            "By Dec 31, 2026": ["regime_falls_by_dec_2026_odds"],
            "By Jan 31, 2027": ["regime_falls_by_jan_2027_odds"],
            "By Mar 31, 2027": ["regime_falls_by_mar_2027_odds"],
            "By Jun 30, 2027": ["regime_falls_by_jun_2027_odds"],
            "By Dec 31, 2027": ["regime_falls_by_dec_2027_odds"],
        },
        "implemented": True,
    },
    "diaz-canel-out-as-cuba-leader": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "miguel-daz-canel-out-as-leader-of-cuba-by-june-30",
        "market_configs": [
            {"question_contains": "out as leader of Cuba by December 31?", "outcome_map": {"Yes": "By Dec 31, 2026"}},
            {"question_contains": "out as leader of Cuba by January 31, 2027", "outcome_map": {"Yes": "By Jan 31, 2027"}},
            {"question_contains": "out as leader of Cuba by March 31, 2027", "outcome_map": {"Yes": "By Mar 31, 2027"}},
        ],
        "top_level_map": {
            "By Dec 31, 2026": ["diaz_canel_out_by_dec_2026_odds"],
            "By Jan 31, 2027": ["diaz_canel_out_by_jan_2027_odds"],
            "By Mar 31, 2027": ["diaz_canel_out_by_mar_2027_odds"],
        },
        "implemented": True,
    },
    # Replaced us-invade-cuba-2026 (no 2027 invasion market exists on
    # Polymarket; the 2026 market resolved Dec 31, 2026) with the nearest
    # live 2027 Cuba market. Closed Jun 30, 2026 leg intentionally not mapped.
    "diaz-canel-in-us-custody": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "cuba-leader-miguel-diaz-canel-in-us-custody-by-june-30",
        "market_configs": [
            {"question_contains": "in US custody by December 31?", "outcome_map": {"Yes": "By Dec 31, 2026"}},
            {"question_contains": "in US custody by March 31, 2027", "outcome_map": {"Yes": "By Mar 31, 2027"}},
            {"question_contains": "in US custody by June 30, 2027", "outcome_map": {"Yes": "By Jun 30, 2027"}},
            {"question_contains": "in US custody by December 31, 2027", "outcome_map": {"Yes": "By Dec 31, 2027"}},
        ],
        "top_level_map": {
            "By Dec 31, 2026": ["diaz_canel_custody_by_dec_2026_odds"],
            "By Mar 31, 2027": ["diaz_canel_custody_by_mar_2027_odds"],
            "By Jun 30, 2027": ["diaz_canel_custody_by_jun_2027_odds"],
            "By Dec 31, 2027": ["diaz_canel_custody_by_dec_2027_odds"],
        },
        "implemented": True,
    },
    "us-cuba-economic-deal": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "us-x-cuba-economic-deal-by",
        "market_configs": [
            {"question_contains": "economic deal by December 31, 2026", "outcome_map": {"Yes": "By Dec 31, 2026"}},
            {"question_contains": "economic deal by March 31, 2027", "outcome_map": {"Yes": "By Mar 31, 2027"}},
            {"question_contains": "economic deal by June 30, 2027", "outcome_map": {"Yes": "By Jun 30, 2027"}},
            {"question_contains": "economic deal by December 31, 2027", "outcome_map": {"Yes": "By Dec 31, 2027"}},
        ],
        "top_level_map": {
            "By Dec 31, 2026": ["economic_deal_by_dec_2026_odds"],
            "By Mar 31, 2027": ["economic_deal_by_mar_2027_odds"],
            "By Jun 30, 2027": ["economic_deal_by_jun_2027_odds"],
            "By Dec 31, 2027": ["economic_deal_by_dec_2027_odds"],
        },
        "implemented": True,
    },
    # Trump impeachment: switched from Kalshi kximpeach (Cloudflare-blocked
    # API, hand-verified odds) to the Polymarket Jun 30, 2027 House-impeach
    # tranche on 2027-01-01; Kalshi snapshot history is retained under its
    # original labels.
    "trump-impeachment": {
        "agency": "Polymarket",
        "source": "polymarket",
        "api_id": "who-will-be-impeached-by-june-30-2027",
        "market_configs": [
            {"question_contains": "Will the House impeach Donald Trump by June 30, 2027", "outcome_map": {"Yes": "By Jun 30, 2027"}},
        ],
        "top_level_map": {
            "By Jun 30, 2027": ["impeached_by_jun_2027_odds"],
        },
        "implemented": True,
    },
    # --- Not yet implemented: no verified public API / source URL ---
    "existing-home-sales": {
        "agency": "NAR",
        "source": "tradingeconomics",
        "api_id": "https://tradingeconomics.com/united-states/existing-home-sales",
        "implemented": True,
        "note": "Fetched from Trading Economics calendar table (same-day release; webhook: release-published -> fetch-all).",
    },
    "redbook-retail-sales": {
        "agency": "Redbook Research",
        "source": "tradingeconomics",
        "api_id": "https://tradingeconomics.com/united-states/redbook-index",
        "event_name": "Redbook YoY",
        "implemented": True,
        "note": "Fetched from Trading Economics calendar table (weekly Tuesday release; stored by reference-week month, latest release in the month wins).",
    },
    "shipping-container-rate": {
        "agency": "Freightos",
        "source": "freightos",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_shipping.py — Forwarder News public CSV download of the Freightos Baltic Index global composite (USD/FEU), weekly.",
    },
    "port-teu-volume": {
        "agency": "Port of LA/Long Beach",
        "source": "port_of_la",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_port_teu.py — FetchSeries public XLSX mirror of the Port of Los Angeles monthly TEU statistics.",
    },
    "realtime-unemployment-forecast": {
        "agency": "Chicago Fed",
        "source": "chicago_fed",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_realtime_unemployment_forecast.py — Chicago Fed CFLMI public table.csv (Advance real-time unemployment forecast, Latest Release + Previous Month rows).",
    },
    "copper-futures": {
        "agency": "Yahoo Finance",
        "source": "yahoo_finance",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_copper_futures.py — Yahoo Finance HG=F daily closes via yfinance, last trading day of month (replaces CME settlement sourcing, no public CME endpoint).",
    },
    "tps-applications-approved": {
        "agency": "USCIS",
        "source": "uscis",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_tps.py — USCIS Form I-821 quarterly XLSX from the Immigration and Citizenship Data page.",
    },
    "strait-of-hormuz-daily-transits": {
        "agency": "Windward",
        "source": "windward",
        "api_id": None,
        "implemented": False,
        "note": "Windward Strait of Hormuz daily transits is commercial maritime intelligence data; likely requires API key.",
    },
    "employment-trends-index": {
        "agency": "The Conference Board",
        "source": "conference_board",
        "api_id": None,
        "implemented": False,
        "note": "Conference Board Employment Trends Index may require subscription.",
    },
    "lagging-economic-index": {
        "agency": "The Conference Board",
        "source": "conference_board",
        "api_id": None,
        "implemented": False,
        "note": "Conference Board Lagging Economic Index may require subscription.",
    },
    "leading-economic-indicator": {
        "agency": "The Conference Board",
        "source": "conference_board",
        "api_id": None,
        "implemented": False,
        "note": "Conference Board Leading Economic Index may require subscription.",
    },
    "private-employment": {
        "agency": "ADP",
        "source": "fred",
        "api_id": "ADPMNUSNERNSA",
        "implemented": True,
        "note": "Fetched via scripts/fetch_adp.py from FRED series ADPMNUSNERNSA (no API key).",
    },
    "manufacturing-pmi": {
        "agency": "ISM",
        "source": "ism",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_ism_manufacturing_pmi.py — ISM Manufacturing PMI via Helious keyless API at https://api.helious.io/v1/series/ism-manufacturing. No API key required.",
    },
    "services-pmi": {
        "agency": "ISM",
        "source": "ism",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_ism_services_pmi.py — ISM Services PMI via Helious keyless API at https://api.helious.io/v1/series/ism-services. No API key required.",
    },
    "composite-pmi-flash": {
        "agency": "S&P Global",
        "source": "sp_global",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_sp_global_pmi.py — S&P Global US Composite PMI (Flash & Final) via Helious keyless API at https://api.helious.io/v1/series/sp-global-pmi. No API key required.",
    },
    "waymo-trips-per-week": {
        "agency": "Robotaxi Tracker",
        "source": "robotaxi_tracker",
        "api_id": None,
        "implemented": False,
        "note": "Waymo trips per week from Robotaxi Tracker; no public API identified.",
    },
    "us-autonomous-rides": {
        "agency": "Morgan Stanley",
        "source": "morgan_stanley",
        "api_id": None,
        "implemented": False,
        "note": "Morgan Stanley autonomous rides forecast (15M in 2025, 36M in 2026, 750M by 2030) is a one-time report with no public API; data entered manually in financials-data.json.",
    },
    "urea-price": {
        "agency": "USDA",
        "source": "usda",
        "api_id": None,
        "implemented": False,
        "note": "Now covered by scripts/fetch_urea_price.py — USDA AMS Oklahoma Production Cost Report (ams_3621.pdf) bi-weekly urea average via pdfplumber.",
    },
}


LEGACY_BINARY_KEYS = {"yes_odds": "yes", "no_odds": "no"}


def normalize_snapshot(snapshot):
    """Rewrite legacy binary snapshot keys (yes_odds/no_odds) to canonical yes/no."""
    if not any(key in snapshot for key in LEGACY_BINARY_KEYS):
        return snapshot
    normalized = {}
    for key, value in snapshot.items():
        normalized[LEGACY_BINARY_KEYS.get(key, key)] = value
    return normalized


def update_indicator(indicator, outcomes, updated_at, outcome_map, top_level_map=None):
    """Write fetched outcomes into an indicator: probabilities + top-level fields + lastUpdated."""
    date_key = todays_date_key()
    probs = indicator.setdefault("probabilities", {})

    # Build the probability snapshot for today.
    snapshot = {}
    for api_name, price in outcomes.items():
        field = outcome_map.get(api_name, api_name) if outcome_map else api_name
        if field:
            snapshot[field] = price
    snapshot = normalize_snapshot(snapshot)

    changed = False
    if snapshot:
        existing = probs.get(date_key)
        if existing is None or existing != snapshot:
            probs[date_key] = snapshot
            indicator["newMonth"] = True
            changed = True
        else:
            indicator["newMonth"] = False

    # Update top-level odds fields from the latest snapshot.
    for field, price in snapshot.items():
        targets = (top_level_map or {}).get(field, [field])
        for target in targets:
            if indicator.get(target) != price:
                changed = True
            indicator[target] = price

    if changed:
        indicator["lastUpdated"] = updated_at or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return snapshot, changed


def main(dry_run=False):
    data = load_json(FINANCIALS_PATH)
    pred_data = load_json(PREDICTION_MARKETS_PATH)

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    changes = []
    skipped = []
    changed_files = set()

    for indicator_id, cfg in SOURCE_REGISTRY.items():
        if not cfg.get("implemented"):
            skipped.append((indicator_id, cfg.get("note", "not implemented")))
            continue

        source = cfg["source"]
        api_id = cfg.get("api_id")
        outcome_map = cfg.get("outcome_map") or {}
        top_level_map = cfg.get("top_level_map") or {}
        market_configs = cfg.get("market_configs") or []
        agency = cfg.get("agency")

        indicator = find_indicator(data, indicator_id, agency)
        target_data = data
        target_path = FINANCIALS_PATH
        if not indicator:
            indicator = find_indicator(pred_data, indicator_id, agency)
            target_data = pred_data
            target_path = PREDICTION_MARKETS_PATH
        if not indicator:
            print(f"  Indicator '{indicator_id}' (agency={agency}) not found in JSON; skipping")
            continue

        print(f"Fetching {indicator_id} ({source}, {api_id})...")

        try:
            if source == "polymarket":
                result = fetch_polymarket(api_id, market_configs)
                fetch_outcome_map = {}  # outcomes already mapped to field names
            elif source == "kalshi":
                result = fetch_kalshi(api_id)
                fetch_outcome_map = outcome_map
            elif source == "tradingeconomics":
                parsed = fetch_tradingeconomics(api_id, event_name=cfg.get("event_name", "Existing Home Sales"))
                if not parsed:
                    print(f"  No data returned for {indicator_id}")
                    continue
                release_date, month, actual, month_num = parsed
                # Reference month may fall in the prior calendar year when a
                # December value releases in January (or a late-Dec reference
                # week releases in early January).
                year = int(release_date.split("-")[0])
                if month_num > int(release_date.split("-")[1]):
                    year -= 1
                year_key = str(year)
                bucket = indicator.setdefault(year_key, {})
                if bucket.get(month) == actual:
                    indicator["newMonth"] = False
                    print(f"  {indicator_id}: {year} {month} already {actual}; no change")
                    continue
                is_new_month = month not in bucket
                bucket[month] = actual
                indicator["newMonth"] = is_new_month
                indicator["lastUpdated"] = f"{release_date}T15:00:00Z"
                indicator["releaseTimeISO"] = f"{release_date}T15:00:00Z"
                changes.append(f"{indicator_id}: {year} {month} = {actual}")
                changed_files.add(target_path)
                continue
            else:
                print(f"  Unknown source type '{source}' for {indicator_id}")
                continue
        except Exception as e:
            print(f"  Error fetching {indicator_id}: {e}")
            continue

        if not result:
            print(f"  No data returned for {indicator_id}")
            continue

        snapshot, changed = update_indicator(indicator, result["outcomes"], result.get("updatedAt"), fetch_outcome_map, top_level_map)
        if changed:
            label = ", ".join(f"{k}={v}" for k, v in snapshot.items())
            changes.append(f"{indicator_id}: {label}")
            changed_files.add(target_path)

    if skipped:
        print("\n--- Skipped (not implemented) ---")
        for indicator_id, note in skipped:
            print(f"  {indicator_id}: {note}")

    if changes:
        print("\nChanges:")
        for c in changes:
            print(f"  - {c}")
    else:
        print("\nNo changes.")

    if dry_run:
        print("Dry run: JSON not written.")
        return

    if not changes:
        print("\nNo other-indicator data changes; skipping write")
        return

    if FINANCIALS_PATH in changed_files:
        data["lastUpdated"] = now_iso
        atomic_write_json(FINANCIALS_PATH, data)
        print(f"\nSaved to {FINANCIALS_PATH}")

    if PREDICTION_MARKETS_PATH in changed_files:
        pred_data["lastUpdated"] = now_iso
        atomic_write_json(PREDICTION_MARKETS_PATH, pred_data)
        print(f"Saved to {PREDICTION_MARKETS_PATH}")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    main(dry_run=dry_run)
