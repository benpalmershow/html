import importlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

fetch_cbp = importlib.import_module("fetch_cbp_encounters")
fetch_utils = importlib.import_module("fetch_utils")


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


class _FakeResponse:
    def __init__(self, status_code, text=""):
        self.status_code = status_code
        self.headers = {}
        self.text = text

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FetchUtilsTests(unittest.TestCase):
    def test_atomic_write_json_roundtrips_and_leaves_no_tmp(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "nested" / "data.json"
            fetch_utils.atomic_write_json(target, {"a": 1})
            self.assertEqual(json.loads(target.read_text()), {"a": 1})
            self.assertEqual(list(target.parent.glob("*.tmp")), [])

    def test_http_get_retries_on_5xx_then_succeeds(self):
        responses = [_FakeResponse(503), _FakeResponse(200, "ok")]
        with mock.patch.object(fetch_utils, "_sleep_before_retry", lambda *a, **k: None), \
             mock.patch.object(fetch_utils.requests, "request", side_effect=responses) as req:
            resp = fetch_utils.http_get("https://example.invalid/x", retries=2, backoff=0)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(req.call_count, 2)

    def test_http_get_returns_404_without_retrying(self):
        with mock.patch.object(fetch_utils.requests, "request", return_value=_FakeResponse(404)) as req:
            resp = fetch_utils.http_get("https://example.invalid/missing", retries=3, backoff=0)
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(req.call_count, 1)


if __name__ == "__main__":
    unittest.main()
