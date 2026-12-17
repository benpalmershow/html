// Dark mode toggle functionality
(function () {
  const toggle = document.getElementById('darkModeToggle');
  function updateToggle() {
    if (!toggle) return;
    const isDark = document.documentElement.classList.contains('dark-mode');
    toggle.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    toggle.setAttribute('title', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    toggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }
  if (toggle) {
      toggle.addEventListener('click', (event) => {
        document.documentElement.classList.toggle('dark-mode');
        var isDark = document.documentElement.classList.contains('dark-mode');
        try { localStorage.setItem('darkMode', isDark ? '1' : '0'); } catch (e) {}
        var meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.content = isDark ? 'dark' : 'light';
        updateToggle();
        if (event.detail > 0) toggle.blur();
      });
  }
  updateToggle();
})();
