// Footer reveal: hide the fixed footer bar on scroll down,
// show it on scroll up (and keep it visible near the top of the page).
// Handles #social-footer (all pages) and .one-pager-footer (one-pager.html).
(function () {
  var footers = document.querySelectorAll('#social-footer, .one-pager-footer');
  if (!footers.length) return;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    footers.forEach(function (f) { f.classList.remove('is-hidden'); });
    return;
  }
  var lastY = window.scrollY;
  var pending = 0;
  var ticking = false;
  function update() {
    ticking = false;
    var y = window.scrollY;
    pending += y - lastY;
    lastY = y;
    if (Math.abs(pending) < 24) return;
    var hidden = pending > 0 && y > 24;
    pending = 0;
    footers.forEach(function (footer) {
      if (hidden) footer.classList.add('is-hidden');
      else footer.classList.remove('is-hidden');
    });
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
})();
