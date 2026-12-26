---
description: Draft a journal post from a link — fetch source, embed video, add Numbers charts, validate, stop for your publish; also triggered by typing ‘new journal <link>’
agent: build
subagent: true
---

Draft a new journal post from this link / brief: $ARGUMENTS

If no URL is given, ask for one and stop.

**Execution mode:** You run as a background subagent (`subagent: true`); this session persists across resumes. Keep partial work resumable (files on disk, no half-edited JSON) and end any stopped run with a clear report of what is done vs pending, so the parent session can resume you (`sessionID` follow-up) instead of restarting.

**Outputs:** creates `article/posts/<slug>.md` and a `journal.json` entry (today's date block, newest-first within the day), then regenerates `json/article-index.json`, RSS, and sitemaps via `npm run generate:content`.

**Pre-flight:** confirm the source URL is reachable, the working title is not a duplicate (step 2), and any chart indicator names exist verbatim in `json/financials-data.json` (`indices[].name`) before scaffolding.

**Example** (illustrative only):

```
new journal https://example.com/article --tags inflation,rates
```

## Workflow

1. **Fetch the source.** Read the link and base every fact on it (no invented figures, quotes, or dates). Follow `AGENTS.md` (Content and automation flows) and the `howdy-stranger-content` skill — this command only adds the steps below.
2. **Check for duplicates.** Search `json/journal.json` titles and `article/posts/*.md` frontmatter titles for the working title; if it duplicates an existing post, stop and say so.
3. **Derive metadata.** Title (with emoji prefix for `journal.json`), canonical category (`economy`, `policy`, `trade`, `society`, `dispatches`), 1–5 kebab-case tags (publish.js truncates beyond 5), one-line `summary`, and a lucide icon name.
4. **Video.** If the link itself is a YouTube/Vimeo URL, embed it. Otherwise search the web for the primary/official YouTube upload (recent and informative) and embed that; skip only for short dispatches/link roundups. Use the standard iframe (`width="560" height="315"`, real video title, `referrerpolicy="strict-origin-when-cross-origin"`, `allowfullscreen`).
5. **Charts.** Match the story to exact indicator `name` values in `json/financials-data.json` (`indices[].name`). For each genuine match, plan a `{{chart:<Exact Name>}}` embed plus a `financials.html?indicator=<Exact Name>` deep link, and verify any numbers (MoM/YoY) against the JSON values with the formula in the skill. Never invent an indicator name. If the video, chart, or category pick is ambiguous, stop before writing any files and return the proposed picks as your result; the parent session relays them to the user and resumes this session with the confirmed choices. Never guess silently on an ambiguous pick.
6. **Scaffold with the fixed publisher** (creates the `.md` and the `journal.json` entry, syncs tags). On a resumed session where the draft `.md`/entry already exist, skip scaffolding and continue with the existing files (idempotent resume — `publish.js` refuses to overwrite):

   ```bash
   node scripts/publish.js "<Emoji Title>" \
     --category <category> --tags <a,b,c> \
     --summary "<one line>" --icon <lucide-name> \
     --link "<source url>" --video "<youtube url or id>" --video-title "<video title>" \
     --chart "<Exact Indicator Name>" [--chart "<Another>"]
   ```

   If the target `.md` already exists, `publish.js` exits non-zero; in that case skip scaffolding and continue editing the existing file.

7. **Replace the `Content here.` placeholder** in the generated `.md` with the finished post: short lede paragraph first, chart embeds next to the claims they support, `### Numbers to watch:` / `### Companies to watch:` sections when relevant (tickers linked to `https://www.perplexity.ai/finance/<TICKER>`), no em dashes in prose, source link last.
8. **Validate.** `publish.js` already runs `npm run validate`, `npm run validate:journal`, and `npm run generate:content`; also run `npm run test:deep-links`. Fix any failures in the generated files (bad chart name, missing tag, em dash, link attributes) and re-run until clean, then re-run `npm run generate:content` if you edited frontmatter. Note: `publish.js` stops before generation if validation exits non-zero; if the only errors pre-date this post (the new entry’s title appears nowhere in the error list), run `npm run generate:content` and `npm run test:deep-links` yourself and report the pre-existing failure separately — never claim validation passed. Also confirm ordering: entries are latest at top — the new entry sits at the top of its date block (newest first; within the day, latest time first) and date blocks remain descending. Fix only the new entry’s placement if needed; never reorder historical entries (most have no recorded time). If a failure in the generated files cannot be fixed in this run, stop with a partial report (step 10 format, validation marked incomplete) so the parent can resume this session.
9. **Evaluation loop — required before reporting ready.** Score the draft against this rubric, citing evidence (file/line, command output, JSON value) for every score; unsupported scores count as 0:
   - **Source fidelity (critical):** every fact, quote, and figure traces to the fetched source; nothing invented.
   - **Numbers & charts (critical):** indicator names exact vs `financials-data.json`; MoM/YoY verified against JSON values; deep links encoded and resolving.
   - **Video:** primary/official upload with correct embed URL/title, or absence justified (short dispatch/link roundup).
   - **Structure & style:** short lede first; `### Numbers to watch:` / `### Companies to watch:` when relevant; no em dashes; external links carry `target="_blank" rel="noopener noreferrer"`; source link last.
   - **Metadata:** unique emoji-prefixed title; canonical category; 1–5 kebab-case tags; accurate one-line summary; lucide icon.
   - **Gates & ordering (critical):** `validate`, `validate:journal` (new entry clean), `test:deep-links`, `generate:content` all run; new entry latest at top.

   Score each criterion 0/1/2 (fail/partial/pass), critical criteria count double, normalize to /100. **Publish-ready = ≥90/100 with every critical criterion at full marks.** If below: fix the lowest-scoring defects, re-run the affected gates, and re-score — up to 3 iterations. If still below, stop and return the score with remaining defects (step 10 format); never report ready below threshold. On a resumed “publish approved”, re-run this evaluation first and loop again if the score dropped.

**Notes:**
- Em-dash rule applies to prose only; code/URLs may contain hyphens.
- Tags are normalized to lowercase kebab-case and capped at 5 by `publish.js`.
- Chart names must match `indices[].name` exactly, including spaces and capitalization.

10. **Stop for review (draft mode) and return a structured report:** created `.md` path; journal entry (date block, time, tags); embedded video (title + URL, or “none — short dispatch/link roundup”); charts embedded (exact indicator names); validation results per gate (exit codes, pre-existing failures called out separately, never claimed as passed); ordering check result; **final evaluation score + iterations used**; assumptions made. Do not commit, push, or deploy. The parent session relays your report and may resume this session with confirmed picks (step 5), corrections, or “publish approved” — then re-run step 9 and, only if still publish-ready, commit the draft’s files and generated outputs (still no push/deploy unless asked).