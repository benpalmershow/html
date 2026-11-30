import importlib
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

fetch_cbp = importlib.import_module("fetch_cbp_encounters")


class CbpEncountersTests(unittest.TestCase):
    def test_fiscal_months_map_to_calendar_year(self):
        self.assertEqual(fetch_cbp.fiscal_period_to_calendar(2027, 10), (2026, "october"))
        self.assertEqual(fetch_cbp.fiscal_period_to_calendar(2027, 1), (2027, "january"))

    def test_csv_rows_are_summed_by_calendar_month(self):
        csv_text = (
            "Fiscal Year,Month Grouping,Month (abbv),Encounter Count\n"
            "2027 (FYTD),FYTD,OCT,11000\n"
            "2027 (FYTD),FYTD,OCT,443\n"
            "2027,Remaining,SEP,11964\n"
        )
        self.assertEqual(
            fetch_cbp.parse_csv(csv_text),
            {(2026, "october"): 11443, (2027, "september"): 11964},
        )

    def test_existing_month_revision_is_updated_without_new_badge(self):
        indicator = {"2026": {"september": "12,000"}}
        changes = fetch_cbp.update_indicator(
            indicator, {(2026, "september"): 11964}, "2026-11-29T00:00:00Z"
        )
        self.assertEqual(indicator["2026"]["september"], "11,964")
        self.assertFalse(indicator["newMonth"])
        self.assertEqual(len(changes), 1)


if __name__ == "__main__":
    unittest.main()
