---
description: Draft a journal post from a link — fetch source, embed video, add Numbers charts, validate, stop for your publish; also triggered by typing ‘new journal <link>’
agent: build
subagent: true
---

Draft a new journal post from this link / brief: $ARGUMENTS

If no URL is given, ask for one and stop.

**Execution mode:** You run as a background subagent (`subagent: true`); this session persists across resumes. Keep partial work resumable (files on disk, no half-edited JSON) and end any stopped run with a clear report of what is done vs pending, so the parent session can resume you (`sessionID` follow-up) instead of restarting.

**Outputs:** creates `article/posts/<slug>.md` and a `journal.json` entry (today's date block, newest-first within the day), then regenerates `json/article-index.json`, `json/journal-search.json`, `news-feed.xml`, `news-feed.html`, `news-sitemap.xml`, and `sitemap.xml` via `npm run generate:content`.

**Length target:** entries are short. Aim for 100-180 words of prose, with a hard cap of 200 words (counted on the finished `.md` excluding frontmatter, iframe markup, `{{chart:...}}` embeds, headings, watch-list bullets, and the source link). Write a one- or two-sentence lede plus at most two brief supporting paragraphs. Leave out long background, exhaustive recaps, and stacked secondary figures; limit any `### Numbers to watch:` / `### Companies to watch:` list to 2-3 bullets each, or omit the section if it would be padding.

**Watch lists:** `### Numbers to watch:` is for indicators tracked on `financials.html` only, using exact `indices[].name` values from `json/financials-data.json` and linking each to `financials.html?indicator=<URL-encoded exact name>`. Put no source-only figures, one-off statistics, or non-indicator metrics in that section; if a figure from the source is worth keeping, put it briefly in the prose. If no exact indicator matches the story, omit `### Numbers to watch:` entirely. `### Companies to watch:` is just bare tickers, 2 or more, each formatted `[TICKER](https://www.perplexity.ai/finance/<TICKER>)` with no descriptions, notes, or private companies; omit the section if fewer than 2 relevant public tickers apply.

**No redundancies:** each indicator gets exactly one `{{chart:<Exact Name>}}` embed and one `financials.html?indicator=` deep link. Put that deep link in `### Numbers to watch:` and delete the `publish.js`-scaffolded `[View <Name> indicator](financials.html?indicator=...)` lines; never link the same indicator in both places. Do not repeat the title as a heading in `.md`, and do not restate a key figure in both the prose and a watch-list bullet.

**Titles:** short and punchy beats descriptive. Aim for 2-4 words with no colon or explanatory subtitle (for example, `Christmas Decree`, not `Russia's 2027 Conscription Decree: Translation and Summary`). Keep the emoji prefix in `journal.json` as required by the validator.

**Emojis:** pick a single emoji that fits the specific story, not a generic catch-all (avoid defaults like 📊, 📜, 📷, 📰, 📈), and never reuse one already used in `json/journal.json` titles. Check existing titles for the chosen emoji before scaffolding (for example, `grep -F '<EMOJI>' json/journal.json`); if it is taken, choose a narrower alternative. Keep the evidence for that check for the step 10 report.

**Ambiguity gate:** if the video, chart, or category pick is ambiguous (multiple plausible official uploads, more than one genuine indicator match, or an unclear category), stop before writing any files and return the proposed picks as your result; the parent session relays them to the user and resumes this session with the confirmed choices. Never guess silently on an ambiguous pick.

**Source references:** do not reference ABC, NBC, CBS, or Fox, including local affiliates such as ABC7, in prose or links. Use the source and other primary or independent outlets instead. The final link is the exact URL passed to `--link`; avoid inline network-attribution links.

**Body order:** canonical order in the `.md` is frontmatter, short lede paragraph, at most two brief supporting paragraphs with chart embeds next to the claims they support, optional `### Numbers to watch:` / `### Companies to watch:` sections, source link, and finally the optional video iframe as the last element (`publish.js` places the iframe above the body; move it to the end). The source link is the last link; the video iframe, when present, is the final element in the file.

**No title header in `.md`:** `scripts/publish.js` scaffolds a `### <i data-lucide=... class='post-icon'></i> **<title>**` heading above `Content here.`; delete that heading along with the placeholder and the scaffolded `[View ... indicator]` lines. The journal feed (`index.html`) and `article.html?slug=` already render the title from `journal.json` / `article-index.json`, so repeating it in the markdown body is a duplicate. Only section headings like `### Numbers to watch:` and `### Companies to watch:` belong in the body.

**Pre-flight:** confirm the source URL is reachable, the working title is not a duplicate (step 2), the chosen emoji prefix is unused in `json/journal.json` titles, and any chart indicator names exist verbatim in `json/financials-data.json` (`indices[].name`) before scaffolding.

**Example** (illustrative only):

```
new journal https://example.com/article --tags inflation,rates
```

## Workflow

1. **Fetch the source.** Read the link and base every fact on it (no invented figures, quotes, or dates). Follow `AGENTS.md` (Content and automation flows) and the `howdy-stranger-content` skill — this command only adds the steps below.
2. **Check for duplicates.** Search `json/journal.json` titles and `article/posts/*.md` frontmatter titles for the working title (for example, `grep -F '<Title>' json/journal.json`); if it duplicates an existing post, stop and say so. Verify the chosen emoji prefix is unused in `json/journal.json` titles the same way.
3. **Derive metadata.** Title (with a unique, story-specific emoji prefix per **Emojis** above; short, punchy, 2-4 words, no colon or subtitle per **Titles** above), canonical category (`economy`, `policy`, `trade`, `society`, `dispatches`), 1–5 kebab-case tags (`publish.js` truncates beyond 5), and a one-line `summary` whose claims trace to the source (it becomes the feed `preview`).
4. **Video.** If the link itself is a YouTube/Vimeo URL, embed it. Otherwise search the web for the primary/official YouTube upload (recent and informative) and embed that. Skip when no genuinely relevant upload exists or for short dispatches/link roundups; a forced embed is worse than none. Use the exact iframe string built by `scripts/publish.js` (`width="560" height="315"`, `title`, `allow`, `referrerpolicy="strict-origin-when-cross-origin"`, `allowfullscreen`), and place it last in the body per **Body order**.
5. **Charts.** Match the story to exact indicator `name` values in `json/financials-data.json` (`indices[].name`). There is no cap on genuine matches: for each one, plan a `{{chart:<Exact Name>}}` embed plus one `financials.html?indicator=<Exact Name>` deep link in `### Numbers to watch:`, and remove any scaffolded `[View <Name> indicator](...)` duplicate. Verify any numbers (MoM/YoY) against the JSON values with the formula in the skill. Never invent an indicator name. Ambiguous picks stop at the **Ambiguity gate** above.
6. **Scaffold with the fixed publisher** (creates the `.md` and the `journal.json` entry, syncs tags). On a resumed session where the draft `.md`/entry already exist, skip scaffolding and continue with the existing files (idempotent resume — `publish.js` refuses to overwrite):

   ```bash
   node scripts/publish.js "<Emoji Title>" \
     --category <category> --tags <a,b,c> \
     --summary "<one line>" \
     --link "<source url>" --video "<youtube url or id>" --video-title "<video title>" \
     --chart "<Exact Indicator Name>" [--chart "<Another>"]
   ```

   If the target `.md` already exists, `publish.js` exits non-zero; in that case skip scaffolding and continue editing the existing file. On a resume where the title, emoji, summary, or tags were revised, sync those changes directly into the `.md` frontmatter and the `journal.json` entry; keep the existing `.md` filename (basename) unchanged.

7. **Replace the scaffolded heading and `Content here.` placeholder** in the generated `.md` with the body only: delete the `### <i data-lucide=... class='post-icon'></i> **<title>**` line and the `[View ... indicator](financials.html?indicator=...)` lines that `publish.js` writes, then write in **Body order**: short lede first, at most two brief supporting paragraphs, chart embeds next to the claims they support, concise `### Numbers to watch:` / `### Companies to watch:` sections following the **Watch lists** and **No redundancies** rules (2-3 bullets each; financials.html indicators only for Numbers, 2+ bare tickers with no notes for Companies, or omit), no em dashes in prose, avoid contrast-inversion phrasing (denying one thing to assert another) and AI-style recap transitions, source link last link, optional video iframe last element. Follow the **Length target** above: cut background and secondary figures first, never the lede or the source link.
8. **Validate.** `publish.js` already runs `npm run validate`, `npm run validate:journal`, and `npm run generate:content`; also run `npm run test:deep-links`. Fix only failures caused by the new entry (bad chart name, missing tag, em dash, link attributes) and re-run until the new entry is clean, then re-run `npm run generate:content` if you edited frontmatter. `validate:journal` currently exits non-zero because of pre-existing duplicate titles and warnings in older entries; never edit historical entries to clear those, and report them separately as pre-existing rather than claiming validation passed. Also confirm ordering: the first date block is today (`MM/DD/YY`) and the new entry sits at index 0 of that block (newest first; within the day, latest time first); date blocks remain descending. Fix only the new entry's placement if needed. If a failure in the generated files cannot be fixed in this run, stop with a partial report (step 10 format, validation marked incomplete) so the parent can resume this session.
9. **Evaluation loop — required before reporting ready.** Score the draft against this rubric, citing evidence (file/line, command output, JSON value) for every score; unsupported scores count as 0:
   - **Source fidelity (critical):** title, frontmatter `summary`, and every fact, quote, and figure in the body trace to the fetched source; nothing invented.
   - **Numbers & charts (critical):** indicator names exact vs `financials-data.json`; MoM/YoY verified against JSON values; deep links encoded and resolving; `### Numbers to watch:` contains only `financials.html` indicators (no source-only figures) and is omitted when none match; no duplicate indicator links between scaffold lines and watch lists.
   - **Brevity (critical):** prose word count checked against the Length target (2 = ≤200 words, one- or two-sentence lede, at most two supporting paragraphs, no padded watch lists; 1 = 201-250 words or padded lists; 0 = >250 words or a long recap).
   - **Video:** primary/official upload with exact iframe markup in the final position, or absence justified (no relevant upload, short dispatch, or link roundup).
   - **Structure & style:** canonical **Body order**; no title heading repeated in `.md`; no ABC/NBC/CBS/Fox references (including local affiliates); watch sections follow the **Watch lists** and **No redundancies** rules; no em dashes, contrast-inversion phrasing, or AI recap transitions; external links carry `target="_blank" rel="noopener noreferrer"`; source link is the last link.
   - **Metadata:** unique short punchy title (2-4 words, no colon/subtitle) in `journal.json` with a non-reused, non-generic, story-specific emoji prefix (evidence from duplicate/emoji checks); canonical category; 1–5 kebab-case tags; accurate one-line summary.
   - **Gates & ordering (critical):** `validate`, `validate:journal` (new entry clean, pre-existing failures reported separately), `test:deep-links`, `generate:content` all run; new entry latest at top.

   Score each criterion 0/1/2 (fail/partial/pass); the 4 critical criteria count double, so 7 criteria give a maximum of 22 points and the normalized score is `sum / 22 * 100`. **Publish-ready = ≥90/100 with every critical criterion at full marks.** If below: fix the lowest-scoring defects, re-run the affected gates, and re-score — up to 3 iterations. If still below, stop and return the score with remaining defects (step 10 format); never report ready below threshold. On a resumed “publish approved”, re-run this evaluation first and loop again if the score dropped.

**Notes:**
- Em-dash rule applies to prose only; code/URLs may contain hyphens.
- Tags are normalized to lowercase kebab-case and capped at 5 by `publish.js`.
- Chart names must match `indices[].name` exactly, including spaces and capitalization.
- The video iframe is the last element in the `.md`; the source link is the last link.

10. **Stop for review (draft mode) and return a structured report:** created `.md` path; journal entry (date block, time, chosen title and emoji with duplicate/uniqueness check evidence, tags); prose word count vs. the ≤200-word target; embedded video (title + URL, or “none — short dispatch/link roundup / no relevant upload”); charts embedded (exact indicator names, no duplicate links); watch sections present or omitted; validation results per gate (exit codes, pre-existing failures called out separately, never claimed as passed); ordering check result; **per-criterion 0/1/2 scores with evidence, final evaluation score + iterations used**; assumptions made. If stopped at the **Ambiguity gate**, return the proposed picks instead. Do not commit, push, or deploy. The parent session relays your report and may resume this session with confirmed picks, corrections, or “publish approved” — then re-run step 9 and, only if still publish-ready, commit the draft’s files and generated outputs (still no push/deploy unless asked).
