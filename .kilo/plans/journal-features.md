# journal.html — further improvements & new features

Menu of options; user picks scope. All minimal, non-breaking, reuse existing patterns
(native `<dialog>`, `journal-search.json`, localStorage like dark-mode). No data files.

## New features

### F1. Search-term highlighting in results (HIGH)
When a query is active, highlight matches inside rendered titles/content so users see why
an entry matched. Use the CSS Custom Highlight API where available, with a `<mark>`
fallback. Wire into `filterJournalEntries` / render pass. Guide: `highlight-text-ranges`.

### F2. Per-entry "Copy link" button (MED)
Small icon button in the entry footer that copies the entry's deep link via
`navigator.clipboard.writeText`, with a `role="status"` confirmation (and failure).
Reuses existing permalink hrefs.

### F3. "New since last visit" markers (MED)
Store a last-seen timestamp in localStorage (like `darkMode`); show a subtle "New" dot on
entries dated after it, then set last-seen on load. Note: keep subtle given the site's
anti-engagement-farming stance.

### F4. Keyboard shortcuts (MED)
`/` opens/focuses search, `Esc` closes it (already partially), optional `j`/`k` to jump
between entry headers. Ignore while typing in inputs.

### F5. Image lightbox (MED)
Clicking an entry image opens it in a native `<dialog>` (like financials' chart modal)
with larger view + Esc/backdrop close.

### F6. Code-block copy buttons (LOW)
Add a copy button to `pre` blocks in rendered markdown.

## Polish / robustness

### P1. Skip-to-content link (a11y)
No `.skip-to-content` link exists on any page; add one as first focusable element.

### P2. Visible result count near "Dopamine" (LOW)
"Showing X of Y entries" so the load-more affordance is clearer.

### P3. Skeleton day placeholders (LOW)
Replace the initial spinner with 2-3 skeleton day rows to reduce CLS.

### P4. Print stylesheet (LOW)
Clean print layout (hide nav/filters, expand all, show URLs).

## Validation
- `npm run validate` + `npm run validate:journal`.
- Manual per feature (keyboard, clipboard, dialog, highlight).