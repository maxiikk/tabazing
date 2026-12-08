// Drawing in real Chrome: Ctrl+Alt+A opens the Draw toolbar (draw.js, injected by the background) and the page is a drawing
// layer: a pen stroke and rectangles drawn, one moved until it snaps to the other's edge (guides showing meanwhile). They are
// kept for the page and come back exactly where they were when it loads again; as the window narrows they stay on the page
// (never making it scroll sideways), and go back where they were as it widens. A picture is cropped by its handles and turned
// by the round one, and comes back so, as the screen shows, and as the switcher's Drawings show it in small. A line turns by the
// round handle beside its middle. The drawing is in a closed shadow root, read here through the DevTools protocol.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor } from './helpers/scenario.js';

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
  await extension.run(() => chrome.storage.local.get(null).then((all) => chrome.storage.local.remove(Object.keys(all).filter((key) => key === 'drawings' || /^dw[itp]?:/.test(key)))));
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
// The test page's drawings: these objects and pictures, as a restore puts them.
async function seed(items, images = {}) {
  const given = [{ url: server.main + '/draw', title: 'Drawing page', items, images }];
  await scenario.control(() => {});
  // (as a string: the test runner would rewrite a dynamic import written in a function)
  expect(await scenario.controlPage.evaluate(`import(chrome.runtime.getURL('utils/drawings.js')).then((drawings) => drawings.mergeDrawings(${JSON.stringify(given)}))`))
    .toMatchObject({ added: 1 });
}
// Ctrl+Alt+A on the page: drawing, with the pen.
async function startDrawing(page) {
  await page.mouse.click(500, 650); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await poll(() => eachInDrawing(page, 'draw-tool-pen', function () { return this.getAttribute('aria-pressed'); })).toEqual(['true']);
}
async function drag(page, from, to, steps = 8) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
  await page.mouse.up();
}

it('Ctrl+Alt+A: draws a stroke and rectangles, snaps a moved one to the other’s edge; kept, and exactly there when the page loads again', async () => {
  const page = await openPage();
  await startDrawing(page);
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
  await startDrawing(page);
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

// What the screen shows at these points ({ x, y } in the viewport), as [red, green, blue].
async function colorsAt(page, points) {
  const shot = await page.screenshot({ encoding: 'base64' });
  return page.evaluate(async (data, points) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const scale = image.width / innerWidth;
    return points.map(({ x, y }) => [...context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)]);
  }, shot, points);
}
const near = (color, expected) => color.every((value, i) => Math.abs(value - expected[i]) <= 40);
const handleAt = async (page, testid, name) => (await eachInDrawing(page, testid, function () {
  const box = this.getBoundingClientRect();
  return { name: this.dataset.handle, x: box.left + box.width / 2, y: box.top + box.height / 2 };
})).find((handle) => handle.name === name);

it('a picture cropped by its handle (Enter) and turned by the round one (Shift: 15° steps, the angle shown): kept, and shown just so when the page loads again', async () => {
  const page = await openPage();
  // A picture 200 × 100: its left half red above green, its right half blue.
  const picture = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ff0000'; context.fillRect(0, 0, 100, 50);
    context.fillStyle = '#00ff00'; context.fillRect(0, 50, 100, 50);
    context.fillStyle = '#0000ff'; context.fillRect(100, 0, 100, 100);
    return canvas.toDataURL('image/png');
  });
  const item = { id: 'picture01', kind: 'image', image: 'image000001', x: 300, y: 200, width: 200, height: 100, opacity: 1, z: 0, viewportWidth: 1000, anchor: null, t: 1 };
  await seed([item], { [item.image]: picture });
  await page.reload();
  await poll(async () => (await boxes(page)).map((box) => box.kind)).toEqual(['image']);
  await startDrawing(page);
  await page.keyboard.press('KeyV');
  await page.mouse.click(400, 250);
  await poll(async () => (await eachInDrawing(page, 'draw-handle', function () { return this.dataset.handle; })).includes('rotate')).toBe(true);
  // Enter crops it: its right half dragged away, the part cut off dimmed meanwhile; Enter again keeps the rest.
  await page.keyboard.press('Enter');
  await poll(async () => (await eachInDrawing(page, 'draw-crop-veil', () => 1)).length).toBe(1);
  const east = await handleAt(page, 'draw-crop-handle', 'e');
  await drag(page, [east.x, east.y], [east.x - 100, east.y]);
  await page.keyboard.press('Enter');
  await poll(async () => (await eachInDrawing(page, 'draw-crop-veil', () => 1)).length).toBe(0);
  const stored = () => extension.run(() => chrome.storage.local.get(null).then((all) => Object.entries(all).find(([key]) => key.startsWith('dw:'))[1].items[0]));
  await poll(async () => (await stored()).crop).toEqual({ x: 0, y: 0, width: 0.5, height: 1 });
  // The round handle turned by a quarter, a little past it: with Shift it stops at 90°, which it shows as it turns.
  const turn = await handleAt(page, 'draw-handle', 'rotate');
  expect(await stored()).toMatchObject({ x: 300, y: 200, width: 100, height: 100 });
  const middle = { x: 350, y: 250 }; // (its middle: the page is not scrolled)
  await page.keyboard.down('Shift');
  await page.mouse.move(turn.x, turn.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 90, middle.y + 6, { steps: 10 });
  expect(await eachInDrawing(page, 'draw-angle-value', function () { return this.textContent; })).toEqual(['90°']);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await poll(async () => (await stored()).rotation).toBe(90);
  await sleep(600);
  await page.reload();
  await poll(async () => (await boxes(page)).length).toBe(1);
  await sleep(300);
  // Turned a quarter clockwise, the red top of what is left is on the right, its green bottom on the left; the blue was cut off.
  const [left, right, beyond] = await colorsAt(page, [{ x: middle.x - 25, y: middle.y }, { x: middle.x + 25, y: middle.y }, { x: middle.x, y: middle.y + 75 }]);
  expect(near(left, [0, 255, 0])).toBe(true);
  expect(near(right, [255, 0, 0])).toBe(true);
  expect(near(beyond, [0, 0, 255])).toBe(false);
  // The switcher's Drawings: the page's thumbnail shows the picture itself (in small), cropped and turned just so.
  const frame = await scenario.openSwitcher(page);
  // (a click the switcher takes for one too early, before it has seen itself shown long enough, is ignored: clicked again)
  expect(await waitFor(async () => frame.evaluate(() => {
    if (!document.querySelector('[data-testid="drawings-list"]')) document.querySelector('[data-testid="drawings-button"]').click();
    return !!document.querySelector('[data-testid="drawings-list"]');
  }), { interval: 250 })).toBe(true);
  const thumbnail = () => frame.evaluate(async () => {
    const image = document.querySelector('[data-testid="drawings-item-thumbnail"]');
    if (!image || !image.getAttribute('src')) return null;
    await image.decode();
    const svg = decodeURIComponent(image.getAttribute('src').replace('data:image/svg+xml;charset=utf-8,', ''));
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 100;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 160, 100);
    const at = (x, y) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
    // (the picture, 88 pixels square, in the middle: its red top turned to the right, its green bottom to the left)
    return { picture: /<image href="data:image\/(?:webp|jpeg|png);base64,/.test(svg), placeholder: svg.includes('data-picture='), left: at(58, 50), right: at(102, 50) };
  });
  await poll(async () => (await thumbnail())?.picture).toBe(true);
  await poll(async () => { const shown = await thumbnail(); return near(shown.left, [0, 255, 0]) && near(shown.right, [255, 0, 0]); }).toBe(true);
  expect((await thumbnail()).placeholder).toBe(false);
  expect(await extension.run(() => chrome.storage.local.get(null).then((all) => Object.keys(all).filter((key) => key.startsWith('dwp:'))))).toEqual(['dwp:image000001']);
});

it('a line turned by the round handle beside its middle (Shift: 15° steps, the angle shown): its ends kept where they turned to', async () => {
  const page = await openPage();
  await seed([{ id: 'line0001', kind: 'line', points: [300, 300, 500, 300], stroke: '#ef4444', strokeWidth: 4, opacity: 1, z: 0, viewportWidth: 1000, anchor: null, t: 1 }]);
  await page.reload();
  await poll(async () => (await boxes(page)).map((box) => box.kind)).toEqual(['line']);
  await startDrawing(page);
  await page.keyboard.press('KeyV');
  await page.mouse.click(400, 300);
  // (the handle is placed beside the line once it is drawn: until then it sits at the corner)
  await poll(async () => Math.round((await handleAt(page, 'draw-handle', 'rotate'))?.x ?? -1)).toBe(400);
  const turn = await handleAt(page, 'draw-handle', 'rotate');
  expect(turn.y).toBeLessThan(280); // (above its middle)
  await page.keyboard.down('Shift');
  await page.mouse.move(turn.x, turn.y);
  await page.mouse.down();
  await page.mouse.move(400 + 90, 300 + 6, { steps: 10 });
  expect(await eachInDrawing(page, 'draw-angle-value', function () { return this.textContent; })).toEqual(['90°']);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const stored = () => extension.run(() => chrome.storage.local.get(null).then((all) => Object.entries(all).find(([key]) => key.startsWith('dw:'))[1].items[0]));
  await poll(async () => (await stored()).points.map(Math.round)).toEqual([400, 200, 400, 400]);
  expect(await stored()).not.toHaveProperty('rotation');
  await sleep(600);
  await page.reload();
  await poll(async () => (await boxes(page)).length).toBe(1);
  const [line] = await boxes(page);
  expect(line.right - line.left).toBeLessThan(12);
  expect(line.bottom - line.top).toBeGreaterThan(195);
});
