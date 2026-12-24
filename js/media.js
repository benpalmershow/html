/**
 * Media display module with optimized image loading and caching
 * 
 * Image optimization strategy:
 * - TMDB: Enforces w500 size (50KB, fast) instead of original (slow, large)
 *   Uses media.themoviedb.org CDN (CORS-friendly, faster than www.themoviedb.org)
 * - Local: WebP format in images/ directory with optional srcset for responsiveness
 * - First card: High fetch priority + sync decoding for LCP optimization
 * - Other cards: Lazy loading + async decoding to prevent layout jank
 * - Error handling: Graceful fallback to SVG placeholder on load failure
 * 
 * Caching strategy:
 * - IndexedDB storage (non-blocking, survives page reloads)
 * - 5-minute TTL; bump MEDIA_DATA_VERSION when json/media.json changes
 * - Async cache operations (doesn't block render)
 * 
 * Rendering optimization:
 * - Batch rendering (12 items per batch) with requestIdleCallback
 * - Deferred schema generation after render completes
 * - Passive event listeners for filter/sort performance
 * 
 * See docs/media_fetch.md for cover image sourcing guidelines
 */
(function () {
    const mediaContainer = document.getElementById('media-cards-container');
    const mediaFilters = document.getElementById('media-filters');
    const filterButtonsContainer = document.getElementById('filter-buttons');
    let mediaItems = [];
    let isRendering = false;
    let currentMediaType = 'all';

    // Use IndexedDB instead of localStorage for non-blocking storage
    const MEDIA_DATA_VERSION = '20261224b';
    const DB_NAME = 'media-cache-db';
    const DB_VERSION = 1;
    const STORE_NAME = 'media-data';
    const CACHE_KEY = 'media-data-' + MEDIA_DATA_VERSION;
    const CACHE_DURATION = 5 * 60 * 1000;
    const BATCH_SIZE = 12;
    const VALID_MEDIA_TYPES = ['movie', 'book', 'podcast', 'playlist', 'album', 'song', 'video', 'art'];
    const PLATFORM_ICONS = {
        spotify: 'spotify-link',
        apple: 'apple-link',
        youtube: 'youtube-link',
        soundcloud: 'soundcloud-link',
        amazon: 'amazon-link',
        google: 'google-link',
        rss: 'rss-link'
    };

    // Map legacy Font Awesome classes stored in media.json to Lucide icon names.
    const LINK_ICON_NAMES = {
        'fa-youtube': 'youtube',
        'fa-spotify': 'music-2',
        'fa-apple': 'apple',
        'fa-amazon': 'shopping-cart',
        'fa-x-twitter': 'x',
        'fa-bookmark': 'bookmark',
        'fa-file-lines': 'file-text',
        'fa-file-pdf': 'file-text',
        'fa-file-text': 'file-text',
        'fa-folder-open': 'folder-open',
        'fa-music': 'music',
        'fa-arrow-right': 'arrow-right',
        'fa-magnet': 'magnet',
        'fa-guitar': 'guitar',
        'fa-crow': 'bird',
        'fa-tower-observation': 'tower-control',
        'fa-dragon': 'flame',
        'fa-balance-scale': 'scale',
        'fa-book': 'book',
        'fa-film': 'film',
        'fa-gavel': 'gavel',
        'fa-microphone': 'mic',
        'fa-podcast': 'podcast'
    };

    function getLinkIconName(iconClass) {
        const icon = String(iconClass || '').trim();
        if (!icon) return 'link';
        if (icon.includes('fa-') || icon.includes('fa ')) {
            const key = Object.keys(LINK_ICON_NAMES).find(name => icon.includes(name));
            return key ? LINK_ICON_NAMES[key] : 'link';
        }
        return icon;
    }

    const MEDIA_TYPE_ICONS = {
        'podcast': 'mic',
        'playlist': 'list',
        'book': 'book',
        'song': 'music',
        'video': 'video',
        'movie': 'film',
        'album': 'disc',
        'art': 'image'
    };

    const BRAND_SVG = (path) => `<svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="currentColor" xmlns="http://www.w3.org/2000/svg" style="display:block;width:1.1em;height:1.1em;" aria-hidden="true"><path d="${path}"/></svg>`;
    const X_LINK_SVG = `<svg viewBox="0 0 120 120" width="1.1em" height="1.1em" fill="currentColor" xmlns="http://www.w3.org/2000/svg" style="display:flex;align-items:center;justify-content:center;width:1.1em;height:1.1em;"><path d="M85.5 34H99L74.5 62.5L102 99H80.5L62.5 76.5L41.5 99H28L54.5 68.5L28 34H50L66 54.5L85.5 34ZM81.5 92H87.5L49 41H42.5L81.5 92Z" fill="white"/></svg>`;
    const SOURCE_ICONS = {
        spotify: BRAND_SVG('M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z'),
        youtube: BRAND_SVG('M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z'),
        apple: BRAND_SVG('M5.34 0A5.328 5.328 0 000 5.34v13.32A5.328 5.328 0 005.34 24h13.32A5.328 5.328 0 0024 18.66V5.34A5.328 5.328 0 0018.66 0zm6.525 2.568c2.336 0 4.448.902 6.056 2.587 1.224 1.272 1.912 2.619 2.264 4.392.12.59.12 2.2.007 2.864a8.506 8.506 0 01-3.24 5.296c-.608.46-2.096 1.261-2.336 1.261-.088 0-.096-.091-.056-.46.072-.592.144-.715.48-.856.536-.224 1.448-.874 2.008-1.435a7.644 7.644 0 002.008-3.536c.208-.824.184-2.656-.048-3.504-.728-2.696-2.928-4.792-5.624-5.352-.784-.16-2.208-.16-3 0-2.728.56-4.984 2.76-5.672 5.528-.184.752-.184 2.584 0 3.336.456 1.832 1.64 3.512 3.192 4.512.304.2.672.408.824.472.336.144.408.264.472.856.04.36.03.464-.056.464-.056 0-.464-.176-.896-.384l-.04-.03c-2.472-1.216-4.056-3.274-4.632-6.012-.144-.706-.168-2.392-.03-3.04.36-1.74 1.048-3.1 2.192-4.304 1.648-1.737 3.768-2.656 6.128-2.656zm.134 2.81c.409.004.803.04 1.106.106 2.784.62 4.76 3.408 4.376 6.174-.152 1.114-.536 2.03-1.216 2.88-.336.43-1.152 1.15-1.296 1.15-.023 0-.048-.272-.048-.603v-.605l.416-.496c1.568-1.878 1.456-4.502-.256-6.224-.664-.67-1.432-1.064-2.424-1.246-.64-.118-.776-.118-1.448-.008-1.02.167-1.81.562-2.512 1.256-1.72 1.704-1.832 4.342-.264 6.222l.413.496v.608c0 .336-.027.608-.06.608-.03 0-.264-.16-.512-.36l-.034-.011c-.832-.664-1.568-1.842-1.872-2.997-.184-.698-.184-2.024.008-2.72.504-1.878 1.888-3.335 3.808-4.019.41-.145 1.133-.22 1.814-.211zm-.13 2.99c.31 0 .62.06.844.178.488.253.888.745 1.04 1.259.464 1.578-1.208 2.96-2.72 2.254h-.015c-.712-.331-1.096-.956-1.104-1.77 0-.733.408-1.371 1.112-1.745.224-.117.534-.176.844-.176zm-.011 4.728c.988-.004 1.706.349 1.97.97.198.464.124 1.932-.218 4.302-.232 1.656-.36 2.074-.68 2.356-.44.39-1.064.498-1.656.288h-.003c-.716-.257-.87-.605-1.164-2.644-.341-2.37-.416-3.838-.218-4.302.262-.616.974-.966 1.97-.97z'),
        amazon: BRAND_SVG('M13.958 10.09c0 1.232.029 2.256-.591 3.351-.502.891-1.301 1.438-2.186 1.438-1.214 0-1.922-.925-1.922-2.292 0-2.692 2.415-3.182 4.7-3.182v.685zm3.186 7.705c-.209.189-.512.201-.745.074-1.052-.872-1.238-1.276-1.814-2.106-1.734 1.767-2.962 2.297-5.209 2.297-2.66 0-4.731-1.641-4.731-4.925 0-2.565 1.39-4.309 3.37-5.164 1.715-.754 4.11-.891 5.942-1.095v-.41c0-.753.06-1.642-.383-2.294-.385-.579-1.124-.82-1.775-.82-1.205 0-2.277.618-2.54 1.897-.054.285-.261.567-.549.582l-3.061-.333c-.259-.056-.548-.266-.472-.66C5.882 1.211 9.007 0 11.832 0c1.426 0 3.289.381 4.412 1.462 1.426 1.33 1.289 3.104 1.289 5.034v4.561c0 1.372.569 1.974 1.105 2.714.188.265.229.582-.01.776-.597.499-1.659 1.424-2.244 1.942l-.24.006zM21.68 19.498c-1.547 1.139-3.79 1.744-5.724 1.744-2.709 0-5.148-.999-6.995-2.663-.145-.129-.025-.306.159-.205 1.991 1.157 4.455 1.854 6.999 1.854 1.716 0 3.602-.356 5.337-1.09.262-.112.481.173.224.36zm.644-.731c-.197-.253-1.307-.119-1.804-.06-.152.018-.175-.114-.038-.21.884-.62 2.333-.441 2.502-.233.17.21-.045 1.658-.873 2.351-.127.106-.248.049-.192-.091.187-.464.604-1.505.405-1.757z'),
        substack: BRAND_SVG('M22.539 8.242H1.46V5.406h21.08v2.836zM1.46 10.812V24L12 18.11 22.54 24V10.812H1.46zM22.54 0H1.46v2.836h21.08V0z')
    };

    const PLACEHOLDER_SVG = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22300%22 height=%22300%22%3E%3Crect width=%22300%22 height=%22300%22 fill=%222a2a2a%22/%3E%3Ctext x=%2250%25%22 y=%2250%25%22 font-family=%22Arial%22 font-size=%2224%22 fill=%22FFFFFF%22 text-anchor=%22middle%22 dominant-baseline=%22middle%22%3ECover Unavailable%3C/text%3E%3C/svg%3E';

    function openDB() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve(request.result);
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };
        });
    }

    async function getCachedData() {
        try {
            const db = await openDB();
            return new Promise((resolve, reject) => {
                const transaction = db.transaction([STORE_NAME], 'readonly');
                const store = transaction.objectStore(STORE_NAME);
                const request = store.get(CACHE_KEY);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        } catch {
            return null;
        }
    }

    async function setCachedData(data) {
        try {
            const db = await openDB();
            const transaction = db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            store.put({ data, timestamp: Date.now() }, CACHE_KEY);
        } catch (err) {
            console.warn('Cache write failed:', err);
        }
    }

    function setupMediaFilters() {
        if (!filterButtonsContainer) return;

        const typeIcons = {
            'all': '<i data-lucide="list" class="filter-icon"></i>',
            'movie': '<i data-lucide="film" class="filter-icon"></i>',
            'book': '<i data-lucide="book" class="filter-icon"></i>',
            'podcast': '<i data-lucide="mic" class="filter-icon"></i>',
            'playlist': '<i data-lucide="list" class="filter-icon"></i>',
            'album': '<i data-lucide="disc" class="filter-icon"></i>',
            'song': '<i data-lucide="music" class="filter-icon"></i>',
            'video': '<i data-lucide="video" class="filter-icon"></i>',
            'art': '<i data-lucide="image" class="filter-icon"></i>'
        };

        const typeLabel = {
            'all': 'All',
            'movie': 'Movies',
            'book': 'Books',
            'podcast': 'Podcasts',
            'playlist': 'Playlists',
            'album': 'Albums',
            'song': 'Songs',
            'video': 'Videos',
            'art': 'Art'
        };

        filterButtonsContainer.innerHTML = '';

        // Create "All" button
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'filter-btn active';
        allBtn.dataset.type = 'all';
        allBtn.setAttribute('aria-pressed', 'true');
        allBtn.setAttribute('aria-label', 'Show all media');
        allBtn.title = typeLabel['all'];
        allBtn.innerHTML = `${typeIcons['all']}<span class="filter-text">${typeLabel['all']}</span>`;
        filterButtonsContainer.appendChild(allBtn);

        // Create type buttons
        VALID_MEDIA_TYPES.forEach(type => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'filter-btn';
            btn.dataset.type = type;
            btn.setAttribute('aria-pressed', 'false');
            btn.setAttribute('aria-label', `Filter by ${typeLabel[type] || type}`);
            btn.title = typeLabel[type] || type;
            btn.innerHTML = `${typeIcons[type] || typeIcons['all']}<span class="filter-text">${typeLabel[type] || type}</span>`;
            filterButtonsContainer.appendChild(btn);
        });

        filterButtonsContainer.addEventListener('click', function(e) {
            const btn = e.target.closest('.filter-btn');
            if (!btn) return;

            filterButtonsContainer.querySelectorAll('.filter-btn').forEach(b => {
                b.classList.remove('active');
                b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('active');
            btn.setAttribute('aria-pressed', 'true');
            btn.scrollIntoView({ inline: 'nearest', block: 'nearest' });

            currentMediaType = btn.dataset.type;
            filterAndSortMedia();
        });

        // Create Lucide icons after filter buttons are added
        if (window.lucide) {
            window.lucide.createIcons();
        }
    }

    function getUniqueMediaTypes(items) {
        const types = new Set();
        items.forEach(item => {
            if (item.mediaType) types.add(item.mediaType);
        });
        return Array.from(types).sort();
    }

    function capitalizeWord(word) {
        return word.charAt(0).toUpperCase() + word.slice(1);
    }


    async function fetchMediaData() {
        mediaContainer.innerHTML = Array(12).fill('<div class="media-card-skeleton skeleton"></div>').join('');

        try {
            // Check cache asynchronously
            const cached = await getCachedData();
            if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
                mediaItems = cached.data;
                initializeMediaDisplay();
                return;
            }

            mediaItems = await Services.dataService.fetchJSON(`json/media.json?v=${MEDIA_DATA_VERSION}`);
            mediaItems = mediaItems.filter(validateMediaItem);

            // Save to cache asynchronously without blocking
            setCachedData(mediaItems);

            initializeMediaDisplay();
        } catch (error) {
            console.error('Error loading media data:', error);
            const errorMessage = error.name === 'TypeError'
                ? 'Error loading media. Please check your internet connection.'
                : `Error loading media. ${error.message}`;

            mediaContainer.innerHTML = `
                <div class="error-state">
                    <i data-lucide="alert-triangle"></i>
                    <p>${HtmlUtils.escapeHtml(errorMessage)}</p>
                    <button class="retry-button" id="mediaRetryBtn">Try Again</button>
                </div>
            `;
            document.getElementById('mediaRetryBtn')?.addEventListener('click', () => location.reload());
            // Create Lucide icons for error state
            if (window.lucide) {
                window.lucide.createIcons();
            }
        }
    }

    function initializeMediaDisplay() {
        const mediaTypes = getUniqueMediaTypes(mediaItems);
        setupMediaFilters();

        // Check for URL parameters
        const urlParams = new URLSearchParams(window.location.search);

        // Handle filter type - support both 'type' and 'filter' params
        const initialFilter = urlParams.get('type') || urlParams.get('filter');
        if (initialFilter && VALID_MEDIA_TYPES.includes(initialFilter)) {
            currentMediaType = initialFilter;
            // Update active button
            const activeBtn = mediaFilters?.querySelector(`[data-type="${initialFilter}"]`);
            if (activeBtn) {
                mediaFilters.querySelectorAll('.filter-btn').forEach(b => {
                    b.classList.remove('active');
                    b.setAttribute('aria-pressed', 'false');
                });
                activeBtn.classList.add('active');
                activeBtn.setAttribute('aria-pressed', 'true');
                activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
            }
        }

        filterAndSortMedia(false); // Pass false to avoid redundant URL update on load
        scrollToHashTarget(30);
    }

    function validateMediaItem(item) {
        return item?.title && item?.mediaType && VALID_MEDIA_TYPES.includes(item.mediaType);
    }

    function scrollToHashTarget(retries) {
        if (!window.location.hash) return;
        const id = decodeURIComponent(window.location.hash.slice(1));
        const target = document.getElementById(id);
        if (target) {
            target.scrollIntoView({ block: 'center' });
            return;
        }
        if (retries > 0) {
            setTimeout(() => scrollToHashTarget(retries - 1), 100);
        }
    }

    // Use requestIdleCallback for non-critical rendering
    function scheduleRender(callback) {
        if ('requestIdleCallback' in window) {
            requestIdleCallback(callback, { timeout: 2000 });
        } else {
            setTimeout(callback, 1);
        }
    }

    function renderMediaCards(items) {
        if (isRendering) return;
        isRendering = true;

        mediaContainer.innerHTML = '';

        if (items.length === 0) {

            mediaContainer.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">
                        <i data-lucide="filter"></i>
                    </div>
                    <h2 class="empty-state-title">No results found</h2>
                    <p class="empty-state-text">
                        We couldn't find any media items matching your filter criteria. Try adjusting your filters.
                    </p>
                    <div class="empty-state-actions">
                        <button class="clear-filters-btn" id="clear-filters-btn">Clear All Filters</button>
                    </div>
                </div>
            `;

            // Create Lucide icons for empty state
            if (window.lucide) {
                window.lucide.createIcons();
            }

            document.getElementById('clear-filters-btn')?.addEventListener('click', () => {
                currentMediaType = 'all';
                if (mediaFilters) {
                    mediaFilters.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
                    const allBtn = mediaFilters.querySelector('[data-type="all"]');
                    if (allBtn) allBtn.classList.add('active');
                }
                filterAndSortMedia();
            });

            isRendering = false;
            return;
        }

        const fragment = document.createDocumentFragment();
        let currentIndex = 0;

        function renderBatch() {
            const endIndex = Math.min(currentIndex + BATCH_SIZE, items.length);

            for (let i = currentIndex; i < endIndex; i++) {
                const card = createMediaCard(items[i], i);
                fragment.appendChild(card);
            }

            // Append batch to container
            mediaContainer.appendChild(fragment);

            currentIndex = endIndex;

            if (currentIndex < items.length) {
                // Use requestIdleCallback for subsequent batches
                scheduleRender(renderBatch);
            } else {
                // Generate schemas after all cards are rendered
                scheduleRender(() => generateSchemas(items));
                // Create Lucide icons after all cards are rendered
                if (window.lucide) {
                    window.lucide.createIcons();
                }
                isRendering = false;
            }
        }

        renderBatch();
    }

    function generateSchemas(items) {
        if (!window.contentSchemaGenerator) return;

        const mediaSchemas = items.map(item =>
            window.contentSchemaGenerator.generateMediaItemSchema(item)
        );

        if (mediaSchemas.length > 0) {
            const mediaContainerSchema = {
                "@context": "https://schema.org",
                "@type": "ItemList",
                "name": "Media Collection",
                "numberOfItems": mediaSchemas.length,
                "itemListElement": mediaSchemas.map((schema, index) => ({
                    "@type": "ListItem",
                    "position": index + 1,
                    "item": schema
                }))
            };

            window.contentSchemaGenerator.injectSchema(mediaContainerSchema, 'media-collection');
        }
    }

    function createMediaCard(item, cardIndex = 999) {
        const isFirst = cardIndex === 0 || cardIndex === true;
        const isAboveFold = isFirst || (typeof cardIndex === 'number' && cardIndex < 6);
        const card = document.createElement('div');
        card.className = 'media-card';
        if (item.mediaType === 'video') {
            card.classList.add('video-card');
        }
        if (item.mediaType === 'movie') {
            card.classList.add('movie-card');
        }

        // Create URL-safe ID
        const cardId = item.title.toLowerCase()
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');

        card.id = cardId;
        card.dataset.mediaType = item.mediaType || 'unknown';
        if (item.tag) {
            card.dataset.tag = item.tag;
        }
        card.setAttribute('role', 'article');
        card.setAttribute('aria-label', `${item.title} - ${item.mediaType}`);

        const coverContainer = document.createElement('div');
        coverContainer.className = 'media-cover-container';

        const coverImg = document.createElement('img');
        coverImg.className = 'media-cover';

        // Set proper aspect ratios based on media type to prevent CLS
        if (item.mediaType === 'movie') {
            coverImg.width = 300;
            coverImg.height = 450;
        } else if (item.mediaType === 'video' || item.mediaType === 'song') {
            coverImg.width = 300;
            coverImg.height = 169;
        } else {
            coverImg.width = 300;
            coverImg.height = 300;
        }

        // Set alt text for accessibility
        coverImg.alt = `${item.title} cover${item.author ? ` by ${item.author}` : ''}`;

        // Add image error handling with fallback
        coverImg.addEventListener('error', () => {
            coverImg.classList.add('image-error');
            coverImg.alt = `Cover image unavailable for ${item.title}`;
            console.error(`Failed to load cover for: ${item.title}`);
        });

        if (isFirst) {
            coverImg.fetchPriority = 'high';
        } else if (!isAboveFold) {
            coverImg.loading = 'lazy'; // Lazy load below-the-fold images
        }

        if (item.mediaType === 'playlist') {
            coverImg.classList.add('playlist-cover');
        }

        coverImg.alt = item.title ? `Cover image for ${item.title}` : 'Media cover image';

        // Optimize image decoding for performance (async prevents layout jank)
        coverImg.decoding = 'async';

        if (item.cover) {
            let optimizedCover = item.cover;
            if (item.cover.includes('themoviedb.org') || item.cover.includes('tmdb.org')) {
                optimizedCover = item.cover.replace(/\/original\//, '/w500/');
            }
            // Serve 300px-tall WebP variants for self-hosted art covers (full-res
            // files are 0.5-2 MB but cards render at ~148x212)
            const artMatch = item.cover.match(/^images\/art\/(.+)\.webp$/);
            if (artMatch) {
                optimizedCover = `images/art/${artMatch[1]}-300.webp`;
            }
            // Serve WebP for the self-hosted podcast cover PNG (1.9 MB PNG)
            if (item.cover === 'images/DocRiterReport.png') {
                optimizedCover = 'images/DocRiterReport-300x300.webp';
                if (item.coverSrcset && item.coverSrcset.includes('DocRiterReport.png')) {
                    item.coverSrcset = item.coverSrcset.replace(/images\/DocRiterReport\.png/g, 'images/DocRiterReport-300x300.webp');
                }
            }

            coverImg.src = optimizedCover;
            if (item.coverSrcset) {
                coverImg.srcset = item.coverSrcset;
            }
            if (item.coverSizes) {
                coverImg.sizes = item.coverSizes;
            }
            coverImg.onload = () => coverImg.classList.add('loaded');
            coverImg.onerror = () => {
                coverImg.src = PLACEHOLDER_SVG;
                coverImg.classList.add('loaded');
            };
        } else {
            coverImg.src = PLACEHOLDER_SVG;
            coverImg.classList.add('loaded');
        }

        const typeBadge = document.createElement('div');
        typeBadge.className = 'media-type';
        typeBadge.innerHTML = `<i data-lucide="${getMediaTypeIcon(item.mediaType)}"></i>`;

        if (item.status?.toLowerCase() === 'reading now') {
            const badge = document.createElement('div');
            badge.className = 'reading-now-badge';
            badge.textContent = 'Reading Now';
            coverContainer.appendChild(badge);
        }

        if (item.featured) {
            const badge = document.createElement('div');
            badge.className = 'media-featured';
            badge.textContent = item.featured;
            coverContainer.appendChild(badge);
        }

        const overlay = createOverlay(item);

        if (item.mediaType === 'playlist') {
            renderPlaylistCover(coverContainer, item);
        } else {
            coverContainer.appendChild(coverImg);
        }
        coverContainer.appendChild(typeBadge);
        card.appendChild(coverContainer);
        card.appendChild(overlay);

        return card;
    }

    function renderPlaylistCover(container, item) {
        const plCover = document.createElement('div');
        const month = item.date ? item.date.split(' ')[0] : '';
        plCover.className = 'media-cover playlist-custom-cover';

        const plIcon = document.createElement('img');
        plIcon.src = 'images/listen-240.webp';
        plIcon.className = 'doc-riter-custom-icon';
        plIcon.width = 64;
        plIcon.height = 64;
        plIcon.loading = 'lazy';
        plIcon.decoding = 'async';
        plIcon.alt = '';

        const plTitle = document.createElement('div');
        plTitle.className = 'playlist-custom-title';
        plTitle.textContent = item.title;

        plCover.appendChild(plIcon);
        plCover.appendChild(plTitle);

        if (month) {
            const monthAbbr = month.slice(0, 3).toUpperCase();
            const monthBg = document.createElement('div');
            monthBg.className = 'playlist-month-bg';
            monthBg.textContent = monthAbbr;
            monthBg.setAttribute('aria-hidden', 'true');
            plCover.insertBefore(monthBg, plTitle);
        }

        container.appendChild(plCover);
    }

    function createOverlay(item) {
        const overlay = document.createElement('div');
        overlay.className = 'media-overlay';

        const overlayContent = document.createElement('div');
        overlayContent.className = 'media-overlay-content';

        const topRightActions = document.createElement('div');
        topRightActions.className = 'media-top-right-actions';
        
        function addActionToTop(btnElement) {
            topRightActions.appendChild(btnElement);
        }

        // Ratings
        if (item.ratings?.imdb) addActionToTop(createRatingLink(item.ratings.imdb, 'IMDb'));
        if (item.ratings?.rt) addActionToTop(createRatingLink(item.ratings.rt, 'RT'));

        // Coachella Lineup
        if (item.tag === 'coachella') {
            const lineupBtn = document.createElement('a');
            lineupBtn.href = 'https://coachella.com/lineup';
            lineupBtn.className = 'action-btn lineup-btn';
            lineupBtn.target = '_blank';
            lineupBtn.rel = 'noopener noreferrer';
            lineupBtn.title = 'Full Lineup';
            lineupBtn.innerHTML = '<i data-lucide="list"></i>';
            addActionToTop(lineupBtn);
        }

        // Platform Links
        if (item.links?.length > 0) {
            item.links.forEach(link => {
                const isXLink = link.name?.toLowerCase() === 'x' || link.label?.toLowerCase() === 'x';
                const linkEl = document.createElement('a');
                linkEl.href = HtmlUtils.safeUrl(link.url);
                linkEl.target = '_blank';
                linkEl.rel = 'noopener noreferrer';
                linkEl.title = link.label || link.name || '';
                linkEl.className = 'action-btn link-btn ' + (isXLink ? 'x-btn' : getPlatformClass(link) + '-btn');

                const brandSvg = !isXLink ? getSourceBrandIcon(link) : null;
                if (isXLink) {
                    linkEl.innerHTML = X_LINK_SVG;
                } else if (brandSvg) {
                    linkEl.innerHTML = brandSvg;
                } else {
                    linkEl.innerHTML = `<i data-lucide="${HtmlUtils.escapeAttr(getLinkIconName(link.icon))}"></i>`;
                }
                
                addActionToTop(linkEl);
            });
        }
        
        overlay.appendChild(topRightActions);

        // Title & Author
        const title = document.createElement('h2');
        title.className = 'media-title';
        title.textContent = item.title;
        overlayContent.appendChild(title);

        if (item.author) {
            const author = document.createElement('div');
            author.className = 'media-author';
            author.textContent = getAuthorLabel(item);
            overlayContent.appendChild(author);
        }

        // Description / Coachella Schedule
        if (item.description) {
            const description = document.createElement('div');
            description.className = 'media-description';
            
            if (item.tag === 'coachella') {
                renderCoachellaHeader(overlayContent, item);
                description.innerHTML = HtmlUtils.sanitizeHtml(item.description);
            } else {
                description.textContent = item.description;
            }
            overlayContent.appendChild(description);
        }

        // Highlights
        if (item.highlights?.length > 0) {
            const highlightsList = document.createElement('div');
            highlightsList.className = 'media-highlights';
            item.highlights.forEach(h => {
                const a = document.createElement('a');
                a.href = HtmlUtils.safeUrl(h.url || '#');
                if (h.url) {
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                }
                a.textContent = h.label;
                a.className = 'media-highlight-link';
                highlightsList.appendChild(a);
            });
            overlayContent.appendChild(highlightsList);
        }

        // Playlist Date
        if (item.mediaType === 'playlist' && item.date) {
            const dateElement = document.createElement('div');
            dateElement.className = 'media-date-bottom';
            dateElement.textContent = item.date;
            overlayContent.appendChild(dateElement);
        }

        // Playlist Songs
        if (item.mediaType === 'playlist' && item.songs?.length > 0) {
            const songsList = document.createElement('div');
            songsList.className = 'media-songs';
            const songsHeader = document.createElement('div');
            songsHeader.className = 'media-songs-header';
            songsHeader.textContent = 'Songs';
            songsList.appendChild(songsHeader);
            const songsUl = document.createElement('ul');
            songsUl.className = 'media-songs-list';
            item.songs.forEach(song => {
                const li = document.createElement('li');
                li.className = 'media-song-item';

                let title = '';
                let artist = '';
                if (typeof song === 'object' && song !== null && song.title) {
                    title = song.title;
                    artist = song.artist || '';
                } else if (typeof song === 'string') {
                    const sepIdx = song.lastIndexOf(' - ');
                    if (sepIdx > -1) {
                        title = song.slice(0, sepIdx);
                        artist = song.slice(sepIdx + 3);
                    } else {
                        title = song;
                    }
                }

                const titleEl = document.createElement('span');
                titleEl.className = 'media-song-title';
                titleEl.textContent = title;
                li.appendChild(titleEl);

                if (artist) {
                    const artistEl = document.createElement('span');
                    artistEl.className = 'media-song-artist';
                    artistEl.textContent = artist;
                    li.appendChild(artistEl);
                }

                songsUl.appendChild(li);
            });
            songsList.appendChild(songsUl);
            overlayContent.appendChild(songsList);
        }

        // Stars Rating
        if (item.rating) {
            const rating = document.createElement('div');
            rating.className = 'media-rating';
            rating.textContent = '★'.repeat(Math.round(item.rating)) + '☆'.repeat(5 - Math.round(item.rating));
            overlayContent.appendChild(rating);
        }

        overlay.appendChild(overlayContent);
        return overlay;
    }

    function createRatingLink(ratingData, label) {
        const link = document.createElement('a');
        link.href = HtmlUtils.safeUrl(ratingData.url);
        link.className = `action-btn ${label.toLowerCase()}-btn`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = `${label} Score: ${ratingData.score}`;
        link.innerHTML = `<span class="rating-label">${HtmlUtils.escapeHtml(label)}</span><span class="rating-text">${HtmlUtils.escapeHtml(ratingData.score)}</span>`;
        return link;
    }

    function getAuthorLabel(item) {
        if (item.mediaType === 'movie') return `Director: ${item.author}`;
        if (item.mediaType === 'playlist') return `Curator: ${item.author}`;
        if (item.mediaType === 'album') return `Artist: ${item.author}`;
        return item.author;
    }

    function renderCoachellaHeader(container, item) {
        const stageInfo = document.createElement('div');
        stageInfo.className = 'coachella-stage-info';
        
        const stageName = document.createElement('h3');
        stageName.className = 'coachella-stage-name';
        const nameParts = item.title.split(' - ');
        stageName.textContent = nameParts[0];
        
        stageInfo.appendChild(stageName);
        container.appendChild(stageInfo);
    }
    function getSourceBrandIcon(link) {
        if (!link) return null;
        const url = String(link.url || '').toLowerCase();
        const name = String(link.name || link.label || '').toLowerCase();
        if (url.includes('open.spotify.com') || url.includes('spotify.com') || name.includes('spotify')) return SOURCE_ICONS.spotify;
        if (url.includes('youtube.com') || url.includes('youtu.be') || name.includes('youtube')) return SOURCE_ICONS.youtube;
        if (url.includes('music.apple.com') || url.includes('podcasts.apple.com') || url.includes('itunes.apple.com') || name.includes('apple')) return SOURCE_ICONS.apple;
        if (url.includes('music.amazon.com') || url.includes('amazon.com/music') || name.includes('amazon')) return SOURCE_ICONS.amazon;
        if (url.includes('substack.com') || name.includes('substack')) return SOURCE_ICONS.substack;
        return null;
    }

    function getPlatformClass(link) {
        if (!link) return 'media-link';
        const icon = String(link.icon || '').toLowerCase();
        if (icon) {
            const platform = Object.keys(PLATFORM_ICONS).find(p => icon.includes(p));
            if (platform) return PLATFORM_ICONS[platform];
        }
        const url = String(link.url || '').toLowerCase();
        const name = String(link.name || link.label || '').toLowerCase();
        if (url.includes('spotify.com') || name.includes('spotify') || icon === 'music-2') return 'spotify-link';
        if (url.includes('apple.com') || name.includes('apple') || icon === 'apple') return 'apple-link';
        if (url.includes('youtube.com') || url.includes('youtu.be') || name.includes('youtube') || icon === 'youtube') return 'youtube-link';
        if (url.includes('soundcloud.com') || name.includes('soundcloud')) return 'soundcloud-link';
        if (url.includes('amazon.com') || name.includes('amazon') || icon === 'shopping-cart') return 'amazon-link';
        if (url.includes('google.com') || name.includes('google')) return 'google-link';
        if (url.includes('rss') || name.includes('rss')) return 'rss-link';
        return 'media-link';
    }

    function getMediaTypeIcon(mediaType) {
        return MEDIA_TYPE_ICONS[mediaType] || 'file-text';
    }

    function parseDateString(dateString) {
        if (!dateString) return null;

        const monthYearRegex = /^([A-Za-z]+)\s+(\d{4})$/;
        const match = dateString.match(monthYearRegex);

        if (match) {
            const monthNames = ["january", "february", "march", "april", "may", "june",
                "july", "august", "september", "october", "november", "december"];
            const monthName = match[1].toLowerCase();
            const year = parseInt(match[2]);

            for (let i = 0; i < monthNames.length; i++) {
                if (monthNames[i].startsWith(monthName.substring(0, 3))) {
                    return new Date(year, i, 1);
                }
            }
        }

        const date = new Date(dateString);
        return !isNaN(date.getTime()) ? date : null;
    }

    function updateURLParams() {
        const params = new URLSearchParams(window.location.search);
        const type = currentMediaType;

        if (type !== 'all') params.set('type', type);
        else params.delete('type');

        // Remove old 'filter', 'sort', and 'q' params if they exist
        params.delete('filter');
        params.delete('sort');
        params.delete('q');

        const newURL = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
        window.history.replaceState({ path: newURL }, '', newURL);
    }

    function filterAndSortMedia(shouldUpdateURL = true) {
        if (shouldUpdateURL) updateURLParams();

        const typeFilter = currentMediaType;

        let filtered = typeFilter === 'all'
            ? [...mediaItems]
            : mediaItems.filter(item => item.mediaType === typeFilter);

        filtered.sort((a, b) => {
            return (parseDateString(b.dateAdded || b.date) || new Date(0)).getTime() -
                (parseDateString(a.dateAdded || a.date) || new Date(0)).getTime();
        });

        renderMediaCards(filtered);
        updateResultsCount(filtered.length, mediaItems.length);
    }

    function updateResultsCount(filteredCount, totalCount) {
        const existingCount = document.querySelector('.results-count');
        existingCount?.remove();

        const activeFilter = currentMediaType;
        const hasFilter = activeFilter && activeFilter !== 'all';

        // Show count if filtered or different from total
        if (filteredCount !== totalCount || hasFilter) {
            const countDisplay = document.createElement('div');
            countDisplay.className = 'results-count';

            let countText = `Showing ${filteredCount} of ${totalCount} item${totalCount !== 1 ? 's' : ''}`;

            if (hasFilter) {
                countText += ` in ${capitalizeWord(activeFilter)}s`;
            }

            countDisplay.textContent = countText;
            document.querySelector('#media-filters')?.insertAdjacentElement('afterend', countDisplay);
        }
    }

    function openArtLightbox(src, alt) {
        const lightbox = document.getElementById('art-lightbox');
        const closeBtn = document.getElementById('art-lightbox-close');

        if (!lightbox || !closeBtn || !src) return;

        let img = document.getElementById('art-lightbox-img');
        if (!img) {
            img = document.createElement('img');
            img.id = 'art-lightbox-img';
            img.className = 'art-lightbox-img';
            lightbox.appendChild(img);
        }

        img.src = src;
        img.alt = alt || '';
        if (typeof lightbox.showModal === 'function') {
            lightbox.showModal();
        } else {
            lightbox.setAttribute('open', '');
        }
    }

    function closeArtLightbox() {
        const lightbox = document.getElementById('art-lightbox');
        const img = document.getElementById('art-lightbox-img');

        if (!lightbox) return;

        if (typeof lightbox.close === 'function') {
            lightbox.close();
        } else {
            lightbox.removeAttribute('open');
        }
        if (img) img.remove();
    }

    function setupArtLightbox() {
        const lightbox = document.getElementById('art-lightbox');
        const closeBtn = document.getElementById('art-lightbox-close');

        if (!lightbox || !closeBtn) return;

        closeBtn.addEventListener('click', () => {
            closeArtLightbox();
        });

        lightbox.addEventListener('click', (e) => {
            if (e.target === lightbox) {
                closeArtLightbox();
            }
        });
    }

    function attachArtCardClicks() {
        document.querySelectorAll('.media-card[data-media-type="art"]').forEach(card => {
            card.setAttribute('role', 'button');
            card.setAttribute('tabindex', '0');
            card.style.cursor = 'pointer';

            card.addEventListener('click', (e) => {
                if (e.target.closest('.action-btn') || e.target.closest('a')) return;

                const coverImg = card.querySelector('.media-cover img');
                const src = coverImg ? coverImg.src : '';
                const alt = coverImg ? coverImg.alt : '';
                if (src) openArtLightbox(src, alt);
            });

            card.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const coverImg = card.querySelector('.media-cover img');
                    const src = coverImg ? coverImg.src : '';
                    const alt = coverImg ? coverImg.alt : '';
                    if (src) openArtLightbox(src, alt);
                }
            });
        });
    }

    const originalRenderMediaCards = renderMediaCards;
    renderMediaCards = function(items) {
        originalRenderMediaCards(items);
        attachArtCardClicks();
    };

    setupArtLightbox();

// Use passive event listeners for better scroll performance

// Back to top functionality is handled by back-to-top.js

    window.addEventListener('hashchange', () => scrollToHashTarget(30));

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        fetchMediaData();
    });
} else {
    fetchMediaData();
}
})();
