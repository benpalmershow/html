#!/usr/bin/env python3
"""Regenerate the match lines in a journal post from prediction-market data.

Rebuilds the block between <!-- match-lines:start --> and
<!-- match-lines:end --> in a post (default: the Week 15 movers post) from
json/financials-prediction-markets.json: settled games first, then the
remaining games by favorite odds, each linked to its Numbers card with the
favorite's movement since the first odds recorded for that game.

Usage:
    python3 scripts/generate_match_lines.py [--week N] [--data PATH] [POST]
"""
import argparse
import json
import re
import sys
import urllib.parse
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_POST = "article/posts/2026-12-18-prediction-markets-week-15-movers.md"
START_MARKER = "<!-- match-lines:start -->"
END_MARKER = "<!-- match-lines:end -->"


def fmt(day):
    return date.fromisoformat(day).strftime("%b %-d")


def full_names(game):
    title = game.get("game_title") or ""
    away_full, sep, home_full = title.partition(" @ ")
    if not sep:
        away_full, home_full = game.get("away", ""), game.get("home", "")
    return away_full.strip(), home_full.strip()


def short_name(full):
    """City-only display name, falling back to the mascot for cities shared
    by two NFL teams (New York, Los Angeles)."""
    parts = full.rsplit(" ", 1)
    if len(parts) < 2:
        return full
    city, mascot = parts
    return mascot if city in ("New York", "Los Angeles") else city


def mascot_name(full):
    return full.rsplit(" ", 1)[-1] if " " in full else full


def build_block(games):
    games = sorted(games, key=lambda g: g["name"])
    as_of = max(game["last_date"] for game in games)
    first_date = min(game["first_date"] for game in games)

    lines = []
    for game in games:
        if not game.get("winner"):
            continue
        winner = game["winner"]
        loser = game["home"] if winner == game["away"] else game["away"]
        away_full, home_full = full_names(game)
        winner_full = away_full if winner == game["away"] else home_full
        loser_full = home_full if winner == game["away"] else away_full
        pregame = game["pregame_odds"]
        link = "financials.html?indicator=" + urllib.parse.quote(game["name"], safe="")
        lines.append(
            f"**Won:** [{game['name']}]({link}) — {winner_full} beat {loser_full}, "
            f"final {game['current'][winner]}/{game['current'][loser]}. "
            f"The {mascot_name(winner_full)} were {game['first_odds'][winner]} on {fmt(game['first_date'])}"
            + (f" and {pregame} at kickoff." if pregame is not None else ".")
        )
        lines.append("")

    lines.append(
        f"Odds movement below is the favorite since {fmt(first_date)}, the first odds "
        f"recorded for each game. Odds as of {fmt(as_of)}."
    )
    lines.append("")

    upcoming = [g for g in games if not g.get("winner")]
    upcoming.sort(key=lambda g: (-g["favorite_odds"], g["favorite"]))
    closest = min(upcoming, key=lambda g: (g["favorite_odds"] - g["other_odds"], g["name"])) if upcoming else None
    for game in upcoming:
        away_full, home_full = full_names(game)
        fav_full = away_full if game["favorite"] == game["away"] else home_full
        other_full = home_full if game["favorite"] == game["away"] else away_full
        at_over = "at" if game["favorite"] == game["away"] else "over"
        move = game["last_odds"][game["favorite"]] - game["first_odds"][game["favorite"]]
        if move > 0:
            movement = f"↑{move} <span class=\"sr-only\">up {move} since {fmt(game['first_date'])}</span>"
        elif move < 0:
            movement = f"↓{-move} <span class=\"sr-only\">down {-move} since {fmt(game['first_date'])}</span>"
        else:
            movement = f"no move since {fmt(game['first_date'])}"
        link = "financials.html?indicator=" + urllib.parse.quote(game["name"], safe="")
        prefix = "closest game, " if game is closest else ""
        lines.append(
            f"- [{game['name']}]({link}) — {prefix}{short_name(fav_full)} {game['favorite_odds']}/{game['other_odds']} "
            f"{at_over} {short_name(other_full)}, {movement} "
            f"({game['first_odds'][game['favorite']]} → {game['last_odds'][game['favorite']]})"
        )
    return "\n".join(lines).rstrip() + "\n"


def load_games(data_path):
    data = json.loads(Path(data_path).read_text())
    games = []
    for game in data.get("indices", []):
        probabilities = game.get("probabilities") or {}
        if not game.get("game_time_iso") or not probabilities:
            continue
        dates = sorted(probabilities)
        current = {
            key.removesuffix("_win_odds"): int(value)
            for key, value in game.items()
            if key.endswith("_win_odds")
        }
        if len(current) < 2:
            continue
        favorite = max(current, key=current.get)
        # Kickoff odds are the last recorded line before the final 100/0 hit
        # the history (comparing by UTC game date misses evening ET kickoffs).
        pregame_odds = None
        if game.get("winner"):
            pregame_dates = [
                d for d in dates
                if int(probabilities[d].get(f"{game['winner']}_win_odds", "0")) < 100
            ]
            if pregame_dates:
                pregame_odds = int(probabilities[pregame_dates[-1]].get(f"{game['winner']}_win_odds", "0"))
        games.append({
            **game,
            "first_date": dates[0],
            "last_date": dates[-1],
            "first_odds": {k.removesuffix("_win_odds"): int(v) for k, v in probabilities[dates[0]].items()},
            "last_odds": {k.removesuffix("_win_odds"): int(v) for k, v in probabilities[dates[-1]].items()},
            "current": current,
            "favorite": favorite,
            "favorite_odds": current[favorite],
            "other_odds": min(current.values()),
            "pregame_odds": pregame_odds,
        })
    return games


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("post", nargs="?", default=DEFAULT_POST)
    parser.add_argument("--week", type=int, default=None, help="NFL week (default: week-N in the post filename)")
    parser.add_argument("--data", default="json/financials-prediction-markets.json")
    args = parser.parse_args()

    post_path = Path(args.post)
    if not post_path.is_absolute():
        post_path = ROOT / post_path
    text = post_path.read_text()
    if START_MARKER not in text or END_MARKER not in text:
        sys.exit(f"{post_path}: missing {START_MARKER} / {END_MARKER} markers")

    week = args.week
    if week is None:
        match = re.search(r"week-(\d+)", post_path.name)
        if not match:
            sys.exit("could not infer --week from the post filename; pass --week N")
        week = int(match.group(1))

    games = [g for g in load_games(args.data) if int(g.get("week", -1)) == week]
    if not games:
        sys.exit(f"no games with odds found for week {week} in {args.data}")

    block = build_block(games)
    pattern = re.compile(re.escape(START_MARKER) + r".*?" + re.escape(END_MARKER), re.S)
    new_text, count = pattern.subn(f"{START_MARKER}\n{block}{END_MARKER}", text)
    if count != 1:
        sys.exit(f"{post_path}: expected exactly one match-lines block, found {count}")
    post_path.write_text(new_text)
    print(f"updated {post_path.relative_to(ROOT)} for week {week} ({len(games)} games)")


if __name__ == "__main__":
    main()
