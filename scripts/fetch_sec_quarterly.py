#!/usr/bin/env python3
"""
Fetch quarterly financial data from SEC EDGAR 10-Q filings.
Extracts revenue, net income, and key KPIs from official SEC filings.
This provides verifiable data from the primary source (SEC.gov).
"""

import calendar
import json
from fetch_utils import atomic_write_json, http_get, merge_by_key
import logging
import os
import re
from datetime import date, timedelta
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from sec_exhibit import parse_exhibit_991, normalize, parse_number, rows_from_table

try:
    from lxml import html as lxml_html
except ImportError:
    lxml_html = None

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

OUTPUT_FILE = Path(__file__).parent.parent / "json" / "earnings.json"
TICKER_LIST_FILE = Path(__file__).parent.parent / "json" / "earnings-tickers.json"

# SEC EDGAR API base URL
SEC_API_BASE = "https://www.sec.gov/cgi-bin/browse-edgar"
SEC_FILINGS_API = "https://data.sec.gov/submissions"
SEC_TICKER_MAP_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_XBRL_API = "https://data.sec.gov/api/xbrl/companyfacts"

# Required User-Agent header for SEC API
SEC_USER_AGENT = "benpalmer.howdystranger@gmail.com"

# Tickers with no SEC filings because they are not SEC registrants.
# SpaceX (SPCX) used to be here; it IPO'd on Nasdaq in June 2026 (CIK 0001181412).
PRIVATE_COMPANIES: Dict[str, str] = {}

# Foreign private issuers that file 6-K instead of 10-Q/10-K
# These companies file financial statements as exhibits in 6-K forms
FOREIGN_PRIVATE_ISSUERS: Dict[str, str] = {
    "ELVA": "Electrovaya Inc. (Canadian issuer, Nasdaq/TSX)",
}

# XBRL tags used for each quarterly metric, in order of preference
XBRL_METRICS: Dict[str, List[str]] = {
    "totalRevenue": [
        "Revenues",
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueNet",
    ],
    "netIncome": ["NetIncomeLoss", "ProfitLoss"],
    "grossProfit": ["GrossProfit"],
    "operatingIncome": ["OperatingIncomeLoss"],
    "rdExpense": ["ResearchAndDevelopmentExpense"],
    "sgaExpense": [
        "SellingGeneralAndAdministrativeExpense",
        "GeneralAndAdministrativeExpense",
    ],
    "capitalExpenditures": [
        "PaymentsToAcquirePropertyPlantAndEquipment",
        "PaymentsToAcquireProductiveAssets",
    ],
    "operatingCashFlow": ["NetCashProvidedByUsedInOperatingActivities"],
    "earningsPerShare": ["EarningsPerShareDiluted", "EarningsPerShareBasic"],
    # EBITDA is not a standard tag, so it is derived from operating income plus
    # depreciation and amortization once the quarterly series are built.
    "depreciationAndAmortization": [
        "DepreciationDepletionAndAmortization",
        "DepreciationAmortizationAndAccretionNet",
        "DepreciationAndAmortization",
        "DepreciationDepletionAndAmortizationExcludingAmortizationOfDeferredCharges",
    ],
}


def load_tickers():
    if os.environ.get("TICKERS"):
        return [t.strip() for t in os.environ["TICKERS"].split(",") if t.strip()]
    try:
        with open(TICKER_LIST_FILE, "r") as f:
            data = json.load(f)
            tickers = data.get("tickers", [])
            if tickers:
                return [t.strip() for t in tickers if t.strip()]
    except Exception:
        pass
    logger.error("No tickers configured. Set TICKERS env var or add tickers to json/earnings-tickers.json")
    raise SystemExit(1)


TICKERS = load_tickers()

_TICKER_CIK_MAP: Optional[Dict[str, str]] = None
_COMPANY_FACTS: Dict[str, Dict] = {}


def load_sec_ticker_map() -> Dict[str, str]:
    """Fetch the SEC ticker -> CIK map for every SEC registrant (cached per run)."""
    global _TICKER_CIK_MAP
    if _TICKER_CIK_MAP is not None:
        return _TICKER_CIK_MAP

    mapping: Dict[str, str] = {}
    try:
        response = http_get(
            SEC_TICKER_MAP_URL, headers={"User-Agent": SEC_USER_AGENT}, timeout=15
        )
        response.raise_for_status()
        for record in response.json().values():
            ticker = str(record.get("ticker", "")).upper()
            cik = record.get("cik_str")
            if ticker and cik is not None:
                mapping[ticker] = str(cik).zfill(10)
        logger.info(f"Loaded SEC ticker map ({len(mapping)} tickers)")
    except Exception as e:
        logger.warning(f"Ticker map fetch failed: {e}")

    _TICKER_CIK_MAP = mapping
    return mapping


def get_sec_cik(ticker: str) -> Optional[str]:
    """Get SEC CIK for a ticker symbol."""
    ticker = ticker.upper()

    # The SEC ticker map covers every registrant, including recent IPOs that the
    # browse-edgar ticker lookup does not resolve (e.g. SpaceX / SPCX).
    cik = load_sec_ticker_map().get(ticker)
    if cik:
        return cik

    try:
        # Fallback: direct ticker search
        url = f"{SEC_API_BASE}?CIK={ticker}&owner=exclude&action=getcompany"
        headers = {"User-Agent": SEC_USER_AGENT}
        response = http_get(url, headers=headers, timeout=10)
        response.raise_for_status()

        # Extract CIK from the response
        match = re.search(r'CIK=(\d{10})', response.text)
        if match:
            return match.group(1)
    except Exception as e:
        logger.warning(f"{ticker}: CIK lookup failed: {e}")

    if ticker in PRIVATE_COMPANIES:
        logger.info(f"{ticker}: {PRIVATE_COMPANIES[ticker]} - skipping SEC data")
        return None

    logger.warning(f"{ticker}: CIK not found in EDGAR")
    return None


def get_recent_filings(cik: str, filing_type: str = "10-Q", count: int = 4) -> List[Dict]:
    """Get recent SEC filings for a CIK."""
    try:
        # Use SEC API to get company filings
        url = f"{SEC_FILINGS_API}/CIK{cik.zfill(10)}.json"
        headers = {"User-Agent": SEC_USER_AGENT}
        response = http_get(url, headers=headers, timeout=10)
        response.raise_for_status()

        data = response.json()
        filings = data.get("filings", {}).get("recent", {})

        forms = filings.get("form", [])
        report_dates = filings.get("reportDate", [])
        items_list = filings.get("items", [])
        acceptance_times = filings.get("acceptanceDateTime", [])

        # Filter for the requested filing type
        matches = []
        for i, form in enumerate(forms):
            if form != filing_type:
                continue
            accepted = acceptance_times[i] if i < len(acceptance_times) else ""
            matches.append(
                {
                    "accessionNumber": filings["accessionNumber"][i],
                    "filingDate": filings["filingDate"][i],
                    "reportDate": report_dates[i] if i < len(report_dates) else "",
                    "form": form,
                    "items": items_list[i] if i < len(items_list) else "",
                    # EDGAR stamps the filing date by business day, so a filing
                    # accepted after hours carries the previous calendar day in
                    # UTC. The acceptance timestamp is when it went public.
                    "acceptedDate": accepted[:10] if accepted else "",
                    "acceptedDateTime": accepted,
                }
            )

        return matches[:count]
    except Exception as e:
        logger.warning(f"CIK {cik}: filings fetch failed: {e}")
        return []


def get_filing_url(cik: str, accession_number: str) -> str:
    """Construct the official SEC filing URL."""
    accession_clean = accession_number.replace("-", "")
    # EDGAR archive paths use the CIK without leading zeros
    cik_path = str(int(cik)) if str(cik).isdigit() else str(cik)
    return f"https://www.sec.gov/Archives/edgar/data/{cik_path}/{accession_clean}/{accession_number}-index.htm"


def get_document_url(cik: str, accession_number: str, document: str) -> str:
    """Construct the URL of a document inside a filing."""
    accession_clean = accession_number.replace("-", "")
    cik_path = str(int(cik)) if str(cik).isdigit() else str(cik)
    return f"https://www.sec.gov/Archives/edgar/data/{cik_path}/{accession_clean}/{document}"


def fetch_document(cik: str, accession_number: str, document: str) -> Optional[str]:
    url = get_document_url(cik, accession_number, document)
    try:
        response = http_get(url, headers={"User-Agent": SEC_USER_AGENT}, timeout=30)
        response.raise_for_status()
        return response.text
    except Exception as e:
        logger.warning(f"CIK {cik}: document fetch failed for {document}: {e}")
        return None


def find_exhibit_991(cik: str, accession_number: str) -> Optional[str]:
    """Find the Exhibit 99.1 document name of a filing."""
    accession_clean = accession_number.replace("-", "")
    cik_path = str(int(cik)) if str(cik).isdigit() else str(cik)
    base = f"https://www.sec.gov/Archives/edgar/data/{cik_path}/{accession_clean}"

    try:
        response = http_get(
            f"{base}/{accession_number}.txt", headers={"User-Agent": SEC_USER_AGENT}, timeout=30
        )
        response.raise_for_status()
        documents = re.findall(
            r"<TYPE>([^<\n]+)[\s\S]*?<FILENAME>([^<\n]+)",
            response.text,
        )
        for doc_type, filename in documents:
            if doc_type.strip().upper() in {"EX-99.1", "EX99.1", "EXHIBIT 99.1"}:
                return filename.strip()
    except Exception as e:
        logger.warning(f"CIK {cik}: submission text fetch failed: {e}")

    try:
        response = http_get(
            f"{base}/index.json", headers={"User-Agent": SEC_USER_AGENT}, timeout=30
        )
        response.raise_for_status()
        for item in response.json().get("directory", {}).get("item", []):
            name = item.get("name", "")
            lowered = name.lower()
            if lowered.endswith((".htm", ".html")) and re.search(r"ex(hibit)?[-_]?99[-_.]?1", lowered):
                return name
    except Exception as e:
        logger.warning(f"CIK {cik}: index fetch failed: {e}")

    return None


_6K_MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4, "may": 5, "june": 6,
    "july": 7, "august": 8, "september": 9, "october": 10, "november": 11, "december": 12,
}
_6K_DATE = (
    r"(January|February|March|April|May|June|July|August|September|October|November|December)"
    r"\s+(\d{1,2}),?\s+(\d{4})"
)
_6K_ANNUAL_RE = re.compile(r"\byears?\s+ended\s+" + _6K_DATE, re.I)
_6K_QUARTER_RE = re.compile(
    r"\b(?:quarter|(?:three|six|nine)(?:[-\s]+and[-\s]+(?:nine|six))?[-\s]+months?"
    r"(?:[-\s]+periods?)?)\s+ended\s+" + _6K_DATE,
    re.I,
)
_6K_ANNUAL_TYPE_RE = re.compile(r"\byears?\s+ended\b", re.I)
_6K_QUARTER_TYPE_RE = re.compile(
    r"\b(?:quarter|(?:three|six|nine)(?:[-\s]+and[-\s]+(?:nine|six))?[-\s]+months?"
    r"(?:[-\s]+periods?)?)\s+ended\b",
    re.I,
)


def _6k_match_date(match) -> Optional[str]:
    month = _6K_MONTHS.get(match.group(1).lower())
    if not month:
        return None
    try:
        return date(int(match.group(3)), month, int(match.group(2))).isoformat()
    except ValueError:
        return None


def classify_6k_period(revenue_table_text: str, full_text: str, fallback_end: str):
    """Classify a 6-K exhibit as an annual or quarterly period.

    Annual filings (e.g. Electrovaya's fiscal-year results) print full-year
    revenue in the same first column an interim filing uses for the quarter,
    so the period type must come from the exhibit's own column headers
    ("years ended ..." vs "three months ended ..."), not from the filing
    being treated as a quarter by default. The revenue table's headers win
    because the parser reads that table's first data column; the document's
    earliest dated header is the fallback (the statements heading precedes
    comparative prior-year mentions in the notes).
    """
    dated = ((_6K_ANNUAL_RE, "annual"), (_6K_QUARTER_RE, "quarter"))

    def earliest_dated(text: str):
        found = []
        for regex, period_type in dated:
            match = regex.search(text)
            if match:
                found.append((match.start(), period_type, match))
        if not found:
            return None
        found.sort(key=lambda item: item[0])
        _, period_type, match = found[0]
        period_end = _6k_match_date(match)
        return (period_type, period_end) if period_end else None

    result = earliest_dated(revenue_table_text or "")
    if result:
        return result

    # The revenue table may name the period type without a full date (the
    # year sits in a neighbouring header row); take the date from the
    # document's earliest header of that type.
    type_found = []
    for regex, period_type in ((_6K_ANNUAL_TYPE_RE, "annual"), (_6K_QUARTER_TYPE_RE, "quarter")):
        match = regex.search(revenue_table_text or "")
        if match:
            type_found.append((match.start(), period_type))
    if type_found:
        type_found.sort()
        period_type = type_found[0][1]
        regex = _6K_ANNUAL_RE if period_type == "annual" else _6K_QUARTER_RE
        match = regex.search(full_text or "")
        period_end = _6k_match_date(match) if match else None
        if period_end:
            return period_type, period_end
        return period_type, fallback_end

    result = earliest_dated(full_text or "")
    if result:
        return result

    return "quarter", fallback_end


def parse_6k_exhibit_991(html_text: str, period_end: str) -> Optional[Dict]:
    """Parse 6-K exhibit 99.1 (financial statements) for foreign private issuers.

    The exhibit contains IFRS financial statements in HTML tables.
    We extract key metrics from the condensed interim consolidated statements.
    Annual exhibits are classified ``annual`` (full fiscal-year amounts);
    interim exhibits are ``quarter`` (first column is the three-month period).
    """
    if not html_text or lxml_html is None:
        return None

    try:
        document = lxml_html.fromstring(html_text)
        full_text = normalize(document.text_content())

        # Look for tables with financial data
        tables = document.xpath("//table")
        metrics = {}
        revenue_table_text = ""

        for table in tables:
            rows = rows_from_table(table)
            if not rows:
                continue

            # Search for revenue and net income rows
            for row in rows:
                if len(row) < 2:
                    continue
                label = row[0].lower()
                # Revenue row - main revenue only, not adjustments or cost of revenue
                if ("revenue" in label and
                    "total" not in label and
                    "comprehensive" not in label and
                    "adjustment" not in label and
                    "cost of" not in label and
                    "net" not in label):  # "Revenue, net" is OK but "revenue adjustment" is not
                    for cell in row[1:]:
                        val = parse_number(cell)
                        if val is not None:
                            metrics["totalRevenue"] = val * 1000  # Values are in thousands
                            revenue_table_text = " ".join(" ".join(r) for r in rows)
                            break
                # Also catch "Revenue, net" or "Net revenue"
                elif label.strip() in {"revenue, net", "net revenue", "revenue"}:
                    for cell in row[1:]:
                        val = parse_number(cell)
                        if val is not None:
                            metrics["totalRevenue"] = val * 1000
                            revenue_table_text = " ".join(" ".join(r) for r in rows)
                            break
                # Net income/loss row - main line only
                elif ("net income" in label or "net loss" in label) and "comprehensive" not in label and "per share" not in label:
                    for cell in row[1:]:
                        val = parse_number(cell)
                        if val is not None:
                            metrics["netIncome"] = val * 1000
                            break
                # Gross profit
                elif "gross profit" in label or "gross margin" in label:
                    for cell in row[1:]:
                        val = parse_number(cell)
                        if val is not None:
                            metrics["grossProfit"] = val * 1000
                            break
                # Operating income/loss
                elif ("operating income" in label or "operating loss" in label or "income from operations" in label) and "per share" not in label:
                    for cell in row[1:]:
                        val = parse_number(cell)
                        if val is not None:
                            metrics["operatingIncome"] = val * 1000
                            break

        if not metrics:
            return None

        period_type, resolved_end = classify_6k_period(
            revenue_table_text, full_text, period_end
        )
        return {
            "periodEnd": resolved_end,
            "periodType": period_type,
            "periodLabel": (
                f"FY{resolved_end[:4]}" if period_type == "annual" and resolved_end else None
            ),
            "amounts": metrics,
            "unit": 1000.0,
        }
    except Exception as e:
        logger.warning(f"6-K exhibit 99.1 parse failed: {e}")
        return None


def fetch_company_facts(cik: str) -> Dict:
    """Fetch the XBRL company facts for a CIK (cached per run)."""
    global _COMPANY_FACTS
    if cik in _COMPANY_FACTS:
        return _COMPANY_FACTS[cik]

    url = f"{SEC_XBRL_API}/CIK{cik.zfill(10)}.json"
    try:
        response = http_get(url, headers={"User-Agent": SEC_USER_AGENT}, timeout=45)
        response.raise_for_status()
        _COMPANY_FACTS[cik] = response.json()
    except Exception as e:
        logger.warning(f"CIK {cik}: companyfacts fetch failed: {e}")
        _COMPANY_FACTS[cik] = {}

    return _COMPANY_FACTS[cik]


def duration_days(start: str, end: str) -> int:
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def discrete_quarter_amounts(facts: Dict) -> Dict[str, Dict[str, float]]:
    """Build {period end: {metric: value}} of discrete quarterly amounts from XBRL facts.

    Filings often tag a quarter directly and also year-to-date figures, so the
    quarter is taken from the tagged value when it exists and otherwise derived
    by differencing the year-to-date series of the same fiscal year.
    """
    us_gaap = facts.get("facts", {}).get("us-gaap", {})
    amounts: Dict[str, Dict[str, float]] = {}

    for metric, tags in XBRL_METRICS.items():
        assigned: Dict[str, float] = {}
        for tag in tags:
            node = us_gaap.get(tag)
            if not node:
                continue

            # Keep the most recently filed value for every period
            periods: Dict[Tuple[str, str], Dict] = {}
            for unit, items in node.get("units", {}).items():
                if unit != "USD":
                    continue
                for item in items:
                    start, end = item.get("start"), item.get("end")
                    if not start or not end:
                        continue
                    if item.get("form") not in {"10-Q", "10-K"}:
                        continue
                    try:
                        days = duration_days(start, end)
                    except ValueError:
                        continue
                    if days > 400:
                        continue
                    key = (start, end)
                    current = periods.get(key)
                    if current is None or item.get("filed", "") > current["filed"]:
                        periods[key] = {
                            "value": float(item["val"]),
                            "days": days,
                            "filed": item.get("filed", ""),
                        }

            if not periods:
                continue

            quarters: Dict[str, float] = {}
            series: Dict[str, List[Tuple[int, str, float]]] = {}
            for (start, end), item in periods.items():
                if 80 <= item["days"] <= 100:
                    quarters.setdefault(end, item["value"])
                series.setdefault(start, []).append((item["days"], end, item["value"]))

            # Difference the year-to-date series of each fiscal year
            for points in series.values():
                points.sort()
                previous = None
                for days, end, value in points:
                    if previous is None:
                        if 80 <= days <= 100:
                            previous = value
                        continue
                    quarters.setdefault(end, value - previous)
                    previous = value

            if not quarters:
                continue

            # Earlier tags win, later tags only fill gaps
            for end, value in quarters.items():
                assigned.setdefault(end, value)

        for end, value in assigned.items():
            amounts.setdefault(end, {})[metric] = value

    # Free cash flow = operating cash flow - capital expenditures
    for end, metrics in amounts.items():
        operating = metrics.get("operatingCashFlow")
        capex = metrics.get("capitalExpenditures")
        if operating is not None and capex is not None:
            metrics["freeCashFlow"] = operating - capex

    return amounts


def resolve_period_end(
    exhibit: Dict, latest_period_end: str
) -> Optional[str]:
    """Resolve the quarter an Exhibit 99.1 release covers."""
    if exhibit.get("periodEnd"):
        return exhibit["periodEnd"]

    label = exhibit.get("periodLabel")
    if label:
        match = re.match(r"^Q([1-4])[-– ]*(?:FY)?(\d{2,4})$", label, re.I)
        if match:
            quarter = int(match.group(1))
            year = int(match.group(2))
            if year < 100:
                year += 2000
            month = quarter * 3
            last_day = calendar.monthrange(year, month)[1]
            return f"{year:04d}-{month:02d}-{last_day:02d}"

    if latest_period_end:
        # Next quarter ends roughly three months after the last filed quarter
        base = date.fromisoformat(latest_period_end) + timedelta(days=91)
        for candidate_month_end in (
            date(base.year, base.month, calendar.monthrange(base.year, base.month)[1]),
            date(base.year, base.month, 1) - timedelta(days=1),
        ):
            if abs((candidate_month_end - base).days) <= 3:
                return candidate_month_end.isoformat()
        return base.isoformat()

    return None


def prior_year_period_end(period_end: str) -> Optional[str]:
    """The same quarter one year earlier."""
    try:
        parsed = date.fromisoformat(period_end)
    except ValueError:
        return None
    try:
        return parsed.replace(year=parsed.year - 1).isoformat()
    except ValueError:
        # February 29 has no prior-year equivalent
        return parsed.replace(year=parsed.year - 1, day=28).isoformat()


def fetch_8k_quarter(
    cik: str, latest_period_end: str, latest_filing_date: str
) -> Optional[Dict]:
    """Find an 8-K earnings release that covers a quarter newer than the last 10-Q."""
    for filing in get_recent_filings(cik, "8-K", 8):
        if filing["filingDate"] <= latest_filing_date:
            break

        # Item 2.02 is the official SEC item for quarterly financial results
        items = filing.get("items", "")
        if items and "2.02" not in str(items):
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} items {items} does not include 2.02 (Earnings Release)")
            continue

        document = find_exhibit_991(cik, filing["accessionNumber"])
        if not document:
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} has no Exhibit 99.1")
            continue

        html = fetch_document(cik, filing["accessionNumber"], document)
        if not html:
            continue

        exhibit = parse_exhibit_991(html)
        if not exhibit:
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} exhibit has no financial statements")
            continue

        if not exhibit.get("isEarningsRelease"):
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} exhibit is not an earnings release")
            continue

        period_end = resolve_period_end(exhibit, latest_period_end)
        if not period_end or period_end <= latest_period_end:
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} covers {period_end}, not newer than {latest_period_end}")
            continue

        if period_end > filing["filingDate"] and (
            date.fromisoformat(period_end) - date.fromisoformat(filing["filingDate"])
        ).days > 7:
            logger.info(f"  CIK {cik}: 8-K {filing['accessionNumber']} period {period_end} is in the future")
            continue

        amounts = exhibit["amounts"]
        if "totalRevenue" not in amounts:
            continue

        entry = build_filing_entry(cik, filing)
        entry["quarterEnd"] = period_end
        entry["exhibitUrl"] = get_document_url(cik, filing["accessionNumber"], document)
        entry.update(amounts)

        # The release usually prints the prior-year quarter next to the current
        # one, which gives a year-over-year base for a quarter whose 10-Q has
        # not been filed yet.
        prior_amounts = exhibit.get("priorYearAmounts") or {}
        prior_period = prior_year_period_end(period_end)
        if prior_amounts and prior_period:
            entry["priorYear"] = {"quarterEnd": prior_period, **prior_amounts}

        logger.info(
            f"  CIK {cik}: 8-K {filing['accessionNumber']} covers {period_end} "
            f"(revenue ${amounts['totalRevenue'] / 1e9:.2f}B)"
        )
        return entry

    return None


def build_filing_entry(cik: str, filing: Dict) -> Dict:
    """Build a quarterly row for a SEC filing."""
    # The period end is the reported period, not the filing date
    quarter_end = filing.get("reportDate") or filing["filingDate"]

    return {
        "quarterEnd": quarter_end,
        "source": "SEC EDGAR",
        "filingUrl": get_filing_url(cik, filing["accessionNumber"]),
        "accessionNumber": filing["accessionNumber"],
        "filingDate": filing["filingDate"],
        "acceptedDate": filing.get("acceptedDate", ""),
        "form": filing.get("form", ""),
    }


def fetch_ticker_quarterly(ticker: str) -> List[Dict]:
    """Fetch quarterly financials for a ticker from SEC EDGAR."""
    logger.info(f"Fetching SEC data for {ticker}...")

    # Get CIK
    cik = get_sec_cik(ticker)
    if not cik:
        logger.warning(f"{ticker}: skipping - no CIK found")
        return []

    # Handle foreign private issuers that file 6-K instead of 10-Q
    if ticker in FOREIGN_PRIVATE_ISSUERS:
        return fetch_6k_quarterly(ticker, cik)

    # Get recent 10-Q filings
    filings = get_recent_filings(cik, "10-Q", 4)
    if not filings:
        # Registrants without a 10-Q (e.g. recent IPOs) still file an annual 10-K
        filings = get_recent_filings(cik, "10-K", 4)
    if not filings:
        logger.warning(f"{ticker}: no 10-Q or 10-K filings found")
        return []

    quarterly_data = [build_filing_entry(cik, filing) for filing in filings]

    # Amounts for the filed quarters come from the XBRL company facts
    facts = fetch_company_facts(cik)
    amounts = discrete_quarter_amounts(facts)
    for q_data in quarterly_data:
        quarter_amounts = amounts.get(q_data["quarterEnd"])
        if quarter_amounts:
            q_data.update(quarter_amounts)

    # An 8-K earnings release covers the newest quarter before its 10-Q is filed
    latest_period_end = quarterly_data[0]["quarterEnd"]
    latest_filing_date = quarterly_data[0]["filingDate"]
    eight_k = fetch_8k_quarter(cik, latest_period_end, latest_filing_date)
    if eight_k:
        quarterly_data.insert(0, eight_k)

    for q_data in quarterly_data:
        revenue = q_data.get("totalRevenue")
        logger.info(
            f"  {ticker}: {q_data['quarterEnd']} ({q_data['form']}: {q_data['accessionNumber']})"
            + (f" revenue ${revenue / 1e9:.2f}B" if revenue else "")
        )

    return quarterly_data


def fetch_6k_quarterly(ticker: str, cik: str) -> List[Dict]:
    """Fetch quarterly financials for foreign private issuers from 6-K filings."""
    logger.info(f"Fetching 6-K data for {ticker} (foreign private issuer)...")

    # Get recent 6-K filings - fetch more since many are press releases without financials
    filings = get_recent_filings(cik, "6-K", 30)
    if not filings:
        logger.warning(f"{ticker}: no 6-K filings found")
        return []

    # Filter for filings with reportDate that looks like a quarter end
    # Quarter ends: Mar 31, Jun 30, Sep 30, Dec 31 (or nearby dates)
    quarter_end_months = {3, 6, 9, 12}
    financial_filings = []
    for filing in filings:
        if filing["form"] == "6-K/A":
            continue
        report_date = filing.get("reportDate", "")
        if report_date:
            try:
                month = int(report_date[5:7])
                if month in quarter_end_months:
                    financial_filings.append(filing)
            except (ValueError, IndexError):
                pass

    if not financial_filings:
        # Fallback: use all non-amended 6-Ks
        financial_filings = [f for f in filings if f["form"] != "6-K/A"]

    quarterly_data = []
    for filing in financial_filings:
        # Find exhibit 99.1 (financial statements)
        exhibit_name = find_exhibit_991(cik, filing["accessionNumber"])
        if not exhibit_name:
            continue

        # Fetch and parse exhibit 99.1
        html_text = fetch_document(cik, filing["accessionNumber"], exhibit_name)
        if not html_text:
            continue

        # Determine period end from reportDate or filingDate
        period_end = filing.get("reportDate") or filing["filingDate"]

        parsed = parse_6k_exhibit_991(html_text, period_end)
        if not parsed or "totalRevenue" not in parsed.get("amounts", {}):
            continue

        # Build quarterly entry
        entry = build_filing_entry(cik, filing)
        entry["quarterEnd"] = parsed["periodEnd"]
        entry["form"] = "6-K"
        entry["periodType"] = parsed.get("periodType", "quarter")
        if parsed.get("periodLabel"):
            entry["periodLabel"] = parsed["periodLabel"]
        amounts = parsed["amounts"]
        for key, value in amounts.items():
            entry[key] = value

        # Avoid duplicates by quarterEnd
        if not any(q["quarterEnd"] == entry["quarterEnd"] for q in quarterly_data):
            quarterly_data.append(entry)

        # Stop after getting 4 quarters
        if len(quarterly_data) >= 4:
            break

    if not quarterly_data:
        logger.warning(f"{ticker}: no 6-K filings with financial data found")
        return []

    logger.info(f"  {ticker}: parsed {len(quarterly_data)} quarters from 6-K")
    for q_data in quarterly_data:
        revenue = q_data.get("totalRevenue")
        logger.info(
            f"  {ticker}: {q_data['quarterEnd']} ({q_data['form']}: {q_data['accessionNumber']})"
            + (f" revenue ${revenue / 1e6:.2f}M" if revenue else "")
            + (" (annual)" if q_data.get("periodType") == "annual" else "")
        )

    return quarterly_data


def main():
    logger.info(f"Starting SEC EDGAR quarterly fetch for {', '.join(TICKERS)}...")

    # Load existing earnings data
    try:
        with open(OUTPUT_FILE, "r") as f:
            existing_data = json.load(f)
    except Exception as e:
        logger.error(f"Failed to load existing earnings data: {e}")
        raise SystemExit(1)
    before = json.loads(json.dumps(existing_data))

    # Update each ticker with SEC quarterly data
    for ticker in TICKERS:
        try:
            quarterly = fetch_ticker_quarterly(ticker)

            # Find the ticker in existing data and update it
            for entry in existing_data.get("earnings", []):
                if entry.get("ticker") == ticker:
                    if quarterly:
                        # Merge over history: replace matching quarters with the
                        # latest filing data, keep older quarters already on file.
                        entry["quarterlyFinancials"] = merge_by_key(
                            quarterly, entry.get("quarterlyFinancials", []), "quarterEnd"
                        )
                        entry["quarterlySource"] = "SEC EDGAR"
                        logger.info(f"  {ticker}: updated with {len(quarterly)} quarters from SEC")
                    else:
                        # Keep existing quarterly data (yfinance) for private companies
                        logger.info(f"  {ticker}: no SEC data available, keeping existing quarterly data")
                    break
        except Exception as e:
            logger.error(f"  {ticker}: fatal error: {e}")

    # Write updated data only when SEC quarterly data changed.
    changed = existing_data != before
    if not changed:
        logger.info("No SEC quarterly changes; skipping write")
        return 0

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(OUTPUT_FILE, existing_data)

    logger.info(f"Wrote updated data to {OUTPUT_FILE}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
