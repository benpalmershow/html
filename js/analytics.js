(function () {
  'use strict';

  // Surface otherwise-silent async failures in the console on every page
  // (this script is loaded site-wide). Previously financials-only inline.
  window.addEventListener('error', (event) => {
    console.error('Global Error:', event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    console.error('Unhandled promise rejection:', event.reason);
  });

  var GA_ID = 'G-DWEVPGLJDP';

  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() {
    window.dataLayer.push(arguments);
  };

  // Consent Mode v2 defaults: denied until the reader accepts in the
  // banner below. A previously stored choice is honored immediately.
  var consentKey = 'hs-analytics-consent';
  function storedConsent() {
    try { return window.localStorage.getItem(consentKey); } catch (e) { return null; }
  }
  function storeConsent(value) {
    try { window.localStorage.setItem(consentKey, value); } catch (e) {}
  }
  function grantConsent() {
    window.gtag('consent', 'update', {
      ad_storage: 'granted',
      analytics_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted'
    });
  }

  window.gtag('consent', 'default', {
    ad_storage: 'denied',
    analytics_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });
  if (storedConsent() === 'granted') grantConsent();

  window.gtag('js', new Date());
  window.gtag('config', GA_ID, {
    anonymize_ip: true,
    cookie_flags: 'SameSite=Lax;Secure',
    first_party_collection: true
  });

  var loaded = false;
  function loadGtagScript() {
    if (loaded) return;
    loaded = true;
    var script = document.createElement('script');
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
    script.async = true;
    document.head.appendChild(script);
  }

  // Load gtag on first user interaction so it stays off the critical path;
  // fall back to a 10s timer for sessions with no interaction.
  var events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
  var fallbackTimer = null;
  function trigger() {
    events.forEach(function (type) {
      window.removeEventListener(type, trigger, true);
    });
    if (fallbackTimer) clearTimeout(fallbackTimer);
    if (storedConsent() !== 'granted') return;
    loadGtagScript();
  }
  events.forEach(function (type) {
    window.addEventListener(type, trigger, { once: true, passive: true, capture: true });
  });
  fallbackTimer = setTimeout(trigger, 10000);

  // Minimal consent banner (self-contained: no external resources).
  function showConsentBanner() {
    if (storedConsent() || document.getElementById('hs-consent-banner')) return;
    var bar = document.createElement('div');
    bar.id = 'hs-consent-banner';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Analytics consent');
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;background:#141917;color:#f4f6f2;border:1px solid #39443d;border-radius:10px;padding:12px 16px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35)';
    var text = document.createElement('span');
    text.textContent = 'This site uses Google Analytics cookies to understand readership.';
    var actions = document.createElement('span');
    actions.style.cssText = 'display:flex;gap:8px';
    var accept = document.createElement('button');
    accept.type = 'button';
    accept.textContent = 'Accept';
    accept.style.cssText = 'padding:6px 14px;border-radius:6px;border:1px solid #95540d;background:#95540d;color:#fff;cursor:pointer;font:inherit';
    var decline = document.createElement('button');
    decline.type = 'button';
    decline.textContent = 'Decline';
    decline.style.cssText = 'padding:6px 14px;border-radius:6px;border:1px solid #666c66;background:transparent;color:#f4f6f2;cursor:pointer;font:inherit';
    accept.addEventListener('click', function () {
      storeConsent('granted');
      grantConsent();
      loadGtagScript();
      bar.remove();
    });
    decline.addEventListener('click', function () {
      storeConsent('denied');
      bar.remove();
    });
    actions.append(accept, decline);
    bar.append(text, actions);
    document.body.appendChild(bar);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showConsentBanner, { once: true });
  } else {
    showConsentBanner();
  }

  /**
   * Track a GA4 custom event.
   * @param {string} name - Event name (e.g. "contact_form_submit")
   * @param {Object} [params] - Event parameters
   */
  window.trackEvent = function trackEvent(name, params) {
    if (!name || typeof window.gtag !== 'function') return;
    window.gtag('event', name, params || {});
  };

  // Example delegated tracking hook: elements with data-ga-event="event_name"
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-ga-event]') : null;
    if (!target) return;
    var name = target.getAttribute('data-ga-event');
    if (!name) return;
    var params = {};
    if (target.dataset.gaCategory) params.event_category = target.dataset.gaCategory;
    if (target.dataset.gaLabel) params.event_label = target.dataset.gaLabel;
    if (target.dataset.gaValue) {
      var value = Number(target.dataset.gaValue);
      if (!Number.isNaN(value)) params.value = value;
    }
    window.trackEvent(name, params);
  }, { passive: true });
})();
