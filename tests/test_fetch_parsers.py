import importlib
import io
import json
import sys
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

fetch_other = importlib.import_module("fetch_other_indicators")
fetch_realtime = importlib.import_module("fetch_realtime_unemployment_forecast")
fetch_copper = importlib.import_module("fetch_copper_futures")
fetch_urea = importlib.import_module("fetch_urea_price")
fetch_median = importlib.import_module("fetch_median_home_price")


class _FakeResponse:
    def __init__(self, text="", content=b"", status_code=200):
        self.text = text
        self.content = content
        self.status_code = status_code
        self.headers = {}

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def _te_row(date, time, event, reference, actual):
    return (
        f"<tr><td>{date}</td><td>{time}</td>"
        f"<td><div class='d-none'>{event}</div></td>"
        f'<td id="reference">{reference}</span></td>'
        f'<td id="actual">{actual}</td></tr>'
    )


class TradingEconomicsParserTests(unittest.TestCase):
    def test_existing_home_sales_row(self):
        html = _te_row("2026-12-09", "10:00 AM", "Existing Home Sales", "Nov", "3.49M")
        with mock.patch.object(fetch_other, "http_get", return_value=_FakeResponse(text=html)):
            parsed = fetch_other.fetch_tradingeconomics("https://example.invalid/x")
        self.assertEqual(parsed, ("2026-12-09", "november", "3.49M", 11))

    def test_redbook_week_reference_and_newest_row_wins(self):
        html = (
            _te_row("2026-12-22", "01:55 PM", "Redbook YoY", "Dec/19", "11.6%")
            + _te_row("2026-12-29", "01:55 PM", "Redbook YoY", "Dec/26", "12.1%")
            + _te_row("2026-12-15", "01:55 PM", "Redbook YoY", "Dec/12", "9.6%")
        )
        with mock.patch.object(fetch_other, "http_get", return_value=_FakeResponse(text=html)):
            parsed = fetch_other.fetch_tradingeconomics(
                "https://example.invalid/x", event_name="Redbook YoY"
            )
        self.assertEqual(parsed, ("2026-12-29", "december", "12.1%", 12))


class RealtimeUnemploymentParserTests(unittest.TestCase):
    CSV_TEXT = (
        "Report Type,Estimate Month,Reference Week Ending,Period Type,Period Date,"
        "Real-Time Unemployment Rate Forecast\n"
        "Advance,2026-12,2026-12-12,Latest Release,2026-12,4.02\n"
        "Advance,2026-12,2026-12-12,Previous Month,2026-11,4.03\n"
        "Advance,2026-12,2026-12-12,Year-Ago Month,2025-12,4.38\n"
    )

    def test_parse_period(self):
        self.assertEqual(fetch_realtime.parse_period("2026-12"), (2026, "december"))

    def test_latest_and_previous_rows(self):
        with mock.patch.object(fetch_realtime, "http_get_text", return_value=self.CSV_TEXT):
            found = fetch_realtime.fetch_latest_forecasts()
        self.assertEqual(found["Latest Release"], (2026, "december", "4.02"))
        self.assertEqual(found["Previous Month"], (2026, "november", "4.03"))


class UreaParserTests(unittest.TestCase):
    def test_parse_report_text(self):
        text = (
            "Report for week ending 12/11/2026\n"
            "Urea (46-0-0) Ask 585.00 - 810.00 639.24 (2.80) F.O.B. Current\n"
        )
        self.assertEqual(fetch_urea.parse_urea_report(text), (2026, "december", "639.24"))

    def test_format_value(self):
        self.assertEqual(fetch_urea.format_value("639.24"), "639.24")
        self.assertEqual(fetch_urea.format_value("614.60"), "614.6")
        self.assertEqual(fetch_urea.format_value("643.00"), "643")


class MedianHomePriceYearTests(unittest.TestCase):
    def test_january_release_of_november_data_is_prior_year(self):
        now = datetime(2027, 1, 10, tzinfo=timezone.utc)
        self.assertEqual(fetch_median.reference_year("november", now), 2026)
        self.assertEqual(fetch_median.reference_year("december", now), 2026)
        self.assertEqual(fetch_median.reference_year("january", now), 2027)

    def test_december_release_same_year(self):
        now = datetime(2026, 12, 10, tzinfo=timezone.utc)
        self.assertEqual(fetch_median.reference_year("november", now), 2026)


class CopperFuturesParserTests(unittest.TestCase):
    def test_month_ends_last_two_months_last_day_wins(self):
        import pandas as pd

        df = pd.DataFrame(
            {"Close": [6.0, 6.1, 5.4, 5.462, 6.0, 6.026]},
            index=pd.to_datetime(
                ["2026-10-30", "2026-10-31", "2026-11-27", "2026-11-28", "2026-12-30", "2026-12-31"]
            ),
        )
        with mock.patch.object(fetch_copper.yf, "download", return_value=df):
            result = fetch_copper.fetch_recent_month_ends()
        self.assertEqual(result, {(2026, 11): 5.462, (2026, 12): 6.026})

    def test_dry_run_updates_include_both_months_same_year(self):
        # Regression: updates aggregation must not overwrite November with
        # December when both share a year key.
        out = io.StringIO()
        with mock.patch.object(
            fetch_copper, "fetch_recent_month_ends", return_value={(2026, 11): 5.462, (2026, 12): 6.026}
        ), mock.patch.object(sys, "argv", ["fetch_copper_futures.py", "--dry-run"]), redirect_stdout(out):
            fetch_copper.main()
        self.assertEqual(json.loads(out.getvalue()), {"2026": {"november": "5.4620", "december": "6.0260"}})


if __name__ == "__main__":
    unittest.main()
