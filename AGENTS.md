# AGENTS.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Development commands
- Install Python deps for data scripts:
  - `python3 -m pip install -r requirements.txt`
  - To update deps: `python3 -m pip install --upgrade -r requirements.txt` then re-pin with `python3 -m pip freeze | grep -iE "requests|dotenv|tenacity|yfinance|pandas|pyyaml|lxml|pdfplumber" > requirements.txt` (or use `pip-compile`/`uv` lockfile). Run `pip-audit -r requirements.txt` after updating.
- Local preview (no build step):
  - `python3 -m http.server 8000`
  - or `npx serve .`
- Primary validation gate:
  - `npm run validate`
  - (runs `node scripts/validate-site.js`: JSON validity, content index references, local asset references, sitemap/feed presence)
- Journal validation (tags, videos, duplicate titles):
  - `npm run validate:journal`
  - (runs `python3 scripts/validate-journal.py`)
- Regenerate the article index, feed, and sitemaps after any content change:
  - `npm run generate:content`
  - (runs `node scripts/build-article-index.js` then `node scripts/generate-rss.js`)
  - `npm run publish` runs this automatically.
- Keep short notes out of the index (their feed links fall back to `journal.html` anchors):
  - `ARTICLE_MIN_WORDS=200 npm run generate:content`
- Update World Cup data locally:
  - `FOOTBALL_DATA_API_KEY={{FOOTBALL_DATA_API_KEY}} python3 scripts/fetch_world_cup.py`

### Focused single-file checks
- Validate one JSON file quickly:
  - `python3 -m json.tool json/journal.json > /dev/null`
  - `python3 -m json.tool json/financials-data.json > /dev/null`

## Big-picture architecture
- This is a static site (HTML/CSS/JS + JSON data files) with Vercel routing/caching config in `vercel.json`; there is no build pipeline.
- Entry pages (`index.html`, `financials.html`, `journal.html`, `article.html`, `media.html`, `one-pager.html`) load shared scripts and inject reusable fragments from `components/` (footer, meta/fonts, analytics, unified scripts).

### Shared client runtime
- `js/services.js` is the shared foundation:
  - `Services.dataService` (JSON/text fetch + cache)
  - `Services.Registry` (pluggable render/chart strategies)
  - `Services.events` (event bus)
- `js/html-utils.js` centralizes sanitization, markdown frontmatter parsing, numeric parsing, and component/script injection helpers.
- `js/markdown.js` is the shared Markdown renderer (UMD: `window.MarkdownUtils` in the browser, `require()` in Node). `journal.html`, `article.html`, and `scripts/build-article-index.js` all use it so the journal feed, the article page, and the feed render identical markup. Change it in one place, never in a copy.
- Navigation is hardcoded inline in each HTML page's `<nav>` element; there is no `pages-config.js` or `nav.js`.
- `js/search.js` provides search and filtering utilities (powers the updates search on `one-pager.html` and indicator search helpers).

### Data model and page ownership
- `json/financials-data.json`: core “Numbers” dataset (indicators + prediction markets).
  - `financials.html` orchestration lives in `js/financials.js`.
  - Indicator cards are rendered in `js/indicators.js`.
  - Chart strategy/overlay rendering is in `js/charts.js`.
  - Category/search filtering is in `js/filters.js` + `js/search.js`.
  - World Cup and 13F sections are appended by `js/world-cup.js` and `js/13f-holdings.js`.
  - Deep links use `financials.html?indicator=<exact indicator name>`; `scrollToIndicatorByName()` in `js/financials.js` resolves the card.
- `json/journal.json`: primary publishing feed.
  - `journal.html` renders entries inline, loads markdown from `entry.file`, and links each file-backed entry to its standalone page via `.entry-permalink`.
  - Entry ids are the source file basename; `data-slug` holds the title slug so `journal.html#<title-slug>` anchors resolve.
- `json/article-index.json`: generated manifest of every publishable article (slug, source file, title, date, category, tags).
  - `article.html?slug=<slug>` is the single article page; it reads this manifest, fetches the markdown, and renders it in the browser.
- `json/media.json`: media catalog.
  - `js/media.js` handles typed filtering (`?type=` / `?filter=`), sorting, rendering, and IndexedDB caching.
- `index.html` summary cards are aggregated by `js/one-pager.js`, which pulls latest items from journal/media/financials and links into full pages via query params.

### Content and automation flows
- Journal-first publishing is the default (`documentation/posts-prd.md`): add new routine items to `json/journal.json` first; long-form lives in `article/` and is linked from journal entries.
- Every journal entry should include a YouTube video embed (`<iframe ... src="https://www.youtube.com/embed/...">`), using the primary or official YouTube upload when available.
- For file-backed journal entries, tags are canonical in the markdown frontmatter. `npm run generate:content` writes them to `json/journal-tags.json`; `json/journal.json` does not duplicate them.
- Article pages are rendered by one page, not one file per article:
  - `article.html?slug=<slug>` loads `json/article-index.json`, fetches the markdown source, and renders it with `js/markdown.js`.
  - `scripts/build-article-index.js` writes that manifest from every `article/**/*.md` (excluding `article/draft/`).
  - `scripts/generate-rss.js` reads the same sources to build `news-feed.xml`, `news-sitemap.xml`, and `sitemap.xml`; every emitted URL must resolve to a real page.
  - Run `npm run generate:content` after any article or journal edit. `npm run publish` already does.
  - Article slugs come from the source file basename so URLs stay stable when a title is edited.
- World Cup automation:
  - Data fetcher: `scripts/fetch_world_cup.py` -> `json/world-cup.json`
  - Scheduled updater: `.github/workflows/fetch-world-cup.yml` (records `json/fetch-status.json`; commits via `.github/actions/commit-changes`)
- Earnings automation:
  - Fetcher: `scripts/fetch_earnings.py` (yfinance) + `scripts/fetch_sec_quarterly.py` (SEC EDGAR) -> `json/earnings.json`
  - Scheduled updater: `.github/workflows/fetch-earnings.yml` (5-min poll during Jan/Apr/Jul/Oct release windows, weekly otherwise; records `json/fetch-status.json`)
- Financial indicators automation (every source here writes `json/financials-data.json`):
  - Single serialized updater: `.github/workflows/fetch-all.yml` runs all fetchers sequentially and commits once, under a shared `concurrency.group: financials-data`. Do NOT add per-source financials workflows; add the fetcher to `fetch-all.yml` instead (this is what prevents concurrent writers from racing on the file).
  - Fetchers: `scripts/fetch_fred.py` (daily/weekly/monthly `--indicators` sets), `fetch_adp.py`, `fetch_bls.py`, `fetch_census.py`, `fetch_treasury.py`, `fetch_usda.py`, `fetch_other_indicators.py` (Polymarket/Kalshi), `fetch_manheim.py`, `fetch_housing_sentiment.py` (NAR PHSI + NAHB HMI). Same-day-release sources only; do not automate delayed/paywalled series.
  - Shared HTTP: `scripts/fetch_utils.py` `http_get` / `http_get_text` (consistent User-Agent + exponential backoff). Use these in new fetchers instead of per-script `requests`/tenacity.
  - Health + coverage: each run records `json/fetch-status.json` via `scripts/update_fetch_status.py`. `.github/workflows/fetch-health-check.yml` runs `scripts/check_fetch_health.py` (staleness watchdog: fails when a source's `lastRun` exceeds its cadence or last status is `failed`; seasonal workflows checked only in-season) and `scripts/check_fetch_coverage.py` (registry drift + clears stale `newMonth` badges older than 7 days).
  - Commit boilerplate lives in `.github/actions/commit-changes` (optional `npm run validate` + commit + `git_push_retry.sh`). Reuse it in any new workflow that writes repo data.
  - `scripts/fetch_other_indicators.py` `SOURCE_REGISTRY` is the source-of-truth list of non-FRED sources. When a source moves to its own fetcher, set `implemented: False` and add a `note` starting with "Now covered by ..." (the coverage check counts these as moved).

## Project-specific guardrails
- Prefer minimal, non-breaking edits; verify rendered output still works after changes.
  - `sw.js` cache strategy
  - Google Analytics IDs/snippets
  - `vercel.json` routing behavior
- For financial/prediction market updates (`documentation/financial_fetch.md`):
  - Verify odds from live source URLs before writing JSON.
  - Keep `lastUpdated` timestamps and source URLs current.
  - For NFL markets, format matchup names as `AWAY @ HOME`.
- Keep internal Numbers links query-param based (`financials.html?filter=...`, `financials.html?indicator=<exact name>`) rather than hash-only navigation.
- Do not reintroduce per-source financials workflows or add a second writer to `json/financials-data.json`; extend `fetch-all.yml` and keep the shared `concurrency.group: financials-data`. Do not change `scripts/check_fetch_health.py` cadence thresholds or the `newMonth` 7-day window without explicit approval.
- Article bodies live in `article/**/*.md`; the browser renders them, so never hand-edit rendered article output.
- Do not delete existing entries from JSON content files unless explicitly instructed.
- Writing style for journal/posts: avoid em dashes in prose; use a spaced hyphen instead.
