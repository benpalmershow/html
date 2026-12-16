(function () {
  'use strict';

  const navbars = document.querySelectorAll('.page-header, #main-nav');
  const filterBars = document.querySelectorAll('.filter-bar');
  const stickyHeader = document.querySelector('.page-header, #main-nav');

  const TOP_THRESHOLD = 80;
  const DIRECTION_THRESHOLD = 8;
  let lastScrollY = Math.max(0, window.scrollY);
  let direction = 0;
  let directionDistance = 0;
  let frameScheduled = false;

  function syncFilterBarOffset() {
    if (!stickyHeader || !filterBars.length) return;

    const headerIsVisible = !stickyHeader.classList.contains('is-hidden')
      || stickyHeader.matches(':focus-within');
    const offset = headerIsVisible ? `${stickyHeader.getBoundingClientRect().height}px` : '0px';

    filterBars.forEach(filterBar => {
      if (filterBar.style.getPropertyValue('--filter-bar-sticky-top') !== offset) {
        filterBar.style.setProperty('--filter-bar-sticky-top', offset);
      }
    });
  }

  if (stickyHeader && filterBars.length) {
    syncFilterBarOffset();
    stickyHeader.addEventListener('focusin', syncFilterBarOffset);
    stickyHeader.addEventListener('focusout', syncFilterBarOffset);

    if ('ResizeObserver' in window) {
      new ResizeObserver(syncFilterBarOffset).observe(stickyHeader);
    } else {
      window.addEventListener('resize', syncFilterBarOffset, { passive: true });
    }
  }

  if (!navbars.length) return;

  function setHidden(hidden) {
    navbars.forEach(navbar => navbar.classList.toggle('is-hidden', hidden));
    syncFilterBarOffset();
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
      updateScrolledState();
      frameScheduled = false;
    });
  }, { passive: true });

  function updateScrolledState() {
    const scrollY = Math.max(0, window.scrollY);
    navbars.forEach(navbar => {
      navbar.classList.toggle('scrolled', scrollY > 10);
    });
  }
})();
