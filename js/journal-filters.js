// Journal tag/category filtering.
// Filter state lives in the URL (?media=, ?tag=) and is driven by the
// tag pills in the filter bar (all tags, horizontally scrollable) and
// the per-entry tag chips.
(function() {
    'use strict';

    // Variant -> canonical tag. Keeps counting, filtering, and deep links
    // consistent even when posts use different spellings of the same topic.
    const TAG_ALIASES = {
        "aca": "obamacare",
        "agtech": "precision-agriculture",
        "altruism": "politics",
        "american-pie": "music",
        "anaerobic": "recycling",
        "analysis": "crime",
        "antitrust": "legal",
        "assault-weapons": "second-amendment",
        "astronomy": "space",
        "autonomous-vehicles": "robotaxi",
        "benefits": "public-benefits",
        "book": "books",
        "border": "immigration",
        "border-security": "drug-smuggling",
        "budget": "fiscal",
        "business": "corporate",
        "campaign-finance": "politics",
        "campus": "colleges",
        "capital-punishment": "death-penalty",
        "case-shiller": "housing",
        "cbp": "immigration",
        "census": "css",
        "chapter-62f": "massachusetts",
        "christmas": "music",
        "climate-change": "climate",
        "cocaine": "drug-smuggling",
        "cocktails": "food",
        "college": "colleges",
        "commerce": "labor",
        "conditions": "military",
        "consumer-confidence": "sentiment",
        "cost-of-living": "education",
        "courts": "legal",
        "creativity": "culture",
        "critique": "media-critique",
        "cybercab": "robotaxi",
        "database": "healthcare",
        "datacenters": "wave-energy",
        "demand": "energy",
        "demographics": "digital-life",
        "deportations": "immigration",
        "design": "css",
        "detention": "human-rights",
        "diesel": "energy",
        "digital-thread": "manufacturing",
        "dynasty": "family",
        "economics": "economy",
        "eeo-1": "eeoc",
        "efficiency": "gig-economy",
        "electric": "motorcycle",
        "employment": "labor",
        "ems": "micromobility",
        "ethics": "legal",
        "excessive-fines": "eighth-amendment",
        "execution": "death-penalty",
        "federal-reserve": "fed",
        "flights": "aviation",
        "fred": "financials",
        "funding": "usaid",
        "gasoline": "oil",
        "ground-stop": "aviation",
        "growth": "gdp",
        "guns": "second-amendment",
        "hardpower": "hard-power",
        "health": "healthcare",
        "history": "economy",
        "income": "wealth",
        "injuries": "safety",
        "inspector-general": "government",
        "instagram": "social-media",
        "international-relations": "geopolitics",
        "irs": "tax",
        "journalism": "media",
        "jurisdiction": "legal",
        "justice": "legal",
        "kei": "cars",
        "kinetic-strike": "hard-power",
        "lawsuit": "litigation",
        "livestream": "opera",
        "lombard-loan": "lombard-credit",
        "manufacturing-as-a-service": "manufacturing",
        "maritime": "legal",
        "mathematics": "science",
        "media-ethics": "media-critique",
        "medical": "healthcare",
        "meta": "social-media",
        "microfluidics": "3d-printing",
        "mindfulness": "parenting",
        "mortgage": "housing",
        "munition": "military",
        "munitions": "military",
        "narrative": "space",
        "natue": "nature",
        "navy": "military",
        "nfl": "sports",
        "nobel": "science",
        "nostalgia": "film",
        "nvda": "nvidia",
        "obituary": "music",
        "oversight": "government",
        "party-drugs": "ketamine",
        "party-schools": "colleges",
        "personality": "psychology",
        "physics": "science",
        "platform": "technology",
        "posture-statement": "hard-power",
        "presence": "parenting",
        "private-equity": "venture",
        "propaganda": "media-critique",
        "public-safety": "safety",
        "rankings": "colleges",
        "rates": "housing",
        "religion": "philosophy",
        "report": "wealth",
        "reporting": "labor",
        "retail": "markets",
        "roman-space-telescope": "space",
        "sb-9": "california",
        "scion": "toyota",
        "scooters": "micromobility",
        "settlement": "energy",
        "smartphone": "digital-life",
        "softpower": "soft-power",
        "southcom": "military",
        "special-k": "ketamine",
        "spending": "public-spending",
        "state-department": "foreign-policy",
        "states": "freedom",
        "stay": "scotus",
        "stocks": "markets",
        "student-reviews": "colleges",
        "taxes": "tax",
        "tiktok": "social-media",
        "tort-reform": "litigation",
        "towns": "massachusetts",
        "urban": "crime",
        "us-foreign-policy": "foreign-policy",
        "venus": "space",
        "washington": "legal",
        "waste-management": "recycling",
        "waste-to-energy": "recycling",
        "weather": "climate",
        "web": "css",
        "weight-loss": "glp1",
        "workplace": "labor",
        "yields": "term-premia",
        "youtube": "video",
    };

    // Media-type categories, matched against entry tags. Only reachable
    // via ?media= deep links (e.g. index.html?media=book); there is no
    // media pill UI, tag pills filter by single tags instead.
    const MEDIA_FILTERS = [
        { id: 'movie', name: 'Movies', tags: ['movie', 'film'] },
        { id: 'book', name: 'Books', tags: ['book', 'books'] },
        { id: 'podcast', name: 'Podcasts', tags: ['podcast'] },
        { id: 'song', name: 'Music', tags: ['song', 'music'] },
        { id: 'poem', name: 'Poems', tags: ['poem', 'poems', 'poetry', 'verse'] },
        { id: 'video', name: 'Videos', tags: ['video'] }
    ];

    const MEDIA_TAG_SETS = MEDIA_FILTERS.reduce((acc, filter) => {
        acc[filter.id] = new Set(filter.tags.map(canonicalTag));
        return acc;
    }, {});
    const MEDIA_IDS = new Set(MEDIA_FILTERS.map(filter => filter.id));
    const MEDIA_NAMES = MEDIA_FILTERS.reduce((acc, filter) => {
        acc[filter.id] = filter.name;
        return acc;
    }, {});

    let currentCategory = 'all';
    const currentTags = new Set();
    let currentTagSort = 'freq';
    let currentSearch = '';
    let searchInputEl = null;
    let searchIndexData = null;
    let searchIndexPromise = null;
    let appReady = false;
    let tagPillRowEl = null;
    let tagPillEls = [];
    let appliedTagSort = '';
    // Tag of the pill the row was last scrolled to. The "All" pill ('') is
    // first in the row and visible without scrolling, so start there:
    // syncing with no filter change then skips the getBoundingClientRect
    // reads below, which would force a full-page reflow on initial load.
    let scrolledPillTag = '';

    // Full-text index (json/journal-search.json) is fetched lazily on the
    // first non-empty search so it never touches the critical path.
    function ensureSearchIndex() {
        if (!searchIndexPromise) {
            searchIndexPromise = fetch('/json/journal-search.json')
                .then(function(r) { return r.ok ? r.json() : {}; })
                .then(function(data) { searchIndexData = data || {}; })
                .catch(function() { searchIndexData = {}; });
        }
        return searchIndexPromise;
    }

    function resetAllFilters() {
        currentCategory = 'all';
        currentTags.clear();
        currentSearch = '';
        if (searchInputEl) searchInputEl.value = '';
    }

    function normalizeTag(tag) {
        return String(tag || '').trim().toLowerCase();
    }

    function canonicalTag(tag) {
        const key = normalizeTag(tag);
        return TAG_ALIASES[key] || key;
    }

    function getApp() {
        return window.journalApp || null;
    }

    function getEntryTags(entry) {
        const app = getApp();
        if (app && typeof app.getEntryTags === 'function') {
            return app.getEntryTags(entry) || [];
        }
        return Array.isArray(entry.tags) ? entry.tags.slice() : [];
    }

    function entryTagKeys(entry) {
        return getEntryTags(entry).map(canonicalTag).filter(Boolean);
    }

    function entrySearchText(entry) {
        const parts = [
            entry.title,
            entry.preview,
            entry.content,
            getEntryTags(entry).join(' ')
        ];
        if (entry.file && searchIndexData && searchIndexData[entry.file]) {
            parts.push(searchIndexData[entry.file]);
        }
        return parts.filter(Boolean).join(' ').toLowerCase();
    }

    function matchesSearch(entry) {
        if (!currentSearch) return true;
        const text = entrySearchText(entry);
        return currentSearch.split(/\s+/).every(term => text.indexOf(term) !== -1);
    }

    function describeFilters() {
        const parts = [];
        if (currentCategory && currentCategory !== 'all') {
            parts.push(MEDIA_NAMES[currentCategory] || currentCategory);
        }
        if (currentTags.size) parts.push(Array.from(currentTags, function(t) { return '#' + t; }).join(' + '));
        if (currentSearch) parts.push('"' + currentSearch + '"');
        return parts.join(' + ');
    }

    function syncURL(push) {
        const url = new URL(window.location);
        if (currentCategory && currentCategory !== 'all') {
            url.searchParams.set('media', currentCategory);
        } else {
            url.searchParams.delete('media');
        }
        url.searchParams.delete('category');
        url.searchParams.delete('filter');
        url.searchParams.delete('tag');
        currentTags.forEach(function(t) { url.searchParams.append('tag', t); });
        if (currentTagSort === 'az') {
            url.searchParams.set('sort', 'az');
        } else {
            url.searchParams.delete('sort');
        }
        if (currentSearch) {
            url.searchParams.set('search', currentSearch);
        } else {
            url.searchParams.delete('search');
        }
        url.pathname = '/';
        if (push && url.href !== window.location.href) {
            window.history.pushState({}, '', url);
        } else if (!push) {
            window.history.replaceState({}, '', url);
        }
    }

    function readURL() {
        const params = new URLSearchParams(window.location.search);
        const cat = params.get('media') || params.get('category') || params.get('filter');
        currentCategory = cat && (cat === 'all' || MEDIA_IDS.has(cat)) ? cat : 'all';
        const pathTag = window.location.pathname.match(/^\/tag\/([^/]+)\/?$/);
        const rawTags = params.getAll('tag');
        if (pathTag) rawTags.push(decodeURIComponent(pathTag[1]));
        currentTags.clear();
        rawTags.forEach(function(raw) {
            const key = canonicalTag(raw);
            if (key) currentTags.add(key);
        });
        currentTagSort = params.get('sort') === 'az' ? 'az' : 'freq';
        currentSearch = (params.get('search') || '').trim().toLowerCase();
    }

    function toggleTagFilter(tagKey) {
        if (currentTags.has(tagKey)) {
            currentTags.delete(tagKey);
        } else {
            currentTags.add(tagKey);
        }
        filterJournalEntries(true);
        window.scrollTo(0, 0);
    }

    function syncSortToggleUI() {
        const btn = document.getElementById('tagSortToggle');
        if (!btn) return;
        const az = currentTagSort === 'az';
        btn.setAttribute('aria-pressed', az ? 'true' : 'false');
        btn.textContent = az ? 'A–Z' : 'Freq';
        const visible = az ? 'A–Z' : 'Freq';
        const action = az ? 'sort tags by frequency' : 'sort tags alphabetically';
        // Accessible name must contain the visible label text (WCAG 2.5.3).
        const label = visible + ', ' + action;
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }

    // Reorders tag pills (All stays first) when the sort mode changes;
    // a no-op when the requested order is already applied.
    function applyTagSort() {
        if (!tagPillRowEl || appliedTagSort === currentTagSort) return;
        const focused = tagPillEls.find(function(p) { return p === document.activeElement; });
        const ordered = tagPillEls.slice();
        if (currentTagSort === 'az') {
            ordered.sort(function(a, b) { return a.dataset.tag.localeCompare(b.dataset.tag); });
        } else {
            ordered.sort(function(a, b) { return Number(a.dataset.freqOrder) - Number(b.dataset.freqOrder); });
        }
        ordered.forEach(function(p) { tagPillRowEl.appendChild(p); });
        appliedTagSort = currentTagSort;
        syncSortToggleUI();
        if (focused) focused.focus({ preventScroll: true });
    }

    function updateActiveTagUI() {
        document.querySelectorAll('.entry-tag-chip').forEach(chip => {
            const active = currentTags.has(canonicalTag(chip.dataset.tag));
            chip.classList.toggle('active', active);
            chip.setAttribute('aria-pressed', active ? 'true' : 'false');
            chip.title = active ? 'Remove tag filter' : 'Filter by tag #' + chip.dataset.tag;
        });
        const allPills = Array.from(document.querySelectorAll('.tag-pill'));
        // Roving tabindex: exactly one tab stop — the first pressed pill
        // in row order (All when nothing is pressed).
        const tabStopPill = allPills.find(function(pill) {
            return pill.classList.contains('tag-pill-all')
                ? (currentTags.size === 0 && currentCategory === 'all')
                : currentTags.has(pill.dataset.tag);
        }) || allPills[0];
        allPills.forEach(pill => {
            const isAll = pill.classList.contains('tag-pill-all');
            const active = isAll
                ? (currentTags.size === 0 && currentCategory === 'all')
                : currentTags.has(pill.dataset.tag);
            pill.setAttribute('aria-pressed', active ? 'true' : 'false');
            pill.tabIndex = pill === tabStopPill ? 0 : -1;
        });
        // Every tag is a pill now, so the active one may sit off-screen
        // in the horizontal scroll — bring it into view when it changes.
        const activePill = document.querySelector('.tag-pill[aria-pressed="true"]');
        const pillRowEl = activePill && activePill.closest('.filters');
        const activePillTag = activePill ? (activePill.dataset.tag || '') : '';
        if (activePill && pillRowEl && activePillTag !== scrolledPillTag) {
            scrolledPillTag = activePillTag;
            const pillRect = activePill.getBoundingClientRect();
            const rowRect = pillRowEl.getBoundingClientRect();
            const fullyVisible = pillRect.left >= rowRect.left && pillRect.right <= rowRect.right;
            if (!fullyVisible) {
                const target = pillRowEl.scrollLeft + (pillRect.left - rowRect.left)
                    - (rowRect.width - pillRect.width) / 2;
                pillRowEl.scrollTo({
                    left: Math.max(0, target),
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
                });
            }
        }
    }

    function matchesCategory(entryTags, categoryId) {
        if (!categoryId || categoryId === 'all') return true;
        const matchSet = MEDIA_TAG_SETS[categoryId];
        if (!matchSet) return false;
        return entryTags.some(tag => matchSet.has(tag));
    }

    function announceResult(matchingEntries, totalEntries) {
        const desc = describeFilters();
        const countText = `${matchingEntries} ${matchingEntries === 1 ? 'entry' : 'entries'}`;
        const statusEl = document.getElementById('journal-status');
        if (statusEl) {
            statusEl.textContent = desc
                ? `Showing ${countText} · ${desc} (of ${totalEntries})`
                : `Showing ${countText}`;
        }
        // Visible counterpart to the sr-only status above (which stays the
        // live announcer, so the banner itself is not a live region).
        const bannerEl = document.getElementById('filter-banner');
        const bannerTextEl = document.getElementById('filter-banner-text');
        if (bannerEl && bannerTextEl) {
            bannerTextEl.textContent = desc ? `Showing ${countText} · ${desc}` : '';
            bannerEl.hidden = !desc;
        }
    }

    function syncEmptyCta(matchingEntries, hasFilters) {
        const emptyEl = document.getElementById('empty');
        if (!emptyEl) return;
        const existing = emptyEl.parentNode.querySelector('.empty-clear-btn');
        const shouldShow = hasFilters && matchingEntries === 0;
        if (shouldShow && !existing) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'empty-clear-btn';
            btn.textContent = 'Clear filters';
            btn.addEventListener('click', function clearFilters() {
                resetAllFilters();
                filterJournalEntries(true);
            });
            emptyEl.parentNode.insertBefore(btn, emptyEl.nextSibling);
        } else if (!shouldShow && existing) {
            existing.remove();
        }
    }

    // Highlight matched terms via the CSS Custom Highlight API — no DOM
    // mutation, so it can't disturb the rendered entries.
    function highlightSearchTerms() {
        if (typeof Highlight === 'undefined' || !CSS.highlights) return;
        const feed = document.getElementById('feed');
        if (!feed) return;
        if (!currentSearch) {
            CSS.highlights.delete('journal-search');
            return;
        }
        const terms = currentSearch.split(/\s+/).filter(Boolean);
        if (!terms.length) {
            CSS.highlights.delete('journal-search');
            return;
        }
        const ranges = [];
        const walker = document.createTreeWalker(feed, NodeFilter.SHOW_TEXT, {
            acceptNode: function(node) {
                const el = node.parentElement;
                if (!el || el.closest('script,style')) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let node;
        while ((node = walker.nextNode())) {
            const text = node.nodeValue.toLowerCase();
            for (const term of terms) {
                let i = text.indexOf(term);
                while (i !== -1) {
                    try {
                        const range = document.createRange();
                        range.setStart(node, i);
                        range.setEnd(node, i + term.length);
                        ranges.push(range);
                    } catch (e) {}
                    i = text.indexOf(term, i + term.length);
                }
            }
        }
        CSS.highlights.set('journal-search', new Highlight(...ranges));
    }

    function filterJournalEntries(pushHistory) {
        const push = !!pushHistory;
        const app = getApp();
        if (!app || !appReady) return;

        applyTagSort();

        const days = app.getDays ? app.getDays() : [];
        const hasFilters = currentCategory !== 'all' || currentTags.size > 0 || !!currentSearch;
        const totalEntries = app.getTotalEntries ? app.getTotalEntries() : 0;

        if (!hasFilters) {
            syncEmptyCta(0, false);
            app.renderDefault();
            app.setEmptyMessage('No entries found.');
            announceResult(totalEntries, totalEntries);
            updateActiveTagUI();
            syncURL(push);
            highlightSearchTerms();
            return;
        }

        let matchingEntries = 0;
        const filteredDays = [];

        days.forEach(day => {
            const matchedEntries = (day.entries || []).filter(entry => {
                const tagKeys = entryTagKeys(entry);
                if (!matchesCategory(tagKeys, currentCategory)) return false;
                if (currentTags.size && !Array.from(currentTags).every(function(t) { return tagKeys.includes(t); })) return false;
                if (!matchesSearch(entry)) return false;
                matchingEntries += 1;
                return true;
            });
            if (matchedEntries.length) {
                filteredDays.push({ date: day.date, entries: matchedEntries });
            }
        });

        app.renderFiltered(filteredDays, {
            matchingEntries,
            totalEntries
        });
        syncEmptyCta(matchingEntries, true);
        updateActiveTagUI();
        announceResult(matchingEntries, totalEntries);
        syncURL(push);
        highlightSearchTerms();
    }

    function initJournalFilters() {
        if (window.journalFiltersInitialized) return;
        const app = getApp();
        if (!app) return;
        window.journalFiltersInitialized = true;
        try {
            appReady = true;

            const feed = document.getElementById('feed');
            if (feed && !feed.dataset.tagFilterBound) {
                feed.dataset.tagFilterBound = '1';
                feed.addEventListener('click', function(e) {
                    const chip = e.target.closest('.entry-tag-chip');
                    if (!chip) return;
                    e.preventDefault();
                    e.stopPropagation();
                    toggleTagFilter(canonicalTag(chip.dataset.tag));
                });
            }

            const tagCounts = new Map();
            (app.getDays ? app.getDays() : []).forEach(function(day) {
                (day.entries || []).forEach(function(entry) {
                    entryTagKeys(entry).forEach(function(key) {
                        if (!key) return;
                        tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
                    });
                });
            });
            const sortedTags = Array.from(tagCounts.entries())
                .sort(function(a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); });

            const pillRow = document.getElementById('journalFilterButtons');
            if (pillRow) {
                tagPillRowEl = pillRow;
                const allPill = document.createElement('button');
                allPill.type = 'button';
                allPill.className = 'tag-pill tag-pill-all';
                allPill.dataset.tag = '';
                allPill.setAttribute('aria-pressed', 'true');
                allPill.textContent = 'All';
                allPill.title = 'Clear all filters';
                pillRow.appendChild(allPill);

                sortedTags.forEach(function(pair, pairIndex) {
                    const pill = document.createElement('button');
                    pill.type = 'button';
                    pill.className = 'tag-pill';
                    pill.dataset.tag = pair[0];
                    pill.dataset.freqOrder = String(pairIndex);
                    pill.setAttribute('aria-pressed', 'false');
                    pill.tabIndex = -1;
                    const entryLabel = pair[1] === 1 ? 'entry' : 'entries';
                    const name = document.createElement('span');
                    name.textContent = '#' + pair[0];
                    const count = document.createElement('span');
                    count.className = 'tag-pill-count';
                    count.textContent = String(pair[1]);
                    // Keep visible label ("#tagN") as a substring of the accessible name
                    // (WCAG 2.5.3 label-in-name) while exposing the unit to AT.
                    const sr = document.createElement('span');
                    sr.className = 'sr-only';
                    sr.textContent = ' ' + entryLabel;
                    count.appendChild(sr);
                    pill.append(name, count);
                    pillRow.appendChild(pill);
                    tagPillEls.push(pill);
                });

                pillRow.addEventListener('click', function(e) {
                    const pill = e.target.closest('.tag-pill');
                    if (!pill) return;
                    pillRow.querySelectorAll('.tag-pill').forEach(function(p) {
                        p.tabIndex = p === pill ? 0 : -1;
                    });
                    if (!pill.dataset.tag) {
                        resetAllFilters();
                        filterJournalEntries(true);
                        window.scrollTo(0, 0);
                        return;
                    }
                    toggleTagFilter(pill.dataset.tag);
                });

                // Toolbar keyboard pattern: arrows move between pills,
                // Home/End jump to the ends, and typing a letter jumps to
                // the next tag starting with it (Space/Enter still activate).
                pillRow.addEventListener('keydown', function(e) {
                    const current = e.target.closest('.tag-pill');
                    if (!current) return;
                    const pills = Array.from(pillRow.querySelectorAll('.tag-pill'));
                    const index = pills.indexOf(current);
                    if (index === -1) return;
                    let target = null;
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                        target = pills[(index + 1) % pills.length];
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                        target = pills[(index - 1 + pills.length) % pills.length];
                    } else if (e.key === 'Home') {
                        target = pills[0];
                    } else if (e.key === 'End') {
                        target = pills[pills.length - 1];
                    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                        const letter = e.key.toLowerCase();
                        const tags = pills.slice(1);
                        const start = tags.indexOf(current);
                        for (let i = 1; i <= tags.length; i++) {
                            const candidate = tags[(start + i) % tags.length];
                            if (candidate.dataset.tag.startsWith(letter)) {
                                target = candidate;
                                break;
                            }
                        }
                    }
                    if (!target) return;
                    e.preventDefault();
                    pills.forEach(function(p) { p.tabIndex = p === target ? 0 : -1; });
                    target.focus();
                });
            }

            const bannerClearBtn = document.getElementById('filter-banner-clear');
            if (bannerClearBtn) {
                bannerClearBtn.addEventListener('click', function() {
                    resetAllFilters();
                    filterJournalEntries(true);
                    window.scrollTo(0, 0);
                });
            }

            const sortToggleBtn = document.getElementById('tagSortToggle');
            if (sortToggleBtn) {
                sortToggleBtn.addEventListener('click', function() {
                    currentTagSort = currentTagSort === 'az' ? 'freq' : 'az';
                    applyTagSort();
                    syncURL(true);
                    updateActiveTagUI();
                });
            }

            searchInputEl = document.getElementById('journalSearchInput');
            if (searchInputEl) {
                // Start downloading the full-text index as soon as the
                // reader focuses the box, not on their first keystroke.
                ['focus', 'pointerdown'].forEach(evt => {
                    searchInputEl.addEventListener(evt, () => ensureSearchIndex(), { once: true });
                });
                let searchTimer = null;
                function applySearch() {
                    currentSearch = searchInputEl.value.trim().toLowerCase();
                    if (currentSearch) {
                        const before = searchIndexData;
                        ensureSearchIndex().then(function() {
                            if (searchIndexData !== before) filterJournalEntries();
                        });
                    }
                    filterJournalEntries();
                    window.scrollTo(0, 0);
                }
                searchInputEl.addEventListener('input', function() {
                    clearTimeout(searchTimer);
                    searchTimer = setTimeout(applySearch, 200);
                });
                searchInputEl.addEventListener('keydown', function(e) {
                    if (e.isComposing) return;
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        clearTimeout(searchTimer);
                        applySearch();
                    } else if (e.key === 'Escape' && searchInputEl.value) {
                        searchInputEl.value = '';
                        clearTimeout(searchTimer);
                        applySearch();
                    }
                });

                document.addEventListener('keydown', function(e) {
                    if (e.key !== '/' || e.isComposing) return;
                    const active = document.activeElement;
                    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
                    e.preventDefault();
                    searchInputEl.focus();
                });
            }

            readURL();
            if (searchInputEl) searchInputEl.value = currentSearch;
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', filterJournalEntries, { once: true });
            } else {
                filterJournalEntries();
            }
        } catch (error) {
            console.error('Failed to initialize journal filters:', error);
        }
    }

    function bootstrapJournalFilters(attempts) {
        attempts = attempts || 0;
        if (window.journalFiltersInitialized) return;
        if (window.journalApp && window.journalApp.isReady()) {
            initJournalFilters();
            return;
        }
        if (attempts >= 100) return;
        setTimeout(function() { bootstrapJournalFilters(attempts + 1); }, 100);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() { bootstrapJournalFilters(0); });
        window.addEventListener('load', function() { bootstrapJournalFilters(0); });
    } else {
        bootstrapJournalFilters(0);
    }

    window.addEventListener('popstate', function() {
        if (!appReady) return;
        readURL();
        filterJournalEntries();
    });

    window.initJournalFilters = initJournalFilters;
    window.filterJournalEntries = filterJournalEntries;
    window.syncJournalTagStates = updateActiveTagUI;
    window.getJournalFilterDesc = describeFilters;
})();
