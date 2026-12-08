// axe-core (the copy the Accessibility check uses, utils/vendor/) over the switcher itself in real Chrome: the cards, a
// search, the command palette, Settings, the history view and a dialog, in the dark theme, the light one and right to left
// (Hebrew). Anything moderate, serious or critical fails, listed as "<rule> (<impact>): <where>". What is left out, on purpose:
// - nested-interactive on a card or a row whose own buttons are the mouse's only (switcher.js mouseOnly: tabindex -1 and
//   aria-hidden, so the keyboard and screen readers meet only the card, with its menu and shortcuts for the same actions);
// - color-contrast in a card that doesn't match the search: it steps back on purpose (.no-match), the matches are shown in full;
// - region in what pops up over everything (the search's dropdown and its sources, menus): put next to the page's landmarks
//   so nothing clips them, each opened from and tied to the control that opens it (aria-controls, aria-haspopup).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { startServers, launch, sleep } from './helpers/harness.js';
import { Scenario, waitFor, chord, still, closeShown, runAction, clickFor } from './helpers/scenario.js';

const AXE = readFileSync(new URL('../../utils/vendor/axe.min.js', import.meta.url), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];
const IMPACTS = ['moderate', 'serious', 'critical'];

let servers, browser, extension, scenario;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launch());
  scenario = new Scenario({ browser, extension, server: servers });
  await scenario.skipFirstRun();
  for (const name of ['Alpha', 'Bravo', 'Charlie']) await scenario.open(name);
  await extension.run((base) => Promise.all(['One', 'Two'].map((name) => chrome.history.addUrl({ url: `${base}/p/${name}` }))), servers.main);
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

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
};

const LOOKS = [
  ['dark', { theme: 'dark', lang: 'en' }],
  ['light', { theme: 'light', lang: 'en' }],
  ['right to left', { theme: 'dark', lang: 'he' }],
];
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
  });
}
