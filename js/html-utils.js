// Shared HTML, Markdown, and text helpers used by content renderers.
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
    if (formatDateCache.size >= FORMAT_DATE_CACHE_MAX) formatDateCache.clear();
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
    if (formatDateCache.size >= FORMAT_DATE_CACHE_MAX) formatDateCache.clear();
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
    injectScriptsFromComponent
  };
})();
