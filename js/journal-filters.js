// Journal tag/category filtering.
// Filter state lives in the URL (?media=, ?tag=) and is driven by the
// per-entry tag chips; there is no separate filter bar UI.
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
        "fred": "indicators",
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

    // Media-type categories, matched against entry tags. Kept for ?media=
    // deep links (e.g. index.html?media=book) since no pill UI exists.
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

    // Content-type labels, not topics — kept out of the pill row so the
    // biggest buckets don't crowd out actual subjects.
    const META_TAGS = new Set([
        'external', 'dispatch', 'personal', 'curation',
        'media-rec', 'nyt-critique', 'media-critique'
    ]);
    const TOP_PILL_COUNT = 8;

    let currentCategory = 'all';
    let currentTag = null;
    let currentTagKey = '';
    let currentSearch = '';
    let searchInputEl = null;
    let searchIndexData = null;
    let searchIndexPromise = null;
    let appReady = false;
    let syncTagPickerUI = function() {};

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
        currentTag = null;
        currentTagKey = '';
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
        if (currentTag) parts.push('#' + currentTag);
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
        if (currentTag) {
            url.searchParams.set('tag', currentTag);
        } else {
            url.searchParams.delete('tag');
        }
        if (currentSearch) {
            url.searchParams.set('search', currentSearch);
        } else {
            url.searchParams.delete('search');
        }
        // Prefer clean /tag/<tag> URLs when the tag is the only active filter
        if (currentTag && currentCategory === 'all' && !currentSearch) {
            url.pathname = '/tag/' + encodeURIComponent(currentTag);
            url.searchParams.delete('tag');
        } else {
            url.pathname = '/';
        }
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
        const tagParam = params.get('tag') || (pathTag ? decodeURIComponent(pathTag[1]) : null);
        currentTag = tagParam ? (canonicalTag(tagParam) || tagParam) : null;
        currentTagKey = tagParam ? canonicalTag(tagParam) : '';
        currentSearch = (params.get('search') || '').trim().toLowerCase();
    }

    function toggleTagFilter(tagKey) {
        if (currentTagKey && currentTagKey === tagKey) {
            currentTag = null;
            currentTagKey = '';
        } else {
            currentTag = tagKey;
            currentTagKey = tagKey;
        }
        filterJournalEntries(true);
        window.scrollTo(0, 0);
    }

    function updateActiveTagUI() {
        document.querySelectorAll('.entry-tag-chip').forEach(chip => {
            const active = canonicalTag(chip.dataset.tag) === currentTagKey;
            chip.classList.toggle('active', active);
            chip.setAttribute('aria-pressed', active ? 'true' : 'false');
            chip.title = active ? 'Clear tag filter' : 'Filter by tag #' + chip.dataset.tag;
        });
        document.querySelectorAll('.tag-pill').forEach(pill => {
            const isAll = pill.classList.contains('tag-pill-all');
            const active = isAll
                ? (!currentTagKey && currentCategory === 'all')
                : pill.dataset.tag === currentTagKey;
            pill.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        syncTagPickerUI();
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

        const days = app.getDays ? app.getDays() : [];
        const hasFilters = currentCategory !== 'all' || !!currentTagKey || !!currentSearch;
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
                if (currentTagKey && !tagKeys.includes(currentTagKey)) return false;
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

            const tagInput = document.getElementById('tagFilterInput');
            const clearTagBtn = document.getElementById('clearTagFilter');
            if (tagInput) {
                let tagPickerDirty = false;
                let focusList = false;
                let renderedQuery = null;
                let visibleTags = [];
                let highlightedIndex = -1;
                const knownTags = new Set();
                const tagCounts = new Map();
                (app.getDays ? app.getDays() : []).forEach(function(day) {
                    (day.entries || []).forEach(function(entry) {
                        entryTagKeys(entry).forEach(function(key) {
                            if (!key) return;
                            knownTags.add(key);
                            tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
                        });
                    });
                });
                const sortedTags = Array.from(tagCounts.entries())
                    .sort(function(a, b) { return b[1] - a[1] || a[0].localeCompare(b[0]); });
                const sortedTagKeys = sortedTags.map(function(pair) { return pair[0]; });

                const pillRow = document.getElementById('journalFilterButtons');
                if (pillRow) {
                    const allPill = document.createElement('button');
                    allPill.type = 'button';
                    allPill.className = 'tag-pill tag-pill-all';
                    allPill.dataset.tag = '';
                    allPill.setAttribute('aria-pressed', 'true');
                    allPill.textContent = 'All';
                    allPill.title = 'Clear all filters';
                    pillRow.appendChild(allPill);

                    sortedTags
                        .filter(function(pair) { return !META_TAGS.has(pair[0]); })
                        .slice(0, TOP_PILL_COUNT)
                        .forEach(function(pair) {
                            const pill = document.createElement('button');
                            pill.type = 'button';
                            pill.className = 'tag-pill';
                            pill.dataset.tag = pair[0];
                            pill.setAttribute('aria-pressed', 'false');
                            pill.textContent = '#' + pair[0];
                            pill.title = pair[1] + (pair[1] === 1 ? ' entry' : ' entries');
                            pillRow.appendChild(pill);
                        });

                    pillRow.addEventListener('click', function(e) {
                        const pill = e.target.closest('.tag-pill');
                        if (!pill) return;
                        if (!pill.dataset.tag) {
                            resetAllFilters();
                            filterJournalEntries(true);
                            window.scrollTo(0, 0);
                            return;
                        }
                        toggleTagFilter(pill.dataset.tag);
                    });
                }

                const tagPicker = tagInput.closest('.tag-picker');
                const dropdown = document.getElementById('journalTagDropdown') || document.createElement('div');
                dropdown.id = 'journalTagDropdown';
                dropdown.className = 'tag-dropdown';
                dropdown.setAttribute('role', 'listbox');
                dropdown.setAttribute('aria-label', 'Journal tags');
                dropdown.hidden = true;
                document.body.appendChild(dropdown);

                function closeTagDropdown() {
                    if (dropdown.hidden) return;
                    dropdown.hidden = true;
                    dropdown.replaceChildren();
                    tagInput.setAttribute('aria-expanded', 'false');
                    tagInput.removeAttribute('aria-activedescendant');
                    window.removeEventListener('scroll', positionTagDropdown, true);
                    window.removeEventListener('scroll', positionTagDropdown, { passive: true });
                    document.removeEventListener('scroll', positionTagDropdown, true);
                    window.removeEventListener('resize', positionTagDropdown);
                    if (window.visualViewport) {
                        window.visualViewport.removeEventListener('resize', positionTagDropdown);
                    }
                }

                function positionTagDropdown() {
                    if (dropdown.hidden) return;
                    const rect = tagInput.getBoundingClientRect();
                    const viewport = window.visualViewport;
                    const vw = viewport ? viewport.width : window.innerWidth;
                    const vh = viewport ? viewport.height : window.innerHeight;
                    const margin = 8;
                    const width = Math.min(20 * 16, Math.max(rect.width, 15 * 16), vw - margin * 2);
                    dropdown.style.width = width + 'px';
                    const maxHeight = Math.min(Math.round(vh * 0.5), 320);
                    dropdown.style.maxHeight = maxHeight + 'px';
                    let top = rect.bottom + 4;
                    if (top + maxHeight > vh - margin) {
                        top = Math.max(margin, rect.top - maxHeight - 4);
                    }
                    const left = Math.min(Math.max(margin, rect.left), vw - width - margin);
                    dropdown.style.top = top + 'px';
                    dropdown.style.left = left + 'px';
                }

                function openTagDropdown() {
                    if (dropdown.hidden) {
                        dropdown.hidden = false;
                        tagInput.setAttribute('aria-expanded', 'true');
                        window.addEventListener('scroll', positionTagDropdown, true);
                        window.addEventListener('scroll', positionTagDropdown, { passive: true });
                        document.addEventListener('scroll', positionTagDropdown, true);
                        window.addEventListener('resize', positionTagDropdown);
                        if (window.visualViewport) {
                            window.visualViewport.addEventListener('resize', positionTagDropdown);
                        }
                    }
                    positionTagDropdown();
                }

                function renderTagOptions(query) {
                    const q = query.trim().replace(/^#/, '').toLowerCase();
                    visibleTags = sortedTagKeys.filter(function(tag) { return !q || tag.indexOf(q) !== -1; });
                    highlightedIndex = -1;
                    renderedQuery = query;
                    dropdown.replaceChildren();
                    if (!visibleTags.length) {
                        const empty = document.createElement('div');
                        empty.className = 'tag-dropdown-empty';
                        empty.textContent = 'No matching tags';
                        dropdown.appendChild(empty);
                        return;
                    }
                    const fragment = document.createDocumentFragment();
                    visibleTags.forEach(function(tag, index) {
                        const option = document.createElement('div');
                        option.className = 'tag-option';
                        option.id = 'journal-tag-option-' + index;
                        option.setAttribute('role', 'option');
                        option.setAttribute('aria-selected', 'false');
                        option.dataset.tag = tag;
                        const name = document.createElement('span');
                        name.className = 'tag-option-name';
                        name.textContent = '#' + tag;
                        const count = document.createElement('span');
                        count.className = 'tag-option-count';
                        const n = tagCounts.get(tag) || 0;
                        count.textContent = n + (n === 1 ? ' entry' : ' entries');
                        option.append(name, count);
                        fragment.appendChild(option);
                    });
                    dropdown.appendChild(fragment);
                }

                function ensureTagOptions() {
                    const query = focusList ? '' : tagInput.value;
                    if (renderedQuery !== query) renderTagOptions(query);
                }

                function setHighlighted(index) {
                    if (!visibleTags.length) return;
                    highlightedIndex = ((index % visibleTags.length) + visibleTags.length) % visibleTags.length;
                    Array.from(dropdown.children).forEach(function(option, i) {
                        if (i >= visibleTags.length) return;
                        const selected = i === highlightedIndex;
                        option.setAttribute('aria-selected', selected ? 'true' : 'false');
                        if (selected) {
                            tagInput.setAttribute('aria-activedescendant', option.id);
                            const pad = 4;
                            const optionRect = option.getBoundingClientRect();
                            const listRect = dropdown.getBoundingClientRect();
                            if (optionRect.top < listRect.top + pad) {
                                dropdown.scrollTop -= (listRect.top - optionRect.top) - pad;
                            } else if (optionRect.bottom > listRect.bottom - pad) {
                                dropdown.scrollTop += (optionRect.bottom - listRect.bottom) + pad;
                            }
                        } else {
                            option.removeAttribute('aria-selected');
                        }
                    });
                }

                function applyTagKey(key, blurInput) {
                    tagPickerDirty = false;
                    currentTag = key;
                    currentTagKey = key;
                    filterJournalEntries(true);
                    tagInput.value = '#' + key;
                    closeTagDropdown();
                    if (blurInput && window.matchMedia('(pointer: coarse)').matches) {
                        tagInput.blur();
                    }
                    window.scrollTo(0, 0);
                }

                function applyTagInput() {
                    tagPickerDirty = false;
                    const raw = tagInput.value.trim().replace(/^#/, '');
                    const key = canonicalTag(raw);
                    if (!key) {
                        currentTag = null;
                        currentTagKey = '';
                        filterJournalEntries(true);
                        tagInput.value = '';
                        closeTagDropdown();
                        window.scrollTo(0, 0);
                        return;
                    }
                    if (knownTags.has(key)) {
                        applyTagKey(key, false);
                    } else {
                        syncTagPickerUI();
                    }
                }

                syncTagPickerUI = function() {
                    if (tagPickerDirty) return;
                    closeTagDropdown();
                    tagInput.value = currentTag ? '#' + currentTag : '';
                    if (clearTagBtn) clearTagBtn.hidden = !currentTag;
                };

                function onDocumentPointerDown(event) {
                    if (dropdown.hidden) return;
                    if ((tagPicker && tagPicker.contains(event.target)) || dropdown.contains(event.target)) return;
                    closeTagDropdown();
                }
                document.addEventListener('pointerdown', onDocumentPointerDown);

                tagInput.addEventListener('input', function() {
                    tagPickerDirty = true;
                    focusList = false;
                    openTagDropdown();
                    renderTagOptions(tagInput.value);
                    tagInput.removeAttribute('aria-activedescendant');
                });
                tagInput.addEventListener('focus', function() {
                    if (dropdown.hidden) {
                        focusList = true;
                        openTagDropdown();
                        renderTagOptions('');
                    }
                });
                tagInput.addEventListener('change', applyTagInput);
                tagInput.addEventListener('keydown', function(e) {
                    if (e.isComposing) return;
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        openTagDropdown();
                        ensureTagOptions();
                        if (visibleTags.length) setHighlighted(highlightedIndex < 0 ? 0 : highlightedIndex + 1);
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        openTagDropdown();
                        ensureTagOptions();
                        if (visibleTags.length) {
                            setHighlighted(highlightedIndex <= 0 ? visibleTags.length - 1 : highlightedIndex - 1);
                        }
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (highlightedIndex >= 0 && visibleTags[highlightedIndex]) {
                            applyTagKey(visibleTags[highlightedIndex], false);
                        } else {
                            applyTagInput();
                        }
                    } else if (e.key === 'Escape') {
                        if (!dropdown.hidden) {
                            e.preventDefault();
                            closeTagDropdown();
                        } else if (tagInput.value) {
                            e.preventDefault();
                            tagInput.value = '';
                            applyTagInput();
                        }
                    } else if (e.key === 'Tab') {
                        closeTagDropdown();
                    }
                });
                dropdown.addEventListener('pointerdown', function(e) {
                    const option = e.target.closest('[role="option"]');
                    if (!option) return;
                    applyTagKey(option.dataset.tag, true);
                });
                dropdown.addEventListener('click', function(e) {
                    const option = e.target.closest('[role="option"]');
                    if (!option) return;
                    if (dropdown.hidden && tagInput.value === '#' + option.dataset.tag) return;
                    applyTagKey(option.dataset.tag, true);
                });
                if (clearTagBtn) {
                    clearTagBtn.addEventListener('click', function() {
                        currentTag = null;
                        currentTagKey = '';
                        filterJournalEntries(true);
                        window.scrollTo(0, 0);
                        closeTagDropdown();
                        tagInput.focus();
                    });
                }
                syncTagPickerUI();
            }

            searchInputEl = document.getElementById('journalSearchInput');
            if (searchInputEl) {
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
