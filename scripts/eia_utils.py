"""Shared EIA Open Data API v2 helpers for fetch scripts."""

from __future__ import annotations

import os
from typing import Any

from fetch_utils import ALT_USER_AGENT, MONTH_NAMES, http_get

EIA_API_BASE = "https://api.eia.gov/v2"

__all__ = ["MONTH_NAMES", "EIA_API_BASE", "require_api_key", "fetch_eia_series",
           "weekly_to_monthly_averages"]


def require_api_key() -> str | None:
    """Return the EIA_API_KEY env var, loading .env first when present.

    Calling fetchers locally (outside CI) often forgets to export the key.
    Auto-loading .env here keeps local runs consistent with scheduled runs.
    """
    from fetch_utils import load_env

    load_env()
    return os.environ.get("EIA_API_KEY") or None


def fetch_eia_series(route: str, series_id: str, api_key: str | None = None, *,
                     frequency: str = "weekly", limit: int = 520,
                     timeout: int = 30) -> list[dict[str, Any]]:
    """Fetch observations for one series, newest first.

    ``route`` is the API v2 path under /v2, e.g. "petroleum/pri/gnd" for
    https://api.eia.gov/v2/petroleum/pri/gnd/data.
    """
    params = {
        "frequency": frequency,
        "data[0]": "value",
        "facets[series][]": series_id,
        "sort[0][column]": "period",
        "sort[0][direction]": "desc",
        "length": str(limit),
    }
    if api_key:
        params["api_key"] = api_key

    resp = http_get(f"{EIA_API_BASE}/{route}/data", params=params,
                    headers={"User-Agent": ALT_USER_AGENT}, timeout=timeout)
    resp.raise_for_status()
    return resp.json().get("response", {}).get("data", [])


def weekly_to_monthly_averages(observations: list[dict[str, Any]]) -> dict[tuple[int, int], float]:
    """Group weekly observations by month and compute monthly averages."""
    monthly: dict[tuple[int, int], list[float]] = {}
    for obs in observations:
        period = obs.get("period")
        val = obs.get("value")
        if not period or val is None:
            continue
        try:
            year = int(period[:4])
            month = int(period[5:7])
            fval = float(val)
        except (ValueError, IndexError):
            continue
        monthly.setdefault((year, month), []).append(fval)

    return {
        key: sum(values) / len(values)
        for key, values in monthly.items()
        if values
    }
