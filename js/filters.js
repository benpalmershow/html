// Filter and UI handler logic - Simple filter bar (like news.html)
// SOLID: SRP - each module has one responsibility

let currentCategory = 'all';

const boundIconHandlers = new Set();

const DEFAULT_CATEGORY_ICON_SVG = '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"></path><path d="M18 17V9"></path><path d="M13 17V5"></path><path d="M8 17v-3"></path></svg>';

const categoryIcons = {
    'Employment Indicators': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
    'Housing Market': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>',
    'Business Indicators': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path><rect width="20" height="14" x="2" y="6" rx="2"></rect></svg>',
    'Consumer Indicators': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="21" r="1"></circle><circle cx="19" cy="21" r="1"></circle><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"></path></svg>',
    'Trade & Tariffs': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1 .6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"></path><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76"></path><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"></path><path d="M12 10v4"></path><path d="M12 2v3"></path></svg>',
    'Government': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" x2="21" y1="22" y2="22"></line><line x1="6" x2="6" y1="18" y2="11"></line><line x1="10" x2="10" y1="18" y2="11"></line><line x1="14" x2="14" y1="18" y2="11"></line><line x1="18" x2="18" y1="18" y2="11"></line><polygon points="12 2 20 7 4 7"></polygon></svg>',
    'Commodities': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"></path><path d="M12 22V12"></path><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"></path></svg>',
    'Prediction Markets': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"></polyline><polyline points="16 7 22 7 22 13"></polyline></svg>',
    'Financial Markets': DEFAULT_CATEGORY_ICON_SVG,
    'Earnings': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"></path><path d="M12 18V6"></path></svg>',
    'Elections': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 12 2 2 4-4"></path><path d="M5 7c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v12H5V7Z"></path><path d="M22 19H2"></path></svg>',
    'Sports': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path><path d="M4 22h16"></path><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"></path><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"></path><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"></path></svg>',
    '13F Holdings': '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"></path><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"></path><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"></path><path d="M10 6h4"></path><path d="M10 10h4"></path><path d="M10 14h4"></path><path d="M10 18h4"></path></svg>'
};

function getCategoryIcon(category) {
    return categoryIcons[category] || DEFAULT_CATEGORY_ICON_SVG;
}

/* =========================================
   Filter Click Handler (SRP: filter state management)
   ========================================= */

function handleFilterClick(element, category, isLatest = false) {
    if (typeof setActiveFilter === 'function') {
        setActiveFilter(isLatest ? 'latest' : category);
    }
}

function syncFilterToURL(category, isLatest, preserveIndicator = false) {
    const url = new URL(window.location);
    if (isLatest) {
        url.searchParams.set('filter', 'latest');
    } else if (category === '13F Holdings') {
        url.searchParams.set('filter', '13F Holdings');
    } else {
        url.searchParams.set('filter', category || 'all');
    }
    // Keep ?indicator= while it is still pointing at the visible card so the
    // deep link stays shareable; a user-initiated filter change drops it.
    if (!preserveIndicator) {
        // Keep ?indicator= while its card stays visible under the new filter
        // so shared deep links survive filter changes; drop it otherwise.
        const indicatorName = url.searchParams.get('indicator');
        const data = (typeof DashboardState !== 'undefined' && DashboardState.getData)
            ? DashboardState.getData() : null;
        const ind = indicatorName && data && Array.isArray(data.indices)
            ? data.indices.find(i => i.name === indicatorName) : null;
        if (!indicatorVisibleInFilter(ind, isLatest ? 'latest' : category)) {
            url.searchParams.delete('indicator');
        }
    }
    history.replaceState(null, '', url);
}

/** Whether an indicator card renders under the given active filter. */
function indicatorVisibleInFilter(indicator, filter) {
    if (!indicator) return false;
    const isSportsGame = indicator.category === 'Prediction Markets' && indicator.game_time_iso;
    if (filter === 'latest' || filter === 'all') {
        if (isSportsGame) return false;
        if (filter === 'latest' && indicator.category === 'Earnings') return false;
        return true;
    }
    if (filter === 'Sports') return isSportsGame;
    return indicator.category === filter;
}

/* =========================================
   Main Filter Setup (delegates to focused modules)
   ========================================= */

function setupFilters(financialData) {
     const categories = [...new Set(financialData.indices.map(item => item.category))];
     const filtersContainer = document.getElementById('financials-filters');

     if (!filtersContainer) return;

      // Check if there's a nested .filters element for buttons, otherwise use the container
      const buttonsContainer = filtersContainer.querySelector('.filters') || filtersContainer;

      // Guard: if filter buttons are already built and bound, don't wipe and
      // rebuild them. setupFilters can be re-invoked when deferred data merges
      // in (e.g. loadPredLater after 2s); rebuilding the filter bar HTML causes
      // visible flicker for no visible change.
      if (buttonsContainer.dataset.filterBound === 'true') return;

      buttonsContainer.innerHTML = '';

const createFilterBtn = (id, icon, text, isLatest = false) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `filter-btn ${id === 'all' ? 'active' : ''}`;
          btn.dataset.category = id;
          if (isLatest) btn.dataset.isLatest = 'true';
          btn.setAttribute('aria-pressed', id === 'all' ? 'true' : 'false');
          btn.setAttribute('aria-label', `Filter by ${text}`);
          btn.title = text;
          btn.innerHTML = `${icon}<span class="filter-text">${HtmlUtils.escapeHtml(text)}</span>`;
          return btn;
      };

      // Build buttons in a fragment to avoid repeated layout work.
      const frag = document.createDocumentFragment();
      frag.appendChild(createFilterBtn('all', '<svg class="filter-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" x2="21" y1="6" y2="6"></line><line x1="8" x2="21" y1="12" y2="12"></line><line x1="8" x2="21" y1="18" y2="18"></line><line x1="3" x2="3.01" y1="6" y2="6"></line><line x1="3" x2="3.01" y1="12" y2="12"></line><line x1="3" x2="3.01" y1="18" y2="18"></line></svg>', 'All'));
      frag.appendChild(createFilterBtn('Sports', getCategoryIcon('Sports'), 'Sports'));

      categories.forEach(category => {
        frag.appendChild(createFilterBtn(category, getCategoryIcon(category), category));
      });

      // Earnings data lazy-loads on selection, so its button must exist
      // before the category is present in the data.
      if (!categories.includes('Earnings')) {
        frag.appendChild(createFilterBtn('Earnings', getCategoryIcon('Earnings'), 'Earnings'));
      }
      frag.appendChild(createFilterBtn('13F Holdings', getCategoryIcon('13F Holdings'), '13F Holdings'));
      frag.appendChild(createFilterBtn('Elections', getCategoryIcon('Elections'), 'Elections'));
      buttonsContainer.appendChild(frag);

      // setupFilters() re-runs when deferred data (earnings, prediction
      // markets) merges in; the container persists, so only bind the
      // delegated listener once or every filter click would re-render
      // multiple times.
      if (buttonsContainer.dataset.filterBound === 'true') return;
      buttonsContainer.dataset.filterBound = 'true';

      // Use event delegation on the buttons container
      buttonsContainer.addEventListener('click', function (e) {
          const btn = e.target.closest('.filter-btn');
          if (!btn) return;

          buttonsContainer.querySelectorAll('.filter-btn').forEach(b => {
              b.classList.remove('active');
              b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');

          const category = btn.dataset.category;
const isLatest = btn.dataset.isLatest === 'true' || category === 'all';

            handleFilterClick(btn, category, isLatest);
            renderDashboard(isLatest ? 'all' : category, isLatest, true);
            if (typeof syncCategoryTitleActive === 'function') {
                syncCategoryTitleActive(isLatest ? 'latest' : category);
            }
            window.scrollTo(0, 0);
      });

 }

/* =========================================
   Icon Handlers (SRP: UI interactions)
   ========================================= */

function setupIconHandlers(selector, handler) {
    if (boundIconHandlers.has(selector)) return;
    boundIconHandlers.add(selector);

    document.addEventListener('click', function (e) {
        const icon = e.target.closest(selector);
        if (icon) {
            e.preventDefault();
            e.stopPropagation();
            handler.call(icon);
        }
    });
}

function setupCategoryFilterHandlers(SELECTORS) {
    setupIconHandlers(SELECTORS.CATEGORY_FILTER_BTN, function () {
        const category = this.dataset.category;
        if (!category) return;

        // Reuse the filter bar button so active state, URL sync, and the
        // re-render all stay in one place.
        const filterBtn = document.querySelector(`${SELECTORS.FILTER_BTN}[data-category="${CSS.escape(category)}"]`);
        if (filterBtn) {
            filterBtn.click();
            return;
        }

        if (typeof setActiveFilter === 'function') setActiveFilter(category);
        if (typeof renderDashboard === 'function') renderDashboard(category, false);
    });
}

function setupChartIconHandlers(SELECTORS, DATA_ATTRS) {
    setupIconHandlers(SELECTORS.CHART_BTN, async function () {
        const indicator = this.closest(SELECTORS.INDICATOR);
        const indicatorName = indicator.getAttribute(DATA_ATTRS.INDICATOR_NAME);
        if (typeof toggleChartOverlay !== 'function') {
            try {
                const loadOnce = window.HtmlUtils?.loadScriptOnce || window.loadScriptOnce;
                if (typeof loadOnce === 'function') {
                    await loadOnce('js/charts.js?v=20261221z');
                } else {
                    await new Promise((resolve, reject) => {
                        const s = document.createElement('script');
                        s.src = 'js/charts.js?v=20261221z';
                        s.onload = resolve; s.onerror = reject;
                        document.head.appendChild(s);
                    });
                }
            } catch (err) {
                console.error('Failed to load charts:', err);
                return;
            }
        }
        if (typeof toggleChartOverlay === 'function') {
            toggleChartOverlay(indicator, indicatorName);
        }
    });
}

function setupExpandHandlers(SELECTORS) {
    setupIconHandlers(SELECTORS.EXPAND_TOGGLE, function () {
        const indicator = this.closest(SELECTORS.INDICATOR);
        const isExpanded = indicator.classList.toggle('expanded');
        this.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        if (isExpanded) {
            if (typeof ensureIndicatorHistory === 'function') ensureIndicatorHistory(indicator);
            if (typeof EarningsCards !== 'undefined' && typeof EarningsCards.ensureHistory === 'function') {
                EarningsCards.ensureHistory(indicator);
            }
        }
    });
}

function setupInfoHandlers(SELECTORS) {
    setupIconHandlers(SELECTORS.INFO_TOGGLE, function () {
        const indicator = this.closest(SELECTORS.INDICATOR);
        const isOpen = indicator.classList.toggle('explanation-open');
        this.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        this.classList.toggle('active', isOpen);
    });
}

/* =========================================
   Modal & Search (SRP: separated concerns)
   ========================================= */

function setupModalHandlers() {
    const modal = document.getElementById('chartModal');
    if (!modal || modal.dataset.handlersBound === 'true') return;
    modal.dataset.handlersBound = 'true';

    const closeBtn = document.getElementById('closeChartModal');
    if (closeBtn) closeBtn.addEventListener('click', () => { hideChartModal(modal); });

    modal.addEventListener('click', (e) => {
        if (e.target === modal) hideChartModal(modal);
    });

    modal.addEventListener('cancel', (e) => {
        e.preventDefault();
        hideChartModal(modal);
    });
}

function supportsTopLayerExit() {
    return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

function canTransitionDisplay() {
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false;
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    const result = getComputedStyle(probe).display === 'block';
    probe.remove();
    return result;
}

function showChartModal(modal) {
    modal._returnFocusTo = document.activeElement;
    modal.showModal();
    document.body.style.overflow = 'hidden';
    const focusable = modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    const firstFocusable = focusable[0];
    const lastFocusable = focusable[focusable.length - 1];
    setTimeout(() => firstFocusable?.focus(), 0);

    const trapFocus = (e) => {
        if (e.key !== 'Tab') return;
        if (e.shiftKey && document.activeElement === firstFocusable) {
            e.preventDefault();
            lastFocusable?.focus();
        } else if (!e.shiftKey && document.activeElement === lastFocusable) {
            e.preventDefault();
            firstFocusable?.focus();
        }
    };
    modal._trapFocusHandler = trapFocus;
    modal.addEventListener('keydown', trapFocus);
}

async function hideChartModal(modal) {
    if (!supportsTopLayerExit()) {
        modal.setAttribute('data-closing', '');
        const animations = modal.getAnimations({ subtree: true });
        if (animations.length > 0) {
            await Promise.race([
                Promise.allSettled(animations.map((a) => a.finished)),
                new Promise((r) => setTimeout(r, 2000)),
            ]);
        }
        if (!modal.hasAttribute('data-closing')) return;
        modal.removeAttribute('data-closing');
    }
    modal.close();
    document.body.style.overflow = '';
    if (modal._trapFocusHandler) {
        modal.removeEventListener('keydown', modal._trapFocusHandler);
    }
    if (modal._returnFocusTo && modal._returnFocusTo.isConnected) {
        modal._returnFocusTo.focus();
    }
}

function setupStickyObserver() {
    const filters = document.getElementById('financials-filters');
    if (!filters) return;

    const observer = new IntersectionObserver(
        ([entry]) => { filters.classList.toggle('stuck', !entry.isIntersecting); },
        { threshold: 1.0, rootMargin: '-1px 0px 0px 0px' }
    );

    const sentinel = document.createElement('div');
    sentinel.style.height = '1px';
    sentinel.style.marginBottom = '-1px';
    filters.parentNode.insertBefore(sentinel, filters);
    observer.observe(sentinel);
}
