// Search functionality - standalone for use across pages
// SRP: Single responsibility - handle search/filter operations
// Modernized with accessible landmarks, debounced live filtering, and IME safety.

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var searchModule = factory();
    root.SearchUtils = searchModule;
    // Expose helpers globally for backward compatibility
    root.setupLatestItemsSearch = searchModule.setupLatestItemsSearch;
    root.initSearch = searchModule.initSearch;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DEBOUNCE_MS = 150;

  function debounce(fn, wait) {
    var timeout;
    return function () {
      var context = this;
      var args = arguments;
      clearTimeout(timeout);
      timeout = setTimeout(function () {
        fn.apply(context, args);
      }, wait);
    };
  }

  function syncSearchQueryToURL(query) {
    if (typeof window === 'undefined' || !window.history || !window.location) return;
    try {
      var url = new URL(window.location.href);
      if (query) {
        url.searchParams.set('search', query);
      } else {
        url.searchParams.delete('search');
      }
      window.history.replaceState(null, '', url);
    } catch (e) {
      // Ignore URL sync errors in restricted environments
    }
  }

  function getSearchQueryFromURL() {
    if (typeof window === 'undefined' || !window.location) return '';
    try {
      var params = new URLSearchParams(window.location.search);
      return (params.get('search') || '').trim();
    } catch (e) {
      return '';
    }
  }

  /**
   * Search for one-pager.html updates grid
   * Filters list items across section cards and toggles section visibility
   */
  function setupLatestItemsSearch() {
    if (typeof document === 'undefined') return;

    var searchInput = document.getElementById('indicatorSearch');
    if (!searchInput) return;

    var clearBtn = document.getElementById('clearSearchBtn');
    var liveRegion = document.getElementById('searchLiveRegion');
    var emptyState = document.getElementById('searchEmptyState');
    var updatesGrid = document.querySelector('.updates-grid');

    function announceResults(count, query) {
      if (!liveRegion) return;
      if (!query) {
        liveRegion.textContent = '';
      } else if (count === 0) {
        liveRegion.textContent = 'No updates found matching "' + query + '".';
      } else {
        liveRegion.textContent = 'Found ' + count + ' matching update' + (count === 1 ? '' : 's') + '.';
      }
    }

    function filterItems() {
      var rawQuery = searchInput.value || '';
      var query = rawQuery.trim().toLowerCase();
      var terms = query.split(/\s+/).filter(Boolean);

      // Toggle clear button
      if (clearBtn) {
        clearBtn.classList.toggle('is-visible', terms.length > 0);
        clearBtn.hidden = terms.length === 0;
      }

      syncSearchQueryToURL(query);

      var sectionCards = document.querySelectorAll('.updates-grid .section-card');
      var totalMatches = 0;

      if (terms.length === 0) {
        // Reset everything to visible
        sectionCards.forEach(function (card) {
          card.style.display = '';
          var items = card.querySelectorAll('li');
          items.forEach(function (item) {
            item.style.display = '';
          });
        });

        if (emptyState) {
          emptyState.hidden = true;
        }
        announceResults(0, '');
        return;
      }

      sectionCards.forEach(function (card) {
        var items = card.querySelectorAll('li');
        var cardMatches = 0;

        items.forEach(function (item) {
          var text = (item.textContent || '').toLowerCase();
          var matchesAll = terms.every(function (term) {
            return text.indexOf(term) !== -1;
          });

          if (matchesAll) {
            item.style.display = '';
            cardMatches++;
            totalMatches++;
          } else {
            item.style.display = 'none';
          }
        });

        // Hide section card if none of its items match
        card.style.display = cardMatches > 0 ? '' : 'none';
      });

      if (emptyState) {
        if (totalMatches === 0) {
          emptyState.textContent = 'No updates found matching "' + rawQuery.trim() + '".';
          emptyState.hidden = false;
        } else {
          emptyState.hidden = true;
        }
      }

      announceResults(totalMatches, query);
    }

    var debouncedFilter = debounce(filterItems, DEBOUNCE_MS);

    searchInput.addEventListener('input', debouncedFilter);

    searchInput.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        searchInput.value = '';
        filterItems();
      }
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        searchInput.value = '';
        searchInput.focus();
        filterItems();
      });
    }

    // If items in the updates grid are injected asynchronously, re-run filter
    if (updatesGrid && typeof MutationObserver !== 'undefined') {
      var observer = new MutationObserver(
        debounce(function () {
          if ((searchInput.value || '').trim()) {
            filterItems();
          }
        }, 100)
      );
      observer.observe(updatesGrid, { childList: true, subtree: true });
    }

    // Read initial search query from URL if present
    var initialQuery = getSearchQueryFromURL();
    if (initialQuery) {
      searchInput.value = initialQuery;
      // Slight delay to allow initial cards to render
      setTimeout(filterItems, 100);
    }
  }

  function initSearch() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('indicatorSearch')) setupLatestItemsSearch();
  }

  // Auto-initialize on load if document is present
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initSearch);
    } else {
      initSearch();
    }
  }

  return {
    initSearch: initSearch,
    setupLatestItemsSearch: setupLatestItemsSearch
  };
});
