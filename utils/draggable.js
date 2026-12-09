// Floating panels moved where you want them, one way for the whole extension (the page tools' toolbar and panels, the
// in-page tools, the switcher's dialogs and notices): makeDraggable(box, { handle, grip, kind }).
// - Dragged by its handle (a header) or its grip (a button with a grip icon, named "Move"), with the mouse, a pen or a finger
//   (pointer events, captured). The controls in the header still work; nothing is selected while it moves.
// - Kept inside the window, also when the window or the box changes size.
// - Where it was put is kept per kind of panel (storage.local KEY.POPUP_POSITIONS, small: { [kind]: { x, y, edgeX, edgeY } })
//   as the distance from the window's nearest sides, written logically (start / end), so it means the same right to left.
// - The grip: the arrow keys move it by 10 px (Shift: 50), Home or a double-click puts it back where it was at first (and
//   forgets where it was put).
// A classic script (no import / export): the background injects it before the in-page tools, the pages import it, and all of
// them read globalThis.__tabazingDraggable.
(() => {
  if (globalThis.__tabazingDraggable) return;
  const STORAGE_KEY = 'popupPositions'; // KEY.POPUP_POSITIONS in utils/constants.js
  const STEP = 10, BIG_STEP = 50;
  const THRESHOLD = 3; // pixels the pointer moves before a press on the handle is a drag (a click otherwise)
  const KINDS_MAX = 60;
  const SVG = 'http://www.w3.org/2000/svg';
  const GRIP_ICON = '<circle cx="6" cy="3.5" r="1.15"/><circle cx="10" cy="3.5" r="1.15"/><circle cx="6" cy="8" r="1.15"/><circle cx="10" cy="8" r="1.15"/><circle cx="6" cy="12.5" r="1.15"/><circle cx="10" cy="12.5" r="1.15"/>';
  const CONTROLS = 'button, a[href], input, select, textarea, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="tab"], [role="switch"], [role="slider"], [role="menuitem"]';
  const PROPERTIES = ['position', 'left', 'top', 'right', 'bottom', 'transform', 'translate', 'margin'];
  /** The grips' look, for a shadow root or a page that hasn't it (utils/page-tool-ui.js and styles/switcher.css have it). */
  const STYLE = `
    .ui-grip { all: unset; box-sizing: border-box; width: 22px; height: 28px; display: grid; place-items: center; flex: none; color: var(--muted, #777); cursor: grab; touch-action: none; border-radius: 6px; }
    .ui-grip:hover { color: var(--text, inherit); background: var(--hover, rgba(127, 127, 127, .12)); }
    .ui-grip:focus-visible { outline: 3px solid var(--focus, rgba(56, 189, 248, .5)); outline-offset: 1px; }
    .ui-grip svg { width: 14px; height: 14px; fill: currentColor; stroke: none; }
    .ui-dragging, .ui-dragging * { user-select: none !important; -webkit-user-select: none !important; cursor: grabbing !important; }
    .ui-dragging { transition: none !important; animation: none !important; }`;

  const kindOk = (kind) => typeof kind === 'string' && /^[a-z0-9-]{1,40}$/.test(kind);
  const isRtl = (element) => {
    for (let node = element; node; node = node.parentNode || node.host) {
      if (node.nodeType === 1 && node.getAttribute('dir')) return node.getAttribute('dir').toLowerCase() === 'rtl';
    }
    try { return getComputedStyle(element).direction === 'rtl'; } catch { return false; }
  };
  /** The window's room for fixed boxes: { width, height } (without its scroll bars). */
  function viewportOf(element) {
    const view = (element && element.ownerDocument && element.ownerDocument.defaultView) || globalThis;
    const root = element && element.ownerDocument && element.ownerDocument.documentElement;
    return { width: (root && root.clientWidth) || view.innerWidth || 0, height: (root && root.clientHeight) || view.innerHeight || 0 };
  }

  // ---------------------------------------------------------------- the arithmetic (no page needed)
  /** A box's top-left corner ({ left, top }) kept inside the window: as far as it can be when the box is bigger. */
  function clampPlace(place, size, area) {
    const left = Math.max(0, Math.min(place.left, area.width - size.width));
    const top = Math.max(0, Math.min(place.top, area.height - size.height));
    return { left: Math.round(left), top: Math.round(top) };
  }
  /** Where a box is, as it is kept: its distance from the nearest side across ('start' / 'end') and down ('top' / 'bottom'). */
  function positionOf(place, size, area, rtl = false) {
    const fromLeft = place.left, fromRight = area.width - place.left - size.width;
    const fromStart = rtl ? fromRight : fromLeft, fromEnd = rtl ? fromLeft : fromRight;
    const fromTop = place.top, fromBottom = area.height - place.top - size.height;
    return {
      x: Math.round(Math.max(0, Math.min(fromStart, fromEnd))), edgeX: fromStart <= fromEnd ? 'start' : 'end',
      y: Math.round(Math.max(0, Math.min(fromTop, fromBottom))), edgeY: fromTop <= fromBottom ? 'top' : 'bottom',
    };
  }
  /** A kept position as the box's top-left corner in this window (`size`: the box's), inside it. */
  function placeOf(position, size, area, rtl = false) {
    const fromLeft = (position.edgeX === 'end') === rtl;
    const left = fromLeft ? position.x : area.width - position.x - size.width;
    const top = position.edgeY === 'bottom' ? area.height - position.y - size.height : position.y;
    return clampPlace({ left, top }, size, area);
  }
  /** A kept position as read back, else null. */
  function cleanPosition(raw) {
    if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
    return { x: Math.max(0, Math.round(raw.x)), y: Math.max(0, Math.round(raw.y)), edgeX: raw.edgeX === 'end' ? 'end' : 'start', edgeY: raw.edgeY === 'bottom' ? 'bottom' : 'top' };
  }

  // ---------------------------------------------------------------- where each kind was put
  const area = () => { try { return (chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local) || null; } catch { return null; } };
  async function readPositions() {
    const store = area();
    if (!store) return {};
    try {
      const all = (await store.get(STORAGE_KEY))[STORAGE_KEY];
      return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    } catch { return {}; }
  }
  let writing = Promise.resolve();
  /** Keep where a kind of panel was put (null: forget it). */
  function savePosition(kind, position) {
    if (!kindOk(kind)) return Promise.resolve();
    writing = writing.then(async () => {
      const store = area();
      if (!store) return;
      const all = await readPositions();
      delete all[kind];
      const clean = cleanPosition(position);
      if (clean) all[kind] = clean;
      const kinds = Object.keys(all);
      for (const old of kinds.slice(0, Math.max(0, kinds.length - KINDS_MAX))) delete all[old];
      try { await store.set({ [STORAGE_KEY]: all }); } catch {}
    }).catch(() => {});
    return writing;
  }

  // ---------------------------------------------------------------- the grip
  /** The grip button: named `label` ("Move"), with `tip` (how it moves) as its tooltip and description. */
  function grip(testid, { label = '', tip = '' } = {}, doc = document) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'ui-grip';
    if (testid) button.dataset.testid = testid;
    if (label) button.setAttribute('aria-label', label);
    if (tip) { button.title = tip; button.setAttribute('aria-description', tip); }
    else if (label) button.title = label;
    const icon = doc.createElementNS(SVG, 'svg');
    icon.setAttribute('viewBox', '0 0 16 16');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = GRIP_ICON;
    button.append(icon);
    return button;
  }

  // ---------------------------------------------------------------- a box made movable
  /**
   * Make `box` (shown fixed, or made so once moved) movable by `handle` and `grip` (either may be left out). `kind`: where
   * it is put is kept under this name ('' : not kept). `onMove(position)`: told after each move (null: put back).
   * Returns { apply (put it where it was kept: when it is shown again), reset, destroy, ready (the kept place read), position }.
   */
  function makeDraggable(box, { handle = null, grip: gripButton = null, kind = '', onMove = null } = {}) {
    const view = (box.ownerDocument && box.ownerDocument.defaultView) || globalThis;
    const handles = [...new Set([handle, gripButton].filter(Boolean))];
    let position = null; // where it was put (kept or moved here), else null: where its own styles put it
    let original = null; // [property, value, priority] of its inline style before any was set here
    let drag = null;
    let touched = false; // moved before the kept place was read: that one is too late
    let swallowClick = false;
    let destroyed = false;
    const sizeOf = () => { const rect = box.getBoundingClientRect(); return { width: rect.width, height: rect.height }; };
    const placeNow = () => { const rect = box.getBoundingClientRect(); return { left: rect.left, top: rect.top }; };
    function put(place) {
      if (!original) original = PROPERTIES.map((name) => [name, box.style.getPropertyValue(name), box.style.getPropertyPriority(name)]);
      const set = (name, value) => box.style.setProperty(name, value, 'important');
      set('position', 'fixed');
      set('left', place.left + 'px');
      set('top', place.top + 'px');
      set('right', 'auto');
      set('bottom', 'auto');
      set('transform', 'none');
      set('translate', 'none');
      set('margin', '0');
    }
    /** Put it where it was kept or moved to (again: the window or the box changed size, or it is shown again). */
    function apply() {
      if (!position || destroyed || !box.isConnected) return;
      const size = sizeOf();
      if (!size.width && !size.height) return; // (hidden: when it is shown)
      put(placeOf(position, size, viewportOf(box), isRtl(box)));
    }
    function moveTo(place, keep) {
      const size = sizeOf(), room = viewportOf(box);
      const clamped = clampPlace(place, size, room);
      put(clamped);
      position = positionOf(clamped, size, room, isRtl(box));
      touched = true;
      if (keep && kind) savePosition(kind, position);
      if (onMove) onMove(position);
    }
    /** Back where its own styles put it, and forget where it was put. */
    function reset() {
      position = null;
      touched = true;
      if (original) {
        for (const [name, value, priority] of original) { if (value) box.style.setProperty(name, value, priority); else box.style.removeProperty(name); }
        original = null;
      }
      if (kind) savePosition(kind, null);
      if (onMove) onMove(null);
    }

    function onPointerDown(event) {
      if (drag || event.button !== 0 || event.isPrimary === false) return;
      const target = (event.composedPath && event.composedPath()[0]) || event.target;
      const control = target && target.closest ? target.closest(CONTROLS) : null;
      const onGrip = !!gripButton && !!control && (control === gripButton || gripButton.contains(control));
      if (control && !onGrip && event.currentTarget.contains(control)) return; // (a button in the header: it is clicked)
      const place = placeNow();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: place.left, top: place.top, moved: false, from: event.currentTarget };
      if (event.pointerType === 'mouse') event.preventDefault(); // (no text selected, no focus taken from where it is)
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    }
    function onPointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < THRESHOLD) return;
      if (!drag.moved) { drag.moved = true; box.classList.add('ui-dragging'); }
      event.preventDefault();
      moveTo({ left: drag.left + dx, top: drag.top + dy }, false);
    }
    function onPointerEnd(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { moved, from } = drag;
      drag = null;
      try { from.releasePointerCapture(event.pointerId); } catch {}
      box.classList.remove('ui-dragging');
      if (!moved) return;
      if (kind) savePosition(kind, position);
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
    }
    function onClick(event) {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    }
    function onKey(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if (event.key === 'Home') {
        event.preventDefault();
        event.stopPropagation();
        reset();
        return;
      }
      const step = event.shiftKey ? BIG_STEP : STEP;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!move) return;
      event.preventDefault();
      event.stopPropagation();
      const place = placeNow();
      moveTo({ left: place.left + move[0], top: place.top + move[1] }, true);
    }
    const onDoubleClick = (event) => { event.preventDefault(); reset(); };

    for (const element of handles) {
      element.style.touchAction = 'none';
      element.addEventListener('pointerdown', onPointerDown);
      element.addEventListener('pointermove', onPointerMove);
      element.addEventListener('pointerup', onPointerEnd);
      element.addEventListener('pointercancel', onPointerEnd);
      element.addEventListener('lostpointercapture', onPointerEnd);
      element.addEventListener('click', onClick, true);
    }
    if (gripButton) {
      gripButton.addEventListener('keydown', onKey);
      gripButton.addEventListener('dblclick', onDoubleClick);
    }
    view.addEventListener('resize', apply);
    const watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(() => apply()) : null;
    if (watcher) watcher.observe(box);
    const ready = kindOk(kind) ? readPositions().then((all) => {
      const kept = cleanPosition(all[kind]);
      if (kept && !touched && !destroyed) { position = kept; apply(); }
    }) : Promise.resolve();

    function destroy() {
      destroyed = true;
      for (const element of handles) {
        element.removeEventListener('pointerdown', onPointerDown);
        element.removeEventListener('pointermove', onPointerMove);
        element.removeEventListener('pointerup', onPointerEnd);
        element.removeEventListener('pointercancel', onPointerEnd);
        element.removeEventListener('lostpointercapture', onPointerEnd);
        element.removeEventListener('click', onClick, true);
      }
      if (gripButton) {
        gripButton.removeEventListener('keydown', onKey);
        gripButton.removeEventListener('dblclick', onDoubleClick);
      }
      view.removeEventListener('resize', apply);
      if (watcher) watcher.disconnect();
    }
    return { apply, reset, destroy, ready, get position() { return position; } };
  }

  globalThis.__tabazingDraggable = Object.freeze({ makeDraggable, grip, clampPlace, positionOf, placeOf, cleanPosition, readPositions, savePosition, STORAGE_KEY, STYLE });
})();
