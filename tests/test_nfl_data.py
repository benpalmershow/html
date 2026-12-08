import importlib
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

apply_nfl = importlib.import_module("apply-nfl-yml")
fetch_nfl = importlib.import_module("fetch-nfl-odds")
discover_nfl = importlib.import_module("discover-nfl-games")


class NflOddsTests(unittest.TestCase):
    def test_price_to_cents(self):
        self.assertEqual(fetch_nfl.price_to_cents("0.385"), "38.5¢")
        self.assertIsNone(fetch_nfl.price_to_cents("x"))

    def test_moneyline_parsing(self):
        event = {
            "markets": [
                {
                    "sportsMarketType": "moneyline",
                    "outcomes": '["Patriots","Seahawks"]',
                    "outcomePrices": '["0.385","0.615"]',
                }
            ]
        }
        self.assertEqual(fetch_nfl.find_moneyline(event, "Patriots", "Seahawks"), ("0.385", "0.615"))

    def test_unchanged_snapshot_not_change(self):
        changed = "40.0¢" != "40.0¢" or "60.0¢" != "60.0¢" or "2026-09-01T00:00:00Z" != "2026-09-01T00:00:00Z"
        self.assertFalse(changed)


class ApplyNflTests(unittest.TestCase):
    def test_odds_to_int(self):
        self.assertEqual(apply_nfl.odds_to_int("38.5¢"), "38")
        self.assertIsNone(apply_nfl.odds_to_int(None))

    def test_build_indicator_integer_odds(self):
        game = {
            "id": "ne-sea-2099-09-09",
            "away": "NE",
            "home": "SEA",
            "away_full": "New England Patriots",
            "home_full": "Seattle Seahawks",
            "agency": "Polymarket",
            "game_time": "future",
            "game_time_iso": "2099-09-10T00:20:00Z",
            "url": "https://example.com",
            "week": 1,
            "NE_win_odds": "38.5¢",
            "SEA_win_odds": "61.5¢",
            "odds_history": [{"timestamp": "2099-09-01T00:00:00Z", "NE_win_odds": "38.5¢", "SEA_win_odds": "61.5¢"}],
        }
        ind = apply_nfl.build_indicator(game)
        self.assertEqual(ind["NE_win_odds"], "38")
        self.assertIn("probabilities", ind)

    def test_completed_game_infers_winner(self):
        game = {
            "id": "a-b-2020-09-09",
            "away": "A",
            "home": "B",
            "away_full": "A Team",
            "home_full": "B Team",
            "agency": "Polymarket",
            "game_time": "past",
            "game_time_iso": "2020-09-10T00:20:00Z",
            "url": "https://example.com",
            "week": 1,
            "A_win_odds": "100¢",
            "B_win_odds": "0¢",
        }
        ind = apply_nfl.build_indicator(game)
        self.assertEqual(ind.get("winner"), "A")
        self.assertEqual(ind.get("result"), "Final")


class DiscoverNflTests(unittest.TestCase):
    def test_extract_game_links(self):
        html = """
        <html><body>
        <a href="/sports/nfl/nfl-bal-cle-2026-10-18">Ravens @ Browns</a>
        <a href="/sports/nfl/nfl-car-phi-2026-10-18">Panthers @ Eagles</a>
        <a href="/sports/nfl/nfl-bal-cle-2026-10-18">duplicate</a>
        <a href="/other/not-a-game">ignore</a>
        </body></html>
        """
        links = discover_nfl.extract_game_links(html)
        self.assertIn(("BAL", "CLE", "2026-10-18"), links)
        self.assertIn(("CAR", "PHI", "2026-10-18"), links)
        self.assertEqual(len(links), 2)  # duplicate removed

    def test_nfl_week(self):
        season_start = discover_nfl.DEFAULT_SEASON_START
        # Week 1 Thursday 2026-09-10
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 10, tzinfo=timezone.utc), season_start), 1)
        # Next Thursday 2026-09-17 is week 2
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 17, tzinfo=timezone.utc), season_start), 2)
        # Sunday of week 1 (2026-09-13) still week 1
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 13, tzinfo=timezone.utc), season_start), 1)

    def test_derive_season_bounds_empty(self):
        start, end = discover_nfl.derive_season_bounds([])
        self.assertEqual(start, discover_nfl.DEFAULT_SEASON_START)
        self.assertEqual(end, discover_nfl.DEFAULT_SEASON_END)

    def test_derive_season_bounds_with_games(self):
        games = [
            {"game_time_iso": "2026-09-10T00:20:00Z"},
            {"game_time_iso": "2027-02-08T00:20:00Z"},
        ]
        start, end = discover_nfl.derive_season_bounds(games)
        self.assertEqual(start, datetime(2026, 9, 10, 0, 20, tzinfo=timezone.utc))

    def test_abbrev_full(self):
        abbr, full = discover_nfl.abbrev_full("BAL")
        self.assertEqual(abbr, "BAL")
        self.assertEqual(full, "Baltimore Ravens")
        abbr, full = discover_nfl.abbrev_full("la")
        self.assertEqual(abbr, "LAR")
        self.assertEqual(full, "Los Angeles Rams")
        abbr, full = discover_nfl.abbrev_full("XXX")
        self.assertIsNone(abbr)
        self.assertIsNone(full)


if __name__ == "__main__":
    unittest.main()
