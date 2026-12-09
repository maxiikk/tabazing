// axe-core (the copy the Accessibility check uses, utils/vendor/) over the switcher itself in real Chrome: the cards, a
// search, the command palette, Settings, the history view, a dialog and the updater (its notice, Settings -> Version, its
// progress dialog: a newer version served from this computer), and what shows in a page (Switch environment there, the Hide
// elements toolbar and panel, Site CSS & JS with its hidden elements), in the dark theme, the light one and right to left
// (Hebrew). Anything moderate, serious or critical fails, listed as "<rule> (<impact>): <where>". What is left out, on purpose:
// - nested-interactive on a card or a row whose own buttons are the mouse's only (switcher.js mouseOnly: tabindex -1 and
//   aria-hidden, so the keyboard and screen readers meet only the card, with its menu and shortcuts for the same actions);
// - color-contrast in a card that doesn't match the search: it steps back on purpose (.no-match), the matches are shown in full;
// - region in what pops up over everything (the search's dropdown and its sources, menus): put next to the page's landmarks
//   so nothing clips them, each opened from and tied to the control that opens it (aria-controls, aria-haspopup).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor, chord, still, closeShown, runAction, clickFor } from './helpers/scenario.js';

const AXE = readFileSync(new URL('../../utils/vendor/axe.min.js', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8'));
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];
const IMPACTS = ['moderate', 'serious', 'critical'];

let servers, browser, extension, scenario, downloads;
beforeAll(async () => {
  servers = await startServers();
  downloads = mkdtempSync(join(tmpdir(), 'windowful-tabs-axe-')); // (the update's backup is saved there)
  ({ browser, extension } = await launch({ downloads }));
  scenario = new Scenario({ browser, extension, server: servers });
  await scenario.skipFirstRun();
  for (const name of ['Alpha', 'Bravo', 'Charlie']) await scenario.open(name);
  await extension.run((base) => Promise.all(['One', 'Two'].map((name) => chrome.history.addUrl({ url: `${base}/p/${name}` }))), servers.main);
  // A newer version out (GitHub's files, served here); the update notice only where it is looked at (its first open).
  servers.serve('/update/manifest.json', JSON.stringify({ ...MANIFEST, version: '99.0.0' }), 'application/json');
  servers.serve('/update/CHANGELOG.md', `# Changelog\n\n## [99.0.0] - 2026-12-10\n\n### Added\n\n- A brand new thing\n`, 'text/markdown');
  await extension.run((base) => Promise.all([chrome.storage.local.set({ updateSource: base + '/update' }), chrome.storage.session.set({ updateOpened: true })]), servers.main);
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await servers?.close();
  for (const folder of [downloads, downloads && `${downloads}-profile`]) if (folder) rmSync(folder, { recursive: true, force: true });
});

/** What axe finds in the switcher as it is now, less what is left out on purpose (above). */
async function violations(frame) {
  await still(frame);
  if (!(await frame.evaluate(() => !!window.axe))) await frame.evaluate(AXE);
  return frame.evaluate(async (tags, impacts) => {
    const result = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], elementRef: true });
    const mouseOnly = (element) => [...element.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
      .every((inner) => inner.tabIndex < 0 && element.contains(inner.closest('[aria-hidden="true"]')));
    const popup = '[data-testid="search-dropdown"], [data-testid="search-sources"], [data-testid="menu"], [data-testid="submenu"]';
    const leftOut = (rule, element) => (rule === 'nested-interactive' && mouseOnly(element))
      || (rule === 'color-contrast' && !!element.closest('.no-match'))
      || (rule === 'region' && !!element.closest(popup));
    const found = [];
    for (const violation of result.violations) {
      for (const node of violation.nodes) {
        if (!impacts.includes(node.impact || violation.impact) || leftOut(violation.id, node.element)) continue;
        found.push(`${violation.id} (${node.impact || violation.impact}): ${node.target.join(' ')}`);
      }
    }
    return found;
  }, TAGS, IMPACTS);
}

const click = (frame, testid) => frame.evaluate((testid) => document.querySelector(`[data-testid="${testid}"]`).click(), testid);
const isShown = (frame, testid) => frame.evaluate((testid) => {
  const element = document.querySelector(`[data-testid="${testid}"]`);
  return !!element && !element.closest('[hidden]');
}, testid);
const shows = (frame, testid) => waitFor(() => isShown(frame, testid));
// (clickFor: a click the switcher ignored, as it hadn't seen itself visible long enough yet on a busy machine, is made again)
async function openView(frame, view, shown) {
  expect(await clickFor(() => frame.$('[data-testid="menu-button"]'), () => isShown(frame, `${view}-button`))).toBe(true);
  await clickFor(() => frame.$(`[data-testid="${view}-button"]`), () => isShown(frame, shown));
  expect(await shows(frame, shown)).toBe(true);
}

// The surfaces that need something before the switcher opens: the update notice shows at the first open since the browser
// started (as if it had just started).
const BEFORE_OPEN = {
  'the update notice': () => extension.run(() => chrome.storage.session.remove('updateOpened')),
};
async function openVersion(frame) {
  await openView(frame, 'settings', 'settings-search');
  await click(frame, 'settings-tab-version');
  expect(await shows(frame, 'settings-version-notes')).toBe(true);
  expect(await shows(frame, 'whats-new-item')).toBe(true);
  // (its look, as the category shows, done: "Update now" is off meanwhile)
  expect(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="settings-version-update"]').disabled))).toBe(true);
}
const SURFACES = {
  'the cards': async () => {},
  // (as showAlert puts it up: a screenshot that failed, say; hidden again after)
  'a notice over the cards': async (frame) => {
    await frame.evaluate(() => {
      const alert = document.querySelector('[data-testid="alert"]'), button = document.querySelector('[data-testid="alert-button"]');
      document.querySelector('[data-testid="alert-text"]').textContent = 'This page can’t be captured.';
      button.textContent = 'Allow';
      button.hidden = false;
      alert.hidden = false;
    });
    return () => frame.evaluate(() => { document.querySelector('[data-testid="alert"]').hidden = true; });
  },
  'a search': async (frame, page) => {
    await frame.focus('[data-testid="search"]');
    await page.keyboard.type('alpha');
    expect(await shows(frame, 'search-dropdown')).toBe(true);
  },
  'the command palette': async (frame, page) => {
    await frame.focus('[data-testid="search"]');
    await chord(page, 'Control', 'KeyK');
    expect(await shows(frame, 'palette')).toBe(true);
    await page.keyboard.type('theme');
    await sleep(300);
  },
  'Settings': (frame) => openView(frame, 'settings', 'settings-search'),
  'Settings -> Storage': async (frame) => {
    await openView(frame, 'settings', 'settings-search');
    await click(frame, 'settings-tab-storage');
    expect(await shows(frame, 'settings-storage-row')).toBe(true);
  },
  'the history view': (frame) => openView(frame, 'history', 'history-day-group'),
  'a dialog': async (frame, page) => {
    await frame.focus('[data-testid="search"]');
    await runAction(frame, page, 'open links', 'open-links');
    expect(await shows(frame, 'links-form')).toBe(true);
  },
  'the update notice': async (frame) => { expect(await shows(frame, 'update-notice')).toBe(true); },
  'Settings -> Version': (frame) => openVersion(frame),
  // (no helper allowed, no folder chosen: the steps by hand)
  'the update?s progress dialog': async (frame) => {
    await openVersion(frame);
    await click(frame, 'settings-version-update');
    expect(await shows(frame, 'update-manual')).toBe(true);
    // (its backup's download gone after, finished or not: the header's download ring stays out of the next surfaces)
    return () => extension.run(async () => {
      for (const item of await chrome.downloads.search({ state: 'in_progress' })) await chrome.downloads.cancel(item.id).catch(() => {});
      await chrome.downloads.erase({});
    });
  },
};

const LOOKS = [
  ['dark', { theme: 'dark', lang: 'en' }],
  ['light', { theme: 'light', lang: 'en' }],
  ['right to left', { theme: 'dark', lang: 'he' }],
];

// What shows in a page (closed shadow roots, opened here by patching the content scripts' world, so axe can read them),
// started as the page's shortcut starts it. Left out there: region (they float over someone else's page, whose landmarks
// are its own).
async function openShadows(page) {
  await extension.run((url) => chrome.tabs.query({}).then((tabs) => Promise.all(tabs.filter((tab) => tab.url === url).map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: () => {
    if (Element.prototype.attachShadow.opened) return;
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }); };
    Element.prototype.attachShadow.opened = true;
  } })))), page.url());
}
const startInPage = (page, tool) => extension.run((url, tool) => chrome.tabs.query({}).then((tabs) => Promise.all(tabs.filter((tab) => tab.url === url).map((tab) => chrome.scripting.executeScript({
  target: { tabId: tab.id, frameIds: [0] }, args: [tool], func: (tool) => chrome.runtime.sendMessage({ type: 'tabazing:page-key', action: 'tool', tool }),
})))), page.url(), tool);
const shownInHost = (page, host, testid) => page.evaluate((host, testid) => {
  const element = document.querySelector(`[data-testid="${host}"]`)?.shadowRoot?.querySelector(`[data-testid="${testid}"]`);
  return !!element && !element.closest('[hidden]') && element.getBoundingClientRect().height > 0;
}, host, testid);
async function inPageViolations(page, host) {
  await sleep(400); // (it grows in)
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(AXE);
  return page.evaluate(async (host, tags, impacts) => {
    const result = await window.axe.run({ include: [[`[data-testid="${host}"]`]] }, { runOnly: { type: 'tag', values: tags }, rules: { region: { enabled: false } }, resultTypes: ['violations'] });
    return result.violations.flatMap((violation) => violation.nodes.filter((node) => impacts.includes(node.impact || violation.impact)).map((node) => `${violation.id} (${node.impact || violation.impact}): ${JSON.stringify(node.target)}`));
  }, host, TAGS, IMPACTS);
}
const IN_PAGE = {
  'Switch environment in the page': {
    host: 'environment-switcher-host', tool: 'environments', shown: 'environment-switcher-list',
    before: () => extension.run((url) => chrome.storage.local.set({ environments: [{ id: 'shop', name: 'Shop', bases: [{ id: 'here', url, label: 'Here' }, { id: 'live', url: 'https://shop.example', label: 'Live' }] }] }), servers.main),
    after: () => extension.run(() => chrome.storage.local.remove('environments')),
  },
  'Hide elements (its toolbar and panel)': { host: 'page-tools-host', tool: 'hide', shown: 'page-tools-hidden-panel' },
  'Site CSS & JS, with hidden elements': {
    host: 'site-code-host', tool: 'site-code', shown: 'site-code-hidden-rules',
    before: () => extension.run((url) => chrome.storage.local.set({ hiddenElements: { rules: [{ id: 'axe1', scope: 'site', target: url, selector: 'div.promo', label: { tag: 'div', text: 'Subscribe now' }, enabled: true, created: Date.now() }] } }), servers.main),
    after: () => extension.run(() => chrome.storage.local.remove('hiddenElements')),
  },
};
for (const [look, preferences] of LOOKS) {
  describe(look, () => {
    let page;
    beforeAll(async () => {
      await extension.run((patch) => chrome.storage.local.get('prefs').then((stored) => chrome.storage.local.set({ prefs: { ...(stored.prefs || {}), ...patch } })), preferences);
      page = await scenario.open('Home');
    }, 60_000);
    afterAll(async () => { await page?.close(); });
    for (const [surface, show] of Object.entries(SURFACES)) {
      it(`${surface}: nothing axe finds`, async () => {
        if (BEFORE_OPEN[surface]) await BEFORE_OPEN[surface]();
        const frame = await scenario.openSwitcher(page);
        let undo;
        try {
          undo = await show(frame, page);
          expect(await violations(frame)).toEqual([]);
        } finally {
          if (undo) await undo().catch(() => {});
          await closeShown(frame);
        }
      }, 60_000);
    }
    for (const [surface, { host, tool, shown, before, after }] of Object.entries(IN_PAGE)) {
      it(`${surface}: nothing axe finds`, async () => {
        if (before) await before();
        const inPage = await scenario.open(`InPage${tool.replace('-', '')}`);
        try {
          await openShadows(inPage);
          await startInPage(inPage, tool);
          expect(await waitFor(() => shownInHost(inPage, host, shown))).toBe(true);
          expect(await inPageViolations(inPage, host)).toEqual([]);
        } finally {
          await inPage.keyboard.press('Escape').catch(() => {});
          await inPage.close();
          if (after) await after();
        }
      }, 60_000);
    }
  });
}
