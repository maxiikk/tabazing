// The Accessibility check in real Chrome: Ctrl+Alt+Y puts axe-core and the panel (accessibility.js) in a page built with
// known problems; they are listed by rule with a score and marked on the page, a decorative image left alone. The tab
// order view numbers what the keyboard reaches, flagging the positive tabindex and the steps that go back up or along a line.
// Esc closes it, taking everything off the page. The panel is in a closed shadow root, read here through the DevTools protocol.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, user-scalable=no"><title>Accessibility fixture</title></head>
<body style="font:16px system-ui;margin:0;padding:24px;background:#fff;color:#222">
<nav><a href="#a">Home</a> · <a href="#b">About</a></nav>
<h1>Shop</h1>
<h3>Skipped level</h3>
<img src="${PIXEL}" width="120" height="60" style="background:#ddd">
<img src="${PIXEL}" alt="" width="40" height="20">
<p><button style="width:40px;height:28px"></button></p>
<p><input id="email" value="no label"></p>
<p style="color:#bbb">Low contrast text that is hard to read</p>
<p><a href="#x" tabindex="3">Jumps first</a></p>
<div style="display:flex;flex-direction:row-reverse;gap:8px;justify-content:flex-end"><button>One</button><button>Two</button><button>Three</button></div>
</body></html>`;

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  server = await startServers();
  server.serve('/accessibility', Buffer.from(FIXTURE), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => { while (pages.length) await pages.pop().close().catch(() => {}); });

async function openPage() {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(server.main + '/accessibility');
  return scenario.ready(page);
}
async function shortcut(page) {
  await page.mouse.click(700, 700); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyY');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
}
// `read` run on each of the tool's elements of that test id (inside its closed shadow root).
async function eachInTool(page, testid, read) {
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
const groups = (page) => eachInTool(page, 'accessibility-group', function () { return [this.dataset.rule, this.dataset.severity, this.querySelector('[data-testid="accessibility-group-count"]').textContent]; });

it('Ctrl+Alt+Y: lists the page’s problems by rule with a score, marks them on the page; the tab order view numbers and flags; Esc closes', async () => {
  const page = await openPage();
  await shortcut(page);
  await poll(async () => (await eachInTool(page, 'accessibility-score-value', function () { return this.textContent; }))[0]).toMatch(/^\d+$/);
  const found = Object.fromEntries((await groups(page)).map(([rule, severity, count]) => [rule, { severity, count }]));
  expect(found).toMatchObject({
    'image-alt': { severity: 'error', count: '1' }, // (the decorative alt="" one left alone)
    'button-name': { severity: 'error', count: '1' },
    label: { severity: 'error', count: '1' },
    'color-contrast': { severity: 'error', count: '1' },
    'html-has-lang': { severity: 'error', count: '1' },
    'meta-viewport': { severity: 'warning' }, // (axe-core counts it a best practice)
    'heading-order': { severity: 'warning', count: '1' },
    tabindex: { severity: 'warning', count: '1' },
    'tab-order': { severity: 'warning', count: '3' },
    region: { severity: 'notice' },
  });
  const score = Number((await eachInTool(page, 'accessibility-score-value', function () { return this.textContent; }))[0]);
  expect(score).toBeGreaterThan(0);
  expect(score).toBeLessThan(90);
  const counts = await eachInTool(page, 'accessibility-count-error', function () { return this.textContent; });
  expect(counts).toEqual(['5']);
  // marked on the page, over the elements
  const marks = await eachInTool(page, 'accessibility-mark', function () { const box = this.getBoundingClientRect(); return { severity: this.dataset.severity, hidden: this.hidden, top: Math.round(box.top), height: Math.round(box.height) }; });
  const image = await page.evaluate(() => { const box = document.querySelector('img').getBoundingClientRect(); return { top: Math.round(box.top), height: Math.round(box.height) }; });
  expect(marks).toContainEqual({ severity: 'error', hidden: false, ...image });
  const contrast = await eachInTool(page, 'accessibility-contrast-ratio', function () { return this.textContent; });
  expect(contrast).toEqual([]); // (closed until the finding opens)

  await eachInTool(page, 'accessibility-tab-order', function () { this.click(); });
  await poll(async () => (await eachInTool(page, 'accessibility-order-badge', function () { return this.textContent; })).length).toBe(8);
  const badges = await eachInTool(page, 'accessibility-order-badge', function () { return { number: this.textContent, jump: this.classList.contains('jump'), hidden: this.hidden }; });
  expect(badges.map((badge) => badge.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  expect(badges.filter((badge) => badge.jump).map((badge) => badge.number)).toEqual(['1', '2', '7', '8']); // (tabindex="3" first, then up to Home; Two and Three go back along the line)
  expect(badges.every((badge) => !badge.hidden)).toBe(true);
  const first = await eachInTool(page, 'accessibility-order-badge', function () { const box = this.getBoundingClientRect(); return { left: Math.round(box.left), top: Math.round(box.top) }; });
  const jumpsFirst = await page.evaluate(() => { const box = document.querySelector('[tabindex="3"]').getBoundingClientRect(); return { left: Math.round(box.left), top: Math.round(box.top) }; });
  expect(Math.abs(first[0].left - jumpsFirst.left)).toBeLessThan(12);
  expect(Math.abs(first[0].top - jumpsFirst.top)).toBeLessThan(12);
  const lines = await eachInTool(page, 'accessibility-order-lines', function () { return [...this.querySelectorAll('path')].map((path) => path.getAttribute('d')); });
  expect(lines[0][0]).toMatch(/^M\d+ \d+L/);
  expect(lines[0][1].match(/M/g)).toHaveLength(3);

  await page.keyboard.press('Escape');
  await poll(async () => (await eachInTool(page, 'accessibility-host', () => 1)).length).toBe(0);
  expect(await page.evaluate(() => document.querySelector('windowful-accessibility'))).toBeNull();
}, 60_000);
