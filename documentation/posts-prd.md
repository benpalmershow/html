# Posts Product Requirements Document

## Overview

All future routine publishing starts in `json/journal.json`. The journal is now the primary feed for short commentary, links, reactions, and compact updates.

Standalone pages remain available for longer treatments, but they are secondary. When a topic needs more than a short journal entry, publish the longform page in `article/` and link to it from the relevant journal entry.

**Core principles:** journal first, concise by default, link outward only when length or structure requires it.

---

## Default Publishing Workflow

1. Add the new item to the newest date block in `json/journal.json` **at the top of the file** (newest first), or create a new top level date block at the beginning if needed.
2. Write the entry as a compact journal note with a `title` and optional `content`.
3. If the topic needs a full treatment, create a dedicated page in `article/` and link to it from the journal entry.
4. Do not create a new `article/posts/` card or `json/posts.json` entry unless explicitly requested for a homepage card or legacy compatibility.

---

## Journal Entry Requirements

Journal entries are stored in `json/journal.json` as a JSON array sorted by date descending (newest first at the top of the file):

```json
[
  {
    "date": "MM/DD/YY",
    "entries": [
      {
        "title": "📰 Title Here",
        "content": "Short commentary with optional <a href='article/example.html' target='_blank' rel='noopener noreferrer'>link</a>.",
        "category": "society",
        "subcategory": "digital-life",
        "tags": ["screentime", "parenting"],
        "type": "note",
        "time": "8:30 AM"
      }
    ]
  }
]
```

### Required elements

All journal entries must be backed by a markdown file via the `file` field. Inline-only entries (content without `file`) are deprecated; create the markdown file first, then reference it.


1. `date` in `MM/DD/YY` format at the group level
2. `title` for every entry (include emoji prefix)
3. `category` - One of the 5 canonical pillars: `economy`, `policy`, `trade`, `society`, `dispatches`
4. `subcategory` - Focused sub-topic (e.g., `tariffs`, `housing`, `indicators`, `markets`, `fiscal`, `digital-life`, `personal`, `verse`)
5. `tags` - Array of lowercase kebab-case semantic tags (e.g., `["tariffs", "manufacturing"]`), maximum 5
6. `type` - Content format: `note` (short inline text), `essay` (markdown file), `data` (chart/indicator/odds), `curation` (link/rec), `dispatch` (dispatch), `verse` (poetry)
7. Optional `time` in `h:mm AM/PM` format (e.g., `8:30 AM`) for ordering entries within a day
8. Optional `content` for body copy, links, or context (or `file` for markdown essays)
9. Valid HTML for any inline links
10. Array sorted newest-first (newest date block at top of file)

### Tags live in markdown for file-backed entries

For entries with a `file`, the markdown frontmatter is the source of truth for `tags`:

```markdown
---
date: 2026-11-15T12:00:00Z
category: policy
tags: ["housing", "regulation"]
---
```

`npm run generate:content` writes those tags to `json/journal-tags.json` and removes any duplicated `tags` from file-backed entries in `json/journal.json`. Do not store file-backed tags in `json/journal.json`; edit the markdown and regenerate.

### File-backed entries (markdown)

For entries backed by a markdown file (longer notes, essays, dispatches):
- `journal.json` owns the display `title` (with emoji). Do **not** repeat that title as the first `#`/`###` heading inside the markdown file, because `journal.html` renders the JSON title as the entry header and also renders the fetched markdown body. Duplicating the title shows it twice.
- The markdown file should start with YAML frontmatter (optional but preferred for articles) followed directly by the body content; the article page/index derive metadata from frontmatter when present.
- Keep `file` paths relative to site root (e.g., `article/posts/YYYY-MM-DD-slug.md`).

```json
{
  "date": "11/09/26",
  "entries": [
    {
      "title": "🥚 The Biggest Egg",
      "category": "society",
      "tags": ["ai", "agents", "automation", "food", "culture"],
      "type": "note",
      "file": "article/posts/2026-11-09-the-biggest-egg.md",
      "collapsed": true
    }
  ]
}
```

### Formatting standards

- Keep entries concise. One or two short paragraphs is the default.
- HTML is allowed in `title` and `content`, but keep it simple.
- External links must use `target='_blank'` and `rel='noopener noreferrer'`.
- Internal links should point directly to the relevant page such as `article.html?slug=<slug>`, `media.html#slug`, `financials.html?filter=Category`, or `financials.html?indicator=<exact indicator name>`.
- Emojis are acceptable in journal titles because the journal feed already uses them extensively.
- No em dashes in prose. Use a hyphen with spaces instead.

### YouTube video requirements

Every journal entry should include a YouTube video embed that is:

1. **Recent** — published within the last 7 days (ideally same day as the data release)
2. **Applicable** — directly covers the specific indicator, survey, or event being discussed
3. **Relevant** — from an authoritative source (Fed, major financial news, official agency channels)
4. **Informative** — adds context, explanation, or visual analysis beyond the written summary
5. **Specific** — not a generic channel trailer or unrelated content; must match the entry's topic

Preferred sources (in order):
- Federal Reserve / regional Fed banks official channels
- Bloomberg, CNBC, Fox Business, Reuters, WSJ, Axios financial desks
- New York Fed, Cleveland Fed, Atlanta Fed, St. Louis Fed video explainers
- Official agency channels (BLS, BEA, Census, EIA, USDA, Treasury)
- Major economics commentators with verifiable credentials

Avoid: random/old videos, generic explainers from years ago, shorts unrelated to the specific data release, non-authoritative channels.

Embed format:
```html
<iframe width="560" height="315" src="https://www.youtube.com/embed/VIDEO_ID" title="Descriptive title" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>

<br><br>
```

---

## When To Create A Longer Page

Create a dedicated page in `article/` when the item needs any of the following:

- Multiple paragraphs of argument or reporting
- Supporting images, charts, or embeds
- A durable URL that should stand on its own
- A topic likely to be linked or referenced later

In those cases, the journal entry becomes the distribution layer and the article page holds the full treatment.

Example:

```json
{
  "title": "🛸 <a href='/article.html?slug=military-drones'>Military Drones</a>",
  "content": "Updated comparison of reusable UAVs, loitering munitions, and one-way attack drones through the lens of cost exchange and production scale."
}
```

---

## Legacy Post System

`article/posts/` and `json/posts.json` still exist on the site, but they are no longer the default workflow for new content. Treat them as legacy or special purpose surfaces unless a task specifically calls for a homepage post card or a backwards-compatible post entry.

**RSS:** `npm run generate:content` writes `json/article-index.json` from every `article/**/*.md` and then builds `news-feed.xml`, `news-sitemap.xml`, and `sitemap.xml`. Every feed and sitemap URL points at `article.html?slug=<slug>`, the single page that renders any article. It reads `article/` and `json/journal.json`; it does not read `json/posts.json`.

---

## Publishing Checklist

- [ ] Entry added to the **top** of `json/journal.json` (newest first)
- [ ] `title` is present and reads cleanly in the feed (with emoji prefix)
- [ ] `content` is concise and valid HTML if used
- [ ] Internal or external links point to the right destination
- [ ] External links include `target='_blank'` and `rel='noopener noreferrer'`
- [ ] No em dashes in prose
- [ ] Longer page created in `article/` only if the topic genuinely needs it

---

## Common Pitfalls

- Adding new routine content to `article/posts/` instead of `json/journal.json`
- Duplicating the display title inside a file-backed markdown entry (put the emoji title only in `journal.json`; `journal.html` renders the JSON title and the markdown body)
- Forgetting to create a new date block when publishing on a new day
- Invalid inline HTML in `title` or `content`
- Missing `rel='noopener noreferrer'` on external links
- Turning a short journal item into a standalone page when a linkable note would do

---

## Performance Guidelines

**Critical:** All content changes must preserve or improve site performance. The site is optimized for Core Web Vitals (LCP, CLS, INP).

### Performance Impact of Content Changes

When adding posts or journal entries:

1. **Image optimization:**
   - Use `.webp` format for all images in posts
   - Add explicit `width` and `height` attributes to prevent CLS
   - Use `loading="lazy"` for images below the fold
   - Use `decoding="async"` for non-critical images

2. **Chart embedding:**
   - Charts load on-demand via IntersectionObserver (visible on scroll)
   - Chart.js loads lazily only when needed
   - No performance impact from unused chart placeholders

3. **File size considerations:**
   - Keep markdown posts concise (under 150 words for journal entries)
   - Long-form pages should be in `article/` with proper structure
   - Avoid embedding large media files directly

When modifying content:
- Test page load performance after adding new posts
- Verify LCP (Largest Contentful Paint) is not degraded
- Check CLS (Cumulative Layout Shift) remains low
- Ensure INP (Interaction to Next Paint) stays under 200ms

### Testing Performance

Before publishing content changes:
1. Run `npm run validate` to check JSON validity
2. Test page load in Chrome DevTools Performance tab
3. Check Lighthouse scores (target: 90+ Performance)
4. Verify Core Web Vitals are not degraded
