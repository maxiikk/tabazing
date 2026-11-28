// "What’s new" in real Firefox (tests/e2e/whats-new.e2e.js in Chrome), through a real update: the Firefox copy installed as
// an older release, then installed again over it as this one (Firefox's runtime.onInstalled, reason 'update', with the
// version it came from). After the update the notes show once, at the first switcher that stays open over a page (never
// during a quick Alt+Q switch), with every release since the version updated from, and not again after that.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServers, QUIET_MILLISECONDS } from '../helpers/harness.js';
import { launchFirefox, sleep } from '../helpers/firefox.js';
import { waitFor, clickFor } from '../helpers/scenario.js';
import { ROOT } from '../../../scripts/firefox.js';
import { RELEASES } from '../../../utils/changelog.js';
import { compareVersions, inlineMarkdown } from '../../../utils/releases.js';
import EN from '../../../dictionaries/en.json';

const CURRENT = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')).version;
// Updated from the release two before this one: the notes of the two after it show.
const OLDER = RELEASES.filter((release) => compareVersions(release.version, CURRENT) < 0);
const PREVIOUS = (OLDER[1] || OLDER[0]).version;
const EXPECTED = RELEASES.filter((release) => compareVersions(release.version, PREVIOUS) > 0 && compareVersions(release.version, CURRENT) <= 0);

let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launchFirefox({ version: PREVIOUS }));
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const onboard = () => extension.local('onb').then((onb) => onb || {});
const open = (name) => extension.openPage(`${servers.main}/p/${name}`);
// What the switcher over `page` shows of its first-run cards: 'tour', 'whats-new' or ''.
async function shownCard(page) {
  const frame = await extension.overlayFrame(page);
  return frame ? frame.evaluate(() => (document.querySelector('[data-testid="modal"]').hidden ? ''
    : document.querySelector('[data-testid="tour-step-number"]') ? 'tour' : document.querySelector('[data-testid="whats-new-body"]') ? 'whats-new' : '')).catch(() => '') : '';
}

describe('What’s new in Firefox, after an update', () => {
  it('installed, the version it is counts as seen: nothing is new', async () => {
    expect(await extension.run(() => chrome.runtime.getManifest().version)).toBe(PREVIOUS);
    expect((await onboard()).seen).toBe(PREVIOUS);
  });

  it('updated (from a version that kept no “seen”): the version it came from is the one whose notes were seen', async () => {
    await extension.run(() => chrome.storage.local.get('onb').then(({ onb }) => { delete onb.seen; return chrome.storage.local.set({ onb }); }));
    await extension.update(CURRENT);
    expect(await extension.run(() => chrome.runtime.getManifest().version)).toBe(CURRENT);
    expect(await waitFor(async () => (await onboard()).seen === PREVIOUS)).toBe(true);
  });

  it('not over a quick Alt+Q switch: the other tab shows, and the notes wait', async () => {
    const first = await open('First');
    const second = await open('Second');
    const others = (await extension.tabs()).filter((tab) => !['First', 'Second'].includes(tab.title)).map((tab) => tab.id);
    if (others.length) await extension.run((ids) => chrome.tabs.remove(ids), others); // (Alt+Q: the tab used longest ago, First)
    await second.keyboard.down('Alt');
    await second.keyboard.press('KeyQ');
    await sleep(30);
    await second.keyboard.up('Alt');
    expect(await waitFor(async () => (await extension.tabNamed('First')).active)).toBe(true);
    await sleep(QUIET_MILLISECONDS); // (nothing may show)
    expect(await shownCard(second)).toBe('');
    expect(await shownCard(first)).toBe('');
    expect((await onboard()).seen).toBe(PREVIOUS);
  });

  it('the first switcher that stays open shows the notes of every release since, newest first; then they were seen', async () => {
    const page = (await browser.pages()).find((candidate) => candidate.url().endsWith('/p/First'));
    const frame = await extension.openOver(page);
    expect(await waitFor(() => shownCard(page))).toBe('whats-new');
    const shown = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="whats-new-release"]')].map((release) => ({
      version: release.querySelector('[data-testid="whats-new-version"]').textContent,
      date: release.querySelector('[data-testid="whats-new-date"]').dateTime,
      kinds: [...release.querySelectorAll('[data-testid="whats-new-kind"]')].map((kind) => kind.textContent),
      items: [...release.querySelectorAll('[data-testid="whats-new-item"]')].map((item) => [...item.childNodes].filter((node) => node.nodeName !== 'UL').map((node) => node.textContent).join('')),
    })));
    const heading = { added: EN.whatsNewAdded, changed: EN.whatsNewChanged, deprecated: EN.whatsNewDeprecated, removed: EN.whatsNewRemoved, fixed: EN.whatsNewFixed, security: EN.whatsNewSecurity };
    const text = (item) => inlineMarkdown(typeof item === 'string' ? item : item.text).map((run) => run.text).join('');
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(EXPECTED.map((release) => ({
      version: EN.whatsNewVersion.replace('{version}', release.version), date: release.date,
      kinds: release.sections.map((section) => heading[section.kind]), items: release.sections.flatMap((section) => section.items.map(text)),
    })));
    expect(await waitFor(async () => (await onboard()).seen === CURRENT)).toBe(true);
    expect(await clickFor(() => frame.$('[data-testid="whats-new-close"]'), async () => !(await shownCard(page)))).toBe(true); // Got it
    await page.keyboard.press('Escape');
    expect(await extension.switcherClosed(page)).toBe(true);
  });

  it('once: the next switcher shows no notes', async () => {
    const page = (await browser.pages()).find((candidate) => candidate.url().endsWith('/p/First'));
    await extension.openOver(page);
    await sleep(QUIET_MILLISECONDS); // (nothing may show)
    expect(await shownCard(page)).toBe('');
    expect((await onboard()).seen).toBe(CURRENT);
  });
});
