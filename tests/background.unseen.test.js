// background.js: tabs opened in the background and not looked at yet ("New" on their cards).
import { describe, it, expect, beforeEach } from 'vitest';
import { KEY, LIMITS } from '../utils/constants.js';
import { environment, flush, freshWorker, seed } from './helpers/background.js';
import { getUnseen } from '../utils/store.js';

freshWorker();
const background = () => environment.background;
const since = async () => Object.keys(await getUnseen()).map(Number);
// The browser started a while ago (the tabs it puts back as it starts are not new).
beforeEach(() => chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - LIMITS.BROWSER_START_MILLISECONDS - 1 }));
const behind = (window, url = 'https://news.example/story') => chrome.tabs.create({ url, windowId: window.id, active: false });

describe('not visited yet', () => {
  it('a tab opened behind the one shown is marked, with when it opened, until it is looked at', async () => {
    const { w: window } = seed();
    const opened = await behind(window);
    await flush(20);
    expect(await getUnseen()).toEqual({ [opened.id]: Date.now() });
    chrome.tabs.onActivated._emit({ tabId: opened.id, windowId: window.id });
    await flush(20);
    expect(await getUnseen()).toEqual({});
  });

  it('not one opened in front, nor one of Windowful tabs’ own pages', async () => {
    const { w: window } = seed();
    await chrome.tabs.create({ url: 'https://front.example/', windowId: window.id, active: true });
    await behind(window, background().SWITCHER_URL + '?t=x');
    await flush(20);
    expect(await getUnseen()).toEqual({});
  });

  it('not the tabs the browser puts back as it starts', async () => {
    const { w: window } = seed();
    await chrome.storage.session.set({ [KEY.BOOT_AT]: Date.now() - 1000 });
    await behind(window);
    await flush(20);
    expect(await getUnseen()).toEqual({});
  });

  it('not a page a tab closed on a moment ago, coming back (an Undo, a window reopened); one closed longer ago is new again', async () => {
    const { w: window } = seed();
    await chrome.storage.local.set({ [KEY.CLOSED_LOG]: [{ url: 'https://news.example/story#comments', title: 'Story', favIconUrl: '', closedAt: Date.now() - 60000 }] });
    await behind(window);
    await flush(20);
    expect(await getUnseen()).toEqual({});
    await chrome.storage.local.set({ [KEY.CLOSED_LOG]: [{ url: 'https://news.example/story', title: 'Story', favIconUrl: '', closedAt: Date.now() - LIMITS.REOPENED_MILLISECONDS - 1 }] });
    const again = await behind(window);
    await flush(20);
    expect(await since()).toEqual([again.id]);
  });

  it('not when Settings -> Cards turns it off', async () => {
    const { w: window } = seed();
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { markUnseen: false } });
    await flush(10);
    await behind(window);
    await flush(20);
    expect(await getUnseen()).toEqual({});
  });

  it('not one looked at (or closed) before it could be marked', async () => {
    const { w: window } = seed();
    const tab = chrome._addTab({ windowId: window.id, url: 'https://quick.example/', active: true }); // (shown by the time it is asked about)
    chrome.tabs.onCreated._emit({ ...tab, active: false });
    const gone = chrome._addTab({ windowId: window.id, url: 'https://gone.example/' });
    chrome.tabs.onCreated._emit({ ...gone });
    chrome._data.tabs = chrome._data.tabs.filter((x) => x.id !== gone.id);
    await flush(20);
    expect(await getUnseen()).toEqual({});
  });

  it('forgotten when the tab closes; a tab the browser swaps for another keeps its mark', async () => {
    const { w: window } = seed();
    const first = await behind(window, 'https://one.example/');
    const second = await behind(window, 'https://two.example/');
    await flush(20);
    chrome.tabs.onRemoved._emit(first.id, { windowId: window.id, isWindowClosing: false });
    chrome.tabs.onReplaced._emit(999, second.id);
    await flush(20);
    expect(await since()).toEqual([999]);
  });
});
