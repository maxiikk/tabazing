// The arrow keys through a group of controls, one way for the whole extension (the switcher, its pages, the page tools):
// - rovingFocus(container, options): a row or column of items (chips, toggles, a toolbar, a menu, swatches): the arrows
//   move between them, Home / End to the first and the last, and the group is one Tab stop (the item last on, else
//   `current`, else the first), as in a toolbar.
// - arrowRows(list, options): a list of rows with controls in them (a row's checkbox, its buttons): ↑ ↓ to the row below or
//   above, on the same control of it as near as it has one, ← → between a row's own controls, Home / End to the first or
//   the last row. `roving`: the list is one Tab stop too.
// A key goes to the innermost group that has a use for it: a group in a row of another (the kinds' chips in the media
// downloader's sections) passes ↑ ↓ on to the outer one, which goes to the next section, and at its own ends every arrow
// goes on out. Entering a group from outside goes to its Tab stop (a list: to its first row going down, its last going up).
// What never moves: a key with Alt, Ctrl, ⌘ or Shift, one while an input method composes, one a handler already took, and
// the keys a control needs itself (a text field's caret: only ↑ ↓ go on from one, none from a field showing suggestions; a
// text area's, a select's, a slider's, a number's, a date's, a radio button's, anything editable).
// A classic script (no import / export): the background injects it before the page tools, the pages import it, and all of
// them read globalThis.__tabazingArrowKeys.
(() => {
  if (globalThis.__tabazingArrowKeys) return;
  const MOVES = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
  const CONTROLS = 'button, a[href], input, select, textarea, summary, [tabindex]';
  const OWN_ARROWS = 'textarea, select, [contenteditable]:not([contenteditable="false"]), input[type="radio"], input[type="range"], input[type="number"], input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"], [role="slider"], [role="spinbutton"], [role="textbox"]';
  const TEXT_FIELD = 'input:not([type="checkbox"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="color"]):not([type="file"]):not([type="image"])';
  const TYPE_AHEAD_MILLISECONDS = 700; // letters typed within this of each other make one word to look for
  const widgets = new WeakMap(); // a group's element -> what it does with a key
  const managed = new WeakSet(); // the controls whose tabIndex a group sets (one 0, the others -1)
  const observed = new WeakSet(); // the groups' elements watched for changes (to set the Tab stop again)

  // Right to left: the nearest `dir` up from the element (through shadow roots), else its written direction.
  function isRtl(element) {
    for (let node = element; node; node = node.parentNode || node.host) {
      if (node.nodeType !== 1) continue;
      const dir = (node.getAttribute('dir') || '').toLowerCase();
      if (dir === 'rtl' || dir === 'ltr') return dir === 'rtl';
    }
    try { return !!element && getComputedStyle(element).direction === 'rtl'; } catch { return false; }
  }
  // +1 for the arrow that goes on (→, or ← right to left), -1 for the other, 0 for any other key.
  const ahead = (key, rtl) => (key === 'ArrowRight' ? (rtl ? -1 : 1) : key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0);
  const fold = (text) => String(text || '').toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/^[^\p{L}\p{N}]+/u, '');
  const plain = (event) => !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && !event.defaultPrevented;
  const shown = (element) => !element.closest('[hidden], [inert]') && (!element.isConnected || !element.checkVisibility || element.checkVisibility()); // (not drawn yet: as it will be)
  const usable = (element) => !element.disabled && !(element.localName === 'input' && element.type === 'hidden') && element.getAttribute('aria-disabled') !== 'true' && element.getAttribute('aria-hidden') !== 'true' && shown(element);
  const isControl = (element) => element.matches(CONTROLS) && (!element.matches('[tabindex="-1"]') || managed.has(element) || element.matches('button, a[href], input, select, textarea, summary'));
  // The control's own keys: none of them moves from it.
  function ownsKey(target, key) {
    if (target.isContentEditable || target.closest(OWN_ARROWS)) return true;
    if (!target.matches(TEXT_FIELD)) return false;
    return (key !== 'ArrowDown' && key !== 'ArrowUp') || target.getAttribute('aria-expanded') === 'true' || target.hasAttribute('list');
  }
  const settable = (options, element) => (typeof options.rtl === 'function' ? options.rtl() : typeof options.rtl === 'boolean' ? options.rtl : isRtl(element));
  // Inside another group (a key at this one's ends goes on to it; Home / End stay here).
  const nested = (container) => { for (let node = container.parentElement; node; node = node.parentElement) if (widgets.has(node)) return true; return false; };

  // The tile under the one at `at` (↓; above it: ↑), by where they show, as the window's width sets the rows: in the next
  // row that way, the one nearest across. None that way: it stays.
  function tileAcross(tiles, at, down) {
    if (at < 0) return 0;
    const boxes = tiles.map((tile) => tile.getBoundingClientRect()), from = boxes[at], middle = (box) => box.left + box.width / 2;
    const further = boxes.map((box, i) => ({ box, i })).filter(({ box, i }) => i !== at && (down ? box.top >= from.bottom - 1 : box.bottom <= from.top + 1));
    if (!further.length) return at;
    const rowTop = down ? Math.min(...further.map(({ box }) => box.top)) : Math.max(...further.map(({ box }) => box.top));
    const row = further.filter(({ box }) => Math.abs(box.top - rowTop) < 2);
    return row.reduce((best, item) => (Math.abs(middle(item.box) - middle(from)) < Math.abs(middle(best.box) - middle(from)) ? item : best)).i;
  }

  // Letters typed on a group: the next item whose name starts with them (one letter again and again: each such item in turn).
  function typeAheadFrom(memory, key, items, labelOf, from) {
    const now = Date.now();
    memory.word = now - memory.at < TYPE_AHEAD_MILLISECONDS ? memory.word + key : key;
    memory.at = now;
    const word = fold(memory.word);
    if (!word) return null;
    const again = [...word].every((letter) => letter === word[0]);
    const wanted = again ? word[0] : word, start = again ? from + 1 : Math.max(0, from);
    for (let i = 0; i < items.length; i++) {
      const item = items[(start + i) % items.length];
      if (fold(labelOf(item)).startsWith(wanted)) return item;
    }
    return null;
  }
  const typed = (event, target) => event.key.length === 1 && /[\p{L}\p{N}]/u.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && !event.defaultPrevented && !ownsKey(target, event.key) && !target.matches(TEXT_FIELD);

  // The group's element takes the keys: `resolve` says where a key goes (null: not this group's), `sync` sets the Tab stop.
  // (Registered again, as a group drawn anew in the same element: its new way replaces the old one.)
  function register(container, widget) {
    const known = widgets.has(container);
    widgets.set(container, widget);
    if (!known) {
      container.addEventListener('keydown', (event) => {
        const now = widgets.get(container);
        if (!(event.target instanceof Element)) return;
        const to = now.resolve(event);
        if (!to) return;
        event.preventDefault();
        event.stopPropagation();
        if (to === event.target) return;
        to.focus();
        if (now.select) to.click();
      });
      container.addEventListener('focusin', (event) => { const now = widgets.get(container); if (now.remember) now.remember(event.target); });
    }
    if (widget.sync && !observed.has(container)) {
      observed.add(container);
      new MutationObserver(() => { const now = widgets.get(container); if (now.sync) now.sync(); }).observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-disabled', 'aria-hidden', 'aria-pressed', 'aria-checked', 'aria-selected'] });
    }
    if (widget.sync) widget.sync();
    return container;
  }
  // Would a group the target is in move on this key? (For a page's own key handler, which hears it first, to leave it.)
  // `target`: where the key really is, when the event says otherwise (a control in a closed shadow root: its host).
  function handles(event, target = event.target) {
    if (!(target instanceof Element)) return false;
    const asked = target === event.target ? event : { key: event.key, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, isComposing: event.isComposing, keyCode: event.keyCode, defaultPrevented: event.defaultPrevented, target };
    for (let node = target; node; node = node.parentElement) {
      const widget = widgets.get(node);
      if (widget && widget.resolve(asked, true)) return true; // (dry: letters typed aren't counted)
    }
    return false;
  }
  // Sets the Tab stop again now (after drawing the group anew), rather than once the browser says what changed.
  const refresh = (container) => { const widget = widgets.get(container); if (widget && widget.sync) widget.sync(); };

  // One Tab stop among `controls`: the one remembered (by itself, else by its key), else `fallback`, else the first.
  function makeStop(keyOf) {
    let remembered = null, rememberedKey = null, rememberedIndex = 0;
    return {
      remember(element, index) { remembered = element; rememberedKey = keyOf ? keyOf(element) : null; rememberedIndex = index; },
      pick(controls, keyed, fallback) {
        if (remembered && controls.includes(remembered)) return remembered;
        const again = remembered && rememberedKey !== null && rememberedKey !== undefined ? keyed(rememberedKey) : null;
        if (again) return again;
        return fallback() || (remembered ? controls[Math.min(rememberedIndex, controls.length - 1)] : controls[0]);
      },
    };
  }
  const setStop = (controls, stop) => { for (const control of controls) { managed.add(control); control.tabIndex = control === stop ? 0 : -1; } };

  // `items`: which of the container's elements are its items; `orientation`: 'horizontal' (← →), 'vertical' (↑ ↓), 'both'
  // (all four, in a line: a radio group) or 'grid' (← → in a line, ↑ ↓ to the item under or above as they show); `wrap`:
  // from the last on to the first (a menu), else it stops; `current`: the Tab stop until one is focused (the chosen one);
  // `keyOf`: what an item is (the one drawn anew in its place gets the Tab stop back); `select`: moving chooses (clicks)
  // too, as a radio group does; `typeahead`: an item's name, for the letters typed; `rtl`: right to left (default: as shown).
  function rovingFocus(container, options = {}) {
    const { items = ':scope > *', orientation = 'horizontal', wrap = false, current = null, keyOf = null, select = false, typeahead = null } = options;
    const all = () => [...container.querySelectorAll(items)].filter((item) => isControl(item) && usable(item));
    const stop = makeStop(keyOf), memory = { word: '', at: 0 };
    const widget = {
      resolve(event, dry = false) {
        const target = event.target, list = all(), at = list.indexOf(target);
        if (at < 0) return null;
        if (typeahead && typed(event, target)) return dry ? target : typeAheadFrom(memory, event.key, list, typeahead, at) || target;
        if (!MOVES.has(event.key) || !plain(event) || ownsKey(target, event.key)) return null;
        const key = event.key, across = key === 'ArrowLeft' || key === 'ArrowRight', down = key === 'ArrowDown' || key === 'ArrowUp';
        let to;
        if (key === 'Home' || key === 'End') to = list[key === 'Home' ? 0 : list.length - 1];
        else if (orientation === 'grid' && down) to = list[tileAcross(list, at, key === 'ArrowDown')];
        else if ((across && orientation !== 'vertical') || (down && orientation !== 'horizontal')) {
          const step = across ? ahead(key, settable(options, container)) : key === 'ArrowDown' ? 1 : -1;
          to = wrap ? list[(at + step + list.length) % list.length] : list[at + step];
        }
        if (to && to !== target) return to;
        return (key === 'Home' || key === 'End') && to === target && nested(container) ? target : null;
      },
      sync() {
        const visible = all(), list = visible.length ? visible : [...container.querySelectorAll(items)].filter((item) => isControl(item) && !item.disabled); // (all hidden for now: one of them all the same)
        if (!list.length) return null;
        const wanted = current && current(list);
        const chosen = select && wanted && list.includes(wanted) ? wanted : stop.pick(list, (key) => list.find((item) => keyOf(item) === key), () => (wanted && list.includes(wanted) ? wanted : null)); // (a radio group: always the one chosen)
        setStop([...container.querySelectorAll(items)].filter(isControl), chosen);
        return chosen;
      },
      remember(target) { const list = all(), at = list.indexOf(target); if (at >= 0) { stop.remember(target, at); this.sync(); } },
      entry() { return this.sync(); },
      any() { return all().length > 0; },
      select,
    };
    return register(container, widget);
  }

  // The controls of a row, a group in it counting as one (its Tab stop, or where it is entered).
  function slotsOf(row, list) {
    const slots = [], seen = new Set();
    for (const control of [row, ...row.querySelectorAll(CONTROLS)]) {
      const inner = innerWidget(control, list);
      if (inner) { if (!seen.has(inner)) { seen.add(inner); slots.push({ inner }); } continue; }
      if (control.matches(CONTROLS) && isControl(control) && usable(control)) slots.push({ element: control });
    }
    return slots;
  }
  // The outermost group the control is in inside the list (itself, when it is the row), if any.
  function innerWidget(control, list) {
    let found = null;
    for (let node = control; node && node !== list; node = node.parentElement) if (widgets.has(node)) found = node;
    return found;
  }
  const slotHas = (slot, target) => (slot.inner ? slot.inner.contains(target) : slot.element === target);
  const entryOf = (slot, direction) => (slot.inner ? widgets.get(slot.inner).entry(direction) : slot.element);

  // `rows`: which of the list's elements are its rows (those hidden or without a control left out); `grid`: rows laid out as
  // tiles (swatches, chips), ↑ ↓ to the one under or above as they show; `wrap`: from the last row on to the first;
  // `roving`: the list is one Tab stop (`keyOf`: a row's key, to find it again once drawn anew; `current`: the stop until one
  // is focused, from the list's controls); `typeahead`: a row's name, letters typed go to the next row it starts with.
  function arrowRows(list, options = {}) {
    const { rows = ':scope > *', grid = false, wrap = false, roving = false, keyOf = null, current = null, typeahead = null } = options;
    const rowsOf = () => [...list.querySelectorAll(rows)].filter((row) => !row.closest('[hidden]') && slotsOf(row, list).some((slot) => slot.element || widgets.get(slot.inner).any()));
    const rowOf = (target, all) => all.findIndex((row) => row === target || row.contains(target));
    const stop = makeStop(null), memory = { word: '', at: 0 };
    let rememberedKey = null, rememberedColumn = 0;
    const pickIn = (row, column, direction, from = null) => {
      const controls = row ? slotsOf(row, list).map((slot) => entryOf(slot, direction)).filter(Boolean) : [];
      const matching = from && from.dataset && from.dataset.testid ? controls.filter((control) => control.dataset.testid === from.dataset.testid) : [];
      return (matching.length === 1 && matching[0]) || controls[Math.min(column, controls.length - 1)] || null; // (the same control: a row without the first one)
    };
    const widget = {
      resolve(event, dry = false) {
        const target = event.target, all = rowsOf(), at = rowOf(target, all);
        if (at < 0) return null;
        const slots = slotsOf(all[at], list), column = Math.max(0, slots.findIndex((slot) => slotHas(slot, target)));
        if (typeahead && typed(event, target)) {
          if (dry) return target;
          const row = typeAheadFrom(memory, event.key, all, typeahead, at);
          return row ? pickIn(row, column, 'down', target) : target;
        }
        if (!MOVES.has(event.key) || !plain(event) || ownsKey(target, event.key)) return null;
        const key = event.key, step = key === 'ArrowLeft' || key === 'ArrowRight' ? ahead(key, settable(options, list)) : 0;
        const next = (by) => (wrap ? all[(at + by + all.length) % all.length] : all[at + by]);
        let to;
        if (step) {
          const slot = slots[column + step];
          to = slot ? entryOf(slot, 'across') : grid ? pickIn(next(step), 0, 'across') : null;
        } else if (key === 'Home' || key === 'End') to = pickIn(all[key === 'Home' ? 0 : all.length - 1], column, key === 'Home' ? 'down' : 'up', target);
        else if (grid) to = pickIn(all[tileAcross(all, at, key === 'ArrowDown')], column, key === 'ArrowDown' ? 'down' : 'up', target);
        else to = pickIn(next(key === 'ArrowDown' ? 1 : -1), column, key === 'ArrowDown' ? 'down' : 'up', target);
        if (to && to !== target) return to;
        return (key === 'Home' || key === 'End') && nested(list) ? target : null;
      },
      entry(direction) {
        if (roving && direction === 'across') return this.sync();
        const all = rowsOf();
        return pickIn(all[direction === 'up' ? all.length - 1 : 0], 0, direction);
      },
      any() { return rowsOf().length > 0; },
    };
    if (roving) {
      const controlsOf = (row) => slotsOf(row, list).filter((slot) => slot.element).map((slot) => slot.element);
      widget.sync = () => {
        const all = rowsOf();
        if (!all.length) return null;
        const byRow = all.map(controlsOf), controls = byRow.flat();
        const chosen = stop.pick(controls, () => null, () => {
          const wanted = rememberedKey === null ? null : all.findIndex((row) => keyOf(row) === rememberedKey);
          if (wanted !== null && wanted >= 0) return byRow[wanted][Math.min(rememberedColumn, byRow[wanted].length - 1)];
          const chosenControl = current && current(controls);
          return chosenControl && controls.includes(chosenControl) ? chosenControl : null;
        });
        setStop(controls, chosen);
        return chosen;
      };
      widget.remember = (target) => {
        const all = rowsOf(), at = rowOf(target, all);
        if (at < 0) return;
        const controls = controlsOf(all[at]), column = controls.indexOf(target);
        if (column < 0) return;
        rememberedKey = keyOf ? keyOf(all[at]) : null;
        rememberedColumn = column;
        stop.remember(target, all.slice(0, at).reduce((count, row) => count + controlsOf(row).length, 0) + column);
        widget.sync();
      };
    }
    return register(list, widget);
  }

  globalThis.__tabazingArrowKeys = Object.freeze({ rovingFocus, arrowRows, tileAcross, handles, refresh, isRtl, ahead, fold, TYPE_AHEAD_MILLISECONDS });
})();
