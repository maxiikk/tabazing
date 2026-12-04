// Drawing in real Chrome: Ctrl+Alt+A opens the Draw toolbar (draw.js, injected by the background) and the page is a drawing
// layer: a pen stroke and rectangles drawn, one moved until it snaps to the other's edge (guides showing meanwhile). They are
// kept for the page and come back exactly where they were when it loads again; as the window narrows they stay on the page
// (never making it scroll sideways), and go back where they were as it widens. The drawing is in a closed shadow root, read
// here through the DevTools protocol.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 8000) => expect.poll(check, { timeout, interval: 100 });
beforeAll(async () => {
  server = await startServers();
  server.serve('/draw', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Drawing page</title>
<body style="margin:0;font:16px system-ui;background:#fff">
<section style="height:900px;background:#f4f6fb;padding:40px">Something to draw on</section>
</body>`), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await sleep(800);
  await extension.run(() => chrome.storage.local.get(null).then((all) => chrome.storage.local.remove(Object.keys(all).filter((key) => key === 'drawings' || /^dwi?:/.test(key)))));
});

async function openPage() {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1000, height: 700 });
  await page.goto(server.main + '/draw');
  return scenario.ready(page);
}
// `read` run on each of the drawing's elements of that test id (inside its closed shadow root).
async function eachInDrawing(page, testid, read) {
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
const boxes = (page) => eachInDrawing(page, 'draw-object', function () {
  const box = this.getBoundingClientRect();
  return { kind: this.dataset.kind, left: Math.round(box.left), top: Math.round(box.top + scrollY), right: Math.round(box.right), bottom: Math.round(box.bottom + scrollY) };
});
const count = () => extension.run(() => chrome.storage.local.get('drawings').then(({ drawings }) => Object.values(drawings || {}).reduce((total, page) => total + page.count, 0)));
async function drag(page, from, to, steps = 8) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
  await page.mouse.up();
}

it('Ctrl+Alt+A: draws a stroke and rectangles, snaps a moved one to the other’s edge; kept, and exactly there when the page loads again', async () => {
  const page = await openPage();
  await page.mouse.click(500, 650); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await poll(() => eachInDrawing(page, 'draw-tool-pen', function () { return this.getAttribute('aria-pressed'); })).toEqual(['true']);
  await drag(page, [350, 300], [510, 360], 12);
  await page.keyboard.press('KeyR');
  await drag(page, [450, 150], [610, 250]);
  await drag(page, [750, 400], [850, 480]);
  await poll(async () => (await boxes(page)).map((box) => box.kind)).toEqual(['pen', 'rect', 'rect']);
  await page.keyboard.press('KeyV');
  // The second rectangle, by its edge, until its left edge is 3 pixels right of the first one's: it snaps there.
  await page.mouse.move(750, 440);
  await page.mouse.down();
  await page.mouse.move(600, 440, { steps: 4 });
  await page.mouse.move(453, 440, { steps: 6 });
  await poll(async () => (await eachInDrawing(page, 'draw-guide', function () { return this.dataset.kind; })).length > 0).toBe(true);
  await page.mouse.up();
  await poll(async () => (await eachInDrawing(page, 'draw-guide', () => 1)).length).toBe(0);
  const [, first, second] = await boxes(page);
  expect(second.left).toBe(first.left);
  await poll(count).toBe(3);
  await sleep(600);
  const before = await boxes(page);
  await page.reload();
  await poll(() => boxes(page)).toEqual(before);
  expect(await eachInDrawing(page, 'draw-toolbar', () => 1)).toEqual([]); // (shown, not drawing: the page’s clicks are its own)
});

it('as the window narrows the drawings stay on the page, which never grows for them; back where they were as it widens', async () => {
  const page = await openPage();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.mouse.click(500, 650);
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await poll(() => eachInDrawing(page, 'draw-tool-pen', function () { return this.getAttribute('aria-pressed'); })).toEqual(['true']);
  await page.keyboard.press('KeyR');
  await drag(page, [780, 200], [960, 320]);
  await page.keyboard.press('Escape');
  await poll(count).toBe(1);
  await sleep(600);
  const [box] = await boxes(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  await page.setViewport({ width: 600, height: 700 });
  await poll(async () => (await boxes(page))[0].right <= 600).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(600);
  await page.setViewport({ width: 1000, height: 700 });
  await poll(async () => (await boxes(page))[0]).toEqual(box);
});
