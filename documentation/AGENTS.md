# AGENTS.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Local Development

No build step. Serve locally from the repo root:
```bash
python -m http.server 8000
# or
npx serve .
```
Then open `http://localhost:8000`. Visually verify charts render after any content or JS change.

## Architecture

**Howdy, Stranger** is a static HTML/CSS/JS site for independent economic commentary. There is no framework, no bundler, and no database - JSON files are the runtime data source, deployed to Vercel with no build step.

**Entry points** (`index.html` - the journal feed plus a first-visit "Howdy" splash overlay, `financials.html`, `article.html`, `media.html`, `one-pager.html`) compose reusable HTML fragments from `components/` (header, footer, analytics, fonts, etc.) and pull runtime data from `json/`. `journal.html` no longer exists; it 301-redirects to `/` via `vercel.json`.

**Content pipeline:**
- Long-form articles live in `article/` (and `_/` for drafts/archive)
- Short posts live in `article/posts/` as markdown with YAML frontmatter
- `article.html?slug=<slug>` is the single article page: it reads `json/article-index.json` (built by `scripts/build-article-index.js`), fetches the markdown source, and renders it with `js/markdown.js`
- `json/posts.json` is legacy (RSS no longer uses it; see `scripts/generate-rss.js`)

**Financial data:** `json/financials-data.json` holds all indicators and prediction markets. Charts and the financials page render from this file via `js/charts.js` and `js/financials.js`. Most indicators are auto-fetched by `.github/workflows/fetch-all.yml` (single serialized job, one commit); do not hand-edit automated values or add per-source financials workflows. See root `AGENTS.md` for the fetcher list, health/coverage checks, and the `SOURCE_REGISTRY`.

**JSON fetching:** Load `js/services.js` before page scripts. Fetch runtime JSON via `Services.dataService.fetchJSON(path)` (cache-busted with `meta[name="site-data-version"]`). Bump that meta when deploying data changes.

**Other data files:**
- `json/media.json` - curated media
- `json/journal.json` - journal/tweet feed
- `json/article-index.json` - generated article manifest (slug, source file, title, date, tags)
- `json/13f-holdings.json` - 13F holdings (updated by `scripts/fetch_13f.py` via `.github/workflows/fetch-13f.yml`)

**`scripts/`** contains utility scripts (RSS generation, Python data fetchers). See `documentation/financial_fetch.md` for the full data update SOP.

## Posts Workflow

See `documentation/posts-prd.md` for full spec. Quick reference:

1. Create `article/posts/YYYY-MM-DD-slug.md` with YAML frontmatter:
   ```markdown
   ---
   date: 2025-11-22T10:50:00Z
   category: financials
   ---
   ```
2. Add an entry to `json/journal.json` (see skill / `documentation/posts-prd.md`). Do not add to `json/posts.json` unless explicitly requested.
3. Regenerate article pages, RSS, and sitemaps after publishing markdown journal posts: `npm run generate:content`
4. Use `<p>` tags for paragraphs (not `<br><br>`) - snippet extraction depends on them.
5. Use `{{chart:Indicator Name}}` to embed a chart; the name must exactly match the `name` field in `json/financials-data.json`.
6. Use Lucide icons (`<i data-lucide='icon-name' class='post-icon'></i>`), not emojis.
7. Keep posts under 150 words. Use `<b>` for bold, not `**markdown**`.
8. Internal links to financials use query params: `financials.html?filter=Category%20Name` (not hash anchors).

**MoM percentage formula:** `((Current - Previous) / Previous) × 100`, rounded to one decimal. Always verify arithmetic.

**Use the latest data:** In `financials-data.json`, always read the most recent year object (e.g., `"2026": {"february": "60.04"}`), not older monthly fields.

## Financial Data Updates

See `documentation/financial_fetch.md` for the full SOP (NFL predictions, FOMC markets, economic indicators).

- **Never** enter market odds without verifying live from Kalshi/Polymarket URLs.
- Always include `lastUpdated` (ISO timestamp) and source URLs in any JSON data change.
- NFL format is always `AWAY @ HOME`.

## CSS / Theming

- Use CSS custom properties for all colors - never hardcode values that would break dark mode.
- Text must be black in light mode and white in dark mode; use theme-aware variables.
- Always verify new UI works in both light and dark modes before committing.

## Code Conventions

- File names: kebab-case. JS variables/functions: camelCase.
- ES6+ modules, async/await, try/catch around async operations.
- CDN libs (`marked`, `Chart.js`, `lucide`) are loaded globally in HTML - do not import them as modules.
- Relative imports within the project.
- Reusable UI changes (header, footer, analytics) belong in `components/`, not duplicated across HTML files.

## Do Not Change Without Approval

- `sw.js` (cache strategy)
- Google Analytics IDs
- `vercel.json` routing

## Anti-AI Writing Patterns

This site publishes human-written economic commentary. Avoid these AI tells in all article and post content:

1. **Em dashes in prose** - use a regular hyphen with spaces instead.
   - Wrong: "Survival in West Texas isn't noble—it's brutal."
   - Right: "Survival in West Texas isn't noble - it's brutal."
   - Exception: em dashes in markdown table structure are fine.

2. **"It's not X, it's Y" inversion** - restructure instead.
   - Wrong: "The tariff isn't the objective—it's the deterrent."
   - Right: "The tariff functions as a deterrent, not the objective."

## Data File Preservation

**Never delete existing entries from JSON data files (journal.json, media.json, etc.) unless explicitly instructed.** New commits should only add new entries. If old entries need to be removed, this must be explicitly stated in the task description.

## Journal Entry Format

Every new entry in `json/journal.json` should include:
- **title** - must include an emoji prefix
- **category** - one of `economy`, `policy`, `trade`, `society`, `dispatches`, `video`
- **subcategory** - focused sub-topic (for example `tariffs`, `housing`, `markets`, `legal`, `personal`)
- **type** - `note`, `essay`, `data`, `curation`, `dispatch`, or `verse`
- **tags** - lowercase kebab-case, maximum 5
- **time** - optional `h:mm AM/PM` timestamp; include when known
- **content** - the entry body (can be omitted if using `file` or `link`)
- **link** - optional URL reference for external sources

For file-backed entries, tags are canonical in the markdown frontmatter. Run `npm run generate:content` to rebuild `json/journal-tags.json` (the journal feed does not duplicate file-backed tags), then `npm run validate` to confirm the journal schema, date order, and tag map.
