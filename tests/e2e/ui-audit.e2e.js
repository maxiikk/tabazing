// A look over every surface of the switcher in real Chrome (jsdom applies no CSS), for the layout bugs a glance finds:
// a checkbox or radio button that isn't square (a text field's padding once stretched the downloader's into 25 × 19),
// content spilling out of its box, a control drawn past the window's edge, an icon squashed out of its square. Each
// surface is opened as a user would, in a wide and a narrow window, left to right and right to left.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor } from './helpers/scenario.js';

let servers, browser, scenario;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/pixel.png', PIXEL, 'image/png');
  servers.serve('/media', Buffer.from(`<!doctype html><meta charset="utf-8"><title>Media page</title><body>
${Array.from({ length: 6 }, (unused, i) => `<img src="/pixel.png?${i}" width="400" height="300" alt="">`).join('')}
<video src="/clip.mp4" controls></video><audio src="/song.mp3" controls></audio>
<a href="/file.pdf">A document with a rather long name that goes on and on.pdf</a></body>`), 'text/html; charset=utf-8');
  let extension;
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server: servers });
  await scenario.skipFirstRun();
});
afterAll(async () => { await browser?.close(); await servers?.close(); });

// What is wrong with what is shown now, each as "<where>: <what>".
const audit = (frame) => frame.evaluate(() => {
  const problems = [];
  const shown = (element) => {
    const bounds = element.getBoundingClientRect(), style = getComputedStyle(element);
    return bounds.width > 0 && bounds.height > 0 && style.visibility !== 'hidden' && !element.closest('[hidden]');
  };
  const name = (element) => element.dataset.testid || element.tagName.toLowerCase();
  const size = (bounds) => `${Math.round(bounds.width * 10) / 10}×${Math.round(bounds.height * 10) / 10}`;
  for (const box of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
    if (!shown(box) || box.closest('.settings-panel .check')) continue; // (Settings' are switches)
    const bounds = box.getBoundingClientRect();
    if (Math.abs(bounds.width - bounds.height) > 0.5) problems.push(`${name(box)} is ${size(bounds)}, not square`);
  }
  for (const icon of document.querySelectorAll('button svg, .palette-icon svg, .dropdown-row svg')) {
    if (!shown(icon)) continue;
    const bounds = icon.getBoundingClientRect();
    if (Math.abs(bounds.width - bounds.height) > 0.5) problems.push(`an icon in ${name(icon.closest('[data-testid]'))}${icon.closest('[data-action]') ? ' (' + icon.closest('[data-action]').dataset.action + ')' : ''} is ${size(bounds)}`);
  }
  for (const control of document.querySelectorAll('button, input, select, textarea, a[href], [role="option"], [role="menuitem"], [role="tab"]')) {
    if (!shown(control)) continue;
    const bounds = control.getBoundingClientRect();
    // (inside something that scrolls, being out of sight is fine)
    let scroller = control.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowX + getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (scroller || bounds.right < -1000) continue; // (nor what is put far off on purpose: the clipboard's helper)
    if (bounds.left < -1 || bounds.right > innerWidth + 1 || bounds.top < -1 || bounds.bottom > innerHeight + 1) problems.push(`${name(control)} is outside the window (${Math.round(bounds.left)},${Math.round(bounds.top)} ${size(bounds)})`);
  }
  // Something to click smaller than 24 × 24 (WCAG 2.5.8), unless a larger hit area is drawn around it (::after).
  for (const control of document.querySelectorAll('button, [role="tab"], [role="menuitem"], input[type="checkbox"], input[type="radio"], select')) {
    // (a native select is hidden under the .fancy-select button that is clicked instead)
    if (!shown(control) || control.closest('.settings-panel .check') || control.matches('.fancy-select-native')) continue;
    const bounds = control.getBoundingClientRect(), after = getComputedStyle(control, '::after');
    const grown = after.content !== 'none' && after.position === 'absolute' && parseFloat(after.top) < 0;
    const label = control.closest('label'); // (a checkbox's label is clicked as well)
    const target = label && label.getBoundingClientRect().height >= 24 ? label.getBoundingClientRect() : bounds;
    if (!grown && (target.width < 23.5 || target.height < 23.5)) problems.push(`${name(control)} is a ${size(target)} target`);
  }
  // Content wider than its box that is drawn over what is beside it: a child in the flow, or a line of text, past the box's
  // edges (badges placed on a corner on purpose are absolutely positioned, and left out).
  for (const element of document.querySelectorAll('#app *')) {
    if (!shown(element) || element.closest('svg') || element.tagName === 'svg') continue;
    const style = getComputedStyle(element);
    if (style.overflowX !== 'visible' || style.display === 'inline' || element.clientWidth === 0) continue;
    const box = element.getBoundingClientRect();
    const left = box.left + parseFloat(style.borderLeftWidth), right = box.right - parseFloat(style.borderRightWidth);
    for (const child of element.childNodes) {
      let bounds, what;
      if (child.nodeType === Node.TEXT_NODE) {
        if (!child.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(child);
        bounds = range.getBoundingClientRect();
        what = 'its text';
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const childStyle = getComputedStyle(child);
        if (!shown(child) || /absolute|fixed/.test(childStyle.position) || child.tagName === 'svg' && element.closest('button')) continue;
        bounds = child.getBoundingClientRect();
        what = name(child);
      } else continue;
      const past = Math.max(left - bounds.left, bounds.right - right);
      if (past > 1.5) problems.push(`${what} in ${name(element)} is ${Math.round(past)}px past its edge`);
    }
  }
  return [...new Set(problems)];
});

const click = (frame, selector) => frame.evaluate((selector) => { const element = document.querySelector(selector); if (!element) return false; element.click(); return true; }, selector);
const press = async (page, ...keys) => { for (const key of keys.slice(0, -1)) await page.keyboard.down(key); await page.keyboard.press(keys[keys.length - 1]); for (const key of keys.slice(0, -1).reverse()) await page.keyboard.up(key); };

async function auditAll(page, frame, label) {
  const problems = new Map(); // what is wrong -> where it was first seen (the same thing behind every surface: once)
  const look = async (where) => { await sleep(350); for (const problem of await audit(frame)) if (!problems.has(problem)) problems.set(problem, `${label} ${where}`); };
  await look('switcher');
  // the search's results
  await frame.focus('[data-testid="search"]');
  await page.keyboard.type('media');
  await look('search');
  await press(page, 'Escape');
  // the downloader, its options and a row's menu
  if (await click(frame, '[data-testid="downloads-button"]')) {
    await waitFor(() => frame.evaluate(() => document.querySelectorAll('[data-testid="downloads-row"]').length > 0), { timeout: 6000 });
    await look('downloads');
    if (await click(frame, '[data-testid="downloads-filters-toggle"]')) await look('downloads filters');
    if (await click(frame, '[data-testid="downloads-row-check"]')) await look('downloads selected');
    if (await click(frame, '[data-testid="downloads-row-more"]')) { await look('downloads row menu'); await press(page, 'Escape'); }
    if (await click(frame, '[data-testid="downloads-options"]')) await look('downloads options');
    await press(page, 'Escape');
    await press(page, 'Escape');
  }
  // the command palette
  await frame.focus('[data-testid="search"]');
  await press(page, 'Control', 'KeyK');
  await look('palette');
  await page.keyboard.type('2+2');
  await look('palette quick answer');
  await press(page, 'Escape');
  // the keys card, Settings' every category, the drawer
  if (await click(frame, '[data-testid="keys-button"]')) { await look('keys'); await press(page, 'Escape'); }
  if (await click(frame, '[data-testid="menu-button"]')) {
    await look('drawer');
    await click(frame, '[data-testid="settings-button"]');
    await sleep(300);
    const categories = await frame.evaluate(() => [...document.querySelectorAll('.settings-tab')].map((tab) => tab.dataset.testid));
    for (const category of categories) { await click(frame, `[data-testid="${category}"]`); await look(category); }
    await press(page, 'Escape');
  }
  // a card's menu
  if (await frame.evaluate(() => { const card = document.querySelector('[data-testid="card-tab"]'); if (!card) return false; card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: card.getBoundingClientRect().x + 20, clientY: card.getBoundingClientRect().y + 20 })); return true; })) { await look('card menu'); await press(page, 'Escape'); }
  // the views and dialogs the palette opens
  for (const [words, where] of [['history', 'history view'], ['bookmarks', 'bookmarks view'], ['archive', 'archive view'], ['open links', 'links dialog'], ['snooze', 'snooze picker']]) {
    await frame.focus('[data-testid="search"]');
    await press(page, 'Control', 'KeyK');
    await page.keyboard.type(words);
    await sleep(250);
    await press(page, 'Enter');
    await look(where);
    await press(page, 'Escape');
    await press(page, 'Escape');
  }
  return [...problems].map(([problem, where]) => where + ': ' + problem);
}

describe('every surface, as drawn', () => {
  const LAYOUTS = [
    [1280, 800, 'ltr', {}],
    [720, 560, 'ltr', { cardSize: 'small' }],
    [1280, 800, 'rtl', { cardSize: 'list', cardButtons: 'always' }],
    [1024, 700, 'ltr', { textSize: 'large', cardPicture: 'icon', cardSize: 'large' }],
  ];
  for (const [width, height, direction, preferences] of LAYOUTS) {
    it(`${width}×${height}, ${direction}, ${JSON.stringify(preferences)}: nothing squashed, spilling or off the window`, async () => {
      const patch = { lang: direction === 'rtl' ? 'he' : 'en', cardSize: 'default', cardButtons: 'hover', textSize: 'normal', cardPicture: 'shot', ...preferences };
      await scenario.extension.run((patch) => chrome.storage.local.get('prefs').then((stored) => chrome.storage.local.set({ prefs: { ...(stored.prefs || {}), ...patch } })), patch);
      const page = await browser.newPage();
      await page.setViewport({ width, height });
      await page.goto(servers.main + '/media');
      const frame = await scenario.openSwitcher(page);
      const problems = await auditAll(page, frame, `${width}×${height} ${direction}`);
      await page.close();
      expect(problems).toEqual([]);
    });
  }
});
