/**
 * Shared Markdown and HTML helpers.
 *
 * Loaded as a plain <script> in the browser (exposes window.MarkdownUtils) and
 * required by Node tooling (scripts/build-article-index.js) so the article page
 * and the feed render identical markup from the same source.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.MarkdownUtils = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IMAGE_SIZES = {
    'images/read.webp': [16, 16],
    'images/arrivals-of-ships.png': [1200, 800],
    'images/U.S. Department-small.png': [300, 220],
    'images/Zeekr.png': [1516, 1220],
    'images/2026-12-nvda-earnings-card.webp': [733, 792]
  };

  const YT_ID_RE = /(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

  function videoEmbedUrl(url) {
    if (!url) return '';
    const m = String(url).match(YT_ID_RE);
    return m ? 'https://www.youtube.com/embed/' + m[1] : '';
  }

  function withEmbedClientParams(src, origin) {
    if (!src) return src;
    try {
      const url = new URL(src);
      const host = url.hostname.toLowerCase();
      const isYouTube = host === 'youtube.com' || host.endsWith('.youtube.com')
        || host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
      if (!isYouTube || !url.pathname.startsWith('/embed/')) return src;
      if (!url.searchParams.has('enablejsapi')) url.searchParams.set('enablejsapi', '1');
      const clientOrigin = origin || (typeof window !== 'undefined' ? window.location.origin : '');
      if (clientOrigin && !url.searchParams.has('origin')) url.searchParams.set('origin', clientOrigin);
      return url.toString();
    } catch (error) {
      return src;
    }
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&(?!#[0-9]+;|#[xX][0-9a-fA-F]+;|[a-zA-Z][a-zA-Z0-9]*;)/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, '&#96;');
  }

  // Baseline XSS stripper for trusted authored markdown. Removes the core
  // unsafe constructs (script blocks, inline event handlers, javascript: URLs)
  // before the HTML is inserted via innerHTML. Works in both browser and Node
  // (no DOM dependency), so behavior is identical everywhere. For untrusted
  // user-submitted content, pair with server-side sanitization or DOMPurify.
  function sanitizeHtml(html) {
    if (!html) return html;
    return String(html)
      // Remove <script> and <style> elements and their content.
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
      // Remove tags that can hijack the page or inject styles/metadata.
      .replace(/<(link|meta|base|title)\b[^>]*>/gi, '')
      // Remove SVG animation tags (can retarget href at runtime).
      .replace(/<(animate|set|mpath)\b[^>]*>/gi, '')
      // Remove inline event-handler attributes and srcdoc.
      .replace(/\s(on\w+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^>\s]+)/gi, '')
      // Strip dangerous URL schemes from URL-bearing attributes. Browsers
      // ignore tabs/control chars inside schemes, so normalize before testing.
      .replace(/\s(href|src|xlink:href|action|formaction|poster|background|ping|cite)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        (match, attr, dq, sq, uq) => {
          const value = String(dq ?? sq ?? uq ?? '').replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
          return (/^(javascript|vbscript):/.test(value) || value.startsWith('data:text/html')) ? '' : match;
        })
      // Strip any remaining javascript: schemes.
      .replace(/\bjavascript\s*:/gi, '');
  }

  function slugify(text) {
    return String(text)
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function stripFrontmatter(md) {
    const match = String(md || '').match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
    return match ? match[2].trim() : String(md || '').trim();
  }

  function getAttr(tag, name) {
    const match = tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i'));
    if (!match) return '';
    return (match[1] || match[2] || '').trim();
  }

  function imageSize(src) {
    return IMAGE_SIZES[src] || [1200, 675];
  }

  // Dimensions only when actually known; inventing a 16:9 ratio for
  // portrait images causes layout shift and distortion.
  function knownImageSize(src) {
    return IMAGE_SIZES[src] || null;
  }

  function renderTableRows(rows) {
    if (rows.length < 2) return '';
    const headerCells = rows[0].split('|').slice(1, -1).map(c => c.trim());
    const bodyRows = rows.slice(2);
    const plain = (s) => escapeAttr(
      s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*~_]/g, '')
        .trim()
    );
    let h = '<table><thead><tr>';
    headerCells.forEach(cell => {
      h += '<th scope="col">' + parseInline(cell, true) + '</th>';
    });
    h += '</tr></thead><tbody>';
    bodyRows.forEach(row => {
      const cells = row.split('|').slice(1, -1).map(c => c.trim());
      h += '<tr>';
      cells.forEach((cell, i) => {
        h += '<td data-label="' + plain(headerCells[i] || '') + '">' + parseInline(cell, true) + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table>';
    return '<div class="table-scroll" role="region" tabindex="0" aria-label="Data table">' + h + '</div>';
  }

  function renderTitle(title, link) {
    // Titles may contain an authored link. Rebuild it safely instead of
    // returning the raw HTML: only http(s)/site-relative hrefs survive,
    // link text is escaped, and any other markup is stripped.
    if (/<a\s/i.test(title)) {
      return String(title).split(/(<a\b[^>]*>[\s\S]*?<\/a>)/gi).map(part => {
        const m = part.match(/^<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>$/i);
        const text = escapeHtml((m ? m[2] : part).replace(/<[^>]*>/g, ''));
        if (!m) return text;
        const href = m[1].trim();
        if (!/^(https?:\/\/|\/)/i.test(href)) return text;
        const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
        return '<a href="' + escapeAttr(href) + '"' + ext + '>' + text + '</a>';
      }).join('');
    }
    const esc = escapeHtml(title);
    if (link) {
      const ext = /^https?:\/\//i.test(link) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return '<a href="' + escapeAttr(link) + '"' + ext + '>' + esc + '</a>';
    }
    return esc;
  }

  function resolveTokens(text, urls, targets) {
    let out = String(text);
    for (let pass = 0; pass < 3; pass++) {
      const next = out
        .replace(/@@TGT(\d+)@@/g, (_, i) => (targets[Number(i)] !== undefined ? targets[Number(i)] : ''))
        .replace(/@@URL(\d+)@@/g, (_, i) => (urls[Number(i)] !== undefined ? urls[Number(i)] : ''));
      if (next === out) break;
      out = next;
    }
    return out;
  }

  function parseInline(text, autolink) {
    const htmlBlocks = [];
    const urls = [];
    const targets = [];
    const charts = [];
    const source = String(text).replace(/(`[^`]+`)|\{\{chart:([^}]+)\}\}/gi, (match, code, indicatorName) => {
      if (code) return code;
      const parts = indicatorName.split('|');
      charts.push({ name: parts[0].trim(), range: (parts[1] || '').trim(), type: (parts[2] || '').trim() });
      return '@@CHART' + (charts.length - 1) + '@@';
    });
    let out = source.replace(/<[^>]*>/g, match => {
      htmlBlocks.push(match);
      return '@@HTML' + (htmlBlocks.length - 1) + '@@';
    });
    out = escapeHtml(out);

    // URLs are parked behind placeholders so emphasis rules cannot corrupt
    // paths such as /article.html?slug=urban_crime_2020.
    out = out.replace(/https?:\/\/[^\s<)]+/g, url => {
      urls.push(url);
      return '@@URL' + (urls.length - 1) + '@@';
    });
    out = out.replace(/\[([^\]]+)]\(([^\s)]+)\)/g, (_, label, url) => {
      targets.push(url);
      return '[' + label + '](@@TGT' + (targets.length - 1) + '@@)';
    });

    out = out
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/(^|[^\w])_([^_\n]+)_(?![\w])/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');

    const images = [];
    out = out.replace(/!\[([^\]]*)]\(([^\s)]+)\)/g, (_, alt, url) => {
      const src = resolveTokens(url, urls, targets);
      const knownSize = knownImageSize(src);
      const dims = knownSize ? ' width="' + knownSize[0] + '" height="' + knownSize[1] + '"' : '';
      images.push('<img src="' + escapeAttr(src) + '" alt="' + escapeAttr(alt) + '"' + dims + ' loading="lazy" decoding="async">');
      return '@@IMAGE' + (images.length - 1) + '@@';
    });

    const links = [];
    out = out.replace(/\[([^\]]+)]\(([^\s)]+)\)/g, (_, label, url) => {
      const href = resolveTokens(url, urls, targets);
      const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
      const safeLabel = parseInline(resolveTokens(label, urls, targets), false);
      links.push('<a href="' + escapeAttr(href) + '"' + ext + '>' + safeLabel + '</a>');
      return '@@LINK' + (links.length - 1) + '@@';
    });

    if (autolink) {
      out = out.replace(/@@URL(\d+)@@/g, (_, i) => {
        const url = urls[Number(i)];
        return '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(url) + '</a>';
      });
    }

    out = out.replace(/@@LINK(\d+)@@/g, (_, i) => links[Number(i)] || '');
    out = out.replace(/@@IMAGE(\d+)@@/g, (_, i) => images[Number(i)] || '');
    out = out.replace(/@@CHART(\d+)@@/g, (_, i) => {
      const chart = charts[Number(i)];
      if (!chart || !chart.name) return '';
      const rangeAttr = chart.range ? ' data-chart-range="' + escapeAttr(chart.range) + '"' : '';
      const typeAttr = chart.type ? ' data-chart-type="' + escapeAttr(chart.type) + '"' : '';
      return '<span class="journal-chart" data-chart-indicator="' + escapeAttr(chart.name) + '"' + rangeAttr + typeAttr +
        ' role="img" aria-label="Chart showing ' + escapeAttr(chart.name) + ' over time">' +
        '<span class="journal-chart-status" aria-hidden="true">Loading chart...</span>' +
        '<canvas aria-hidden="true"></canvas></span>';
    });
    out = out.replace(/@@HTML(\d+)@@/g, (_, i) => htmlBlocks[Number(i)] || '');
    return out;
  }

  function parseMarkdown(markdown, options = {}) {
    const lines = stripFrontmatter(markdown).replace(/\r\n/g, '\n').split('\n');
    let html = '';
    let paragraph = [];
    let inCode = false;
    let inList = false;
    let inOrderedList = false;
    let inTable = false;
    let tableRows = [];
    const footnotes = {};
    let headingSkipped = false;
    const usedSlugs = {};
    function flushParagraph() {
      if (!paragraph.length) return;
      const joined = paragraph.join(' ').replace(/@@BR@@ ?/g, '<br>');
      html += '<p>' + parseInline(joined, true) + '</p>';
      paragraph = [];
    }
    function closeList() {
      if (inOrderedList) {
        html += '</ol>';
        inOrderedList = false;
      }
      if (inList) {
        html += '</ul>';
        inList = false;
      }
    }
    function flushTable() {
      if (inTable) {
        html += renderTableRows(tableRows);
        tableRows = [];
        inTable = false;
      }
    }
    lines.forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) {
        flushTable();
        flushParagraph();
        return;
      }
      const hardBreak = /(?: {2,}|\\)$/.test(line);
      const codeFence = line.match(/^```(\S*)/);
      if (codeFence) {
        flushParagraph();
        closeList();
        if (inCode) {
          html += '</code></pre>';
          inCode = false;
        } else {
          const lang = codeFence[1] ? ' class="language-' + escapeAttr(codeFence[1]) + '"' : '';
          html += '<pre><code' + lang + '>';
          inCode = true;
        }
        return;
      }
      if (inCode) {
        html += escapeHtml(line) + '\n';
        return;
      }
      const standaloneChart = trimmed.match(/^\{\{chart:([^}]+)\}\}$/i);
      if (standaloneChart) {
        flushParagraph();
        closeList();
        html += parseInline(trimmed, false);
        return;
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        flushTable();
        flushParagraph();
        closeList();
        if (!headingSkipped && options.skipFirstHeading) {
          headingSkipped = true;
          return;
        }
        const level = Math.min(heading[1].length, 3);
        const headingText = String(heading[2]).replace(/<[^>]+>/g, '').trim().toLowerCase();
        const isCompaniesToWatch = headingText === 'companies to watch:' || headingText === 'companies to watch';
        let slug = slugify(heading[2]);
        if (usedSlugs[slug]) {
          let n = 2;
          while (usedSlugs[slug + '-' + n]) n++;
          slug = slug + '-' + n;
        }
        usedSlugs[slug] = true;
        const headingClass = isCompaniesToWatch ? ' class="companies-to-watch-heading"' : '';
        html += '<h' + level + ' id="' + escapeAttr(slug) + '"' + headingClass + '>' + parseInline(heading[2], true) + '</h' + level + '>';
        return;
      }
      const detailsTag = line.match(/^(<details>|<\/details>|<summary>.*<\/summary>)$/);
      if (detailsTag) {
        flushParagraph();
        closeList();
        if (inTable) {
          html += renderTableRows(tableRows);
          tableRows = [];
          inTable = false;
        }
        html += trimmed;
        return;
      }
      const quote = line.match(/^>\s?(.+)$/);
      if (quote) {
        flushTable();
        flushParagraph();
        closeList();
        html += '<blockquote>' + parseInline(quote[1], true) + '</blockquote>';
        return;
      }
      const hr = line.match(/^(-{3,}|\*{3,}|_{3,})$/);
      if (hr) {
        flushTable();
        flushParagraph();
        closeList();
        html += '<hr>';
        return;
      }
      const item = line.match(/^[-*]\s+(.+)$/);
      if (item) {
        flushTable();
        flushParagraph();
        if (inOrderedList) {
          html += '</ol>';
          inOrderedList = false;
        }
        if (!inList) {
          html += '<ul>';
          inList = true;
        }
        const taskMatch = item[1].match(/^\[([ xX])\]\s+(.+)$/);
        if (taskMatch) {
          const checked = taskMatch[1] !== ' ' ? ' checked' : '';
          html += '<li><input type="checkbox" disabled' + checked + '> ' + parseInline(taskMatch[2], true) + '</li>';
        } else {
          html += '<li>' + parseInline(item[1], true) + '</li>';
        }
        return;
      }
      const orderedItem = line.match(/^(\d+)\.\s+(.+)$/);
      if (orderedItem) {
        if (inTable) {
          html += renderTableRows(tableRows);
          tableRows = [];
          inTable = false;
        }
        flushParagraph();
        if (inList) {
          html += '</ul>';
          inList = false;
        }
        if (!inOrderedList) {
          html += '<ol>';
          inOrderedList = true;
        }
        html += '<li>' + parseInline(orderedItem[2], true) + '</li>';
        return;
      }
      const tableRow = line.match(/^\|.+\|$/);
      if (tableRow) {
        flushParagraph();
        if (!inTable) {
          inTable = true;
        }
        tableRows.push(trimmed);
        return;
      }
      if (inTable) {
        html += renderTableRows(tableRows);
        tableRows = [];
        inTable = false;
      }
      const fnDef = line.match(/^\[\^(\d+)\]:\s+(.+)$/);
      if (fnDef) {
        footnotes[fnDef[1]] = fnDef[2];
        return;
      }
      // A paragraph following a list must close the list first; otherwise the
      // <p> is emitted inside the open <ul>/<ol> and inherits its left padding.
      closeList();
      paragraph.push(trimmed + (hardBreak ? '@@BR@@' : ''));
    });
    flushParagraph();
    closeList();
    if (inTable) {
      html += renderTableRows(tableRows);
      tableRows = [];
      inTable = false;
    }
    if (inCode) html += '</code></pre>';
    let result = html;
    const fnKeys = Object.keys(footnotes);
    if (fnKeys.length) {
      result = result.replace(/\[\^(\d+)\]/g, (_, num) => {
        return '<sup><a href="#fn-' + num + '" id="fnref-' + num + '">' + num + '</a></sup>';
      });
      result += '<section class="footnotes"><ol>';
      fnKeys.forEach(num => {
        result += '<li id="fn-' + num + '">' + parseInline(footnotes[num], true) + ' <a href="#fnref-' + num + '">↩</a></li>';
      });
      result += '</ol></section>';
    }
    return result;
  }

  function normalizeImages(html) {
    let seen = 0;
    return String(html || '').replace(/<img\b[^>]*>/gi, tag => {
      const src = getAttr(tag, 'src');
      if (!src) return '';
      const alt = getAttr(tag, 'alt') || '';
      const size = knownImageSize(src);
      const isFirst = seen++ === 0;
      const dims = size ? ' width="' + size[0] + '" height="' + size[1] + '"' : '';
      const loading = isFirst ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
      const attrs = 'src="' + escapeAttr(src) + '" alt="' + escapeAttr(alt) + '"' + dims + ' ' + loading + ' decoding="async"';
      const external = /^https?:\/\//i.test(src);
      const img = '<img ' + attrs + (external ? ' referrerpolicy="no-referrer" crossorigin="anonymous"' : '') + '>';
      return external ? '<a class="media-link" href="' + escapeAttr(src) + '" target="_blank" rel="noopener noreferrer" aria-label="Open image">' + img + '</a>' : img;
    });
  }

  function normalizeIframes(html) {
    return String(html || '').replace(/<iframe\b[^>]*>/gi, tag => {
      const src = getAttr(tag, 'src');
      if (!src) return '';
      // Only YouTube embeds become video placeholders; anything else is dropped.
      let parsed;
      try { parsed = new URL(src); } catch { return ''; }
      const allowedHosts = ['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com'];
      if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname) || !parsed.pathname.startsWith('/embed/')) return '';
      const title = getAttr(tag, 'title') || 'Embedded video';
      return '<div class="video-placeholder" role="button" tabindex="0" data-video-src="' + escapeAttr(src) + '" aria-label="Play ' + escapeAttr(title) + '">Play video</div>';
    });
  }

  function normalizeVideoLinks(html) {
    return String(html || '').replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (tag, url) => {
      if (!YT_ID_RE.test(url)) return tag;
      const embedUrl = videoEmbedUrl(url);
      if (!embedUrl) return tag;
      return '<div class="video-placeholder" role="button" tabindex="0" data-video-src="' + escapeAttr(embedUrl) + '" aria-label="Play video">Play video</div>';
    });
  }

  // Authored target="_blank" links get rel="noopener noreferrer" here so
  // individual posts don't each have to remember it.
  function normalizeAnchors(html) {
    return String(html || '').replace(/<a\b[^>]*>/gi, tag => {
      if (!/\starget\s*=\s*"_blank"/i.test(tag)) return tag;
      const relMatch = tag.match(/\srel\s*=\s*"([^"]*)"/i);
      if (!relMatch) return tag.replace(/\s*>$/, ' rel="noopener noreferrer">');
      const tokens = relMatch[1].split(/\s+/).filter(Boolean);
      ['noopener', 'noreferrer'].forEach(t => { if (!tokens.includes(t)) tokens.push(t); });
      return tag.replace(/\srel\s*=\s*"[^"]*"/i, ' rel="' + tokens.join(' ') + '"');
    });
  }

  function normalizeContent(html) {
    // Sanitize the raw parsed HTML first so <script>, on* handlers and
    // javascript: URLs are stripped before normalizeImages/Iframes/VideoLinks
    // add their own wrappers (those wrappers' data-* and aria-* attributes
    // must survive, so sanitization runs before them, not after).
    return normalizeAnchors(normalizeVideoLinks(normalizeIframes(normalizeImages(sanitizeHtml(html)))));
  }

  /**
   * Rewrites href/src attributes through a resolver. Used to point links that
   * were authored against another page layout at the current one.
   */
  function rewriteLinks(html, rewrite) {
    if (typeof rewrite !== 'function') return html;
    return String(html || '')
      .replace(/<a\b[^>]*href="([^"]*)"/gi, (tag, url) => tag.replace(`href="${url}"`, `href="${rewrite(url)}"`))
      .replace(/<img\b[^>]*src="([^"]*)"/gi, (tag, url) => tag.replace(`src="${url}"`, `src="${rewrite(url)}"`));
  }

  async function fetchMarkdown(path) {
    const base = (typeof window !== 'undefined' && window.__MARKDOWN_BASE__) || '';
    const url = base + path;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load ${path}: ${res.status} ${res.statusText}`);
    return res.text();
  }

  return {
    escapeHtml,
    escapeAttr,
    sanitizeHtml,
    slugify,
    stripFrontmatter,
    getAttr,
    imageSize,
    renderTableRows,
    renderTitle,
    parseInline,
    parseMarkdown,
    normalizeImages,
    normalizeIframes,
    normalizeVideoLinks,
    normalizeAnchors,
    videoEmbedUrl,
    withEmbedClientParams,
    normalizeContent,
    rewriteLinks,
    fetchMarkdown
  };
});
