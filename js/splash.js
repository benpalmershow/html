// Splash overlay: show the "Howdy" wordmark once per 24h over the
// journal, then fade it once the feed has rendered (or after a cap).
// A variant (", Numbers", ", FOMC", ", Cuba", ...) tags along after
// "Howdy" — picked from the newest journal entries when they signal a
// topic, otherwise at random — to nod at a site section or running topic.
// Any interaction dismisses it immediately.
(function () {
  var overlay = document.getElementById('splashOverlay');
  if (!overlay) return;

  var STORAGE_KEY = 'hs-splash-seen';
  var SPLASH_INTERVAL_MS = 24 * 60 * 60 * 1000;
  var MIN_MS = 600;
  var MAX_MS = 3000;
  var FADE_MS = 900;

  // Reduced-motion users skip the blocking splash entirely.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    overlay.remove();
    return;
  }

  var lastSeen = 0;
  try { lastSeen = parseInt(localStorage.getItem(STORAGE_KEY), 10) || 0; } catch (e) {}
  if (Date.now() - lastSeen < SPLASH_INTERVAL_MS) { overlay.remove(); return; }
  try { localStorage.setItem(STORAGE_KEY, String(Date.now())); } catch (e) {}

  var start = Date.now();
  var done = false;
  var maxTimer;

  // Pick this visit's greeting variant. The newest journal entries get
  // first say: a recognizable tag or headline keyword (a Cuba post ->
  // ", Cuba") beats a random pick. With no signal in the recent
  // entries, pick randomly, avoiding a repeat of the last variant
  // shown. '' is the plain "Howdy" with no tagalong word.
  var VARIANTS = ['', 'Stranger', 'Numbers', 'Media', 'Journal', 'FOMC', 'Cuba', 'Earnings',
    'Tariffs', 'Markets', 'Inflation', 'Housing', 'Politics', 'Labor', 'Fiscal',
    'Legal', 'Culture', 'AI', 'Jobs', 'Healthcare', 'Regulation', 'Geopolitics'];
  var TAG_VARIANTS = {
    'cuba': 'Cuba', 'fomc': 'FOMC', 'fed': 'FOMC',
    'financials': 'Numbers', 'prediction-markets': 'Numbers',
    'media-rec': 'Media', 'nyt-critique': 'Media',
    'politics': 'Politics', 'policy': 'Politics',
    'legal': 'Legal', 'scotus': 'Legal',
    'housing': 'Housing', 'regulation': 'Regulation',
    'fiscal': 'Fiscal', 'healthcare': 'Healthcare',
    'labor': 'Labor', 'ai': 'AI', 'markets': 'Markets',
    'tariffs': 'Tariffs', 'earnings': 'Earnings', 'corporate': 'Earnings',
    'inflation': 'Inflation', 'culture': 'Culture',
    'geopolitics': 'Geopolitics', 'hormuz': 'Geopolitics'
  };
  // Checked in order, specific signals before generic ones.
  var KEYWORD_VARIANTS = [
    [/\bcuba/, 'Cuba'], [/\bhavana\b/, 'Cuba'],
    [/\bfomc\b/, 'FOMC'], [/federal reserve/, 'FOMC'],
    [/tariff/, 'Tariffs'], [/earnings/, 'Earnings'],
    [/polymarket|kalshi|prediction market/, 'Numbers'],
    [/housing|mortgage|home prices?/, 'Housing'],
    [/inflation|\bcpi\b/, 'Inflation'],
    [/payrolls?|unemployment|jobs report/, 'Jobs'],
    [/labor/, 'Labor'], [/healthcare|obamacare/, 'Healthcare'],
    [/regulation|antitrust/, 'Regulation'],
    [/deficit|debt ceiling|fiscal/, 'Fiscal'],
    [/supreme court|\bscotus\b|lawsuit/, 'Legal'],
    [/geopolitic|hormuz/, 'Geopolitics'],
    [/election|congress|politics/, 'Politics'],
    [/\bai\b|artificial intelligence/, 'AI'],
    [/culture/, 'Culture'],
    [/stock market|nasdaq|s&p 500/, 'Markets']
  ];
  var VARIANT_KEY = 'hs-splash-variant';
  var minMs = MIN_MS;
  var variantEl = document.getElementById('splashVariant');
  var lastVariant = '';
  try { lastVariant = localStorage.getItem(VARIANT_KEY) || ''; } catch (e) {}

  function variantFromText(text) {
    if (!text) return '';
    var lower = String(text).toLowerCase();
    for (var i = 0; i < KEYWORD_VARIANTS.length; i++) {
      if (KEYWORD_VARIANTS[i][0].test(lower)) return KEYWORD_VARIANTS[i][1];
    }
    return '';
  }

  function variantFromEntry(entry) {
    var tags = entry.tags || [];
    for (var i = 0; i < tags.length; i++) {
      if (TAG_VARIANTS[tags[i]]) return TAG_VARIANTS[tags[i]];
    }
    return variantFromText(entry.title) || variantFromText(entry.preview) || '';
  }

  function contextualCandidates(data) {
    var out = [];
    if (!Array.isArray(data)) return out;
    var examined = 0;
    for (var d = 0; d < data.length && examined < 10; d++) {
      var entries = (data[d] && data[d].entries) || [];
      for (var e = 0; e < entries.length && examined < 10; e++, examined++) {
        var v = variantFromEntry(entries[e]);
        if (v && out.indexOf(v) === -1) out.push(v);
      }
    }
    return out;
  }

  function randomVariant() {
    var pool = VARIANTS.filter(function (v) { return v !== lastVariant; });
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function applyVariant(pick) {
    try { localStorage.setItem(VARIANT_KEY, pick); } catch (e) {}
    if (!pick || !variantEl || done) return;
    variantEl.textContent = ', ' + pick;
    overlay.classList.add('is-variant');
    // Restart the entrance animation from whenever the word lands,
    // so a slow journal fetch doesn't pop it in mid-fade.
    variantEl.classList.remove('is-animated');
    void variantEl.offsetWidth;
    variantEl.classList.add('is-animated');
    // Hold a beat longer so the variant can animate in before the
    // auto-fade; tapping/keying still dismisses immediately.
    minMs = 1400;
  }

  var variantSettled = Promise.resolve();
  if (variantEl && window.Promise && typeof fetch === 'function') {
    variantSettled = fetch('/json/journal.json')
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (data) {
        var candidates = contextualCandidates(data);
        var pick = '';
        for (var i = 0; i < candidates.length; i++) {
          if (candidates[i] !== lastVariant) { pick = candidates[i]; break; }
        }
        if (!pick) pick = candidates[0] || randomVariant();
        applyVariant(pick);
      })
      .catch(function () { applyVariant(randomVariant()); });
  } else if (variantEl) {
    applyVariant(randomVariant());
  }

  function dismiss(e) {
    if (done) return;
    done = true;
    clearTimeout(maxTimer);
    // Swallow the first pointer/key interaction so it can't activate a link behind the overlay.
    if (e && e.type !== 'wheel' && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    overlay.classList.add('is-hidden');
    setTimeout(function () { overlay.remove(); }, FADE_MS);
  }

  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (evt) {
    window.addEventListener(evt, dismiss, { once: true, passive: false });
  });

  // Watch #feed for the aria-busy flip instead of polling on a timer.
  var feed = document.getElementById('feed');
  var dismissScheduled = false;
  function scheduleDismiss() {
    if (done || dismissScheduled) return;
    dismissScheduled = true;
    // Briefly wait for the variant pick so the auto-fade can't beat
    // it; a slow journal fetch falls through to the plain timing.
    Promise.race([
      variantSettled,
      new Promise(function (resolve) { setTimeout(resolve, 1200); })
    ]).then(function () {
      if (done) return;
      var wait = Math.max(0, minMs - (Date.now() - start));
      setTimeout(function () { dismiss(); }, wait);
    });
  }
  if (feed && feed.getAttribute('aria-busy') === 'false') {
    scheduleDismiss();
  } else if (feed && 'MutationObserver' in window) {
    var observer = new MutationObserver(function () {
      if (feed.getAttribute('aria-busy') === 'false') {
        observer.disconnect();
        scheduleDismiss();
      }
    });
    observer.observe(feed, { attributes: true, attributeFilter: ['aria-busy'] });
  }
  maxTimer = setTimeout(function () { dismiss(); }, MAX_MS);
})();
