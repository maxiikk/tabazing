// The element picker of the watched pages: background.js injects watchPicker into a page (scripting.executeScript) to
// pick the part of it to watch. Self-contained, as injected functions must be: it imports nothing and names nothing
// outside itself. Its overlay lives in a closed shadow root (the page's styles and scripts can't reach it): a box
// follows the pointer over the page with what the element is and its size; a click (or Enter) picks it, ↑ / ↓ or the
// wheel take its parent / child instead, Esc gives up. Then it shows the picked part's text with "Watch this", "Pick
// again" and "Cancel". What was picked (a CSS selector that finds only it, what it is called, its text) goes to the
// background as a message (MESSAGE.WATCH_PICKED, `type`), which also wakes it if it had stopped meanwhile.

/**
 * Show the picker in this page. `texts`: its words in the switcher's language ({ hint, pick, again, watch, cancel, empty,
 * title, lang, dir }); `type`: the message type to send what was picked with.
 */
export function watchPicker(texts, type) {
  const OLD = window.__tabazingWatchPicker;
  if (typeof OLD === 'function') OLD();

  // A selector that finds `element` and nothing else, short and likely to last: a stable id, a test or schema attribute,
  // or the element's tag with up to two of its stable classes, :nth-of-type where its siblings look the same; each step
  // goes up a parent until the whole finds only it.
  const css = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/[^\w-]/g, (c) => '\\' + c));
  const stableName = (value) => !!value && value.length < 40 && !/\d{3,}/.test(value) && !/^\d/.test(value) && !/[:]/.test(value)
    && !/^(?:css|sc|jsx|emotion|svelte|tw|_)[-_]?[a-z0-9]{4,}$/i.test(value) && !(/\d.*\d/.test(value) && !/[-_]/.test(value))
    && !/(?:^|[-_])(?:hover|active|selected|open|focus|focused|visible|hidden|show|current|is|has)(?:$|[-_])/i.test(value);
  const unique = (selector) => { try { return document.querySelectorAll(selector).length === 1; } catch { return false; } };
  const step = (element) => {
    if (element.id && stableName(element.id)) return { text: '#' + css(element.id), anchored: true };
    for (const name of ['data-testid', 'data-test', 'data-test-id', 'data-qa', 'itemprop', 'data-cy']) {
      const value = element.getAttribute(name);
      if (value && value.length < 60) return { text: element.localName + '[' + name + '="' + value.replace(/["\\]/g, '\\$&') + '"]', anchored: false };
    }
    const classes = [...element.classList].filter(stableName).slice(0, 2);
    let text = element.localName + classes.map((name) => '.' + css(name)).join('');
    const parent = element.parentElement;
    if (parent) {
      const alike = [...parent.children].filter((child) => child.localName === element.localName);
      if (alike.length > 1 && alike.filter((child) => classes.every((name) => child.classList.contains(name))).length > 1) {
        text += ':nth-of-type(' + (alike.indexOf(element) + 1) + ')';
      }
    }
    return { text, anchored: false };
  };
  const selectorOf = (element) => {
    const parts = [];
    for (let node = element; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      const { text, anchored } = step(node);
      parts.unshift(text);
      const selector = parts.join(' > ');
      if (unique(selector)) return selector;
      if (anchored && node !== element) break;
    }
    // (no short one: the whole path from the top)
    const path = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const parent = node.parentElement;
      path.unshift(parent ? node.localName + ':nth-child(' + ([...parent.children].indexOf(node) + 1) + ')' : node.localName);
    }
    return path.join(' > ');
  };
  const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const labelOf = (element) => {
    const named = element.getAttribute('aria-label') || element.getAttribute('title') || element.getAttribute('itemprop');
    if (named) return clean(named).slice(0, 60);
    const heading = element.querySelector('h1, h2, h3, h4, h5, h6, legend, caption');
    const text = clean((heading || element).innerText || (heading || element).textContent);
    return text.length > 40 ? text.slice(0, 39) + '…' : text;
  };
  const describe = (element) => {
    const classes = [...element.classList].filter(stableName).slice(0, 2);
    return element.localName + (element.id && stableName(element.id) ? '#' + element.id : '') + classes.map((name) => '.' + name).join('');
  };

  const host = document.createElement('tabazing-watch-picker');
  host.setAttribute('style', 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; display: block !important;');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    :host { all: initial; }
    * { box-sizing: border-box; font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .box { position: fixed; pointer-events: none; border: 2px solid #3b82f6; background: rgb(59 130 246 / .14); border-radius: 4px;
      box-shadow: 0 0 0 1px rgb(255 255 255 / .7), 0 0 0 9999px rgb(0 0 0 / .08); transition: all .08s ease-out; display: none; }
    .tag { position: fixed; pointer-events: none; display: none; padding: 2px 8px; border-radius: 6px; background: #1d4ed8; color: #fff;
      font-size: 12px; white-space: nowrap; max-width: 60vw; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 2px 8px rgb(0 0 0 / .3); }
    .tag b { font-weight: 600; } .tag span { opacity: .8; margin-inline-start: 6px; }
    .bar { position: fixed; inset-inline: 0; bottom: 16px; margin-inline: auto; width: min(640px, calc(100vw - 32px)); pointer-events: auto;
      padding: 12px 14px; border-radius: 14px; background: #1f2430; color: #eef1f8; box-shadow: 0 12px 40px rgb(0 0 0 / .45);
      display: flex; flex-direction: column; gap: 8px; border: 1px solid rgb(255 255 255 / .08); }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .title { font-weight: 600; flex: 1; min-width: 0; }
    .hint { opacity: .78; flex: 1 1 100%; }
    kbd { display: inline-block; min-width: 1.6em; padding: 0 5px; border-radius: 4px; border: 1px solid rgb(255 255 255 / .25); font-size: 11px; text-align: center; }
    .preview { max-height: 30vh; overflow: auto; white-space: pre-wrap; padding: 8px 10px; border-radius: 8px; background: rgb(255 255 255 / .06);
      border: 1px solid rgb(255 255 255 / .1); overflow-wrap: anywhere; }
    .preview:empty::before { content: attr(data-empty); opacity: .6; font-style: italic; }
    button { cursor: pointer; border: 1px solid rgb(255 255 255 / .2); background: transparent; color: inherit; padding: 6px 14px; border-radius: 999px; font-weight: 500; }
    button:hover { background: rgb(255 255 255 / .08); }
    button:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
    button.primary { background: #3b82f6; border-color: #3b82f6; color: #fff; }
    button.primary:hover { background: #2563eb; }
    [hidden] { display: none !important; }
    @media (prefers-color-scheme: light) {
      .bar { background: #fff; color: #1a1c22; border-color: rgb(0 0 0 / .1); box-shadow: 0 12px 40px rgb(0 0 0 / .25); }
      kbd { border-color: rgb(0 0 0 / .25); }
      .preview { background: rgb(0 0 0 / .04); border-color: rgb(0 0 0 / .1); }
      button { border-color: rgb(0 0 0 / .2); } button:hover { background: rgb(0 0 0 / .06); }
      button:focus-visible { outline-color: #2563eb; }
    }
    @media (prefers-reduced-motion: reduce) { .box { transition: none; } }
  </style>
  <div class="box"></div><div class="tag"><b></b><span></span></div>
  <div class="bar" role="dialog" aria-modal="false">
    <div class="row"><div class="title"></div><button class="cancel" type="button"></button></div>
    <div class="hint"></div>
    <div class="preview" hidden tabindex="0"></div>
    <div class="row actions" hidden><button class="watch primary" type="button"></button><button class="again" type="button"></button></div>
  </div>`;
  const find = (selector) => root.querySelector(selector);
  const box = find('.box'), tag = find('.tag'), bar = find('.bar'), title = find('.title'), hint = find('.hint'), preview = find('.preview'), actions = find('.actions');
  bar.setAttribute('dir', texts.dir || 'ltr');
  bar.setAttribute('lang', texts.lang || 'en');
  bar.setAttribute('aria-label', texts.title);
  title.textContent = texts.title;
  find('.cancel').textContent = texts.cancel;
  find('.watch').textContent = texts.watch;
  find('.again').textContent = texts.again;
  preview.dataset.empty = texts.empty;
  // The hint: its keys as <kbd>s ("{up}" / "{down}" / "{escape}" in the text).
  const KEYS = { up: '↑', down: '↓', escape: 'Esc' };
  for (const part of String(texts.hint).split(/(\{(?:up|down|escape)\})/)) {
    const name = /^\{(\w+)\}$/.exec(part);
    if (name) { const key = document.createElement('kbd'); key.textContent = KEYS[name[1]]; hint.append(key); } else hint.append(part);
  }

  let current = null, picked = null, done = false;
  const widened = []; // the elements ↑ went up from, to go back down to
  const show = (element) => {
    current = element;
    if (!element) { box.style.display = tag.style.display = 'none'; return; }
    const rect = element.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: rect.left - 2 + 'px', top: rect.top - 2 + 'px', width: rect.width + 4 + 'px', height: rect.height + 4 + 'px' });
    tag.firstChild.textContent = describe(element);
    tag.lastChild.textContent = Math.round(rect.width) + ' × ' + Math.round(rect.height);
    tag.style.display = 'block';
    const above = rect.top > 28;
    Object.assign(tag.style, { left: Math.max(4, Math.min(rect.left, innerWidth - 220)) + 'px', top: (above ? rect.top - 26 : Math.min(rect.bottom + 4, innerHeight - 26)) + 'px' });
  };
  const fromPage = (event) => event.target !== host && !(event.composedPath && event.composedPath().includes(host));
  const pickable = (element) => element && element.nodeType === 1 && element !== host && element !== document.documentElement && element !== document.body;
  const widen = () => {
    if (!current || !pickable(current.parentElement)) return;
    widened.push(current);
    show(current.parentElement);
  };
  const narrow = () => {
    if (!current) return;
    const child = widened.pop() || [...current.children].find((element) => element.getBoundingClientRect().width > 0);
    if (child) show(child);
  };
  const pick = () => {
    if (!current) return;
    picked = current;
    hint.hidden = true;
    preview.hidden = actions.hidden = false;
    title.textContent = labelOf(picked) || describe(picked);
    preview.textContent = clean(picked.innerText || picked.textContent).slice(0, 300);
    find('.watch').focus();
  };
  const again = () => {
    picked = null;
    hint.hidden = false;
    preview.hidden = actions.hidden = true;
    title.textContent = texts.title;
  };
  const finish = (message) => {
    if (done) return;
    done = true;
    stop();
    try { chrome.runtime.sendMessage({ type, ...message }).catch(() => {}); } catch { /* the extension went away */ }
  };

  const onMove = (event) => {
    if (picked || !fromPage(event)) return;
    const element = event.target;
    if (pickable(element) && element !== current) { widened.length = 0; show(element); }
  };
  const block = (event) => {
    if (!fromPage(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'click' && !picked) {
      if (!current && pickable(event.target)) show(event.target);
      pick();
    }
  };
  const onWheel = (event) => {
    if (picked || !current || !fromPage(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.deltaY < 0) widen(); else narrow();
  };
  const onKey = (event) => {
    const inside = !fromPage(event);
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); finish({ cancel: true }); return; }
    if (inside) return; // (its own buttons take their keys)
    if (picked) return;
    if (event.key === 'ArrowUp') widen();
    else if (event.key === 'ArrowDown') narrow();
    else if (event.key === 'Enter') pick();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onScroll = () => { if (current) show(current); };
  const EVENTS = [['mousemove', onMove], ['mouseover', onMove], ['click', block], ['mousedown', block], ['mouseup', block], ['pointerdown', block],
    ['pointerup', block], ['auxclick', block], ['dblclick', block], ['contextmenu', block], ['wheel', onWheel], ['keydown', onKey]];
  const stop = () => {
    for (const [name, handler] of EVENTS) window.removeEventListener(name, handler, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll);
    host.remove();
    if (window.__tabazingWatchPicker === stop) delete window.__tabazingWatchPicker;
  };
  for (const [name, handler] of EVENTS) window.addEventListener(name, handler, { capture: true, passive: false });
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  find('.cancel').addEventListener('click', () => finish({ cancel: true }));
  find('.again').addEventListener('click', again);
  find('.watch').addEventListener('click', () => {
    if (!picked) return;
    finish({ selector: selectorOf(picked), label: labelOf(picked) || describe(picked), preview: preview.textContent });
  });
  window.__tabazingWatchPicker = stop;
  (document.documentElement || document.body).append(host);
  return true;
}
