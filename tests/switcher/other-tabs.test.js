// "Put the other tabs to sleep" and "Mute the other tabs" (a card's menu, the palette): every tab in every window but this one.
import { describe, it, expect } from 'vitest';
import { key, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, toastButton } from '../helpers/quiet-boot.js';
import { menuLabels, menuItem, openSubmenu, chooseMenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';

const tab = (title, more = {}) => ({ title, url: `https://${title.toLowerCase().replace(/\s+/g, '-')}.example/`, ...more });
// This window: Alpha (shown), Bravo, Charlie (playing), Delta (pinned), Echo (asleep), Foxtrot. Another window: Far (shown
// there), Far two, Far loud (playing), Far muted (playing, muted).
const tabs = () => [tab('Alpha'), tab('Bravo'), tab('Charlie', { audible: true }), tab('Delta', { pinned: true }), tab('Echo', { discarded: true }), tab('Foxtrot')];
const otherWindow = () => {
  chrome._addWindow({ id: 2 });
  for (const more of [tab('Far', { active: true }), tab('Far two'), tab('Far loud', { audible: true }), tab('Far muted', { audible: true, mutedInfo: { muted: true } })]) chrome._addTab({ windowId: 2, ...more });
};
const idOf = (title) => chrome._data.tabs.find((x) => x.title === title).id;
async function fromMenu(switcher, title, label) {
  switcher.select(switcher.state.entries.findIndex((entry) => entry.tab && entry.tab.title === title));
  key('F10', { shiftKey: true });
  await chooseMenu(translate('actionMore'), label); // (a tab's menu: in More)
}
const sleepSent = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).find((message) => message && message.type === MESSAGE.SLEEP);

describe('put the other tabs to sleep', () => {
  it('every other tab of every window, but those shown, playing, pinned or asleep; they sleep as Windowful tabs closes', async () => {
    const switcher = await boot({ tabs: tabs(), beforeImport: otherWindow });
    await fromMenu(switcher, 'Bravo', translate('sleepOthers'));
    await waitFor(() => switcher.state.toSleep.size);
    expect([...switcher.state.toSleep].sort()).toEqual([idOf('Foxtrot'), idOf('Far two')].sort());
    expect(toastText()).toBe(translate('sleepLaterCount', { count: 2 }));
    expect(cardOf('Foxtrot').classList.contains('asleep')).toBe(true); // ("goes to sleep" on its card)
    expect(cardOf('Bravo').classList.contains('asleep')).toBe(false);
    switcher.finish('cancel');
    expect(sleepSent().tabIds.sort()).toEqual([idOf('Foxtrot'), idOf('Far two')].sort());
  });

  it('Undo keeps them awake', async () => {
    const switcher = await boot({ tabs: tabs(), beforeImport: otherWindow });
    await switcher.sleepOthers(switcher.state.tabs.find((x) => x.title === 'Bravo'));
    toastButton().click();
    expect(switcher.state.toSleep.size).toBe(0);
    expect(toastText()).toBe(translate('sleepUndone'));
    expect(cardOf('Foxtrot').classList.contains('asleep')).toBe(false);
  });

  it('none left to put to sleep: says so', async () => {
    const switcher = await boot({ tabs: [tab('Alpha'), tab('Bravo', { audible: true }), tab('Charlie', { pinned: true })] });
    await fromMenu(switcher, 'Bravo', translate('sleepOthers'));
    await waitFor(() => toastText() === translate('othersSleepNone'));
    expect(switcher.state.toSleep.size).toBe(0);
  });

  it('the palette: the ones other than the tab Windowful tabs was opened over', async () => {
    const switcher = await boot({ tabs: tabs(), beforeImport: otherWindow });
    key('k', { code: 'KeyK', ctrlKey: true });
    const action = switcher.paletteActions().find((x) => x.id === 'sleep-others');
    expect(action.title()).toBe(translate('sleepOthers'));
    await switcher.runAction(action);
    expect([...switcher.state.toSleep].sort()).toEqual([idOf('Bravo'), idOf('Foxtrot'), idOf('Far two')].sort());
    expect(switcher.state.palette).toBe(null); // (back in the switcher: its cards show it)
  });
});

describe('mute the other tabs', () => {
  it('every other tab playing sound, in every window; Undo gives them their sound back', async () => {
    const switcher = await boot({ tabs: tabs(), beforeImport: otherWindow });
    await fromMenu(switcher, 'Charlie', translate('muteOthers'));
    await waitFor(() => toastText() === translate('mutedCount', { count: 1 }));
    expect(chrome.tabs.update.mock.calls.filter(([, options]) => options.muted !== undefined)).toEqual([[idOf('Far loud'), { muted: true }]]);
    chrome.tabs.update.mockClear();
    await switcher.muteOthers(switcher.state.tabs.find((x) => x.title === 'Alpha'));
    expect(chrome.tabs.update.mock.calls).toEqual([[idOf('Charlie'), { muted: true }]]); // (Far loud is muted now)
    toastButton().click();
    await waitFor(() => toastText() === translate('unmutedCount', { count: 1 }));
    expect(chrome._data.tabs.find((x) => x.title === 'Charlie').mutedInfo.muted).toBe(false);
  });

  it('none playing sound: says so, mutes nothing', async () => {
    const switcher = await boot({ tabs: [tab('Alpha'), tab('Bravo')] });
    key('k', { code: 'KeyK', ctrlKey: true });
    await switcher.runAction(switcher.paletteActions().find((x) => x.id === 'mute-others'));
    expect(toastText()).toBe(translate('othersMuteNone'));
    expect(chrome.tabs.update).not.toHaveBeenCalled();
  });

  it('a tab’s menu has both, last in its More', async () => {
    const switcher = await boot({ tabs: tabs() });
    switcher.select(1);
    key('F10', { shiftKey: true });
    await openSubmenu(translate('actionMore'));
    expect(menuLabels().slice(-2)).toEqual([translate('sleepOthers'), translate('muteOthers')]);
    expect(byTestId('menu-item-icon', menuItem(translate('sleepOthers')))).not.toBe(null);
  });
});
