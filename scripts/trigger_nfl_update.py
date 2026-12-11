#!/usr/bin/env python3
"""Detect freshly finished NFL games and trigger the update-nfl-odds workflow via repository_dispatch.

Sends a single dispatch (no game_id) so the workflow runs its full-week refresh
and post-game sweep, rather than one dispatch per finished game.
"""
import os, sys, json, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parent.parent
YAML_PATH = ROOT / "data" / "nfl-games.yml"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
REPO = os.environ.get("GITHUB_REPOSITORY", "benpalmershow/html")

# A game is considered finished 3.5h after kickoff; only trigger for games
# that finished within the last 6 hours so repeat scheduler runs don't keep
# dispatching for the same slate.
FINISHED_AFTER = timedelta(hours=3, minutes=30)
TRIGGER_WINDOW = timedelta(hours=6)


def main():
    if not TOKEN:
        print("GH_TOKEN/GITHUB_TOKEN required"); return 1
    doc = yaml.safe_load(YAML_PATH.read_text()) or {}
    now = datetime.now(timezone.utc)
    finished = []
    for g in doc.get("games", []):
        gt = g.get("game_time_iso")
        if not gt:
            continue
        try:
            dt = datetime.fromisoformat(gt.replace("Z", "+00:00"))
        except Exception:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        if FINISHED_AFTER <= now - dt <= TRIGGER_WINDOW:
            finished.append(g["id"])
    if not finished:
        print("no freshly finished games")
        return 0
    payload = json.dumps({"event_type": "nfl-game-complete", "client_payload": {"finished": finished}}).encode()
    req = urllib.request.Request(
        f"https://api.github.com/repos/{REPO}/dispatches",
        data=payload,
        headers={"Authorization": f"Bearer {TOKEN}", "Accept": "application/vnd.github+json", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req) as r:
            print(f"triggered update for {len(finished)} finished game(s): {', '.join(finished)} ({r.status})")
    except urllib.error.HTTPError as e:
        print(f"dispatch failed: {e.code} {e.read().decode()[:200]}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
