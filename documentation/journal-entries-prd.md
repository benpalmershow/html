# Journal Entries PRD

## Purpose
Standardize the creation and publishing of journal entries on the Howdy, Stranger site.

## Structure
- Markdown files live in `article/posts/` named `YYYY-MM-DD-<slug>.md`.
- Each file has YAML frontmatter: `date`, `category`, `tags`.
- Body includes a YouTube video embed (required), prose, and a required "Numbers to watch" section linking to relevant indicators on `financials.html` (see below).
- Entry registered in `json/journal.json` with title, file, collapsed, category, subcategory, type, time.

### Numbers to watch (always required)

- Every journal entry must include a `### Numbers to watch:` section after the main prose and before any Sources links, with one bullet per indicator.
- Each bullet links to an existing indicator on the Numbers page (`financials.html`) using the exact indicator name from `json/financials-data.json`, URL-encoded: `[Indicator Name](financials.html?indicator=<exact%20name>)`.
- Pick the indicators most directly tied to the post subject (2-5 typical). Do not use hash-only links or a bare `financials.html` link when a specific indicator exists.
- Verify every linked name exists in `json/financials-data.json` before publishing. If no exact indicator covers the topic, link the closest related indicator (or its category via `financials.html?filter=<Category>`) rather than omitting the section.
- Example:

  ```markdown
  ### Numbers to watch:
  - [Median Home Price](financials.html?indicator=Median%20Home%20Price)
  - [CPI](financials.html?indicator=CPI)
  ```

## Workflow
1. Create markdown post, including the required "Numbers to watch" section with `financials.html?indicator=` links to existing indicators.
2. Add entry to `json/journal.json`.
3. Run `npm run generate:content` then `npm run validate`, and confirm every "Numbers to watch" link resolves to an indicator that exists in `json/financials-data.json`.

## Video sources
- YouTube is preferred but not required. Non-YouTube sources (Vimeo, direct MP4, etc.) are acceptable when no recent relevant YouTube video exists.
- Embed convention may need adjustment for non-YouTube iframes.
- Tags canonical in frontmatter; synced to `json/journal-tags.json`.
- Categories: economy, policy, trade, society, dispatches.# Video Fetcher PRD

## Goal

Automatically select and embed a suitable YouTube video for each new journal
post (`article/posts/*.md`), satisfying the AGENTS.md rule that every journal
entry include a YouTube `<iframe>` embed. The two primary selection goals
are **recency** (prefer the newest relevant footage) and **relevance** (the
video must be about this post's actual subject). Source identity is not a
criterion — any channel is acceptable if the video passes the gates.

## Current state

- Embed convention: a single `<iframe>` placed immediately after the YAML
  frontmatter (before the first paragraph) in each post markdown file:

  ```html
  <iframe width="560" height="315" src="https://www.youtube.com/embed/<ID>" title="YouTube video" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
  ```

- `js/markdown.js` `videoEmbedUrl()` converts any YouTube URL form (`watch`,
  `youtu.be`, `shorts`, `live`, `embed`) into `/embed/<ID>` and adds
  `enablejsapi`/`origin` params client-side.
- `scripts/validate-site.js` warns when the same video ID appears in both
  `json/journal.json` and `json/media.json` (and duplicate IDs within a file).
- `scripts/validate-journal.py` checks for an iframe only on inline `content`
  entries; file-backed posts are not checked for a video. This is a gap the
  fetcher work should close.
- No YouTube API key is used. All discovery and verification must work
  keyless; the Data API v3 is out of scope.

## Selection criteria

Hard gates (candidate rejected if any fail):

- **Embeddability** — `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=<ID>&format=json`
  must return HTTP 200 with a `title` and `author_name`. A 400/401/404 means
  embedding is disabled, the video is private/deleted, or it is age/members
  restricted. This is the authoritative keyless check; a video that passes
  oEmbed embeds on the site.
- **Deep metadata** — parse `ytInitialPlayerResponse` from the watch page
  for `lengthSeconds` (duration), `publishDate`, `channelId`,
  `isLiveContent`, and the `availability` reason. This replaces fragile
  per-field scraping and supplies the data the ranking criteria need.
- **Availability** — the watch page must return 200 and the video must not
  be a private, deleted, or members-only upload.
- **Language** — English.
- **Not a premiere** — reject upcoming premieres and videos whose
  `availability` is not playable.
- **Dedup** — the video ID must not already appear in any
  `article/posts/*.md`, `json/journal.json`, or `json/media.json`
  (`validate-site.js` already warns on cross-file duplicates).

Primary ranking criteria:

- **Relevance** — the dominant criterion. Token/entity overlap between the
  video title, description, and channel name versus the post title, tags,
  bill numbers, company names, and people. Reject reaction videos,
  commentary explainers, compilations, and same-title-different-event
  collisions unless they are clearly the best available. Prefer the video
  that is actually about the event the post covers over videos that merely
  share keywords.
- **Recency** — for news posts prefer uploads within ~30 days of the post
  date, scored with exponential decay (half-life ~14 days) rather than a
  hard cutoff so candidates near the boundary rank smoothly. For
  fast-moving topics reject anything older than ~2 years unless it is the
  canonical primary recording (the original announcement/hearing).
  Evergreen or historical posts may use older definitive footage; recency
  then yields to relevance.

Secondary ranking criteria:

- **Duration** — prefer <= 15 minutes; allow up to ~60 minutes when the
  proceeding or event itself is the content; reject > 2 hours and Shorts
  unless nothing else qualifies.
- **Format** — prefer the original event recording or official statement
  over edits, "top 10" lists, and reuploads when an official version of the
  same footage exists. Detect reuploads by comparing `channelId` against
  known official channels; when duplicates of the same footage exist, keep
  only the best-ranked one.
- **Channel authority** — tiebreaker only: prefer verified institutional or
  first-party channels over random reuploads when two videos are otherwise
  equal. Never used to override relevance or recency.

Staged relaxation: if no candidate clears the relevance floor, re-run
scoring with constraints relaxed in labeled stages — (1) widen the recency
window, (2) allow older footage, (3) allow commentary/explainer formats —
and tag each surviving candidate with the stage that admitted it so the
author can see how much the pick was compromised.

Known limitation: oEmbed does not expose geo-restrictions or region blocks.
Candidates that pass all gates but fail to play for some viewers are an
accepted residual risk; re-check with `--check-embeds` (below) if a post
reports a broken embed.

## Discovery (keyless)

No source restrictions apply; search broadly and let scoring decide. All
backends run in parallel and their candidate pools are merged before
gating:

1. **YouTube search HTML with filters** —
   `https://www.youtube.com/results?search_query=...&sp=...` parsed from
   `ytInitialData`. Use the keyless `sp` params to pre-filter by upload date,
   duration, and feature (exclude Shorts) before scoring. Brittle (consent
   walls, markup changes) but usable since no key is required.
2. **DuckDuckGo HTML** — `https://html.duckduckgo.com/html/?q=site:youtube.com+<query>`
   (or `lite.duckduckgo.com`) returns watch URLs without an API key. Issue
   date-scoped variants (`after:YYYY-MM-DD`) for news posts.
3. **Query expansion** — generate multiple queries per post: title keywords,
   each named entity (bill number, company, person, agency) scoped with
   `site:youtube.com`, and a `"<entity>" news` variant. Merge and dedupe
   video IDs across all queries.
4. **Sources-section mining** — parse the URLs in the post's `## Sources`
   list, fetch each article, and extract any YouTube iframe/embed it
   contains. A video embedded on the cited article is a high-precision
   candidate because it is the outlet's own chosen footage for the story.
5. **Google News video tab** — `news.google.com/search?q=...&hl=en-US&gl=US&ceid=US:en`
   surfaces recent video results without an API key; useful for very recent
   events where YouTube search indexing lags.
6. **Known-channel search** — when the post names an entity with an
   identifiable official channel, also fetch that channel's `/search` or
   `/videos` page and match titles locally.
7. **Wikipedia** — fetch the article via the REST API and scan for YouTube
   links in the body/external links.

## Script spec: `scripts/fetch_video.py`

```
python3 scripts/fetch_video.py <post.md> [--candidates N] [--json out.json]
python3 scripts/fetch_video.py <post.md> --video-id <ID> --apply
python3 scripts/fetch_video.py --check-embeds            # audit existing embeds
python3 scripts/fetch_video.py <post.md> --check-embeds  # audit + suggest for one post
```

Flow (no `--video-id`):

1. Parse the post markdown: title (first heading or journal title), tags,
   first paragraph, and named entities (bill numbers, companies, people,
   agencies).
2. Build query set: `site:youtube.com` queries from title keywords plus
   entity-scoped queries (bill number, company, person names).
3. Collect up to `--candidates` (default 10) unique video IDs across search
   backends; dedupe against existing IDs in posts/journal/media.
4. For each candidate run the hard gates (oEmbed, deep watch-page metadata,
   language) then score: relevance first, recency (decay-weighted) second,
   duration/format/channel-authority as tiebreakers. Apply staged relaxation
   if the relevance floor is not met.
5. Print a ranked table: rank, video ID, title, channel, duration, publish
   date, score, relaxation stage (if any), and rejection reasons for dropped
   candidates. Cache all oEmbed/metadata responses (see Caching) so re-runs
   and audits do not re-hit YouTube.
6. Exit non-zero if no candidate passes; the author embeds manually or
   omits. Never guess an ID.

Flow (`--video-id <ID> --apply`):

1. Re-run all hard gates on the chosen ID; abort if any fail.
2. Insert the standard iframe block immediately after the frontmatter
   closing `---`, before the first content line, separated by blank lines.
   Preserve `title="YouTube video"` and all other attributes exactly as
   existing posts use.
3. If the file already contains an iframe, replace it only with `--replace`;
   otherwise refuse (one embed per post).

`--check-embeds` mode:

- Scan all `article/posts/*.md`, `json/journal.json`, and `json/media.json`
  for YouTube IDs, run the oEmbed gate on each, and report IDs that have
  since become non-embeddable.
- For each dead embed, run the normal discovery + scoring flow against the
  owning post and print the top replacement candidate(s). `--apply-fixes`
  (explicit flag, off by default) inserts the best replacement using the
  same one-embed-per-post rules; without it the mode is report-only and
  never auto-edits.

## Caching

- Cache oEmbed responses and `ytInitialPlayerResponse` metadata in a local
  JSON cache (e.g. `json/.video-fetch-cache.json` or a gitignored
  `.cache/` file) keyed by video ID, with a TTL (~7 days for metadata, ~24h
  for oEmbed status since embeddability can change).
- Cached negative results (non-embeddable IDs) are retained so repeat runs
  and audits do not re-probe known-dead videos; `--check-embeds` bypasses
  the oEmbed cache to catch status changes.

## Validation updates

- Extend `scripts/validate-journal.py` so file-backed entries are checked:
  resolve `entry['file']` and require an `<iframe` or YouTube embed URL in
  the markdown. Keep it a warning (matching current severity) initially.
- `npm run validate` and `npm run validate:journal` must pass after any
  `--apply` insertion.

## Manual workflow

1. Write the post markdown without an iframe.
2. `python3 scripts/fetch_video.py article/posts/<file>.md` and review the
   ranked candidates.
3. Re-run with `--video-id <chosen ID> --apply`.
4. `npm run generate:content`, `npm run validate`, `npm run validate:journal`.
5. If the top candidate is wrong for editorial reasons, pick a lower-ranked
   one or embed manually; the tool proposes, it does not decide.

## Reliability requirements

- Fail closed: network errors, oEmbed failures, or ambiguous relevance all
  result in no embed, never a guessed video.
- One embed per post; `--apply` is idempotent and refuses to double-insert.
- Only the target file is modified; no changes to journal.json, media.json,
  or other posts.
- No API keys of any kind; rate-limit politely (`fetch_utils.py`-style
  backoff) and honor the response cache.
- `--check-embeds` is report-only unless `--apply-fixes` is passed
  explicitly.
- Candidate output always includes rejection reasons and relaxation stage
  so a human can audit why a plausible-looking video was dropped or
  admitted.

## Acceptance criteria

- Given a new post, the tool produces a ranked candidate list ordered by
  relevance then recency, and can insert a verified-embeddable iframe in the
  exact existing format.
- No embedded video is embedding-disabled, private, non-English, or a
  duplicate of an existing site video.
- Source channel is never used as a reject criterion; a broadcast or
  commentary video that is the most relevant and recent upload may be
  selected.
- Candidates admitted via staged relaxation are labeled with their stage,
  and repeat runs serve cached oEmbed/metadata responses.
- `--check-embeds` correctly flags at least one synthetic non-embeddable ID
  and reports clean on the current corpus; `--apply-fixes` replaces a dead
  embed only when explicitly passed.
- `npm run validate` and `npm run validate:journal` pass after insertion.
