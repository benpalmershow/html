    (function () {
      'use strict';

      function boot() {
      const SITE_URL = 'https://howdystranger.net';
      const INDEX_URL = '/json/article-index.json';
      const titleEl = document.getElementById('article-title');
      const metaEl = document.getElementById('article-meta');
      const bodyEl = document.getElementById('article-body');
      const tagsEl = document.getElementById('article-tags');
      const permalinkEl = document.getElementById('article-permalink');
      const pagerEl = document.getElementById('article-pager');
      const relatedEl = document.getElementById('article-related');
      const relatedListEl = document.getElementById('article-related-list');
      const progressBarEl = document.getElementById('readingProgressBar');
      const { escapeHtml, escapeAttr, parseMarkdown, normalizeContent, rewriteLinks, withEmbedClientParams } = window.MarkdownUtils;

      let index = [];
      let slugs = [];

      function slugFromParam() {
        const params = new URLSearchParams(window.location.search);
        return (params.get('slug') || '').trim();
      }

      /**
       * Legacy ids (news.html?article=<id>) did not always match the source
       * file name, so resolve them to a slug: exact match first, then a unique
       * date-prefixed match such as 2026-01-30-<id>.
       */
      function resolveLegacyId(id) {
        if (!id) return null;
        if (slugs.indexOf(id) !== -1) return id;
        const matches = slugs.filter(slug => slug.slice(-(id.length + 1)) === '-' + id);
        return matches.length === 1 ? matches[0] : null;
      }

      function articleUrl(slug, hash) {
        return '/article.html?slug=' + encodeURIComponent(slug) + (hash || '');
      }

      /**
       * Points links authored against another page layout at the current one:
       * the legacy news.html route becomes the article route and relative paths
       * become root-absolute so they resolve from article.html.
       */
      function resolveUrl(url) {
        if (!url) return url;
        if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('#')) return url;

        const match = String(url).match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
        const rawPath = match[1] || '';
        const search = match[2] || '';
        const hash = match[3] || '';
        if (!rawPath) return url;

        const candidate = rawPath.replace(/^\/+/, '');

        const legacyNews = candidate.match(/^(?:\.\.\/)*news\.html$/i);
        if (legacyNews) {
          const id = new URLSearchParams(search.replace(/^\?/, '')).get('article');
          const slug = id ? resolveLegacyId(id) : null;
          return slug ? articleUrl(slug, hash) : '/' + hash;
        }

        const legacyArticle = candidate.match(/^(?:\.\.\/)*articles\/([^/]+)\.html$/i);
        if (legacyArticle) {
          const slug = resolveLegacyId(legacyArticle[1]);
          if (slug) return articleUrl(slug, hash);
        }

        const legacySource = candidate.match(/^(?:\.\.\/)*(?:article\/|posts\/)([^/]+)\.html$/i);
        if (legacySource) {
          const slug = resolveLegacyId(legacySource[1]);
          if (slug) return articleUrl(slug, hash);
        }

        // A bare file name maps to an article only when it is an exact slug;
        // otherwise it is an ordinary site page such as index.html.
        const bareArticle = candidate.match(/^(?:\.\.\/)*([^/]+)\.html$/i);
        if (bareArticle && slugs.indexOf(bareArticle[1]) !== -1) {
          return articleUrl(bareArticle[1], hash);
        }

        return '/' + candidate.replace(/^(\.\.\/)+/, '') + search + hash;
      }

      function setMeta(selector, attribute, value) {
        const el = document.head.querySelector(selector);
        if (el) el.setAttribute(attribute, value);
      }

      function formatDate(dateText) {
        const date = new Date(dateText + 'T12:00:00Z');
        if (Number.isNaN(date.getTime())) return dateText || '';
        return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
      }

      function summaryFrom(html, title) {
        const paragraphs = html.match(/<p>([\s\S]*?)<\/p>/g) || [];
        for (const paragraph of paragraphs) {
          const text = paragraph.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
          if (text) return text.length > 200 ? text.slice(0, 197) + '…' : text;
        }
        return title;
      }

      function renderTags(record) {
        if (!record.tags || !record.tags.length) {
          tagsEl.innerHTML = '';
          return;
        }
        tagsEl.innerHTML = record.tags.map(tag =>
          '<a class="article-tag" href="/?tag=' + encodeURIComponent(tag) + '">#' + escapeHtml(tag) + '</a>'
        ).join('');
      }

      function applyHead(record, description) {
        const canonical = SITE_URL + '/article.html?slug=' + encodeURIComponent(record.id);
        document.title = record.title + ' - Howdy, Stranger';

        setMeta('meta[name="description"]', 'content', description);
        setMeta('meta[property="og:url"]', 'content', canonical);
        setMeta('meta[property="og:title"]', 'content', record.title);
        setMeta('meta[property="og:description"]', 'content', description);
        setMeta('meta[property="og:image:alt"]', 'content', record.title);
        setMeta('meta[property="article:published_time"]', 'content', record.dateTime);
        setMeta('meta[property="article:section"]', 'content', record.category);
        setMeta('meta[name="twitter:title"]', 'content', record.title);
        setMeta('meta[name="twitter:description"]', 'content', description);

        const canonicalEl = document.head.querySelector('link[rel="canonical"]');
        if (canonicalEl) canonicalEl.setAttribute('href', canonical);

        const jsonLd = document.createElement('script');
        jsonLd.type = 'application/ld+json';
        jsonLd.textContent = JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: record.title,
          description: description,
          url: canonical,
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
          datePublished: record.dateTime,
          dateModified: record.dateTime,
          articleSection: record.category,
          keywords: (record.tags || []).join(', '),
          author: { '@type': 'Organization', name: 'Howdy, Stranger' },
          publisher: {
            '@type': 'Organization',
            name: 'Howdy, Stranger',
            logo: { '@type': 'ImageObject', url: SITE_URL + '/images/logo-120x120.webp' }
          },
          image: SITE_URL + '/images/logo-1200x630.webp'
        });
        document.head.appendChild(jsonLd);
      }

      function renderRecord(record, markdown) {
        const html = rewriteLinks(normalizeContent(parseMarkdown(markdown)), resolveUrl);
        const description = summaryFrom(html, record.title);

        applyHead(record, description);

        titleEl.textContent = record.title;
        metaEl.innerHTML = '<time datetime="' + escapeAttr(record.date) + '">' + escapeHtml(formatDate(record.date)) + '</time>'
          + '<span class="article-meta-sep" aria-hidden="true">&middot;</span>'
          + '<span class="article-category">' + escapeHtml(record.category) + '</span>'
          + '<span class="article-meta-sep" aria-hidden="true">&middot;</span>'
          + '<span>' + record.readingMinutes + ' min read</span>';

        bodyEl.innerHTML = html;
        window.ChartRenderer.render(bodyEl);
        renderTags(record);

        if (window.lucide) window.lucide.createIcons();

        // Share/copy affordances point at the static share page (correct
        // social previews); the canonical article URL above stays primary.
        const shareUrl = SITE_URL + '/a/' + encodeURIComponent(record.id);
        permalinkEl.innerHTML = '<a href="/a/' + escapeAttr(encodeURIComponent(record.id)) + '">' + escapeHtml(shareUrl) + '</a>'
          + ' <button type="button" class="copy-link-btn" data-url="' + escapeAttr(shareUrl) + '">Copy link</button>';
        const copyBtn = permalinkEl.querySelector('.copy-link-btn');
        if (copyBtn) {
          copyBtn.addEventListener('click', function () {
            const done = function () {
              copyBtn.textContent = 'Copied';
              setTimeout(function () { copyBtn.textContent = 'Copy link'; }, 1600);
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(copyBtn.dataset.url).then(done).catch(done);
            } else {
              const ta = document.createElement('textarea');
              ta.value = copyBtn.dataset.url;
              document.body.appendChild(ta);
              ta.select();
              try { document.execCommand('copy'); } catch (e) {}
              document.body.removeChild(ta);
              done();
            }
          });
        }

        renderPager(record);
        renderRelated(record);
        initReadingProgress();
      }

      function renderPager(record) {
        if (!pagerEl) return;
        const pos = index.findIndex(entry => entry.id === record.id);
        const newer = pos > 0 ? index[pos - 1] : null;
        const older = pos !== -1 && pos < index.length - 1 ? index[pos + 1] : null;
        if (!newer && !older) {
          pagerEl.innerHTML = '';
          return;
        }
        const link = function (entry, dirClass, dirLabel) {
          return '<a class="article-pager-link ' + dirClass + '" href="' + articleUrl(entry.id) + '">'
            + '<span class="article-pager-dir">' + dirLabel + '</span>'
            + '<span class="article-pager-title">' + escapeHtml(entry.title) + '</span>'
            + '<span class="article-pager-date">' + escapeHtml(formatDate(entry.date)) + '</span>'
            + '</a>';
        };
        pagerEl.innerHTML = (newer ? link(newer, 'article-pager-newer', '&larr; Newer') : '<span></span>')
          + (older ? link(older, 'article-pager-older', 'Older &rarr;') : '<span></span>');
      }

      function renderRelated(record) {
        if (!relatedEl || !relatedListEl) return;
        const tags = new Set((record.tags || []).map(tag => String(tag).toLowerCase()));
        const related = tags.size
          ? index.filter(entry => entry.id !== record.id
              && (entry.tags || []).some(tag => tags.has(String(tag).toLowerCase()))).slice(0, 5)
          : [];
        if (!related.length) {
          relatedEl.hidden = true;
          relatedListEl.innerHTML = '';
          return;
        }
        relatedListEl.innerHTML = related.map(entry =>
          '<li><a href="' + articleUrl(entry.id) + '">' + escapeHtml(entry.title) + '</a>'
          + '<time datetime="' + escapeAttr(entry.date) + '">' + escapeHtml(formatDate(entry.date)) + '</time></li>'
        ).join('');
        relatedEl.hidden = false;
      }

      function initReadingProgress() {
        if (!progressBarEl) return;
        let ticking = false;
        function update() {
          ticking = false;
          const doc = document.documentElement;
          const max = doc.scrollHeight - window.innerHeight;
          const pct = max > 0 ? Math.min(100, (window.scrollY / max) * 100) : 0;
          progressBarEl.style.width = pct + '%';
        }
        window.addEventListener('scroll', function () {
          if (!ticking) { ticking = true; requestAnimationFrame(update); }
        }, { passive: true });
        window.addEventListener('resize', update);
        update();
      }

      function renderError(message) {
        titleEl.textContent = 'Article not found';
        bodyEl.innerHTML = '<p>' + escapeHtml(message) + '</p><p><a href="/">Browse the journal</a>.</p>';
        permalinkEl.innerHTML = '';
      }

      function activateVideo(target) {
        if (!target || target.dataset.loaded === 'true') return;
        target.dataset.loaded = 'true';
        const iframe = document.createElement('iframe');
        iframe.src = withEmbedClientParams(target.dataset.videoSrc);
        iframe.title = 'Embedded video';
        iframe.loading = 'lazy';
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.allowFullscreen = true;
        iframe.className = 'embedded-video';
        target.replaceWith(iframe);
      }

      bodyEl.addEventListener('click', event => {
        activateVideo(event.target.closest('[data-video-src]'));
      });
      bodyEl.addEventListener('keydown', event => {
        const target = event.target.closest('[data-video-src]');
        if (!target) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activateVideo(target);
        }
      });

      const slug = slugFromParam();
      if (!slug) {
        renderError('No article was specified.');
        return;
      }

      fetch(INDEX_URL)
        .then(response => response.ok ? response.json() : Promise.reject(response.status))
        .then(data => {
          index = Array.isArray(data) ? data : [];
          slugs = index.map(entry => entry.id);
          const record = index.find(entry => entry.id === slug);
          if (!record) {
            renderError('That article is not in the index.');
            return;
          }
          return fetch(record.source)
            .then(response => response.ok ? response.text() : Promise.reject(response.status))
            .then(markdown => renderRecord(record, markdown))
            .catch(() => renderError('The article file could not be loaded.'));
        })
        .catch(() => renderError('The article index could not be loaded.'));
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
      } else {
        boot();
      }
    })();
