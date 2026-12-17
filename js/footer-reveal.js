// Footer reveal: hide the fixed footer bar on scroll down,
// show it on scroll up (and keep it visible near the top of the page).
// Handles #social-footer (all pages) and .one-pager-footer (one-pager.html).
(function () {
  var footers = document.querySelectorAll('#social-footer, .one-pager-footer');
  if (!footers.length) return;
  var lastY = window.scrollY;
  var ticking = false;
  function update() {
    ticking = false;
    var y = window.scrollY;
    var delta = y - lastY;
    if (Math.abs(delta) > 6) {
      var hidden = delta > 0 && y > 80;
      footers.forEach(function (footer) {
        footer.classList.toggle('is-hidden', hidden);
      });
      lastY = y;
    }
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }, { passive: true });
})();
