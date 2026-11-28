// The switcher framed in a page in Firefox hears the tabs' events and the background's questions through its port to the
// background (utils/api-bridge.js). Firefox stops the background when it is unused, and that port with it: from then on
// nothing reaches the frame until it calls again. Open, it reads everything again at once (which starts the background
// again); a prepared frame, or one that has closed, reads nothing (the background may sleep: a launch reads all anyway).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadPage, waitFor, tick, stopSwitcher } from '../helpers/switcher.js';
import { boot, titles } from '../helpers/switcher-ui.js';
import { createStandby } from '../../utils/store.js';

// What the switcher gave onBackgroundStopped: called here as the bridge calls it when the port has closed.
const bridge = vi.hoisted(() => ({ stopped: [] }));
vi.mock('../../utils/api-bridge.js', async (importOriginal) => ({ ...(await importOriginal()), onBackgroundStopped: (listener) => bridge.stopped.push(listener) }));
const backgroundStopped = () => bridge.stopped.at(-1)();
const ownParent = Object.getOwnPropertyDescriptor(window, 'parent');
afterEach(() => { bridge.stopped.length = 0; Object.defineProperty(window, 'parent', ownParent); vi.unstubAllGlobals(); });

const TABS = ['Alpha', 'Bravo', 'Charlie'].map((title) => ({ title, url: `https://${title.toLowerCase()}.example/` }));
// A tab closed, and one opened, while the background passed nothing on (no event reached the switcher).
function unheardChanges() {
  chrome._data.tabs.splice(chrome._data.tabs.findIndex((tab) => tab.title === 'Charlie'), 1);
  chrome._addTab({ windowId: 1, title: 'Delta', url: 'https://delta.example/' });
}

describe('the background stopped (Firefox)', () => {
  it('open: everything is read again, so a tab closed meanwhile goes and one opened shows', async () => {
    await boot({ tabs: TABS });
    expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    unheardChanges();
    expect(bridge.stopped).toHaveLength(1);
    backgroundStopped();
    await waitFor(() => titles().includes('Delta'));
    expect(titles()).toEqual(expect.arrayContaining(['Alpha', 'Bravo', 'Delta']));
    expect(titles()).not.toContain('Charlie');
  });

  it('closed: nothing is read again (the background may sleep)', async () => {
    const switcher = await boot({ tabs: TABS });
    switcher.state.done = true;
    chrome.tabs.query.mockClear();
    chrome.storage.session.get.mockClear();
    backgroundStopped();
    await tick(30);
    expect(chrome.tabs.query).not.toHaveBeenCalled();
    expect(chrome.storage.session.get).not.toHaveBeenCalled();
  });

  it('a prepared frame, not launched: nothing is read again (its launch reads everything)', async () => {
    loadPage();
    chrome._addWindow({ id: 1, focused: true });
    const made = TABS.map((tab, i) => chrome._addTab({ windowId: 1, active: i === 0, ...tab }));
    const standby = await createStandby(made[0].id, 1);
    const parent = { postMessage: vi.fn((message) => { if (message && message.tabazing === 'standby') setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { tabazing: 'prepare', token: standby }, source: parent })), 0); }) };
    Object.defineProperty(window, 'parent', { value: parent, configurable: true });
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    history.replaceState(null, '', '/switcher.html?standby=1');
    vi.resetModules();
    chrome._clearListeners();
    stopSwitcher();
    const switcher = await import('../../switcher.js');
    await waitFor(() => parent.postMessage.mock.calls.some(([message]) => message && message.tabazing === 'prepared'));
    expect(bridge.stopped).toHaveLength(1); // (it listens from then on)
    chrome.tabs.query.mockClear();
    backgroundStopped();
    await tick(30);
    expect(chrome.tabs.query).not.toHaveBeenCalled();
    switcher.state.done = true;
  });
});
