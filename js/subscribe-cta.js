/* Subscribe CTA: fills [data-subscribe-cta] mounts (article, journal,
   one-pager) with a Substack subscribe call-to-action plus an RSS option.
   Clicks carry data-ga-event attributes picked up by js/analytics.js. */
(function () {
  'use strict';

  var SUBSTACK_URL = 'https://benpalmershow.substack.com/subscribe';
  var VARIANTS = {
    article: {
      heading: 'Get the weekly briefing by email',
      body: 'New entries and the week in numbers, from Howdy, Stranger. No noise — unsubscribe anytime.'
    },
    journal: {
      heading: 'Never miss an entry',
      body: 'Get the journal and the weekly one-pager by email via Substack, or follow along in your RSS reader.'
    },
    'one-pager': {
      heading: 'Get this briefing by email every week',
      body: 'The one-pager lands in your inbox via Substack. Prefer RSS? The feed carries every entry.'
    }
  };

  function mount(el) {
    var variant = el.getAttribute('data-variant') || 'journal';
    var copy = VARIANTS[variant] || VARIANTS.journal;
    var url = SUBSTACK_URL
      + '?utm_source=howdystranger&utm_medium=site&utm_campaign=subscribe-cta&utm_content='
      + encodeURIComponent(variant);
    el.innerHTML = '<section class="subscribe-cta" aria-label="Subscribe by email">'
      + '<h2>' + copy.heading + '</h2>'
      + '<p>' + copy.body + '</p>'
      + '<p class="subscribe-cta-actions">'
      + '<a class="subscribe-cta-btn" href="' + url + '" target="_blank" rel="noopener noreferrer"'
      + ' data-ga-event="subscribe_substack_click" data-ga-label="' + variant + '">Subscribe on Substack</a>'
      + '<a class="subscribe-cta-rss" href="/news-feed.xml"'
      + ' data-ga-event="rss_subscribe_click" data-ga-label="' + variant + '">or follow via RSS</a>'
      + '</p></section>';
  }

  function init() {
    document.querySelectorAll('[data-subscribe-cta]').forEach(mount);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
