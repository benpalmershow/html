#!/usr/bin/env python3
"""
Print the current NFL week number based on game dates in data/nfl-games.yml.

Selection logic:
  - Pick the nearest week among games whose game_time_iso is still in the
    future (the current/upcoming week being played).
  - If no upcoming games remain, fall back to the largest week present.

Also supports a top-level ``bye_weeks`` map in the YAML (team abbreviation ->
week number) for teams on bye. With --bye-week <n>, prints the team
abbreviations on bye for that week.

Usage:
    python3 scripts/determine_nfl_week.py [--bye-week 5]

Prints the week number on stdout (empty string if no usable games).
Used by .github/workflows/update-nfl-odds.yml.
"""

import argparse
import datetime
import sys
from pathlib import Path

try:
    import yaml
except ImportError:
    print()
    sys.exit(0)


def main() -> int:
    parser = argparse.ArgumentParser(description="Determine current NFL week from YAML.")
    parser.add_argument("--bye-week", type=int, help="Print teams on bye for this week number.")
    args = parser.parse_args()

    doc = yaml.safe_load(Path("data/nfl-games.yml").read_text()) or {}
    now = datetime.datetime.now(datetime.timezone.utc)
    weeks = []
    for g in doc.get("games", []):
        w = g.get("week")
        iso = g.get("game_time_iso")
        if w is None or not iso:
            continue
        try:
            dt = datetime.datetime.fromisoformat(iso.replace("Z", "+00:00"))
        except ValueError:
            continue
        weeks.append((w, dt))
    if not weeks:
        print()
        return 0

    if args.bye_week is not None:
        # Teams with games in the YAML at all.
        all_teams = set()
        for g in doc.get("games", []):
            for k in ("away", "home"):
                v = g.get(k)
                if v:
                    all_teams.add(v)
        # Teams playing in the target week.
        playing = set()
        for g in doc.get("games", []):
            if g.get("week") == args.bye_week:
                for k in ("away", "home"):
                    v = g.get(k)
                    if v:
                        playing.add(v)
        bye_teams = sorted(all_teams - playing)
        # Also honor explicit bye_weeks map if present in YAML.
        explicit_bye = doc.get("bye_weeks") or {}
        for team, wk in explicit_bye.items():
            if wk == args.bye_week and team not in bye_teams:
                bye_teams.append(team)
        for team in sorted(bye_teams):
            print(team)
        return 0

    upcoming = [w for w, dt in weeks if dt >= now]
    if upcoming:
        print(min(upcoming))
    else:
        print(max(w for w, _ in weeks))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
