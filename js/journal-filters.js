// Journal Filter Bar Logic
// Handles categorization: All, media type filters, tags, and search
(function() {
    'use strict';

    const FILTER_ICONS = {
        list: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" x2="21" y1="6" y2="6"></line><line x1="8" x2="21" y1="12" y2="12"></line><line x1="8" x2="21" y1="18" y2="18"></line><line x1="3" x2="3.01" y1="6" y2="6"></line><line x1="3" x2="3.01" y1="12" y2="12"></line><line x1="3" x2="3.01" y1="18" y2="18"></line></svg>',
        film: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M7 3v18"></path><path d="M3 7.5h4"></path><path d="M3 12h18"></path><path d="M3 16.5h4"></path><path d="M17 3v18"></path><path d="M17 7.5h4"></path><path d="M17 16.5h4"></path></svg>',
        book: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"></path></svg>',
        mic: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>',
        music: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>',
        feather: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"></path><path d="M16 8 2 22"></path><path d="M17.5 15H9"></path></svg>',
        video: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"></path><rect x="2" y="6" width="14" height="12" rx="2"></rect></svg>',
        scale: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"></path><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"></path><path d="M7 21h10"></path><path d="M12 3v18"></path><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"></path></svg>',
        search: '<svg class="filter-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>'
    };

    const PILLARS = [
        { id: 'all', name: 'All', icon: FILTER_ICONS.list }
    ];

    const MEDIA_FILTERS = [
        { id: 'movie', name: 'Movies', icon: FILTER_ICONS.film, tags: ['movie', 'film'] },
        { id: 'book', name: 'Books', icon: FILTER_ICONS.book, tags: ['book', 'books'] },
        { id: 'podcast', name: 'Podcasts', icon: FILTER_ICONS.mic, tags: ['podcast'] },
        { id: 'song', name: 'Music', icon: FILTER_ICONS.music, tags: ['song', 'music'] },
        { id: 'poem', name: 'Poems', icon: FILTER_ICONS.feather, tags: ['poem', 'poems', 'poetry', 'verse'] },
        { id: 'video', name: 'Videos', icon: FILTER_ICONS.video, tags: ['video'] }
    ];

    const TAG_FILTERS = [
        { id: 'scotus', name: 'SCOTUS', icon: FILTER_ICONS.scale, tag: 'scotus' }
    ];

    const MEDIA_TAG_SETS = MEDIA_FILTERS.reduce((acc, filter) => {
        acc[filter.id] = new Set(filter.tags.map(normalizeTag));
        return acc;
    }, {});
    const MEDIA_IDS = new Set(MEDIA_FILTERS.map(filter => filter.id));

    let currentCategory = 'all';
    let currentTag = null;
    let currentTagKey = '';
    let currentSearchQuery = '';
    let searchTimer = null;
    let appReady = false;
    let categoryCounts = Object.create(null);
    let searchToggleBtn = null;

    function normalizeTag(tag) {
        return String(tag || '').trim().toLowerCase();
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
        return getEntryTags(entry).map(normalizeTag).filter(Boolean);
    }

    function syncURL() {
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
        if (currentSearchQuery) {
            url.searchParams.set('search', currentSearchQuery);
        } else {
            url.searchParams.delete('search');
        }
        window.history.replaceState({}, '', url);
    }

    function readURL() {
        const params = new URLSearchParams(window.location.search);
        const cat = params.get('media') || params.get('category') || params.get('filter');

        if (cat && (cat === 'all' || MEDIA_IDS.has(cat))) {
            currentCategory = cat;
        } else {
            currentCategory = 'all';
        }
        currentTag = null;
        currentTagKey = '';
        currentSearchQuery = '';
    }

    function updateActiveTagUI() {
        const bar = document.getElementById('activeFilterBar');
        const text = document.getElementById('activeTagText');
        if (!bar || !text) return;

        if (currentTag) {
            text.textContent = '#' + currentTag;
            bar.hidden = false;
        } else {
            bar.hidden = true;
        }

        document.querySelectorAll('.entry-tag-chip').forEach(chip => {
            chip.classList.toggle('active', normalizeTag(chip.dataset.tag) === currentTagKey);
        });
    }

    function computeCategoryCounts() {
        const app = getApp();
        const days = app && typeof app.getDays === 'function' ? app.getDays() : [];
        categoryCounts = { all: 0 };
        MEDIA_FILTERS.forEach(filter => { categoryCounts[filter.id] = 0; });
        TAG_FILTERS.forEach(filter => { categoryCounts[filter.id] = 0; });

        days.forEach(day => {
            (day.entries || []).forEach(entry => {
                categoryCounts.all += 1;
                const tagSet = new Set(entryTagKeys(entry));
                MEDIA_FILTERS.forEach(filter => {
                    const matchSet = MEDIA_TAG_SETS[filter.id];
                    for (const tag of tagSet) {
                        if (matchSet.has(tag)) {
                            categoryCounts[filter.id] += 1;
                            break;
                        }
                    }
                });
                TAG_FILTERS.forEach(filter => {
                    if (tagSet.has(filter.tag)) {
                        categoryCounts[filter.id] += 1;
                    }
                });
            });
        });
    }

    function matchesCategory(entryTags, categoryId) {
        if (!categoryId || categoryId === 'all') return true;
        const matchSet = MEDIA_TAG_SETS[categoryId];
        if (!matchSet) return false;
        return entryTags.some(tag => matchSet.has(tag));
    }

    function buildHaystack(entry, tags, searchIndex) {
        const file = entry.file || '';
        const indexed = file && searchIndex[file] ? searchIndex[file] : '';
        return [
            entry.title || '',
            entry.content || '',
            file,
            tags.join(' '),
            indexed
        ].join(' ').toLowerCase();
    }

    function filterJournalEntries(options) {
        const opts = options || {};
        const app = getApp();
        if (!app || !appReady) return;

        const days = app.getDays ? app.getDays() : [];
        const searchIndex = app.getSearchIndex ? app.getSearchIndex() : (window.journalSearchIndex || {});
        const hasFilters = currentCategory !== 'all' || !!currentTagKey || !!currentSearchQuery;
        const query = currentSearchQuery.toLowerCase();
        const totalEntries = app.getTotalEntries ? app.getTotalEntries() : 0;

        if (!hasFilters) {
            syncEmptyCta(0, false);
            app.renderDefault();
            app.setEmptyMessage('No entries found.');
            if (app.highlight) app.highlight('');
            const statusEl = document.getElementById('journal-status');
            if (statusEl) statusEl.textContent = `${totalEntries} ${totalEntries === 1 ? 'entry' : 'entries'}`;
            updateActiveTagUI();
            syncURL();
            updateSearchUI();
            return;
        }

        let matchingEntries = 0;
        const filteredDays = [];

        days.forEach(day => {
            const matchedEntries = (day.entries || []).filter(entry => {
                const tags = getEntryTags(entry);
                const tagKeys = tags.map(normalizeTag).filter(Boolean);
                if (!matchesCategory(tagKeys, currentCategory)) return false;
                if (currentTagKey && !tagKeys.includes(currentTagKey)) return false;
                if (query) {
                    const haystack = buildHaystack(entry, tags, searchIndex);
                    if (!haystack.includes(query)) return false;
                }
                matchingEntries += 1;
                return true;
            });
            if (matchedEntries.length) {
                filteredDays.push({ date: day.date, entries: matchedEntries });
            }
        });

        app.renderFiltered(filteredDays, {
            matchingEntries,
            totalEntries,
            scrollToFilters: !!opts.scrollToFilters
        });
        syncEmptyCta(matchingEntries, true);
        if (app.highlight) app.highlight(currentSearchQuery);
        updateActiveTagUI();
        syncURL();
        updateSearchUI();
    }

    function createFilterBtn(id, icon, text, count) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'filter-btn' + (id === currentCategory ? ' active' : '');
        btn.dataset.category = id;
        const label = typeof count === 'number' ? `${text} (${count})` : text;
        btn.setAttribute('aria-label', label);
        btn.setAttribute('aria-pressed', id === currentCategory ? 'true' : 'false');
        btn.title = label;
        btn.innerHTML = `${icon}<span class="filter-text">${text}</span>`;
        return btn;
    }

    function updateFilterButtonStates() {
        const container = document.getElementById('filter-buttons');
        if (!container) return;
        container.querySelectorAll('.filter-btn[data-category]').forEach(btn => {
            const id = btn.dataset.category;
            if (id === 'search') {
                const active = isSearchOpen();
                btn.classList.toggle('active', active);
                btn.setAttribute('aria-pressed', active ? 'true' : 'false');
                btn.setAttribute('aria-expanded', active ? 'true' : 'false');
                return;
            }
            const active = id === currentCategory || (btn.dataset.tag && btn.dataset.tag === currentTagKey);
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    function isSearchOpen() {
        const searchBar = document.getElementById('searchBar');
        return !!(searchBar && !searchBar.hidden);
    }

    function updateSearchUI() {
        const searchBar = document.getElementById('searchBar');
        const searchInput = document.getElementById('searchInput');
        const clearSearchBtn = document.getElementById('clearSearchBtn');
        if (!searchBar || !searchInput || !clearSearchBtn) return;
        searchInput.value = currentSearchQuery;
        if (!currentSearchQuery && !isSearchOpen()) {
            searchBar.hidden = true;
        }
        clearSearchBtn.classList.toggle('is-visible', currentSearchQuery.length > 0);
        if (searchToggleBtn) {
            const open = isSearchOpen();
            searchToggleBtn.classList.toggle('active', open);
            searchToggleBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
            searchToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            searchToggleBtn.setAttribute('aria-controls', 'searchBar');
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
                currentCategory = 'all';
                currentTag = null;
                currentTagKey = '';
                currentSearchQuery = '';
                const searchBar = document.getElementById('searchBar');
                const searchInput = document.getElementById('searchInput');
                const clearSearchBtn = document.getElementById('clearSearchBtn');
                if (searchBar) searchBar.hidden = true;
                if (searchInput) searchInput.value = '';
                if (clearSearchBtn) clearSearchBtn.classList.remove('is-visible');
                updateFilterButtonStates();
                updateSearchUI();
                filterJournalEntries();
            });
            emptyEl.parentNode.insertBefore(btn, emptyEl.nextSibling);
        } else if (!shouldShow && existing) {
            existing.remove();
        }
    }

    function ensureSearchIndexLoaded() {
        if (window.loadJournalSearchIndex) {
            window.loadJournalSearchIndex().then(() => filterJournalEntries());
        }
    }

    function setupJournalFilters() {
        const filtersContainer = document.getElementById('journal-filters');
        if (!filtersContainer) return;

        const buttonsContainer = filtersContainer.querySelector('.filters');
        if (!buttonsContainer) return;

        computeCategoryCounts();
        buttonsContainer.innerHTML = '';

        // Add "All" filter button first
        const allFilter = PILLARS.find(filter => filter.id === 'all');
        if (allFilter) {
            buttonsContainer.appendChild(createFilterBtn(allFilter.id, allFilter.icon, allFilter.name, categoryCounts.all));
        }

        const poemFilter = MEDIA_FILTERS.find(filter => filter.id === 'poem');
        if (poemFilter && (categoryCounts.poem || 0) > 0) {
            buttonsContainer.appendChild(createFilterBtn(poemFilter.id, poemFilter.icon, poemFilter.name, categoryCounts.poem));
        }

        MEDIA_FILTERS.forEach(filter => {
            if (filter.id === 'poem') return;
            const count = categoryCounts[filter.id] || 0;
            if (count === 0) return;
            buttonsContainer.appendChild(createFilterBtn(filter.id, filter.icon, filter.name, count));
        });

        TAG_FILTERS.forEach(filter => {
            const count = categoryCounts[filter.id] || 0;
            if (count === 0) return;
            const btn = createFilterBtn(filter.id, filter.icon, filter.name, count);
            btn.dataset.tag = filter.tag;
            buttonsContainer.appendChild(btn);
        });

        searchToggleBtn = createFilterBtn('search', FILTER_ICONS.search, 'Search');
        searchToggleBtn.dataset.category = 'search';
        searchToggleBtn.setAttribute('aria-expanded', 'false');
        searchToggleBtn.setAttribute('aria-controls', 'searchBar');
        buttonsContainer.appendChild(searchToggleBtn);

        buttonsContainer.addEventListener('click', function(e) {
            const btn = e.target.closest('.filter-btn');
            if (!btn) return;

            const category = btn.dataset.category;
            if (category === 'search') return;

            const tag = btn.dataset.tag || '';
            if (tag) {
                currentCategory = 'all';
                if (currentTagKey && currentTagKey === normalizeTag(tag)) {
                    currentTag = null;
                    currentTagKey = '';
                } else {
                    currentTag = tag;
                    currentTagKey = normalizeTag(tag);
                }
            } else {
                currentCategory = category;
                currentTag = null;
                currentTagKey = '';
            }
            currentSearchQuery = '';
            clearTimeout(searchTimer);

            const searchBar = document.getElementById('searchBar');
            const searchInput = document.getElementById('searchInput');
            const clearSearchBtn = document.getElementById('clearSearchBtn');
            if (searchBar) searchBar.hidden = true;
            if (searchInput) searchInput.value = '';
            if (clearSearchBtn) clearSearchBtn.classList.remove('is-visible');

            updateFilterButtonStates();
            updateSearchUI();
            filterJournalEntries();
        });

        const clearTagBtn = document.getElementById('clearActiveTagBtn');
        if (clearTagBtn) {
            clearTagBtn.addEventListener('click', function() {
                currentTag = null;
                currentTagKey = '';
                filterJournalEntries();
            });
        }

        const searchBar = document.getElementById('searchBar');
        const searchInput = document.getElementById('searchInput');
        const clearSearchBtn = document.getElementById('clearSearchBtn');

        if (searchBar && searchInput && clearSearchBtn) {
            if (currentSearchQuery) {
                searchBar.hidden = false;
                searchInput.value = currentSearchQuery;
                ensureSearchIndexLoaded();
            }

            searchToggleBtn.addEventListener('click', function() {
                const open = !isSearchOpen();
                if (!open) {
                    searchBar.hidden = true;
                    currentSearchQuery = '';
                    searchInput.value = '';
                } else {
                    searchBar.hidden = false;
                    searchInput.focus();
                    if (currentSearchQuery) ensureSearchIndexLoaded();
                }
                filterJournalEntries();
            });

            searchInput.addEventListener('input', function() {
                currentSearchQuery = this.value.trim();
                clearSearchBtn.classList.toggle('is-visible', currentSearchQuery.length > 0);
                clearTimeout(searchTimer);
                searchTimer = setTimeout(filterJournalEntries, 180);
                if (currentSearchQuery) ensureSearchIndexLoaded();
            });

            clearSearchBtn.addEventListener('click', function() {
                currentSearchQuery = '';
                searchInput.value = '';
                clearSearchBtn.classList.remove('is-visible');
                if (!isSearchOpen()) {
                    filterJournalEntries();
                    return;
                }
                searchInput.focus();
                filterJournalEntries();
            });

            searchInput.addEventListener('keydown', function(e) {
                if (e.isComposing) return;
                if (e.key === 'Escape') {
                    searchBar.hidden = true;
                    currentSearchQuery = '';
                    searchInput.value = '';
                    filterJournalEntries();
                }
            });
        }

        const feed = document.getElementById('feed');
        if (feed) {
            feed.addEventListener('click', function(e) {
                const chip = e.target.closest('.entry-tag-chip');
                if (!chip) return;

                e.preventDefault();
                e.stopPropagation();

                const tag = chip.dataset.tag || '';
                const tagKey = normalizeTag(tag);
                if (currentTagKey && currentTagKey === tagKey) {
                    currentTag = null;
                    currentTagKey = '';
                } else {
                    currentTag = tag;
                    currentTagKey = tagKey;
                }

                filterJournalEntries({ scrollToFilters: true });
            });
        }

        updateFilterButtonStates();
        updateSearchUI();
        filterJournalEntries();
    }

    function initJournalFilters() {
        try {
            const app = getApp();
            if (!app) return;
            appReady = true;
            readURL();
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', setupJournalFilters, { once: true });
            } else {
                setupJournalFilters();
            }
        } catch (error) {
            console.error('Failed to initialize journal filters:', error);
        }
    }

    window.addEventListener('popstate', function() {
        if (!appReady) return;
        readURL();
        if (currentSearchQuery) ensureSearchIndexLoaded();
        updateFilterButtonStates();
        updateSearchUI();
        filterJournalEntries();
    });

    window.initJournalFilters = initJournalFilters;
    window.filterJournalEntries = filterJournalEntries;
    window.openJournalSearch = function () {
        const searchBar = document.getElementById('searchBar');
        const searchInput = document.getElementById('searchInput');
        if (!searchBar || !searchInput) return;
        if (searchBar.hidden) {
            if (searchToggleBtn) searchToggleBtn.click();
            else searchBar.hidden = false;
        }
        searchInput.focus();
    };
})();
