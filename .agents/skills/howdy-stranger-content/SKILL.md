---
name: howdy-stranger-content
description: Manages content creation and data updates for Howdy, Stranger - independent economic commentary site. Use for creating posts, updating financial indicators, managing media, and maintaining JSON data files.
---

# Howdy, Stranger Content Management

Skill for managing all content updates and data maintenance on the static HTML site covering economic analysis, news, and lifestyle commentary.

## Overview

**Howdy, Stranger** is a static HTML/CSS/JS site with no backend database. All content is stored in JSON data files and markdown posts. This skill covers:
- Post creation and publishing
- Financial data indicator updates
- Media management
- News feed curation
- Site data maintenance

## Post Creation Workflow

Posts are stored as markdown files in `article/posts/` and rendered on `index.html` (which IS the journal feed; `journal.html` 301-redirects to `/`) via entries in `json/journal.json`. `json/journal.json` is a generated feed index: tags and `preview` are synced from the markdown frontmatter/body by `npm run generate:content`. The `json/posts.json` file and `js/posts-loader.js` are legacy and not wired to any active page.

**Fast path — “new journal <link>”:** when the user types `new journal` plus a link (or runs the `/new-journal` OpenCode command), follow `.opencode/command/new-journal.md`: fetch the source, derive metadata, find/embed the video, match charts, scaffold with `scripts/publish.js` (see §2), fill in the prose, validate, and stop in draft for the user’s “publish”.

### 1. Create Markdown Post File

Create a new file in `article/posts/` following the naming convention:
- Format: `YYYY-MM-DD-slug-title.md`
- Example: `2026-01-08-jancara-playlist.md`

Structure the markdown with YAML frontmatter. `category` must be canonical: `economy`, `policy`, `trade`, `society`, `dispatches`. Tags are canonical here (1-5, kebab-case; `publish.js` truncates beyond 5); `summary` becomes the feed preview basis:

```markdown
---
date: 2026-03-28T12:00:00Z
category: economy
summary: "One-line summary of the post."
tags: ["economy", "gdp"]
---

Content paragraph. Keep first paragraph short as it becomes the snippet.

{{chart:Consumer Sentiment}}

### Numbers to watch:
- [Consumer Sentiment](financials.html?indicator=Consumer%20Sentiment)

<a href="https://source.example/article" target="_blank" rel="noopener noreferrer">Source</a>

<iframe width="560" height="315" src="https://www.youtube.com/embed/VIDEO_ID" title="Video title" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
```

Do not repeat the post title as a heading in the `.md` body: the journal feed and article page already render it from `journal.json` / `article-index.json`. `publish.js` scaffolds a title heading (with `--icon`), a `Content here.` placeholder, and `[View <Name> indicator](...)` lines; delete all of those and write the body with the optional video iframe last and the source link as the last link.

End entries with `### Numbers to watch:` (when relevant) and `### Companies to watch:` sections. `### Numbers to watch:` lists only indicators tracked on `financials.html` (exact `indices[].name` from `json/financials-data.json`, linked to `financials.html?indicator=<URL-encoded name>`), never one-off figures from the source; omit if none match. Each indicator gets one chart embed and one deep link, never both a scaffold `[View ...]` line and a `Numbers to watch` bullet. `### Companies to watch:` is just 2 or more bare tickers linked to `https://www.perplexity.ai/finance/<TICKER>`, with no descriptions; omit if fewer than 2 apply. External source links use `<a href="..." target="_blank" rel="noopener noreferrer">Source</a>` (markdown `[Source](url)` also appears in older posts). Follow the Length target, title guidance, and rubric in `.opencode/command/new-journal.md`.

### 2. Add Entry to journal.json (via `scripts/publish.js`)

Do not hand-edit `journal.json` for new posts. Scaffold the `.md` and the journal entry with the publisher, which also syncs frontmatter tags into `journal.json`, runs validation, and regenerates the article index/RSS/sitemaps:

```bash
node scripts/publish.js "📉 Post Title Here" \
  --category economy --tags economy,gdp \
  --summary "One-line summary." \
  --link "https://source.example/article" \
  --video "https://www.youtube.com/watch?v=VIDEO_ID" --video-title "Video title" \
  --chart "GDP"
```

`publish.js` flags: `--type post|docs|inline` (scaffold kind), `--category` (aliases like `finance`/`government` canonicalize), `--tags a,b,c`, `--summary`, `--icon` (lucide, default `book-open`), `--link` (or 2nd positional URL), `--video` (watch/embed/shorts/youtu.be URL, bare 11-char ID, or any embed URL), `--video-title`, repeatable `--chart "<Exact Indicator Name>"`, `--no-collapse`, `--no-validate`, `--no-rss`. Entries carry no `type` field — tags are the classification.

The entry it writes (inside the `MM/DD/YY` date block for today, newest first):

```json
{
  "title": "📉 Post Title Here",
  "file": "article/posts/2026-03-28-slug-title.md",
  "collapsed": true,
  "category": "economy",
  "subcategory": "indicators",
  "time": "2:00 PM"
}
```

**Date format:** `MM/DD/YY` (e.g., `03/28/26`)

**Entry fields:**
- `title` - Display title; **emoji prefix required** (`scripts/validate_journal.py` warns without one)
- `file` - Path to markdown file relative to site root
- `collapsed` - `true` to start collapsed (default via `publish.js`)
- `category` / `subcategory` / `time` - set by `publish.js`
- `tags` / `preview` - synced in by `npm run generate:content` from frontmatter/body; do not hand-maintain

**Key rules:**
- Entries are displayed in reverse chronological order (newest first); within a day, latest time first. `publish.js` normalizes/sorts date blocks and unshifts new entries to the top of today’s block. Apply ordering to new entries only — do not reorder historical blocks (most older entries have no recorded time; a few within-day inversions and one duplicate “Site Update” title exist in history and are intentionally left alone)
- Multiple entries can share the same date block
- Each entry in `entries[]` renders as a collapsible item within its date group
- Inline entries (without `file`, via `--type inline`) use `content` field for short text instead
- After any content change always run `npm run generate:content`, then `npm run validate` and `npm run validate:journal`

### 3. Content Guidelines

**Do not reference ABC, NBC, CBS, or Fox** (including local affiliates such as ABC7) in prose or links; use the source and other primary or independent outlets instead.

**Avoid AI Red Flags** (from AGENTS.md):
- Avoid em dashes (—) in prose; use a spaced hyphen instead (validator warns on `—`)
  - Don't: "The tariff isn't the objective — it's the deterrent"
  - Do: "The tariff functions as a deterrent"
- Avoid contrast-inversion phrasing (denying one thing to assert another)

**Best Practices:**
- Keep the body in order: short lede, at most two supporting paragraphs with chart embeds, optional watch sections, source link, optional video iframe last
- First paragraph becomes the entry snippet (keep it short)
- Include financial data references when relevant (check `financials-data.json` for latest data)
- Use `{{chart:Indicator Name}}` to embed charts in journal entries; no duplicate indicator links

### 4. Post Rendering

`index.html` (the journal feed) renders entries from `json/journal.json`, fetching each `file` markdown and rendering it with the shared renderer in `js/markdown.js` (also used by `article.html?slug=<slug>` and `scripts/build-article-index.js`, so feed and article pages match):
- Renders entries as collapsible items grouped by date, newest first
- Supports inline entries (no `file`) with `content` field
- Sanitizes HTML via DOMPurify
- Missing tags, duplicate titles, bad category, em dashes, and external links without `target="_blank" rel="noopener noreferrer"` are caught by `npm run validate:journal`; site-wide JSON/asset/index checks run under `npm run validate`

**Journal embeds:** include a YouTube iframe when a relevant video exists — prefer the primary/official upload, recent and informative. Short dispatches and link roundups are exempt; a forced embed is worse than none.

**Note:** `posts-loader.js` and `posts.json` are legacy. Do not add entries to `posts.json` unless specifically requested.

### 5. Evaluation Loop (required before publish)

Before a draft is reported ready — and again before committing on publish approval — score it against the rubric in `.opencode/command/new-journal.md` (step 9), citing evidence per criterion (unsupported scores count as 0):

- **Critical (double-weighted, must be full marks):** source fidelity (title, summary, and every fact trace to the fetched source, nothing invented); numbers/charts (exact indicator names, verified MoM/YoY, resolving deep links, no duplicate indicator links, Numbers = financials.html indicators only); brevity (≤200 words of prose, short lede, no padded watch lists, per the Length target in the command); gates & ordering (all validators run, new entry clean, pre-existing failures reported separately, latest at top of its block).
- **Also scored:** video (primary/official embed in the final position, or justified absence); structure/style (canonical body order, no repeated title heading in `.md`, no ABC/NBC/CBS/Fox references, Numbers = financials.html indicators only, Companies = 2+ bare tickers, no em dashes, external-link attributes, source link last); metadata (unique short punchy title with a non-reused, story-specific emoji prefix, canonical category, 1–5 kebab tags, accurate summary).

Score 0/1/2 per criterion (7 criteria, 4 critical double-weighted = 22 max points), normalize `sum / 22 * 100`. Publish-ready = ≥90 with all critical criteria full. Below threshold: fix the lowest-scoring defects, re-run affected gates, re-score — max 3 iterations, then return score + remaining defects instead of claiming ready.

## Financial Data Management

All economic indicators are centralized in `json/financials-data.json`.

**Most indicators are auto-fetched** by `.github/workflows/fetch-all.yml` (FRED, BLS, Census, Treasury, USDA, ADP, Polymarket/Kalshi, Manheim, NAR PHSI, NAHB HMI). Do not hand-edit values for automated sources; they are updated on release day and committed by CI. Only manually update indicators that are paywalled/delayed with no public source (e.g., Conference Board, ISM, S&P Global). See `AGENTS.md` for the full list and the `SOURCE_REGISTRY` in `scripts/fetch_other_indicators.py`.

### Structure

```json
{
  "lastUpdated": "2026-01-08T20:30:00Z",
  "indices": [
    {
      "category": "Business Indicators",
      "agency": "FRED",
      "name": "10-yr Treasury Yield",
      "lastUpdated": "2025-12-10T14:00:00Z",
      "releaseDay": 0,
      "url": "https://fred.stlouisfed.org/series/DGS10",
      "march": "4.28",
      "april": "4.28",
      "may": "4.42",
      ...
      "explanation": "..."
    }
  ]
}
```

### Adding or Updating Indicators

**Monthly data fields:**
- Use lowercase month names: `january`, `february`, ..., `december`
- Store as strings with units (e.g., "4.28" for percentages, "$5,200" for prices)
- Can include "M" or "K" suffixes for large numbers (e.g., "4.00M" for millions)

**Required fields:**
- `name` - Display name for charts
- `category` - One of: Business Indicators, Consumer Indicators, Commodities, Housing Market, Trade & Tariffs, Employment Indicators, Prediction Markets
- `agency` - Data source (FRED, BLS, Census, Zillow, Kalshi, etc.)
- `explanation` - 2-3 sentence description for tooltips
- `lastUpdated` - ISO 8601 timestamp of last data refresh
- Monthly data fields with values

**Optional fields:**
- `releaseDay` - Typical release day of month (0 = varies)
- `url` - Link to source data
- `bps_probabilities` - For prediction markets (basis point odds)
- `game_title`, `game_time_iso` - For sports markets

### Calculating Month-over-Month Percentages

When publishing posts with financial data, calculate and verify MoM changes:

**Formula**: `((Current - Previous) / Previous) × 100`

**Verification steps:**
1. Identify current and previous month values from `financials-data.json`
2. Calculate the difference: Current - Previous
3. Divide by previous value: Difference / Previous
4. Multiply by 100 to get percentage
5. Round to one decimal place
6. Always double-check using a calculator before publishing

**Example:**
- November value: 79.2
- December value: 71.8
- Difference: 79.2 - 71.8 = 7.4
- Percentage: (7.4 / 79.2) × 100 = 9.34% → rounds to **9.3%**

**Critical:** Arithmetic errors in financial posts damage credibility. Verify all calculations before publishing.

### Chart Types

Charts are automatically selected based on indicator type:
- **Line charts** - Most economic indicators (default)
- **Bar charts** - Prediction markets (when `bps_probabilities` present)
- **Trade deficit charts** - When indicator has `imports` and `exports` fields

### Calculating Month-over-Month Percentages

When publishing posts with financial data, calculate and verify MoM changes:

**Formula**: `((Current - Previous) / Previous) × 100`

**Verification steps:**
1. Identify current and previous month values from `financials-data.json`
2. Calculate the difference: Current - Previous
3. Divide by previous value: Difference / Previous
4. Multiply by 100 to get percentage
5. Round to one decimal place
6. Always double-check using a calculator before publishing

**Example:**
- November value: 79.2
- December value: 71.8
- Difference: 79.2 - 71.8 = 7.4
- Percentage: (7.4 / 79.2) × 100 = 9.34% → rounds to **9.3%**

**Critical:** Arithmetic errors in financial posts damage credibility. Verify all calculations before publishing.

### Embedding Charts in Posts

Use the chart syntax in markdown. The name must exactly match an indicator `name` in `json/financials-data.json` (the same names used by `financials.html?indicator=<Exact Name>` deep links; URL-encode spaces). Charts render on both `index.html` (journal feed) and the standalone `article.html?slug=<slug>` page:

```markdown
{{chart:Consumer Sentiment}}
```

The chart renderer will:
1. Replace the `{{chart:...}}` placeholder with an accessible chart container
2. Load Chart.js and `financials-data.json` when a chart is present
3. Render the indicator's available history, defaulting to the latest year of monthly or quarterly data

## Prediction Market Updates

### NFL Game Predictions

NFL prediction markets are stored in `json/financials-data.json` under the "Prediction Markets" category and displayed on `financials.html`.

**Typical workflow when updating NFL games:**

1. **Identify completed games:** Review current NFL games and check dates against current date
2. **Research new games:** 
   - Look up game date using web search if only teams are provided
   - Verify date is within 1-2 weeks (prediction markets only active for near-term games)
   - Primary source: Kalshi (https://kalshi.com/markets/kxnflgame)
   - Secondary source: Polymarket (https://polymarket.com/sports/nfl)

3. **Verify home/away format:**
   - Format is always `[AWAY_TEAM] @ [HOME_TEAM]`
   - The @ means "at" (away team visiting home team's stadium)
   - Example: "DAL @ LV" means Dallas visiting Las Vegas
   - Verify from market title and ESPN schedule

4. **Verify team abbreviations:**
   - Each team code maps to one team only (e.g., LV=Raiders NOT Texans)
   - Use consistent abbreviations throughout

5. **Verify odds from live markets (CRITICAL):**
   - Visit Kalshi market URL and record the "Yes" probability for each team
   - Cross-reference with Polymarket odds
   - Use odds exactly as they appear (e.g., "69¢" not "69%")
   - Do not use estimated or cached odds - verify immediately before updating

6. **Update JSON with template:**
   ```json
   {
     "category": "Prediction Markets",
     "agency": "Kalshi",
     "name": "[AWAY] @ [HOME]",
     "game_title": "[Away Full Name] @ [Home Full Name]",
     "game_time": "[Month Day, Year Time ET]",
     "game_time_iso": "[YYYY-MM-DDTHH:MM:SS-04:00]",
     "url": "[KALSHI_URL]",
     "polymarket_url": "[POLYMARKET_URL]",
     "[AWAY]_win_odds": "[ODDS]¢",
     "[HOME]_win_odds": "[ODDS]¢",
     "explanation": "NFL game prediction market showing the probability of the [Away] covering the spread against the [Home]. Odds reflect market expectations for game outcome based on team performance, injuries, and betting patterns."
   }
   ```

7. **Quality checks:**
   - Verify both URLs are functional and load correctly
   - Confirm odds match live market data
   - Verify game date is in future
   - Check home/away format is correct (AWAY @ HOME)
   - Verify team names in `game_title` match abbreviations in `name`
   - Validate JSON syntax is correct

**See `documentation/financial_fetch.md` for detailed NFL prediction update procedures.**

## Media Management

Media items are stored in `json/media.json` and displayed on `media.html`.

### Add Media Entry

```json
{
  "slug": "my-media-item",
  "title": "Media Title",
  "category": "music|film|book|podcast",
  "date": "2025-12-20",
  "link": "https://example.com",
  "image": "images/filename.webp"
}
```

**Slug format:** lowercase, hyphens, no spaces

**Image guidelines:**
- Use `.webp` format for modern browsers
- Store in `images/` directory
- Naming: `YYYY-MM-author-title.webp`

Posts can link to media items: `<a href="media.html#slug">link text</a>`

## Journal/Feed Management

Journal entries and posts are stored in `json/journal.json` and rendered on `index.html` (the journal feed). Create file-based entries with `scripts/publish.js` (§2), not by hand; `tags` and `preview` are synced into entries by `npm run generate:content`.

### Entry Types

**File-based entries** (markdown posts; shape written by `publish.js`, tags/preview synced later):
```json
{
  "date": "03/28/26",
  "entries": [
    {
      "title": "📉 Post Title",
      "file": "article/posts/2026-03-28-slug.md",
      "collapsed": true,
      "category": "economy",
      "subcategory": "indicators",
      "time": "2:00 PM",
      "tags": ["economy"],
      "preview": "Synced from frontmatter summary / first paragraph."
    }
  ]
}
```

**Inline entries** (short text):
```json
{
  "date": "03/25/26",
  "entries": [
    {
      "title": "📱 Short Observation",
      "content": "Brief text or HTML content here."
    }
  ]
}
```

**Multiple entries per date block:**
```json
{
  "date": "03/25/26",
  "entries": [
    { "title": "First item", "content": "..." },
    { "title": "Second item", "file": "article/posts/file.md", "collapsed": true }
  ]
}
```

## Common Workflow: Data Update Post

When publishing a data update (e.g., monthly economic indicators):

1. **Update `financials-data.json`:**
   - Check whether the indicator is automated (see `fetch-all.yml` / `SOURCE_REGISTRY`); if so, do not hand-edit the value - CI updates it on release day.
   - Otherwise: find indicator by name, update `lastUpdated`, add the new month value (match existing format), and update root-level `lastUpdated`.

2. **Create the post and journal entry together** with `scripts/publish.js` (see §2), passing `--chart "<Exact Indicator Name>"` for each chart (repeatable) and `--link`/`--video` as applicable; then replace the `Content here.` placeholder with context and analysis.
   - Embed chart with `{{chart:Indicator Name}}` (exact `name` from `financials-data.json`)
   - Link to `financials.html?indicator=<Exact Name>` (URL-encoded) if applicable

3. **Validate and regenerate:**
   - `publish.js` already runs `npm run validate`, `npm run validate:journal`, and `npm run generate:content`; also run `npm run test:deep-links`
   - Date blocks (`MM/DD/YY`), sorting, `collapsed`, tags/preview sync are handled by `publish.js` / `generate:content`

4. **Example:**
   ```markdown
   # Consumer Sentiment Surges in December
   
   <i data-lucide="chart-line"></i>
   
   Latest University of Michigan consumer sentiment data shows strong confidence recovery...
   
   {{chart:Consumer Sentiment}}
   
   The surge reflects...
   ```

## Performance Guidelines

**Critical:** All changes must preserve or improve site performance. The site is optimized for Core Web Vitals (LCP, CLS, INP).

### Performance Principles

1. **No blocking resources:**
   - Scripts use `defer` attribute
   - Non-critical CSS loads asynchronously
   - Lucide icons load on-demand via `requestIdleCallback`

2. **Image optimization:**
   - Use `.webp` format for all images
   - Implement lazy loading for non-LCP images
   - Use `loading="lazy"` and `decoding="async"` for off-screen images
   - Set explicit width/height attributes to prevent CLS

3. **CSS containment:**
   - Use `contain: layout style paint` for isolated components
   - Use `content-visibility: auto` for large off-screen sections
   - Set `contain-intrinsic-size` for reserved space

4. **Font loading:**
   - Use system fonts where possible
   - Preconnect to font CDNs
   - Use `font-display: swap` for web fonts

5. **JavaScript efficiency:**
   - Use passive event listeners for scroll/touch
   - Batch DOM updates with `requestAnimationFrame`
   - Use `requestIdleCallback` for non-critical tasks
   - Implement IndexedDB caching for API responses

- **Verify rendered output after any code change.** Prefer minimal, non-breaking edits; do not break existing links, data, or UI.

- **Adding new scripts:** Always use `defer` or load on-demand
- **Adding new CSS:** Consider if it can be deferred or loaded asynchronously
- **Adding new images:** Optimize to WebP, add dimensions, use lazy loading
- **Modifying layout:** Test for CLS (Cumulative Layout Shift)
- **Adding animations:** Respect `prefers-reduced-motion` media query

### Testing Performance

Before deploying changes:
1. Run `npm run validate` to check JSON validity
2. Test in Chrome DevTools Performance tab
3. Check Lighthouse scores (target: 90+ Performance)
4. Verify Core Web Vitals are not degraded

## Technical Notes

### Journal Feed (`index.html`)

- Loads entries from `json/journal.json` (generated feed index; tags canonical in markdown frontmatter, embedded by `npm run generate:content`)
- Groups entries by date, sorted newest first
- Fetches markdown files and renders via shared `js/markdown.js` (same renderer as `article.html`), sanitized with DOMPurify
- Supports collapsible entries (`collapsed: true`) and inline entries (`content`)
- Entry ids are the source file basename; `data-slug` holds the title slug so `/#<title-slug>` anchors resolve

### Legacy Posts Loader (`js/posts-loader.js`)

- Not loaded by any page. Do not use for new content.
- Previously loaded 8 posts initially, 10 at a time via "Load More"
- Used `json/posts.json` as data source

### Color Scheme

- Primary: `#2C5F5A` (teal)
- Accent: `#D4822A` (orange)
- Secondary: `#666` (gray)
- Support both light and dark modes via CSS variables

### CSS Classes for Content

- `.announcement-card` - Post card container
- `.card-expanded-content` - Full post content (hidden by default)
- `.card-title` - Post heading
- `.card-snippet` - Preview text
- `.chart-container` - Financial chart wrapper
- `.table-wrapper` - Responsive table wrapper

## File Locations

- **Posts (markdown):** `article/posts/*.md`
- **Journal index (generated):** `json/journal.json` - renders on `index.html` (the journal feed); write entries via `scripts/publish.js`, regenerate with `npm run generate:content`
- **Posts index (legacy):** `json/posts.json` - not wired to any page
- **Financial data:** `json/financials-data.json`
- **Media:** `json/media.json` + `images/`
- **Markdown renderer:** `js/markdown.js` - shared by `index.html`, `article.html`, and `scripts/build-article-index.js`; handles `{{chart:...}}` syntax
- **Article manifest:** `json/article-index.json` - generated by `npm run generate:content`; powers `article.html?slug=<slug>`
- **Posts loader (legacy):** `js/posts-loader.js` - not loaded by any page
- **HTML pages:** `index.html` (journal feed), `article.html`, `financials.html`, `media.html`, `one-pager.html`, etc.
- **Validation:** `npm run validate` (site/JSON/assets), `npm run validate:journal` (tags/videos/duplicate titles), `npm run test:deep-links`

## When to Use This Skill

- Creating new posts for Index, Media, Journal pages
- Updating monthly economic indicators
- Adding media posts
- Publishing news feed items
- Maintaining data freshness for the site
