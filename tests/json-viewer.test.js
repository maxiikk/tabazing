// json-viewer.js (the JSON viewer), a classic script: its source runs in the jsdom window after utils/json-viewer.js, as the
// background injects them, over a document the browser shows as plain text (a <pre>). jsdom lays nothing out: the tree's
// scroller is taken to be 800 pixels high.
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const RULES = read('utils/json-viewer.js');
const SOURCE = read('json-viewer.js');
const ENGLISH = JSON.parse(read('dictionaries/en.json'));
const TEXTS = Object.fromEntries([...new Set([...SOURCE.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))]
  .map((name) => [name, ENGLISH[`jsonViewer${name[0].toUpperCase()}${name.slice(1)}`]]));
const PLURALS = {
  keys: { one: '{count} key', other: '{count} keys' },
  items: { one: '{count} item', other: '{count} items' },
  more: { one: 'Show {count} more item', other: 'Show {count} more items' },
};
const SAMPLE = {
  data: {
    items: [
      { id: 1, name: 'First', tags: ['a', 'b'] },
      { id: 2, name: 'Second', 'odd key': null, link: 'https://example.com/second', colour: '#ff8800' },
      { id: 3, name: 'Third', done: true },
    ],
    total: 3,
  },
  meta: { generated: '2024-05-01T10:00:00Z' },
};

let root; // the viewer's closed shadow root
let setup; // what the background answers to 'texts'
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid, within = root) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
const settle = async (milliseconds = 40) => { await vi.advanceTimersByTimeAsync(milliseconds); };
// The tree's rows in order (as they are placed), each as its text.
const rows = () => findAll('json-row').sort((a, b) => parseFloat(a.style.insetBlockStart) - parseFloat(b.style.insetBlockStart));
const rowText = (row) => [...row.childNodes].filter((child) => child.dataset?.testid !== 'json-row-actions').map((child) => child.textContent).join('');
const rowOf = (text) => rows().find((row) => rowText(row).startsWith(text));
const focused = () => root.activeElement;
const keyDown = async (key, more = {}, target = focused()) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more }));
  await settle();
};
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
const copied = () => navigator.clipboard.writeText.mock.calls.map(([text]) => text);
async function load(text, type = 'application/json', body = null) {
  document.body.innerHTML = body ?? '';
  if (body === null) { const pre = document.createElement('pre'); pre.textContent = text; document.body.append(pre); }
  Object.defineProperty(document, 'contentType', { value: type, configurable: true });
  const attach = Element.prototype.attachShadow;
  root = null;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  try { new Function(RULES)(); new Function(SOURCE)(); await settle(); } finally { spy.mockRestore(); }
}
const host = () => document.querySelector('[data-testid="json-viewer-host"]');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => clearTimeout(id));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  setup = { texts: TEXTS, plurals: PLURALS, dir: 'ltr', lang: 'en', accent: '#7DD3FC' };
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message.action === 'texts' ? setup : {}));
});
afterEach(() => {
  host()?.remove();
  delete window.__tabazingJsonViewer;
  delete globalThis.__tabazingJsonRules;
  delete document.contentType;
  delete navigator.clipboard;
  document.body.removeAttribute('style');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('asks the background with the message type it listens for', () => {
  expect(SOURCE).toContain(`const JSON_VIEWER = '${MESSAGE.JSON_VIEWER}';`);
  expect(Object.values(TEXTS).every((text) => typeof text === 'string')).toBe(true);
});

describe('taking over', () => {
  it('a JSON document: the page’s text hidden (kept), the tree unfolded with its sizes, the root row in focus', async () => {
    const text = JSON.stringify(SAMPLE);
    await load(text);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.JSON_VIEWER, action: 'texts' });
    expect(host()).not.toBeNull();
    expect(document.body.style.getPropertyValue('display')).toBe('none');
    expect(document.querySelector('pre').textContent).toBe(text);
    expect(find('json-info').textContent).toBe(`${text.length} bytes · 2 keys`);
    expect(rowText(rows()[0])).toBe('{2 keys');
    expect(rowOf('"name": "Second"')).toBeTruthy();
    expect(find('json-tree').getAttribute('role')).toBe('tree');
    expect(focused()).toBe(rows()[0]);
    expect(rows()[0].getAttribute('aria-expanded')).toBe('true');
    expect(find('json-tab-tree').getAttribute('aria-selected')).toBe('true');
  });

  it('a +json type, and a plain text that is all an object or an array; not plain text that isn’t, nor a page that isn’t only a <pre>', async () => {
    await load('{"type":"about:blank","status":404}', 'application/problem+json');
    expect(host()).not.toBeNull();
    host().remove(); delete window.__tabazingJsonViewer;
    await load('[1, 2, 3]', 'text/plain');
    expect(host()).not.toBeNull();
    host().remove(); delete window.__tabazingJsonViewer;
    await load('{"a": 1} and then some', 'text/plain');
    expect(host()).toBeNull();
    delete window.__tabazingJsonViewer;
    await load('', 'application/json', '<div id="json"><div class="treeTable">{}</div></div>'); // (Firefox's own viewer)
    expect(host()).toBeNull();
  });

  it('Chrome’s pretty-print box is taken over with the <pre>', async () => {
    await load('', 'application/json', '<pre>{"a":1}</pre><div class="json-formatter-container"></div>');
    expect(host()).not.toBeNull();
    expect(rowText(rows()[1])).toBe('"a": 1');
  });

  it('a page shows one viewer however many times it is put in', async () => {
    await load('{"a":1}');
    new Function(SOURCE)();
    await settle();
    expect(document.querySelectorAll('[data-testid="json-viewer-host"]')).toHaveLength(1);
  });

  it('keeps an integer too big for JavaScript exactly as written, in the tree and when copied', async () => {
    await load('{"id": 12345678901234567890, "small": 1.50}');
    const row = rowOf('"id"');
    expect(rowText(row)).toBe('"id": 12345678901234567890,');
    expect(rowText(rowOf('"small"'))).toBe('"small": 1.5');
    row.focus();
    await keyDown('c', { ctrlKey: true });
    expect(copied()).toEqual(['12345678901234567890']);
  });

  it('right to left, the bar follows the language and the JSON still reads left to right', async () => {
    setup = { ...setup, dir: 'rtl', lang: 'ar' };
    await load('{"a":1}');
    expect(find('json-viewer').dir).toBe('rtl');
    expect(find('json-tree').dir).toBe('ltr');
  });
});

describe('the tree', () => {
  it('folds: a collapsed container shows its count, values have their kinds, links and colours are shown as such', async () => {
    await load(JSON.stringify(SAMPLE));
    const second = rowOf('1{');
    expect(second).toBeTruthy();
    await click(find('json-row-toggle', second));
    expect(rowText(second)).toBe('1{…}5 keys,');
    expect(second.getAttribute('aria-expanded')).toBe('false');
    expect(rowOf('"odd key"')).toBeUndefined();
    await click(find('json-row-toggle', second));
    expect(find('json-link', rowOf('"link"')).href).toBe('https://example.com/second');
    expect(find('json-swatch', rowOf('"colour"'))).not.toBeNull();
    expect(find('json-value', rowOf('"done"')).className).toContain('boolean');
    expect(find('json-value', rowOf('"odd key"')).className).toContain('null');
    expect(find('json-value', rowOf('"generated"')).title).toMatch(/2024/);
  });

  it('collapse all, expand all and expand to a level', async () => {
    await load(JSON.stringify(SAMPLE));
    await click(find('json-collapse-all'));
    expect(rows().map(rowText)).toEqual(['{2 keys', '"data": {…}2 keys,', '"meta": {…}1 key']);
    const level = find('json-level');
    level.value = '2';
    level.dispatchEvent(new Event('change'));
    await settle();
    expect(rows().map(rowText)).toEqual(['{2 keys', '"data": {2 keys', '"items": […]3 items,', '"total": 3', '"meta": {1 key', '"generated": "2024-05-01T10:00:00Z"']);
    await click(find('json-expand-all'));
    expect(rowOf('"b"') || rowOf('1"b"')).toBeTruthy();
  });

  it('a long string is cut, and shown whole on asking', async () => {
    const long = 'x'.repeat(1000);
    await load(JSON.stringify({ long }));
    const row = rowOf('"long"');
    expect(rowText(row)).toContain('…');
    await click(find('json-long-toggle', row));
    expect(rowText(rowOf('"long"'))).toContain(long);
  });

  it('a hundred thousand items: only the rows in view are drawn, and the rest come a step at a time', async () => {
    const big = Array.from({ length: 100_050 }, (_, i) => ({ i }));
    await load(JSON.stringify(big));
    expect(rowText(rows()[0])).toBe('[100,050 items');
    expect(findAll('json-row').length).toBeLessThan(120);
    expect(rows()[1].getAttribute('aria-expanded')).toBe('false');
    await keyDown('End');
    expect(focused().dataset.testid).toBe('json-row-more');
    expect(find('json-show-more').textContent).toBe('Show 50 more items');
    await keyDown('Enter');
    await keyDown('End');
    expect(rowText(focused())).toBe('100049{…}1 key');
  });
});

describe('keyboard', () => {
  it('moves, folds and unfolds like a tree view', async () => {
    await load(JSON.stringify(SAMPLE));
    await keyDown('ArrowDown');
    expect(rowText(focused())).toBe('"data": {2 keys');
    expect(find('json-crumb') && findAll('json-crumb').map((crumb) => crumb.textContent)).toEqual(['$', 'data']);
    await keyDown('ArrowLeft');
    expect(focused().getAttribute('aria-expanded')).toBe('false');
    await keyDown('ArrowLeft');
    expect(rowText(focused())).toBe('{2 keys');
    await keyDown('ArrowDown');
    await keyDown('ArrowRight');
    expect(focused().getAttribute('aria-expanded')).toBe('true');
    await keyDown('ArrowRight');
    expect(rowText(focused())).toBe('"items": [3 items');
    await keyDown('Enter');
    expect(focused().getAttribute('aria-expanded')).toBe('false');
    await keyDown(' ');
    expect(focused().getAttribute('aria-expanded')).toBe('true');
    await keyDown('End');
    expect(rowText(focused())).toBe('"generated": "2024-05-01T10:00:00Z"');
    await keyDown('Home');
    expect(rowText(focused())).toBe('{2 keys');
    expect([...find('json-tree').querySelectorAll('[tabindex="0"]')]).toEqual([focused()]);
  });

  it('* unfolds the row’s siblings, and typing jumps to a key', async () => {
    await load(JSON.stringify(SAMPLE));
    await click(find('json-collapse-all'));
    rows()[0].focus();
    await keyDown('ArrowRight');
    await keyDown('ArrowRight');
    await keyDown('*');
    expect(rowOf('"generated"')).toBeTruthy();
    expect(rowOf('"items"')).toBeTruthy();
    await keyDown('m');
    expect(rowText(focused())).toBe('"meta": {1 key');
  });

  it('Ctrl+C copies the value in focus; Ctrl+F goes to the search, Esc clears it and comes back', async () => {
    await load(JSON.stringify(SAMPLE));
    await keyDown('ArrowDown');
    await keyDown('ArrowDown');
    await keyDown('ArrowDown');
    await keyDown('ArrowDown');
    expect(rowText(focused())).toBe('"id": 1,');
    await keyDown('c', { ctrlKey: true });
    expect(copied()).toEqual(['1']);
    expect(find('json-toast').textContent).toBe('Copied');
    const event = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(focused()).toBe(find('json-search-input'));
    find('json-search-input').value = 'x';
    await keyDown('Escape');
    expect(find('json-search-input').value).toBe('');
    await keyDown('Escape');
    expect(rowText(focused())).toBe('"id": 1,');
  });

  it('the view tabs move with the arrow keys', async () => {
    await load('{"a":[1,2]}');
    find('json-tab-tree').focus();
    await keyDown('ArrowRight');
    expect(focused()).toBe(find('json-tab-raw'));
    expect(find('json-raw').hidden).toBe(false);
    expect(find('json-raw').textContent).toBe('{"a":[1,2]}');
    await keyDown('ArrowRight');
    expect(find('json-pretty').textContent).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(find('json-tree-scroller').hidden).toBe(true);
  });
});

describe('search', () => {
  const searchFor = async (value) => {
    const input = find('json-search-input');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle(200);
  };

  it('finds keys and values, marks them, counts them and steps through them', async () => {
    await load(JSON.stringify(SAMPLE));
    await click(find('json-collapse-all'));
    await searchFor('name');
    expect(find('json-match-count').textContent).toBe('1 of 3');
    expect(rowOf('"name": "First"')).toBeTruthy(); // (the way to it unfolded)
    expect(findAll('json-mark').map((mark) => mark.textContent)).toEqual(['name']); // (the other matches are folded away)
    const input = find('json-search-input');
    await keyDown('Enter', {}, input);
    expect(find('json-match-count').textContent).toBe('2 of 3');
    expect(rowOf('"name": "Second"').className).toContain('current');
    await keyDown('Enter', { shiftKey: true }, input);
    await keyDown('ArrowUp', {}, input);
    expect(find('json-match-count').textContent).toBe('3 of 3');
    await searchFor('nothing like it');
    expect(find('json-match-count').textContent).toBe('No matches');
  });

  it('“Show only matches” leaves out the rows without one', async () => {
    await load(JSON.stringify(SAMPLE));
    await searchFor('second');
    await click(find('json-search-filter'));
    expect(rows().map(rowText)).toEqual(['{2 keys', '"data": {2 keys', '"items": [3 items', '1{5 keys', '"name": "Second",', '"link": "https://example.com/second",']);
    await click(find('json-search-filter'));
    expect(rowOf('"total"')).toBeTruthy();
  });

  it('a new search stops the one before it', async () => {
    await load(JSON.stringify(Array.from({ length: 50_000 }, (_, i) => ({ word: `w${i}` }))));
    const input = find('json-search-input');
    input.value = 'w';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(110);
    await searchFor('w49999');
    expect(find('json-match-count').textContent).toBe('1 of 1');
  }, 60_000); // (quick alone; a full run's load slows it a lot)
});

describe('copying paths and values', () => {
  it('the footer copies the path in focus as JavaScript, JSONPath and jq', async () => {
    await load(JSON.stringify(SAMPLE));
    rowOf('"odd key"').focus();
    await settle();
    await click(find('json-copy-path-js'));
    await click(find('json-copy-path-jsonpath'));
    await click(find('json-copy-path-jq'));
    expect(copied()).toEqual(['data.items[1]["odd key"]', '$.data.items[1][\'odd key\']', '.data.items[1]."odd key"']);
    expect(findAll('json-crumb').map((crumb) => crumb.textContent)).toEqual(['$', 'data', 'items', '[1]', 'odd key']);
  });

  it('the row menu (Shift+F10) copies the value, the key and the paths, and is gone with Esc', async () => {
    await load(JSON.stringify(SAMPLE));
    rowOf('"tags"').focus();
    await keyDown('F10', { shiftKey: true });
    const menu = find('json-menu');
    expect(menu.hidden).toBe(false);
    expect(focused()).toBe(find('json-menu-value'));
    expect(findAll('json-menu-value').length + findAll('json-menu-key').length + findAll('json-menu-js').length).toBe(3);
    await keyDown('ArrowDown');
    expect(focused()).toBe(find('json-menu-key'));
    await click(find('json-menu-key'));
    expect(copied()).toEqual(['tags']);
    expect(menu.hidden).toBe(true);
    expect(rowText(focused())).toBe('"tags": [2 items');
    await keyDown('ContextMenu');
    await click(find('json-menu-value'));
    expect(copied()[1]).toBe('[\n  "a",\n  "b"\n]');
    await keyDown('ContextMenu');
    await keyDown('Escape');
    expect(menu.hidden).toBe(true);
  });

  it('Copy copies the whole JSON formatted; Save downloads the text as it came', async () => {
    const text = '{"a":[1,2]}';
    await load(text);
    await click(find('json-copy'));
    expect(copied()).toEqual(['{\n  "a": [\n    1,\n    2\n  ]\n}']);
    URL.createObjectURL = vi.fn(() => 'blob:saved'); // (jsdom has none)
    URL.revokeObjectURL = vi.fn();
    onTestFinished(() => { delete URL.createObjectURL; delete URL.revokeObjectURL; });
    const names = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { names.push([this.download, this.href]); });
    await click(find('json-save'));
    expect(names).toEqual([['response.json', 'blob:saved']]); // (the address has no file name)
    const [blob] = URL.createObjectURL.mock.calls[0];
    expect([blob.size, blob.type]).toEqual([text.length, 'application/json']);
  });
});

it('invalid JSON: the text, with what is wrong said and marked; only Raw can be chosen', async () => {
  await load('{\n  "a": 1,\n  "b": x\n}');
  expect(find('json-raw')).toBeNull();
  expect(find('json-error').hidden).toBe(false);
  expect(find('json-error-detail').textContent).toBe('Unexpected “x” at line 3, column 8');
  expect(find('json-error-mark').textContent).toBe('x');
  expect(find('json-error-text').textContent).toBe('{\n  "a": 1,\n  "b": x\n}');
  expect(find('json-tab-tree').getAttribute('aria-disabled')).toBe('true');
  host().remove(); delete window.__tabazingJsonViewer;
  await load('{"a": [1, 2');
  expect(find('json-error-detail').textContent).toBe('The text ends too soon, at line 1, column 12');
});
