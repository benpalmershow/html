// Compact "Latest numbers" row rendered in each entry footer.
// Loads financials data once and fills every footer item container.
(function () {
  'use strict';

  const MONTHS = [
    { key: 'january', short: 'Jan' },
    { key: 'february', short: 'Feb' },
    { key: 'march', short: 'Mar' },
    { key: 'april', short: 'Apr' },
    { key: 'may', short: 'May' },
    { key: 'june', short: 'Jun' },
    { key: 'july', short: 'Jul' },
    { key: 'august', short: 'Aug' },
    { key: 'september', short: 'Sep' },
    { key: 'october', short: 'Oct' },
    { key: 'november', short: 'Nov' },
    { key: 'december', short: 'Dec' }
  ];

  function latestMonthlyValue(indicator) {
    const yearKeys = Object.keys(indicator)
      .filter(function (k) { return /^\d{4}$/.test(k) && indicator[k] && typeof indicator[k] === 'object'; })
      .sort()
      .reverse();
    for (let i = 0; i < yearKeys.length; i++) {
      const year = yearKeys[i];
      const data = indicator[year];
      for (let m = MONTHS.length - 1; m >= 0; m--) {
        const raw = data[MONTHS[m].key];
        if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
          return { value: String(raw).trim(), month: MONTHS[m].short, year: year };
        }
      }
    }
    return null;
  }

  const MAX_NUMBERS = 20;

  function pickLatest(data) {
    if (!data || !Array.isArray(data.indices)) return [];
    return data.indices.slice()
      .sort(function (a, b) {
        return String(b.lastUpdated || '').localeCompare(String(a.lastUpdated || ''));
      })
      .map(function (indicator) {
        const latest = latestMonthlyValue(indicator);
        return latest ? { indicator: indicator, latest: latest } : null;
      })
      .filter(Boolean)
      .slice(0, MAX_NUMBERS);
  }

  function createSeparator() {
    const sep = document.createElement('span');
    sep.className = 'numbers-strip-separator';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '|';
    return sep;
  }

  function buildItem(entry) {
    const name = String(entry.indicator.name || '').trim();
    if (!name) return null;

    const link = document.createElement('a');
    link.className = 'numbers-strip-item';
    link.href = '/financials.html?indicator=' + encodeURIComponent(name);
    link.title = name + ': ' + entry.latest.value + ' (' + entry.latest.month + ' ' + entry.latest.year + ')';

    const nameEl = document.createElement('span');
    nameEl.className = 'numbers-strip-name';
    nameEl.textContent = name;

    const valueEl = document.createElement('span');
    valueEl.className = 'numbers-strip-value';
    valueEl.textContent = entry.latest.value;

    const monthEl = document.createElement('span');
    monthEl.className = 'numbers-strip-month';
    monthEl.textContent = entry.latest.month;

    link.append(nameEl, valueEl, monthEl);
    return link;
  }

  function updateScrollMask(itemsEl) {
    if (!itemsEl) return;
    const max = itemsEl.scrollWidth - itemsEl.clientWidth;
    const atStart = itemsEl.scrollLeft <= 1;
    const atEnd = max <= 1 || itemsEl.scrollLeft >= max - 1;
    itemsEl.classList.toggle('is-start', atStart);
    itemsEl.classList.toggle('is-end', atEnd);
  }

  function prepareStrip(itemsEl) {
    if (!itemsEl || itemsEl.dataset.maskReady === 'true') return;
    itemsEl.dataset.maskReady = 'true';
    itemsEl.tabIndex = 0;
    itemsEl.setAttribute('role', 'region');
    itemsEl.setAttribute('aria-label', 'Latest numbers, scrollable');
    itemsEl.addEventListener('scroll', function () { updateScrollMask(itemsEl); }, { passive: true });
    updateScrollMask(itemsEl);
  }

  function resetStrips(root) {
    if (!root) return;
    root.querySelectorAll('.numbers-strip-items').forEach(function (itemsEl) {
      itemsEl.scrollLeft = 0;
      updateScrollMask(itemsEl);
    });
  }

  document.addEventListener('numbers:reset', function (event) {
    const target = event.target;
    resetStrips(target instanceof Element ? target : document);
  }, true);

  let resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      document.querySelectorAll('.numbers-strip-items').forEach(updateScrollMask);
    }, 100);
  });

  let latestIndices = null;

  function renderItems(itemsEl) {
    if (!itemsEl) return;
    // Fetch numbers data only when a strip actually exists; getData()
    // applies to every strip once the fetch resolves.
    if (!latestIndices) { getData(); return; }
    prepareStrip(itemsEl);
    if (itemsEl.dataset.loaded === 'true') return;

    const entries = pickLatest({ indices: latestIndices });
    if (!entries.length) return;

    const items = entries.map(function (entry) {
      return buildItem(entry);
    }).filter(Boolean);
    if (!items.length) return;

    const fragment = document.createDocumentFragment();
    items.forEach(function (item, index) {
      if (index > 0) fragment.appendChild(createSeparator());
      fragment.appendChild(item);
    });
    if (!fragment.childNodes.length) return;

    itemsEl.appendChild(fragment);
    itemsEl.dataset.loaded = 'true';
    itemsEl.scrollLeft = 0;
    updateScrollMask(itemsEl);

    const wrap = itemsEl.closest('.entry-footer-numbers');
    if (wrap) wrap.hidden = false;
  }

  function applyAll(root) {
    root.querySelectorAll('.numbers-strip-items').forEach(renderItems);
  }

  function getData() {
    if (!getData.promise) {
      getData.promise = fetch('/json/financials-data.json')
        .then(function (response) { return response.ok ? response.json() : Promise.reject(response.status); })
        .then(function (data) {
          latestIndices = data && data.indices;
          applyAll(document);
        })
        .catch(function () {
          latestIndices = null;
        });
    }
    return getData.promise;
  }

  function start() {
    const feed = document.getElementById('feed');
    if (!feed) return;

    applyAll(feed);

    new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        mutation.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          if (node.matches && node.matches('.numbers-strip-items')) {
            renderItems(node);
          } else if (node.querySelectorAll) {
            applyAll(node);
          }
        });
      });
    }).observe(feed, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();