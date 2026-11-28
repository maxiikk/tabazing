// Tabs opened in the background and not visited yet: "New" on their cards, their filter, the search's words, the setting.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf } from '../helpers/quiet-boot.js';
import { openCards, titleOf } from '../helpers/switcher-ui.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';

const tab = (title, more = {}) => ({ title, url: `https://${title.toLowerCase()}.example/`, ...more });
const tabs = () => [tab('Start'), tab('Article'), tab('Docs'), tab('Recipe')];
// `titles` are opened in the background and not looked at yet (`woken`: back from snooze besides).
const unseen = (titles, woken = []) => async () => {
  const idOf = (title) => chrome._data.tabs.find((x) => x.title === title).id;
  await chrome.storage.session.set({ [KEY.UNSEEN]: Object.fromEntries(titles.map((title) => [idOf(title), Date.now() - 60000])), [KEY.WOKEN]: Object.fromEntries(woken.map((title) => [idOf(title), Date.now()])) });
};

describe('not visited yet', () => {
  it('its card says "New" until it is looked at; one back from snooze says that instead', async () => {
    await boot({ tabs: tabs(), beforeImport: unseen(['Article', 'Recipe'], ['Recipe']) });
    expect(byTestId('card-unseen', cardOf('Article')).textContent).toBe(translate('unseenTag'));
    expect(byTestId('card-unseen', cardOf('Docs'))).toBe(null);
    expect(byTestId('card-unseen', cardOf('Recipe'))).toBe(null);
    expect(byTestId('card-woken', cardOf('Recipe'))).not.toBe(null);
  });

  it('its filter shows only those, with how many', async () => {
    await boot({ tabs: tabs(), beforeImport: unseen(['Article', 'Docs']) });
    const chip = byTestId('filter-unseen');
    expect(chip.title).toBe(translate('filterUnseen'));
    expect(byTestId('filter-count', chip).textContent).toBe('2');
    expect(chip.getAttribute('aria-label')).toBe(translate('chipAria', { name: translate('filterUnseen'), count: 2 }));
    chip.click();
    expect(openCards().map(titleOf)).toEqual(['Article', 'Docs']);
    expect(byTestId('filter-unseen').getAttribute('aria-pressed')).toBe('true');
  });

  it('the search finds them by "new" or "unvisited", and by the word in the language shown', async () => {
    const switcher = await boot({ tabs: tabs(), beforeImport: unseen(['Docs']) });
    for (const word of ['new', 'unvisited']) {
      switcher.state.query = word;
      switcher.deriveSearch();
      expect(switcher.state.found.map((entry) => entry.tab.title), word).toEqual(['Docs']);
    }
    const german = await boot({ tabs: tabs(), preferences: { lang: 'de' }, beforeImport: unseen(['Docs']) });
    german.state.query = 'ungesehen';
    german.deriveSearch();
    expect(german.state.found.map((entry) => entry.tab.title)).toEqual(['Docs']);
  });

  it('a group’s tile counts its tabs not visited yet', async () => {
    await boot({
      tabs: [tab('Start'), tab('One', { groupId: 7 }), tab('Two', { groupId: 7 }), tab('Three', { groupId: 7 })],
      beforeImport: async () => { chrome._addGroup({ id: 7, title: 'Reading', color: 'green', windowId: 1 }); await unseen(['One', 'Three'])(); },
    });
    const flag = byTestId('card-group-unseen', byTestId('card-group'));
    expect(byTestId('card-group-unseen-count', flag).textContent).toBe('2');
    expect(flag.getAttribute('aria-label')).toBe(translate('groupFlagUnseen', { count: 2 }));
  });

  it('Settings -> Cards off: no tag, no filter; the switch saves and shows it at once', async () => {
    const switcher = await boot({ tabs: tabs(), preferences: { markUnseen: false }, beforeImport: unseen(['Article']) });
    expect(allByTestId('card-unseen')).toEqual([]);
    expect(byTestId('filter-unseen')).toBe(null);
    await switcher.openSettings();
    const box = byTestId('settings-mark-unseen');
    expect(byTestId('settings-panel-cards').contains(box)).toBe(true);
    expect(byTestId('settings-mark-unseen-label').textContent).toBe(translate('settingsMarkUnseen'));
    expect(byTestId('settings-mark-unseen-note').textContent).toBe(translate('settingsMarkUnseenNote'));
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await vi.waitFor(async () => expect((await chrome.storage.local.get('prefs')).prefs.markUnseen).toBe(true));
    await waitFor(() => byTestId('card-unseen', cardOf('Article')));
  });

  it('look: a dot in the accent colour before the word', () => {
    const css = readFileSync('styles/switcher.css', 'utf8');
    expect(css).toMatch(/\.tag\.unseen::before \{[^}]*border-radius: 50%;[^}]*background: var\(--md-primary\);/);
  });
});
