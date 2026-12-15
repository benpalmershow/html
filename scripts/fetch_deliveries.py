#!/usr/bin/env python3
"""
Fetch quarterly vehicle delivery figures for EV makers and update the
`deliveries` field on their entries in json/earnings.json.

Sources (all public SEC filings):
  - TSLA: 8-K "Production, Deliveries & Deployments" exhibits (ex-99.*.htm)
          carry a Production/Deliveries table; the Total row's Deliveries
          column is the quarterly figure.
  - RIVN: 8-K "Production and Delivery Figures" press releases state
          "delivered N vehicles" for the quarter.

Quarter ends are parsed from the release text ("quarter ended/ending
<Month> <D>, <YYYY>"). Parsed quarters are merged into each entry's
`deliveries.quarters` by quarterEnd, so history accumulates across runs.

Usage:
  python3 scripts/fetch_deliveries.py            # fetch and update JSON
  python3 scripts/fetch_deliveries.py --dry-run  # preview, no write
"""
from __future__ import annotations

import argparse
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import requests
except ImportError:
    print("requests is required. Install with: pip install requests")
    sys.exit(1)

from fetch_utils import atomic_write_json, http_get, merge_by_key

ROOT = Path(__file__).resolve().parent.parent
EARNINGS_PATH = ROOT / "json" / "earnings.json"

SEC_SUBMISSIONS = "https://data.sec.gov/submissions/CIK{cik}.json"
SEC_ARCHIVE = "https://www.sec.gov/Archives/edgar/data/{cik_path}/{acc}/{doc}"
SEC_UA = "benpalmer.howdystranger@gmail.com"

# How far back to scan 8-K filings when looking for delivery releases.
LOOKBACK_DAYS = 400
MAX_FILINGS_PER_TICKER = 10

MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
    "july": 7, "august": 8, "september": 9, "october": 10, "november": 11,
    "december": 12,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "jun": 6, "jul": 7, "aug": 8,
    "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dec": 12,
}

# ticker -> (CIK, deliveries label)
DELIVERY_TICKERS = {
    "TSLA": ("0001318605", "Vehicle deliveries"),
    "RIVN": ("0001874178", "Vehicle deliveries"),
}

QUARTER_END_RE = re.compile(
    r"quarter\s+(?:ended|ending)(?:\s+on)?\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})",
    re.I,
)
# Tesla exhibit: "... Total 464,391 486,532 1% ..." (Production, Deliveries, lease%)
TSLA_TOTAL_RE = re.compile(r"\bTotal\s+([\d,]+)\s+([\d,]+)\s+\d+\s*%")
# Rivian release: "... delivered 19,248 vehicles during the same period"
RIVN_DELIVERED_RE = re.compile(r"\bdelivered\s+([\d,]+)\s+vehicles\b", re.I)
TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def log(msg: str) -> None:
    logging.info(msg)


def sec_get(url: str):
    return http_get(url, headers={"User-Agent": SEC_UA}, timeout=30)


def html_to_text(markup: str) -> str:
    text = TAG_RE.sub(" ", markup)
    import html as html_module

    return WS_RE.sub(" ", html_module.unescape(text))


def parse_quarter_end(text: str):
    m = QUARTER_END_RE.search(text)
    if not m:
        return None
    month = MONTHS.get(m.group(1).lower())
    if not month:
        return None
    try:
        return datetime(int(m.group(3)), month, int(m.group(2))).date().isoformat()
    except ValueError:
        return None


def parse_deliveries(ticker: str, text: str):
    """Return (value, quarter_end) for a delivery release, else (None, None)."""
    quarter_end = parse_quarter_end(text)
    if not quarter_end:
        return None, None
    if ticker == "TSLA":
        m = TSLA_TOTAL_RE.search(text)
        if not m:
            return None, None
        return int(m.group(2).replace(",", "")), quarter_end
    m = RIVN_DELIVERED_RE.search(text)
    if not m:
        return None, None
    return int(m.group(1).replace(",", "")), quarter_end


def list_recent_8k(cik: str):
    resp = sec_get(SEC_SUBMISSIONS.format(cik=cik))
    recent = resp.json().get("filings", {}).get("recent", {})
    forms = recent.get("form", [])
    accs = recent.get("accessionNumber", [])
    dates = recent.get("filingDate", [])
    items = recent.get("items", [])
    out = []
    for i, form in enumerate(forms):
        if form != "8-K" or i >= len(accs):
            continue
        out.append({"accession": accs[i], "date": dates[i], "items": items[i] if i < len(items) else ""})
    # Keep only filings inside the lookback window, newest first.
    from datetime import date, timedelta

    since = (date.today() - timedelta(days=LOOKBACK_DAYS)).isoformat()
    return [f for f in out if f["date"] >= since][:MAX_FILINGS_PER_TICKER]


def filing_exhibit_docs(cik: str, accession: str):
    """Return [(doc_name, text)] for exhibit documents in a filing."""
    cik_path = str(int(cik))
    acc_clean = accession.replace("-", "")
    index_url = f"https://www.sec.gov/Archives/edgar/data/{cik_path}/{acc_clean}/index.json"
    try:
        items = sec_get(index_url).json().get("directory", {}).get("item", [])
    except Exception as e:
        log(f"    index fetch failed for {accession}: {e}")
        return []
    docs = []
    for item in items:
        name = item.get("name", "")
        low = name.lower()
        if not low.endswith((".htm", ".html")):
            continue
        if not re.search(r"ex(hibit)?[-_ ]?99", low):
            continue
        url = SEC_ARCHIVE.format(cik_path=cik_path, acc=acc_clean, doc=name)
        try:
            docs.append((name, html_to_text(sec_get(url).text)))
        except Exception as e:
            log(f"    doc fetch failed for {name}: {e}")
    return docs


def fetch_company_quarters(ticker: str, cik: str):
    """Scan recent 8-Ks; return {quarterEnd: deliveries} newest first."""
    found = {}
    for filing in list_recent_8k(cik):
        for _name, text in filing_exhibit_docs(cik, filing["accession"]):
            value, quarter_end = parse_deliveries(ticker, text)
            if value is not None and quarter_end not in found:
                found[quarter_end] = value
                log(f"  {ticker} {quarter_end}: {value:,} (8-K {filing['date']})")
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("urllib3").setLevel(logging.WARNING)

    if not EARNINGS_PATH.exists():
        logging.error(f"{EARNINGS_PATH} not found")
        return 1
    data = json.loads(EARNINGS_PATH.read_text())
    entries = {e.get("ticker"): e for e in data.get("earnings", [])}

    changed = False
    for ticker, (cik, label) in DELIVERY_TICKERS.items():
        entry = entries.get(ticker)
        if entry is None:
            logging.warning(f"{ticker}: no earnings.json entry, skipping")
            continue
        try:
            quarters = fetch_company_quarters(ticker, cik)
        except Exception as e:
            logging.error(f"{ticker}: fetch failed: {e}")
            continue
        if not quarters:
            logging.warning(f"{ticker}: no delivery figures parsed")
            continue

        new_items = [
            {"quarterEnd": qe, "value": v} for qe, v in sorted(quarters.items(), reverse=True)
        ]
        deliveries = entry.get("deliveries") or {}
        existing_quarters = deliveries.get("quarters") or []
        merged = merge_by_key(new_items, existing_quarters, "quarterEnd")
        if merged != existing_quarters or deliveries.get("label") != label:
            deliveries["label"] = label
            deliveries.setdefault(
                "note",
                "Vehicle deliveries parsed from SEC 8-K production/delivery releases.",
            )
            deliveries.setdefault("source", "SEC EDGAR")
            deliveries["quarters"] = merged
            entry["deliveries"] = deliveries
            changed = True
            log(f"  {ticker}: {len(merged)} quarters on file")

    if changed and not args.dry_run:
        atomic_write_json(EARNINGS_PATH, data)
        log(f"Wrote {EARNINGS_PATH}")
    elif args.dry_run:
        log("Dry run; no write")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
