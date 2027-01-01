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

Posts are stored as markdown files in `article/posts/` and rendered on `index.html` (which IS the journal feed; `journal.html` 301-redirects to `/`) via entries in `json/journal.json`. `json/journal.json` is a generated feed index: tags and `preview` are synced from the markdown frontmatter/body by `npm run generate:content`. The `json/posts.json` file and `js/posts-loader.js` are legacy and not wired to any active page - do not add entries there unless specifically requested.

**Fast path — “new journal <url> [<url> ...]”:** when the user types `new journal` plus one or more URLs (or runs the `/new-journal` command), follow `.agents/command/new-journal.md` end to end and stop in draft for the user’s “publish”.

That command is canonical for everything about creating a post: fetch rules, concurrent research, title/emoji/slugs, metadata limits, scaffold and journal insertion, body order, watch lists and chart embeds, link encoding, length, gate checks, reporting, and publish-on-approval commit scope. Do not maintain a second copy of those rules here - if this skill and the command ever disagree, the command wins and this section should be treated as stale.

Rendering notes (context only): `index.html` fetches each entry's `file` markdown and renders it with the shared renderer in `js/markdown.js` (also used by `article.html?slug=<slug>` and `scripts/build-article-index.js`, so feed and article pages match), sanitized via DOMPurify. Entries render as collapsible items grouped by date, newest first; inline entries use `content` instead of `file`.


## Financial Data Management

All economic indicators are centralized in `json/financials-data.json`.

**Most indicators are auto-fetched** by `.github/workflows/fetch-all.yml` and committed by CI - do not hand-edit automated values. Only manually update paywalled/delayed series with no public source. Full fetcher list: `AGENTS.md` and the `SOURCE_REGISTRY` in `scripts/fetch_other_indicators.py`.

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

### Embedding Charts in Posts

Chart syntax, indicator-name rules (the merged `financials-data.json` + `financials-prediction-markets.json` universe), deep-link encoding, and placement are canonical in `.agents/command/new-journal.md` (Watch lists and charts / Charts) - follow that section rather than restating it here. Charts render on both `index.html` and `article.html?slug=<slug>` via `js/chart-renderer.js`, which loads both data files and defaults to the latest year of monthly or quarterly history.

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

Journal entries and posts are stored in `json/journal.json` and rendered on `index.html` (the journal feed). Create file-based entries with the new-journal command (its Scaffold section), not by hand; `tags` and `preview` are synced into entries by `npm run generate:content`.

### Entry Types

Entry shapes (file-backed vs inline, date-block structure, newest-first ordering) are defined solely by `.agents/command/new-journal.md` (Scaffold section) - follow that section and do not hand-write entry JSON.

## Common Workflow: Data Update Post

When publishing a data update (e.g., monthly economic indicators):

1. **Update `financials-data.json`:**
   - Check whether the indicator is automated (see `fetch-all.yml` / `SOURCE_REGISTRY`); if so, do not hand-edit the value - CI updates it on release day.
   - Otherwise: find indicator by name, update `lastUpdated`, add the new month value (match existing format), and update root-level `lastUpdated`.

2. **Create, validate, and regenerate the post** by following `.agents/command/new-journal.md` end to end (its Scaffold and validation steps are canonical - including chart selection/encoding and the at-least-one-chart rule). Do not restate those steps here.

3. **Example:**
   ```markdown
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

Canonical path ownership (posts, journal index, financial data, media, markdown renderer, article manifest, HTML pages, validation commands) is documented in `AGENTS.md` (Development commands + Data model and page ownership) - follow that rather than restating paths here. One exception to be aware of: `json/posts.json` / `js/posts-loader.js` are legacy and not wired to any page.

## When to Use This Skill

- Creating new posts for Index, Media, Journal pages
- Updating monthly economic indicators
- Adding media posts
- Publishing news feed items
- Maintaining data freshness for the site
