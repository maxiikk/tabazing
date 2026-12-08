// Page highlights end to end, in headless Chrome for Testing: text selected shows the toolbar (highlight-hook.js asks the
// background for highlighter.js), Alt+Shift+H highlights it, it is kept for the page and drawn again when the page loads
// again, and a page without highlights gets nothing but the hook. Drawn with the CSS Custom Highlight API, whose registry
// the page's world sees too.
import { it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startServers, launch, sleep, QUIET_MILLISECONDS } from './helpers/harness.js';

let server, browser, extension;
const pages = [];
const ARTICLE = '<!doctype html><meta charset="utf-8"><title>Article</title><body><h1>Reading</h1><p>The quick <b>brown</b> fox jumps over the lazy dog.</p><p>Another paragraph follows here.</p></body>';
const poll = (check, timeout = 8000) => expect.poll(check, { timeout, interval: 100 });

beforeAll(async () => {
  server = await startServers();
  server.serve('/article', Buffer.from(ARTICLE), 'text/html; charset=utf-8');
  server.serve('/plain', Buffer.from(ARTICLE.replace('Article', 'Plain')), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
});
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => { while (pages.length) await pages.pop().close().catch(() => {}); });

async function open(path) {
  const page = await browser.newPage();
  pages.push(page);
  await page.goto(server.main + path);
  await hooked(page);
  return page;
}
// Until the highlight hook listens on the page: a content script run at document_idle, which Chrome may put in only after
// the load puppeteer waits for (text selected before then asks for nothing). It lives in the extension's own world, which
// only the DevTools protocol reaches.
async function hooked(page) {
  const session = await page.createCDPSession();
  try {
    const worlds = [];
    session.on('Runtime.executionContextCreated', ({ context }) => { if (context.auxData && context.auxData.type === 'isolated' && context.origin.startsWith('chrome-extension://')) worlds.push(context.id); });
    await session.send('Runtime.enable');
    const listening = async () => {
      for (const contextId of worlds) {
        const { result } = await session.send('Runtime.evaluate', { expression: '!!window.__tabazingHighlightHook', contextId, returnByValue: true }).catch(() => ({ result: {} }));
        if (result.value) return true;
      }
      return false;
    };
    await poll(listening).toBe(true);
  } finally {
    await session.detach();
  }
}
// Selects `text` on the page, as a person would end it: Shift let go (the hook listens for real input only).
async function select(page, text) {
  await page.evaluate((text) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return;
    }
  }, text);
  await page.keyboard.press('Shift');
}
const drawn = (page) => page.evaluate(() => (CSS.highlights.get('windowful-yellow') ? [...CSS.highlights.get('windowful-yellow')].map((range) => range.toString()) : null));
const kept = () => extension.run(() => chrome.storage.local.get('highlights').then(({ highlights }) => Object.values(highlights || {}).map((page) => [page.title, page.items.map((item) => item.exact)])));

it('select, Alt+Shift+H: highlighted and kept; drawn again when the page loads again', async () => {
  const page = await open('/article');
  await select(page, 'lazy dog');
  await poll(() => page.evaluate(() => !!document.querySelector('windowful-highlighter'))).toBe(true); // (the toolbar's host)
  await page.keyboard.down('Alt');
  await page.keyboard.down('Shift');
  await page.keyboard.press('KeyH');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Alt');
  await poll(() => drawn(page)).toEqual(['lazy dog']);
  expect(await page.evaluate(() => document.body.innerHTML)).toContain('<p>The quick <b>brown</b> fox jumps'); // (the page's elements as they were)
  await poll(kept).toEqual([['Article', ['lazy dog']]]);
  await page.reload();
  await poll(() => drawn(page)).toEqual(['lazy dog']);
});

it('a colour of one’s own: drawn in its own highlight, which the style the background puts in colours', async () => {
  const page = await open('/article');
  await select(page, 'Another paragraph');
  await poll(() => page.evaluate(() => !!document.querySelector('windowful-highlighter'))).toBe(true);
  await page.keyboard.down('Alt');
  await page.keyboard.down('Shift');
  await page.keyboard.press('KeyH');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Alt');
  await poll(kept).toContainEqual(['Article', expect.arrayContaining(['Another paragraph'])]);
  await extension.run(async () => {
    const { highlights } = await chrome.storage.local.get('highlights');
    for (const kept of Object.values(highlights)) for (const item of kept.items) if (item.exact === 'Another paragraph') item.color = '#123456';
    await chrome.storage.local.set({ highlights });
  });
  const custom = () => page.evaluate(() => (CSS.highlights.get('windowful-custom-123456') ? [...CSS.highlights.get('windowful-custom-123456')].map((range) => range.toString()) : null));
  await poll(custom).toEqual(['Another paragraph']);
  await poll(() => page.evaluate(() => getComputedStyle(document.querySelectorAll('p')[1], '::highlight(windowful-custom-123456)').backgroundColor)).toBe('rgba(18, 52, 86, 0.38)');
});

// The centre of the element with `testid` in the highlighter's closed shadow root, which only the DevTools protocol sees into.
async function centreOf(page, testid) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (node) => {
      if ((node.attributes || []).some((value, i) => i % 2 === 1 && node.attributes[i - 1] === 'data-testid' && value === testid)) return node;
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) {
        const found = find(child);
        if (found) return found;
      }
      return null;
    };
    const node = find(root);
    if (!node) return null;
    const { model } = await session.send('DOM.getBoxModel', { backendNodeId: node.backendNodeId });
    const [x1, y1, , , x3, y3] = model.content;
    return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 };
  } finally {
    await session.detach();
  }
}

it('a colour of one’s own chosen in the picker drawn in the page: its code typed, Enter, and the selection is highlighted in it', async () => {
  const page = await open('/article');
  await select(page, 'Reading');
  await poll(() => centreOf(page, 'highlight-toolbar-pick')).not.toBe(null);
  const pick = await centreOf(page, 'highlight-toolbar-pick');
  await page.mouse.click(pick.x, pick.y);
  await poll(() => centreOf(page, 'highlight-color-hex')).not.toBe(null);
  const field = await centreOf(page, 'highlight-color-hex');
  await page.mouse.click(field.x, field.y);
  await page.keyboard.type('#3a7bd5');
  await page.keyboard.press('Enter');
  const custom = () => page.evaluate(() => (CSS.highlights.get('windowful-custom-3a7bd5') ? [...CSS.highlights.get('windowful-custom-3a7bd5')].map((range) => range.toString()) : null));
  await poll(custom).toEqual(['Reading']);
  await poll(() => page.evaluate(() => getComputedStyle(document.querySelector('h1'), '::highlight(windowful-custom-3a7bd5)').backgroundColor)).toBe('rgba(58, 123, 213, 0.38)');
  await poll(kept).toContainEqual(['Article', expect.arrayContaining(['Reading'])]);
});

it('a page without highlights gets nothing but the hook', async () => {
  const page = await open('/plain');
  await sleep(QUIET_MILLISECONDS);
  expect(await page.evaluate(() => [CSS.highlights.size, !!document.querySelector('windowful-highlighter')])).toEqual([0, false]);
});
