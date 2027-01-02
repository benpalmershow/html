// Shared HTML, Markdown, and text helpers used by content renderers.
// Provides window.HtmlUtils and window.DataUtils globals for site-wide use.
// Module boundaries:
//   - HtmlUtils: HTML sanitization, URL safety, markdown parsing, date formatting
//   - DataUtils: Financial/indicator math, MoM/YoY calculations, data point lookup
//
// Loading order note: date-utils.js should be loaded before html-utils.js
// for shared DATE_UTILS module, but html-utils.js is self-contained if loaded alone.
//
// Canonical namespace: window.HtmlUtils (HTML/sanitization module)
// Globals are kept for backward compatibility with existing callers.
// For module system modernization - see js/date-utils.js for shared alternatives.
(function () {
  'use strict';

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // escapeHtml also escapes quotes, so it is safe inside double-quoted
  // attributes. This alias keeps attribute call sites easy to read.
  function escapeAttr(text) {
    return escapeHtml(text);
  }

  // Only http(s) URLs (absolute or site-relative) may become links. Data
  // from outside sources must never turn into javascript:/data: links.
  function safeUrl(url) {
    const raw = String(url ?? '').trim();
    if (!raw) return '#';
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    try {
      const parsed = new URL(raw, window.location.href);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:')
        ? parsed.href
        : '#';
    } catch {
      return '#';
    }
  }

  // The template-based fallback sanitizer runs once per rendered card on
  // pages that re-render often (filter switches), so identical explanation
  // strings would be re-parsed every time. Cache results; DOMPurify output
  // is only cached implicitly by never reaching this path when it is loaded.
  const sanitizeCache = new Map();
  const SANITIZE_CACHE_MAX = 500;

  function sanitizeHtml(html, options = {}) {
    if (!html) return '';

    const config = {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta', 'base'],
      ...(options.dompurify || {})
    };

    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(html, config);
    }

    if (!options.dompurify) {
      const cached = sanitizeCache.get(html);
      if (cached !== undefined) return cached;
    }

    const template = document.createElement('template');
    template.innerHTML = html;
    template.content.querySelectorAll(config.FORBID_TAGS.join(',')).forEach(node => node.remove());

    template.content.querySelectorAll('animate, set, mpath').forEach(node => node.remove());

    const urlAttrs = ['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'background', 'ping', 'cite'];
    template.content.querySelectorAll('*').forEach(node => {
      Array.from(node.attributes).forEach(attr => {
        const name = attr.name.toLowerCase();

        if (name.startsWith('on') || name === 'srcdoc') {
          node.removeAttribute(attr.name);
          return;
        }

        // Browsers ignore spaces/tabs/control chars inside URL schemes
        // ("java\tscript:" still runs), so strip them before checking.
        if (urlAttrs.includes(name)) {
          const normalized = attr.value.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
          if (/^(javascript|vbscript):/.test(normalized) || normalized.startsWith('data:text/html')) {
            node.removeAttribute(attr.name);
          }
        }
      });
    });

    const result = template.innerHTML;
    if (!options.dompurify) {
      if (sanitizeCache.size >= SANITIZE_CACHE_MAX) sanitizeCache.clear();
      sanitizeCache.set(html, result);
    }
    return result;
  }

  function parseFrontmatter(md) {
    const metadata = {};
    const match = String(md || '').match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
    if (!match) return { metadata, contentMd: String(md || '').trim() };

    const [, frontmatter, contentMd] = match;
    frontmatter.split('\n').forEach(line => {
      const colon = line.indexOf(':');
      if (colon > -1) {
        const key = line.slice(0, colon).trim();
        let value = line.slice(colon + 1).trim();
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        metadata[key] = value;
      }
    });

    return { metadata, contentMd: contentMd.trim() };
  }

  function formatRelativeDate(dateString) {
    if (!dateString) return '';

    const parsedDate = new Date(`${dateString}T00:00:00`);
    if (Number.isNaN(parsedDate.getTime())) return dateString;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const articleDay = new Date(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate());
    const diffDays = Math.round((articleDay.getTime() - today.getTime()) / 86400000);
    const absDays = Math.abs(diffDays);

    if (diffDays === 0) return 'today';
    if (diffDays === -1) return '1 day ago';
    if (diffDays === 1) return 'tomorrow';
    if (absDays < 30) return diffDays < 0 ? `${absDays} days ago` : `in ${absDays} days`;

    const diffMonths = (articleDay.getFullYear() - today.getFullYear()) * 12 + (articleDay.getMonth() - today.getMonth());
    const absMonths = Math.abs(diffMonths);

    if (absMonths < 12) {
      if (absMonths === 0) return diffDays < 0 ? `${absDays} days ago` : `in ${absDays} days`;
      return diffMonths < 0 ? `${absMonths} month${absMonths === 1 ? '' : 's'} ago` : `in ${absMonths} month${absMonths === 1 ? '' : 's'}`;
    }

    const diffYears = articleDay.getFullYear() - today.getFullYear();
    const absYears = Math.abs(diffYears);
    return diffYears < 0 ? `${absYears} year${absYears === 1 ? '' : 's'} ago` : `in ${absYears} year${absYears === 1 ? '' : 's'}`;
  }

  async function ensureHtmlSanitizer() {
    if (window.DOMPurify) return;

    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/dompurify@3.2.6/dist/purify.min.js';
      script.integrity = 'sha384-JEyTNhjM6R1ElGoJns4U2Ln4ofPcqzSsynQkmEc/KGy6336qAZl70tDLufbkla+3';
      script.crossOrigin = 'anonymous';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load HTML sanitizer'));
      document.head.appendChild(script);
    });
  }

  function titleCaseCategory(category) {
    if (!category) return '';
    return category.charAt(0).toUpperCase() + category.slice(1);
  }

  // Date strings repeat heavily across indicator cards (shared market
  // snapshot dates), so memoize the locale formatting which is the expensive
  // part of these helpers.
  const formatDateCache = new Map();
  const FORMAT_DATE_CACHE_MAX = 2000;

  function formatDate(dateString, formatType = 'full') {
    const cacheKey = formatType + '|' + dateString;
    const cached = formatDateCache.get(cacheKey);
    if (cached !== undefined) return cached;

    let date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      const [year, month, day] = dateString.split('-').map(Number);
      date = new Date(year, month - 1, day);
    } else {
      date = new Date(dateString);
    }
    const result = formatType === 'short'
      ? date.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
      : date.toLocaleDateString('en-US', {
          year: 'numeric', month: 'long', day: 'numeric',
          hour: '2-digit', minute: '2-digit'
        });
    if (formatDateCache.size >= FORMAT_DATE_CACHE_MAX) {
    // Optional: log cache clearing for debugging (remove in production)
    // console.log('Date format cache cleared, size:', formatDateCache.size);
    formatDateCache.clear();
};
    formatDateCache.set(cacheKey, result);
    return result;
  }

  function formatDateShort(date) {
    // The "today" branch depends on the current day, so include it in the key
    // to keep labels correct if a tab stays open across midnight.
    const cacheKey = date + '|' + new Date().toDateString();
    const cached = formatDateCache.get('short|' + cacheKey);
    if (cached !== undefined) return cached;

    const dateStr = date.includes('T') ? date : date + 'T00:00:00Z';
    const parsedDate = new Date(dateStr);
    const now = new Date();
    const result = parsedDate.toDateString() === now.toDateString()
      ? parsedDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'
      : parsedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (formatDateCache.size >= FORMAT_DATE_CACHE_MAX) {
    // Optional: log cache clearing for debugging (remove in production)
    // console.log('Date format cache cleared, size:', formatDateCache.size);
    formatDateCache.clear();
};
    formatDateCache.set('short|' + cacheKey, result);
    return result;
  }

  function formatTimeAgoCompact(dateString) {
    const postDate = new Date(dateString);
    if (Number.isNaN(postDate.getTime())) return '';
    const now = new Date();
    const diffMins = Math.floor((now - postDate) / 60000);
    if (diffMins < 1) return 'now';
    if (diffMins < 60) return `${diffMins}m`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h`;
    if (diffMins < 10080) return `${Math.floor(diffMins / 1440)}d`;
    return postDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function parseJournalDateParts(dateString) {
    const parts = String(dateString || '').split('/');
    if (parts.length !== 3) return new Date(0);
    const month = Number.parseInt(parts[0], 10);
    const day = Number.parseInt(parts[1], 10);
    const year = Number.parseInt(parts[2], 10);
    if (Number.isNaN(month) || Number.isNaN(day) || Number.isNaN(year)) return new Date(0);
    return new Date(2000 + year, month - 1, day);
  }

  function formatJournalTimeAgo(date, time) {
    const now = new Date();
    let entryDateTime;
    if (date) {
      entryDateTime = parseJournalDateParts(date);
      if (time) {
        const [hours, minutes] = String(time).split(':').map(Number);
        entryDateTime = new Date(entryDateTime.getFullYear(), entryDateTime.getMonth(), entryDateTime.getDate(), hours, minutes);
      }
    }
    if (!entryDateTime || entryDateTime.getTime() <= 0) return '';
    const diffMins = Math.floor((now - entryDateTime) / 60000);
    if (diffMins < 1) return 'now';
    if (diffMins < 60) return `${diffMins}m`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h`;
    if (diffMins < 10080) return `${Math.floor(diffMins / 1440)}d`;
    return entryDateTime.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function parseNumericValue(value) {
    if (value === null || value === undefined || value === '') return null;
    const text = String(value).trim().replace(/,/g, '');
    const match = text.match(/[-+]?\d*\.?\d+/);
    if (!match) return null;
    let num = Number.parseFloat(match[0]);
    if (Number.isNaN(num)) return null;
    const suffix = text.slice((match.index || 0) + match[0].length).trim().charAt(0).toUpperCase();
    if (suffix === 'K') num *= 1_000;
    if (suffix === 'M') num *= 1_000_000;
    if (suffix === 'B') num *= 1_000_000_000;
    return num;
  }

  // Binary yes/no markets store their odds under a canonical "yes"/"no" pair.
  // Older snapshots and top-level fields use the "_odds"/"_probability" variants.
  const BINARY_YES_KEYS = ['yes', 'yes_odds', 'yes_probability'];
  const BINARY_NO_KEYS = ['no', 'no_odds', 'no_probability'];

  // Returns { yes, no } for a probability snapshot entry, or null when the
  // entry does not carry a complete yes/no pair.
  function getBinaryPair(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const yesKey = BINARY_YES_KEYS.find((key) => entry[key] !== undefined && entry[key] !== null && entry[key] !== '');
    const noKey = BINARY_NO_KEYS.find((key) => entry[key] !== undefined && entry[key] !== null && entry[key] !== '');
    if (!yesKey || !noKey) return null;
    return { yes: entry[yesKey], no: entry[noKey] };
  }

  // Sorted (newest first) list of [date, { yes, no }] for a binary market.
  // Entries without a complete pair are skipped so malformed snapshots never
  // render as "undefined".
  function getBinaryProbabilityEntries(indicator) {
    const probabilities = indicator && (indicator.probabilities || indicator.propabilities);
    if (!probabilities || typeof probabilities !== 'object') return [];
    return Object.entries(probabilities)
      .map(([date, entry]) => [date, getBinaryPair(entry)])
      .filter(([, pair]) => pair !== null)
      .sort(([a], [b]) => new Date(b) - new Date(a));
  }

  // Converts an odds/probability token into a percentage number usable as a CSS
  // width. Handles cent tokens ("14¢"), percentages ("14%"), plain percentage
  // points ("14") and ratio-style decimals (0.14 -> 14).
  function probabilityPercent(value) {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'number') {
      const scaled = value > 0 && value <= 1 ? value * 100 : value;
      return Math.min(100, Math.max(0, scaled));
    }
    const text = String(value).trim();
    const match = text.match(/[-+]?\d*\.?\d+/);
    if (!match) return 0;
    let num = Number.parseFloat(match[0]);
    if (!Number.isFinite(num)) return 0;
    const isScaled = text.indexOf('¢') === -1 && text.indexOf('%') === -1;
    if (isScaled && num > 0 && num < 1) num *= 100;
    return Math.min(100, Math.max(0, num));
  }

  async function waitForMarked() {
    if (window.marked) return;

    if (window.loadMarked && typeof window.loadMarked === 'function') {
      await window.loadMarked();
      return;
    }

    await new Promise(resolve => {
      let attempts = 0;
      const checkInterval = setInterval(() => {
        attempts++;
        if (window.marked || attempts >= 50) {
          clearInterval(checkInterval);
          resolve();
        }
      }, 100);
    });
  }

  async function loadComponentHtml(path) {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error(`Failed to load component: ${path}`);
    }
    return response.text();
  }

  async function loadComponentToElement(path, selector) {
    try {
      const html = await loadComponentHtml(path);
      const element = typeof selector === 'string' ? document.querySelector(selector) : selector;
      if (element) {
        element.innerHTML = html;
      }
    } catch (error) {
      console.error(`Failed to load component ${path}:`, error);
    }
  }

  async function injectHeadElements(path) {
    try {
      const html = await loadComponentHtml(path);
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = html;
      const elements = tempDiv.querySelectorAll('meta, link');
      elements.forEach(element => {
        document.head.appendChild(element.cloneNode(true));
      });
    } catch (error) {
      console.error(`Failed to load head elements from ${path}:`, error);
    }
  }

  async function injectScriptsFromComponent(path) {
    try {
      const html = await loadComponentHtml(path);
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = html;
      const scriptElements = tempDiv.querySelectorAll('script');
      scriptElements.forEach(script => {
        const newScript = document.createElement('script');
        newScript.textContent = script.textContent;
        Object.keys(script.attributes).forEach(attrName => {
          const attr = script.attributes[attrName];
          if (attr.name !== 'type' || attr.value !== 'module') {
            newScript.setAttribute(attr.name, attr.value);
          }
        });
        document.head.appendChild(newScript);
      });
    } catch (error) {
      console.error(`Failed to load scripts from component ${path}:`, error);
    }
  }

  const _scriptLoads = {};
  function loadScriptOnce(src) {
    const absoluteSrc = new URL(src, document.baseURI).href;
    if (_scriptLoads[absoluteSrc]) return _scriptLoads[absoluteSrc];
    const alreadyLoaded = Array.from(document.scripts).some(
      script => script.src && new URL(script.src, document.baseURI).href === absoluteSrc
    );
    if (alreadyLoaded) {
      _scriptLoads[absoluteSrc] = Promise.resolve();
      return _scriptLoads[absoluteSrc];
    }
    _scriptLoads[absoluteSrc] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });
    return _scriptLoads[absoluteSrc];
  }

  window.HtmlUtils = {
    escapeHtml,
    escapeAttr,
    safeUrl,
    sanitizeHtml,
    parseFrontmatter,
    formatRelativeDate,
    ensureHtmlSanitizer,
    titleCaseCategory,
    formatDate,
    formatDateShort,
    formatTimeAgoCompact,
    formatJournalTimeAgo,
    parseNumericValue,
    getBinaryPair,
    getBinaryProbabilityEntries,
    probabilityPercent,
    waitForMarked,
    loadComponentHtml,
    loadComponentToElement,
    injectHeadElements,
    injectScriptsFromComponent,
    loadScriptOnce
  };

  // Backward-compatible global for legacy callers.
  if (typeof window.loadScriptOnce !== 'function') {
    window.loadScriptOnce = loadScriptOnce;
  }
})();

// --- Merged from js/utils.js (financial indicator math/formatting) ---
// Financial indicator math/formatting utilities.
// Ownership: numeric parsing, MoM/YoY/change calculations, indicator data-point lookup.
// DOM/HTML/sanitization helpers belong in js/html-utils.js.
// Shared runtime services belong in js/services.js.

const DEFAULT_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// Helper: Check if a value contains valid data
function isValidData(value) {
    return value && value !== '' && !value.startsWith('TBD');
}

// Helper: Format Y-axis tick values with K/M/B suffix
function formatYAxisTick(value) {
    if (value >= 1000000000) return (value / 1000000000).toFixed(1) + 'B';
    if (value >= 1000000) return (value / 1000000).toFixed(1) + 'M';
    if (value >= 1000) return (value / 1000).toFixed(1) + 'K';
    return value.toLocaleString();
}

function formatChangeIndicator(percentChange) {
    if (percentChange === null || percentChange === undefined || Math.abs(percentChange) < 0.05) {
        return { formatted: '—', cssClass: 'change-neutral', direction: 0 };
    }
    const formatted = `${percentChange >= 0 ? '+' : ''}${percentChange.toFixed(1)}%`;
    const isPositive = percentChange > 0;
    return {
        formatted,
        cssClass: isPositive ? 'change-positive' : 'change-negative',
        direction: isPositive ? 1 : -1
    };
}

function extractNumericValue(value) {
    if (!value || value === '' || value.startsWith('TBD') || value === '—') return null;
    let cleanValue = value.toString().replace(/\$/g, '').replace(/^\+/g, '').replace(/[A-Za-z]/g, '').trim().replace(/,/g, '');
    const num = parseFloat(cleanValue);
    return isNaN(num) ? null : num;
}

function formatCompactNumber(num) {
    if (num === null || num === undefined) return '—';
    const absNum = Math.abs(num);
    if (absNum >= 1000000000) return (num >= 0 ? '+' : '') + (absNum / 1000000000).toFixed(1) + 'B';
    if (absNum >= 1000000) return (num >= 0 ? '+' : '') + (absNum / 1000000).toFixed(1) + 'M';
    if (absNum >= 1000) {
        const kValue = num / 1000;
        if (absNum < 100000) return (num >= 0 ? '+' : '') + kValue.toFixed(1).replace(/\.0$/, '') + 'K';
        return (num >= 0 ? '+' : '') + Math.round(kValue) + 'K';
    }
    return (num >= 0 ? '+' : '') + num.toFixed(2).replace('.00', '');
}

// Returns sorted year keys (newest first) for year-nested indicator data
function getYearKeys(indicator) {
    return Object.keys(indicator)
        .filter(key => /^\d{4}$/.test(key))
        .map(key => parseInt(key, 10))
        .sort((a, b) => b - a);
}

// Calculate days since approximate release date
function calcDaysOld(year, monthIndex, releaseDay) {
    const releaseDate = new Date(year, monthIndex, releaseDay);
    const daysOld = Math.floor((Date.now() - releaseDate) / (1000 * 60 * 60 * 24));
    return daysOld >= 0 ? daysOld : 9999;
}

// Get latest data point from indicator (handles year-nested and flat)
function getLatestDataPoint(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);
    const releaseDay = indicator.releaseDay && indicator.releaseDay > 0 ? indicator.releaseDay : 15;

    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            for (let qi = QUARTERS.length - 1; qi >= 0; qi--) {
                const value = yearData[QUARTERS[qi]];
                if (isValidData(value)) {
                    const monthIndex = qi * 3; // approximate month for days-old calc
                    return { value, numeric: extractNumericValue(value), year, month: QUARTERS[qi], monthIndex, daysOld: calcDaysOld(year, monthIndex, releaseDay) };
                }
            }
        } else {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const month = MONTHS[i];
                const value = yearData[month];
                if (isValidData(value)) {
                    return { value, numeric: extractNumericValue(value), year, month, monthIndex: i, daysOld: calcDaysOld(year, i, releaseDay) };
                }
            }
        }
    }
    // Flat fallback
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    for (let i = MONTHS.length - 1; i >= 0; i--) {
        const month = MONTHS[i];
        const value = indicator[month];
        if (isValidData(value)) {
            const dataYear = i > currentMonth ? currentYear - 1 : currentYear;
            return { value, numeric: extractNumericValue(value), year: dataYear, month, monthIndex: i, daysOld: calcDaysOld(dataYear, i, releaseDay) };
        }
    }
    return null;
}

function calculatePercentChange(currentValue, previousValue) {
    if (previousValue === 0) return null;
    const numberChange = currentValue - previousValue;
    const denominator = previousValue < 0 ? Math.abs(previousValue) : previousValue;
    return { percentChange: (numberChange / denominator) * 100, numberChange };
}

function calculateMoMChange(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);
    const points = [];
    const coveredFlatMonths = new Set();

    for (const year of yearKeys) {
        for (let i = MONTHS.length - 1; i >= 0; i--) {
            const month = MONTHS[i];
            const value = indicator[year]?.[month];
            if (isValidData(value)) coveredFlatMonths.add(month);
        }
    }

    // Build one point per year, using quarterly keys (q1-q4) when a year has
    // them and monthly keys otherwise. This lets a single indicator mix an
    // annual/monthly history with newer quarterly releases.
    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            QUARTERS.forEach((quarter, qi) => {
                const value = yearData[quarter];
                if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year, periodIndex: qi, kind: 'quarter' });
            });
        } else {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const month = MONTHS[i];
                const value = yearData[month];
                if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year, periodIndex: i, kind: 'month' });
            }
        }
    }

    for (let i = MONTHS.length - 1; i >= 0; i--) {
        const month = MONTHS[i];
        if (coveredFlatMonths.has(month)) continue;
        const value = indicator[month];
        if (isValidData(value)) points.push({ value, numeric: extractNumericValue(value), year: null, periodIndex: i, kind: 'month' });
    }

    if (points.length < 2) return null;
    points.sort((a, b) => {
        const ya = a.year !== null ? a.year : 2025;
        const yb = b.year !== null ? b.year : 2025;
        if (ya !== yb) return ya - yb;
        return a.periodIndex - b.periodIndex;
    });
    const current = points[points.length - 1];
    const previous = points[points.length - 2];
    if (current.numeric === null || previous.numeric === null || previous.numeric === 0) return null;

    const { percentChange, numberChange } = calculatePercentChange(current.numeric, previous.numeric);
    return { percentChange, numberChange, currentRawValue: current.value };
}

function calculateYoYChange(indicator, MONTHS = DEFAULT_MONTHS) {
    const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
    const yearKeys = getYearKeys(indicator);

    // Find the latest point, quarter-aware.
    let latest = null;
    for (const year of yearKeys) {
        const yearData = indicator[year] || {};
        const yearHasQuarterly = Object.keys(yearData).some(key => /^q[1-4]$/.test(key));
        if (yearHasQuarterly) {
            for (let qi = QUARTERS.length - 1; qi >= 0; qi--) {
                const value = yearData[QUARTERS[qi]];
                if (isValidData(value)) { latest = { kind: 'quarter', year, quarter: QUARTERS[qi], value, numeric: extractNumericValue(value) }; break; }
            }
        } else if (!latest) {
            for (let i = MONTHS.length - 1; i >= 0; i--) {
                const value = yearData[MONTHS[i]];
                if (isValidData(value)) { latest = { kind: 'month', year, month: MONTHS[i], monthIndex: i, value, numeric: extractNumericValue(value) }; break; }
            }
        }
        if (latest) break;
    }
    if (!latest || latest.numeric === null) return null;

    if (latest.kind === 'quarter') {
        const previousYearData = indicator[latest.year - 1];
        const yearBackValue = previousYearData ? previousYearData[latest.quarter] : undefined;
        const yearBackNumeric = extractNumericValue(yearBackValue);
        if (!isValidData(yearBackValue) || yearBackNumeric === null || yearBackNumeric === 0) return null;
        const changeResult = calculatePercentChange(latest.numeric, yearBackNumeric);
        return changeResult ? { percentChange: changeResult.percentChange, numberChange: changeResult.numberChange, currentRawValue: latest.value } : null;
    }

    // Monthly path: try the latest month first, then fall back to previous months.
    for (let offset = 0; offset < MONTHS.length; offset++) {
        const monthIndex = (latest.monthIndex - offset + MONTHS.length) % MONTHS.length;
        const checkMonth = MONTHS[monthIndex];

        let checkYear = latest.year;
        if (monthIndex > latest.monthIndex) {
            checkYear = latest.year - 1;
        }

        const value = indicator[checkYear]?.[checkMonth];
        if (!isValidData(value)) continue;
        const currentNumeric = extractNumericValue(value);
        if (currentNumeric === null) continue;

        const previousYearData = indicator[checkYear - 1];
        const yearBackValue = (previousYearData && previousYearData[checkMonth] !== undefined) ? previousYearData[checkMonth] : indicator[checkMonth];
        const yearBackNumeric = extractNumericValue(yearBackValue);
        if (!isValidData(yearBackValue) || yearBackNumeric === null || yearBackNumeric === 0) continue;

        const changeResult = calculatePercentChange(currentNumeric, yearBackNumeric);
        if (changeResult) {
            return { percentChange: changeResult.percentChange, numberChange: changeResult.numberChange, currentRawValue: value };
        }
    }

    return null;
}

function calculateAllMonthlyChanges(indicator, MONTHS = DEFAULT_MONTHS) {
    const changes = [];
    const seen = new Set();
    const yearKeys = getYearKeys(indicator).sort((a, b) => a - b);

    const nestedMonths = new Set();
    for (const year of yearKeys) for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i];
        const value = indicator[year]?.[month];
        if (isValidData(value) && extractNumericValue(value) !== null) nestedMonths.add(`${year}-${month}`);
    }
    const nestedMonthNames = new Set([...nestedMonths].map(k => k.split('-')[1]));

    const allValues = [];
    for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i];
        if (nestedMonthNames.has(month)) continue;
        const value = extractNumericValue(indicator[month]);
        if (value !== null && !seen.has(`flat-${month}`)) { seen.add(`flat-${month}`); allValues.push({ value, month, year: null, monthIndex: i }); }
    }
    for (const year of yearKeys) for (let i = 0; i < MONTHS.length; i++) {
        const month = MONTHS[i], key = `${year}-${month}`;
        if (!nestedMonths.has(key)) continue;
        const value = extractNumericValue(indicator[year]?.[month]);
        if (value !== null && !seen.has(key)) { seen.add(key); allValues.push({ value, month, year, monthIndex: i }); }
    }

    for (let i = 1; i < allValues.length; i++) {
        const change = allValues[i].value - allValues[i - 1].value;
        changes.push({ month: allValues[i].month, change, formatted: formatCompactNumber(change) });
    }
    return changes;
}

// Export to global scope for use in other modules.
// Canonical namespace: window.DataUtils (financial/indicator math).
// Globals are kept for backward compatibility with existing callers.
window.DataUtils = Object.assign(window.DataUtils || {}, {
    isValidData,
    formatYAxisTick,
    formatChangeIndicator,
    extractNumericValue,
    formatCompactNumber,
    getYearKeys,
    calcDaysOld,
    getLatestDataPoint,
    calculatePercentChange,
    getLatestMonthForIndicator: (indicator, MONTHS) => {
        const dp = getLatestDataPoint(indicator, MONTHS);
        return dp ? { monthIndex: dp.monthIndex, monthName: dp.month, daysOld: dp.daysOld } : { monthIndex: -1, monthName: 'none', daysOld: 99999 };
    },
    calculateMoMChange,
    calculateYoYChange,
    calculateAllMonthlyChanges,
    DEFAULT_MONTHS,
    TEAM_COLORS: {
        'ARI': '#97233F', 'ATL': '#A71930', 'BAL': '#241773', 'BUF': '#00338D',
        'CAR': '#0085CA', 'CHI': '#0B162A', 'CIN': '#FB4F14', 'CLE': '#311D00',
        'DAL': '#003594', 'DEN': '#FB4F14', 'DET': '#0076B6', 'GB': '#203731',
        'HOU': '#03202F', 'IND': '#002C5F', 'JAX': '#006778', 'KC': '#E31837',
        'LAC': '#0080C6', 'LAR': '#003594', 'LA': '#003594', 'LV': '#000000', 'MIA': '#008E97',
        'MIN': '#4F2683', 'NE': '#002244', 'NO': '#D3BC8D', 'NYG': '#0B2265',
        'NYJ': '#125740', 'PHI': '#004C54', 'PIT': '#FFB612', 'SEA': '#002244',
        'SF': '#AA0000', 'TB': '#D50A0A', 'TEN': '#4B925E', 'WAS': '#5A1414'
    }
});
//
// Module system modernization: window.DataUtils namespace
// Provides financial/indicator math functions for dashboard rendering.
//
// Canonical namespace: window.DataUtils
// Functions:
//   isValidData(value) - validates data presence
//   formatYAxisTick(value) - formats axis label
//   formatChangeIndicator(percentChange) - returns formatted change with CSS class
//   extractNumericValue(value) - strips currency/units from strings
//   formatCompactNumber(num) - human-readable number formatting
//   getYearKeys(indicator) - extracts year keys from data object
//   calcDaysOld(year, monthIndex, releaseDay) - calculates days since release
//   getLatestDataPoint(indicator, MONTHS) - finds most recent data point
//   calculatePercentChange(current, previous) - computes percent difference
//   calculateMoMChange(indicator, MONTHS) - month-over-month change
//   calculateYoYChange(indicator, MONTHS) - year-over-year change
//   calculateAllMonthlyChanges(indicator, MONTHS) - all monthly changes array
//   DEFAULT_MONTHS - default month name array
//   TEAM_COLORS - team color mapping dictionary
//
// Dependency: DATE_UTILS object with formatRelativeDate, formatDate, formatDateShort,
//   formatTimeAgoCompact functions (from js/date-utils.js if loaded)
//