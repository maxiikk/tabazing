import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';
import { getRequestRules, saveRequestRule } from '../utils/request-rules.js';

// The Request rules page: request-rules.js runs at import (top-level await) against its own markup, the rules read from
// storage, the background (status, validate, throttle…) answered by a stand-in here. Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/request-rules.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id, root = document) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
const rows = () => allByTestId('request-rules-row');
const names = () => rows().map((row) => byTestId('request-rules-row-name', row).textContent);
const key = (target, name, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const type = (testid, value) => { const input = byTestId(testid); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
const shown = (testid) => !byTestId(testid).hidden;
const submit = async () => { byTestId('request-rules-editor-form').dispatchEvent(new Event('submit', { cancelable: true })); await flush(); };

let status, asked, validation;
async function open(query = '') {
  document.body.innerHTML = BODY;
  history.replaceState(null, '', `/markup/request-rules.html${query}`);
  chrome._clearListeners();
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.type !== MESSAGE.REQUEST_RULES) return undefined;
    asked.push(message);
    if (message.action === 'status') return { ...status };
    if (message.action === 'validate') return validation;
    if (message.action === 'throttle') return { ok: true, settings: { preset: 'fast-3g', offline: false, latency: 563, download: 1440, upload: 675, cache: false, cpu: 1 } };
    return { ok: true };
  });
  vi.resetModules();
  await import('../request-rules.js');
  await flush();
}
async function seedRules() {
  await saveRequestRule({ id: 'aaa', name: 'Analytics', filter: '||analytics.example^' }, { index: 9 });
  await saveRequestRule({ id: 'bbb', name: 'Local app', action: 'redirect', filter: '||cdn.example.com/app.*.js', redirect: 'http://localhost:5173/app.js', types: ['script'] }, { index: 9 });
  await saveRequestRule({ id: 'ccc', name: 'CORS', action: 'headers', filter: '||api.example^', headers: [{ target: 'response', header: 'Access-Control-Allow-Origin', value: '*' }] }, { index: 9 });
}

beforeEach(() => {
  status = { errors: {}, hits: {}, throttled: {}, available: true, permission: false };
  validation = { problems: [], message: '' };
  asked = [];
  if (!globalThis.CSS) globalThis.CSS = {};
  if (!CSS.escape) CSS.escape = (value) => String(value).replace(/["\\]/g, '\\$&');
});
afterEach(() => { vi.useRealTimers(); });

describe('the list', () => {
  it('every rule in its order, with what it does (addresses left to right), its matches and what the browser refused', async () => {
    await seedRules();
    status.hits = { aaa: { count: 3, last: Date.now() } };
    status.errors = { ccc: 'is too complex.' };
    await open();
    expect(names()).toEqual(['Analytics', 'Local app', 'CORS']);
    const [analytics, local, cors] = rows();
    expect(byTestId('request-rules-badge-hits', analytics).textContent).toBe('3 matches');
    expect(byTestId('request-rules-row-filter', local).dir).toBe('ltr');
    expect(byTestId('request-rules-row-redirect', local).textContent).toBe('http://localhost:5173/app.js');
    expect(byTestId('request-rules-badge-failed', cors)).toBeTruthy();
    expect(byTestId('request-rules-row-error-text', cors).textContent).toBe('Chrome refused this rule: is too complex.');
    expect(byTestId('request-rules-count').textContent).toBe('3 rules');
  });
  it('searched by name, address or header', async () => {
    await seedRules();
    await open();
    type('request-rules-search', 'access-control');
    expect(names()).toEqual(['CORS']);
    type('request-rules-search', 'nothing like it');
    expect(shown('request-rules-empty')).toBe(true);
  });
  it('Pause all: one switch; the note says so and Resume turns them back on', async () => {
    await seedRules();
    await open();
    const pause = byTestId('request-rules-pause');
    pause.checked = true;
    pause.dispatchEvent(new Event('change'));
    await flush();
    expect((await getRequestRules()).paused).toBe(true);
    expect(shown('request-rules-paused')).toBe(true);
    byTestId('request-rules-resume').click();
    await flush();
    expect((await getRequestRules()).paused).toBe(false);
    expect(shown('request-rules-paused')).toBe(false);
  });
  it('keys: arrows go through the rules, Space turns one off, Alt+↓ moves it, Delete deletes it (Undo puts it back)', async () => {
    await seedRules();
    await open();
    rows()[0].focus();
    key(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    key(rows()[1], ' ');
    await flush();
    expect((await getRequestRules()).rules.find((rule) => rule.id === 'bbb').enabled).toBe(false);
    key(document.activeElement, 'ArrowDown', { altKey: true });
    await flush();
    expect(names()).toEqual(['Analytics', 'CORS', 'Local app']);
    expect(document.activeElement).toBe(rows()[2]);
    key(rows()[2], 'Delete');
    await flush();
    expect(names()).toEqual(['Analytics', 'CORS']);
    byTestId('request-rules-toast-undo').click();
    await flush();
    expect(names()).toEqual(['Analytics', 'CORS', 'Local app']);
  });
});

describe('the dialog', () => {
  it('moves by its grip: the arrows move it (kept for next time), Home puts it back', async () => {
    await open();
    byTestId('request-rules-new').click();
    const editor = byTestId('request-rules-editor'), grip = byTestId('request-rules-editor-grip');
    expect(byTestId('request-rules-editor-head').contains(grip)).toBe(true);
    expect(grip.getAttribute('aria-label')).toBe('Move');
    editor.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 300, right: 500, bottom: 350, x: 100, y: 50 });
    key(grip, 'ArrowRight', { shiftKey: true });
    expect([editor.style.left, editor.style.top]).toEqual(['150px', '50px']);
    await flush();
    expect((await chrome.storage.local.get('popupPositions')).popupPositions['request-rules-editor']).toMatchObject({ y: 50, edgeY: 'top' });
    key(grip, 'Home');
    expect(editor.style.left).toBe('');
    await flush();
    expect((await chrome.storage.local.get('popupPositions')).popupPositions['request-rules-editor']).toBeUndefined();
  });
  it('a new redirect, checked by the browser, saved on top; Esc closes it', async () => {
    await seedRules();
    await open();
    byTestId('request-rules-new').click();
    expect(byTestId('request-rules-editor').hasAttribute('open')).toBe(true);
    byTestId('request-rules-action-redirect').click();
    expect(shown('request-rules-redirect-box')).toBe(true);
    byTestId('request-rules-localhost-example').click();
    await submit();
    expect(asked.find((message) => message.action === 'validate').rule).toMatchObject({ action: 'redirect', filter: '||cdn.example.com/app.*.js', redirect: 'http://localhost:5173/app.js', types: ['script'] });
    expect(byTestId('request-rules-editor').hasAttribute('open')).toBe(false);
    expect(rows()).toHaveLength(4);
    expect((await getRequestRules()).rules[0]).toMatchObject({ action: 'redirect', redirect: 'http://localhost:5173/app.js' });
    byTestId('request-rules-edit', rows()[0]).click();
    expect(byTestId('request-rules-editor').hasAttribute('open')).toBe(true);
    key(byTestId('request-rules-name'), 'Escape');
    expect(byTestId('request-rules-editor').hasAttribute('open')).toBe(false);
  });
  it('what is wrong said next to its field, before asking the browser; what the browser refused said in its words', async () => {
    await open();
    byTestId('request-rules-new').click();
    await submit();
    expect(shown('request-rules-filter-problem')).toBe(true);
    expect(byTestId('request-rules-filter-problem').textContent).toBe('Say which addresses it applies to.');
    expect(asked.some((message) => message.action === 'validate')).toBe(false);
    validation = { problems: [{ field: 'browser', problem: 'browser' }], message: 'is too complex.' };
    type('request-rules-filter', '||ads.example^');
    await submit();
    expect(byTestId('request-rules-browser-problem').textContent).toBe('Chrome refused this rule: is too complex.');
    expect((await getRequestRules()).rules).toEqual([]);
  });
  it('header rules: a preset adds its headers', async () => {
    await open();
    byTestId('request-rules-new').click();
    byTestId('request-rules-action-headers').click();
    allByTestId('request-rules-header-preset').find((button) => button.dataset.preset === 'cors').click();
    type('request-rules-filter', '||api.example^');
    await submit();
    const [rule] = (await getRequestRules()).rules;
    expect(rule.headers.map((header) => header.header)).toEqual(['Access-Control-Allow-Origin', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers', 'Access-Control-Expose-Headers']);
  });
  it('the arrows: a choice of one moves and chooses (round from the last), on/off chips only move; each group one Tab stop', async () => {
    await open();
    byTestId('request-rules-new').click();
    const actions = [...byTestId('request-rules-actions').querySelectorAll('[role="radio"]')];
    const checked = () => actions.find((button) => button.getAttribute('aria-checked') === 'true');
    expect(actions.filter((button) => button.tabIndex === 0)).toEqual([checked()]);
    checked().focus();
    key(document.activeElement, 'End');
    expect(document.activeElement).toBe(actions.at(-1));
    expect(checked()).toBe(actions.at(-1));
    key(document.activeElement, 'ArrowRight');
    expect(checked()).toBe(actions[0]);
    expect(document.activeElement).toBe(actions[0]);
    key(document.activeElement, 'ArrowDown', { altKey: true }); // (not the group’s)
    expect(checked()).toBe(actions[0]);
    const types = allByTestId('request-rules-type');
    expect(types.filter((button) => button.tabIndex === 0)).toEqual([types[0]]);
    types[0].focus();
    key(types[0], 'ArrowRight');
    expect(document.activeElement).toBe(types[1]);
    expect(types[1].getAttribute('aria-pressed')).toBe('false');
    await flush();
    expect(types.filter((button) => button.tabIndex === 0)).toEqual([types[1]]);
  });
});

describe('Test a URL', () => {
  it('which rule would apply, where a redirect sends it, the header rules; paused, none', async () => {
    await seedRules();
    await open();
    type('request-rules-test-url', 'https://analytics.example/a.js');
    expect(byTestId('request-rules-test-outcome-text').textContent).toBe('Blocked by “Analytics”');
    type('request-rules-test-url', 'https://cdn.example.com/app.12ab.js');
    expect(byTestId('request-rules-test-target').textContent).toBe('http://localhost:5173/app.js');
    type('request-rules-test-url', 'https://api.example/v1');
    expect(byTestId('request-rules-test-headers-text').textContent).toBe('Its headers are changed by CORS');
    type('request-rules-test-url', 'https://elsewhere.example/');
    expect(byTestId('request-rules-test-none')).toBeTruthy();
    const pause = byTestId('request-rules-pause');
    pause.checked = true;
    pause.dispatchEvent(new Event('change'));
    await flush();
    expect(byTestId('request-rules-test-paused')).toBeTruthy();
  });
});

describe('opened for a tab', () => {
  let tab;
  beforeEach(() => {
    tab = chrome._addTab({ url: 'https://shop.example/cart', title: 'Cart' });
    chrome.scripting.executeScript.mockResolvedValue([{ result: ['https://shop.example/cart', [['https://cdn.example/broken.js', 'script'], ['https://shop.example/logo.png', 'img']]] }]);
  });
  it('its recent requests, each a click from a rule blocking it in this tab', async () => {
    await open(`?tab=${tab.id}`);
    expect(shown('request-rules-tab-panel')).toBe(true);
    const items = allByTestId('request-rules-recent-item');
    expect(items.map((item) => item.dataset.url)).toEqual(['https://shop.example/logo.png', 'https://cdn.example/broken.js']);
    byTestId('request-rules-recent-block', items[1]).click();
    expect(byTestId('request-rules-filter').value).toBe('||cdn.example/broken.js^');
    expect(byTestId('request-rules-name').value).toBe('Block broken.js');
    expect(byTestId(`request-rules-scope-${tab.id}`).getAttribute('aria-checked')).toBe('true');
    await submit();
    expect((await getRequestRules()).rules[0]).toMatchObject({ filter: '||cdn.example/broken.js^', types: ['script'], tabId: tab.id });
  });
  it('?block=: the dialog opens with a rule that blocks it', async () => {
    await open(`?tab=${tab.id}&block=${encodeURIComponent('https://cdn.example/x/app.js?v=2')}`);
    expect(byTestId('request-rules-editor').hasAttribute('open')).toBe(true);
    expect(byTestId('request-rules-filter').value).toBe('||cdn.example/x/app.js^');
  });
  it('throttled: the permission asked for from the click, then the tab throttled and shown; Stop turns it off', async () => {
    await open(`?tab=${tab.id}`);
    byTestId('request-rules-throttle-preset-fast-3g').click();
    byTestId('request-rules-throttle-start').click();
    await flush();
    expect(chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['debugger'] });
    expect(asked.find((message) => message.action === 'throttle')).toMatchObject({ tabId: tab.id, settings: { preset: 'fast-3g' } });
    expect(byTestId('request-rules-throttle-state').textContent).toBe('Throttled: Fast 3G');
    byTestId('request-rules-throttle-stop').click();
    await flush();
    expect(asked.some((message) => message.action === 'unthrottle' && message.tabId === tab.id)).toBe(true);
    expect(shown('request-rules-throttle-state')).toBe(false);
  });
  it('the permission refused: not throttled; where throttling isn’t possible (Firefox) a note instead', async () => {
    chrome.permissions.request.mockResolvedValueOnce(false);
    await open(`?tab=${tab.id}`);
    byTestId('request-rules-throttle-start').click();
    await flush();
    expect(asked.some((message) => message.action === 'throttle')).toBe(false);
    status.available = false;
    await open(`?tab=${tab.id}`);
    expect(shown('request-rules-throttle-unavailable')).toBe(true);
    expect(shown('request-rules-throttle-form')).toBe(false);
  });
});
