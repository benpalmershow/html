// Filter and UI handler logic - Simple filter bar (like news.html)
// SOLID: SRP - each module has one responsibility

let currentCategory = 'all';

const boundIconHandlers = new Set();

const DEFAULT_CATEGORY_ICON = 'bar-chart-2';

const categoryIconNames = {
    'Employment Indicators': 'users',
    'Housing Market': 'home',
    'Business Indicators': 'briefcase',
    'Consumer Indicators': 'shopping-cart',
    'Trade & Tariffs': 'ship',
    'Government': 'landmark',
    'Commodities': 'package',
    'Prediction Markets': 'trending-up',
    'Financial Markets': 'bar-chart-2',
    'Earnings': 'circle-dollar-sign',
    'Elections': 'vote'
};

function getCategoryIconName(category) {
    return categoryIconNames[category] || DEFAULT_CATEGORY_ICON;
}

const categoryIcons = Object.fromEntries(
    Object.entries(categoryIconNames).map(([category, name]) => [category, `<i data-lucide="${name}" class="filter-icon"></i>`])
);

/* =========================================
   Filter Click Handler (SRP: filter state management)
   ========================================= */

function updateActiveElements(selector, predicate) {
    document.querySelectorAll(selector).forEach(el => {
        el.classList.remove('active');
        if (predicate(el)) el.classList.add('active');
    });
}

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
        url.searchParams.delete('indicator');
    }
    history.replaceState(null, '', url);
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
          btn.innerHTML = `${icon}<span class="filter-text">${text}</span>`;
          return btn;
      };

      // Create buttons
      const allBtn = createFilterBtn('all', '<i data-lucide="list" class="filter-icon"></i>', 'All');
      buttonsContainer.appendChild(allBtn);

      const sportsBtn = createFilterBtn('Sports', '<i data-lucide="trophy" class="filter-icon"></i>', 'Sports');
      buttonsContainer.appendChild(sportsBtn);

       categories.forEach(category => {
         const icon = categoryIcons[category] || `<i data-lucide="${getCategoryIconName(category)}" class="filter-icon"></i>`;
         const btn = createFilterBtn(category, icon, category);
         buttonsContainer.appendChild(btn);
     });

      const th13fBtn = createFilterBtn('13F Holdings', '<i data-lucide="building-2" class="filter-icon"></i>', '13F Holdings');
      buttonsContainer.appendChild(th13fBtn);

      const fecBtn = createFilterBtn('Elections', '<i data-lucide="vote" class="filter-icon"></i>', 'Elections');
      buttonsContainer.appendChild(fecBtn);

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

     if (typeof lucide !== 'undefined') lucide.createIcons();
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
    setupIconHandlers(SELECTORS.CHART_BTN, function () {
        const indicator = this.closest(SELECTORS.INDICATOR);
        const indicatorName = indicator.getAttribute(DATA_ATTRS.INDICATOR_NAME);
        toggleChartOverlay(indicator, indicatorName);
    });
}

function setupExpandHandlers(SELECTORS) {
    setupIconHandlers(SELECTORS.EXPAND_TOGGLE, function () {
        const indicator = this.closest(SELECTORS.INDICATOR);
        const isExpanded = indicator.classList.toggle('expanded');
        this.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        if (isExpanded && typeof EarningsCards !== 'undefined' && typeof EarningsCards.ensureHistory === 'function') {
            EarningsCards.ensureHistory(indicator);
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
}

function toggleCollapse(sectionId) {
    const content = document.getElementById(sectionId + '-content');
    const toggle = document.getElementById(sectionId + '-toggle');
    content?.classList.toggle('collapsed');
    toggle?.classList.toggle('collapsed');
    if (toggle) toggle.textContent = content?.classList.contains('collapsed') ? '▲' : '▼';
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
