// "What’s new" (switcher.js showWhatsNew): the notes of the new versions, shown by themselves once after an update
// (never on a fresh install, never while Alt is held), and on asking: the palette, the menu (☰), a launch from the
// toolbar button's menu. The notes are a fixed list here (utils/changelog.js mocked), the version running 7.0.0.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE, CHANGELOG_URL } from '../../utils/constants.js';
import MANIFEST from '../../manifest.json';

const RELEASES = vi.hoisted(() => []);
vi.mock('../../utils/changelog.js', () => ({ RELEASES }));

const NOTES = [
  { version: '7.1.0', date: '2026-12-20', sections: [{ kind: 'added', items: ['Not installed yet.'] }] },
  { version: '7.0.0', date: '2026-12-10', sections: [
    { kind: 'added', items: ['**Workspaces** keep their tabs: `Alt+Shift+1`.', { text: 'Jump letters:', items: ['type a letter', { text: 'or two', items: ['deeper'] }] }] },
    { kind: 'fixed', items: ['See [the docs](https://example.com/docs) <img src=x onerror="window.hacked=1">'] },
  ] },
  { version: '6.30.0', date: '2026-12-08', sections: [{ kind: 'changed', items: ['Faster.'] }, { kind: 'security', items: ['Safer.'] }] },
  { version: '6.29.0', date: '2026-12-07', sections: [{ kind: 'deprecated', items: ['Old thing.'] }, { kind: 'removed', items: ['Older thing.'] }] },
  { version: '6.28.0', date: '2026-12-06', sections: [{ items: ['A change of no kind.'] }] },
  { version: '6.27.0', date: '2026-12-05', sections: [{ kind: 'fixed', items: ['f27'] }] },
  { version: '6.26.0', date: '2026-12-04', sections: [{ kind: 'fixed', items: ['f26'] }] },
  { version: '6.25.0', date: '2026-12-03', sections: [{ kind: 'fixed', items: ['f25'] }] },
  { version: '6.24.1', date: '2026-11-27', sections: [{ kind: 'fixed', items: ['f24'] }] },
];
const VERSION = '7.0.0';
const defaultTabs = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }];
const local = async (storageKey) => (await chrome.storage.local.get(storageKey))[storageKey];
const seen = async () => (await local('onb')).seen;
const modal = (switcher) => switcher.state.modal;
const versions = () => allByTestId('whats-new-version').map((heading) => heading.textContent);
const version = (number) => translate('whatsNewVersion', { version: number });
// Boots with version 7.0.0 running and these first-run flags (`onboard`): the tour done, unless they say otherwise.
const bootWith = ({ onboard = {}, context, preferences, beforeImport } = {}) => boot({
  tabs: defaultTabs, context, preferences,
  beforeImport: async () => {
    chrome.runtime.getManifest.mockReturnValue({ ...MANIFEST, version: VERSION });
    await chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true, ...onboard } });
    if (beforeImport) await beforeImport();
  },
});
const openPalette = () => key('k', { code: 'KeyK', ctrlKey: true });
async function runPaletteAction(switcher, id) {
  const i = switcher.state.palette.items.findIndex((item) => item.kind === 'action' && item.action.id === id);
  expect(i, id).toBeGreaterThanOrEqual(0);
  switcher.state.palette.highlighted = i;
  switcher.paletteHighlight();
  key('Enter');
  await tick(30);
}

beforeEach(() => { RELEASES.splice(0, Infinity, ...NOTES); });

describe('by itself, after an update', () => {
  it('shows the notes of the versions after the one seen, up to the one running, newest first; seen from then on', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.28.0' } });
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(byTestId('dialog-title').textContent).toBe(translate('whatsNewTitle'));
    expect(versions()).toEqual([version('7.0.0'), version('6.30.0'), version('6.29.0')]); // (7.1.0 isn't installed)
    expect(byTestId('whats-new-more')).toBeNull();
    expect(document.activeElement).toBe(byTestId('whats-new-close'));
    await vi.waitFor(async () => expect(await seen()).toBe(VERSION));
  });

  it('at most six versions; a note says there is more in All changes', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.24.1' } });
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(versions()).toEqual(['7.0.0', '6.30.0', '6.29.0', '6.28.0', '6.27.0', '6.26.0'].map(version));
    expect(byTestId('whats-new-more').textContent).toBe(translate('whatsNewMore'));
  });

  it('not on a fresh install: the tour comes first', async () => {
    const switcher = await bootWith({ onboard: { tour: false, seen: VERSION } });
    await waitFor(() => modal(switcher) === 'tour');
    switcher.endTour();
    await tick(400);
    expect(modal(switcher)).toBe(null);
    expect(await seen()).toBe(VERSION);
  });

  it('nothing when the running version’s notes were seen, or when no version is known', async () => {
    let switcher = await bootWith({ onboard: { seen: VERSION } });
    await tick(450);
    expect(modal(switcher)).toBe(null);
    switcher = await bootWith({ onboard: {} });
    await tick(450);
    expect(modal(switcher)).toBe(null);
    expect(await local('onb')).toEqual({ at: 1, tour: true, flyout: true }); // (nothing written: the background sets it at an update)
  });

  it('never while Alt is still held from Alt+Q: letting go switches, and the notes wait for the next open', async () => {
    let switcher = await bootWith({ onboard: { seen: '6.28.0' }, context: { hold: true, direction: -1 } });
    await tick(600);
    expect(modal(switcher)).toBe(null);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true }));
    await waitFor(() => switcher.state.done);
    await tick(300);
    expect(modal(switcher)).toBe(null);
    expect(await seen()).toBe('6.28.0');
    // Alt+E (stay open) while held: they show once Alt is no longer held.
    switcher = await bootWith({ onboard: { seen: '6.28.0' }, context: { hold: true, direction: -1 } });
    await tick(400);
    expect(modal(switcher)).toBe(null);
    key('e', { code: 'KeyE', altKey: true });
    await waitFor(() => modal(switcher) === 'whats-new');
  });

  it('not over a search being typed (they show at a later open)', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.28.0' } });
    const search = byTestId('search');
    search.value = 'b';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(500);
    expect(modal(switcher)).toBe(null);
    expect(await seen()).toBe('6.28.0');
  });

  // (each opened just after Windowful tabs opened, before the notes' wait is over)
  it.each([
    ['the menu (☰)', () => byTestId('menu-button').click(), () => !byTestId('drawer-back').hidden],
    ['a card’s menu', () => key('F10', { shiftKey: true }), () => byTestId('menu')],
    ['a rename, with what is typed in it', () => { key('F2'); byTestId('rename-name').value = 'Typed'; }, () => byTestId('rename-name')?.value === 'Typed'],
    ['the big preview', () => key(' '), () => byTestId('big-preview')],
  ])('not over %s: it stays as it is, and the notes show at a later open', async (name, begin, stillThere) => {
    const switcher = await bootWith({ onboard: { seen: '6.28.0' } });
    begin();
    await tick(500);
    expect(modal(switcher)).toBe(null);
    expect(stillThere()).toBeTruthy();
    expect(await seen()).toBe('6.28.0');
  });

  it('nor over something opened while the notes were being read; asked for, they show over a small card (closing it)', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION } }); // (nothing new: nothing shows by itself)
    key('F2');
    byTestId('rename-name').value = 'Typed';
    expect(await switcher.showWhatsNew({ since: '6.28.0' })).toBe(false);
    expect(byTestId('rename-name').value).toBe('Typed');
    expect(modal(switcher)).toBe(null);
    expect(await switcher.showWhatsNew()).toBe(true); // (the palette, ☰: asked for)
    expect(modal(switcher)).toBe('whats-new');
    expect(byTestId('rename-editor')).toBe(null);
  });

  it('with no notes for the version running, nothing shows, and it counts as seen', async () => {
    RELEASES.splice(1, 1); // (no 7.0.0)
    const switcher = await bootWith({ onboard: { seen: '6.30.0' } });
    await vi.waitFor(async () => expect(await seen()).toBe(VERSION));
    expect(modal(switcher)).toBe(null);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});

describe('a dot while the new notes are unread', () => {
  const dots = () => ['menu-button-dot', 'whats-new-button-dot'].map((testid) => !byTestId(testid).hidden);
  const descriptions = () => ['menu-button', 'whats-new-button'].map((testid) => byTestId(testid).getAttribute('aria-description'));

  it('after an update, while Alt+Q is held (the notes wait): on ☰ and on its What’s new, which screen readers hear of', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.28.0' }, context: { hold: true, direction: -1 } });
    await waitFor(() => dots().every(Boolean));
    expect(descriptions()).toEqual(Array(2).fill(translate('whatsNewUnread', { version: VERSION })));
    expect(modal(switcher)).toBe(null);
  });

  it('…the notes not shown (a search typed at once): there until they are read from ☰, then gone', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.28.0' } });
    const search = byTestId('search');
    search.value = 'b';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => dots().every(Boolean));
    await tick(450);
    expect(modal(switcher)).toBe(null);
    byTestId('menu-button').click();
    byTestId('whats-new-button').click();
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(dots()).toEqual([false, false]);
    expect(descriptions()).toEqual([null, null]);
  });

  it('…shown by themselves: gone with them; at the next open none, as they were seen', async () => {
    let switcher = await bootWith({ onboard: { seen: '6.28.0' } });
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(dots()).toEqual([false, false]);
    await vi.waitFor(async () => expect(await seen()).toBe(VERSION));
    switcher = await bootWith({ onboard: { seen: VERSION } });
    await tick(30);
    expect(dots()).toEqual([false, false]);
  });

  it('none when the running version’s notes were seen, or no version is known (a fresh install, the tour first)', async () => {
    await bootWith({ onboard: { seen: VERSION } });
    await tick(30);
    expect(dots()).toEqual([false, false]);
    await bootWith({ onboard: {} });
    await tick(30);
    expect(dots()).toEqual([false, false]);
  });

  it('opened to show them (the toolbar button’s menu): no dot while they show, even when what is read at the start comes in after them (a browser’s locks: one queue per name)', async () => {
    try {
      const switcher = await bootWith({ onboard: { seen: '6.28.0' }, context: { show: 'whats-new', direction: 0, via: 'icon' }, beforeImport: () => {
        const queues = new Map();
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (name, task) => { const run = (queues.get(name) || Promise.resolve()).then(() => task()); queues.set(name, run.catch(() => {})); return run; } } });
        const data = chrome.storage.local._data;
        chrome.storage.local.get.mockImplementation(async (keys) => { // (a busy browser: the review counter's read takes a moment)
          if (keys === 'rv') await tick(0);
          const names = keys == null ? [...data.keys()] : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
          return Object.fromEntries(names.filter((name) => data.has(name)).map((name) => [name, structuredClone(data.get(name))]));
        });
      } });
      await waitFor(() => modal(switcher) === 'whats-new');
      await tick(100);
      expect(dots()).toEqual([false, false]);
      expect(descriptions()).toEqual([null, null]);
    } finally { delete navigator.locks; }
  });

  it('opened to show something else (Settings, from the toolbar button’s menu): the dot says the notes wait', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.29.0' }, context: { show: 'settings', direction: 0, via: 'icon' } });
    await waitFor(() => switcher.settingsOpen() && dots().every(Boolean));
    expect(modal(switcher)).toBe(null);
  });
});

describe('the dialog', () => {
  const open = async (options = {}) => {
    const switcher = await bootWith({ onboard: { seen: '6.27.0' }, ...options });
    await waitFor(() => modal(switcher) === 'whats-new');
    return switcher;
  };

  it('each version: its number and day in the interface’s language, its changes under headings by kind', async () => {
    await open();
    const [newest] = allByTestId('whats-new-release');
    expect(byTestId('whats-new-date', newest).textContent).toBe(new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 11, 10)));
    expect(byTestId('whats-new-date', newest).dateTime).toBe('2026-12-10');
    expect(allByTestId('whats-new-kind', newest).map((heading) => heading.textContent)).toEqual([translate('whatsNewAdded'), translate('whatsNewFixed')]);
    expect(allByTestId('whats-new-kind').map((heading) => heading.textContent)).toEqual(['whatsNewAdded', 'whatsNewFixed', 'whatsNewChanged', 'whatsNewSecurity', 'whatsNewDeprecated', 'whatsNewRemoved'].map((label) => translate(label)));
    const noKind = allByTestId('whats-new-release')[3]; // 6.28.0: its changes, without a heading
    expect(byTestId('whats-new-kind', noKind)).toBeNull();
    expect(byTestId('whats-new-item', noKind).textContent).toBe('A change of no kind.');
  });

  it('a change with points of its own has them as a list inside it, as deep as they go', async () => {
    await open();
    const jump = allByTestId('whats-new-item')[1];
    expect(jump.firstChild.textContent).toBe('Jump letters:');
    const points = byTestId('whats-new-subitems', jump);
    expect([...points.children].map((point) => point.firstChild.textContent)).toEqual(['type a letter', 'or two']);
    expect(byTestId('whats-new-subitem', byTestId('whats-new-subitems', points.children[1])).textContent).toBe('deeper');
  });

  it('Markdown: `code` and **bold** as such, links as their text; HTML in a note stays text', async () => {
    await open();
    const [workspaces, , docs] = allByTestId('whats-new-item');
    expect(workspaces.textContent).toBe('Workspaces keep their tabs: Alt+Shift+1.');
    expect(byTestId('whats-new-strong', workspaces).textContent).toBe('Workspaces');
    expect(byTestId('whats-new-code', workspaces).textContent).toBe('Alt+Shift+1');
    expect(docs.textContent).toBe('See the docs <img src=x onerror="window.hacked=1">');
    expect(byTestId('dialog').querySelector('img, a')).toBeNull();
    expect(window.hacked).toBeUndefined();
  });

  it('in another language: everything but the notes is translated; a note says they are in English', async () => {
    await open({ preferences: { lang: 'de' } });
    expect(byTestId('dialog-title').textContent).toBe('Neu in Windowful tabs');
    expect(byTestId('whats-new-english').textContent).toBe('Die Versionshinweise sind auf Englisch.');
    expect(byTestId('whats-new-version').textContent).toBe('Version 7.0.0');
    expect(byTestId('whats-new-date').textContent).toBe('10. Dezember 2026');
    expect(byTestId('whats-new-kind').textContent).toBe('Neu');
    expect(byTestId('whats-new-close').textContent).toBe('Verstanden');
    expect(byTestId('whats-new-items').lang).toBe('en');
  });

  it('in English, no such note', async () => {
    await open();
    expect(byTestId('whats-new-english')).toBeNull();
  });

  it('right to left (Arabic, Hebrew): the dialog turns round, the English notes read left to right', async () => {
    await open({ preferences: { lang: 'ar' } });
    expect(document.documentElement.dir).toBe('rtl');
    for (const list of allByTestId('whats-new-items')) expect([list.dir, list.lang]).toEqual(['ltr', 'en']);
    expect(byTestId('whats-new-body').dir).toBe('');
  });

  it('the notes are a region of the dialog the keyboard can scroll', async () => {
    await open();
    const body = byTestId('whats-new-body');
    expect(body.tabIndex).toBe(0);
    expect(body.getAttribute('role')).toBe('region');
    expect(body.getAttribute('aria-labelledby')).toBe('dlg-title');
    expect(byTestId('dialog').getAttribute('aria-labelledby')).toBe('dlg-title');
  });

  it('Got it closes it, and gives the focus back', async () => {
    const switcher = await open();
    byTestId('whats-new-close').click();
    expect(modal(switcher)).toBe(null);
    expect(byTestId('modal').hidden).toBe(true);
    expect(document.activeElement).toBe(byTestId('search'));
    expect(switcher.state.done).toBe(false);
  });

  it('Esc closes it, not the switcher', async () => {
    const switcher = await open();
    key('Escape');
    expect(modal(switcher)).toBe(null);
    expect(switcher.state.done).toBe(false);
  });

  it('All changes opens CHANGELOG.md on GitHub in a new tab beside the page, and closes the switcher', async () => {
    await open();
    expect(byTestId('whats-new-all').title).toBe(translate('whatsNewAllTitle'));
    byTestId('whats-new-all').click();
    await waitFor(() => closedMessage());
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: CHANGELOG_URL, windowId: 1, active: true });
    expect(closedMessage().reason).toBe('switch');
  });

  it('Tab goes round the notes, the two buttons and the grip that moves it, and stays in the dialog', async () => {
    const switcher = await open();
    expect(switcher.tabbables(switcher.focusLayer())).toEqual([byTestId('whats-new-body'), byTestId('whats-new-all'), byTestId('whats-new-close'), byTestId('dialog-grip')]);
    expect(document.activeElement).toBe(byTestId('whats-new-close'));
    byTestId('dialog-grip').focus();
    key('Tab'); // (from the last: round to the first; between them the browser's own Tab moves on)
    expect(document.activeElement).toBe(byTestId('whats-new-body'));
    key('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(byTestId('dialog-grip'));
  });

  it('the arrows, PgUp / PgDn, Home and End scroll the notes from the buttons too', async () => {
    const switcher = await open();
    const body = byTestId('whats-new-body');
    expect(key('ArrowDown').defaultPrevented).toBe(true);
    expect(body.scrollTop).toBe(40);
    key('ArrowDown');
    key('ArrowUp');
    expect(body.scrollTop).toBe(40);
    key('Home');
    expect(body.scrollTop).toBe(0);
    expect(key('ArrowDown', { ctrlKey: true }).defaultPrevented).toBe(false); // (not with a modifier)
    body.focus();
    expect(key('ArrowDown').defaultPrevented).toBe(false); // (on the notes, the browser scrolls them itself)
    expect(modal(switcher)).toBe('whats-new');
  });
});

describe('on asking', () => {
  it('the palette: What’s new, with the version running; the latest versions up to it, without "more"', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    openPalette();
    const row = byTestId('palette-list').querySelector('[data-action="whats-new"]');
    expect(byTestId('dropdown-title', row).textContent).toBe(translate('whatsNewMenu'));
    expect(byTestId('dropdown-subtitle', row).textContent).toBe(version(VERSION));
    await runPaletteAction(switcher, 'whats-new');
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(switcher.state.palette).toBe(null);
    expect(versions()).toEqual(['7.0.0', '6.30.0', '6.29.0', '6.28.0', '6.27.0', '6.26.0'].map(version));
    expect(byTestId('whats-new-more')).toBeNull();
  });

  it('the palette finds it by its words, in English too', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION }, preferences: { lang: 'fr' } });
    openPalette();
    for (const words of ['nouveaut', 'changelog', 'release notes']) {
      byTestId('palette-input').value = words;
      byTestId('palette-input').dispatchEvent(new Event('input', { bubbles: true }));
      await tick(40);
      expect(switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id === 'whats-new'), words).toBe(true);
    }
  });

  it('the menu (☰): its last item opens it; closing it gives the focus back to ☰', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    byTestId('menu-button').click();
    expect(byTestId('whats-new-button-label').textContent).toBe(translate('whatsNewMenu'));
    expect(byTestId('whats-new-button').title).toBe(translate('whatsNewTitle'));
    byTestId('whats-new-button').click();
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(byTestId('drawer-back').hidden).toBe(true);
    key('Escape');
    expect(document.activeElement).toBe(byTestId('menu-button'));
  });

  it('a launch that asks for it (the toolbar button’s menu): shown after the first draw, and nothing else over it', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.29.0' }, context: { show: 'whats-new', direction: 0, via: 'icon' } });
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(versions()[0]).toBe(version('7.0.0'));
    await tick(500); // (firstRun shows nothing more: no second dialog, no tour)
    expect(modal(switcher)).toBe('whats-new');
    expect(allByTestId('whats-new-release')).toHaveLength(6);
    await vi.waitFor(async () => expect(await seen()).toBe(VERSION));
  });

  it('a launch that asks for Settings opens Settings, and no dialog comes over it', async () => {
    const switcher = await bootWith({ onboard: { seen: '6.29.0' }, context: { show: 'settings', direction: 0, via: 'icon' } });
    await waitFor(() => switcher.settingsOpen());
    await tick(500);
    expect(modal(switcher)).toBe(null);
    expect(await seen()).toBe('6.29.0'); // (the notes wait for an open of their own)
  });

  it('an open switcher the background asks (the toolbar button’s menu again) shows it, leaving the palette', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    openPalette();
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'whats-new' }, { id: chrome.runtime.id }, respond);
    expect(respond).toHaveBeenCalledWith({ ok: true });
    await waitFor(() => modal(switcher) === 'whats-new');
    expect(switcher.state.palette).toBe(null);
    switcher.closeDialog();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'settings' }, { id: chrome.runtime.id }, vi.fn());
    await waitFor(() => switcher.settingsOpen());
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'settings' }, { id: chrome.runtime.id }, vi.fn());
    await tick(30);
    expect(switcher.settingsOpen()).toBe(true); // (asked again: it stays open)
  });

  it('what to show is checked: anything else is ignored', async () => {
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    for (const show of ['backup', 'toString', '__proto__']) switcher.showAtLaunch(show);
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'hasOwnProperty' }, { id: chrome.runtime.id }, vi.fn());
    await tick(30);
    expect(modal(switcher)).toBe(null);
    expect(switcher.settingsOpen()).toBe(false);
  });

  it('asked for while it was still loading (READY’s answer): shown once it has opened', async () => {
    const switcher = await bootWith({
      onboard: { seen: VERSION },
      beforeImport: () => chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.READY ? { extra: 0, show: 'whats-new' } : undefined)),
    });
    await waitFor(() => modal(switcher) === 'whats-new');
  });

  it('with no notes here at all, every version’s changes on GitHub instead', async () => {
    RELEASES.splice(0, Infinity);
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    openPalette();
    await runPaletteAction(switcher, 'whats-new');
    await waitFor(() => closedMessage());
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: CHANGELOG_URL, windowId: 1, active: true });
  });

  it('notes it can’t draw: a message says so, and no dialog is left half drawn', async () => {
    RELEASES.splice(0, Infinity, { version: VERSION, date: '2026-12-10', sections: null });
    const switcher = await bootWith({ onboard: { seen: VERSION } });
    openPalette();
    await runPaletteAction(switcher, 'whats-new');
    await waitFor(() => toastText() === translate('actionFailed'));
    expect(modal(switcher)).toBe(null);
  });
});
