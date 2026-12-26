# YAGNI Elimination Implementation Plan

**Date:** 2026-12-26
**Repo:** Howdy, Stranger (static site, no build step)
**Status:** Ready for review; Wave 2 has a recommended default (delete after a runbook note). No source changes made. Execute only after explicit approval.

## Goal

Remove confirmed dead code from the current worktree with no behavior change. Target: ~298 lines of shipped-app dead JS plus ~41 lines of orphaned ops script. The 503 lines of one-off/manual Python tools are a separate, approval-gated decision and are not part of the default implementation.

## Scope and boundaries

- Current worktree only. Exclude `.kilo/worktrees/` (stale; older copies where some helpers are still referenced) and `node_modules`.
- In scope: the dead JS helpers/API listed below, plus the orphaned ops script in Wave 2.
- Out of scope: content/data files; whole lazy modules (`charts.js`, `earnings-cards.js`, `13f-holdings.js`, `fec-data.js`) stay loaded; data-driven renderers, fetchers, validators, CSS, and one-off tools (Wave 3, gated). Only the specific dead helper rows inside `earnings-cards.js` and `13f-holdings.js` are in scope.
- Minimal deletions only; no refactors or rewrites. Preserve behavior.
- Every modified JS file must bump its `?v=` query, including dynamic injection sites. Verify service-worker/offline behavior after deploy.
- Branch and commit per wave; revert a wave if validation fails.

## Data flow

- `one-pager.html` loads `services.js`, `one-pager.js`, and `search.js`. `search.js` auto-inits `setupLatestItemsSearch` on `#indicatorSearch`; `one-pager.js` fetches journal/media/financials JSON through `Services.dataService`. The `search.js` edit keeps the one-pager path and removes only the financials branch/exports. The `one-pager.js` edit removes three helpers with no callers.
- `financials.html` loads `services.js`, `html-utils.js`, `color-scales.js`, `indicators.js`, `filters.js`, and `financials.js`. `financials.js` lazily loads `earnings-cards.js`, `13f-holdings.js`, and `fec-data.js` on demand. `indicators.js` registers renderers; `filters.js` wires filters/modals. The edits remove unused helpers, not these loaders; validation must exercise 13F/FEC/earnings lazy paths and chart modals.
- `media.html` loads `services.js` and uses `Services.dataService.fetchJSON`; removing the unused `EventBus`/fetch/clear API does not affect media data flow.
- `js/services.js`: `DataService` is used by financials, media, one-pager, 13F, FEC, and chart-renderer; `Registry` by indicators/charts; `loadExternalModule` by charts. Only `EventBus`/`events` and the three data methods are unreferenced.

## Confirmed inventory (current worktree)

| Item | Removed lines | Count | Evidence | Confidence |
|---|---|---|---:|---|
| `js/search.js` financials-only search, filter-bar toggle, exports/branches | 15-16, 200-289, 291-311, 313-326 (replace), 340-341 | 125 net | Only loaded on `one-pager.html`. That page has `#indicatorSearch` but no `.filter-bar`/`#searchToggle` and no `.indicators-grid`/`#indicator-categories`. `financials.html` has containers but does not load `search.js`; `js/financials.js:1176` calls `setupFilterBarSearchToggle`, which is undefined there (no-op). | High |
| `js/financials.js` no-op search toggle call | 1176 | 1 | `setupFilterBarSearchToggle` is not loaded on financials. | High |
| `js/financials.js:isNewBadgeCard` | 574-581 | 8 | No call sites. Badge state lives in `js/indicators.js:891` (`showsNewBadge`/`isIndicatorNew`), used by card creation. | High after a smoke check of Latest Updates badges |
| `js/indicators.js:hasYesNoProbabilities` | 766-770 | 5 | No call sites; `detectIndicatorType` uses inline logic. | High |
| `js/services.js` unused API: `fetchAnyJSON` 57-73, `fetchText` 75-85, `clearCache` 87-89, `EventBus` 93-124, exports/singleton 204/210 | 65 | 65 | No references anywhere. `EventBus`/`events` singleton and the three data methods are dead public API; `Registry` and `loadExternalModule` are used. | High |
| `scripts/enforce-sensitive-env-policy.js` | entire file | 41 | No references anywhere; one-time Vercel admin script. | High for deletion; archive to ops runbook if the Vercel setting can be reset |
| `js/filters.js:showChartModal` | 288-310 | 23 | Only definition in repo; `hideChartModal` is used 4x. No caller anywhere. | High |
| `js/financials.js:setupLazySectionLoad` | 1269-1286 | 18 | No repo-wide calls; next function `ensureLoad13F` at 1287; lazy loading is driven directly. | High |
| `js/13f-holdings.js:hexToRgba` | 33-38 | 6 | No repo-wide calls; a separate used helper exists in `js/chart-renderer.js:178`. | High |
| `js/earnings-cards.js:getEarningsTooltip` | 45-69 | 25 | Only definition occurrence; not exported; no callers. | High |
| `js/one-pager.js` dead helpers | 131-137, 139-146, 148-154 | 22 | No callers; dead local helpers in a file that is loaded. | High |

Subtotal: **339 lines** (shipped-app 298, ops script 41).

### `js/search.js` edit shape (exact)

- Remove global exports at 15-16; keep 14 (`setupLatestItemsSearch`) and 17 (`initSearch`).
- Remove `setupIndicatorSearch` (200-289) and `setupFilterBarSearchToggle` (291-311).
- Replace `initSearch` (313-326) with:

```js
function initSearch() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('indicatorSearch')) setupLatestItemsSearch();
}
```

- Keep the auto-init block (328-335) and the return-object entries for `initSearch` and `setupLatestItemsSearch` (338-339); remove 340-341.
- Net removed: ~125. The one-pager keeps search; financials does not load this file, and its `js/financials.js:1176` call is a no-op.

### Versioning

- Use `20261226a` as the cache-busting token for every modified JS asset. Replace the old token at all static and dynamic references: `one-pager.html:189` (search), `financials.html:265/269/270/271` (services/indicators/filters/financials), `one-pager.html:185/188` (services/one-pager), `media.html:12` (services), `js/financials.js:767` (earnings-cards), and `js/financials.js:1302` (13f-holdings).
- Do not bump unchanged assets. The service worker keys by URL, so new tokens bypass stale cached JS; verify with a hard refresh/offline check.

## Implementation waves

### Wave 1 — shipped app (298 lines)

1. Baseline: record `npm run check:js`, `npm run validate`, `npm run validate:journal`, `npm run test:deep-links`, `npm test`; create a branch; confirm a clean worktree.
2. `js/search.js`: apply the edit shape above; remove `js/financials.js:1176`; bump to `20261226a` at `one-pager.html:189` (currently `20261114`) and `financials.html:271` (currently `20261222b`).
3. `js/financials.js`: remove `isNewBadgeCard` (574-581) and `setupLazySectionLoad` (1269-1286); bump to `20261226a` at `financials.html:271` (currently `20261222b`). Smoke-test Latest Updates badges and 13F/FEC lazy loading.
4. `js/indicators.js`: remove `hasYesNoProbabilities` (766-770); bump to `20261226a` at `financials.html:269` (currently `20261222b`).
5. `js/services.js`: remove `fetchAnyJSON` (57-73), `fetchText` (75-85), `clearCache` (87-89), `EventBus` (93-124), export `EventBus` (204), and `events: new EventBus()` (210); keep `DataService`, `Registry`, `loadExternalModule`, `dataService`. Bump to `20261226a` at `financials.html:265`, `one-pager.html:185`, and `media.html:12` (currently `20261221z`).
6. `js/filters.js`: remove `showChartModal` (288-310); bump to `20261226a` at `financials.html:270` (currently `20261222b`). Smoke-test chart modal open/close if present.
7. `js/13f-holdings.js`: remove `hexToRgba` (33-38); bump the dynamic injection at `js/financials.js:1302` to `20261226a` (currently `20261221z`). Smoke-test 13F holdings.
8. `js/earnings-cards.js`: remove `getEarningsTooltip` (45-69); bump the dynamic injection at `js/financials.js:767` to `20261226a` (currently `20261221z2`). Smoke-test earnings cards.
9. `js/one-pager.js`: remove the three helpers (131-137, 139-146, 148-154); bump to `20261226a` at `one-pager.html:188` (currently `20261221z`). Smoke-test one-pager search/links.
10. Diff review: `git diff --stat` and read the diff; ensure only intended deletions and version bumps; no content/data changes.

### Wave 2 — orphaned ops script (41 lines, separate)

- Confirm no package/workflow/doc references to `scripts/enforce-sensitive-env-policy.js`.
- Delete the file (git history preserves it) or archive it with a runbook note. Recommended: delete from the repo and record the one-time Vercel admin purpose in the runbook before deletion. This is the only item with an ops/recovery nuance.

### Wave 3 — one-off/manual tools (503 lines, gated)

- Hold `scripts/compartmentalize-journal.py` (319) and `scripts/generate_match_lines.py` (184) until explicit approval.
- If approved: delete both; document the loss of re-run/regeneration convenience; git history preserves them. Do not fold into Wave 1.

## Validation

- Baseline: `npm run check:js`, `npm run validate`, `npm run validate:journal`, `npm run test:deep-links`, `npm test`.
- Per wave: rerun the same commands; check `git diff` for unintended changes; bump/verify `?v=` on every modified JS reference (static and dynamic).
- Smoke: index, financials (filters, Latest Updates badges, 13F lazy load, FEC lazy load, earnings cards, chart modal), one-pager (search, links), article, media. Check console errors, 404s, lazy module load, and service-worker update/hard refresh if needed.
- Specific regressions: one-pager search still filters; financials no-op call removal has no visible effect; 13F/earnings cards still render; badges still show; modals still open/close; one-pager helpers have no callers.
- No content regeneration is required; if `npm run generate:content` is run, confirm no unintended content/index changes.

## Failure modes

- `search.js` auto-init: a future page that loads `search.js` with `#indicatorSearch` but no `.updates-grid` would get one-pager filtering; do not add `search.js` to financials until the financials search path is restored.
- `services.js` public-API removal: external consumers outside the repo would break; in-repo callers use `DataService`, `Registry`, or `loadExternalModule` only.
- `showChartModal` removal: if any code opens a chart modal through it, modals break; grep/manual test. `hideChartModal` still works for modals opened elsewhere.
- `setupLazySectionLoad` removal: if 13F/FEC do not call `ensureLoad13F`/`ensureLoadFEC`, those sections stay empty; scroll/filter-test both.
- `isNewBadgeCard`, `hexToRgba`, and `getEarningsTooltip` removals: if badges, 13F colors, or earnings tooltips break, restore the helper; the other paths remain available.
- one-pager helpers: no callers; if links/pages break, restore the helper.

## Rollout / migration

- Branch per wave; commit deletions and version bumps together for review.
- Deploy after Wave 1 validation; keep Wave 2 separate if the ops decision is pending.
- No data/content migration; JSON/content files are untouched.
- Revert the wave commit if validation or smoke tests fail.

## Risks / rollback

- Public-API removals have no current repo callers; external consumers outside the repo are the residual risk. Confirm before deleting.
- If a helper is actually called dynamically/string-wise, restore it: `showChartModal`, `setupLazySectionLoad`, `isNewBadgeCard`, `hexToRgba`, `getEarningsTooltip`, and the one-pager helpers. Failure modes above lists the specific symptoms.
- Version bumps/service worker: new URLs bypass stale cached JS; verify hard refresh/offline. Do not change `sw.js` strategy unless the asset strategy changes.
- One-off tool deletion loses reproducibility; git history preserves. Wave 2/3 are reversible via revert.

## Open decisions

1. Wave 2: delete `scripts/enforce-sensitive-env-policy.js` or keep it archived? Recommended: delete from the repo and capture a runbook note; it has no references and is a one-time admin script.

Wave 3 is explicitly out of scope for this plan: hold the two one-off tools pending a separate approval.
