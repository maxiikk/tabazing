// The Accessibility check in real Chrome: Ctrl+Alt+Y puts axe-core and the panel (accessibility.js) in a page built with
// known problems; they are listed by rule with a score and marked on the page, a decorative image left alone. The tab
// order view numbers what the keyboard reaches, flagging the positive tabindex and the steps that go back up or along a line.
// Esc closes it, taking everything off the page. The own checks (keyboard, focus, dialogs, skip links, motion, colours, target
// size, text spacing, autocomplete) find each problem of a page made with them, with its success criterion and sources, and
// nothing on one made right; the colour vision preview filters the page. The panel is in a closed shadow root, read here
// through the DevTools protocol.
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

// What axe-core can't find, each made on purpose: something clickable Tab never reaches, a field that keeps Tab, a modal
// that doesn't hold focus, a carousel turning with no pause, a marquee, a skip link to nowhere, a button whose focus shows
// nothing, a cookie bar over a button, small buttons side by side, a field whose edge hardly shows, an email field with no
// autocomplete, a box that cuts its text off with more spacing.
const PROBLEMS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Problems</title>
<style>body{font:16px/20px system-ui;margin:0;padding:24px;background:#fff;color:#222} .slide{width:300px;height:120px;background:#036;color:#fff} #plain:focus{outline:none}</style></head>
<body><a href="#content">Skip to content</a>
<main><h1>Problems</h1>
<div class="buy" onclick="window.bought=true" style="cursor:pointer;width:120px;padding:12px;background:#036;color:#fff">Buy now</div>
<p><label for="trap">Code</label> <input id="trap" onkeydown="if(event.key==='Tab')event.preventDefault()"></p>
<p><button id="plain" style="border:2px solid #222;background:#fff;color:#222;padding:12px">No focus ring</button></p>
<p><button id="tiny" style="width:20px;height:20px;padding:0" aria-label="Previous">&lt;</button><button style="width:20px;height:20px;padding:0" aria-label="Next">&gt;</button></p>
<p><label for="faint">Name</label> <input id="faint" autocomplete="name" style="border:1px solid #eee;background:#fff"></p>
<p><label for="mail">Email</label> <input id="mail" name="email" style="border:2px solid #222"></p>
<div id="cut" style="width:220px;height:20px;overflow:hidden">Text cut off with more space</div>
<marquee>News that scrolls by itself</marquee>
<div class="swiper" style="width:300px;height:120px;overflow:hidden"><div class="swiper-wrapper" style="display:flex;width:900px"><div class="slide">One</div><div class="slide">Two</div><div class="slide">Three</div></div></div>
<div role="dialog" aria-modal="true" aria-label="Offer" style="border:2px solid #222;padding:12px;margin:12px 0"><p>Half price</p><button>Take it</button></div>
<p style="height:600px"></p><button id="covered" style="position:absolute;top:720px;left:24px">Under the bar</button>
</main>
<div style="position:fixed;bottom:0;left:0;right:0;height:120px;background:#333;color:#fff">We use cookies</div>
<script>let at=0;setInterval(()=>{at=(at+1)%3;document.querySelector('.swiper-wrapper').style.transform='translateX('+(-300*at)+'px)';},700);</script>
</body></html>`;
// The same kinds of things made right: nothing for the own checks to fail.
const CLEAN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Clean</title>
<style>body{font:16px/1.5 system-ui;margin:0;padding:24px;background:#fff;color:#222} a,button{display:inline-block;min-width:44px;min-height:44px;padding:10px;box-sizing:border-box}
input{border:2px solid #444;min-height:44px;box-sizing:border-box} :focus-visible{outline:3px solid #005fcc;outline-offset:2px}
.skip{position:absolute;left:-9999px} .skip:focus{position:static}</style></head>
<body><a class="skip" href="#main">Skip to content</a>
<header><nav aria-label="Site"><a href="/a">Home</a> <a href="/b">About</a></nav></header>
<main id="main" tabindex="-1"><h1>Clean</h1>
<p><label for="mail">Email</label> <input id="mail" name="email" type="email" autocomplete="email"></p>
<p><button type="button">Send</button></p>
</main></body></html>`;

let server, browser, extension, scenario;
const pages = [];
const poll = (check, timeout = 15000) => expect.poll(check, { timeout, interval: 150 });
beforeAll(async () => {
  server = await startServers();
  server.serve('/accessibility', Buffer.from(FIXTURE), 'text/html; charset=utf-8');
  server.serve('/problems', Buffer.from(PROBLEMS), 'text/html; charset=utf-8');
  server.serve('/clean', Buffer.from(CLEAN), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server });
  await scenario.skipFirstRun();
}, 120_000);
afterAll(async () => { await browser?.close(); await server?.close(); });
afterEach(async () => { while (pages.length) await pages.pop().close().catch(() => {}); });

async function openPage(path = '/accessibility') {
  const page = await browser.newPage();
  pages.push(page);
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(server.main + path);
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
  expect(counts).toEqual([String((await groups(page)).filter(([, severity]) => severity === 'error').reduce((sum, [, , count]) => sum + Number(count), 0))]);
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

const finished = (page) => poll(async () => (await eachInTool(page, 'accessibility-progress', function () { return this.hidden; }))[0], 30000).toBe(true);
// Each group the tool lists, opened to read its guidelines and sources: { rule: { severity, count, criteria, understanding, techniques, apg, act, axe, selectors } }.
const inspect = (page) => eachInTool(page, 'accessibility-root', function () {
  const one = (within, testid) => within.querySelector(`[data-testid="${testid}"]`);
  const all = (within, testid) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
  const out = {};
  for (const key of all(this, 'accessibility-group').map((row) => row.dataset.key)) {
    let row = all(this, 'accessibility-group').find((item) => item.dataset.key === key);
    if (row.getAttribute('aria-expanded') !== 'true') { row.click(); row = all(this, 'accessibility-group').find((item) => item.dataset.key === key); }
    const body = row.nextElementSibling;
    const links = (testid) => all(body, testid).map((link) => link.href);
    out[row.dataset.rule] = {
      severity: row.dataset.severity, count: one(row, 'accessibility-group-count').textContent,
      criteria: all(body, 'accessibility-criterion-line').map((line) => line.textContent), understanding: links('accessibility-understanding'),
      techniques: links('accessibility-technique'), apg: links('accessibility-apg'), act: links('accessibility-act-rule'), axe: links('accessibility-axe-rule'),
      selectors: all(body, 'accessibility-finding-selector').map((selector) => selector.textContent),
    };
  }
  return out;
}).then(([found]) => found);
const UNDERSTANDING = 'https://www.w3.org/WAI/WCAG22/Understanding/';
const OWN_RULES = ['keyboard-unreachable', 'keyboard-trap', 'focus-visible', 'focus-indicator-contrast', 'focus-appearance', 'focus-obscured', 'focus-obscured-partly', 'modal-focus-inside',
  'modal-focus-trap', 'modal-background', 'modal-name', 'skip-link-broken', 'skip-link-hidden', 'skip-link-missing', 'motion-no-pause', 'reduced-motion', 'non-text-contrast', 'text-spacing', 'autocomplete-missing'];

it('finds what axe-core can’t: each own check’s problem, with its success criterion, the W3C’s pages and the techniques; the page is left as it was', async () => {
  const page = await openPage('/problems');
  const before = await page.evaluate(() => ({ styles: document.querySelectorAll('style').length, scroll: [scrollX, scrollY], htmlStyle: document.documentElement.getAttribute('style') }));
  await shortcut(page);
  await finished(page);
  const found = await inspect(page);
  const own = (rule) => found[rule] || { missing: rule };
  expect(own('keyboard-unreachable')).toMatchObject({ severity: 'error', selectors: ['div.buy'], criteria: ['SC 2.1.1 Keyboard · A · WCAG 2.0, 2.1, 2.2'], understanding: [UNDERSTANDING + 'keyboard.html'] });
  expect(own('keyboard-unreachable').techniques).toContain('https://www.w3.org/WAI/WCAG22/Techniques/general/G202');
  expect(own('keyboard-trap')).toMatchObject({ severity: 'error', selectors: ['#trap'], criteria: ['SC 2.1.2 No Keyboard Trap · A · WCAG 2.0, 2.1, 2.2'] });
  expect(own('focus-visible')).toMatchObject({ severity: 'error', criteria: ['SC 2.4.7 Focus Visible · AA · WCAG 2.0, 2.1, 2.2'], act: ['https://www.w3.org/WAI/standards-guidelines/act/rules/oj04fd/'] });
  expect(own('focus-visible').selectors).toContain('#plain');
  expect(own('focus-obscured')).toMatchObject({ severity: 'error', selectors: ['#covered'], criteria: ['SC 2.4.11 Focus Not Obscured (Minimum) · AA · WCAG 2.2'], understanding: [UNDERSTANDING + 'focus-not-obscured-minimum.html'] });
  expect(own('modal-focus-inside')).toMatchObject({ severity: 'error', criteria: ['SC 2.4.3 Focus Order · A · WCAG 2.0, 2.1, 2.2'], apg: ['https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/'] });
  expect(own('modal-focus-trap')).toMatchObject({ severity: 'error' });
  expect(own('modal-review')).toMatchObject({ severity: 'review' });
  expect(own('skip-link-broken')).toMatchObject({ severity: 'error', criteria: ['SC 2.4.1 Bypass Blocks · A · WCAG 2.0, 2.1, 2.2'] });
  expect(own('motion-no-pause')).toMatchObject({ severity: 'error', criteria: ['SC 2.2.2 Pause, Stop, Hide · A · WCAG 2.0, 2.1, 2.2'], apg: ['https://www.w3.org/WAI/ARIA/apg/patterns/carousel/'] });
  expect(own('motion-no-pause').selectors.sort()).toEqual(['div.swiper', 'marquee']);
  expect(own('carousel-review')).toMatchObject({ severity: 'review', selectors: ['div.swiper'] });
  expect(own('reduced-motion')).toMatchObject({ severity: 'notice', criteria: ['SC 2.3.3 Animation from Interactions · AAA · WCAG 2.1, 2.2'] });
  expect(own('non-text-contrast')).toMatchObject({ severity: 'warning', selectors: ['#faint'], criteria: ['SC 1.4.11 Non-text Contrast · AA · WCAG 2.1, 2.2'] });
  expect(own('target-size-enhanced')).toMatchObject({ severity: 'notice', criteria: ['SC 2.5.5 Target Size (Enhanced) · AAA · WCAG 2.1, 2.2'] });
  expect(own('target-size-enhanced').selectors).toContain('#tiny');
  expect(own('target-size')).toMatchObject({ criteria: ['SC 2.5.8 Target Size (Minimum) · AA · WCAG 2.2'], axe: ['https://dequeuniversity.com/rules/axe/4.14/target-size'] });
  expect(own('text-spacing')).toMatchObject({ severity: 'error', selectors: ['#cut'], criteria: ['SC 1.4.12 Text Spacing · AA · WCAG 2.1, 2.2'] });
  expect(own('autocomplete-missing')).toMatchObject({ severity: 'warning', selectors: ['#mail'], criteria: ['SC 1.3.5 Identify Input Purpose · AA · WCAG 2.1, 2.2'] });
  expect(own('reflow')).toMatchObject({ severity: 'review' });
  // the tab order view flags what showed no focus
  await eachInTool(page, 'accessibility-tab-order', function () { this.click(); });
  await poll(async () => (await eachInTool(page, 'accessibility-order-badge', function () { return this.classList.contains('unseen'); })).filter(Boolean).length).toBeGreaterThan(0);
  // left as it was: no style of the checks', the scroll, nothing clicked
  expect(await page.evaluate(() => ({ styles: document.querySelectorAll('style').length, scroll: [scrollX, scrollY], htmlStyle: document.documentElement.getAttribute('style') }))).toEqual(before);
  expect(await page.evaluate(() => window.bought)).toBeUndefined();
}, 90_000);

it('a page made right has nothing for the own checks to fail', async () => {
  const page = await openPage('/clean');
  await shortcut(page);
  await finished(page);
  const found = await inspect(page);
  const failed = Object.entries(found).filter(([rule, group]) => OWN_RULES.includes(rule) || ['error', 'warning'].includes(group.severity)).map(([rule, group]) => `${rule} (${group.severity}): ${group.selectors.join(', ')}`);
  expect(failed).toEqual([]);
  const score = Number((await eachInTool(page, 'accessibility-score-value', function () { return this.textContent; }))[0]);
  expect(score).toBe(100);
}, 90_000);

it('the colour vision preview filters the page while chosen, and is taken away with the tool', async () => {
  const page = await openPage('/clean');
  await shortcut(page);
  await finished(page);
  await eachInTool(page, 'accessibility-vision', function () { this.value = 'protanopia'; this.dispatchEvent(new Event('change')); });
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).filter)).toMatch(/url\("?#windowful-vision-protanopia"?\)/);
  expect(await page.evaluate(() => !!document.getElementById('windowful-vision-protanopia'))).toBe(true);
  await page.keyboard.press('Escape');
  await poll(async () => (await eachInTool(page, 'accessibility-host', () => 1)).length).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).filter)).toBe('none');
  expect(await page.evaluate(() => !!document.getElementById('windowful-vision-protanopia'))).toBe(false);
}, 60_000);
