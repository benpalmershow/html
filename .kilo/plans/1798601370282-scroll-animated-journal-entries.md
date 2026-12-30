# Scroll-triggered animations for index.html journal entries

## Goal
Animate each `.entry` once as it scrolls into view on index.html (the journal feed).

## Resolved decisions
- **Scope**: each `.entry` block animates as a single unit (head + preview + content).
- **Repeat**: animate once per entry; unobserve after first in-view trigger.
- **Timing**: `--transition-base` (300ms cubic-bezier(0.4, 0, 0.2, 1)) from `css/theme.css`.
- **Trigger**: `IntersectionObserver` with `rootMargin: '100px 0px'`, `threshold: 0`.
- **Reduced motion**: when `prefers-reduced-motion: reduce`, skip animation entirely (entries render opaque, no transform).
- **Integration**: self-contained module; does not edit `js/journal-page.js`. Uses a `MutationObserver` on `#feed` to pick up entries appended by "Load More" or filter re-renders, matching the existing pattern in `js/journal-extras.js`.

## Files
- **Create** `js/journal-scroll-anim.js` — IntersectionObserver + MutationObserver that adds/removes the reveal class.
- **Edit** `css/journal.css` — `.entry-reveal` base state, `.entry-reveal.is-visible` animated state, reduced-motion override.
- **Edit** `index.html` — lazy-load the new script in the existing idle-loader block (after `journal-page.js` renders).

## Implementation steps
1. Add CSS to `css/journal.css`:
   - `.entry-reveal { opacity: 0; transform: translateY(12px); transition: opacity var(--transition-base), transform var(--transition-base); }`
   - `.entry-reveal.is-visible { opacity: 1; transform: none; }`
   - `@media (prefers-reduced-motion: reduce) { .entry-reveal { opacity: 1; transform: none; transition: none; } }`
2. Create `js/journal-scroll-anim.js`:
   - IIFE, `'use strict'`.
   - `init()`: select all `.entry`, add class `entry-reveal`, observe each with an `IntersectionObserver` (`rootMargin: '100px 0px'`). On intersect, add `is-visible` and `unobserve`.
   - `MutationObserver` on `#feed` (`childList: true, subtree: true`): for each added `.entry` node (and descendants matching `.entry`), add `entry-reveal` and observe.
   - Guard: if `IntersectionObserver` not supported, add `entry-reveal` + `is-visible` immediately (no animation).
   - Auto-start on `DOMContentLoaded` or immediately if already loaded.
3. In `index.html`, add `'/js/journal-scroll-anim.js?v=...'` to the `idleScripts` array in the existing inline idle-loader script.
4. Bump the script cache-buster `v=` token.

## Validation
- `npm run validate` — JSON validity, content index references, local asset references, sitemap/feed presence.
- `npm run validate:journal` — tags, videos, duplicate titles.
- Manual check: entries fade/slide up on scroll, animate only once, no animation under reduced motion, newly loaded "Load More" entries also animate.

## Rollback
- Remove the script from the idle-loader array and delete `js/journal-scroll-anim.js`; CSS classes are inert without JS.
