# AGENTS.md

This file is the main guidance for any prompt working with code in this repository.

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
  - (runs `python3 scripts/validate_journal.py`)
- Regenerate the article index, feed, and sitemaps after any content change:
  - `npm run generate:content`
  - (runs `node scripts/build-article-index.js` then `node scripts/generate-rss.js`)
- All published entries are kept in the same index regardless of length:
- Update World Cup data locally:
  - `FOOTBALL_DATA_API_KEY={{FOOTBALL_DATA_API_KEY}} python3 scripts/fetch_world_cup.py`

### Focused single-file checks
- Validate one JSON file quickly:
  - `python3 -m json.tool json/journal.json > /dev/null`
  - `python3 -m json.tool json/financials-data.json > /dev/null`

### Testing & lint
- Tests: `python3 -m pytest tests/` (runs `test_cbp_encounters.py`, `test_nfl_data.py`)
- HTML lint: `.hintrc` config present; run `npx hint .` to lint HTML files

### Remaining npm scripts (see package.json)
- `build:index` — `node scripts/build-article-index.js`
- `generate:rss` — `node scripts/generate-rss.js`
- `validate:watch` — `node scripts/validate-site.js --watch`
- `add-movie` / `add-book` / `add-podcast` — content catalog add scripts
- `fred-fetch` — `python3 scripts/fetch_fred.py`
- Marketing automation:
  - `build:article-pages` — `node scripts/build-article-pages.js`: static share pages `a/<slug>.html` with per-article OG/Twitter/JSON-LD, canonicalizing to `article.html?slug=` and redirecting humans there. Copy-link/permalink share affordances point at `a/<slug>`; in-site navigation keeps the canonical URL. `a/` is gitignored — `generate:content` (and the Vercel buildCommand) regenerates it.
  - `marketing:pack` — `node scripts/marketing-pack.js [--slug <slug>]`: ready-to-post X/Bluesky/LinkedIn copy + paste-ready Substack draft + UTM links + Numbers deep links for `{{chart:}}` embeds, written to gitignored `marketing/<slug>.md` (+ `latest.md`). Substack has no posting API, so its block is a draft to paste.
  - `submit:indexnow` — `node scripts/submit-indexnow.js`: IndexNow submission to participating engines. Key lives in committed `<32-hex>.txt` at repo root (public by design; create once with `--generate-key`, commit + deploy before first submit). `--dry-run` previews the payload.
  - `post:x` — `node scripts/post-to-x.js`: X API v2 posting via OAuth 2.0 user context (refresh-token flow) from a marketing-pack X block (`--file`) or `--text`. New X apps cannot use OAuth 1.0a (disabled for newly created apps). Needs `X_CLIENT_ID`/`X_CLIENT_SECRET`/`X_REFRESH_TOKEN` env (never committed); `--dry-run` validates length/cashtag checks without network. Refresh tokens are single-use/rotating: the poster writes the new one to `--refresh-out` (default gitignored `x-refresh-token.txt`) before posting, and the Marketing workflow persists it back to the `X_REFRESH_TOKEN` secret via `gh secret set` (needs a `GH_PAT` secret with Secrets Read and write). Refresh from one place at a time — local and workflow runs consume the same chain.
  - `x:authorize` — `node scripts/x-authorize.js`: one-time OAuth 2.0 PKCE authorization (scopes `tweet.write offline.access`) to mint the refresh token. `--url` prints the authorize URL; after approving in a browser and copying the `code=` from the redirect, `--code <code-or-url> --set-github-secrets` exchanges it locally and stores `X_CLIENT_ID`/`X_CLIENT_SECRET`/`X_REFRESH_TOKEN` via `gh` (values via stdin, never printed/committed). Redirect URI defaults to `http://127.0.0.1:8080/callback` (register it on the app; override with `--redirect-uri`/`X_REDIRECT_URI`).
  - `.github/workflows/marketing.yml` (auto-triggers on pushes touching `article/**`, `json/journal.json`, or `json/media.json`; also manually dispatchable): regenerates content, validates, builds the pack (job summary + artifact), waits for the deploy to serve the newest URL (`submit-indexnow.js --wait`), submits IndexNow, optionally posts to X via OAuth 2.0 on manual dispatch only (when `X_CLIENT_ID`/`X_CLIENT_SECRET`/`X_REFRESH_TOKEN` + `GH_PAT` secrets are set) and persists the rotated refresh token.
  - Subscribe CTA (`js/subscribe-cta.js` + `css/components/subscribe-cta.css`) mounts on article/journal/one-pager via `[data-subscribe-cta]`; clicks carry `data-ga-event` for `js/analytics.js`.

## Big-picture architecture
- This is a static site (HTML/CSS/JS + JSON data files) with Vercel routing/caching config in `vercel.json`; there is no build pipeline.
- Entry pages (`index.html`, `financials.html`, `article.html`, `media.html`, `one-pager.html`) load shared scripts and inject reusable fragments from `components/` (footer, meta/fonts, analytics, unified scripts).
- `index.html` IS the journal feed (formerly `journal.html`, which now 301-redirects to `/` via `vercel.json`). It also renders a "Howdy" splash overlay once per 24h (`localStorage` key `hs-splash-seen` stores a timestamp): the overlay fades once `#feed` reports `aria-busy="false"` (min ~1.8s, max ~5s), and any pointer/key interaction dismisses it immediately. Its canonical is `https://howdystranger.net/`.

### Shared client runtime
- `js/services.js` is the shared foundation:
  - `Services.dataService` (JSON/text fetch + cache)
  - `Services.Registry` (pluggable render/chart strategies)
  - `Services.events` (event bus)
- `js/html-utils.js` centralizes sanitization, markdown frontmatter parsing, numeric parsing, and component/script injection helpers.
- `js/markdown.js` is the shared Markdown renderer (UMD: `window.MarkdownUtils` in the browser, `require()` in Node). `index.html`, `article.html`, and `scripts/build-article-index.js` all use it so the journal feed, the article page, and the feed render identical markup. Change it in one place, never in a copy.
- Navigation is hardcoded inline in each HTML page's `<nav>` element; there is no `pages-config.js` or `nav.js`.
- `js/search.js` provides search and filtering utilities (powers the updates search on `one-pager.html` and indicator search helpers).

### Data model and page ownership
- `json/financials-data.json`: core “Numbers” dataset (indicators + prediction markets).
  - `financials.html` orchestration lives in `js/financials.js`.
  - Indicator cards are rendered in `js/indicators.js`.
  - Chart strategy/overlay rendering is in `js/charts.js`.
  - Category/search filtering is in `js/filters.js` + `js/search.js`.
  - The 13F section is appended by `js/13f-holdings.js`. (`json/world-cup.json` only feeds the one-pager latest-matches card via `js/one-pager.js`.)
  - Deep links use `financials.html?indicator=<exact indicator name>`; `scrollToIndicatorByName()` in `js/financials.js` resolves the card.
- `json/journal.json`: primary publishing feed.
  - `index.html` renders entries inline, loads markdown from `entry.file`, and links each file-backed entry to its standalone page via `.entry-permalink`.
  - Entry ids are the source file basename; `data-slug` holds the title slug so `/#<title-slug>` anchors resolve.
- `json/article-index.json`: generated manifest of every publishable article (slug, source file, title, date, category, tags).
  - `article.html?slug=<slug>` is the single article page; it reads this manifest, fetches the markdown, and renders it in the browser.
- `json/media.json`: media catalog.
  - `js/media.js` handles typed filtering (`?type=` / `?filter=`), sorting, rendering, and IndexedDB caching.
- `one-pager.html` summary cards are aggregated by `js/one-pager.js`, which pulls latest items from journal/media/financials and links into full pages via query params.

### Content and automation flows
- Journal entries live as `.md` files in `article/posts/`; `json/journal.json` is the generated feed index.
- Journal entries should include a YouTube video embed (`<iframe ... src="https://www.youtube.com/embed/...">`) when a relevant video exists — prefer the primary/official upload, recent and informative. Short dispatches and link roundups are exempt; a forced embed is worse than none.
- “new journal <link>” (or the `/new-journal` command in `.agents/command/new-journal.md`) drafts a post from a link: fetch the source, derive title/category/tags/summary, embed the linked or primary-official video, match `{{chart:<Exact Name>}}` embeds + `financials.html?indicator=` deep links against `indices[].name` in `json/financials-data.json`, scaffold per step 6 of that command (it creates the `.md` and inserts the `journal.json` entry), fill in the prose, then run `npm run generate:content`, `npm run validate`, `npm run validate:journal`, and `npm run test:deep-links`. It runs as a background subagent that stops in draft; the parent session relays its structured report and resumes the same persisted session on the user’s “publish” approval or corrections — do not commit/push/deploy unprompted. Before reporting ready (and again before committing on approval) it runs an evaluation loop against the command’s rubric — evidence-cited scores, fix-and-rescore up to 3 iterations, publish-ready at ≥90/100 with all critical criteria full; below threshold it returns score + defects instead of claiming ready. If video/chart/category is ambiguous, propose picks and wait before writing files. Ordering: entries are latest at top — newest date block first and, within a day, newest time first (the scaffold unshifts new entries into today’s block and prepends today’s block when missing). Verify the new entry’s placement after generation and fix only its placement if needed; do not reorder historical entries (most older entries have no recorded time).
- Journal sections run iframe, `### Numbers to watch:`, chart embeds, `### Companies to watch:`, then the `[Source]` link last.
- Tags are canonical in the markdown frontmatter. `npm run generate:content` embeds them in `json/journal.json` for file-backed entries.
- For bulk tag renames/merges use `python3 scripts/retag.py --dry-run` to preview, then `python3 scripts/retag.py` to apply (covers all `SOURCE_DIRS`), then `npm run generate:content`. `TAG_ALIASES` in `js/journal-filters.js` canonicalizes variants for filtering and `?tag=` deep links.

- Earnings automation:
  - Fetcher: `scripts/fetch_earnings.py` (yfinance) + `scripts/fetch_sec_quarterly.py` (SEC EDGAR) -> `json/earnings.json`
  - Scheduled updater: `.github/workflows/fetch-earnings.yml` (5-min poll during Jan/Apr/Jul/Oct release windows, weekly otherwise; records `json/fetch-status.json`)
  - `deliveries` on an earnings entry is a manually-maintained quarterly volume KPI (`{label, note, source, url, quarters: [{quarterEnd, value}]}`, newest first) rendered by `js/earnings-cards.js` as a card-front row plus expanded QoQ/YoY table. Used for EV makers (TSLA deliveries, BYDDY NEV sales incl. PHEV/commercial, RIVN deliveries); `fetch_earnings.py` preserves it across runs.
- Financial indicators automation (every source here writes `json/financials-data.json`):
  - Two serialized updaters (both under shared `concurrency.group: financials-data`, no cancel-in-progress, so they never write/commit the same files at once):
    - `.github/workflows/fetch-all.yml` — all non-NFL financial indicator fetchers (sequential, one commit).
    - `.github/workflows/fetch-nfl.yml` — NFL odds only (post-game trigger/dispatch, manual settle fallback, and the NFL fetch/apply/commit path). Keep NFL logic in this workflow; keep all other fetchers in `fetch-all.yml`.
  - Fetchers (non-NFL, in `fetch-all.yml`): `scripts/fetch_fred.py` (daily/weekly/monthly `--indicators` sets), `fetch_adp.py`, `fetch_bls.py`, `fetch_census.py`, `fetch_treasury.py`, `fetch_usda.py`, `fetch_other_indicators.py` (Polymarket/Kalshi), `fetch_manheim.py`, `fetch_housing_sentiment.py` (NAR PHSI + NAHB HMI), `fetch_cbp_encounters.py`, `fetch_challenger.py`, `fetch_crack_spread.py`, `fetch_sp500_pe.py`, `fetch_fec.py`, `fetch_workers_pay.py`, `fetch_sce.py`, `fetch_13f.py`, `fetch_consumer_confidence.py`, `fetch_deliveries.py`, `fetch_gas_prices.py`, `fetch_household_debt.py`, `fetch_ism_manufacturing_pmi.py`, `fetch_ism_services_pmi.py`, `fetch_median_home_price.py`, `fetch_petroleum_exports.py`, `fetch_port_teu.py`, `fetch_shipping.py`, `fetch_sp_global_pmi.py`, `fetch_tps.py`, `fetch_transunion_ciir.py`, `fetch_wasde.py`, `fetch_world_cup.py`, `fetch_zillow_days_on_market.py`. NFL fetcher (`scripts/fetch-nfl-odds.py`) lives in `fetch-nfl.yml`. Same-day-release sources only; do not automate delayed/paywalled series.
  - Shared HTTP: `scripts/fetch_utils.py` `http_get` / `http_get_text` (consistent User-Agent + exponential backoff). Use these in new fetchers instead of per-script `requests`/tenacity.
  - Revision convention: agencies routinely restate prior months, so fetchers must refresh the current AND previous calendar year (API-series fetchers) or parse prior-month restatements (press-release scrapers like `fetch_consumer_confidence.py`). When a source publishes a full-history file (Cox MUVVI xlsx, NAHB HMI history xls), prefer it over the single-month headline parse. `check_fetch_health.py` `EXPECTED_DATA` sweeps monthly indicators for data-month staleness; add new automated monthly indicators there.
  - Health + coverage: each run records `json/fetch-status.json` via `scripts/update_fetch_status.py`. `.github/workflows/fetch-health-check.yml` runs `scripts/check_fetch_health.py` (staleness watchdog: fails when a source's `lastRun` exceeds its cadence or last status is `failed`; seasonal workflows checked only in-season) and `scripts/check_fetch_coverage.py` (registry drift + clears stale `newMonth` badges older than 7 days).
  - Commit boilerplate lives in `.github/actions/commit-changes` (commit + `git_push_retry.sh`; no site validation - workflows validate only the JSON they write, full-site/journal validation is the publish-time gate (run via the new-journal command or the validation scripts)). Reuse it in any new workflow that writes repo data.
  - `scripts/fetch_other_indicators.py` `SOURCE_REGISTRY` is the source-of-truth list of non-FRED sources. When a source moves to its own fetcher, set `implemented: False` and add a `note` starting with "Now covered by ..." (the coverage check counts these as moved).

## Project-specific guardrails
- Prefer minimal, non-breaking edits; verify rendered output still works after changes.
  - `sw.js` cache strategy
  - Google Analytics IDs/snippets
  - `vercel.json` routing behavior
  - `vercel.json` build settings: this is a static site served from the repo root. If `buildCommand` is ever set, `outputDirectory` MUST also be `"."` — without it Vercel looks for a `public/` dir and every production deploy fails, leaving the live site stale (this broke all deploys on 2026-12-11).
- For financial/prediction market updates (`documentation/financial_fetch.md`):
  - Verify odds from live source URLs before writing JSON.
  - Keep `lastUpdated` timestamps and source URLs current.
  - For NFL markets, format matchup names as `AWAY @ HOME`.
- Keep internal Numbers links query-param based (`financials.html?filter=...`, `financials.html?indicator=<exact name>`) rather than hash-only navigation.
- Do not delete existing entries from JSON content files unless explicitly instructed.
- Writing style for journal/posts: avoid em dashes in prose; use a spaced hyphen instead.
