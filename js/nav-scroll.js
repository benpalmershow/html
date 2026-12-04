(function () {
  'use strict';

  const navbars = document.querySelectorAll('.page-header, #main-nav');
  if (!navbars.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const TOP_THRESHOLD = 80;
  const DIRECTION_THRESHOLD = 8;
  let lastScrollY = Math.max(0, window.scrollY);
  let direction = 0;
  let directionDistance = 0;
  let frameScheduled = false;

  function setHidden(hidden) {
    navbars.forEach(navbar => navbar.classList.toggle('is-hidden', hidden));
  }

  function updateOnScroll() {
    const scrollY = Math.max(0, window.scrollY);
    const delta = scrollY - lastScrollY;
    lastScrollY = scrollY;

    if (scrollY <= TOP_THRESHOLD) {
      direction = 0;
      directionDistance = 0;
      setHidden(false);
      return;
    }

    const nextDirection = Math.sign(delta);
    if (nextDirection && nextDirection !== direction) {
      direction = nextDirection;
      directionDistance = 0;
    }
    directionDistance += Math.abs(delta);

    if (directionDistance >= DIRECTION_THRESHOLD) {
      setHidden(direction > 0);
      directionDistance = 0;
    }
  }

  window.addEventListener('scroll', function () {
    if (frameScheduled) return;
    frameScheduled = true;
    window.requestAnimationFrame(function () {
      updateOnScroll();
      frameScheduled = false;
    });
  }, { passive: true });
})();
