// Service worker registration (production only).
// On localhost / file:// previews the worker is unregistered and caches
// are cleared so stale shells never mask local changes.
(function () {
  if (!('serviceWorker' in navigator)) return;

  var isLocalPreview = window.location.hostname === 'localhost'
    || window.location.hostname === '127.0.0.1'
    || window.location.protocol === 'file:';

  window.addEventListener('load', function () {
    if (isLocalPreview) {
      navigator.serviceWorker.getRegistrations()
        .then(function (regs) { return Promise.all(regs.map(function (r) { return r.unregister(); })); })
        .catch(function () {});
      if (window.caches) {
        caches.keys()
          .then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); })
          .catch(function () {});
      }
      return;
    }
    navigator.serviceWorker.register('/sw.js').catch(function (error) {
      console.error('Service worker registration failed:', error);
    });
  });
})();
