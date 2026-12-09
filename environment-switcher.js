// Switch environment in a page (the page tool, when the switcher isn't open over the page: it shows its own dialog then): the
// page at the other addresses of its site's environment set (utils/environments.js), the rest of its address kept, as the
// switcher's dialog lists them. Enter (or a click) opens one here, its + (or Shift, a middle click) in a new tab; 1–9 open
// the first nine; the arrows go through the list; Esc closes it and gives the focus back to the page. "Manage environments…"
// opens the switcher's dialog, to make or change a set. Not a content script of every page: the background runs it when the
// tool is asked for (environmentsInPage), with the addresses and the texts (`run(setup)`; run again: it closes). Everything
// it shows is in a closed shadow root; it can be moved by its header (utils/draggable.js).
(() => {
  if (window.__tabazingEnvironmentSwitcher && window.__tabazingEnvironmentSwitcher.alive()) return;
  const PAGE_TOOLS = 'tabazing:page-tools'; // keep in sync with MESSAGE.PAGE_TOOLS in utils/constants.js
  const ui = globalThis.__tabazingPageToolUi;
  const arrowKeys = globalThis.__tabazingArrowKeys;
  const draggable = globalThis.__tabazingDraggable;
  const PLUS_ICON = '<path d="M8 3v10M3 8h10"/>';
  const LOGO_ICON = '<path d="M2.5 5.5h9M9 3l2.5 2.5L9 8M13.5 10.5h-9M7 8l-2.5 2.5L7 13" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>';
  const STYLE = `
    .panel { position: fixed; inset-block-start: 72px; left: 50%; translate: -50% 0; width: min(440px, calc(100vw - 24px)); max-height: calc(100vh - 96px); display: flex; flex-direction: column; pointer-events: auto; overflow: hidden; }
    .ui-header { cursor: grab; }
    .ui-dragging .ui-header { cursor: grabbing; }
    .body { padding-block: 0 12px; padding-inline: 14px; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
    .intro, .note { margin: 0; color: var(--muted); font-size: 12px; }
    .environment { display: flex; align-items: center; gap: 4px; padding: 2px; }
    .go { all: unset; box-sizing: border-box; flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding-block: 7px; padding-inline: 10px 8px; border-radius: 9px; cursor: pointer; }
    .go:hover { background: var(--hover); }
    .go:focus-visible, .new-tab:focus-visible { outline: 3px solid var(--focus); outline-offset: -1px; }
    .go[aria-current="page"] { cursor: default; background: var(--accent-soft); }
    .badge { flex: none; padding: 1px 8px; border-radius: 999px; background: var(--raised); color: var(--text); font-weight: 650; font-size: 12px; }
    .go[aria-current="page"] .badge { background: var(--accent); color: var(--accent-text); }
    .address { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font: 12px/1.4 var(--mono); }
    .here { flex: none; color: var(--accent); font-size: 11px; font-weight: 650; }
    .key { flex: none; }
    .footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-block: 10px 12px; padding-inline: 14px; border-block-start: 1px solid var(--line); }
    .none { margin: 0; }
  `;
  let state = null;

  function makeElement(tag, className, text, testid) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    if (testid) element.dataset.testid = testid;
    return element;
  }
  const send = (message) => { try { return chrome.runtime.sendMessage({ type: PAGE_TOOLS, ...message }).catch(() => null); } catch { return Promise.resolve(null); } };
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  /** Open `item` (one of the set's addresses) here or in a new tab; the background checks it is one of them. */
  function open(item, newTab) {
    if (!item || (item.here && !newTab)) return;
    send({ action: 'environment-open', url: item.url, newTab: !!newTab });
    close(!newTab);
  }
  function manage() {
    send({ action: 'environments-manage' });
    close(false);
  }

  function build(setup) {
    const { texts, items } = setup;
    const host = document.createElement('div');
    host.dataset.testid = 'environment-switcher-host';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:block';
    const shadow = host.attachShadow({ mode: 'closed' });
    ui.adopt(shadow, STYLE);
    ui.look(host);
    const panel = makeElement('section', 'panel ui-panel', null, 'environment-switcher');
    panel.dir = setup.dir === 'rtl' ? 'rtl' : 'ltr';
    if (setup.lang) panel.lang = setup.lang;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'environment-switcher-title');
    panel.tabIndex = -1;
    const header = makeElement('header', 'ui-header', null, 'environment-switcher-header');
    const grip = draggable.grip('environment-switcher-grip', { label: texts.move, tip: texts.moveTip });
    const logo = makeElement('span', 'ui-logo', null, 'environment-switcher-logo');
    logo.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${LOGO_ICON}</svg>`;
    const title = makeElement('h2', 'ui-title', texts.title, 'environment-switcher-title');
    title.id = 'environment-switcher-title';
    const closer = ui.closeButton('environment-switcher-close', texts.close, () => close(true));
    header.append(grip, logo, title, closer);
    const body = makeElement('div', 'body', null, 'environment-switcher-body');
    const footer = makeElement('div', 'footer', null, 'environment-switcher-footer');
    const manageLink = makeElement('button', 'ui-link', texts.manage, 'environment-switcher-manage');
    manageLink.type = 'button';
    manageLink.addEventListener('click', manage);
    if (items.length) {
      body.append(makeElement('p', 'intro', texts.intro, 'environment-switcher-intro'));
      const list = makeElement('ul', 'ui-list', null, 'environment-switcher-list');
      items.forEach((item, i) => {
        const row = makeElement('li', 'environment', null, 'environment-switcher-item');
        const go = makeElement('button', 'go', null, 'environment-switcher-go');
        go.type = 'button';
        if (item.here) go.setAttribute('aria-current', 'page');
        const address = makeElement('span', 'address', item.url, 'environment-switcher-address');
        address.dir = 'ltr';
        go.append(makeElement('span', 'badge', item.label, 'environment-switcher-badge'), address);
        if (item.here) go.append(makeElement('span', 'here', texts.here, 'environment-switcher-here'));
        if (i < 9) {
          const key = makeElement('kbd', 'key ui-key', String(i + 1), 'environment-switcher-key');
          key.setAttribute('aria-hidden', 'true');
          go.append(key);
          go.setAttribute('aria-keyshortcuts', String(i + 1));
        }
        go.addEventListener('click', (event) => open(item, event.shiftKey || event.ctrlKey || event.metaKey));
        go.addEventListener('auxclick', (event) => { if (event.button === 1) { event.preventDefault(); open(item, true); } });
        const newTab = makeElement('button', 'new-tab ui-icon-button', null, 'environment-switcher-new-tab');
        newTab.type = 'button';
        newTab.title = texts.newTab;
        newTab.setAttribute('aria-label', item.newTabLabel);
        newTab.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${PLUS_ICON}</svg>`;
        newTab.addEventListener('click', () => open(item, true));
        row.append(go, newTab);
        list.append(row);
      });
      arrowKeys.arrowRows(list);
      body.append(list);
      footer.append(makeElement('p', 'note', texts.keys, 'environment-switcher-keys'), manageLink);
    } else {
      body.append(makeElement('p', 'none', texts.none, 'environment-switcher-none'));
      footer.append(manageLink);
    }
    panel.append(header, body, footer);
    panel.addEventListener('keydown', (event) => onKey(event, items));
    shadow.append(panel);
    (document.body || document.documentElement).append(host);
    const drag = draggable.makeDraggable(panel, { handle: header, grip, kind: 'environment-switcher' });
    return { host, shadow, panel, drag };
  }
  function onKey(event, items) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Tab') {
      // (the focus stays in it while it is open: round its controls)
      const controls = [...state.panel.querySelectorAll('button')].filter((control) => control.tabIndex !== -1 && !control.disabled);
      if (!controls.length) return;
      const at = controls.indexOf(state.shadow.activeElement);
      event.preventDefault();
      controls[(at + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
      return;
    }
    const digit = /^(Digit|Numpad)([1-9])$/.exec(event.code || '');
    if (!digit || event.altKey || event.ctrlKey || event.metaKey) return;
    const item = items[Number(digit[2]) - 1];
    if (!item || (item.here && !event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    open(item, event.shiftKey);
  }
  // Keys the page would take (its own shortcuts) stay with the switcher while the focus is in it.
  const keepKeys = (event) => { if (state && event.target === state.host) event.stopPropagation(); };

  /** Open it with `setup` ({ texts, items: [{ label, url, here, newTabLabel }], dir, lang }); open already: it closes. */
  function run(setup) {
    if (state) { close(true); return; }
    const previous = document.activeElement;
    state = { previous, ...build(setup || { texts: {}, items: [] }) };
    window.addEventListener('keydown', keepKeys);
    const first = state.panel.querySelector('.go:not([aria-current])') || state.panel.querySelector('.go') || state.panel.querySelector('.ui-link');
    (first || state.panel).focus();
  }
  /** Close it (`giveFocusBack`: to what had it in the page). */
  function close(giveFocusBack = true) {
    if (!state) return;
    const { host, drag, previous } = state;
    state = null;
    window.removeEventListener('keydown', keepKeys);
    drag.destroy();
    host.remove();
    if (giveFocusBack && previous && previous.isConnected && typeof previous.focus === 'function') { try { previous.focus({ preventScroll: true }); } catch {} }
  }
  window.__tabazingEnvironmentSwitcher = { run, close, alive, open: () => !!state };
})();
