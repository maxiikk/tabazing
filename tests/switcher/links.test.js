// "Open links…" (the palette): every address in a pasted text, each once, in this window, a new window or a new tab group.
import { describe, it, expect } from 'vitest';
import { key, tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';

const tabs = () => [{ title: 'Alpha', url: 'https://alpha.example/' }, { title: 'Bravo', url: 'https://bravo.example/' }];
const TEXT = 'Two for today: https://one.example/a and two.example/b, then https://one.example/a again.';
async function openDialog(switcher) {
  key('k', { code: 'KeyK', ctrlKey: true });
  await switcher.runAction(switcher.paletteActions().find((action) => action.id === 'open-links'));
  return byTestId('links-form');
}
const paste = (text) => { const box = byTestId('links-input'); box.value = text; box.dispatchEvent(new Event('input')); };
const created = () => chrome.tabs.create.mock.calls.map(([options]) => options);

describe('Open links…', () => {
  it('the palette opens it: a box to paste into (with the focus), how many links it has, where they open', async () => {
    const switcher = await boot({ tabs: tabs() });
    const action = switcher.paletteActions().find((x) => x.id === 'open-links');
    expect(action.title()).toBe(translate('paletteOpenLinks'));
    const form = await openDialog(switcher);
    expect(switcher.state.modal).toBe('links');
    expect(byTestId('dialog-title', form).textContent).toBe(translate('linksTitle'));
    expect(document.activeElement).toBe(byTestId('links-input'));
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count: 0 }));
    expect(byTestId('links-open').disabled).toBe(true);
    expect(byTestId('links-open').textContent).toBe(translate('linksOpen', { count: 0 }));
    expect(byTestId('links-where').getAttribute('role')).toBe('radiogroup');
    expect(allByTestId('links-where-label').map((x) => x.textContent)).toEqual([translate('linksHere'), translate('linksWindow'), translate('linksGroup')]);
    expect(byTestId('links-where-here').checked).toBe(true);
    paste(TEXT);
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count: 2 }));
    expect(byTestId('links-open').textContent).toBe(translate('linksOpen', { count: 2 }));
    expect(byTestId('links-open').disabled).toBe(false);
  });

  it('in this window: each one once, behind Windowful tabs (which stays, and shows them)', async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste(TEXT);
    chrome.tabs.create.mockClear();
    byTestId('links-form').requestSubmit();
    await waitFor(() => switcher.state.tabs.length === 4);
    expect(created()).toEqual([{ url: 'https://one.example/a', windowId: 1, active: false }, { url: 'https://two.example/b', windowId: 1, active: false }]);
    expect(switcher.state.modal).toBe(null);
    expect(switcher.state.done).toBe(false);
    expect(toastText()).toBe(translate('openedCount', { count: 2 }));
  });

  it('in a new window: one window with all of them, and Windowful tabs closes', async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste(TEXT);
    byTestId('links-where-window').click();
    byTestId('links-form').requestSubmit();
    await waitFor(() => closedMessage());
    expect(chrome.windows.create).toHaveBeenCalledWith({ url: ['https://one.example/a', 'https://two.example/b'], focused: true });
    expect(closedMessage().reason).toBe('switch');
  });

  it('in a new tab group: they open together, in a group of their own', async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste(TEXT);
    byTestId('links-where-group').click();
    byTestId('links-form').requestSubmit();
    await waitFor(() => switcher.state.groups.size === 1);
    const group = [...switcher.state.groups.values()][0];
    expect(switcher.state.tabs.filter((x) => x.groupId === group.id).map((x) => x.url)).toEqual(['https://one.example/a', 'https://two.example/b']);
    expect(toastText()).toBe(translate('groupAddedCount', { count: 2, name: switcher.groupName(group) }));
  });

  it('no tab groups in this browser: no such choice', async () => {
    const switcher = await boot({ tabs: tabs() });
    const group = chrome.tabs.group;
    delete chrome.tabs.group;
    try {
      await openDialog(switcher);
      expect(byTestId('links-where-group')).toBe(null);
      expect(allByTestId('links-where-option')).toHaveLength(2);
    } finally { chrome.tabs.group = group; }
  });

  it(`more than LINKS_CONFIRM at once: asked first (Back goes back, typing asks again); opened when asked again`, async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    const count = switcher.LINKS_CONFIRM + 1;
    paste(Array.from({ length: count }, (unused, i) => `https://many.example/${i}`).join('\n'));
    chrome.tabs.create.mockClear();
    byTestId('links-form').requestSubmit();
    expect(byTestId('links-count').textContent).toBe(translate('linksMany', { count }));
    expect(byTestId('links-cancel').textContent).toBe(translate('linksBack'));
    expect(document.activeElement).toBe(byTestId('links-open'));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    byTestId('links-cancel').click(); // Back
    expect(switcher.state.modal).toBe('links');
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count }));
    expect(byTestId('links-cancel').textContent).toBe(translate('cancel'));
    byTestId('links-form').requestSubmit();
    paste(byTestId('links-input').value + ' https://one-more.example/');
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count: count + 1 }));
    byTestId('links-form').requestSubmit();
    byTestId('links-form').requestSubmit();
    await waitFor(() => chrome.tabs.create.mock.calls.length === count + 1);
    expect(switcher.state.modal).toBe(null);
  });

  it('Ctrl+Enter in the box opens them; Enter alone is a new line; Esc and Cancel close it, opening nothing', async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste(TEXT);
    const box = byTestId('links-input');
    const enter = key('Enter', { target: box });
    expect(enter.defaultPrevented).toBe(false);
    expect(switcher.state.modal).toBe('links');
    chrome.tabs.create.mockClear();
    key('Escape', { target: box });
    expect(switcher.state.modal).toBe(null);
    await openDialog(switcher);
    byTestId('links-cancel').click();
    expect(switcher.state.modal).toBe(null);
    await openDialog(switcher);
    paste(TEXT);
    key('Enter', { target: byTestId('links-input'), ctrlKey: true });
    await waitFor(() => chrome.tabs.create.mock.calls.length === 2);
    expect(switcher.state.modal).toBe(null);
    await tick(10);
  });

  it('nothing found: nothing to open', async () => {
    const switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste('no links here, only README.md and e.g. Node.js');
    chrome.tabs.create.mockClear();
    byTestId('links-form').requestSubmit();
    expect(switcher.state.modal).toBe('links');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('file: addresses count only where the browser opens them for Windowful tabs (Chrome with access to files)', async () => {
    const text = 'file:///C:/notes.txt and https://one.example/';
    let switcher = await boot({ tabs: tabs() });
    await openDialog(switcher);
    paste(text);
    await tick(10);
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count: 1 })); // (off, as Chrome installs it)
    switcher = await boot({ tabs: tabs(), beforeImport: () => chrome.extension.isAllowedFileSchemeAccess.mockResolvedValue(true) });
    await openDialog(switcher);
    paste(text);
    await waitFor(() => byTestId('links-count').textContent === translate('linksCount', { count: 2 }));
    expect(chrome.extension.isAllowedFileSchemeAccess).toHaveBeenCalled();
  });

  it('pasted before the browser said files open: counted once it has', async () => {
    let allow;
    const switcher = await boot({ tabs: tabs(), beforeImport: () => chrome.extension.isAllowedFileSchemeAccess.mockImplementation(() => new Promise((resolve) => { allow = resolve; })) });
    await openDialog(switcher);
    paste('file:///C:/notes.txt https://one.example/ file:///C:/more.txt');
    expect(byTestId('links-count').textContent).toBe(translate('linksCount', { count: 1 }));
    allow(true);
    await waitFor(() => byTestId('links-count').textContent === translate('linksCount', { count: 3 }));
    expect(byTestId('links-open').textContent).toBe(translate('linksOpen', { count: 3 }));
  });

  it('a new window the browser refuses whole (one of its pages): made one by one, with those it opens', async () => {
    const switcher = await boot({ tabs: tabs() });
    chrome.windows.create.mockImplementation(async (options) => {
      const urls = [].concat(options.url);
      if (urls.some((url) => url.includes('refused'))) throw new Error('Cannot navigate to a file URL without local file access.');
      const browserWindow = chrome._addWindow({});
      urls.forEach((url, i) => chrome._addTab({ windowId: browserWindow.id, url, active: i === 0 }));
      return browserWindow;
    });
    chrome.tabs.create.mockClear();
    await switcher.openLinks(['https://refused.example/', 'https://one.example/', 'https://refused.example/again', 'https://two.example/'], 'window');
    expect(chrome.windows.create.mock.calls.map(([options]) => options.url)).toEqual([
      ['https://refused.example/', 'https://one.example/', 'https://refused.example/again', 'https://two.example/'], 'https://refused.example/', 'https://one.example/',
    ]);
    const windowId = chrome._data.windows[chrome._data.windows.length - 1].id;
    expect(created()).toEqual([{ url: 'https://refused.example/again', windowId, active: false }, { url: 'https://two.example/', windowId, active: false }]);
    expect(closedMessage().reason).toBe('switch');
  });

  it('a new window the browser refuses for every page: it says so, and Windowful tabs stays', async () => {
    const switcher = await boot({ tabs: tabs() });
    chrome.windows.create.mockRejectedValue(new Error('refused'));
    await expect(switcher.openLinks(['https://one.example/', 'https://two.example/'], 'window')).rejects.toThrow();
    expect(chrome.windows.create).toHaveBeenCalledTimes(3);
    expect(switcher.state.done).toBe(false);
  });

  it('a page the browser refuses is left out; when none opens it says so', async () => {
    const switcher = await boot({ tabs: tabs() });
    chrome.tabs.create.mockRejectedValue(new Error('refused'));
    await expect(switcher.openLinks(['https://one.example/'], 'here')).rejects.toThrow();
    await openDialog(switcher);
    paste('https://one.example/');
    byTestId('links-form').requestSubmit();
    await waitFor(() => toastText() === translate('actionFailed'));
  });
});
