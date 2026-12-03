// Sticky notes in real Chrome: Ctrl+Alt+P puts one on the page (sticky-notes.js, injected by the background), ready to write;
// what is written is kept for the page and comes back where it was when the page loads again. The note is stuck to the
// element under its corner: it moves with it when content comes in above, and stays on the page (never making it scroll
// sideways) when the window narrows. Its parts are in a closed shadow root, read here through the DevTools protocol.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario } from './helpers/scenario.js';

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 8000) => expect.poll(check, { timeout, interval: 100 });
beforeAll(async () => {
  server = await startServers();
  server.serve('/notes', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Notes page</title>
<body style="margin:0;font:16px system-ui;background:#fff">
<section id="target" style="height:420px;background:#eef">Target section text</section>
<p style="margin:20px">Below the section.</p>
</body>`), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => {
  while (pages.length) await pages.pop().close().catch(() => {});
  await sleep(800); // (what a closing page saves last, done before its notes are cleared)
  await extension.run(() => chrome.storage.local.remove('stickyNotes'));
});

async function openNotesPage() {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1000, height: 700 });
  await page.goto(server.main + '/notes');
  return scenario.ready(page);
}
// `read` run on each of the notes' elements of that test id (inside their closed shadow root).
async function eachInNotes(page, testid, read) {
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
const boxes = (page) => eachInNotes(page, 'sticky-note', function () { const box = this.getBoundingClientRect(); return { left: Math.round(box.left), top: Math.round(box.top + scrollY), right: Math.round(box.right), width: Math.round(box.width) }; });
const kept = () => extension.run(() => chrome.storage.local.get('stickyNotes').then(({ stickyNotes }) => Object.values(stickyNotes || {}).flatMap((page) => page.items.map((item) => item.text))));
async function addNote(page) {
  await page.mouse.click(500, 600); // (the page has the keyboard)
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyP');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await poll(async () => (await boxes(page)).length).toBe(1);
  await poll(() => eachInNotes(page, 'sticky-note', function () { return this.getAnimations().length; })).toEqual([0]); // (it pops in: measured once it is there)
  await poll(() => eachInNotes(page, 'sticky-note-text', function () { return this.getRootNode().activeElement === this; })).toEqual([true]);
}

it('Ctrl+Alt+P: a note at the page’s top end, ready to write; kept, and back in its place when the page loads again', async () => {
  const page = await openNotesPage();
  await addNote(page);
  const [box] = await boxes(page);
  expect(box.right).toBeLessThanOrEqual(1000 - 16);
  expect(box.top).toBeLessThan(80);
  await page.keyboard.type('Fix the footer');
  await poll(kept).toEqual(['Fix the footer']);
  await sleep(600); // (its anchor kept with it)
  await page.reload();
  await poll(() => eachInNotes(page, 'sticky-note-text', function () { return this.value; })).toEqual(['Fix the footer']);
  await poll(() => boxes(page)).toEqual([box]);
});

it('stays with the element it is on as content comes in above; on the page as the window narrows; the page never grows for it', async () => {
  const page = await openNotesPage();
  const before = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
  await addNote(page);
  await page.keyboard.type('Stuck here');
  await poll(kept).toEqual(['Stuck here']);
  await sleep(600);
  const [first] = await boxes(page);
  await page.evaluate(() => { const banner = document.createElement('div'); banner.style.height = '150px'; document.body.prepend(banner); });
  await poll(async () => (await boxes(page))[0].top).toBe(first.top + 150);
  await page.setViewport({ width: 600, height: 700 });
  await poll(async () => (await boxes(page))[0].right <= 600).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(600);
  await page.setViewport({ width: 1000, height: 700 });
  await poll(async () => (await boxes(page))[0].left).toBe(first.left);
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual(before); // (the page still fits the window)
});

it('moved past the end of a long page (Shift+arrows on its handle), it stops at the end: the page never gets longer', async () => {
  const page = await openNotesPage();
  await page.evaluate(() => { document.getElementById('target').style.height = '1500px'; });
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await addNote(page);
  await page.keyboard.press('Escape'); // (to the handle)
  await page.keyboard.down('Shift');
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.up('Shift');
  const bottom = () => eachInNotes(page, 'sticky-note', function () { return Math.round(this.getBoundingClientRect().bottom + scrollY); });
  await poll(bottom).toEqual([height]);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
});

it('Delete the note, then Undo: back where it was', async () => {
  const page = await openNotesPage();
  await addNote(page);
  await page.keyboard.type('Short-lived');
  await poll(kept).toEqual(['Short-lived']);
  const [box] = await boxes(page);
  await page.keyboard.press('Escape'); // (to the handle)
  await page.keyboard.press('Delete');
  await poll(async () => (await boxes(page)).length).toBe(0);
  await poll(kept).toEqual([]);
  await eachInNotes(page, 'sticky-notes-undo', function () { this.click(); });
  await poll(() => boxes(page)).toEqual([box]);
  await poll(kept).toEqual(['Short-lived']);
});
