// Financials Dashboard Module - Main entry point and core logic
// SOLID: DIP - uses Services.dataService instead of direct fetch
// SRP - initialization, rendering, and navigation are separated

/* =========================================
   Constants & Configuration (SRP)
   ========================================= */

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ENABLE_EARNINGS = true;
let selectedSportsWeek = null;

// Source of truth for the tickers shown in the Earnings section. The same file
// drives scripts/fetch_earnings.py and scripts/fetch_sec_quarterly.py.
const EARNINGS_TICKERS_FILE = 'json/earnings-tickers.json';

const SELECTORS = {
    FILTER_BTN: '.filter-btn',
    CATEGORY_DROPDOWN: '#financials-filters',
    DESKTOP_FILTERS: '#financials-filters',
    FILTER_DROPDOWN: '.filters',
    FILTER_GROUP: '.filters',
    CHART_BTN: '.chart-btn',
    CATEGORY_FILTER_BTN: '.category-filter-btn',
    EXPAND_TOGGLE: '.expand-toggle',
    INFO_TOGGLE: '.info-btn',
    INDICATOR: '.indicator',
    CHART_OVERLAY: '.chart-overlay',
    CATEGORIES: '#categories',
    INDICATOR_CATEGORIES: '#indicator-categories'
};

const DATA_ATTRS = {
    CATEGORY: 'data-category',
    IS_LATEST: 'data-isLatest',
    INDICATOR_NAME: 'data-indicator-name',
    EXPLANATION: 'data-explanation'
};

/* =========================================
   Dashboard State (SRP: state management)
   ========================================= */

const DashboardState = (function () {
    let financialData = null;
    let fecData = null;
    let has13FLoaded = false;
    let earningsMerged = false;

    return {
        getData: () => financialData,
        setData: (data) => { financialData = data; window.financialData = data; },
        getFECData: () => fecData,
        setFECData: (data) => { fecData = data; },
        is13FLoaded: () => has13FLoaded,
        mark13FLoaded: () => { has13FLoaded = true; },
        isEarningsMerged: () => earningsMerged,
        markEarningsMerged: () => { earningsMerged = true; }
    };
})();

// The current week is the one containing the next unfinished game at or
// after now (falling back to the earliest unfinished game, then the most
// recently completed game). Derived from the schedule in the data, so no
// hardcoded calendar dates are needed.
function currentSportsWeek(sportsIndicators) {
    const timed = sportsIndicators
        .filter(indicator => indicator.game_time_iso && !Number.isNaN(Date.parse(indicator.game_time_iso)))
        .sort((a, b) => new Date(a.game_time_iso) - new Date(b.game_time_iso));
    const now = Date.now();
    const upcoming = timed.find(indicator => !indicator.winner && new Date(indicator.game_time_iso).getTime() >= now);
    if (upcoming) return Number(upcoming.week);
    // No future games in the data (e.g. a snapshot taken before the next
    // week's fixtures loaded): the most recent unfinished game within the
    // last few days still belongs to the week in progress.
    const recentUnfinished = timed.filter(indicator => !indicator.winner
        && new Date(indicator.game_time_iso).getTime() >= now - 4 * 24 * 60 * 60 * 1000);
    if (recentUnfinished.length) return Number(recentUnfinished[recentUnfinished.length - 1].week);
    const completed = timed.filter(indicator => indicator.winner);
    const lastCompleted = completed[completed.length - 1];
    if (lastCompleted) return Number(lastCompleted.week);
    const firstUnfinished = timed.find(indicator => !indicator.winner);
    return firstUnfinished ? Number(firstUnfinished.week) : null;
}

function buildSportsWeekFilter(sportsIndicators) {
    const availableWeeks = new Set(
        sportsIndicators
            .map(indicator => Number(indicator.week))
            .filter(week => Number.isInteger(week) && week >= 1 && week <= 18)
    );

    if (availableWeeks.size === 0) {
        selectedSportsWeek = null;
        return '';
    }

    if (!availableWeeks.has(selectedSportsWeek)) {
        const currentWeek = currentSportsWeek(sportsIndicators);
        selectedSportsWeek = availableWeeks.has(currentWeek)
            ? currentWeek
            : Math.max(...availableWeeks);
    }

    const weekButtons = Array.from({ length: 18 }, (_, index) => {
        const week = index + 1;
        const isSelected = week === selectedSportsWeek;
        const isAvailable = availableWeeks.has(week);
        return `<button type="button" class="game-week-filter${isSelected ? ' is-selected' : ''}" data-week="${week}" aria-label="Week ${week}" aria-pressed="${isSelected}"${isAvailable ? '' : ' disabled'}>${week}</button>`;
    }).join('');

    return `<div class="sports-week-filter"><span class="sports-week-filter-label">Week</span><div class="sports-week-filter-scroll" role="region" aria-label="NFL regular-season weeks" tabindex="0"><div class="sports-week-filter-buttons" role="group" aria-label="Select a week">${weekButtons}</div></div></div>`;
}

function setupSportsWeekFilter() {
    const container = document.getElementById('indicator-categories');
    if (!container) return;

    container.addEventListener('click', event => {
        const button = event.target instanceof Element
            ? event.target.closest('.game-week-filter')
            : null;
        if (!button || button.disabled) return;

        const week = Number(button.dataset.week);
        const sportsCategory = button.closest('.category[data-category="sports"]');
        if (!Number.isInteger(week) || !sportsCategory) return;

        selectedSportsWeek = week;
        renderDashboard('Sports');
        container.querySelector(`.game-week-filter[data-week="${week}"]`)?.focus();
    });
}

/* =========================================
   Dashboard Renderer (SRP: rendering only)
   ========================================= */

function scrollToIndicatorByName(indicatorName) {
    if (!indicatorName) return;

    const normalized = indicatorName.trim().toLowerCase();
    const findTarget = () => Array.from(document.querySelectorAll(SELECTORS.INDICATOR))
        .find(card => (card.getAttribute(DATA_ATTRS.INDICATOR_NAME) || '').trim().toLowerCase() === normalized) || null;

    const scrollToTarget = (target) => {
        const rect = target.getBoundingClientRect();
        if (Math.abs(rect.top) > 8) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    const activate = (target) => {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.add('indicator-deep-link');
        setTimeout(() => target.classList.remove('indicator-deep-link'), 1800);

        // Skipped categories are laid out from an intrinsic-size estimate, so the
        // page can shift after the first scroll. Re-align once layout settles.
        requestAnimationFrame(() => scrollToTarget(target));
        setTimeout(() => scrollToTarget(target), 350);
    };

    const target = findTarget();
    if (target) {
        activate(target);
        return;
    }

    // Contained sections (13F Holdings, Elections) lazy-load their cards, and
    // the Latest view hides cards past the first 12 behind "Show more", so
    // the deep-link target may not exist yet. Expand it / poll until it appears.
    let attempts = 0;
    let sportsWeekFixAttempted = false;
    const poll = setInterval(() => {
        attempts += 1;
        const el = findTarget();
        if (!el && (window.__latestRestIndicators || [])
            .some(ind => (ind.name || '').trim().toLowerCase() === normalized)) {
            document.getElementById('loadMoreIndicators')?.click();
        }
        // Sports cards only render for the selected week; if the target
        // game is in another week, switch to its week and re-render once.
        if (!el && !sportsWeekFixAttempted) {
            const data = (typeof DashboardState !== 'undefined' && DashboardState.getData) ? DashboardState.getData() : null;
            const ind = (data?.indices || []).find(item => (item.name || '').trim().toLowerCase() === normalized);
            if (ind && ind.category === 'Prediction Markets' && ind.game_time_iso
                && Number(ind.week) !== selectedSportsWeek) {
                sportsWeekFixAttempted = true;
                selectedSportsWeek = Number(ind.week);
                renderDashboard('Sports', false);
            }
        }
        if (el || attempts >= 30) {
            clearInterval(poll);
            if (el) activate(el);
        }
    }, 200);
}

let currentSort = null; // { key, value } — badge-driven sort state

function badgeMatches(card, key, value) {
    const links = card.querySelectorAll('.badge-link');
    return Array.from(links).some(link =>
        link.getAttribute('data-sort-key') === key &&
        link.getAttribute('data-sort-value') === value
    );
}

function sortIndicatorCards(key, value) {
    const grids = document.querySelectorAll('.indicators-grid');
    const financialData = (typeof DashboardState !== 'undefined' && DashboardState.getData) ? DashboardState.getData() : null;

    // Build lookup by indicator name for lastUpdated (secondary sort)
    const indicatorByName = new Map();
    if (financialData && Array.isArray(financialData.indices)) {
        financialData.indices.forEach(ind => {
            if (ind && ind.name) {
                indicatorByName.set(ind.name, ind);
            }
        });
    }

    const getLastUpdated = (card) => {
        const name = card.getAttribute('data-indicator-name');
        const ind = name ? indicatorByName.get(name) : null;
        if (ind && ind.lastUpdated) {
            const t = new Date(ind.lastUpdated).getTime();
            return Number.isNaN(t) ? 0 : t;
        }
        return 0;
    };

    grids.forEach(grid => {
        const cards = Array.from(grid.querySelectorAll('.indicator'));
        cards.sort((a, b) => {
            const aMatch = badgeMatches(a, key, value);
            const bMatch = badgeMatches(b, key, value);
            if (aMatch !== bMatch) {
                return aMatch ? -1 : 1; // matching badges first
            }
            // Secondary sort: newest lastUpdated first within each group
            const ta = getLastUpdated(a);
            const tb = getLastUpdated(b);
            if (ta !== tb) return tb - ta;
            return 0;
        });
        cards.forEach(card => grid.appendChild(card));
    });
}

function applySort(key, value) {
    sortIndicatorCards(key, value);
    // Surface the sorted groups at the top so a page refresh with sort params
    // (or a badge click from mid-page) doesn't leave the viewer scrolled down
    // past the newly ordered cards.
    window.scrollTo(0, 0);
}

function applyInitialSort() {
    const urlParams = new URLSearchParams(window.location.search);
    const key = urlParams.get('sort');
    const value = urlParams.get('sortValue');
    if (key && value) {
        currentSort = { key, value };
        requestAnimationFrame(() => applySort(key, value));
    }
}

function setupBadgeLinkHandlers() {
    const container = document.getElementById('categories');
    if (!container || container.dataset.badgeHandlersBound === 'true') return;
    container.dataset.badgeHandlersBound = 'true';
    container.addEventListener('click', (e) => {
        const link = e.target.closest('.badge-link');
        if (!link) return;
        e.preventDefault();
        const key = link.getAttribute('data-sort-key');
        const value = link.getAttribute('data-sort-value');
        if (!key || !value) return;

        const url = new URL(window.location.href);
        if (currentSort && currentSort.key === key && currentSort.value === value) {
            currentSort = null;
            url.searchParams.delete('sort');
            url.searchParams.delete('sortValue');
        } else {
            currentSort = { key, value };
            url.searchParams.set('sort', key);
            url.searchParams.set('sortValue', value);
        }
        window.history.pushState({}, '', url.toString());
        if (currentSort) applySort(currentSort.key, currentSort.value);
        else window.scrollTo(0, 0);
    });
}

function syncCategoryTitleActive(category) {
    const container = document.getElementById('categories');
    if (!container) return;
    container.querySelectorAll('.category-name.category-sort-btn, .category-name.latest-updates-sort-btn').forEach(btn => {
        const btnCategory = btn.dataset.category || (btn.classList.contains('latest-updates-sort-btn') ? 'latest' : null);
        btn.classList.toggle('active', btnCategory === category);
    });
}

function setupCategorySortHandlers() {
    const container = document.getElementById('categories');
    if (!container || container.dataset.categorySortBound === 'true') return;
    container.dataset.categorySortBound = 'true';
    container.addEventListener('click', (e) => {
        const btn = e.target.closest('.latest-updates-sort-btn, .category-sort-btn');
        if (!btn) return;
        e.preventDefault();

        // Reset any badge-driven sort and re-render the affected category
        // sorted by lastUpdated descending (the default order).
        currentSort = null;
        const url = new URL(window.location.href);
        url.searchParams.delete('sort');
        url.searchParams.delete('sortValue');
        window.history.pushState({}, '', url.toString());

        const financialData = (typeof DashboardState !== 'undefined' && DashboardState.getData) ? DashboardState.getData() : null;
        if (!financialData) return;

        const isLatest = btn.classList.contains('latest-updates-sort-btn');
        if (isLatest) {
            if (typeof setActiveFilter === 'function') setActiveFilter('latest');
            renderDashboard('all', true);
            if (typeof syncCategoryTitleActive === 'function') syncCategoryTitleActive('latest');
        } else {
            const category = btn.dataset.category;
            if (category) {
                if (typeof setActiveFilter === 'function') setActiveFilter(category);
                // Title click forces a plain lastUpdated sort, overriding the
                // category's default ordering (e.g. Prediction Markets kickoff).
                renderDashboard(category, false, true);
                if (typeof syncCategoryTitleActive === 'function') syncCategoryTitleActive(category);
            }
        }
        window.scrollTo(0, 0);
    });
}


function setupLatestMore() {
    const btn = document.getElementById('loadMoreIndicators');
    const grid = document.getElementById('latestIndicatorsGrid');
    const rest = window.__latestRestIndicators || [];
    if (!btn || !grid || !rest.length) return;
    let done = false;
    const appendRest = () => {
        if (done) return;
        done = true;
        const html = rest.map(indicator => createIndicatorCard(indicator, MONTHS, MONTH_LABELS, DATA_ATTRS)).join('');
        grid.insertAdjacentHTML('beforeend', html);
        btn.remove();
        makeCardsFocusable(grid);
        if (typeof renderSparklines === 'function') renderSparklines();
    };
    btn.addEventListener('click', appendRest, { once: true });
}

/* Populate the standard Elections / 13F Holdings category grids with their
   cards now that they are normal dashboard categories. */
function populateSpecialCategoryGrids(indicatorContainer) {
    if (!indicatorContainer) return;

    const fecGrid = indicatorContainer.querySelector('.category[data-category="Elections"] .indicators-grid');
    if (fecGrid) {
        const data = DashboardState.getFECData();
        if (data && data.races && typeof initializeFECCards === 'function') {
            const titleEl = fecGrid.closest('.category')?.querySelector('.category-name');
            initializeFECCards(data, fecGrid, titleEl);
        }
    }

    const firmGrid = indicatorContainer.querySelector('.category[data-category="13F Holdings"] .indicators-grid');
    if (firmGrid && typeof initializeFirmCards === 'function') {
        initializeFirmCards(firmGrid);
    }
}

function renderDashboard(filterCategory = 'all', sortByLatest = false, forceLatestSort = true) {
    try {
        _renderDashboardImpl(filterCategory, sortByLatest, forceLatestSort);
    } catch (err) {
        console.error('renderDashboard failed:', err);
    }
}

function _renderDashboardImpl(filterCategory = 'all', sortByLatest = false, forceLatestSort = true) {
    const financialData = DashboardState.getData();
    const indicatorContainer = document.getElementById('indicator-categories');

    // Cards re-created by this render register fresh lazy-history entries;
    // drop tokens belonging to cards that are about to be replaced.
    if (typeof resetPendingIndicatorHistory === 'function') resetPendingIndicatorHistory();

    // 13F Holdings is heavy (~29 KB JS + JSON); only fetch it when its
    // category is actually selected, then re-render once loaded.
    if (filterCategory === '13F Holdings'
        && typeof ensureLoad13F === 'function'
        && !DashboardState.is13FLoaded()) {
        indicatorContainer.innerHTML = '<div class="category"><p class="dashboard-loading">Loading 13F holdings&hellip;</p></div>';
        ensureLoad13F().then(() => {
            if ((document.getElementById('categories')?.dataset.filter || '') === '13F Holdings') {
                renderDashboard('13F Holdings', false);
            }
        });
        return;
    }

    // Earnings (~341 KB JSON + 73 KB JS + 37 KB CSS) is likewise deferred
    // until its filter is selected. _earningsLoadState prevents a re-render
    // loop when the source data is empty.
    if (filterCategory === 'Earnings' && !DashboardState.isEarningsMerged() && _earningsLoadState !== 'done') {
        const load = ensureLoadEarnings();
        if (load) {
            indicatorContainer.innerHTML = '<div class="category"><p class="dashboard-loading">Loading earnings&hellip;</p></div>';
            load.then(() => {
                if ((document.getElementById('categories')?.dataset.filter || '') === 'Earnings') {
                    renderDashboard('Earnings', false);
                }
            });
        } else {
            indicatorContainer.innerHTML = '<div class="category"><p class="dashboard-loading">Loading earnings&hellip;</p></div>';
        }
        return;
    }

    let categories = [...new Set(financialData.indices.map(item => item.category))];

    // Elections and 13F Holdings are standard dashboard categories; include
    // them whenever their data is loaded so they render alongside the rest.
    if (DashboardState.getFECData()?.races?.length && !categories.includes('Elections')) {
        categories.push('Elections');
    }
    if (DashboardState.is13FLoaded() && !categories.includes('13F Holdings')) {
        categories.push('13F Holdings');
    }
    let html = '';

    if (filterCategory === 'Sports') {
        indicatorContainer.innerHTML = '';
        const sportsIndicators = financialData.indices.filter(
            ind => ind.category === 'Prediction Markets' && ind.game_time_iso
        );
        const weekFilterHtml = buildSportsWeekFilter(sportsIndicators);
        const visibleSportsIndicators = selectedSportsWeek === null
            ? sportsIndicators
            : sportsIndicators.filter(indicator => Number(indicator.week) === selectedSportsWeek);
        // Sports orders by kickoff within the week (Thursday first),
        // regardless of whether games have finished.
        visibleSportsIndicators.sort((a, b) =>
            new Date(a.game_time_iso).getTime() - new Date(b.game_time_iso).getTime());
        html = `
            <div class="category" data-category="sports">
                <h2 class="category-title">
                    <span class="category-icon"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path><path d="M4 22h16"></path><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"></path><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"></path><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"></path></svg></span>
                    <button type="button" class="category-name category-sort-btn" data-category="Sports" title="Reset sort for Sports">Sports</button>
                </h2>
                ${weekFilterHtml}
                <div class="indicators-grid">
                    ${visibleSportsIndicators.map(indicator => createIndicatorCard(indicator, MONTHS, MONTH_LABELS, DATA_ATTRS)).join('')}
                </div>
            </div>
        `;
        indicatorContainer.innerHTML = html;
        setupLatestMore();
        indicatorContainer.querySelector('.game-week-filter.is-selected')
            ?.scrollIntoView({ block: 'nearest', inline: 'center' });

        setupChartIconHandlers(SELECTORS, DATA_ATTRS);
        setupCategoryFilterHandlers(SELECTORS);
        setupExpandHandlers(SELECTORS);
        if (typeof updateAllCountdowns === 'function') updateAllCountdowns();
        if (typeof renderSparklines === 'function') renderSparklines();
        handleEmptyState(indicatorContainer, filterCategory);
        makeCardsFocusable(document.getElementById('categories'));
        if (typeof syncCategoryTitleActive === 'function') {
            syncCategoryTitleActive('Sports');
        }
        return;
    }

    if (sortByLatest) {
        html += renderLatestUpdatesView(financialData);
        indicatorContainer.innerHTML = html;
        setupLatestMore();
    } else {
        const visibleCategories = categories.filter(category => filterCategory === 'all' || category === filterCategory).slice(0, 2);
        const deferredCategories = categories.filter(category => filterCategory === 'all' || category === filterCategory).slice(2);

        html += renderCategoryView(financialData, visibleCategories, filterCategory, forceLatestSort);
        indicatorContainer.innerHTML = html;
        setupLatestMore();
        populateSpecialCategoryGrids(indicatorContainer);

        if (deferredCategories.length) {
            scheduleDeferredCategoryRender(financialData, deferredCategories, filterCategory, indicatorContainer, forceLatestSort);
        }
    }



    setupChartIconHandlers(SELECTORS, DATA_ATTRS);
    setupCategoryFilterHandlers(SELECTORS);
    setupExpandHandlers(SELECTORS);

    if (typeof updateAllCountdowns === 'function') updateAllCountdowns();
    if (typeof renderSparklines === 'function') renderSparklines();

    handleEmptyState(indicatorContainer, filterCategory);
    makeCardsFocusable(document.getElementById('categories'));

    // Re-sync the active category title after any re-render so the button
    // highlight always reflects the currently shown section.
    if (typeof syncCategoryTitleActive === 'function') {
        syncCategoryTitleActive(sortByLatest ? 'latest' : (filterCategory === 'all' ? null : filterCategory));
    }
}

function scheduleDeferredCategoryRender(financialData, categories, filterCategory, indicatorContainer, forceLatestSort = false) {
    const queue = [...categories];
    const flushNextBatch = async () => {
        const nextBatch = queue.splice(0, 2);
        if (!nextBatch.length) return;

        const html = renderCategoryView(financialData, nextBatch, filterCategory, forceLatestSort);
        indicatorContainer.insertAdjacentHTML('beforeend', html);
        populateSpecialCategoryGrids(indicatorContainer);


        setupChartIconHandlers(SELECTORS, DATA_ATTRS);
        setupCategoryFilterHandlers(SELECTORS);
        setupExpandHandlers(SELECTORS);

        if (queue.length) {
            await yieldToMain();
            flushNextBatch();
        } else {
            // Deferred categories finished rendering; re-sync the active title
            // highlight in case the inserted buttons lost their state.
            if (typeof syncCategoryTitleActive === 'function') {
                syncCategoryTitleActive(filterCategory === 'all' ? null : filterCategory);
            }
        }
    };

    flushNextBatch();
}

// Yield to the main thread between deferred batches so user input stays
// responsive. scheduler.yield() puts continuations at the front of the
// task queue (better than setTimeout(..., 0) which queues at the back).
function yieldToMain() {
    if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
        return scheduler.yield();
    }
    return new Promise(resolve => {
        if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(resolve, { timeout: 1500 });
        } else {
            setTimeout(resolve, 0);
        }
    });
}


function renderLatestUpdatesView(financialData) {
    // Exclude NFL prediction-market games (they live under the dedicated
    // Sports filter) and earnings cards (they live under the Earnings filter).
    const filteredIndicators = financialData.indices.filter(
        ind => !(ind.category === 'Prediction Markets' && ind.game_time_iso)
            && ind.category !== 'Earnings'
    );
    // Sort by lastUpdated descending; fall back to original order if missing
    filteredIndicators.sort((a, b) => {
        const dateA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
        const dateB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
        if (dateA !== dateB) return dateB - dateA;
        return 0;
    });

    const INITIAL_COUNT = 12;
    const first = filteredIndicators.slice(0, INITIAL_COUNT);
    const rest = filteredIndicators.slice(INITIAL_COUNT);
    window.__latestRestIndicators = rest;

    return `
        <div class="category" data-category="latest-updates">
            <h2 class="category-title">
                <span class="category-icon"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg></span>
                <button type="button" class="category-name latest-updates-sort-btn" title="Sort by last updated">Latest Updates</button>
            </h2>
            <div class="indicators-grid" id="latestIndicatorsGrid">
                ${first.map(indicator => createIndicatorCard(indicator, MONTHS, MONTH_LABELS, DATA_ATTRS)).join('')}
            </div>
            ${rest.length ? `<div class="latest-more-wrap"><button type="button" class="load-more" id="loadMoreIndicators">Show ${rest.length} more</button></div>` : ''}
        </div>
    `;
}

function compareEarningsCards(a, b) {
    const rank = (indicator) => {
        const updated = indicator.lastUpdated ? new Date(indicator.lastUpdated).getTime() : 0;
        return Number.isNaN(updated) ? 0 : -updated;
    };
    const left = rank(a);
    const right = rank(b);
    if (left !== right) return left - right;
    return String(a.ticker || a.name || '').localeCompare(String(b.ticker || b.name || ''));
}

function renderCategoryView(financialData, categories, filterCategory, forceLatestSort = true) {
    let html = '';

    categories.forEach(category => {
        if (filterCategory !== 'all' && category !== filterCategory) return;

        // NFL games live under the dedicated Sports filter; exclude them from
        // the Prediction Markets category view so they only appear in Sports.
        let categoryIndicators = financialData.indices.filter(item => {
            if (item.category === category) {
                if (category === 'Prediction Markets' && item.game_time_iso) return false;
                return true;
            }
            return false;
        });

        categoryIndicators.sort((a, b) => {
            // A title-click "reset" forces a plain lastUpdated sort even for
            // categories that normally order by game kickoff (Prediction Markets)
            // or earnings schedule.
            if (forceLatestSort) {
                const dateA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
                const dateB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
                if (dateA > 0 && dateB > 0) return dateB - dateA;
                if (dateA > 0) return -1;
                if (dateB > 0) return 1;
                return a.name.localeCompare(b.name);
            }

            // Prediction Markets: NFL games (with game_time_iso) sort by next
            // upcoming first, then completed games (most recent first).
            // Non-NFL prediction markets sort by lastUpdated descending.
            if (category === 'Prediction Markets') {
                const hasGameTimeA = !!a.game_time_iso;
                const hasGameTimeB = !!b.game_time_iso;

                if (hasGameTimeA && hasGameTimeB) {
                    const isCompletedA = !!a.winner;
                    const isCompletedB = !!b.winner;

                    // Upcoming games always sort before completed games so the
                    // next game stays on top of the category.
                    if (isCompletedA !== isCompletedB) {
                        return isCompletedA ? 1 : -1;
                    }
                    if (isCompletedA && isCompletedB) {
                        const dateA = new Date(a.game_time_iso).getTime();
                        const dateB = new Date(b.game_time_iso).getTime();
                        return dateB - dateA;
                    }
                    // Both upcoming: earliest kickoff first (next game on top)
                    const dateA = new Date(a.game_time_iso).getTime();
                    const dateB = new Date(b.game_time_iso).getTime();
                    return dateA - dateB;
                }
                if (hasGameTimeA) return -1;
                if (hasGameTimeB) return 1;

                const dateA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
                const dateB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
                if (dateA > 0 && dateB > 0) return dateB - dateA;
                if (dateA > 0) return -1;
                if (dateB > 0) return 1;
                return a.name.localeCompare(b.name);
            }

            // Earnings: recently reported cards stay on top, then soonest
            // upcoming print, then remaining names by lastUpdated.
            if (category === 'Earnings') {
                return compareEarningsCards(a, b);
            }

            // Other categories: sort by lastUpdated descending
            const dateA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
            const dateB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
            if (dateA > 0 && dateB > 0) return dateB - dateA;
            if (dateA > 0) return -1;
            if (dateB > 0) return 1;
            return a.name.localeCompare(b.name);
        });

        const icon = (typeof getCategoryIcon === 'function') ? getCategoryIcon(category) : '';
        html += `
            <div class="category" data-category="${HtmlUtils.escapeAttr(category)}">
                <h2 class="category-title">
                    <span class="category-icon">${icon}</span>
                    <button type="button" class="category-name category-sort-btn" data-category="${HtmlUtils.escapeAttr(category)}" title="Reset sort for ${HtmlUtils.escapeAttr(category)}">${HtmlUtils.escapeHtml(category)}</button>
                </h2>
                <div class="indicators-grid">
                    ${categoryIndicators.map(indicator => createIndicatorCard(indicator, MONTHS, MONTH_LABELS, DATA_ATTRS)).join('')}
                </div>
            </div>
        `;
    });

    return html;
}

function handleEmptyState(container, filterCategory) {
    const visibleCategories = container.querySelectorAll('.category');
    if (visibleCategories.length === 0 && filterCategory !== 'all') {
        container.innerHTML = '<div class="empty-state"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path><path d="m8.5 8.5 5 5"></path><path d="m13.5 8.5-5 5"></path></svg><p>No indicators in this category.</p></div>';

    }
}

function makeCardsFocusable(container) {
    // Roving tabindex: only the first card is in the Tab order; arrow
    // keys move through the grid (see setupKeyboardNavigation). This
    // keeps one Tab stop for the whole grid instead of one per card.
    container.querySelectorAll('.indicator').forEach((card, index) => {
        card.setAttribute('tabindex', index === 0 ? '0' : '-1');
    });
}

/* =========================================
   Data Fetching (DIP: uses Services.dataService)
   ========================================= */

async function mergeEarningsData(data) {
    if (!ENABLE_EARNINGS || !data) return false;
    try {
        const [earningsData, tickerConfig] = await Promise.all([
            Services.dataService.fetchJSON('json/earnings.json').catch(() => null),
            Services.dataService.fetchJSON(EARNINGS_TICKERS_FILE, { noCacheBust: true, cache: 'no-cache' }).catch(() => null)
        ]);
        if (!(earningsData && earningsData.earnings && earningsData.earnings.length)) return false;

        const configuredTickers = getConfiguredTickers(tickerConfig);
        const earningsIndicators = convertEarningsToIndicators(earningsData.earnings, configuredTickers);
        data.indices = (data.indices || []).filter(item => item.category !== 'Earnings');
        if (earningsIndicators.length > 0) {
            try {
                if (!document.querySelector('link[href*="earnings-cards.css"]')) {
                    const css = document.createElement('link');
                    css.rel = 'stylesheet';
                    css.href = 'css/components/earnings-cards.css?v=20261209o';
                    document.head.appendChild(css);
                }
                await loadScriptOnce('js/earnings-cards.js?v=20261226a');
            } catch (err) {
                console.error('Failed to load earnings cards script:', err);
            }
            DashboardState.markEarningsMerged();
        }
        data.indices.push(...earningsIndicators);
        return earningsIndicators.length > 0;
    } catch (err) {
        console.error('Failed to load earnings data:', err);
        return false;
    }
}

async function mergePredictionMarkets(data) {
    try {
        const predData = await Services.dataService.fetchJSON('json/financials-prediction-markets.json').catch(() => null);
        if (predData && predData.indices) {
            data.indices = (data.indices || []).filter(item => item.category !== 'Prediction Markets');
            data.indices = data.indices.concat(predData.indices);
            return true;
        }
    } catch (err) {
        console.error('Failed to load prediction markets:', err);
    }
    return false;
}

async function fetchFinancialData() {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const initialFilter = urlParams.get('filter') || 'all';
        // A bare ?indicator= deep link (e.g. from a journal post) carries no
        // filter, so its target category data must be merged before init
        // resolves the view; otherwise init only sees the Latest view (which
        // excludes Sports/Earnings cards) and the link lands there instead
        // of on the card.
        const hasIndicatorParam = !!urlParams.get('indicator');
        const wantsEarnings = initialFilter === 'Earnings' || hasIndicatorParam;
        const wantsPredictions = initialFilter === 'Sports' || initialFilter === 'Prediction Markets' || hasIndicatorParam;

        // Kick off the Elections (FEC) fetch in parallel with the main data
        // fetch so its latency overlaps instead of adding a serial round trip
        // before the dashboard's first render.
        const fecPromise = loadScriptOnce('js/fec-data.js?v=20261221z')
            .then(() => Services.dataService.fetchJSON('json/fec-data.json').catch(() => null))
            .catch(() => null);

        const data = await Services.dataService.fetchJSON('json/financials-data.json');
        if (wantsPredictions) {
            await mergePredictionMarkets(data);
        }
        if (wantsEarnings) {
            await mergeEarningsData(data);
        }
        DashboardState.setData(data);

        // Elections (FEC) data folds in whenever it arrives instead of
        // blocking the first render; if the reader opens the Elections
        // filter before it lands, ensureLoadFEC() loads it on demand.
        fecPromise
            .then(fec => {
                if (fec) {
                    DashboardState.setFECData(fec);
                    if (currentCategory === 'Elections') {
                        renderDashboard('Elections', false);
                    }
                }
            })
            .catch(e => console.error('Could not load FEC data:', e));
        // 13F Holdings is lazy-loaded on demand: renderDashboard triggers
        // ensureLoad13F() when its filter/category is selected.

        initializeDashboard();

        const loadPredLater = async () => {
            const added = await mergePredictionMarkets(data);
            if (!added) return;
            DashboardState.setData(data);
            if (typeof setupFilters === 'function') setupFilters(data);
            const active = (document.getElementById('categories')?.dataset.filter || 'latest');
            if (active === 'Sports' || active === 'Prediction Markets') {
                renderDashboard(active, false);
                applyInitialSort();
                setupChartIconHandlers(SELECTORS, DATA_ATTRS);
                setupCategoryFilterHandlers(SELECTORS);
                setupExpandHandlers(SELECTORS);
                setupInfoHandlers(SELECTORS);
                setupCategorySortHandlers();
                makeCardsFocusable(document.getElementById('indicator-categories'));
            } else if (active === 'latest' || active === 'all') {
                // Latest first-paint renders before prediction markets merge
                // in; without this re-render, freshly updated PM cards
                // (FOMC/Cuba/Trump) never enter the Latest grid until a
                // manual filter click.
                renderDashboard('all', true);
                applyInitialSort();
                setupChartIconHandlers(SELECTORS, DATA_ATTRS);
                setupCategoryFilterHandlers(SELECTORS);
                setupExpandHandlers(SELECTORS);
                setupInfoHandlers(SELECTORS);
                setupCategorySortHandlers();
                makeCardsFocusable(document.getElementById('indicator-categories'));
            }
        };

        const schedule = (fn, timeout) => {
            if ('requestIdleCallback' in window) requestIdleCallback(() => { fn(); }, { timeout });
            else setTimeout(fn, timeout);
        };

        // Earnings is lazy-loaded on demand: renderDashboard triggers
        // ensureLoadEarnings() when its filter is selected.
        if (!wantsPredictions) schedule(loadPredLater, 2000);
    } catch (error) {
        console.error('Could not load financial data:', error);
        document.getElementById('categories').innerHTML =
            '<div class="error">Error loading financial data. Please try again later.</div>';
    }
}

/* =========================================
   Earnings Ticker Configuration (SRP)
   json/earnings-tickers.json is the source of truth for which companies the
   Earnings section tracks. Editing that file changes the page.
   ========================================= */

/** Normalized, de-duplicated ticker list from json/earnings-tickers.json.
 *  Returns null when the config is unavailable so the page can still render
 *  whatever the fetcher produced. */
function getConfiguredTickers(tickerConfig) {
    const raw = tickerConfig && Array.isArray(tickerConfig.tickers) ? tickerConfig.tickers : [];
    const tickers = [];
    raw.forEach(ticker => {
        const normalized = String(ticker || '').trim().toUpperCase();
        if (normalized && !tickers.includes(normalized)) tickers.push(normalized);
    });
    return tickers.length ? tickers : null;
}

/** Keep only the configured tickers and order them the way the config lists them. */
function orderEarningsByConfig(earnings, configuredTickers) {
    if (!configuredTickers) return earnings;

    const selected = earnings.filter(entry => configuredTickers.includes(normalizeTicker(entry.ticker)));

    const missing = configuredTickers.filter(ticker => !selected.some(entry => normalizeTicker(entry.ticker) === ticker));
    if (missing.length) {
        console.warn(`Earnings data missing for configured tickers: ${missing.join(', ')}`);
    }

    return [...selected].sort((a, b) =>
        configuredTickers.indexOf(normalizeTicker(a.ticker)) - configuredTickers.indexOf(normalizeTicker(b.ticker))
    );
}

function normalizeTicker(ticker) {
    return String(ticker || '').trim().toUpperCase();
}

function convertEarningsToIndicators(earnings, configuredTickers = null) {
    return orderEarningsByConfig(earnings, configuredTickers).map(entry => {
        const recent = (entry.recentEarnings || []);
        const latest = recent[0] || {};

        const latestQ = (entry.quarterlyFinancials || [])[0];

        // Extract CIK from filing URL or entry.cik (for S-1 filings like ANT)
        function extractCik(entry, latestQ) {
            let raw = null;
            if (entry.cik) {
                raw = String(entry.cik);
            } else {
                const url = (latestQ && latestQ.filingUrl) || entry.filingUrl || entry.source_url || '';
                const match = url.match(/\/data\/(\d+)\//);
                if (match) raw = match[1];
            }
            if (!raw) return null;
            const digits = raw.replace(/\D/g, '');
            return digits ? digits.padStart(10, '0') : null;
        }

        const indicatorCik = extractCik(entry, latestQ);

        const indicator = {
            id: `earnings-${entry.ticker.toLowerCase()}`,
            category: 'Earnings',
            agency: 'Yahoo Finance',
            cik: indicatorCik,
            source_url: latestQ?.filingUrl || entry.filingUrl || 'https://www.sec.gov/edgar/searchedgar/companysearch',
            name: entry.ticker,
            ticker: entry.ticker,
            url: entry.yahooUrl || `https://finance.yahoo.com/quote/${entry.ticker}`,
            lastUpdated: latestQ?.acceptedDate || latestQ?.filingDate || latest.reportedDate || entry.fetchedAt,
            reportedDate: latest.reportedDate || '',
            isNew: (() => {
                const d = latest.reportedDate ? new Date(latest.reportedDate) : null;
                return d ? (Date.now() - d.getTime()) < (3 * 24 * 60 * 60 * 1000) : false;
            })(),
            actualEPS: latest.actualEPS,
            estimatedEPS: latest.estimatedEPS,
            surprisePercent: latest.surprisePercent,
            nextEarningsDate: entry.nextEarningsDate || '',
            estimatedNextEPS: entry.estimatedEPS || latest.estimatedEPS,
            latestPrice: entry.latestPrice,
            change: '',
            explanation: entry.explanationOverride || buildEarningsExplanation(entry, latest),
            recentEarnings: entry.recentEarnings || [],
            quarterlyFinancials: entry.quarterlyFinancials || [],
            revenueMix: entry.revenueMix || null,
            transcriptUrl: entry.transcriptUrl || null,
            deliveries: entry.deliveries || null,
            batteryDeliveries: entry.batteryDeliveries || null,
            company: entry.company,
            sector: entry.sector,
            marketCap: entry.marketCap,
            trailingPE: entry.trailingPE,
            forwardPE: entry.forwardPE,
            pegRatio: entry.pegRatio,
            priceToSalesTrailing12Months: entry.priceToSalesTrailing12Months,
            priceToBook: entry.priceToBook,
            grossMargins: entry.grossMargins,
            operatingMargins: entry.operatingMargins,
            profitMargins: entry.profitMargins,
            returnOnAssets: entry.returnOnAssets,
            returnOnEquity: entry.returnOnEquity,
            revenueGrowth: entry.revenueGrowth,
            earningsGrowth: entry.earningsGrowth,
            revenuePerShare: entry.revenuePerShare,
            freeCashflow: entry.freeCashflow,
            operatingCashflow: entry.operatingCashflow,
            grossProfits: entry.grossProfits,
            totalCash: entry.totalCash,
            totalCashPerShare: entry.totalCashPerShare,
            totalDebt: entry.totalDebt,
            totalRevenue: entry.totalRevenue,
            debtToEquity: entry.debtToEquity,
            currentRatio: entry.currentRatio,
            quickRatio: entry.quickRatio,
            bookValue: entry.bookValue,
            sharesOutstanding: entry.sharesOutstanding,
            floatShares: entry.floatShares,
            impliedSharesOutstanding: entry.impliedSharesOutstanding,
            dividendRate: entry.dividendRate,
            dividendYield: entry.dividendYield,
            payoutRatio: entry.payoutRatio,
            fiveYearAvgDividendYield: entry.fiveYearAvgDividendYield,
            targetHighPrice: entry.targetHighPrice,
            targetLowPrice: entry.targetLowPrice,
            targetMeanPrice: entry.targetMeanPrice,
            targetMedianPrice: entry.targetMedianPrice,
            recommendationMean: entry.recommendationMean,
            numberOfAnalystOpinions: entry.numberOfAnalystOpinions,
            beta: entry.beta,
            fiftyTwoWeekHigh: entry.fiftyTwoWeekHigh,
            fiftyTwoWeekLow: entry.fiftyTwoWeekLow,
            fiftyDayAverage: entry.fiftyDayAverage,
            twoHundredDayAverage: entry.twoHundredDayAverage,
            averageVolume: entry.averageVolume,
            averageDailyVolume10Day: entry.averageDailyVolume10Day,
            previousClose: entry.previousClose,
            open: entry.open,
            regularMarketOpen: entry.regularMarketOpen,
            dayHigh: entry.dayHigh,
            dayLow: entry.dayLow,
            regularMarketDayHigh: entry.regularMarketDayHigh,
            regularMarketDayLow: entry.regularMarketDayLow,
            regularMarketVolume: entry.regularMarketVolume,
            averageVolume10days: entry.averageVolume10days,
            sharesShort: entry.sharesShort,
            sharesShortPreviousMonthDate: entry.sharesShortPreviousMonthDate,
            sharesShortPriorMonth: entry.sharesShortPriorMonth,
            dateShortInterest: entry.dateShortInterest,
            fullTimeEmployees: entry.fullTimeEmployees,
            industry: entry.industry,
            currency: entry.currency,
            recommendationKey: entry.recommendationKey,
            exDividendDate: entry.exDividendDate,
            lastDividendDate: entry.lastDividendDate,
            priceHistory: entry.priceHistory || [],
            quarterlyFinancials: entry.quarterlyFinancials || []
        };

        const prev = (() => {
            try {
                const raw = localStorage.getItem(`earnings-prev-${entry.ticker}`);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                return null;
            }
        })();

        const deltas = {};
        const metricsToTrack = [
            'marketCap', 'trailingPE', 'forwardPE', 'pegRatio',
            'priceToSalesTrailing12Months', 'priceToBook',
            'profitMargins', 'revenueGrowth', 'earningsGrowth',
            'dividendYield', 'debtToEquity', 'currentRatio', 'quickRatio',
            'bookValue', 'beta',
            'fiftyDayAverage', 'twoHundredDayAverage',
            'previousClose', 'dayHigh', 'dayLow',
            'regularMarketVolume', 'averageVolume',
            'totalRevenue', 'totalCash', 'totalDebt',
            'freeCashflow', 'operatingCashflow', 'grossProfits',
            'targetMeanPrice', 'targetMedianPrice',
            'latestPrice'
        ];

        metricsToTrack.forEach(key => {
            const curr = indicator[key];
            const old = prev && prev[key] != null ? prev[key] : null;
            if (curr != null && old != null && typeof curr === 'number' && typeof old === 'number' && old !== 0) {
                const diff = curr - old;
                const pct = (diff / Math.abs(old)) * 100;
                deltas[key] = { diff, pct, old, curr };
            }
        });

        indicator.deltas = deltas;

        try {
            const snapshot = {};
            metricsToTrack.forEach(key => {
                if (indicator[key] != null && typeof indicator[key] === 'number') {
                    snapshot[key] = indicator[key];
                }
            });
            localStorage.setItem(`earnings-prev-${entry.ticker}`, JSON.stringify(snapshot));
        } catch (e) {
            // storage full or unavailable
        }

        return indicator;
    }).filter(ind => ind.name);
}

function buildEarningsExplanation(entry, latest) {
    const parts = [];
    const company = entry.company || entry.ticker;
    
    // Company description based on sector
    if (entry.sector) {
        parts.push(`${company} operates in the ${entry.sector} sector.`);
    }
    
    // Market cap
    if (entry.marketCap) {
        const marketCap = entry.marketCap >= 1e12 ? `$${(entry.marketCap / 1e12).toFixed(2)}T` : `$${(entry.marketCap / 1e9).toFixed(1)}B`;
        parts.push(`Market cap: ${marketCap}.`);
    }
    
    // Growth metrics
    if (entry.revenueGrowth) {
        parts.push(`Revenue growth: ${(entry.revenueGrowth * 100).toFixed(0)}% year-over-year.`);
    }
    if (entry.earningsGrowth) {
        parts.push(`Earnings growth: ${(entry.earningsGrowth * 100).toFixed(0)}% year-over-year.`);
    }
    
    // Profitability
    if (entry.profitMargins) {
        parts.push(`Profit margins: ${(entry.profitMargins * 100).toFixed(0)}%.`);
    }
    
    // Valuation
    if (entry.trailingPE) {
        parts.push(`Trailing P/E: ${entry.trailingPE.toFixed(1)}.`);
    }
    if (entry.forwardPE) {
        parts.push(`Forward P/E: ${entry.forwardPE.toFixed(1)}.`);
    }
    
    // Analyst recommendations
    if (entry.targetMeanPrice) {
        parts.push(`Analyst target price: $${entry.targetMeanPrice.toFixed(2)}.`);
    }
    if (entry.recommendationMean) {
        const recMap = { 1: 'Strong Buy', 2: 'Buy', 3: 'Hold', 4: 'Sell', 5: 'Strong Sell' };
        const rec = recMap[Math.round(entry.recommendationMean)] || 'Hold';
        parts.push(`Analyst consensus: ${rec}.`);
    }
    
    // Latest earnings
    if (latest.reportedDate) {
        parts.push(`Latest earnings reported: ${latest.reportedDate}.`);
    }
    if (entry.nextEarningsDate) {
        parts.push(`Next earnings date: ${entry.nextEarningsDate}.`);
    }
    
    return parts.join(' ');
}

/* =========================================
   Dashboard Initialization (SRP: orchestrates setup)
   ========================================= */

function getLatestFinancialUpdate(financialData) {
    const updates = [
        financialData.lastUpdated,
        ...(Array.isArray(financialData.indices)
            ? financialData.indices.map(indicator => indicator.lastUpdated)
            : [])
    ];

    const latest = updates.reduce((current, value) => {
        if (typeof value !== 'string') return current;

        const timestamp = Date.parse(value);
        if (!Number.isFinite(timestamp) || (current && timestamp <= current.timestamp)) return current;
        return { value, timestamp };
    }, null);

    return latest ? latest.value : financialData.lastUpdated;
}

function setLastUpdatedBadge(value) {
    const lastUpdatedEl = document.getElementById('lastUpdated');
    if (lastUpdatedEl && value) lastUpdatedEl.textContent = `Last Updated: ${HtmlUtils.formatDate(value, 'full')}`;
}

function initializeDashboard() {
    const financialData = DashboardState.getData();

    const financialLatest = getLatestFinancialUpdate(financialData);
    setLastUpdatedBadge(financialLatest);
    // Prediction markets refresh on their own cadence (often after the
    // other indicators) and are only merged into the view on demand, so
    // check their file separately and let a newer timestamp win the badge.
    if (window.Services && Services.dataService) {
        Services.dataService.fetchJSON('json/financials-prediction-markets.json')
            .then(predData => {
                const predLatest = predData ? getLatestFinancialUpdate(predData) : null;
                if (predLatest && (!financialLatest || Date.parse(predLatest) > Date.parse(financialLatest))) {
                    setLastUpdatedBadge(predLatest);
                }
            })
            .catch(() => {});
    }
    if (typeof setupFilters === 'function') setupFilters(financialData);

    const urlParams = new URLSearchParams(window.location.search);
    let initialFilter = urlParams.get('filter') || 'all';
    const indicatorParam = urlParams.get('indicator');
    let isLatest = initialFilter === 'all' || initialFilter === 'latest';

    if (window.location.hash === '#latest-13f-filings-anchor') {
        initialFilter = '13F Holdings';
    }

    if (window.location.hash === '#fec-campaign-anchor') {
        initialFilter = 'Elections';
    }

    // Earnings and Sports cards are excluded from the Latest view, so a bare
    // ?indicator= deep link must activate their filter for the card to render.
    if (indicatorParam && isLatest) {
        const match = (financialData.indices || []).find(ind => ind.name === indicatorParam);
        if (match && match.category === 'Earnings') {
            initialFilter = 'Earnings';
            isLatest = false;
        } else if (match && match.category === 'Prediction Markets' && match.game_time_iso) {
            initialFilter = 'Sports';
            isLatest = false;
            // The Sports view only renders the selected week (default: the
            // current week), so preset it to the target game's week or the
            // card never enters the DOM for the deep link.
            const week = Number(match.week);
            if (Number.isInteger(week)) selectedSportsWeek = week;
        }
    }

    const cat = isLatest ? 'latest' : initialFilter;
    setActiveFilter(cat, !!indicatorParam);
    renderDashboard(isLatest ? 'all' : initialFilter, isLatest);
    if (indicatorParam) scrollToIndicatorByName(indicatorParam);
    applyInitialSort();

    setupChartIconHandlers(SELECTORS, DATA_ATTRS);
    setupCategoryFilterHandlers(SELECTORS);
    setupExpandHandlers(SELECTORS);
    setupInfoHandlers(SELECTORS);
    setupCategorySortHandlers();
    setupSportsWeekFilter();

    if (typeof setupStickyObserver === 'function') setupStickyObserver();
    if (typeof setupModalHandlers === 'function') setupModalHandlers();
    setupKeyboardNavigation();
}

/** Single source of truth for which filter is active.
 *  Sets data-filter on #categories and marks the correct button active. */
function setActiveFilter(category, preserveIndicator = false) {
    const categoriesEl = document.getElementById('categories');
    categoriesEl.dataset.filter = category;
    document.documentElement.removeAttribute('data-initial-filter');
    currentCategory = category;

    document.querySelectorAll('.filter-btn').forEach(btn => {
        const isActive = category === 'latest'
            ? btn.dataset.isLatest === 'true'
            : btn.dataset.category === category;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    const activeBtn = document.querySelector('.filter-btn.active');
    if (activeBtn) {
        activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }

    if (typeof syncCategoryTitleActive === 'function') syncCategoryTitleActive(category);

    if (typeof syncFilterToURL === 'function') syncFilterToURL(category, category === 'latest', preserveIndicator);
}

/* =========================================
    Section Lazy Loading (SRP)
    Loads data for below-the-fold sections only
    when they scroll into view.
    ========================================= */

// Shared loader (defined in js/html-utils.js); keep local name for readability.
const loadScriptOnce = window.HtmlUtils?.loadScriptOnce || window.loadScriptOnce || ((src) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
}));


async function ensureLoad13F() {
    if (DashboardState.is13FLoaded()) {
        if (typeof firmData !== 'undefined' && Array.isArray(firmData) && typeof initializeFirmCards === 'function') {
            initializeFirmCards();
        }
        return;
    }
    DashboardState.mark13FLoaded();
    try {
        if (!document.querySelector('link[href*="13f-holdings.css"]')) {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = 'css/components/13f-holdings.css?v=20261221z';
            document.head.appendChild(css);
        }
        await loadScriptOnce('js/13f-holdings.js?v=20261226a');
    } catch (err) {
        console.error(err);
        return;
    }
    if (typeof load13FData === 'function') await load13FData();
}

/* =========================================
   Earnings Lazy Loading (SRP)
   earnings.json is ~341 KB; only fetch/merge it
   when the Earnings filter is selected.
   ========================================= */

let _earningsLoadState = 'idle'; // idle | loading | done
function ensureLoadEarnings() {
    if (_earningsLoadState !== 'idle') return null;
    const data = DashboardState.getData();
    if (!data) { _earningsLoadState = 'done'; return null; }
    _earningsLoadState = 'loading';
    return mergeEarningsData(data)
        .then(added => {
            if (added) {
                DashboardState.setData(data);
                if (typeof setupFilters === 'function') setupFilters(data);
            }
        })
        .catch(err => console.error('Earnings lazy load failed:', err))
        .then(() => { _earningsLoadState = 'done'; });
}

/* =========================================
   Elections Lazy Loading (SRP)
   ========================================= */

let _fecLoaded = false;
async function ensureLoadFEC() {
    if (_fecLoaded) {
        const fecContainer = document.getElementById('fecCardsContainer');
        if (fecContainer && fecContainer.children.length === 0) {
            try { await loadScriptOnce('js/fec-data.js?v=20261221z'); } catch (err) { console.error(err); return; }
            if (typeof loadFECData === 'function') loadFECData();
        }
        return;
    }
    _fecLoaded = true;
    try {
        await loadScriptOnce('js/fec-data.js?v=20261221z');
    } catch (err) {
        console.error(err);
        return;
    }
    if (typeof loadFECData === 'function') loadFECData();
    if (currentCategory === 'Elections') renderDashboard('Elections', false);
}

/* =========================================
   Keyboard Navigation (SRP)
   ========================================= */

function setupKeyboardNavigation() {
    document.addEventListener('keydown', function (e) {
        const focused = document.activeElement;
        if (!focused || !focused.classList.contains('indicator')) return;

        const cards = Array.from(document.querySelectorAll('.indicator[tabindex]'))
            .filter(el => (typeof el.checkVisibility === 'function' ? el.checkVisibility() : el.offsetParent !== null));
        const idx = cards.indexOf(focused);
        if (idx === -1) return;

        let next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            next = cards[idx + 1];
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            next = cards[idx - 1];
        } else if (e.key === 'Enter') {
            const chartBtn = focused.querySelector('.chart-btn');
            if (chartBtn) chartBtn.click();
            e.preventDefault();
            return;
        }

        if (next) {
            e.preventDefault();
            focused.setAttribute('tabindex', '-1');
            next.setAttribute('tabindex', '0');
            next.focus();
            next.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    });
}

/* =========================================
   Entry Point
   ========================================= */

document.addEventListener('DOMContentLoaded', function () {
    fetchFinancialData();


    const categoriesEl = document.getElementById('categories');
    if (categoriesEl) {
        setupBadgeLinkHandlers();
    }
});
