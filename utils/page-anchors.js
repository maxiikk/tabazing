// Where something kept on a web page (a sticky note, a drawing) goes back to, as the page changes size or content:
//   1. its anchor: the element under it when it was put there (a selector for it, how far into it the thing was, and the
//      start of its text to tell it is still the same one): it follows that element as the page reflows, moves, grows or
//      narrows (further in, in proportion, when the element's width changed);
//   2. else (that element is gone, hidden, or now says something else) where it was on the page: as far from the left as it
//      was, or from the right when it was on the right, or in proportion when it was in the middle, should the window be
//      narrower or wider now;
//   3. and always on the page: never past its right side or its end (so it never makes the page scroll).
//
// pageAnchors() is what the page runs (injected by the background before the page script that uses it): it refers to
// nothing outside itself.

const COORDINATE_MAX = 1_000_000;
const ANCHOR_SELECTOR_MAX = 1000;
const within = (value, low, high, otherwise) => (Number.isFinite(value) ? Math.min(Math.max(value, low), high) : otherwise);
const tenth = (value) => Math.round(value * 10) / 10;

/**
 * Anchoring on a page, as the page runs it: `install` puts it at window.__tabazingPageAnchors for the page scripts (and the
 * placements built on it: stickyPlacement(), drawingGeometry()). Refers to nothing outside itself.
 */
export function pageAnchors(install = false) {
  const TEXT_KEPT = 48; // characters of the anchor's text kept, to tell it is still the same element
  const TEXT_COMPARED = 16;
  const DEPTH_MAX = 12; // elements in a selector, at most
  const ANCHOR_CLIMB_MAX = 6;
  // Ids a framework makes up anew on every load (React's ":r3:", Ember's "ember123", long numbers, UUIDs): never anchored by.
  const MADE_UP_ID = /\d{4,}|^:|^[0-9a-f-]{16,}$|^(ember|react|radix|headlessui|mui|rc|ng|vue|svelte)[-_:]/i;
  const squeeze = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const escape = (value) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : String(value).replace(/[^\w-]/g, (character) => '\\' + character));
  // The start of an element's text (TEXT_KEPT characters), read only as far as that: cheap however much the element holds.
  function textOf(element) {
    const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
    let text = '';
    while (text.length < TEXT_KEPT * 4 && walker.nextNode()) text += walker.currentNode.nodeValue + ' ';
    return squeeze(text).slice(0, TEXT_KEPT);
  }
  const sameText = (saved, now) => !saved || squeeze(saved).slice(0, TEXT_COMPARED) === squeeze(now).slice(0, TEXT_COMPARED);

  function uniqueId(element) {
    const id = element.getAttribute('id');
    if (!id || MADE_UP_ID.test(id)) return '';
    const selector = '#' + escape(id);
    try { return element.ownerDocument.querySelectorAll(selector).length === 1 ? selector : ''; } catch { return ''; }
  }
  /** A selector that finds `element` again ('' for none): from the nearest steady id, else from <body>, by place among its kind. */
  function selectorFor(element) {
    const document = element && element.ownerDocument;
    if (!document || element.nodeType !== 1 || element === document.body || element === document.documentElement) return '';
    const parts = [];
    let rooted = false;
    for (let node = element; node && parts.length < DEPTH_MAX; node = node.parentElement) {
      if (node === document.body) { parts.unshift('body'); rooted = true; break; }
      if (node === document.documentElement || node.nodeType !== 1) break;
      const id = uniqueId(node);
      if (id) { parts.unshift(id); rooted = true; break; }
      const tag = node.localName, parent = node.parentElement;
      const kind = parent ? [...parent.children].filter((other) => other.localName === tag) : [node];
      parts.unshift(kind.length > 1 ? `${escape(tag)}:nth-of-type(${kind.indexOf(node) + 1})` : escape(tag));
    }
    const selector = parts.join(' > ');
    if (!selector || (!rooted && parts.length < 2)) return '';
    try { return document.querySelector(selector) === element ? selector : ''; } catch { return ''; }
  }
  // Whether `element` or one around it stays put on screen as the page scrolls (fixed, sticky): no anchor, it moves.
  function floats(element) {
    const view = element.ownerDocument.defaultView;
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const position = view.getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  }
  /**
   * The page's element at (x, y) on screen to anchor to, past `skip` (the extension's own element): the nearest box of some
   * size around what is there (a paragraph, not a word of it), that scrolls with the page. null when there is none.
   */
  function anchorAt(x, y, skip) {
    const document = skip.ownerDocument, view = document.defaultView;
    const candidates = document.elementsFromPoint(x, y).filter((element) => element !== skip && !skip.contains(element) && element !== document.documentElement && element !== document.body);
    for (const candidate of candidates) {
      if (floats(candidate)) continue;
      let element = candidate;
      for (let steps = 0; element && element !== document.body && steps < ANCHOR_CLIMB_MAX; steps++, element = element.parentElement) {
        const box = element.getBoundingClientRect(), display = view.getComputedStyle(element).display;
        if (box.width >= 48 && box.height >= 24 && display !== 'inline' && display !== 'contents') return selectorFor(element) ? element : null;
      }
      return null;
    }
    return null;
  }
  /** The anchor kept for something at (x, y) on the page on `element`, whose box `box` is in the page's coordinates. */
  const describe = (element, box, x, y) => ({
    selector: selectorFor(element), x: Math.round((x - box.left) * 10) / 10, y: Math.round((y - box.top) * 10) / 10,
    width: Math.round(box.width * 10) / 10, height: Math.round(box.height * 10) / 10, text: textOf(element),
  });
  // Across a window `now` wide instead of `before`: as far from the side it was near, in proportion in the middle third.
  function acrossWidth(x, width, before, now) {
    if (!before || Math.abs(before - now) < 1) return x;
    const middle = x + width / 2;
    if (middle < before / 3) return x;
    if (middle > (before * 2) / 3) return now - (before - x);
    return (middle / before) * now - width / 2;
  }
  /**
   * Where `item` (kept at item.x, item.y on a page item.viewportWidth wide, stuck to item.anchor or not), `size` big, goes
   * now ({ x, y, via: 'anchor' | 'page' }), on a page `page.width` wide (the window, less its scroll bar) and `page.height`
   * tall, its anchor's box there (`page.anchor`: { left, top, width, height, text }) or null when it isn't.
   */
  function follow(item, size, page) {
    const saved = item.anchor, found = page.anchor;
    let x, y, via = 'page';
    if (saved && found && found.width > 0 && found.height > 0 && saved.width > 0 && sameText(saved.text, found.text)) {
      x = found.left + (Math.abs(found.width - saved.width) < 1 ? saved.x : (saved.x / saved.width) * found.width);
      y = found.top + Math.min(saved.y, found.height);
      via = 'anchor';
    } else {
      x = acrossWidth(item.x, size.width, item.viewportWidth, page.width);
      y = item.y;
    }
    return { x: Math.round(clamp(x, 0, page.width - size.width)), y: Math.round(clamp(y, 0, page.height - size.height)), via };
  }
  const api = { TEXT_KEPT, selectorFor, anchorAt, describe, follow, acrossWidth, sameText, textOf };
  if (install) window.__tabazingPageAnchors = api;
  return api;
}

/** An anchor as stored, from anything: null when it isn't one. */
export function cleanAnchor(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.selector !== 'string' || !raw.selector || raw.selector.length > ANCHOR_SELECTOR_MAX) return null;
  const width = within(raw.width, 0, COORDINATE_MAX, 0), height = within(raw.height, 0, COORDINATE_MAX, 0);
  if (!width || !height) return null;
  return {
    selector: raw.selector, x: tenth(within(raw.x, -COORDINATE_MAX, COORDINATE_MAX, 0)), y: tenth(within(raw.y, -COORDINATE_MAX, COORDINATE_MAX, 0)),
    width: tenth(width), height: tenth(height), text: typeof raw.text === 'string' ? raw.text.slice(0, 48) : '',
  };
}
