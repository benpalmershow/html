#!/usr/bin/env python3
"""
Fetch LIVE win odds for NFL games from Polymarket and refresh data/nfl-games.yml.

Mirrors scripts/fetch_world_cup.py: a scheduled script polls a public API and
rewrites the data file. No NFL.com/ESPN scraping - the NFL owns its schedule
and broadcast footage, so official NFL sites are off-limits. Polymarket is a
CFTC-regulated prediction-market exchange (not an NFL data feed), so its odds
are public, machine-readable, and free of NFL intellectual property.

Usage:
    python3 scripts/fetch-nfl-odds.py [--week 5] [--game-id ne-sea-2026-09-09]

For each game with a polymarket_slug, this queries:
    https://gamma-api.polymarket.com/events?slug=<slug>
and rewrites the <TEAM>_win_odds fields from the moneyline market's
outcomePrices (e.g. "0.385" -> "38.5¢"). The `lastUpdated` field is set to the
event's updatedAt timestamp. All other YAML content is preserved.

The moneyline market is identified by Polymarket's sportsMarketType field and
the exact away/home outcome labels. Other markets, including spreads and
totals, are ignored.
"""

import argparse
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import yaml
except ImportError:
    print("PyYAML is required. Install with: pip install pyyaml")
    raise SystemExit(1)

from polymarket_utils import (
    fetch_event,
    find_moneyline,
    parse_game_time_iso,
    price_to_cents,
)

ROOT = Path(__file__).resolve().parent.parent
YAML_PATH = ROOT / "data" / "nfl-games.yml"


def is_live_window(game, now, pre_minutes=15, post_hours=4):
    gt = parse_game_time_iso(game.get("game_time_iso"))
    if gt is None:
        return True
    if gt.tzinfo is None:
        gt = gt.replace(tzinfo=timezone.utc)
    if now >= gt - timedelta(minutes=pre_minutes) and now <= gt + timedelta(hours=post_hours):
        return True
    return False


def is_post_game_window(game, now, post_hours=4, immediate_hours=1):
    """Check if we're in the immediate post-game window for aggressive polling.

    Games typically last ~3 hours, but can end earlier or go to OT. This window
    starts at game_time + 2h45m and runs for `immediate_hours` for frequent
    polling to catch settled odds as soon as Polymarket resolves the market.
    """
    gt = parse_game_time_iso(game.get("game_time_iso"))
    if gt is None:
        return False
    if gt.tzinfo is None:
        gt = gt.replace(tzinfo=timezone.utc)
    # Start 2h45m after kickoff (typical game duration, with buffer for early finishes)
    window_start = gt + timedelta(hours=2, minutes=45)
    window_end = window_start + timedelta(hours=immediate_hours)
    return window_start <= now <= window_end


def is_recently_updated(game, now, max_age_min=3):
    lu = game.get("lastUpdated")
    if not lu:
        return False
    try:
        if lu.endswith("Z"):
            lu_dt = datetime.fromisoformat(lu[:-1] + "+00:00")
        else:
            lu_dt = datetime.fromisoformat(lu)
        if lu_dt.tzinfo is None:
            lu_dt = lu_dt.replace(tzinfo=timezone.utc)
        return (now - lu_dt) < timedelta(minutes=max_age_min)
    except Exception:
        return False


def check_pending_games() -> int:
    """Print JSON describing actionable/unsettled NFL games."""
    doc = yaml.safe_load(YAML_PATH.read_text(encoding="utf-8")) or {}
    now = datetime.now(timezone.utc)
    pending = []
    target_ids = []
    settled_on_source = []
    stale_unsettled = []
    for g in doc.get("games", []):
        iso = g.get("game_time_iso")
        if not iso:
            continue
        try:
            gt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        except ValueError:
            continue
        if gt.tzinfo is None:
            gt = gt.replace(tzinfo=timezone.utc)
        away = g.get("away")
        home = g.get("home")
        away_odds = str(g.get(f"{away}_win_odds", "")).replace("¢", "").strip()
        home_odds = str(g.get(f"{home}_win_odds", "")).replace("¢", "").strip()
        settled = {away_odds, home_odds} in ({"100", "0"}, {"100.0", "0.0"})
        game_id = g.get("id", f"{away}@{home}")
        if settled:
            continue

        # Actionable window: 30 min before kickoff through 36h after kickoff.
        if (gt - timedelta(minutes=30)) <= now <= (gt + timedelta(hours=36)):
            pending.append(game_id)
            # Targeted fast path only for post-game unsettled games.
            if now >= (gt + timedelta(hours=2, minutes=45)):
                target_ids.append(game_id)

        # Stale warning: >6h after kickoff and still unsettled (bounded to last 72h).
        if (gt + timedelta(hours=6)) <= now <= (gt + timedelta(hours=72)):
            stale_unsettled.append(game_id)

        # Only hit Polymarket for games in the actionable window.
        in_actionable = (gt - timedelta(minutes=30)) <= now <= (gt + timedelta(hours=36))
        slug = g.get("polymarket_slug")
        if slug and in_actionable:
            try:
                events = fetch_event(slug)
                if events:
                    ml = find_moneyline(events[0], g.get("away_pm_name"), g.get("home_pm_name"),
                                        g.get("away_full"), g.get("home_full"))
                    if ml:
                        a, b = ml
                        def _norm(p):
                            try:
                                return str(int(round(float(p) * 100)))
                            except Exception:
                                return str(p)
                        prices = {_norm(a), _norm(b)}
                        if prices == {"100", "0"}:
                            settled_on_source.append(game_id)
                            if game_id not in target_ids:
                                target_ids.append(game_id)
            except Exception as e:
                print(f"  polymarket check failed for {game_id}: {e}", file=sys.stderr)

    targeted_only = len(target_ids) > 0 and len(target_ids) == len(pending)
    result = {
        "pending": pending,
        "pending_count": len(pending),
        "target_ids": target_ids,
        "targeted_only": targeted_only,
        "settled_on_source": settled_on_source,
        "settled_count": len(settled_on_source),
        "stale_unsettled": stale_unsettled,
        "should_run": len(pending) > 0,
    }
    print(json.dumps(result))
    return 0


def determine_nfl_week() -> int:
    """Print the current NFL week number based on game dates in data/nfl-games.yml."""
    doc = yaml.safe_load(Path(YAML_PATH).read_text()) or {}
    now = datetime.now(timezone.utc)
    weeks = []
    for g in doc.get("games", []):
        w = g.get("week")
        iso = g.get("game_time_iso")
        if w is None or not iso:
            continue
        try:
            dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        except ValueError:
            continue
        weeks.append((w, dt))
    if not weeks:
        print()
        return 0
    upcoming = [w for w, dt in weeks if dt >= now]
    print(min(upcoming) if upcoming else max(w for w, _ in weeks))
    return 0


def settle_nfl_game(game_id: str, winner: str) -> int:
    """Manually settle an NFL game in data/nfl-games.yml."""
    doc = yaml.safe_load(YAML_PATH.read_text(encoding="utf-8")) or {}
    games = doc.get("games", [])
    game = next((g for g in games if g.get("id") == game_id), None)
    if not game:
        print(f"Game not found: {game_id}")
        return 1
    away, home = game.get("away"), game.get("home")
    if winner not in (away, home):
        print(f"Winner {winner} must be one of: {away}, {home}")
        return 1
    for team in (away, home):
        game[f"{team}_win_odds"] = "100.0¢" if team == winner else "0.0¢"
    game["winner"] = winner
    game["result"] = "Final"
    game["lastUpdated"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    YAML_PATH.write_text(yaml.safe_dump(doc, sort_keys=False, allow_unicode=True, width=120), encoding="utf-8")
    print(f"Settled {game_id}: {winner} won ({away} {game.get(away+'_win_odds')} / {home} {game.get(home+'_win_odds')})")
    return 0


def validate_nfl_data() -> int:
    """Validate NFL YAML and prediction-markets JSON."""
    errors = []
    pm_path = ROOT / "json" / "financials-prediction-markets.json"
    try:
        data = json.loads(pm_path.read_text(encoding="utf-8"))
        indices = data.get("indices")
        if not isinstance(indices, list):
            errors.append("financials-prediction-markets.json: indices must be a list")
            indices = []
        ids = set()
        for i, ind in enumerate(indices):
            if not isinstance(ind, dict):
                errors.append(f"indices[{i}] not an object")
                continue
            iid = ind.get("id")
            if iid:
                if iid in ids:
                    errors.append(f"duplicate indicator id: {iid}")
                ids.add(iid)
            if ind.get("category") == "Prediction Markets" and ind.get("agency") == "Polymarket" and ind.get("game_time_iso"):
                for k, v in ind.items():
                    if k.endswith("_win_odds") and isinstance(v, str) and ("¢" in v or "." in v):
                        errors.append(f"{iid or ind.get('name')}: {k} must be integer string, got {v!r}")
    except Exception as e:
        errors.append(f"financials-prediction-markets.json: {e}")

    try:
        doc = yaml.safe_load(YAML_PATH.read_text(encoding="utf-8")) or {}
        games = doc.get("games")
        if not isinstance(games, list):
            errors.append("nfl-games.yml: games must be a list")
        else:
            seen = set()
            for g in games:
                gid = g.get("id")
                if not gid:
                    errors.append("nfl game missing id")
                elif gid in seen:
                    errors.append(f"duplicate nfl game id: {gid}")
                else:
                    seen.add(gid)
                for req in ("away", "home", "game_time_iso", "polymarket_slug"):
                    if not g.get(req):
                        errors.append(f"{gid}: missing {req}")
    except Exception as e:
        errors.append(f"nfl-games.yml: {e}")

    if errors:
        print(f"NFL data validation failed ({len(errors)}):")
        for e in errors:
            print(f" - {e}")
        return 1
    print("NFL data validation passed.")
    return 0


def run_pipeline(args):
    """Run the complete NFL odds pipeline end to end.

    Orchestration rules (the "when" and "order" of NFL work) live here:
      1. Determine the current NFL week from data/nfl-games.yml.
      2. Best-effort discovery of games for the current week and next week.
      3. Refresh odds: full pass for the current week (or one game via
         --game-id), then live pass for the gametime window, then post-game
         polling. Hard steps (full refresh, apply, validate) fail the
         pipeline; best-effort steps (discover, live, post-game, validate
         markets) never do.
      4. Apply the YAML into json/financials-prediction-markets.json.
      5. Validate the merged NFL data.
      6. Always record the update-nfl-odds fetch-health status.
    """
    ok = True

    def step(cmd, quiet_stdout=False, best_effort=False):
        display = " ".join(cmd)
        print(f"::group::{display}")
        result = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if result.stdout and not quiet_stdout:
            print(result.stdout, end="")
        if result.stderr:
            print(result.stderr, end="")
        print(f"::endgroup::")
        if result.returncode != 0 and not best_effort:
            print(f"NFL step exited {result.returncode}: {display}")
        return result

    target_game_ids = []
    if args.game_id:
        target_game_ids = [args.game_id]
    if getattr(args, "game_ids", None):
        target_game_ids.extend([g.strip() for g in args.game_ids.split(",") if g.strip()])
    seen = set()
    target_game_ids = [g for g in target_game_ids if not (g in seen or seen.add(g))]

    # Targeted fast path: refresh only specific games (used for post-game triggers).
    if target_game_ids:
        total_updated = 0
        for gid in target_game_ids:
            res = step([sys.executable, "scripts/fetch-nfl-odds.py", "--game-id", gid],
                       best_effort=False)
            if res.returncode != 0:
                ok = False
            m = re.search(r"Refreshed odds for (\d+) of \d+ selected game", res.stdout or "")
            if m:
                total_updated += int(m.group(1))
        week_int = None
    else:
        # 1. Determine current NFL week (best effort).
        week_res = step([sys.executable, "scripts/fetch-nfl-odds.py", "--determine-week"])
        week = week_res.stdout.strip()
        week_int = int(week) if week.isdigit() else None
        if week_int is None:
            print("Could not determine NFL week; proceeding with best-effort discovery.")

        # 2. Discover games for the current week and next week (best effort).
        if week_int is not None:
            step([sys.executable, "scripts/discover-nfl-games.py", "--week", str(week_int)])
            step([sys.executable, "scripts/discover-nfl-games.py", "--week", str(week_int + 1)])
        else:
            step([sys.executable, "scripts/discover-nfl-games.py"])

        # 3. Refresh odds: current week plus recent completed weeks so settled
        #    odds from games that just finished get pulled in too.
        total_updated = 0
        weeks_to_fetch = []
        if week_int is not None:
            for w in range(week_int - args.recent_weeks + 1, week_int + 1):
                if w >= 1 and w not in weeks_to_fetch:
                    weeks_to_fetch.append(w)

        for w in weeks_to_fetch:
            if ok:
                res = step([sys.executable, "scripts/fetch-nfl-odds.py", "--week", str(w)],
                           best_effort=False)
                if res.returncode != 0:
                    ok = False
                m = re.search(r"Refreshed odds for (\d+) of \d+ selected game", res.stdout or "")
                if m:
                    total_updated += int(m.group(1))
        # Live pass for the gametime window (best effort).
        if week_int is not None:
            step([sys.executable, "scripts/fetch-nfl-odds.py", "--week", str(week_int), "--mode", "live"],
                 best_effort=True)
        # Post-game immediate polling across all games (best effort).
        step([sys.executable, "scripts/fetch-nfl-odds.py", "--mode", "post-game",
              "--immediate-hours", str(args.immediate_hours)], best_effort=True)

    # 4. Validate odds markets exist (best effort) - covered by --validate below.

    # 5. Apply YAML to prediction markets (hard step).
    if ok:
        ok = step([sys.executable, "scripts/apply-nfl-yml.py"]).returncode == 0

    # 6. Validate merged NFL data (hard steps).
    if ok:
        ok = step([sys.executable, "-m", "json.tool", "json/financials-prediction-markets.json"],
                  quiet_stdout=True).returncode == 0
    if ok:
        ok = step([sys.executable, "-c",
                   "import yaml; yaml.safe_load(open('data/nfl-games.yml', encoding='utf-8'))"]).returncode == 0
    if ok:
        ok = step([sys.executable, "scripts/fetch-nfl-odds.py", "--validate"]).returncode == 0

    # Always record fetch health so the watchdog has a fresh lastRun.
    step([sys.executable, "scripts/update_fetch_status.py",
          "--workflow", "update-nfl-odds",
          "--status", "ok" if ok else "failed",
          "--changes", str(total_updated),
          "--notes", "NFL odds refresh"])

    return 0 if ok else 1


def main():
    parser = argparse.ArgumentParser(description="Refresh NFL moneyline odds from Polymarket.")
    parser.add_argument("--game-id", help="Refresh one game by its YAML id.")
    parser.add_argument("--week", type=int, help="Refresh only games from this NFL week.")
    parser.add_argument("--recent-weeks", type=int, default=2, help="Refresh this many recent weeks (current week + prior completed weeks).")
    parser.add_argument("--mode", choices=["full", "live", "post-game"], default=os.environ.get("NFL_MODE", "full"), help="full = all selected games; live = only games near/in gametime; post-game = ultra-frequent polling right after games end")
    parser.add_argument("--pre-minutes", type=int, default=int(os.environ.get("NFL_PRE_MINUTES", "15")))
    parser.add_argument("--post-hours", type=int, default=int(os.environ.get("NFL_POST_HOURS", "4")))
    parser.add_argument("--immediate-hours", type=int, default=int(os.environ.get("NFL_IMMEDIATE_HOURS", "8")), help="hours to poll aggressively after game ends (post-game mode)")
    parser.add_argument("--max-age-min", type=int, default=int(os.environ.get("NFL_MAX_AGE_MIN", "3")), help="skip polling if recently updated in live mode")
    parser.add_argument("--no-skip-recent", action="store_true", help="do not skip recently updated games in live mode")
    parser.add_argument("--run-all", action="store_true", help="Run the full NFL odds pipeline: determine week, discover games (current + next week), fetch odds (full/live/post-game), apply YAML to prediction markets, and validate.")
    parser.add_argument("--settle-game-id", help="Manually settle this game id in YAML (use with --settle-winner).")
    parser.add_argument("--settle-winner", help="Winning team abbreviation for --settle-game-id.")
    parser.add_argument("--determine-week", action="store_true", help="Print current NFL week number from data/nfl-games.yml.")
    parser.add_argument("--validate", action="store_true", help="Validate NFL data files (YAML + prediction markets).")
    parser.add_argument("--apply", action="store_true", help="Apply data/nfl-games.yml to json/financials-prediction-markets.json.")
    parser.add_argument("--game-ids", help="Comma-separated game ids to refresh (targeted fast path).")
    parser.add_argument("--check", action="store_true", help="Check for unsettled/actionable NFL games (JSON output).")
    args = parser.parse_args()

    if args.determine_week:
        return determine_nfl_week()
    if args.validate:
        return validate_nfl_data()
    if args.apply:
        return subprocess.run([sys.executable, "scripts/apply-nfl-yml.py"], cwd=ROOT).returncode
    if args.check:
        return check_pending_games()
    if args.settle_game_id:
        if not args.settle_winner:
            print("--settle-winner is required with --settle-game-id")
            return 1
        return settle_nfl_game(args.settle_game_id, args.settle_winner)

    if args.run_all:
        return run_pipeline(args)

    if not YAML_PATH.exists():
        print(f"YAML file not found: {YAML_PATH}")
        return 1

    with open(YAML_PATH, "r") as f:
        doc = yaml.safe_load(f) or {}
    games = doc.setdefault("games", [])

    now = datetime.now(timezone.utc)
    updated = 0
    selected = 0
    skipped_live = 0
    skipped_recent = 0
    missing_slug = 0
    fetch_failures = 0
    target_ids = set()
    if args.game_id:
        target_ids.add(args.game_id)
    if getattr(args, "game_ids", None):
        target_ids.update([g.strip() for g in args.game_ids.split(",") if g.strip()])

    for game in games:
        game_id = game.get("id")
        if target_ids and game_id not in target_ids:
            continue
        if args.week is not None and game.get("week") != args.week:
            continue

        # Skip games already settled to 100/0 (final). Avoids clobbering manual
        # settles and saves API calls. Use --game-id to force a specific game.
        away = game.get("away")
        home = game.get("home")
        away_odds = str(game.get(f"{away}_win_odds", "")).replace("¢", "").strip()
        home_odds = str(game.get(f"{home}_win_odds", "")).replace("¢", "").strip()
        is_settled = {away_odds, home_odds} in ({"100", "0"}, {"100.0", "0.0"})
        game_dt = parse_game_time_iso(game.get("game_time_iso"))
        if game_dt and game_dt.tzinfo is None:
            game_dt = game_dt.replace(tzinfo=timezone.utc)
        is_past = bool(game_dt and game_dt <= now)
        if is_settled and is_past and not target_ids:
            continue
        if args.mode == "live":
            if not is_live_window(game, now, pre_minutes=args.pre_minutes, post_hours=args.post_hours):
                skipped_live += 1
                continue
            if not args.no_skip_recent and is_recently_updated(game, now, max_age_min=args.max_age_min):
                skipped_recent += 1
                continue
        elif args.mode == "post-game":
            if not is_post_game_window(game, now, post_hours=args.post_hours, immediate_hours=args.immediate_hours):
                skipped_live += 1
                continue
            # In post-game mode, don't skip recent updates - we want to catch settled odds
        selected += 1
        slug = game.get("polymarket_slug")
        if not slug:
            print(f"[{game_id}] no polymarket_slug; skipping")
            missing_slug += 1
            continue

        try:
            events = fetch_event(slug)
        except (urllib.error.URLError, urllib.error.HTTPError) as e:
            print(f"[{game_id}] API error for slug {slug} (after retries): {e}")
            fetch_failures += 1
            continue
        except Exception as e:
            print(f"[{game_id}] unexpected error: {e}")
            fetch_failures += 1
            continue

        # Rate limiting: wait between API calls
        if args.mode == "post-game":
            time.sleep(1)
        else:
            time.sleep(random.uniform(0.2, 0.6))

        if not events:
            print(f"[{game_id}] no event for slug {slug}")
            continue
        event = events[0]

        away_pm = game.get("away_pm_name")
        home_pm = game.get("home_pm_name")
        if not away_pm or not home_pm:
            print(f"[{game_id}] missing away_pm_name/home_pm_name; skipping")
            continue

        found = find_moneyline(event, away_pm, home_pm, game.get("away_full"), game.get("home_full"))
        if not found:
            print(f"[{game_id}] moneyline market not found in event {event.get('id')}")
            continue

        away_price, home_price = found
        away_odds = price_to_cents(away_price)
        home_odds = price_to_cents(home_price)
        if away_odds is None or home_odds is None:
            print(f"[{game_id}] unparseable prices: {away_price}, {home_price}")
            continue

        away_key = f"{game['away']}_win_odds"
        home_key = f"{game['home']}_win_odds"
        old_away = game.get(away_key)
        old_home = game.get(home_key)
        game[away_key] = away_odds
        game[home_key] = home_odds
        new_updated_at = event.get("updatedAt") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        changed = old_away != away_odds or old_home != home_odds or game.get("lastUpdated") != new_updated_at
        game["lastUpdated"] = new_updated_at

        # Append to odds history for charting when the snapshot changes.
        if changed:
            history = game.setdefault("odds_history", [])
            snapshot = {
                "timestamp": new_updated_at,
                away_key: away_odds,
                home_key: home_odds,
            }
            if not history or history[-1] != snapshot:
                history.append(snapshot)
            print(f"[{game_id}] {away_key}: {old_away} -> {away_odds} | {home_key}: {old_home} -> {home_odds} | lastUpdated: {game['lastUpdated']}")
            updated += 1
        else:
            print(f"[{game_id}] no odds change; lastUpdated: {game['lastUpdated']}")

    if selected == 0:
        if args.game_id or args.week is not None:
            print("No games matched the requested filters.")
            return 1
        print("No games matched the requested filters (live mode: no games in gametime window).")
        return 0

    if updated == 0:
        print(f"No NFL odds changes for {selected} selected game(s) in {YAML_PATH} (mode={args.mode}; skipped_live={skipped_live}; skipped_recent={skipped_recent}; missing_slug={missing_slug}; fetch_failures={fetch_failures}); skipping write")
        return 0

    from fetch_utils import atomic_write_text
    rendered = yaml.safe_dump(doc, sort_keys=False, allow_unicode=True, width=1000)
    atomic_write_text(YAML_PATH, rendered)

    print(f"Refreshed odds for {updated} of {selected} selected game(s) in {YAML_PATH} (mode={args.mode}; skipped_live={skipped_live}; skipped_recent={skipped_recent}; missing_slug={missing_slug}; fetch_failures={fetch_failures})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
