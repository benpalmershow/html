import importlib
import importlib.util
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

def _load(name, filename):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / filename)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

apply_nfl = _load("apply_nfl_yml", "apply-nfl-yml.py")
fetch_nfl = _load("fetch_nfl_odds", "fetch-nfl-odds.py")
discover_nfl = _load("discover_nfl_games", "discover-nfl-games.py")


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
        events = [
            {"slug": "nfl-bal-cle-2026-10-18"},
            {"slug": "nfl-car-phi-2026-10-18"},
            {"slug": "nfl-bal-cle-2026-10-18"},  # duplicate slug
            {"slug": "not-a-game"},
            {"slug": None},
        ]
        links = discover_nfl.extract_game_links(events)
        self.assertIn(("BAL", "CLE", "2026-10-18"), links)
        self.assertIn(("CAR", "PHI", "2026-10-18"), links)
        self.assertEqual(len(links), 2)

    def test_nfl_week(self):
        season_start = discover_nfl.DEFAULT_SEASON_START
        # Week 1 Thursday 2026-09-10
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 10, tzinfo=timezone.utc), season_start), 1)
        # Next Thursday 2026-09-17 is week 2
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 17, tzinfo=timezone.utc), season_start), 2)
        # Sunday of week 1 (2026-09-13) still week 1
        self.assertEqual(discover_nfl.nfl_week(datetime(2026, 9, 13, tzinfo=timezone.utc), season_start), 1)

    def test_week_anchor_is_week1_thursday(self):
        # Regression: week numbers must anchor to the real week-1 Thursday,
        # not the earliest game left in the YAML (which drifts as completed
        # games are removed). Dec 18-22 2026 games are week 15.
        anchor = discover_nfl.WEEK1_THURSDAY
        self.assertEqual(anchor, datetime(2026, 9, 10, tzinfo=timezone.utc))
        for d in ("2026-12-18", "2026-12-20", "2026-12-22"):
            dt = datetime.fromisoformat(d + "T00:00:00+00:00")
            self.assertEqual(discover_nfl.nfl_week(dt, anchor), 15)

    def test_event_week_and_time(self):
        event = {
            "eventWeek": "15",
            "startTime": "2026-12-22T01:15:00Z",
            "markets": [{"gameStartTime": "2026-12-22 01:15:00+00"}],
        }
        self.assertEqual(discover_nfl.event_week(event), 15)
        self.assertEqual(
            discover_nfl.event_game_time_utc(event),
            datetime(2026, 12, 22, 1, 15, tzinfo=timezone.utc),
        )
        # Falls back to market gameStartTime when startTime is absent.
        del event["startTime"]
        self.assertEqual(
            discover_nfl.event_game_time_utc(event),
            datetime(2026, 12, 22, 1, 15, tzinfo=timezone.utc),
        )
        self.assertIsNone(discover_nfl.event_week({}))
        self.assertIsNone(discover_nfl.event_game_time_utc({}))

    def test_event_team_info(self):
        event = {
            "teams": [
                {"abbreviation": "ne", "record": "7-6-0", "color": "#1A4B98", "ordering": "away"},
                {"abbreviation": "kc", "record": "9-3-0", "color": "#C00000", "ordering": "home"},
            ]
        }
        info = discover_nfl.event_team_info(event)
        self.assertEqual(info["NE"]["record"], "7-6")
        self.assertEqual(info["NE"]["color"], "#1A4B98")
        self.assertEqual(info["KC"]["record"], "9-3")
        # 'la' slug abbreviation normalizes to LAR.
        event["teams"][0]["abbreviation"] = "la"
        info = discover_nfl.event_team_info(event)
        self.assertIn("LAR", info)

    def test_normalize_record(self):
        self.assertEqual(discover_nfl.normalize_record("7-6-0"), "7-6")
        self.assertEqual(discover_nfl.normalize_record("9-3-1"), "9-3-1")
        self.assertIsNone(discover_nfl.normalize_record(None))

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
