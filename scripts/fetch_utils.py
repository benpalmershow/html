"""Shared helpers for fetch scripts."""
from __future__ import annotations

import json
import os
import random
import tempfile
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

try:  # requests is a hard dependency for fetchers, but keep utils importable.
    import requests
except ImportError:  # pragma: no cover
    requests = None  # type: ignore

DEFAULT_USER_AGENT = "howdy-stranger/1.0"
# Some hosts (EIA, fredgraph) hang or 403 on DEFAULT_USER_AGENT but accept the
# stock python-requests UA; fetchers hitting those hosts pass this override.
ALT_USER_AGENT = f"python-requests/{requests.__version__}" if requests is not None else "python-requests"

MONTH_NAMES = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)
MONTH_MAP = {f"{i:02d}": name for i, name in enumerate(MONTH_NAMES, 1)}
MONTH_MAP_TITLE = {name.title(): name for name in MONTH_NAMES}
MONTH_MAP_ABBR = {name[:3]: name for name in MONTH_NAMES}


def load_env() -> None:
    """Load .env via python-dotenv when available, with a manual fallback.

    Optional in CI (env vars are injected directly). Locally this makes
    ``EIA_API_KEY`` and other secrets available without exporting them first.
    Never overwrites an already-set environment variable.
    """
    try:  # python-dotenv is optional; CI injects env vars directly.
        from dotenv import load_dotenv

        load_dotenv()
        return
    except ImportError:
        pass

    # Manual fallback: parse <root>/.env without external deps.
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.exists():
        return
    try:
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


RETRYABLE_STATUS_CODES = frozenset({403, 408, 429})
MAX_RETRY_WAIT_SECONDS = 120.0


def _retry_after_seconds(resp: Any) -> float:
    raw = resp.headers.get("Retry-After") if resp is not None else None
    if not raw:
        return 0.0
    try:
        return max(0.0, float(raw))
    except ValueError:
        try:
            dt = parsedate_to_datetime(raw)
        except (TypeError, ValueError):
            return 0.0
        if dt is None:
            return 0.0
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return max(0.0, (dt - datetime.now(timezone.utc)).total_seconds())


def _sleep_before_retry(attempt: int, backoff: float, retry_after: float = 0.0) -> None:
    delay = backoff * (2 ** attempt) * (0.5 + random.random() * 0.5)
    time.sleep(min(MAX_RETRY_WAIT_SECONDS, max(retry_after, delay)))


def _request(method: str, url: str, *, params: Any = None, json_body: Any = None,
             data: Any = None, headers: dict | None = None, timeout: int = 30,
             retries: int = 4, backoff: float = 2.0):
    """Shared request loop: consistent User-Agent, jittered exponential backoff.

    A 404 is returned as-is (callers decide whether that means "not published
    yet"). Only transient failures are retried: network errors, 408/429, and
    5xx (honoring ``Retry-After``). Other 4xx raise immediately via
    ``raise_for_status``. ``retries`` is the total number of attempts.
    """
    if requests is None:
        raise RuntimeError("requests is required. Install with: pip install requests")
    hdrs = {"User-Agent": DEFAULT_USER_AGENT}
    if headers:
        hdrs.update(headers)
    for attempt in range(retries):
        try:
            resp = requests.request(method, url, params=params, json=json_body,
                                    data=data, headers=hdrs, timeout=timeout)
        except requests.RequestException:
            if attempt == retries - 1:
                raise
            _sleep_before_retry(attempt, backoff)
            continue
        if resp.status_code == 404:
            return resp
        if resp.status_code in RETRYABLE_STATUS_CODES or resp.status_code >= 500:
            if attempt < retries - 1:
                _sleep_before_retry(attempt, backoff, _retry_after_seconds(resp))
                continue
        resp.raise_for_status()
        return resp
    raise AssertionError("unreachable: retry loop exhausted without returning")  # pragma: no cover


def http_get(url: str, *, params: Any = None, headers: dict | None = None,
             timeout: int = 30, retries: int = 4, backoff: float = 2.0):
    """GET ``url`` with retries; see :func:`_request` for the retry policy."""
    return _request("GET", url, params=params, headers=headers, timeout=timeout,
                    retries=retries, backoff=backoff)


def http_post(url: str, *, json_body: Any = None, data: Any = None, params: Any = None,
              headers: dict | None = None, timeout: int = 30, retries: int = 4,
              backoff: float = 2.0):
    """POST ``url`` with retries; see :func:`_request` for the retry policy."""
    return _request("POST", url, params=params, json_body=json_body, data=data,
                    headers=headers, timeout=timeout, retries=retries, backoff=backoff)


def http_get_text(url: str, **kwargs) -> str:
    """Convenience wrapper returning response text from :func:`http_get`."""
    return http_get(url, **kwargs).text


def atomic_write_json(path: str | os.PathLike[str], data: Any) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def atomic_write_text(path: str | os.PathLike[str], text: str) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def strip_keys(obj: Any, keys: set[str]) -> Any:
    if isinstance(obj, dict):
        return {k: strip_keys(v, keys) for k, v in obj.items() if k not in keys}
    if isinstance(obj, list):
        return [strip_keys(v, keys) for v in obj]
    return obj


def merge_by_key(new_items: list[dict], old_items: list[dict], key: str) -> list[dict]:
    """Merge freshly fetched records over historical ones by ``key``.

    Newer values win for matching keys (outdated data is replaced), while old
    records whose key is absent from ``new_items`` are preserved so important
    history is not dropped when the fetcher only returns a rolling window.
    The result is sorted by key descending (newest first).
    """
    merged: dict[str, dict] = {}
    for item in old_items or []:
        k = item.get(key)
        if k:
            merged[k] = item
    for item in new_items or []:
        k = item.get(key)
        if k:
            merged[k] = item
    return sorted(merged.values(), key=lambda i: i.get(key, ""), reverse=True)


def load_json(path: str | os.PathLike[str]) -> Any:
    """Load a JSON file (counterpart to :func:`atomic_write_json`)."""
    return json.loads(Path(path).read_text(encoding="utf-8"))


def find_indicator(data: dict, indicator_id: str | None = None,
                   agency: str | None = None, *, name: str | None = None,
                   agency_prefix: str | None = None) -> dict | None:
    """Find an indicator in ``financials-data.json`` by id and/or agency/name.

    Every supplied criterion must match; with no criteria the first indicator
    is returned. ``agency_prefix`` matches agencies starting with the prefix
    (e.g. ``"USDA"`` for ``"USDA NASS"``). Returns ``None`` when nothing matches.
    """
    for idx in data.get("indices", []):
        if indicator_id is not None and idx.get("id") != indicator_id:
            continue
        if agency is not None and idx.get("agency") != agency:
            continue
        if agency_prefix is not None and not str(idx.get("agency", "")).startswith(agency_prefix):
            continue
        if name is not None and idx.get("name") != name:
            continue
        return idx
    return None


def set_monthly_value(indicator: dict, year: int | str, month: str, value: Any,
                      *, update_new_month: bool = False) -> bool:
    """Set ``indicator[str(year)][month] = value``; return True if it changed.

    ``month`` is the lowercase month name (``"january"`` … ``"december"``) as
    stored in financials-data.json year buckets.

    With ``update_new_month=True`` the indicator's ``newMonth`` flag mirrors
    housing-sentiment semantics: unchanged -> ``False``; changed -> whether
    the month was newly added. Otherwise callers own ``newMonth`` /
    ``lastUpdated`` bookkeeping, which differs per fetcher.
    """
    bucket = indicator.setdefault(str(year), {})
    if bucket.get(month) == value:
        if update_new_month:
            indicator["newMonth"] = False
        return False
    is_new_month = month not in bucket
    bucket[month] = value
    if update_new_month:
        indicator["newMonth"] = is_new_month
    return True
