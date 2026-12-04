// The JSON viewer in real Chrome: a JSON response (served here, as an API's would be) is shown as a tree, over the page's
// own text, even under a CSP that allows nothing; it works from the keyboard, and a big document (100,000 items, about
// 20 MB) opens quickly and keeps the page responsive while it is searched. Its parts are in a closed shadow root, read here
// through the DevTools protocol.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 10_000) => expect.poll(check, { timeout, interval: 100 });
const SAMPLE = `${JSON.stringify({ data: { items: [{ id: 1, name: 'First', tags: ['a', 'b'] }, { id: 2, name: 'Second', link: 'https://example.com/' }], total: 2 } }).slice(0, -1)},"big":12345678901234567890}`;
const BIG = JSON.stringify(Array.from({ length: 100_000 }, (_, i) => ({
  id: i, name: `item-${i}`, active: i % 3 === 0, score: i / 7, tags: ['alpha', 'beta', 'gamma'], text: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod.'.repeat(2),
  nested: { created: '2024-05-01T10:00:00Z', url: `https://example.com/items/${i}`, colour: '#3b82f6' },
})));

beforeAll(async () => {
  server = await startServers();
  server.serve('/api/sample.json', Buffer.from(SAMPLE), 'application/json; charset=utf-8');
  server.serve('/api/strict', Buffer.from('{"locked": true, "list": [1, 2, 3]}'), 'application/problem+json', { 'content-security-policy': "default-src 'none'; style-src 'none'" });
  server.serve('/api/text', Buffer.from('[{"plain": "text"}]'), 'text/plain; charset=utf-8');
  server.serve('/api/broken', Buffer.from('{\n  "a": 1,\n  "b": nope\n}'), 'application/json');
  server.serve('/api/big', Buffer.from(BIG), 'application/json');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => { while (pages.length) await pages.pop().close().catch(() => {}); });

async function open(path) {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1100, height: 760 });
  await page.goto(server.main + path);
  await page.bringToFront();
  return page;
}
// `read` run on each of the viewer's elements of that test id (inside its closed shadow root), in order.
async function inViewer(page, testid, read = function () { return this.textContent; }) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const found = [];
    const walk = (node) => {
      const attributes = node.attributes || [];
      for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === 'data-testid' && attributes[i + 1] === testid) found.push(node.backendNodeId);
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child);
    };
    walk(root);
    const out = [];
    for (const backendNodeId of found) {
      const { object } = await session.send('DOM.resolveNode', { backendNodeId });
      const { result } = await session.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: read.toString(), returnByValue: true });
      out.push(result.value);
    }
    return out;
  } finally { await session.detach().catch(() => {}); }
}
const shown = (page) => inViewer(page, 'json-viewer', function () { return this.getBoundingClientRect().height > 0; }).then((list) => list[0] === true);
// The text of the row in focus (without its buttons).
const focusedRow = (page) => inViewer(page, 'json-tree', function () {
  const row = this.getRootNode().activeElement;
  return row && row.dataset.testid === 'json-row' ? [...row.children].filter((child) => child.dataset.testid !== 'json-row-actions').map((child) => child.textContent).join('') : null;
}).then((list) => list[0]);

it('takes over a JSON response: the tree, styled, its first row in focus; the page’s own text kept (hidden)', async () => {
  const page = await open('/api/sample.json');
  await poll(() => shown(page)).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.body).display)).toBe('none');
  expect(await page.evaluate(() => document.querySelector('pre').textContent)).toContain('"First"');
  expect(await inViewer(page, 'json-info')).toEqual([expect.stringMatching(/ · 2 keys$/)]);
  expect((await inViewer(page, 'json-value', function () { return this.textContent; }))).toContain('12345678901234567890');
  expect(await inViewer(page, 'json-viewer', function () { return getComputedStyle(this).display; })).toEqual(['flex']);
  await poll(() => focusedRow(page)).toBe('{2 keys');
});

it('the keyboard: arrows move and fold, Ctrl+F searches, Enter steps through the matches', async () => {
  const page = await open('/api/sample.json');
  await poll(() => focusedRow(page)).toBe('{2 keys');
  await page.keyboard.press('ArrowDown');
  expect(await focusedRow(page)).toBe('"data": {2 keys');
  await page.keyboard.press('ArrowLeft');
  expect(await inViewer(page, 'json-row', function () { return this.getAttribute('aria-expanded'); })).toContain('false');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect(await focusedRow(page)).toBe('"items": [2 items');
  await page.keyboard.press('End');
  expect(await focusedRow(page)).toBe('"big": 12345678901234567890');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyF');
  await page.keyboard.up('Control');
  await page.keyboard.type('name');
  await poll(() => inViewer(page, 'json-match-count')).toEqual(['1 of 2']);
  await page.keyboard.press('Enter');
  await poll(() => inViewer(page, 'json-match-count')).toEqual(['2 of 2']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await focusedRow(page)).toBe('"name": "Second",');
});

it('under a CSP that allows nothing, a +json type, and plain text that is JSON: taken over and styled all the same', async () => {
  for (const path of ['/api/strict', '/api/text']) {
    const page = await open(path);
    await poll(() => shown(page)).toBe(true);
    expect(await inViewer(page, 'json-viewer', function () { return getComputedStyle(this).display; })).toEqual(['flex']);
  }
});

it('invalid JSON: its text, with what is wrong said and marked', async () => {
  const page = await open('/api/broken');
  await poll(() => shown(page)).toBe(true);
  expect(await inViewer(page, 'json-error-detail')).toEqual(['Unexpected “nope” at line 3, column 8']);
  expect(await inViewer(page, 'json-error-mark')).toEqual(['nope']);
});

it('a big document (100,000 items) opens quickly, scrolls through its rows, and stays responsive while it is searched', async () => {
  expect(BIG.length).toBeGreaterThan(20_000_000);
  const started = Date.now();
  const page = await open('/api/big');
  await poll(() => shown(page), 30_000).toBe(true);
  const opened = Date.now() - started;
  expect(opened).toBeLessThan(15_000);
  expect((await inViewer(page, 'json-row')).length).toBeLessThan(150); // (only the rows in view are drawn)
  await poll(() => focusedRow(page)).toBe('[100,000 items');
  const moving = Date.now();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  expect(Date.now() - moving).toBeLessThan(3000);
  expect(await focusedRow(page)).toBe('99999{…}7 keys');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyF');
  await page.keyboard.up('Control');
  await page.keyboard.type('item-99999');
  // While it searches, the page answers within a frame or so.
  const delays = [];
  for (let i = 0; i < 15; i++) {
    const asked = performance.now();
    await page.evaluate(() => 1);
    delays.push(performance.now() - asked);
    await sleep(50);
  }
  expect(Math.max(...delays)).toBeLessThan(250);
  await poll(() => inViewer(page, 'json-match-count'), 30_000).toEqual(['1 of 1']);
  expect(await inViewer(page, 'json-row', function () { return this.classList.contains('current') ? this.textContent : null; }).then((list) => list.filter(Boolean))).toEqual([expect.stringContaining('"item-99999"')]);
}, 90_000);

it('Settings can turn it off: the response stays as the browser shows it', async () => {
  await extension.run(() => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, jsonViewer: false } })));
  try {
    const page = await open('/api/sample.json');
    await sleep(1500);
    expect(await shown(page)).toBe(false);
  } finally {
    await extension.run(() => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, jsonViewer: true } })));
  }
});
