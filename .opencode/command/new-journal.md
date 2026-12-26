---
description: Draft a journal post from a link — video embed, Numbers charts, validation
---

Draft a new journal post from this link / brief: $ARGUMENTS

If no URL is given, ask for one and stop.

## Workflow

1. **Fetch the source.** Read the link and base every fact on it (no invented figures, quotes, or dates). Follow `AGENTS.md` (Content and automation flows) and the `howdy-stranger-content` skill — this command only adds the steps below.
2. **Check for duplicates.** Search `json/journal.json` titles and `article/posts/*.md` frontmatter titles for the working title; if it duplicates an existing post, stop and say so.
3. **Derive metadata.** Title (with emoji prefix for `journal.json`), canonical category (`economy`, `policy`, `trade`, `society`, `dispatches`), 1–6 kebab-case tags, one-line `summary`, and a lucide icon name.
4. **Video.** If the link itself is a YouTube/Vimeo URL, embed it. Otherwise search the web for the primary/official YouTube upload (recent and informative) and embed that; skip only for short dispatches/link roundups. Use the standard iframe (`width="560" height="315"`, real video title, `referrerpolicy="strict-origin-when-cross-origin"`, `allowfullscreen`).
5. **Charts.** Match the story to exact indicator `name` values in `json/financials-data.json` (`indices[].name`). For each genuine match, plan a `{{chart:<Exact Name>}}` embed plus a `financials.html?indicator=<Exact Name>` deep link, and verify any numbers (MoM/YoY) against the JSON values with the formula in the skill. Never invent an indicator name. If the video, chart, or category pick is ambiguous, show the picks and wait for confirmation before writing.
6. **Scaffold with the fixed publisher** (creates the `.md` and the `journal.json` entry, syncs tags):

   ```bash
   node scripts/publish.js "<Emoji Title>" \
     --category <category> --tags <a,b,c> \
     --summary "<one line>" --icon <lucide-name> \
     --link "<source url>" --video "<youtube url or id>" --video-title "<video title>" \
     --chart "<Exact Indicator Name>" [--chart "<Another>"]
   ```

7. **Replace the `Content here.` placeholder** in the generated `.md` with the finished post: short lede paragraph first, chart embeds next to the claims they support, `### Numbers to watch:` / `### Companies to watch:` sections when relevant (tickers linked to `https://www.perplexity.ai/finance/<TICKER>`), no em dashes in prose, source link last.
8. **Validate.** `publish.js` already runs `npm run validate`, `npm run validate:journal`, and `npm run generate:content`; also run `npm run test:deep-links`. Fix any failures in the generated files (bad chart name, missing tag, em dash, link attributes) and re-run until clean, then re-run `npm run generate:content` if you edited frontmatter. Note: `publish.js` stops before generation if validation exits non-zero; if the only errors pre-date this post (the new entry’s title appears nowhere in the error list), run `npm run generate:content` and `npm run test:deep-links` yourself and report the pre-existing failure separately — never claim validation passed.
9. **Stop for review (draft mode).** Report the created `.md` path, journal entry, embedded video, charts used, and validation results. Do not commit, push, or deploy — the user says “publish” when ready.
