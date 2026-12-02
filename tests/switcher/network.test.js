// The network inspector's ways in from Windowful tabs: a tab card's menu (More ▸ Inspect network), the palette's action
// and the menu's (☰) button, each for a web page only, opening the inspector for that tab beside it.
import { describe, it, expect } from 'vitest';
import { waitFor } from '../helpers/switcher.js';
import { boot, byTestId, tabByTitle, entryByTitle, toastText } from '../helpers/quiet-boot.js';
import { menuLabels, openSubmenu, chooseMenu } from '../helpers/menus.js';
import { networkPageUrl } from '../../utils/network-open.js';
import { translate } from '../../utils/translations.js';

const TABS = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }, { title: 'Flags', url: 'chrome://flags/' }];
const opened = () => chrome.tabs.create.mock.calls.map((call) => call[0].url);

describe('the network inspector in Windowful tabs', () => {
  it('a web page’s card menu opens it for that tab (More ▸ Inspect network)', async () => {
    const switcher = await boot({ tabs: TABS });
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    await chooseMenu(translate('actionMore'), translate('networkInspect'));
    const tab = tabByTitle(switcher, 'B');
    await waitFor(() => opened().length);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: networkPageUrl(tab.id), openerTabId: tab.id, index: tab.index + 1 }));
  });

  it('a browser page’s card menu doesn’t offer it', async () => {
    const switcher = await boot({ tabs: TABS });
    switcher.cardMenu(entryByTitle(switcher, 'Flags'));
    await openSubmenu(translate('actionMore'));
    expect(menuLabels()).not.toContain(translate('networkInspect'));
  });

  it('the palette’s action inspects the tab Windowful tabs was opened from', async () => {
    const switcher = await boot({ tabs: TABS });
    const action = switcher.PALETTE_BY_ID.get('network');
    expect(action.when()).toBe(true);
    await switcher.runAction(action);
    await waitFor(() => opened().length);
    expect(opened()).toEqual([networkPageUrl(tabByTitle(switcher, 'A').id)]);
  });

  it('the menu’s (☰) button inspects it too; from a browser page it says it can’t', async () => {
    const switcher = await boot({ tabs: TABS });
    byTestId('network-button').click();
    await waitFor(() => opened().length);
    expect(opened()).toEqual([networkPageUrl(tabByTitle(switcher, 'A').id)]);
    expect(byTestId('network-button-label').textContent).toBe(translate('networkButton'));

    chrome.tabs.create.mockClear();
    const flags = await boot({ tabs: [{ title: 'Flags', url: 'chrome://flags/', active: true }, ...TABS.slice(0, 1)] });
    expect(flags.PALETTE_BY_ID.get('network').when()).toBe(false);
    byTestId('network-button').click();
    expect(toastText()).toBe(translate('networkCannotInspect', { browser: 'Chrome' }));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});
