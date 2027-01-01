#!/usr/bin/env python3
"""Fetch COMEX copper futures month-end closes and update the "copper-futures"
indicator (agency == "Yahoo Finance") in json/financials-data.json.

Source: Yahoo Finance continuous front-month copper futures (HG=F) daily
closes via yfinance; each month's value is its last trading day close in
US dollars per pound. The two most recent months are refreshed each run so
the just-ended month finalizes and revisions land. No API key required.
"""
from fetch_utils import MONTH_MAP, atomic_write_json, find_indicator, load_json, set_monthly_value
import argparse
import json
import logging
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

try:
    import yfinance as yf
except ImportError:
    print("yfinance is required. Install with: pip install yfinance")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
FINANCIALS_PATH = ROOT / "json" / "financials-data.json"
SYMBOL = "HG=F"


logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def fetch_recent_month_ends():
    """Return {(year, month_num): last_close} for the two most recent months."""
    df = None
    for attempt in range(3):
        try:
            df = yf.download(SYMBOL, period="3mo", interval="1d", progress=False, auto_adjust=False)
        except Exception as exc:  # yfinance raises on transient Yahoo failures
            logger.warning("yfinance download attempt %s failed: %s", attempt + 1, exc)
            df = None
        if df is not None and len(df) > 0:
            break
        if attempt < 2:
            time.sleep(2 ** attempt)
    if df is None or len(df) == 0:
        return {}
    close = df["Close"]
    if hasattr(close, "columns"):  # newer yfinance returns (Price, Ticker) columns
        close = close.iloc[:, 0]

    month_ends = {}
    for date, value in close.items():
        try:
            price = float(value)
        except (TypeError, ValueError):
            continue
        month_ends[(date.year, date.month)] = price  # later rows overwrite: last trading day wins
    recent_keys = sorted(month_ends)[-2:]
    return {key: month_ends[key] for key in recent_keys}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    data = load_json(FINANCIALS_PATH)
    indicator = find_indicator(data, "copper-futures", "Yahoo Finance")
    if indicator is None:
        logger.error("copper-futures (Yahoo Finance) indicator not found")
        sys.exit(1)

    # Daily gate (like fetch_crack_spread): month-end values only change at
    # month boundaries, so one yfinance pull per day is enough.
    now = datetime.now(timezone.utc)
    if not args.dry_run:
        try:
            last = datetime.fromisoformat(indicator["lastUpdated"].replace("Z", "+00:00"))
            if last.date() == now.date():
                logger.info("Copper futures updated today; skipping fetch")
                return
        except (KeyError, ValueError):
            pass

    month_ends = fetch_recent_month_ends()
    if not month_ends:
        logger.error("No copper futures data returned by yfinance")
        sys.exit(1)
    updates = {}
    for (year, month), price in sorted(month_ends.items()):
        updates.setdefault(str(year), {})[MONTH_MAP[f"{month:02d}"]] = f"{price:.4f}"
    logger.info("Parsed month-end closes: %s", updates)

    if args.dry_run:
        print(json.dumps(updates, indent=2))
        return

    newest_year, newest_month = max(month_ends)
    had_new_month = indicator.get(str(newest_year), {}).get(MONTH_MAP[f"{newest_month:02d}"]) is None

    changed = False
    for (year, month), price in sorted(month_ends.items()):
        if set_monthly_value(indicator, year, MONTH_MAP[f"{month:02d}"], f"{price:.4f}"):
            logger.info("Set %s %s = %.4f", year, MONTH_MAP[f"{month:02d}"], price)
            changed = True

    if not changed:
        logger.info("No copper futures changes; skipping write")
        return

    indicator["newMonth"] = had_new_month
    indicator["lastUpdated"] = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    data["lastUpdated"] = indicator["lastUpdated"]
    atomic_write_json(FINANCIALS_PATH, data)
    logger.info("Updated %s", FINANCIALS_PATH)


if __name__ == "__main__":
    main()
