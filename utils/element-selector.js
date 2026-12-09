// A CSS selector that finds one element of a page and no other, made to find it again after the page loads anew (page-tools.js's
// hide mode keeps the elements it hides that way). In order:
// - a stable id (not one a framework or a build made up: long runs of digits, hashes, React's :r1:, ember123...);
// - a test attribute (data-testid, data-test-id, data-test, data-cy, data-qa);
// - aria-label, a role with its name (aria-label or title), the name attribute (words, without numbers that change);
// - its own classes with its tag, leaving out those a build tool or a state made up (CSS modules' Button_root__a1B2c,
//   styled-components' sc-… and kHkDgE, emotion's css-1x2y3z, Tailwind's arbitrary w-[37px] and hover:…, is-active);
// - each of those under the nearest ancestor that has one;
// - else a short :nth-of-type path down from that ancestor (or the body).
// Each one is tried in the element's document: it must find that element and nothing else, else the next (wider or narrower)
// is tried. An element in a shadow root has none: a page's style sheet can't reach it.
// A classic script (no import / export): the background injects it before the page tools, tests import it; both read
// globalThis.__tabazingElementSelector.
(() => {
  if (globalThis.__tabazingElementSelector) return;
  const TEST_ATTRIBUTES = Object.freeze(['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa']);
  const LANDMARKS = new Set(['header', 'nav', 'main', 'aside', 'footer']);
  const VALUE_MAX = 80; // a longer attribute value says too much to stay the same
  const ID_MAX = 64;
  const CLASS_MAX = 40;
  const CLASSES_TRIED = 3;
  const TEXT_MAX = 80;
  const GENERATED_ID = /^(?:[:«_]r|ember\d|ext-gen|yui_|gwt-uid|jquery\d|ui-id-|uid-|mui-|rc-|radix-|headlessui-|react-aria|react-select-|downshift-|svelte-|tippy-|popover-\d|tooltip-\d|__next-)/i;
  const GENERATED_CLASS = /^(?:css|sc|jsx|emotion|svelte|astro|jss|makeStyles)-|^jss\d|^ng-|^v-[a-f0-9]{6,}/;
  const STATE_CLASS = /^(?:is|has|was|js-is)-|^(?:active|hover|hovered|focus|focused|focus-visible|selected|open|opened|closed|show|shown|showing|visible|invisible|hidden|current|disabled|enabled|checked|expanded|collapsed|loading|loaded|animated|animating|in|out|fade|fading|entering|leaving|sticky|stuck|pinned|dragging|highlighted)$/i;

  /** `value` as a CSS identifier (CSS.escape, written out: not every place this runs has it). */
  function escapeIdentifier(value) {
    const text = String(value);
    let out = '';
    const first = text.charCodeAt(0);
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code === 0) out += '\uFFFD';
      else if ((code >= 0x1 && code <= 0x1f) || code === 0x7f || (index === 0 && code >= 0x30 && code <= 0x39) || (index === 1 && code >= 0x30 && code <= 0x39 && first === 0x2d)) out += '\\' + code.toString(16) + ' ';
      else if (index === 0 && text.length === 1 && code === 0x2d) out += '\\-';
      else if (code >= 0x80 || code === 0x2d || code === 0x5f || (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) out += text.charAt(index);
      else out += '\\' + text.charAt(index);
    }
    return out;
  }
  /** `value` as a CSS string, quoted: "a \"b\"". */
  const escapeString = (value) => '"' + String(value).replace(/["\\]/g, '\\$&').replace(/[\u0000-\u001f\u007f]/g, (character) => '\\' + character.charCodeAt(0).toString(16) + ' ') + '"';

  // A part of a name that looks made up: letters and digits mixed, not a word with a small number after it (or before it).
  const hashLike = (part) => part.length >= 4 && /\d/.test(part) && /[a-z]/i.test(part) && !/^[a-z]+\d{1,2}$/i.test(part) && !/^\d{1,2}[a-z]+$/i.test(part);
  /** Whether an id looks like the page's own, one it will give the element again (not one made up as it loaded). */
  function isStableId(id) {
    if (typeof id !== 'string' || !id || id.length > ID_MAX || /\s/.test(id)) return false;
    if (GENERATED_ID.test(id) || /\d{4,}/.test(id)) return false;
    return !id.split(/[-_:.]+/).some(hashLike);
  }
  /** Whether a class is the page's own and lasting: not a build tool's (a hash), a utility with an arbitrary value, nor a state. */
  function isStableClass(name) {
    if (typeof name !== 'string' || !name || name.length > CLASS_MAX) return false;
    if (/[[\]:/!@%()#.,'"=<>{}*+~^$|\\]/.test(name)) return false; // (Tailwind's w-[37px], md:flex, w-1/2, !mt-0)
    if (GENERATED_CLASS.test(name) || STATE_CLASS.test(name)) return false;
    if (/\d{3,}/.test(name)) return false;
    if (/^[a-zA-Z]{5,8}$/.test(name) && /[A-Z][a-z]?[A-Z]/.test(name.slice(1))) return false; // (styled-components' kHkDgE)
    return !name.split(/[-_]+/).some(hashLike);
  }
  // A value an attribute selector can lean on: some words, not too long, with no number that may change ("3 unread").
  const usable = (value, numbers = true) => typeof value === 'string' && value.trim() !== '' && value.length <= VALUE_MAX && !/[\n\r]/.test(value) && (numbers || !/\d/.test(value));
  const tagOf = (node) => escapeIdentifier(node.localName);
  const attribute = (name, value) => `[${name}=${escapeString(value)}]`;

  /** The selectors that could find `node` by itself, from the most telling. */
  function ownSelectors(node) {
    const tag = tagOf(node), out = [];
    if (node.id && isStableId(node.id)) out.push('#' + escapeIdentifier(node.id));
    for (const name of TEST_ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (usable(value)) out.push(tag + attribute(name, value));
    }
    const label = node.getAttribute('aria-label'), role = node.getAttribute('role'), title = node.getAttribute('title'), name = node.getAttribute('name');
    if (usable(label, false)) out.push(tag + attribute('aria-label', label));
    if (usable(role) && usable(label, false)) out.push(tag + attribute('role', role) + attribute('aria-label', label));
    if (usable(role) && usable(title, false)) out.push(tag + attribute('role', role) + attribute('title', title));
    if (usable(name)) out.push(tag + attribute('name', name));
    const classes = [...node.classList].filter(isStableClass).slice(0, CLASSES_TRIED).map((name) => '.' + escapeIdentifier(name));
    for (const name of classes) out.push(tag + name);
    if (classes.length > 1) out.push(tag + classes.join(''));
    if (LANDMARKS.has(node.localName)) out.push(tag);
    return out;
  }
  /** Whether `selector` finds `element` in `root` and nothing else (false for one that can't be read). */
  function findsOnly(root, selector, element) {
    try {
      const found = root.querySelectorAll(selector);
      return found.length === 1 && found[0] === element;
    } catch { return false; }
  }
  // One step of a path: its tag, and which of its kind among its parent's children when it isn't the only one.
  function stepOf(node) {
    const tag = tagOf(node), parent = node.parentElement;
    if (!parent) return tag;
    const kind = [...parent.children].filter((child) => child.localName === node.localName);
    return kind.length > 1 ? `${tag}:nth-of-type(${kind.indexOf(node) + 1})` : tag;
  }

  /** The selector that finds `element` in its document and nothing else, else '' (not an element, or in a shadow root). */
  function selectorFor(element) {
    if (!element || element.nodeType !== 1 || !element.isConnected) return '';
    const root = element.getRootNode();
    if (!root || root.nodeType !== 9) return '';
    const name = element.localName;
    if (name === 'html' || name === 'head' || name === 'body') return name;
    const only = (selector) => findsOnly(root, selector, element);
    const own = ownSelectors(element);
    for (const selector of own) if (only(selector)) return selector;
    // Under the nearest ancestor that can be found by itself: its own selectors, then the path down from it.
    let anchor = root.documentElement, anchorSelector = 'html';
    for (let parent = element.parentElement; parent && parent !== root.documentElement; parent = parent.parentElement) {
      const parentSelector = parent.localName === 'body' ? 'body' : ownSelectors(parent).find((selector) => findsOnly(root, selector, parent));
      if (!parentSelector) continue;
      for (const selector of [...own, tagOf(element)]) {
        const combined = `${parentSelector} ${selector}`;
        if (only(combined)) return combined;
      }
      anchor = parent;
      anchorSelector = parentSelector;
      break;
    }
    const steps = [];
    for (let node = element; node && node !== anchor; node = node.parentElement) steps.unshift(stepOf(node));
    const path = [anchorSelector, ...steps].join(' > ');
    return only(path) ? path : '';
  }
  /** What tells an element apart in a list: { tag, text } (its words, else its label, its alternative text, its title). */
  function labelFor(element) {
    if (!element || element.nodeType !== 1) return { tag: '', text: '' };
    const words = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const text = words(element.textContent) || words(element.getAttribute('aria-label')) || words(element.getAttribute('alt')) || words(element.getAttribute('title'));
    return { tag: element.localName, text: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX - 1).trimEnd() + '…' : text };
  }

  globalThis.__tabazingElementSelector = Object.freeze({ selectorFor, labelFor, isStableId, isStableClass, escapeIdentifier, escapeString, findsOnly });
})();
