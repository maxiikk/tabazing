// How fast Windowful tabs opens in real Chrome, with 60 open tabs that all have stored previews, in three situations:
// an idle machine; a loaded one (every CPU core busy with threads spinning in this process, and the page and the
// switcher's frame slowed down 4x, as on a weak or overloaded computer); and loaded with the background service
// worker asleep (Chrome stops it after half a minute idle, and the next press has to start it again).
// Each open is timed from the key press twice over: to the moment the page puts the overlay on screen (`shown`; or
// the first frame after the switcher in its own window said it is ready), and to the first picture of the page Chrome
// really drew with the cards in it (`onScreen`: what the eye sees); along with the switcher's own timings (switcher.js
// "timings"). Keys are pressed as a person does: Alt, a moment, then the letter (the page's screenshot is started as
// Alt goes down). The numbers are printed for comparison between versions; the budgets are loose, to catch a change
// that makes opening much slower, not to time the machine.
// (Before 6.20.2 the cards were on screen about 480 ms after the key here on an idle machine, 570 on a loaded one: it
// waited for the page's screenshot and asked the browser a dozen things one after the other. Now about 55 and 125.)
// Then what it costs besides: the palette (Alt+R) opening, the switcher's page loading its code (and how much of it the
// first cards use), the background service worker starting and its memory, the content scripts every page runs (against
// the same Chrome without Windowful tabs), and the memory of it all with about a hundred tabs open.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Worker } from 'node:worker_threads';
import { cpus } from 'node:os';
import puppeteer from 'puppeteer';
import { startServers, launch, sleep } from './helpers/harness.js';
import { waitFor } from './helpers/scenario.js';

const TABS = Number(process.env.PERF_TABS) || 60; // (PERF_TABS=300 npm run test:e2e -- performance: the same with more tabs)
const OPENS = Number(process.env.PERF_OPENS) || 3; // (PERF_OPENS=9: steadier medians, to compare two versions)
// PERF_WORKSPACES=40x300: that many workspaces of that many tabs each (the first tabs of each are open ones), the first in use.
const [WORKSPACE_COUNT, WORKSPACE_TABS] = (/^(\d+)x(\d+)$/.exec(process.env.PERF_WORKSPACES || '') || [0, 0, 0]).slice(1).map(Number);
const IDLE_BUDGET = { module: 1500, render: 600, search: 150, shown: 300, onScreen: 300 }; // milliseconds
const LOADED_BUDGET = 3000; // press -> on screen, however busy the machine: it must still open

// Everything goes through an extension page, never the service worker itself: a DevTools session on the worker makes
// Chrome hold it, waiting for the debugger, when it starts again after being stopped (the "background asleep" case).
let server, browser, extension, extensionPage;
beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
  extensionPage = await extension.extensionPage();
  await extensionPage.evaluate(() => chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true } })); // no tour over the switcher
  const urls = Array.from({ length: TABS }, (unused, i) => `${server.main}/p/Page${i}`);
  await extensionPage.evaluate((list) => Promise.all(list.map((url) => chrome.tabs.create({ url, active: false }))), urls);
  if (WORKSPACE_COUNT) {
    const list = Array.from({ length: WORKSPACE_COUNT }, (unused, workspaceIndex) => ({
      id: 'w' + workspaceIndex, name: 'Workspace ' + workspaceIndex, color: 'blue', key: workspaceIndex < 9 ? workspaceIndex + 1 : 0,
      tabs: Array.from({ length: WORKSPACE_TABS }, (unused2, memberIndex) => ({
        id: 'm' + memberIndex, title: 'Kept page ' + memberIndex + ' of workspace ' + workspaceIndex,
        url: memberIndex < 2 ? urls[(workspaceIndex * 2 + memberIndex) % urls.length] : `https://site${memberIndex % 50}.example/kept/${workspaceIndex}/${memberIndex}`,
      })),
    }));
    await extensionPage.evaluate((workspaces) => chrome.storage.local.set({ workspaces }), { list, current: 'w0', last: null });
  }
  // A preview for each, as a capture stores it: a 560 x 350 WebP drawn and saved by the extension's own code.
  const page = extensionPage;
  // (as text: vitest rewrites an import() written in this file, and this runs in the extension's page)
  await page.evaluate(`(async (list) => {
    const { savePreview } = await import('/utils/store.js');
    for (const [i, url] of list.entries()) {
      const canvas = new OffscreenCanvas(560, 350), context = canvas.getContext('2d');
      context.fillStyle = 'hsl(' + ((i * 37) % 360) + ' 60% 70%)'; context.fillRect(0, 0, 560, 350);
      for (let line = 0; line < 30; line++) { context.fillStyle = '#333'; context.fillRect(20, 20 + line * 11, 100 + ((i * 13 + line * 29) % 400), 6); }
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.72 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      await savePreview(url, { img: 'data:image/webp;base64,' + btoa(binary), t: Date.now(), sharp: null });
    }
  })(${JSON.stringify(urls)})`);
}, 180_000);
afterAll(async () => { await browser?.close(); await server?.close(); });

// The switcher: in the page (the overlay), or in its own window (where the page was too busy to show it).
async function switcherFrame(page) {
  const inPage = page.frames().find((frame) => frame.url().includes('markup/switcher.html'));
  const popupTarget = browser.targets().find((target) => target.type() === 'page' && target !== extensionPage.target() && target.url().includes('markup/switcher.html') && !target.url().includes('standby='));
  if (popupTarget) { const popup = await popupTarget.page(); return { frame: popup && popup.mainFrame(), popup }; }
  return { frame: inPage, popup: null };
}
// The switcher's timings, and when it was first on screen (epoch milliseconds, comparable with Date.now() here).
const measures = (frame) => frame.evaluate(() => {
  const out = Object.fromEntries(performance.getEntriesByType('measure').filter((entry) => entry.name.startsWith('tabazing:')).map((entry) => [entry.name.slice(9), Math.round(entry.duration)]));
  const visible = performance.getEntriesByName('tabazing:visible-end')[0];
  if (visible) out.visibleAt = performance.timeOrigin + visible.startTime;
  return out;
});
// When the page shows the overlay (epoch milliseconds), watched from before the press.
const watchReveal = (page) => page.evaluate(() => {
  window.revealedAt = 0;
  const shown = () => { const frame = document.querySelector('[data-testid="overlay-frame"]'); return !!frame && frame.style.visibility === 'visible'; };
  const observer = new MutationObserver(() => { if (shown()) { window.revealedAt = Date.now(); observer.disconnect(); } });
  observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['style'] });
});
const revealedAt = (page) => page.evaluate(() => window.revealedAt).catch(() => 0);
const ALT_PAUSE_MILLISECONDS = 120; // between Alt going down and the letter, as typed by hand
const median = (values) => [...values].sort((first, second) => first - second)[Math.floor(values.length / 2)];
// Every core spinning (until stopped): the machine is as busy as it gets.
function busyCpu() {
  const workers = Array.from({ length: cpus().length }, () => new Worker('for (;;) {}', { eval: true }));
  return () => Promise.all(workers.map((worker) => worker.terminate()));
}
// The page and the switcher's frame (each its own process) run SLOWDOWN times slower, until the returned function is
// called (the sessions stay attached meanwhile: Chrome drops the slowdown with the session).
const SLOWDOWN = 4;
async function slowDown(page) {
  const targets = [page.target(), ...browser.targets().filter((target) => target.url().includes('markup/switcher.html'))];
  const sessions = [];
  for (const target of targets) {
    try { const session = await target.createCDPSession(); await session.send('Emulation.setCPUThrottlingRate', { rate: SLOWDOWN }); sessions.push(session); } catch {}
  }
  return () => Promise.all(sessions.map((session) => session.detach().catch(() => {})));
}
// As Chrome does after half a minute without events (not a crash): the next press has to start it again.
async function stopServiceWorker(page) {
  const session = await page.createCDPSession();
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  await session.detach();
  await sleep(300);
}

// Opens the switcher OPENS times (Alt+E over a page, or Alt+`key`) and times each open; `search` types into it once open.
async function measureOpens({ load = false, coldWorker = false, search = false, key = 'KeyE' } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`${server.main}/p/Start`);
  await page.bringToFront();
  await sleep(1500);
  // What Chrome really shows: every picture of the page it draws, with its time. The page is blank, and so is a
  // switcher that is on screen but has not shown itself yet: a picture with the cards in it is several times the
  // size (as JPEG) of the smallest one seen.
  const frames = [];
  const cast = await page.createCDPSession();
  cast.on('Page.screencastFrame', (frame) => {
    frames.push({ at: frame.metadata.timestamp * 1000, size: frame.data.length });
    cast.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
  });
  await cast.send('Page.startScreencast', { format: 'jpeg', quality: 30, everyNthFrame: 1 });
  const runs = [];
  for (let open = 0; open < OPENS; open++) {
    await sleep(3000); // reading the page a while: its screenshot is no longer fresh
    if (coldWorker) await stopServiceWorker(page);
    const stop = load ? busyCpu() : null;
    const speedUp = load ? await slowDown(page) : null;
    if (load) await sleep(500);
    await watchReveal(page);
    await page.keyboard.down('Alt');
    await sleep(ALT_PAUSE_MILLISECONDS);
    const pressed = Date.now();
    await page.keyboard.press(key); await page.keyboard.up('Alt');
    let frame = null, popup = null, times = {}, onScreen = 0;
    for (let wait = 0; wait < 300 && !onScreen; wait++) {
      await sleep(50);
      ({ frame, popup } = await switcherFrame(page));
      if (frame) times = await measures(frame).catch(() => ({}));
      onScreen = popup ? times.visibleAt : await revealedAt(page);
    }
    const blank = Math.min(...frames.map((frame) => frame.size));
    const drawnFrame = () => frames.find((frame) => frame.at > pressed && frame.size > blank * 3);
    // The picture comes a moment after the page shows it; the first time in a fresh browser, a while: Chrome rasters
    // the prepared frame only once it is shown (at no opacity it doesn't), with its caches still cold (a few hundred ms).
    for (let wait = 0; wait < 60 && onScreen && !drawnFrame(); wait++) await sleep(50);
    const drawn = drawnFrame();
    times.onScreen = drawn ? Math.round(drawn.at - pressed) : Infinity;
    if (stop) { await stop(); await speedUp(); }
    if (search && frame) { for (const character of 'page4') { await page.keyboard.type(character); await sleep(120); } times = { ...times, ...(await measures(frame)) }; }
    runs.push({ ...times, shown: onScreen ? Math.round(onScreen - pressed) : Infinity, popup: !!popup });
    if (popup) await popup.close().catch(() => {});
    else { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); }
    await sleep(1200);
  }
  await cast.detach().catch(() => {});
  await page.close();
  const pick = (name) => median(runs.map((times) => times[name] ?? Infinity));
  return { shown: pick('shown'), onScreen: pick('onScreen'), module: pick('module'), render: pick('render'), search: search ? pick('search') : undefined, each: runs.map((times) => times.shown + '/' + times.onScreen + (times.popup ? ' (window)' : '')) };
}

const kilobytes = (bytes) => Math.round(bytes / 1024);
// The switcher's page loaded on its own, in a tab (launched as in its own window), OPENS times: how long its code takes
// to load and run (`module`: page start -> switcher.js running), to the first cards, and the script time it spent. Then
// once more with V8's coverage on (it slows the code down, so not timed): how much of the code it loaded the first cards
// used (switcher.js, and every module it imports).
async function switcherPageCost() {
  const runs = [];
  for (let run = 0; run <= OPENS; run++) {
    const withCoverage = run === OPENS;
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(`chrome-extension://${extension.id}/icons/icon16.png`); // (in the extension's process: the switcher's page loads in the same one)
    if (withCoverage) await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const token = await extensionPage.evaluate(`(async () => {
      const { createLaunch } = await import('/utils/store.js');
      const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(server.main + '/p/Page0')} });
      return createLaunch({ sourceTab: tab.id, window: tab.windowId, mode: 'window', via: 'key', direction: 1 });
    })()`);
    const before = await page.metrics();
    await page.goto(`chrome-extension://${extension.id}/markup/switcher.html?t=${token}`);
    await waitFor(() => page.evaluate(() => performance.getEntriesByName('tabazing:cards').length > 0), { timeout: 15000 });
    await sleep(500);
    const after = await page.metrics();
    const times = await measures(page.mainFrame());
    if (withCoverage) {
      const entries = (await page.coverage.stopJSCoverage()).filter((entry) => entry.url.startsWith('chrome-extension://') && entry.url.endsWith('.js'));
      const used = (entry) => entry.ranges.reduce((sum, range) => sum + range.end - range.start, 0);
      const own = entries.filter((entry) => entry.url.endsWith('/switcher.js'));
      const imports = entries.filter((entry) => !entry.url.endsWith('/switcher.js'));
      const sum = (list, measure) => list.reduce((total, entry) => total + measure(entry), 0);
      runs.coverage = {
        switcherKilobytes: kilobytes(sum(own, (entry) => entry.text.length)), switcherUsedKilobytes: kilobytes(sum(own, used)),
        imports: imports.length, importsKilobytes: kilobytes(sum(imports, (entry) => entry.text.length)), importsUsedKilobytes: kilobytes(sum(imports, used)),
        unusedPercent: Math.round(100 * (1 - sum(entries, used) / sum(entries, (entry) => entry.text.length))),
      };
    } else runs.push({ ...times, scriptMilliseconds: Math.round((after.ScriptDuration - before.ScriptDuration) * 1000) });
    await page.close();
  }
  const pick = (name) => median(runs.map((times) => times[name] ?? Infinity));
  return { module: pick('module'), cards: pick('cards'), render: pick('render'), script: pick('scriptMilliseconds'), ...runs.coverage };
}

// The service worker: stopped (as Chrome does when it is idle), then woken by a message: how long the message took, and
// how long the worker took to start (its start -> background.js run, every module it imports: tabazing:background), with its
// memory once started. (A DevTools session on the worker is opened only once it runs, and closed before it is stopped again.)
async function backgroundCost() {
  const runs = [];
  for (let run = 0; run < OPENS; run++) {
    await stopServiceWorker(extensionPage);
    const wake = await extensionPage.evaluate(async () => {
      const start = performance.now();
      await chrome.runtime.sendMessage({ type: 'tabazing:performance' }).catch(() => {});
      return Math.round(performance.now() - start);
    });
    const session = await extension.serviceWorkerTarget.createCDPSession();
    const { result } = await session.send('Runtime.evaluate', { expression: '(performance.getEntriesByName("tabazing:background")[0] || {}).startTime', returnByValue: true });
    await session.send('HeapProfiler.collectGarbage');
    const heap = await session.send('Runtime.getHeapUsage');
    await session.detach();
    runs.push({ wake, start: Math.round(result.value ?? Infinity), heap: heap.usedSize });
  }
  const pick = (name) => median(runs.map((times) => times[name]));
  return { wake: pick('wake'), start: pick('start'), heapKilobytes: kilobytes(pick('heap')) };
}

// What the content scripts cost a page: a page with three frames of its own, loaded RUNS times in this Chrome and in the same
// Chrome without the extension, a few seconds each (document_idle scripts, the prepared overlay): the script time and the
// memory of the page's process, the difference between the two (medians). And the content scripts it ran, with their size.
const PAGE_RUNS = 5;
async function pageCost(someBrowser, url) {
  const runs = [];
  for (let run = 0; run < PAGE_RUNS; run++) {
    const page = await someBrowser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url);
    await sleep(2500);
    const session = await page.createCDPSession();
    await session.send('HeapProfiler.collectGarbage');
    const metrics = await page.metrics();
    runs.push({ script: metrics.ScriptDuration * 1000, heap: metrics.JSHeapUsedSize });
    await session.detach();
    await page.close();
  }
  return { script: median(runs.map((x) => x.script)), heap: median(runs.map((x) => x.heap)) };
}
async function contentScripts(url) {
  const page = await browser.newPage();
  const session = await page.createCDPSession();
  const scripts = new Map();
  session.on('Debugger.scriptParsed', (script) => { if (script.url.startsWith('chrome-extension://')) { const name = script.url.replace(/^chrome-extension:\/\/[^/]+\//, ''); const known = scripts.get(name) || { count: 0, bytes: script.length }; known.count++; scripts.set(name, known); } });
  await session.send('Debugger.enable');
  await page.goto(url);
  await sleep(2500);
  await session.detach();
  await page.close();
  return Object.fromEntries([...scripts].map(([name, { count, bytes }]) => [name, `${count}x ${kilobytes(bytes)} kB`]));
}

describe('performance', () => {
  it(`opens with ${TABS} tabs and their previews, and searches, within the budgets (idle machine)`, async () => {
    const result = await measureOpens({ search: true });
    console.log('Windowful tabs, idle (median of', OPENS, 'opens, milliseconds):', JSON.stringify(result));
    for (const [name, budget] of Object.entries(IDLE_BUDGET)) expect(result[name], name).toBeLessThan(budget);
    // The page Windowful tabs was opened over was captured as it opened, by the service worker: as WebP.
    const startPreview = await extensionPage.evaluate((url) => chrome.storage.local.get('pv:' + url).then((stored) => stored['pv:' + url]), `${server.main}/p/Start`);
    expect(startPreview && startPreview.img.slice(0, 23)).toBe('data:image/webp;base64,');
  }, 180_000);

  it('opens just as quickly with the background asleep (idle machine: the first open after the worker starts)', async () => {
    const result = await measureOpens({ coldWorker: true });
    console.log('Windowful tabs, idle, background asleep (median of', OPENS, 'opens, milliseconds):', JSON.stringify(result));
    expect(result.shown).toBeLessThan(LOADED_BUDGET);
    expect(result.onScreen).toBeLessThan(LOADED_BUDGET);
  }, 180_000);

  it('opens the command palette (Alt+R) within the budgets', async () => {
    const result = await measureOpens({ key: 'KeyR' });
    console.log('Windowful tabs, the palette, idle (median of', OPENS, 'opens, milliseconds):', JSON.stringify(result));
    expect(result.shown).toBeLessThan(IDLE_BUDGET.shown);
    expect(result.onScreen).toBeLessThan(IDLE_BUDGET.onScreen);
  }, 180_000);

  it('still opens on a loaded machine', async () => {
    const result = await measureOpens({ load: true });
    console.log('Windowful tabs, loaded (median of', OPENS, 'opens, milliseconds):', JSON.stringify(result));
    expect(result.shown).toBeLessThan(LOADED_BUDGET);
    expect(result.onScreen).toBeLessThan(LOADED_BUDGET);
  }, 180_000);

  it('still opens on a loaded machine with the background asleep', async () => {
    const result = await measureOpens({ load: true, coldWorker: true });
    console.log('Windowful tabs, loaded, background asleep (median of', OPENS, 'opens, milliseconds):', JSON.stringify(result));
    expect(result.shown).toBeLessThan(LOADED_BUDGET);
  }, 180_000);
});

describe('performance: costs', () => {
  it('the switcher page: its code loads and runs, and the first cards use only part of it', async () => {
    const result = await switcherPageCost();
    console.log('Windowful tabs, the switcher page (median of', OPENS, 'loads, milliseconds; kilobytes of code):', JSON.stringify(result));
    expect(result.cards).toBeLessThan(3000);
  }, 180_000);

  it('the background service worker starts, and its memory', async () => {
    const result = await backgroundCost();
    console.log('Windowful tabs, the background starting (median of', OPENS, 'starts, milliseconds; kilobytes):', JSON.stringify(result));
    expect(result.wake).toBeLessThan(3000);
  }, 180_000);

  it('the content scripts every page runs', async () => {
    const frames = `<!doctype html><meta charset="utf-8"><title>Frames</title><body>${['A', 'B', 'C'].map((name) => `<iframe src="/frame/${name}"></iframe>`).join('')}</body>`;
    server.serve('/frames', Buffer.from(frames), 'text/html; charset=utf-8');
    const url = `${server.cross}/frames`; // (a site none of the open tabs is on: a process of its own)
    const plain = await puppeteer.launch({ headless: true, pipe: true });
    let withExtension, without;
    try {
      withExtension = await pageCost(browser, url);
      without = await pageCost(plain, url);
    } finally { await plain.close(); }
    const result = {
      scriptMilliseconds: Math.round(withExtension.script - without.script), heapKilobytes: kilobytes(withExtension.heap - without.heap),
      scripts: await contentScripts(url),
    };
    console.log('Windowful tabs, a page with three frames (what it adds, medians of', PAGE_RUNS, 'loads):', JSON.stringify(result));
    expect(result.scriptMilliseconds).toBeLessThan(1000);
  }, 180_000);

  it('the memory with about a hundred tabs open', async () => {
    const more = Math.max(0, 100 - TABS);
    await extensionPage.evaluate((list) => Promise.all(list.map((url) => chrome.tabs.create({ url, active: false }))), Array.from({ length: more }, (unused, i) => `${server.main}/p/More${i}`));
    await sleep(5000);
    const session = await extensionPage.createCDPSession();
    await session.send('HeapProfiler.collectGarbage');
    const extensionHeap = await session.send('Runtime.getHeapUsage');
    await session.detach();
    const worker = await extension.serviceWorkerTarget.createCDPSession();
    await worker.send('HeapProfiler.collectGarbage');
    const workerHeap = await worker.send('Runtime.getHeapUsage');
    await worker.detach();
    const result = {
      tabs: (await extensionPage.evaluate(() => chrome.tabs.query({}))).length,
      preparedFrames: (await browser.pages()).flatMap((page) => page.frames()).filter((frame) => frame.url().includes('switcher.html?standby=')).length,
      extensionPagesHeapKilobytes: kilobytes(extensionHeap.usedSize), backgroundHeapKilobytes: kilobytes(workerHeap.usedSize),
    };
    console.log('Windowful tabs, memory with about a hundred tabs:', JSON.stringify(result));
    expect(result.tabs).toBeGreaterThanOrEqual(100);
  }, 180_000);
});
