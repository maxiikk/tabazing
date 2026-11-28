// "What’s new" in real Chrome, through a real update: a copy of the extension installed as an older release, then updated in
// place to this one (Chrome's runtime.onInstalled, reason 'update', with the version it came from). A fresh install shows
// the tour, not the notes; after the update the notes show once, at the first switcher that stays open (never during a
// quick Alt+Q switch), with every release since the version updated from, and not again after that; while they wait
// unread, a dot on ☰ and on its What's new says so.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServers, launch, sleep, QUIET_MILLISECONDS } from './helpers/harness.js';
import { Scenario, waitFor, switcherFrame, clickFor, shownSwitcher, settled } from './helpers/scenario.js';
import { PARTS, ROOT } from '../../scripts/firefox.js';
import { RELEASES } from '../../utils/changelog.js';
import { compareVersions, inlineMarkdown } from '../../utils/releases.js';
import EN from '../../dictionaries/en.json';

const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
const CURRENT = MANIFEST.version;
// Updated from the release two before this one: the notes of the two after it show.
const OLDER = RELEASES.filter((release) => compareVersions(release.version, CURRENT) < 0);
const PREVIOUS = (OLDER[1] || OLDER[0]).version;
const EXPECTED = RELEASES.filter((release) => compareVersions(release.version, PREVIOUS) > 0 && compareVersions(release.version, CURRENT) <= 0);

let folder, server, browser, extension, scenario;
// The extension's copy, as `version`.
const writeVersion = (version) => writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...MANIFEST, version }, null, 2) + '\n');
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'windowful-tabs-'));
  for (const part of PARTS) cpSync(join(ROOT, part), join(folder, part), { recursive: true });
  writeVersion(PREVIOUS);
  server = await startServers();
  ({ browser, extension } = await launch({ folder }));
  scenario = new Scenario({ browser, extension, server });
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (folder) rmSync(folder, { recursive: true, force: true });
});

const onboard = () => extension.run(() => chrome.storage.local.get('onb').then((stored) => stored.onb || {}));
// What the switcher over `page` shows of its first-run cards: 'tour', 'whats-new' or ''.
const shownCard = (page) => (switcherFrame(page) ? switcherFrame(page).evaluate(() => (document.querySelector('[data-testid="modal"]').hidden ? ''
  : document.querySelector('[data-testid="tour-step-number"]') ? 'tour' : document.querySelector('[data-testid="whats-new-body"]') ? 'whats-new' : '')).catch(() => '') : '');

describe('What’s new, after an update', () => {
  it('a fresh install: the tour, not the notes (nothing is new)', async () => {
    expect(await extension.run(() => chrome.runtime.getManifest().version)).toBe(PREVIOUS);
    expect(await waitFor(async () => (await onboard()).seen === PREVIOUS)).toBe(true);
    const page = await scenario.open('Start');
    await scenario.openSwitcher(page);
    expect(await waitFor(() => shownCard(page))).toBe('tour');
    await page.keyboard.press('Escape'); // (the tour ends)
    expect(await waitFor(async () => (await onboard()).tour === true)).toBe(true);
    await page.keyboard.press('Escape');
    expect(await scenario.switcherClosed(page)).toBe(true);
    await page.close();
  });

  it('updated (from a version that kept no “seen”): the version it came from is the one whose notes were seen', async () => {
    await extension.run(() => chrome.storage.local.get('onb').then(({ onb }) => { delete onb.seen; return chrome.storage.local.set({ onb }); }));
    writeVersion(CURRENT);
    await extension.reload();
    expect(await extension.run(() => chrome.runtime.getManifest().version)).toBe(CURRENT);
    expect(await waitFor(async () => (await onboard()).seen === PREVIOUS)).toBe(true);
  });

  it('not over a quick Alt+Q switch: the other tab shows, and the notes wait', async () => {
    const first = await scenario.open('First');
    const second = await scenario.open('Second');
    await scenario.closeAllBut([first, second]); // (Alt+Q: the tab used longest ago, First)
    await second.keyboard.down('Alt');
    await second.keyboard.press('KeyQ');
    await sleep(30);
    await second.keyboard.up('Alt');
    expect(await waitFor(() => first.evaluate(() => document.visibilityState === 'visible'))).toBe(true);
    expect(await scenario.switcherClosed(second)).toBe(true);
    await sleep(QUIET_MILLISECONDS); // (nothing may show)
    expect(await shownCard(second)).toBe('');
    expect(await shownCard(first)).toBe('');
    expect((await onboard()).seen).toBe(PREVIOUS);
  });

  it('the first switcher that stays open shows the notes of every release since, newest first; then they were seen', async () => {
    const page = await scenario.ready(await scenario.pageOf('First'));
    const frame = await scenario.openSwitcher(page);
    expect(await waitFor(() => shownCard(page))).toBe('whats-new');
    const shown = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="whats-new-release"]')].map((release) => ({
      version: release.querySelector('[data-testid="whats-new-version"]').textContent,
      date: release.querySelector('[data-testid="whats-new-date"]').dateTime,
      kinds: [...release.querySelectorAll('[data-testid="whats-new-kind"]')].map((kind) => kind.textContent),
      // (each change's own text, without its points')
      items: [...release.querySelectorAll('[data-testid="whats-new-item"]')].map((item) => [...item.childNodes].filter((node) => node.nodeName !== 'UL').map((node) => node.textContent).join('')),
    })));
    const heading = { added: EN.whatsNewAdded, changed: EN.whatsNewChanged, deprecated: EN.whatsNewDeprecated, removed: EN.whatsNewRemoved, fixed: EN.whatsNewFixed, security: EN.whatsNewSecurity };
    const text = (item) => inlineMarkdown(typeof item === 'string' ? item : item.text).map((run) => run.text).join('');
    expect(shown).toEqual(EXPECTED.map((release) => ({
      version: EN.whatsNewVersion.replace('{version}', release.version), date: release.date,
      kinds: release.sections.map((section) => heading[section.kind]), items: release.sections.flatMap((section) => section.items.map(text)),
    })));
    expect(shown.length).toBeGreaterThan(0);
    expect(await waitFor(async () => (await onboard()).seen === CURRENT)).toBe(true);
    expect(await clickFor(() => frame.$('[data-testid="whats-new-close"]'), async () => !(await shownCard(page)))).toBe(true); // Got it
    await page.keyboard.press('Escape');
    expect(await scenario.switcherClosed(page)).toBe(true);
  });

  it('once: the next switcher shows no notes', async () => {
    const page = await scenario.ready(await scenario.pageOf('First'));
    const frame = await scenario.openSwitcher(page);
    await sleep(QUIET_MILLISECONDS); // (nothing may show)
    expect(await shownCard(page)).toBe('');
    expect((await onboard()).seen).toBe(CURRENT);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="menu-button-dot"]').hidden)).toBe(true); // (nothing unread)
    await page.keyboard.press('Escape');
    expect(await scenario.switcherClosed(page)).toBe(true);
  });

  it('notes still unread (opened to show Settings, from the toolbar button’s menu: they kept away): a dot in ☰’s corner and at the end of its What’s new', async () => {
    await extension.run((version) => chrome.storage.local.get('onb').then(({ onb }) => chrome.storage.local.set({ onb: { ...onb, seen: version } })), PREVIOUS);
    const page = await scenario.ready(await scenario.pageOf('First'));
    await extension.run(async (tabId) => { const tab = await chrome.tabs.get(tabId); chrome.contextMenus.onClicked.dispatch({ menuItemId: 'settings', editable: false, pageUrl: tab.url }, tab); }, await extension.tabId(page));
    const frame = await shownSwitcher(page, () => !!document.querySelector('[data-testid="settings-tab-cards"]') && !document.querySelector('[data-testid="menu-button-dot"]').hidden);
    expect(frame).toBeTruthy();
    await frame.page().keyboard.press('Escape'); // (Settings closes: the cards, and ☰)
    expect(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="settings-tab-cards"]')))).toBe(true);
    // Where these are, read together once what holds them has stopped moving (☰'s menu slides in).
    const boxes = async (...testids) => {
      await settled(await frame.$(`[data-testid="${testids[0]}"]`));
      return frame.evaluate((list) => list.map((testid) => { const bounds = document.querySelector(`[data-testid="${testid}"]`).getBoundingClientRect(); return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom }; }), testids);
    };
    const [button, dot] = await boxes('menu-button', 'menu-button-dot');
    expect(dot.right - dot.left).toBe(8);
    expect(dot.left).toBeGreaterThan((button.left + button.right) / 2); // (its top end corner)
    expect(dot.right).toBeLessThanOrEqual(button.right);
    expect(dot.top).toBeGreaterThanOrEqual(button.top);
    expect(dot.bottom).toBeLessThan((button.top + button.bottom) / 2);
    expect(await shownCard(page)).toBe('');
    expect(await clickFor(() => frame.$('[data-testid="menu-button"]'), () => frame.evaluate(() => !document.querySelector('[data-testid="drawer-back"]').hidden))).toBe(true);
    const [item, label, itemDot] = await boxes('whats-new-button', 'whats-new-button-label', 'whats-new-button-dot');
    expect(itemDot.left).toBeGreaterThanOrEqual(label.right);
    expect(itemDot.right).toBeLessThanOrEqual(item.right);
    expect(itemDot.top).toBeGreaterThan(item.top);
    expect(itemDot.bottom).toBeLessThan(item.bottom);
    expect(await clickFor(() => frame.$('[data-testid="whats-new-button"]'), async () => (await shownCard(page)) === 'whats-new')).toBe(true);
    expect(await frame.evaluate(() => document.querySelector('[data-testid="menu-button-dot"]').hidden)).toBe(true); // (read now)
    expect(await waitFor(async () => (await onboard()).seen === CURRENT)).toBe(true);
  });
});
