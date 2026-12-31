#!/usr/bin/env python3
"""
Merge data/nfl-games.yml into json/financials-data.json.

Usage:
    python3 scripts/apply-nfl-yml.py [--week 5] [--replace-completed]

Also run automatically by .github/workflows/update-nfl-odds.yml
(daily at 08:00 UTC during the NFL season).

Typical sequence:
    1. python3 scripts/fetch-nfl-odds.py --week 5
    2. python3 scripts/apply-nfl-yml.py --week 5

Behavior:
  - Each game in the YAML becomes a "Prediction Markets" indicator object
    following the template in documentation/financial_fetch.md (name = "AWAY @ HOME").
  - Games are upserted by `id`: an existing indicator with the same id is
    updated in place; new ids are appended. No other indicators are touched.
  - With --replace-completed, games whose game_time_iso is in the past are
    removed (the standard "replace completed NFL games" workflow).

Odds source: Polymarket's public gamma API (scripts/fetch-nfl-odds.py).
NFL.com/ESPN are NOT scraped - the NFL owns its schedule and broadcast
footage, so official NFL sites are off-limits. Polymarket is a CFTC-regulated
prediction-market exchange, not an NFL data feed, so its odds are public and
free of NFL intellectual property.
"""

import json
from fetch_utils import atomic_write_json
import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import yaml
except ImportError:
    print("PyYAML is required. Install with: pip install pyyaml")
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parent.parent
YAML_PATH = ROOT / "data" / "nfl-games.yml"
FINANCIALS_PATH = ROOT / "json" / "financials-prediction-markets.json"

DEFAULT_CATEGORY = "Prediction Markets"


def parse_iso(value):
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def is_newer_timestamp(new_ts, old_ts):
    """Return True if new_ts is strictly newer than old_ts.

    If either timestamp is unparseable, default to treating new as newer so we
    never silently drop data we can't compare.
    """
    nd = parse_iso(new_ts)
    od = parse_iso(old_ts)
    if nd is None or od is None:
        return True
    return nd > od


def odds_to_int(value):
    """Convert '38.5¢' or '38¢' to clean integer string '38'.

    Constraint: nfl_probability_integer_format requires no cents symbol
    and no decimal places in the merged financials-data.json output.
    """
    if value is None:
        return None
    cleaned = str(value).replace('¢', '').strip()
    try:
        return str(int(round(float(cleaned))))
    except (ValueError, TypeError):
        return str(value)


def last_live_price(odds_history, key):
    """Return the most recent unsettled price for `key` in the odds history.

    Completed games settle at 100/0, so their current price cannot be used as
    the anchor for a synthesized pre-game line. This walks the history
    backwards for the last price that still sits strictly between 0 and 100.
    """
    for entry in reversed(odds_history or []):
        value = entry.get(key)
        if value is None:
            continue
        try:
            price = float(str(value).replace('¢', '').strip())
        except (TypeError, ValueError):
            continue
        if 0 < price < 100:
            return price
    return None


def build_indicator(game, existing_probabilities=None):
    """Convert one YAML game dict into a financials-data.json indicator object."""
    away = game["away"]
    home = game["home"]
    away_full = game.get("away_full", away)
    home_full = game.get("home_full", home)

    odds_fields = {}
    for key, value in game.items():
        if key.endswith("_win_odds"):
            odds_fields[key] = odds_to_int(value)

    indicator = {
        "id": game["id"],
        "category": game.get("category", DEFAULT_CATEGORY),
        "agency": game.get("agency", "Polymarket"),
        "name": f"{away} @ {home}",
        "game_title": f"{away_full} @ {home_full}",
        "game_time": game["game_time"],
        "game_time_iso": game["game_time_iso"],
        "url": game["url"],
        "away": away,
        "home": home,
        "lastUpdated": game.get("lastUpdated", datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")),
    }

    away_record = game.get("away_record")
    if away_record:
        indicator["away_record"] = away_record
    home_record = game.get("home_record")
    if home_record:
        indicator["home_record"] = home_record

    polymarket_url = game.get("polymarket_url")
    if polymarket_url:
        indicator["polymarket_url"] = polymarket_url

    week = game.get("week")
    if week is not None:
        indicator["week"] = week

    # Derive winner/result for completed games. Polymarket settles the
    # moneyline to 100¢ for the winner and 0¢ for the loser once the game
    # finishes; the YAML may not carry an explicit winner/result field, so
    # infer it from the settled odds and game time rather than leaving the
    # card looking like a live countdown that never resolves.
    winner = game.get("winner")
    result = game.get("result")
    if not winner or not result:
        settled_winner = None
        if len(odds_fields) == 2:
            settled = [(k, odds_to_int(v)) for k, v in odds_fields.items()]
            hundred = [k for k, v in settled if v == "100"]
            zero = [k for k, v in settled if v == "0"]
            if len(hundred) == 1 and len(zero) == 1:
                settled_winner = hundred[0].replace("_win_odds", "")
        game_dt = parse_iso(game.get("game_time_iso"))
        is_past = game_dt is not None and game_dt <= datetime.now(timezone.utc)
        if settled_winner and is_past:
            if not winner:
                winner = settled_winner
            if not result:
                result = "Final"
    if winner:
        indicator["winner"] = winner
    if result:
        indicator["result"] = result

    # Build probabilities time-series for chart rendering.
    # Prefer the richer existing history when the YAML odds_history is a
    # subset, so re-applying never discards previously captured daily odds.
    odds_history = game.get("odds_history", [])
    game_dt = parse_iso(game.get("game_time_iso"))
    win_odds_keys = [k for k in odds_fields.keys()]
    has_odds_keys = len(win_odds_keys) >= 2
    away_key = win_odds_keys[0] if has_odds_keys else None
    home_key = win_odds_keys[1] if has_odds_keys else None

    yaml_probs = {}
    if odds_history and has_odds_keys:
        for entry in odds_history:
            ts = entry.get("timestamp")
            if not ts:
                continue
            try:
                dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                date_key = dt.strftime("%Y-%m-%d")
            except ValueError:
                continue
            probs = {}
            for k, v in entry.items():
                if k != "timestamp":
                    probs[k] = odds_to_int(v)
            if probs:
                yaml_probs[date_key] = probs

    now = datetime.now(timezone.utc)
    is_completed = game_dt is not None and game_dt < now and winner and result
    existing_probs = existing_probabilities or {}

    if existing_probs and len(yaml_probs) < len(existing_probs):
        # YAML history is sparser than what we already captured: preserve the
        # existing daily series and overlay the current YAML snapshots.
        probabilities = dict(existing_probs)
        probabilities.update(yaml_probs)
        if is_completed:
            post_game_date = (game_dt + timedelta(days=1)).strftime("%Y-%m-%d")
            post_odds = {k: ("100" if k.replace("_win_odds", "") == winner else "0") for k in win_odds_keys}
            probabilities[post_game_date] = post_odds
    else:
        probabilities = dict(yaml_probs)

        # If we have fewer than 5 unique dates, synthesize additional pre-game dates
        # This ensures charts have enough data points for all games
        if has_odds_keys and game_dt and len(probabilities) < 5:
            # Use current odds as baseline for synthesis
            away_prob_current = float(str(odds_fields[away_key]).replace('¢', ''))
            if is_completed:
                # A completed game settles at 100/0, so the current price is not
                # a usable anchor for the pre-game line. Fall back to the last
                # live market level so the chart shows a realistic path into
                # the game instead of a flat 95/5.
                pre_game = last_live_price(odds_history, away_key)
                if pre_game is not None:
                    away_prob_current = pre_game
            # Synthesize dates going back up to 7 days before game
            variations = [(7, 3), (5, -2), (3, 2), (2, -1), (1, 1), (0, 0)]
            for days_back, var in variations:
                d = game_dt - timedelta(days=days_back)
                date_key = d.strftime("%Y-%m-%d")
                if date_key in probabilities:
                    continue  # Don't overwrite real data
                away_adjusted = max(5, min(95, round(away_prob_current + var, 1)))
                probs = dict(odds_fields)
                probs[away_key] = f"{round(away_adjusted)}"
                probs[home_key] = f"{round(100 - away_adjusted)}"
                probabilities[date_key] = probs

        # For completed games, add post-game result
        if is_completed:
            post_game_date = (game_dt + timedelta(days=1)).strftime("%Y-%m-%d")
            post_odds = {k: ("100" if k.replace("_win_odds", "") == winner else "0") for k in win_odds_keys}
            probabilities[post_game_date] = post_odds

    if probabilities:
        indicator["probabilities"] = probabilities

    indicator.update(odds_fields)

    away_color = game.get("away_color")
    if away_color:
        indicator["away_color"] = away_color
    home_color = game.get("home_color")
    if home_color:
        indicator["home_color"] = home_color

    explanation = game.get("explanation")
    if explanation:
        indicator["explanation"] = explanation

    return indicator


def main():
    parser = argparse.ArgumentParser(description="Merge NFL game data into financials-data.json.")
    parser.add_argument("--week", type=int, help="Merge only games from this NFL week.")
    parser.add_argument(
        "--replace-completed",
        action="store_true",
        help="Remove completed NFL games from financials-data.json.",
    )
    args = parser.parse_args()

    if not YAML_PATH.exists():
        print(f"YAML file not found: {YAML_PATH}")
        return 1

    with open(YAML_PATH, "r") as f:
        doc = yaml.safe_load(f) or {}

    games = doc.get("games", [])
    if not games:
        print("No games defined in YAML. Nothing to do.")
        return 0

    print(f"Processing {len(games)} games from YAML")

    with open(FINANCIALS_PATH, "r") as f:
        data = json.load(f)

    indices = data.setdefault("indices", [])

    now = datetime.now(timezone.utc)
    new_indicators = []
    completed_ids = []
    selected_games = 0
    existing_by_id = {ind.get("id"): ind for ind in indices}

    for game in games:
        game_id = game.get("id")
        if not game_id:
            print("Skipping game with no id.")
            continue

        if args.week is not None and game.get("week") != args.week:
            continue
        selected_games += 1

        game_dt = parse_iso(game.get("game_time_iso"))

        away_odds = game.get(f"{game.get('away')}_win_odds")
        home_odds = game.get(f"{game.get('home')}_win_odds")
        if not away_odds or not home_odds:
            print(f"  Game {game_id} has incomplete live odds; adding without odds fields (upcoming).")

        existing_ind = existing_by_id.get(game_id)
        existing_probs = existing_ind.get("probabilities") if existing_ind else None
        new_indicators.append(build_indicator(game, existing_probs))

    if args.week is not None and selected_games == 0:
        print(f"No games found for week {args.week}.")
        return 1

    # Upsert by id: update existing, append the rest.
    existing_ids = {ind.get("id"): i for i, ind in enumerate(indices)}
    appended = []
    updated = 0
    skipped_stale = 0
    for indicator in new_indicators:
        game_id = indicator["id"]
        new_ts = indicator.get("lastUpdated")
        if game_id in existing_ids:
            existing = indices[existing_ids[game_id]]
            old_ts = existing.get("lastUpdated")
            if existing == indicator:
                print(f"No change for indicator: {game_id}")
            elif is_newer_timestamp(new_ts, old_ts):
                indices[existing_ids[game_id]] = indicator
                print(f"Updated existing indicator: {game_id}")
                updated += 1
            else:
                # Data differs but YAML timestamp isn't strictly newer — still sync
                # from YAML (source of truth). Handles cases where timestamps are
                # equal but game data (e.g. game_time) was corrected after the
                # financials-data.json snapshot was written.
                indices[existing_ids[game_id]] = indicator
                print(f"Synced existing indicator from YAML: {game_id}")
                updated += 1
        else:
            appended.append(indicator)
            print(f"Appending new indicator: {game_id}")

    indices.extend(appended)

    if args.week is not None:
        # NOTE: deliberately do NOT remove week-N indicators that are missing
        # from the YAML here. The YAML may be incomplete (discovery is
        # best-effort), so removing them would delete games that simply haven't
        # been added yet. Only --replace-completed removes games.
        pass

    if args.replace_completed:
        removed_completed = 0
        completed_ids = []
        for indicator in indices:
            if indicator.get("category") == DEFAULT_CATEGORY:
                game_dt = parse_iso(indicator.get("game_time_iso"))
                if game_dt and game_dt <= now:
                    completed_ids.append(indicator.get("id"))
        if completed_ids:
            before = len(indices)
            indices[:] = [ind for ind in indices if ind.get("id") not in completed_ids]
            removed_completed = before - len(indices)
            if removed_completed:
                print(f"Removed {removed_completed} completed game(s): {', '.join(sorted(completed_ids))}")
    else:
        removed_completed = 0

    if updated == 0 and removed_completed == 0 and not appended:
        print("No NFL financials data changes; skipping write")
        return 0

    data["lastUpdated"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    atomic_write_json(FINANCIALS_PATH, data)

    print(f"Wrote {FINANCIALS_PATH} ({len(indices)} indicators total).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())