#!/usr/bin/env python3
"""
Detect NFL games Polymarket has settled and dispatch a targeted odds refresh.

Runs `fetch-nfl-odds.py --check` (which reports games settled at 100/0 on
Polymarket but not yet in data/nfl-games.yml). For each such game it sends a
GitHub `nfl-game-complete` repository_dispatch naming the game ids; the
NFL Odds Refresh workflow then refreshes only those games.

While any unsettled game is inside its completion window (30 min before
kickoff through 10h after), it also sleeps and dispatches an `nfl-watch-tick`
to chain the next watcher run. This keeps detection latency at a few minutes
without depending on GitHub's best-effort */5 schedule firing on time; the
schedule only bootstraps/restarts the chain. A token is required to dispatch
(GITHUB_TOKEN inside Actions suffices for same-repo repository_dispatch).

Usage:
    python3 scripts/dispatch_nfl_complete.py [--dry-run] [--no-chain]
"""

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
YAML_PATH = ROOT / "data" / "nfl-games.yml"
API_BASE = "https://api.github.com"


def run_check():
    result = subprocess.run(
        [sys.executable, "scripts/fetch-nfl-odds.py", "--check"],
        cwd=ROOT, capture_output=True, text=True, timeout=600,
    )
    lines = [ln for ln in result.stdout.splitlines() if ln.strip()]
    if result.returncode != 0 or not lines:
        raise RuntimeError(f"--check failed (exit {result.returncode}): {result.stderr.strip()[-500:]}")
    return json.loads(lines[-1])


def active_games(now):
    """Unsettled games from 30 min before kickoff through 10h after."""
    doc = yaml.safe_load(YAML_PATH.read_text(encoding="utf-8")) or {}
    active = []
    for g in doc.get("games", []):
        iso = g.get("game_time_iso")
        if not iso:
            continue
        try:
            gt = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        except ValueError:
            continue
        if gt.tzinfo is None:
            gt = gt.replace(tzinfo=timezone.utc)
        away, home = g.get("away"), g.get("home")
        odds = {
            str(g.get(f"{away}_win_odds", "")).replace("¢", "").strip(),
            str(g.get(f"{home}_win_odds", "")).replace("¢", "").strip(),
        }
        if odds in ({"100", "0"}, {"100.0", "0.0"}):
            continue
        if (gt - timedelta(minutes=30)) <= now <= (gt + timedelta(hours=10)):
            active.append(g.get("id", f"{away}@{home}"))
    return active


def post_dispatch(token, repo, event_type, payload):
    body = json.dumps({"event_type": event_type, "client_payload": payload}).encode()
    req = urllib.request.Request(
        f"{API_BASE}/repos/{repo}/dispatches", data=body, method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    last_error = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp.read()
            return True
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode(errors="replace")[:300]
            except Exception:  # noqa: BLE001
                pass
            last_error = f"HTTP {e.code} {e.reason}: {detail}"
        except Exception as e:  # noqa: BLE001 - logged and retried
            last_error = e
            if attempt < 2:
                time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"dispatch {event_type} failed: {last_error}")


def main():
    parser = argparse.ArgumentParser(description="Dispatch targeted NFL refresh for Polymarket-settled games.")
    parser.add_argument("--dry-run", action="store_true", help="Report what would be dispatched; send nothing, do not chain.")
    parser.add_argument("--no-chain", action="store_true", help="Dispatch settled games but do not sleep/chain the next tick.")
    parser.add_argument("--interval", type=int, default=int(os.environ.get("NFL_WATCH_INTERVAL", "150")),
                        help="Seconds to wait before dispatching the next watch tick.")
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "benpalmershow/html"))
    args = parser.parse_args()

    token = (os.environ.get("NFL_DISPATCH_TOKEN") or os.environ.get("GH_TOKEN")
             or os.environ.get("GITHUB_TOKEN") or "").strip()
    summary = {"settled_on_source": [], "dispatched": [], "pending": [],
               "watch_active": False, "active_games": [], "chained": False,
               "dry_run": args.dry_run, "errors": []}
    check_error = None
    try:
        check = run_check()
        summary["settled_on_source"] = check.get("settled_on_source", [])
        summary["pending"] = check.get("pending", [])
    except Exception as e:  # noqa: BLE001 - chain must survive a transient Polymarket failure
        check_error = str(e)
        summary["errors"].append(check_error)
        print(f"warning: {check_error}", file=sys.stderr)

    now = datetime.now(timezone.utc)
    summary["active_games"] = active_games(now)
    summary["watch_active"] = bool(summary["active_games"])

    settled = summary["settled_on_source"]
    if settled and args.dry_run:
        print(f"dry-run: would dispatch nfl-game-complete for {settled}")
    elif settled and token:
        try:
            post_dispatch(token, args.repo, "nfl-game-complete",
                          {"game_ids": settled, "source": "nfl-completion-watch"})
            summary["dispatched"] = settled
            print(f"dispatched nfl-game-complete for {settled}")
        except Exception as e:  # noqa: BLE001
            summary["errors"].append(str(e))
            print(f"warning: {e}", file=sys.stderr)
    elif settled:
        summary["errors"].append("no GitHub token (GITHUB_TOKEN/GH_TOKEN/NFL_DISPATCH_TOKEN); skipping dispatch")
        print("warning: no GitHub token; skipping dispatch", file=sys.stderr)

    if summary["watch_active"] and not args.dry_run and not args.no_chain and token:
        print(f"watch active for {summary['active_games']}; next tick in {args.interval}s")
        time.sleep(args.interval)
        try:
            post_dispatch(token, args.repo, "nfl-watch-tick", {"source": "nfl-completion-watch"})
            summary["chained"] = True
        except Exception as e:  # noqa: BLE001
            summary["errors"].append(str(e))
            print(f"warning: {e}", file=sys.stderr)
    elif summary["watch_active"]:
        print(f"watch active for {summary['active_games']} (not chaining: dry-run/no-chain/no token)")

    print(json.dumps(summary))
    # Chain already dispatched above; surface a failed check without breaking the chain.
    return 1 if check_error and not summary["chained"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
