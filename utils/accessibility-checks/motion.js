// The Accessibility check's look at what moves on its own: carousels and sliders (aria-roledescription="carousel" and the
// usual libraries' classes: Swiper, Slick, Splide, Glide, Keen, Owl, Flickity, Embla, Tiny Slider, bxSlider, Bootstrap),
// <marquee>, videos that play by themselves and CSS animations that go on for more than five seconds. Whatever moves (a
// carousel is watched from the start of the check to its end) needs a way to pause or stop it (WCAG 2.2.2 Pause, Stop,
// Hide); each carousel is listed to check by hand that it can be skipped (2.4.1), its controls are named buttons the keyboard
// reaches and its slides aren't announced while they turn by themselves (APG carousel pattern); and a page with motion
// should have a reduced-motion version (2.3.3 Animation from Interactions, AAA). Sound playing by itself is axe-core's
// no-autoplay-audio rule (1.4.2).
(() => {
  const checks = globalThis.__tabazingAccessibilityChecks, common = checks.common;
  const { detail } = common;
  const CAROUSELS = '[aria-roledescription="carousel" i], .swiper, .swiper-container, .slick-slider, .splide, .glide, .keen-slider, .owl-carousel, .flickity-enabled, .embla, .tns-outer, .bx-wrapper, .carousel';
  const LONG_MILLISECONDS = 5000; // moving for longer than this needs a pause
  const WATCH_MILLISECONDS = 4000; // a carousel is watched this long at least
  const FOUND_MAX = 40;
  const PAUSE_WORDS = /pause|stop|halt|anhalten|pausieren|stopp|pausa|detener|arr[eê]ter|fermare|παύση|διακοπή|пауза|стоп|остановить|إيقاف|توقف|עצור|השהה|oprește|opreste|întrerupe/i;

  const rules = {
    'motion-no-pause': { impact: 'serious', criteria: ['2.2.2'], techniques: ['G4', 'G11', 'G152', 'G186', 'SCR33', 'F16', 'F50', 'F7'], apg: 'carousel' },
    'carousel-review': { impact: 'moderate', criteria: ['2.4.1', '2.2.2', '4.1.2'], techniques: ['G1', 'G123', 'G4'], apg: 'carousel' },
    'reduced-motion': { impact: 'minor', criteria: ['2.3.3'], techniques: ['C39'] },
  };

  const outermost = (elements) => elements.filter((element) => !elements.some((other) => other !== element && other.contains(element)));
  const big = (element, width = 100, height = 50) => { const rect = element.getBoundingClientRect(); return rect.width >= width && rect.height >= height; };
  function carouselsOf(context) {
    let found = [];
    try { found = [...document.querySelectorAll(CAROUSELS)]; } catch { found = [...document.querySelectorAll(CAROUSELS.replace(/^[^,]+,\s*/, '[aria-roledescription="carousel"], '))]; }
    return outermost(found.filter((element) => !context.own(element) && context.shown(element) && big(element))).slice(0, FOUND_MAX);
  }
  /** How a carousel stands now: its and its descendants' (a few levels down) transforms, offsets, scroll and classes. */
  function signatureOf(carousel) {
    const parts = [];
    const walk = (element, depth) => {
      if (parts.length > 80) return;
      const style = getComputedStyle(element);
      parts.push([element.className && element.className.baseVal === undefined ? element.className : '', style.transform, element.style.left, element.style.transform, element.scrollLeft, element.getAttribute('aria-hidden')].join('|'));
      if (depth < 4) for (const child of element.children) walk(child, depth + 1);
    };
    walk(carousel, 0);
    return parts.join('\n');
  }
  /** Before the check runs: how each carousel stands, to tell at the end which turned by itself. */
  function prepare(context) {
    context.motion = { started: Date.now(), carousels: new Map(carouselsOf(context).map((carousel) => [carousel, signatureOf(carousel)])) };
  }
  /** Whether something near it pauses or stops it: a control inside it or around it (two levels up) named or classed so, or a toggle. */
  function hasPause(element) {
    const near = element.parentElement && element.parentElement.parentElement ? element.parentElement.parentElement : element.parentElement || element;
    const controls = [...near.querySelectorAll('button, [role="button"], a[href], input[type="button"], input[type="checkbox"], [role="switch"]')];
    return controls.some((control) => control.hasAttribute('aria-pressed') || control.getAttribute('role') === 'switch'
      || PAUSE_WORDS.test([common.nameOf(control), control.className && typeof control.className === 'string' ? control.className : '', control.getAttribute('title') || '', control.getAttribute('aria-label') || '', control.value || ''].join(' ')));
  }
  /** CSS animations running on the page for more than five seconds (a loop or long), on something bigger than a spinner. */
  function longAnimations(context) {
    if (typeof document.getAnimations !== 'function') return [];
    const targets = new Set();
    for (const animation of document.getAnimations()) {
      const target = animation.effect && animation.effect.target;
      if (!target || animation.playState !== 'running' || context.own(target)) continue;
      const timing = animation.effect.getComputedTiming ? animation.effect.getComputedTiming() : {};
      if (!(timing.iterations === Infinity || timing.activeDuration === Infinity || timing.activeDuration > LONG_MILLISECONDS)) continue;
      if (target.closest('[role="progressbar"], [role="status"], [aria-busy="true"]') || !context.shown(target) || !big(target, 48, 48)) continue;
      targets.add(target);
    }
    return outermost([...targets]);
  }
  /** Whether the page's style sheets have a prefers-reduced-motion version: true, false, or null when some sheet can't be read. */
  function reducesMotion() {
    let unreadable = false;
    const search = (list) => {
      for (const rule of list) {
        if (rule.conditionText && /prefers-reduced-motion/.test(rule.conditionText)) return true;
        if (rule.media && /prefers-reduced-motion/.test(rule.media.mediaText || '')) return true;
        if (rule.cssRules && search(rule.cssRules)) return true;
      }
      return false;
    };
    for (const sheet of document.styleSheets) {
      let list;
      try { list = sheet.cssRules; } catch { unreadable = true; continue; }
      if ((sheet.media && /prefers-reduced-motion/.test(sheet.media.mediaText || '')) || (list && search(list))) return true;
    }
    return unreadable ? null : false;
  }

  async function run(context) {
    const findings = [], checked = [];
    const motion = context.motion || { started: Date.now(), carousels: new Map() };
    const carousels = carouselsOf(context);
    const watched = [...motion.carousels.keys()].filter((carousel) => carousel.isConnected);
    if (watched.length) {
      const left = WATCH_MILLISECONDS - (Date.now() - motion.started);
      if (left > 0) await context.wait(left);
      if (context.cancelled()) return { findings, checked };
    }
    const moved = new Set(watched.filter((carousel) => signatureOf(carousel) !== motion.carousels.get(carousel)));
    const moving = new Map(); // element -> what it is
    for (const carousel of moved) moving.set(carousel, 'carousel');
    for (const marquee of document.querySelectorAll('marquee')) if (!context.own(marquee) && context.shown(marquee) && marquee.getAttribute('scrollamount') !== '0') moving.set(marquee, 'marquee');
    for (const video of document.querySelectorAll('video')) {
      if (context.own(video) || !context.shown(video) || !big(video)) continue;
      const playing = video.autoplay || (!video.paused && !video.ended);
      if (playing && (video.loop || !(video.duration <= LONG_MILLISECONDS / 1000))) moving.set(video, 'video');
    }
    const animated = longAnimations(context);
    for (const element of animated) if (![...moving.keys()].some((other) => other.contains(element) || element.contains(other))) moving.set(element, 'animation');
    if (moving.size || carousels.length) checked.push('motion-no-pause');
    for (const [element, kind] of [...moving].slice(0, FOUND_MAX)) {
      if ((kind === 'video' && element.controls) || hasPause(element)) continue;
      findings.push({ rule: 'motion-no-pause', element, outcome: 'fail', details: [detail(kind === 'carousel' ? 'detailTurnsByItself' : kind === 'video' ? 'detailPlaysByItself' : 'detailMovesByItself')] });
    }
    for (const carousel of carousels) {
      checked.push('carousel-review');
      const stops = context.tabbables.filter((element) => carousel.contains(element)).length;
      const live = carousel.querySelector('[aria-live]:not([aria-live="off"])') || (carousel.matches('[aria-live]:not([aria-live="off"])') ? carousel : null);
      const details = [detail('detailTabStops', { count: stops })];
      if (moved.has(carousel) && live) details.push(detail('detailLiveWhileMoving', { value: live.getAttribute('aria-live') }));
      findings.push({ rule: 'carousel-review', element: carousel, outcome: 'review', details });
    }
    if (moving.size || animated.length) {
      checked.push('reduced-motion');
      const reduces = reducesMotion();
      if (reduces !== true) findings.push({ rule: 'reduced-motion', element: null, outcome: reduces === null ? 'review' : 'fail', details: [detail(reduces === null ? 'detailSheetsUnreadable' : 'detailNoReducedMotion')] });
    }
    return { findings, checked };
  }

  common.register('motion', { rules, run, prepare, carouselsOf, signatureOf, hasPause, longAnimations, reducesMotion });
})();
