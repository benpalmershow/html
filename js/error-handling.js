// Global error toast for uncaught errors / failed fetches.
(function () {
  'use strict';

  window.addEventListener('error', (event) => {
    console.error('Global Error:', event.error);
    if (event.message && event.message.includes('Failed to fetch')) {
      showSimpleError('Some content failed to load. Please refresh.');
    }
  });

  window.addEventListener('unhandledrejection', function (event) {
    console.error('Unhandled promise rejection:', event.reason);
  });

  function showSimpleError(message) {
    const errorEl = document.createElement('div');
    errorEl.className = 'error-toast';
    errorEl.innerHTML = `
      <svg class="error-toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 9v4"></path>
        <path d="M12 17h.01"></path>
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"></path>
      </svg>
      <span>${message}</span>
    `;
    document.body.appendChild(errorEl);
    setTimeout(() => errorEl.remove(), 5000);
  }
})();
