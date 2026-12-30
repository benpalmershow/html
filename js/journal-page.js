    (function () {
      'use strict';
      function boot() {
      const feed = document.getElementById('feed');
      const emptyEl = document.getElementById('empty');
      const loadMore = document.getElementById('load-more');
      const statusEl = document.getElementById('journal-status');
      function setStatus(message) {
        if (statusEl) statusEl.textContent = message;
      }
      const mdCache = {};
      // First paint builds only the initial days; Load More pulls larger
      // batches on demand. Building the whole archive up front blocks the
      // main thread and delays LCP for content far below the fold.
      const INITIAL_RENDER_DAYS = 7;
      const FIRST_RENDER_DAYS = 2;
      const LOAD_MORE_RENDER_DAYS = 60;
      let allDays = [];
      let totalEntryCount = 0;
      let fullJournalLoaded = false;
      let fullJournalPromise = null;
      let bootLastSeen = null;
      let renderIndex = 0;
      let initialRenderToken = 0;
      let pendingInitialTarget = 0;
      let activeDays = [];
      let filteredMode = false;
      let newEntryKeys = new Set();
      const resultCountEl = document.getElementById('resultCount');
      const imageLightbox = document.getElementById('imageLightbox');

      /* ── Persistence: expanded entries + scroll position ── */
      let expandedIds = new Set();
      let collapsedIds = new Set();
      let scrollPos = 0;
      let scrollTicking = false;

      function saveExpanded() {
        try { localStorage.setItem('journal-expanded', JSON.stringify([...expandedIds])); } catch (e) {}
      }
      function saveCollapsed() {
        try { localStorage.setItem('journal-collapsed', JSON.stringify([...collapsedIds])); } catch (e) {}
      }
      function restoreExpandedEntries() {
        if (expandedIds.size === 0) return;
        expandedIds.forEach(function (panelId) {
          const accordion = document.getElementById(panelId);
          if (!accordion || !accordion.hidden) return;
          const head = accordion.previousElementSibling;
          if (head && head.classList.contains('entry-head') && head.getAttribute('data-expanded') === 'false') {
            head.click();
          }
        });
      }
      function saveScroll() {
        try { localStorage.setItem('journal-scroll', String(window.scrollY)); } catch (e) {}
      }
      function restoreScroll() {
        if (scrollPos && !window.location.hash) window.scrollTo(0, scrollPos);
      }
      window.addEventListener('scroll', function () {
        if (!scrollTicking) {
          requestAnimationFrame(function () { saveScroll(); scrollTicking = false; });
          scrollTicking = true;
        }
      }, { passive: true });

      /* ── View-transition helper ── */
      // skipTransition paints the new feed immediately: a view-transition
      // snapshot of the (still loading) page delays first content paint.
      function renderWithTransition(fn, skipTransition) {
        const guarded = function () {
          try {
            fn();
          } catch (err) {
            console.error('Journal render failed:', err);
            const feedEl = document.getElementById('feed');
            if (feedEl && !feedEl.querySelector('.entry')) {
              feedEl.innerHTML = '<p class="journal-load-error">Some entries could not be displayed. Please reload the page.</p>';
            }
          }
        };
        if (!skipTransition && document.startViewTransition) {
          const transition = document.startViewTransition(guarded);
          if (transition) {
            const swallowAbort = (e) => { if (e && e.name !== 'AbortError') console.error(e); };
            transition.finished.catch(swallowAbort);
            transition.ready.catch(swallowAbort);
            transition.updateCallbackDone.catch(swallowAbort);
          }
        } else {
          guarded();
        }
      }

      // Yield to the main thread between rendering chunks so no single
      // task blocks input or paint for long. scheduler.yield resumes at
      // the front of the task queue; setTimeout(0) is the fallback.
      function yieldToMain() {
        if (window.scheduler && typeof window.scheduler.yield === 'function') {
          return window.scheduler.yield();
        }
        return new Promise(function (resolve) { setTimeout(resolve, 0); });
      }

      /* Restore persisted scroll + expanded state from localStorage. */
      try { scrollPos = Number(localStorage.getItem('journal-scroll') || 0); } catch (e) {}
      try { expandedIds = new Set(JSON.parse(localStorage.getItem('journal-expanded') || '[]')); } catch (e) {}
      try { collapsedIds = new Set(JSON.parse(localStorage.getItem('journal-collapsed') || '[]')); } catch (e) {}

      function entryKey(entry) {
        return entry.file || ((entry.title || '') + '|' + (entry.time || ''));
      }

      function parseDayTime(date) {
        const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(String(date || ''));
        if (!m) return 0;
        return new Date(2000 + Number(m[3]), Number(m[1]) - 1, Number(m[2])).getTime();
      }

      /* ── Relative "days ago" for entry dates ── */
      function parseEntryTime(timeStr) {
        const s = String(timeStr || '').trim();
        const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(s);
        if (m) {
          let hours = Number(m[1]) % 12;
          if (/pm/i.test(m[3])) hours += 12;
          return hours * 60 + Number(m[2]);
        }
        const m24 = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
        if (m24) {
          const hours = Number(m24[1]);
          if (hours > 23) return null;
          return hours * 60 + Number(m24[2]);
        }
        return null;
      }

      function timeAgo(dateStr, timeStr) {
        const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(String(dateStr || ''));
        if (!m) return null;
        const entryDate = new Date(2000 + Number(m[3]), Number(m[1]) - 1, Number(m[2]));
        const now = new Date();
        const entryDay = new Date(entryDate.getFullYear(), entryDate.getMonth(), entryDate.getDate());
        const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const diffDays = Math.floor((nowDay - entryDay) / (1000 * 60 * 60 * 24));
        const mins = parseEntryTime(timeStr);
        const nowMins = now.getHours() * 60 + now.getMinutes();
        const elapsed = mins === null ? null : nowMins - mins;
        if (diffDays < 0) {
          if (mins === null) return 'Today';
          const until = -elapsed;
          if (until < 1) return 'just now';
          if (until < 60) return 'in ' + until + ' minute' + (until === 1 ? '' : 's');
          const h = Math.floor(until / 60);
          return 'in ' + h + ' hour' + (h === 1 ? '' : 's');
        }
        if (diffDays === 0) {
          if (mins === null) return 'Today';
          if (elapsed < 0) {
            const until = -elapsed;
            if (until < 1) return 'just now';
            if (until < 60) return 'in ' + until + ' minute' + (until === 1 ? '' : 's');
            const h = Math.floor(until / 60);
            return 'in ' + h + ' hour' + (h === 1 ? '' : 's');
          }
          if (elapsed < 1) return 'just now';
          if (elapsed < 60) return elapsed + ' minute' + (elapsed === 1 ? '' : 's') + ' ago';
          const h = Math.floor(elapsed / 60);
          return h + ' hour' + (h === 1 ? '' : 's') + ' ago';
        }
        return diffDays + (diffDays === 1 ? ' day ago' : ' days ago');
      }

      /* Compact relative label for narrow screens ("3d ago", "2h ago"). */
      function shortAgo(label) {
        if (!label) return '';
        return String(label)
          .replace(/\bjust now\b/i, 'now')
          .replace(/\b(\d+) minutes? ago\b/i, '$1m ago')
          .replace(/\b(\d+) hours? ago\b/i, '$1h ago')
          .replace(/\b(\d+) days? ago\b/i, '$1d ago');
      }

      /* Full timestamp for tooltip + <time datetime>. */
      function formatExactTime(dateStr, timeStr) {
        const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(String(dateStr || ''));
        if (!m) return { label: '', iso: '' };
        const year = 2000 + Number(m[3]);
        const month = Number(m[1]);
        const day = Number(m[2]);
        const d = new Date(year, month - 1, day);
        const pad = n => String(n).padStart(2, '0');
        const dateLabel = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const mins = parseEntryTime(timeStr);
        let label = dateLabel;
        let iso = year + '-' + pad(month) + '-' + pad(day);
        if (mins !== null) {
          const h24 = Math.floor(mins / 60);
          const mm = mins % 60;
          const ampm = h24 >= 12 ? 'PM' : 'AM';
          const h12 = h24 % 12 || 12;
          label += ', ' + h12 + ':' + pad(mm) + ' ' + ampm;
          iso += 'T' + pad(h24) + ':' + pad(mm);
        }
        return { label, iso };
      }

      function computeNewEntries() {
        // Capture the stored timestamp once per boot so a later recompute
        // over the full archive (after the initial payload swap) compares
        // against the same visit boundary.
        let lastSeen = bootLastSeen;
        if (lastSeen === null) {
          lastSeen = 0;
          try { lastSeen = Number(localStorage.getItem('journal-last-seen') || 0); } catch (e) {}
          bootLastSeen = lastSeen;
        }
        newEntryKeys = new Set();
        if (lastSeen) {
          allDays.forEach(day => {
            if (parseDayTime(day.date) > lastSeen) {
              (day.entries || []).forEach(entry => newEntryKeys.add(entryKey(entry)));
            }
          });
        }
        try { localStorage.setItem('journal-last-seen', String(Date.now())); } catch (e) {}
      }

      function actionIcon(body, className) {
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"' + (className ? ' class="' + className + '"' : '') + ' aria-hidden="true">' + body + '</svg>';
      }
      const COPY_ICON = actionIcon('<rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>');
      const COPIED_ICON = actionIcon('<polyline points="20 6 9 17 4 12"></polyline>');
      const COFFEE_ICON = actionIcon('<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z"></path><path d="M17 9h2a2.5 2.5 0 0 1 0 5h-2"></path><path d="M7 3v2M11 3v2M15 3v2"></path>');
      const SOURCE_ICON = actionIcon('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line>');

      async function copyText(text, btn) {
        try {
          await navigator.clipboard.writeText(text);
          setStatus('Copied to clipboard');
          if (btn) {
            if (btn.classList.contains('entry-copy-btn')) {
              const original = btn.innerHTML;
              btn.innerHTML = COPIED_ICON;
              btn.classList.add('is-copied');
              btn.setAttribute('aria-label', 'Copied');
              setTimeout(() => {
                btn.innerHTML = original;
                btn.classList.remove('is-copied');
                btn.setAttribute('aria-label', 'Copy link');
              }, 1200);
            } else {
              const original = btn.dataset.label || btn.textContent;
              btn.dataset.label = original;
              btn.textContent = 'Copied';
              setTimeout(() => { if (btn) btn.textContent = original; }, 1200);
            }
          }
        } catch (e) {
          setStatus('Copy failed');
        }
      }

      function enhanceCodeBlocks(container) {
        if (!container) return;
        container.querySelectorAll('pre').forEach(pre => {
          if (pre.querySelector('.code-copy-btn')) return;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'code-copy-btn';
          btn.textContent = 'Copy';
          btn.setAttribute('aria-label', 'Copy code');
          btn.addEventListener('click', () => copyText(pre.innerText, btn));
          pre.appendChild(btn);
        });
      }

      function openLightbox(src, alt) {
        if (!imageLightbox || !src) return;
        let img = imageLightbox.querySelector('img');
        if (!img) {
          img = document.createElement('img');
          imageLightbox.appendChild(img);
        }
        img.src = src;
        img.alt = alt || '';
        if (typeof imageLightbox.showModal === 'function') imageLightbox.showModal();
        else imageLightbox.setAttribute('open', '');
      }

      function closeLightbox() {
        if (!imageLightbox) return;
        const img = imageLightbox.querySelector('img');
        if (img) img.remove();
        if (typeof imageLightbox.close === 'function') imageLightbox.close();
        else imageLightbox.removeAttribute('open');
      }

      const {
        escapeHtml,
        slugify,
        renderTitle,
        parseInline,
        parseMarkdown,
        normalizeContent,
        videoEmbedUrl,
        withEmbedClientParams
      } = window.MarkdownUtils;

      // Charts only render when an entry is expanded (or an inline entry
      // is built), so load chart-renderer.js on first use instead of
      // downloading and executing it on every journal load.
      let chartRendererPromise = null;
      function renderCharts(container) {
        if (window.ChartRenderer) {
          window.ChartRenderer.render(container);
          return;
        }
        if (!chartRendererPromise) {
          chartRendererPromise = new Promise(function (resolve, reject) {
            const script = document.createElement('script');
            script.src = '/js/chart-renderer.js?v=20261221z';
            script.defer = true;
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
          }).catch(function (err) {
            chartRendererPromise = null;
            console.error('Failed to load chart renderer:', err);
          });
        }
        chartRendererPromise.then(function () {
          if (window.ChartRenderer) window.ChartRenderer.render(container);
        });
      }

      // Tag pills are built after the first feed chunk paints, so load
      // journal-filters.js on demand here instead of executing it in the
      // deferred-script chain before DOMContentLoaded.
      let journalFiltersPromise = null;
      function ensureJournalFiltersScript() {
        if (typeof window.initJournalFilters === 'function') {
          return Promise.resolve();
        }
        if (!journalFiltersPromise) {
          journalFiltersPromise = new Promise(function (resolve, reject) {
            const script = document.createElement('script');
            script.src = '/js/journal-filters.js?v=20261230a';
            script.defer = true;
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
          }).catch(function (err) {
            journalFiltersPromise = null;
            console.error('Failed to load journal filters:', err);
          });
        }
        return journalFiltersPromise;
      }

      function createEntryFooterNumbers() {
        const wrap = document.createElement('div');
        wrap.className = 'entry-footer-numbers';
        wrap.hidden = true;
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', 'Latest numbers');

        const items = document.createElement('div');
        items.className = 'numbers-strip-items';

        wrap.append(items);
        return wrap;
      }

      // Copied links carry the static share page (correct social previews);
      // in-page navigation keeps the canonical article URL.
      function shareHrefFor(href) {
        const match = String(href || '').match(/^\/article\.html\?slug=([^&#]+)/);
        return match ? '/a/' + match[1] : href;
      }

      function appendPermalink(container, href, label) {
        const footer = document.createElement('div');
        footer.className = 'entry-accordion-footer entry-footer';

        const hrTop = document.createElement('hr');
        hrTop.className = 'entry-footer-hr entry-footer-hr-top';

        const actions = document.createElement('span');
        actions.className = 'entry-footer-actions';

        const btnGroup = document.createElement('span');
        btnGroup.className = 'entry-footer-actions-group';

        const link = document.createElement('a');
        link.className = 'entry-permalink entry-permalink-bottom';
        link.href = href;
        link.innerHTML = actionIcon(
          '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.07 0l-3 3A5 5 0 0 0 11 21.07l1.71-1.71"></path>',
          'permalink-icon'
        );
        link.setAttribute('aria-label', 'Link to this entry');
        link.title = 'Permalink';
        btnGroup.appendChild(link);

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'entry-copy-btn';
        copyBtn.innerHTML = COPY_ICON;
        copyBtn.setAttribute('aria-label', 'Copy link');
        copyBtn.title = 'Copy link';
        copyBtn.addEventListener('click', () => copyText(new URL(shareHrefFor(href), window.location.href).href, copyBtn));
        btnGroup.appendChild(copyBtn);

        const coffee = document.createElement('a');
        coffee.className = 'entry-coffee-btn';
        coffee.href = 'https://www.buymeacoffee.com/howdystranger';
        coffee.target = '_blank';
        coffee.rel = 'noopener noreferrer';
        coffee.title = 'Buy me a coffee';
        coffee.setAttribute('aria-label', 'Buy me a coffee');
        coffee.innerHTML = COFFEE_ICON;
        btnGroup.appendChild(coffee);

        actions.appendChild(btnGroup);

        const hrBottom = document.createElement('hr');
        hrBottom.className = 'entry-footer-hr entry-footer-hr-bottom';

        const disclosure = document.createElement('p');
        disclosure.className = 'entry-disclosure';
        disclosure.textContent = 'Disclosure: The content on this site is for informational and commentary purposes only. Opinions expressed are solely those of the author and do not constitute legal, financial, or professional advice. All factual claims are cited with source links; errors should be reported for correction. This site does not endorse or recommend any political candidates, policies, or actions discussed in articles.';

        footer.appendChild(hrTop);
        footer.appendChild(actions);
        footer.appendChild(hrBottom);
        footer.appendChild(disclosure);
        container.appendChild(footer);
        return footer;
      }

      // Move a trailing "Source" link out of the rendered content and into the
      // entry footer so the source and permalink share one aligned row. The link
      // is only promoted when it is the final content in the block (only
      // trailing <br>/whitespace follows it), so "Source | Additional" style
      // lines and mid-content source links are left untouched.
      function promoteSourceToFooter(contentEl, footer) {
        if (!contentEl || !footer || footer.classList.contains('has-source')) return;
        const anchors = contentEl.querySelectorAll('a');
        let source = null;
        for (let i = anchors.length - 1; i >= 0; i--) {
          if (anchors[i].textContent.trim() === 'Source') { source = anchors[i]; break; }
        }
        if (!source) return;
        let after = source.nextSibling;
        while (after) {
          const isTrailing = after.nodeName === 'BR' || (after.nodeType === 3 && !after.textContent.trim());
          if (!isTrailing) return;
          after = after.nextSibling;
        }
        let prev = source.previousSibling;
        while (prev && (prev.nodeName === 'BR' || (prev.nodeType === 3 && !prev.textContent.trim()))) {
          const stale = prev;
          prev = prev.previousSibling;
          stale.remove();
        }
        const sourceParent = source.parentElement;
        const sourceHost = source.href ? new URL(source.href).hostname : '';
        source.remove();
        if (sourceParent && sourceParent !== contentEl && !sourceParent.textContent.trim() && !sourceParent.querySelector('img, svg, iframe')) {
          sourceParent.remove();
        }
        source.classList.add('entry-source-link');
        source.innerHTML = '<span class="entry-source-icon">' + SOURCE_ICON + '</span><span class="entry-source-text">' + escapeHtml(sourceHost) + '</span>';
        source.title = 'Source';
        source.setAttribute('aria-label', 'Source: ' + sourceHost);
        const actions = footer.querySelector('.entry-footer-actions');
        const group = footer.querySelector('.entry-footer-actions-group');
        const container = group || actions;
        if (container) {
          const anchor = container.querySelector('.entry-permalink');
          if (anchor) container.insertBefore(source, anchor);
          else container.appendChild(source);
        } else {
          footer.appendChild(source);
        }
        footer.classList.add('has-source');
      }

      function getEntryTags(entry) {
        return Array.isArray(entry.tags) ? entry.tags.slice() : [];
      }

      function videoUrlFromHtml(html) {
        if (!html) return null;
        const m = String(html).match(/href=["']([^"']*)["']/);
        return (m && videoEmbedUrl(m[1])) ? videoEmbedUrl(m[1]) : null;
      }

      function buildEntry(entry, dayDate) {
        const hasFile = !!entry.file;
        const hasContent = !!entry.content;
        const hasLink = !!entry.link;
        const hasToggle = hasFile || hasContent;
        const tags = getEntryTags(entry);
        const div = document.createElement('div');
        div.className = 'entry';
        let previewEl = null;
        let toggleEntry = null;
        if (hasFile && entry.file.startsWith('article/')) {
          div.id = entry.file.split('/').pop().replace(/\.md$/, '');
        }
        if (entry.title) {
          div.dataset.slug = slugify(entry.title);
        } else {
          div.dataset.slug = 'entry-' + Math.random().toString(36).slice(2, 8);
        }
        if (entry.file) {
          div.dataset.file = entry.file;
        }
        if (entry.category) {
          div.dataset.category = entry.category;
        }
        if (tags.length > 0) {
          div.dataset.tags = tags.join(',');
        }
        const headEl = document.createElement('div');
        headEl.className = 'entry-head' + (hasToggle ? ' has-toggle' : '');
        // Title and relative time share one row; tags hang beneath it.
        const headRowEl = document.createElement('div');
        headRowEl.className = 'entry-head-row';
        const titleEl = document.createElement('span');
        titleEl.className = 'entry-title';
        const titleText = document.createElement('span');
        titleText.className = 'entry-title-text';
        titleText.innerHTML = renderTitle(entry.title, null);
        titleEl.appendChild(titleText);
        const titleVideoUrl = videoUrlFromHtml(entry.title);
        if (titleVideoUrl) {
          titleText.textContent = titleText.textContent || entry.title || '';
        }
        const metaEl = document.createElement('span');
        metaEl.className = 'entry-meta';
        const ago = timeAgo(dayDate, entry.time);
        if (ago) {
          const agoEl = document.createElement('time');
          agoEl.className = 'entry-time-ago';
          const exact = formatExactTime(dayDate, entry.time);
          if (exact.label) agoEl.title = exact.label;
          if (exact.iso) agoEl.dateTime = exact.iso;
          const shortText = shortAgo(ago);
          if (shortText && shortText !== ago) {
            const fullSpan = document.createElement('span');
            fullSpan.className = 'entry-time-full';
            fullSpan.textContent = ago;
            const shortSpan = document.createElement('span');
            shortSpan.className = 'entry-time-short';
            shortSpan.setAttribute('aria-hidden', 'true');
            shortSpan.textContent = shortText;
            agoEl.appendChild(fullSpan);
            agoEl.appendChild(shortSpan);
          } else {
            agoEl.textContent = ago;
          }
          metaEl.appendChild(agoEl);
        }
        if (newEntryKeys.has(entryKey(entry))) {
          const dot = document.createElement('span');
          dot.className = 'entry-new-dot';
          dot.textContent = 'New';
          dot.setAttribute('aria-label', 'New since last visit');
          metaEl.appendChild(dot);
        }
        headRowEl.appendChild(titleEl);
        headRowEl.appendChild(metaEl);
        headEl.appendChild(headRowEl);

        let accordionEl = null;
        if (hasToggle) {
          // .entry-head.has-toggle gets cursor:pointer + focus styles via CSS
          // Click/Enter/Space on entire header toggles the accordion
          headEl.classList.add('has-toggle');
          headEl.setAttribute('data-expanded', 'false');

          accordionEl = document.createElement('div');
          accordionEl.className = 'accordion';
          accordionEl.hidden = true;
          accordionEl.setAttribute('hidden', 'until-found');
          const panelId = 'panel-' + (div.id || (entry.title ? slugify(entry.title) : Math.random().toString(36).slice(2, 8)));
          accordionEl.id = panelId;
          const inner = document.createElement('div');
          inner.className = 'accordion-inner' + (hasFile ? ' article-body' : '');
          accordionEl.appendChild(inner);
          let entryFooter = null;
          if (hasFile && entry.file.startsWith('article/')) {
            const slug = entry.file.split('/').pop().replace(/\.md$/, '');
            entryFooter = appendPermalink(accordionEl, '/article.html?slug=' + encodeURIComponent(slug), 'Permalink');
          } else if (div.dataset.slug) {
            entryFooter = appendPermalink(accordionEl, '#' + div.dataset.slug, 'Permalink');
          }

          let loaded = false;
          function setContent(html) {
            inner.innerHTML = html;
            renderCharts(inner);
            if (entry.preview !== 'Source') {
              promoteSourceToFooter(inner, entryFooter);
            }
            enhanceCodeBlocks(inner);
          }
          function loadContent() {
            if (loaded) return;
            loaded = true;
            if (hasFile) {
              inner.innerHTML = '<div class="accordion-loading"><div class="loading-spinner"></div><span>Loading content...</span></div>';
              if (mdCache[entry.file]) {
                setContent(normalizeContent(parseMarkdown(mdCache[entry.file])));
                return;
              }
              fetch('/' + entry.file)
                .then(response => response.ok ? response.text() : Promise.reject(response.status))
                .then(text => {
                  mdCache[entry.file] = text;
                  setContent(normalizeContent(parseMarkdown(text)));
                })
                .catch(() => {
                  inner.innerHTML = '<span class="loading-error">Could not load file.</span>';
                });
            } else if (hasContent) {
              setContent(normalizeContent(parseInline(entry.content, true)));
            }
          }
          if (hasContent && !hasFile) {
            loadContent();
          }

          const toggleTrigger = !titleText.querySelector('a, button') ? titleText : metaEl;
          toggleTrigger.classList.add('entry-toggle-trigger');
          toggleTrigger.setAttribute('role', 'button');
          toggleTrigger.setAttribute('tabindex', '0');
          toggleTrigger.setAttribute('aria-expanded', 'false');
          toggleTrigger.setAttribute('aria-controls', panelId);
          if (toggleTrigger === metaEl) {
            toggleTrigger.setAttribute('aria-label', 'Toggle entry: ' + (titleText.textContent || 'entry'));
          }
          function toggle() {
            const open = toggleTrigger.getAttribute('aria-expanded') === 'true';
            const nextState = String(!open);
            toggleTrigger.setAttribute('aria-expanded', nextState);
            headEl.setAttribute('data-expanded', nextState);
            if (previewEl) previewEl.hidden = nextState === 'true';
            if (panelId) {
              if (nextState === 'true') {
                expandedIds.add(panelId);
                collapsedIds.delete(panelId);
              } else {
                expandedIds.delete(panelId);
                collapsedIds.add(panelId);
              }
              saveExpanded();
              saveCollapsed();
            }
            if (!open) {
              accordionEl.removeAttribute('hidden');
              accordionEl.dispatchEvent(new CustomEvent('numbers:reset', { bubbles: true }));
              loadContent();
            } else {
              accordionEl.setAttribute('hidden', 'until-found');
            }
          }
          accordionEl.addEventListener('beforematch', () => {
            toggleTrigger.setAttribute('aria-expanded', 'true');
            headEl.setAttribute('data-expanded', 'true');
            if (previewEl) previewEl.hidden = true;
            loadContent();
          });
          headEl.addEventListener('click', event => {
            if (event.target.closest('a, button, input, select, textarea, [contenteditable="true"]')) return;
            toggle();
          });
          toggleTrigger.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              toggle();
            } else if (event.key === ' ') {
              event.preventDefault();
            }
          });
          toggleTrigger.addEventListener('keyup', event => {
            if (event.key === ' ') {
              event.preventDefault();
              toggle();
            }
          });
          toggleEntry = toggle;
          if (entry.collapsed === false && !collapsedIds.has(panelId)) toggle();
        }
        if (tags.length > 0) {
          const tagsEl = document.createElement('span');
          tagsEl.className = 'entry-tags';
          const tagIcons = {
            'financials': '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="tag-icon" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>',
            'media': '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="tag-icon" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polygon points="10 8 16 12 10 16 10 8"></polygon></svg>',
            'video': '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="tag-icon" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>',
            'external': '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="tag-icon" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>',
            'book': '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="tag-icon" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>'
          };
          tags.forEach(tag => {
            const chip = document.createElement('button');
            chip.type = 'button';
            const iconHtml = tagIcons[tag] || tagIcons[String(tag).toLowerCase()] || '';
            chip.className = 'entry-tag-chip' + (iconHtml ? ' tag-' + String(tag).toLowerCase() : '');
            chip.dataset.tag = tag;
            chip.innerHTML = iconHtml + '#' + escapeHtml(tag);
            chip.setAttribute('aria-label', 'Filter by tag #' + tag);
            chip.setAttribute('aria-pressed', 'false');
            chip.title = 'Filter by tag #' + tag;
            tagsEl.appendChild(chip);
          });
          headEl.appendChild(tagsEl);
        }

        div.appendChild(headEl);

        if (entry.preview) {
          const isSource = entry.preview === 'Source';
          previewEl = document.createElement(isSource ? 'a' : 'p');
          previewEl.className = 'entry-preview';
          if (isSource) {
            previewEl.className = 'entry-preview';
            previewEl.href = entry.link || 'https://omegleweb.io/';
            previewEl.target = '_blank';
            previewEl.rel = 'noopener noreferrer';
            previewEl.title = 'Source';
            let sourceHost = 'omegleweb.io';
            if (entry.link) {
              try {
                const linkUrl = new URL(entry.link, window.location.href);
                sourceHost = linkUrl.host === window.location.host
                  ? linkUrl.pathname.replace(/^\//, '') || linkUrl.host
                  : linkUrl.hostname;
              } catch (e) {
                sourceHost = entry.link;
              }
            }
            previewEl.setAttribute('aria-label', 'Source: ' + sourceHost);
            previewEl.innerHTML = '<span class="entry-source-icon">' + SOURCE_ICON + '</span><span class="entry-source-text">' + escapeHtml(sourceHost) + '</span>';
          } else {
            previewEl.textContent = entry.preview;
            if (toggleEntry) {
              previewEl.classList.add('entry-preview-toggle');
              previewEl.addEventListener('click', () => toggleEntry());
            }
          }
          div.appendChild(previewEl);
        }

        if (entry.preview !== 'Source' && videoEmbedUrl(entry.link)) {
          const videoEl = document.createElement('div');
          videoEl.className = 'video-placeholder';
          videoEl.setAttribute('role', 'button');
          videoEl.setAttribute('tabindex', '0');
          videoEl.setAttribute('data-video-src', videoEmbedUrl(entry.link));
          videoEl.setAttribute(
            'aria-label',
            'Play video' + (entry.title ? ': ' + escapeHtml(entry.title) : '')
          );
          videoEl.textContent = 'Play video';
          div.appendChild(videoEl);
        }

        if (titleVideoUrl) {
          const videoEl = document.createElement('div');
          videoEl.className = 'video-placeholder';
          videoEl.setAttribute('role', 'button');
          videoEl.setAttribute('tabindex', '0');
          videoEl.setAttribute('data-video-src', titleVideoUrl);
          videoEl.setAttribute(
            'aria-label',
            'Play video' + (entry.title ? ': ' + escapeHtml(entry.title) : '')
          );
          videoEl.textContent = 'Play video';
          div.appendChild(videoEl);
        }

        let contentEl = null;
        if (hasContent && !hasToggle) {
          contentEl = document.createElement('div');
          contentEl.className = 'entry-content';
          contentEl.innerHTML = normalizeContent(parseInline(entry.content, true));
          renderCharts(contentEl);
          enhanceCodeBlocks(contentEl);
          div.appendChild(contentEl);
        }
        if (accordionEl) div.appendChild(accordionEl);
        if (!hasToggle) {
          const footer = appendPermalink(div, '#' + div.dataset.slug, 'Permalink');
          if (entry.preview !== 'Source') {
            promoteSourceToFooter(contentEl, footer);
          }
        }
        return div;
      }

      function buildDay(day, index) {
        const section = document.createElement('section');
        section.className = 'day';
        if (index >= INITIAL_RENDER_DAYS) {
          section.classList.add('deferred');
        }
        section.dataset.date = day.date;
        section.id = day.date;
        (day.entries || []).forEach(entry => {
          try {
            section.appendChild(buildEntry(entry, day.date));
          } catch (err) {
            console.error('Failed to render entry:', entry && entry.title, err);
          }
        });
        return section;
      }

      function setEmptyMessage(message) {
        if (!emptyEl) return;
        emptyEl.textContent = message;
      }

      function updateResultCount() {
        if (!resultCountEl) return;
        const shown = feed.querySelectorAll('.entry').length;
        const total = window.journalApp && window.journalApp.getTotalEntries
          ? window.journalApp.getTotalEntries()
          : activeDays.reduce((sum, day) => sum + ((day.entries || []).length), 0);
        const desc = typeof window.getJournalFilterDesc === 'function' ? window.getJournalFilterDesc() : '';
        resultCountEl.textContent = `Showing ${shown} of ${total} entries` + (desc ? ` · ${desc}` : '');
        resultCountEl.hidden = total === 0 || shown === 0;
      }

      function scrollToHash() {
        const id = window.location.hash.slice(1);
        if (!id) return false;
        const escaped = id.replace(/"/g, '\\"');
        const target = document.getElementById(id)
          || document.querySelector('[data-slug="' + escaped + '"]')
          || document.querySelector('[data-date="' + escaped + '"]');
        if (!target) return false;
        const toggleHead = target.querySelector('.entry-head.has-toggle .entry-toggle-trigger') || target.closest('.entry')?.querySelector('.entry-head.has-toggle .entry-toggle-trigger');
        if (toggleHead && toggleHead.getAttribute('aria-expanded') === 'false') {
          toggleHead.click();
        }
        const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        setTimeout(() => target.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' }), 50);
        return true;
      }

      // Inline entries are addressed by `data-slug` rather than an element `id`,
      // so clicking a permalink only changes the hash; without this the browser
      // has no native anchor target and nothing scrolls or expands.
      window.addEventListener('hashchange', scrollToHash);

      // Append the next `count` days of activeDays to the feed. Returns
      // how many days were appended (0 when nothing remains).
      function appendDayRange(count) {
        if (filteredMode) return 0;
        const next = activeDays.slice(renderIndex, renderIndex + count);
        if (!next.length) {
          loadMore.classList.toggle('is-visible', renderIndex < activeDays.length);
          emptyEl.style.display = activeDays.length === 0 ? 'block' : 'none';
          return 0;
        }
        const fragment = document.createDocumentFragment();
        next.forEach((day, idx) => fragment.appendChild(buildDay(day, renderIndex + idx)));
        feed.appendChild(fragment);
        if (window.syncJournalTagStates) window.syncJournalTagStates();
        renderIndex += next.length;
        loadMore.classList.toggle('is-visible', renderIndex < activeDays.length);
        emptyEl.style.display = activeDays.length === 0 ? 'block' : 'none';
        updateResultCount();
        return next.length;
      }

      // Finish a pending chunked initial render synchronously (e.g. the
      // reader clicked Load More before the remaining days were built).
      function flushPendingInitialRender() {
        if (!pendingInitialTarget) return;
        const target = pendingInitialTarget;
        pendingInitialTarget = 0;
        initialRenderToken += 1;
        while (!filteredMode && renderIndex < target) {
          if (!appendDayRange(1)) break;
        }
      }

      // Build the rest of the initial batch one day per yielded task, so
      // the first chunk paints before the below-fold days are constructed.
      // The token invalidates this loop when a newer render supersedes it.
      async function scheduleInitialRender(token, target) {
        try {
          while (token === initialRenderToken && !filteredMode && renderIndex < target) {
            await yieldToMain();
            if (token !== initialRenderToken || filteredMode) return;
            appendDayRange(1);
          }
        } finally {
          if (token === initialRenderToken) {
            pendingInitialTarget = 0;
            if (renderIndex >= target) {
              // Chunks appended after the synchronous restore may contain
              // expanded entries or the restored scroll target.
              restoreExpandedEntries();
              restoreScroll();
            }
          }
        }
      }

      function renderDefault(keepHash) {
        renderWithTransition(function () {
          filteredMode = false;
          activeDays = allDays;
          renderIndex = 0;
          feed.innerHTML = '';
          initialRenderToken += 1;
          pendingInitialTarget = 0;
          const initialTarget = Math.min(INITIAL_RENDER_DAYS, activeDays.length);
          appendDayRange(Math.min(FIRST_RENDER_DAYS, initialTarget));
          if (keepHash !== false && window.location.hash) {
            // Deep link: finish the initial batch (and beyond, via
            // renderMore) synchronously so the target exists to scroll to.
            while (renderIndex < initialTarget) {
              if (!appendDayRange(1)) break;
            }
            if (!scrollToHash() && renderIndex < activeDays.length) {
              renderMore(true);
            }
          } else if (renderIndex < initialTarget) {
            pendingInitialTarget = initialTarget;
            scheduleInitialRender(initialRenderToken, initialTarget);
          }
        }, true);
        restoreExpandedEntries();
        restoreScroll();
      }

      function renderMore(keepHash) {
        if (filteredMode) return;
        flushPendingInitialRender();
        const batchSize = renderIndex === 0 ? INITIAL_RENDER_DAYS : LOAD_MORE_RENDER_DAYS;
        appendDayRange(batchSize);
        if (keepHash !== false && window.location.hash) {
          if (!scrollToHash() && renderIndex < activeDays.length) {
            renderMore(true);
          }
        }
      }

      function renderFilteredDays(days, meta) {
        // Supersede any pending chunked initial render.
        initialRenderToken += 1;
        pendingInitialTarget = 0;
        renderWithTransition(function () {
          filteredMode = true;
          activeDays = Array.isArray(days) ? days : [];
          renderIndex = activeDays.length;
          feed.innerHTML = '';
          const fragment = document.createDocumentFragment();
          activeDays.forEach((day, idx) => fragment.appendChild(buildDay(day, idx)));
          feed.appendChild(fragment);
          if (window.syncJournalTagStates) window.syncJournalTagStates();
          loadMore.classList.remove('is-visible');
          loadMore.style.display = 'none';
          const matching = meta && typeof meta.matchingEntries === 'number' ? meta.matchingEntries : 0;
          const total = meta && typeof meta.totalEntries === 'number' ? meta.totalEntries : 0;
          if (activeDays.length === 0) {
            setEmptyMessage(total ? `No entries match those filters (${total} total entries). Try clearing them.` : 'No entries match those filters. Try clearing them.');
            emptyEl.style.display = 'block';
          } else {
            emptyEl.style.display = 'none';
          }
          setStatus(`${matching} ${matching === 1 ? 'entry' : 'entries'} found`);
          updateResultCount();
        });
        setTimeout(updateToggleAllLabel, 0);
        restoreExpandedEntries();
      }

      function showDefaultView() {
        loadMore.style.display = '';
        setEmptyMessage('No entries found.');
        // If the unfiltered feed is already rendered (e.g. filterJournalEntries
        // ran after initial load), don't wipe and re-render the whole archive
        // just to satisfy the hash. Just scroll to it if present, then restore
        // state. A filtered render must always be replaced, though.
        if (!filteredMode && document.querySelectorAll('.entry').length > 0) {
            if (window.location.hash) scrollToHash();
            restoreExpandedEntries();
            restoreScroll();
            return;
        }
        renderDefault(window.location.hash ? true : false);
      }

      window.journalApp = {
        isReady: function () { return allDays.length > 0; },
        getDays: function () { return allDays; },
        getEntryTags: getEntryTags,
        getTotalEntries: function () {
          return allDays.reduce((sum, day) => sum + ((day.entries || []).length), 0);
        },
        renderDefault: showDefaultView,
        renderFiltered: renderFilteredDays,
        setEmptyMessage: setEmptyMessage
      };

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
      feed.addEventListener('click', event => {
        activateVideo(event.target.closest('[data-video-src]'));
      });
      feed.addEventListener('keydown', event => {
        const target = event.target.closest('[data-video-src]');
        if (!target) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activateVideo(target);
        }
      });
      feed.addEventListener('click', function (event) {
        const img = event.target.closest('.entry-content img, .accordion-inner img');
        if (!img) return;
        event.preventDefault();
        openLightbox(img.currentSrc || img.src, img.alt);
      });
      if (imageLightbox) {
        imageLightbox.addEventListener('click', function (event) {
          if (event.target === imageLightbox) closeLightbox();
        });
        const closeBtn = imageLightbox.querySelector('.image-lightbox-close');
        if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
      }

      document.addEventListener('keydown', function (event) {
        const target = event.target;
        const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
        if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === 'j' || event.key === 'k') {
          const heads = Array.prototype.slice.call(document.querySelectorAll('.entry-head.has-toggle .entry-toggle-trigger'));
          if (!heads.length) return;
          event.preventDefault();
          const current = heads.indexOf(document.activeElement);
          const next = current === -1
            ? (event.key === 'j' ? 0 : heads.length - 1)
            : Math.max(0, Math.min(heads.length - 1, current + (event.key === 'j' ? 1 : -1)));
          const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          heads[next].focus();
          heads[next].scrollIntoView({ block: 'center', behavior: prefersReducedMotion ? 'auto' : 'smooth' });
        }
      });

      loadMore.addEventListener('click', function () { renderMore(true); });

      const toggleAllBtn = document.getElementById('toggle-all-entries');
      function updateToggleAllLabel() {
        if (!toggleAllBtn) return;
        const heads = document.querySelectorAll('.entry-head.has-toggle .entry-toggle-trigger');
        const allOpen = heads.length > 0 && Array.prototype.every.call(heads, h => h.getAttribute('aria-expanded') === 'true');
        toggleAllBtn.setAttribute('aria-expanded', String(allOpen));
        toggleAllBtn.textContent = allOpen ? 'Collapse all' : 'Expand all';
      }
      if (toggleAllBtn) {
        toggleAllBtn.addEventListener('click', function () {
          const heads = Array.from(document.querySelectorAll('.entry-head.has-toggle .entry-toggle-trigger'));
          const allOpen = heads.length > 0 && heads.every(h => h.getAttribute('aria-expanded') === 'true');
          const target = !allOpen;
          heads.forEach(h => {
            if ((h.getAttribute('aria-expanded') === 'true') !== target) h.click();
          });
          updateToggleAllLabel();
        });
      }
      feed.addEventListener('click', function (e) {
        if (e.target.closest('.entry-head.has-toggle')) setTimeout(updateToggleAllLabel, 0);
      }, true);

      fetch('/json/journal.json').then(response => response.ok ? response.json() : Promise.reject(response.status))
        .then(async (data) => {
          allDays = Array.isArray(data) ? data : [];
          computeNewEntries();
          const loadingEl = document.getElementById('feed-loading');
          if (loadingEl) loadingEl.style.display = 'none';
          feed.setAttribute('aria-busy', 'false');
          feed.removeAttribute('inert');

           showDefaultView();
           setTimeout(updateToggleAllLabel, 0);

          // Let the first feed chunk paint before building the filter bar
          // (hundreds of tag pills plus a full tag count over the archive).
          // With filter/search params in the URL, init synchronously instead
          // so a deep link does not flash the unfiltered feed first.
          if (!window.location.search) {
            await yieldToMain();
          }
          await ensureJournalFiltersScript();
          if (typeof window.initJournalFilters === 'function') {
            window.initJournalFilters();
          } else if (typeof window.filterJournalEntries === 'function') {
            window.filterJournalEntries();
          }

          // Resolve the hash only after the feed's final render. Filter setup
          // re-renders the feed (deferred to DOMContentLoaded while the document
          // is still parsing), which would otherwise collapse a permalink's
          // target entry immediately after scrollToHash() opened it.
          if (window.location.hash) {
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', scrollToHash, { once: true });
            } else {
              scrollToHash();
            }
          }
        })
        .catch(() => {
          const loadingEl = document.getElementById('feed-loading');
          if (loadingEl) loadingEl.style.display = 'none';
          feed.setAttribute('aria-busy', 'false');
          feed.removeAttribute('inert');
          feed.innerHTML = '<p class="journal-load-error">Failed to load journal.json</p>';
          emptyEl.style.display = 'none';
          loadMore.style.display = 'none';
        });
      }

      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
      } else {
        boot();
      }
    })();
