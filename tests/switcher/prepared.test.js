// The prepared frame: loaded ahead in the page (invisible), it reads and draws the tabs with its standby token
// before any key is pressed, stays inert until a launch checks out, and then only shows what it drew (and redraws
// if anything changed meanwhile).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadPage, waitFor, tick, key, stopSwitcher } from '../helpers/switcher.js';
import { byTestId, allByTestId, titles, selectedTitle } from '../helpers/switcher-ui.js';
import { trackPageListeners } from '../helpers/page-listeners.js';
import { createStandby } from '../../utils/store.js';
import { MESSAGE, LIMITS } from '../../utils/constants.js';

let switcher = null;
const ownParent = Object.getOwnPropertyDescriptor(window, 'parent');
afterEach(() => {
  vi.useRealTimers();
  if (switcher) { switcher.state.done = true; switcher.state.holding = false; }
  switcher = null;
  stopSwitcher();
  Object.defineProperty(window, 'parent', ownParent);
  vi.unstubAllGlobals();
});

// Loads the frame as the overlay host does: it says "standby", the host answers with PREPARE and the standby token
// (`token`: another one, or none). Resolves once it has drawn (or after a while, if it doesn't).
// `grouped`: the titles of the tabs in group 7 ("Work"); `others`: those of the tabs in another window (2).
async function loadPrepared({ tabs = ['Alpha', 'Bravo', 'Charlie'], grouped = [], others = [], token, preferences } = {}) {
  loadPage();
  chrome._addWindow({ id: 1, focused: true });
  others.forEach((title, i) => chrome._addTab({ windowId: 2, active: i === 0, title, url: `https://${title.toLowerCase()}.example/` }));
  if (grouped.length) chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 });
  const made = tabs.map((title, i) => chrome._addTab({ windowId: 1, active: i === 0, title, url: `https://${title.toLowerCase()}.example/`, ...(grouped.includes(title) ? { groupId: 7 } : {}) }));
  await chrome.storage.local.set({ onb: { tour: true, flyout: true, at: Date.now() }, ...(preferences ? { prefs: preferences } : {}) });
  const standby = token === undefined ? await createStandby(made[0].id, 1) : token;
  const parent = { postMessage: vi.fn() };
  const fromParent = (data) => window.dispatchEvent(new MessageEvent('message', { data, source: parent }));
  parent.postMessage.mockImplementation((message) => {
    if (message && message.tabazing === 'standby' && standby) setTimeout(() => fromParent({ tabazing: 'prepare', token: standby }), 0);
  });
  Object.defineProperty(window, 'parent', { value: parent, configurable: true });
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  history.replaceState(null, '', '/switcher.html?standby=1');
  vi.resetModules();
  chrome._clearListeners();
  trackPageListeners(); // (a copy still waiting for its launch would take the next test's)
  switcher = await import('../../switcher.js');
  if (token === undefined) await waitFor(() => !byTestId('app').hidden && titles().length === tabs.length + others.length).catch(() => {});
  else await tick(60);
  // The launch: stored by the background, passed on by the host when a shortcut is pressed.
  const launch = async (context = {}) => {
    const launchToken = 'launch-' + Math.random().toString(36).slice(2);
    await chrome.storage.session.set({ launch: { token: launchToken, t: Date.now(), context: { sourceTab: made[0].id, window: 1, direction: 1, via: 'key', hold: false, state: 'normal', mode: 'overlay', ...context } } });
    fromParent({ tabazing: 'launch', token: launchToken });
    await waitFor(() => readyPosted(parent));
  };
  // The launch as the background also tells it, straight to the frame prepared for the tab (not through the page).
  const WORKER = { id: chrome.runtime.id };
  const direct = (context = {}, { tabId = made[0].id, sender = WORKER, launchToken = 'direct-' + Math.random().toString(36).slice(2) } = {}) => {
    chrome.runtime.onMessage._emit({
      type: MESSAGE.LAUNCH, tabId, launch: launchToken,
      context: { sourceTab: made[0].id, window: 1, direction: 1, via: 'key', hold: false, state: 'normal', mode: 'overlay', ...context },
    }, sender, () => {});
    return launchToken;
  };
  const fromWorker = (message) => chrome.runtime.onMessage._emit(message, WORKER, () => {});
  return { parent, made, launch, direct, fromWorker, fromParent };
}
const posted = (parent, type) => parent.postMessage.mock.calls.some(([message]) => message && message.tabazing === type);
const readyPosted = (parent) => posted(parent, 'ready');
const revealed = () => document.documentElement.classList.contains('revealed');

describe('prepared frame', () => {
  it('reads and draws the tabs before any launch, but does not say READY (so the page never shows it)', async () => {
    const { parent } = await loadPrepared();
    expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(readyPosted(parent)).toBe(false);
    expect(switcher.timings().prepare).toBeGreaterThanOrEqual(0);
  });

  it('once it has drawn it tells its page (PREPARED: a launch may put it on screen at once), and still shows nothing of itself', async () => {
    const { parent } = await loadPrepared();
    await waitFor(() => posted(parent, 'prepared'));
    expect(revealed()).toBe(false);
  });

  it('without a standby token that checks out it never says PREPARED', async () => {
    const { parent } = await loadPrepared({ token: 'guess' });
    expect(posted(parent, 'prepared')).toBe(false);
  });

  it('without a standby token that checks out it reads nothing', async () => {
    await loadPrepared({ token: 'guess' });
    expect(byTestId('app').hidden).toBe(true);
    expect(chrome.tabs.query).not.toHaveBeenCalled();
  });

  it('is inert before the launch: keys do nothing, and the background\'s "is one open?" goes unanswered', async () => {
    await loadPrepared();
    const before = switcher.state.selected;
    key('ArrowRight');
    key('Enter');
    expect(switcher.state.selected).toBe(before);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 1, hold: false }, { id: chrome.runtime.id }, respond);
    expect(respond).not.toHaveBeenCalled();
  });

  it('a launch shows what it drew, selecting the tab used before the current one', async () => {
    const { parent, launch } = await loadPrepared();
    await launch();
    expect(readyPosted(parent)).toBe(true);
    expect(switcher.CONTEXT.mode).toBe('overlay');
    expect(selectedTitle()).toBe('Bravo');
  });

  it('tabs used since it was drawn: Alt+W selects the one used just before this one, as of the launch', async () => {
    const { made, launch } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[1].id, made[2].id] });
    switcher.state.tabs.sort((first, second) => first.index - second.index); // drawn by that order: Alpha, Bravo, Charlie
    await chrome.storage.session.set({ mru: [made[0].id, made[2].id, made[1].id] }); // then Charlie, and back to Alpha
    await launch({ hold: true, direction: 1 });
    expect(selectedTitle()).toBe('Charlie'); // already when it shows
    await waitFor(() => !switcher.state.holding || titles()[1] === 'Charlie');
    expect(titles()).toEqual(['Alpha', 'Charlie', 'Bravo']);
    expect(selectedTitle()).toBe('Charlie');
  });

  it('the first card is picked again from what is read after the launch (a tab it has not drawn)', async () => {
    const { made, launch } = await loadPrepared();
    const delta = chrome._addTab({ windowId: 1, title: 'Delta', url: 'https://delta.example/' }); // opened, used, and back
    await chrome.storage.session.set({ mru: [made[0].id, delta.id, made[1].id, made[2].id] });
    await launch({ hold: true, direction: 1 });
    await waitFor(() => selectedTitle() === 'Delta');
    expect(titles()).toEqual(['Alpha', 'Delta', 'Bravo', 'Charlie']);
  });

  it('a group entered since it was prepared (in a switcher over another tab) is left when it opens from a tab outside it', async () => {
    const { launch } = await loadPrepared({ grouped: ['Bravo', 'Charlie'] });
    await chrome.storage.session.set({ group: { id: 7, t: Date.now() } });
    await launch({ direction: 0 });
    await waitFor(() => switcher.state.inGroup === null && byTestId('card-group'));
    await waitFor(async () => !(await chrome.storage.session.get('group')).group);
  });

  it('a letter typed while it reads the tabs again goes into the search box (as Chrome types it)', async () => {
    const { launch } = await loadPrepared();
    let release = null;
    chrome.tabs.query.mockImplementationOnce((...values) => new Promise((resolve) => { release = () => resolve(chrome.tabs.query(...values)); }));
    await launch({ direction: 0 });
    await waitFor(() => release);
    const event = key('g', { target: byTestId('search') });
    release();
    await tick(50);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(byTestId('search'));
  });

  it('a launch while it is still preparing shows once the cards are drawn, without waiting for Recently closed', async () => {
    let releaseClosed = null;
    chrome.sessions.getRecentlyClosed.mockImplementation(() => new Promise((resolve) => { releaseClosed = () => resolve([]); }));
    const { launch } = await loadPrepared();
    await waitFor(() => releaseClosed);
    const shown = await Promise.race([launch().then(() => true), tick(1000).then(() => false)]);
    releaseClosed();
    await tick(50);
    expect(shown).toBe(true);
  });

  it('Alt+E (direction 0) selects the current tab', async () => {
    const { launch } = await loadPrepared();
    await launch({ direction: 0 });
    expect(selectedTitle()).toBe('Alpha');
  });

  it('a launch that asks to show something (the toolbar button’s menu) shows it over what was drawn', async () => {
    const { launch } = await loadPrepared();
    await launch({ direction: 0, via: 'icon', show: 'settings' });
    await waitFor(() => switcher.settingsOpen());
    expect(byTestId('settings')).not.toBeNull();
  });

  it('Alt+Shift+J on its page (its launch shows the jump letters): every card has its letters at once, a tab opened meanwhile too', async () => {
    const { launch } = await loadPrepared();
    chrome._addTab({ windowId: 1, title: 'Delta', url: 'https://delta.example/' });
    await launch({ direction: 0, show: 'jump' });
    await waitFor(() => titles().includes('Delta'));
    expect(document.documentElement.classList.contains('jumping')).toBe(true);
    expect(switcher.state.jump.labels.size).toBe(4);
    expect(document.querySelectorAll('[data-testid="card-jump"]')).toHaveLength(4);
  });

  it('Alt+Shift+J on its page: the letters show once it has read the tabs again; a label typed meanwhile goes to its card, not into the search box', async () => {
    const { made, launch } = await loadPrepared();
    let release = null;
    chrome.tabs.query.mockImplementationOnce((...values) => new Promise((resolve) => { release = () => resolve(chrome.tabs.query(...values)); }));
    await launch({ direction: 0, show: 'jump' });
    await waitFor(() => release);
    expect(document.documentElement.classList.contains('jumping')).toBe(false); // (the cards are not current yet)
    const event = key('a', { code: 'KeyA', target: byTestId('search') });
    expect(event.defaultPrevented).toBe(true);
    release();
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[1].id, { active: true }); // ('a': the first card, not the current tab)
    expect(byTestId('search').value).toBe('');
    expect(switcher.state.jump).toBe(null);
  });

  it('asked for while it was still opening (Alt+Shift+J then: READY’s answer), the letters show once it has', async () => {
    const { parent, launch } = await loadPrepared();
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.READY ? { extra: 0, show: 'jump' } : undefined));
    await launch({ hold: true, direction: 1 });
    await waitFor(() => readyPosted(parent) && switcher.state.jump);
    expect(document.documentElement.classList.contains('jumping')).toBe(true);
    expect(switcher.state.holding).toBe(false); // (letting go of Alt switches to nothing now)
    expect(switcher.state.jump.labels.size).toBe(3);
  });

  it('a tab opened between preparing and the launch is drawn right after the launch', async () => {
    const { launch } = await loadPrepared();
    chrome._addTab({ windowId: 1, title: 'Delta', url: 'https://delta.example/' });
    await launch();
    await waitFor(() => titles().includes('Delta'));
    expect(titles()).toContain('Delta');
  });

  it('the tabs were used in another order since it prepared: the card selected is the one a fresh read gives', async () => {
    const { made, launch } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[2].id, made[1].id] }); // Charlie was used before Alpha, not Bravo
    await launch();
    await waitFor(() => selectedTitle() === 'Charlie');
    expect(selectedTitle()).toBe('Charlie');
  });

  it('...also when the cards stay as they are drawn (sorted by their order in the window)', async () => {
    await chrome.storage.local.set({ view: { sort: 'order' } });
    const { made, launch } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[2].id, made[1].id] });
    await launch();
    await waitFor(() => selectedTitle() === 'Charlie');
    expect(titles()).toEqual(['Alpha', 'Bravo', 'Charlie']);
  });

  it('a quick Alt+W tap (Alt let go before it had read the tabs again) switches to the tab a fresh read gives', async () => {
    const { made, direct, fromParent } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[2].id, made[1].id] });
    direct({ direction: 1, hold: true });
    fromParent({ tabazing: 'released' });
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[2].id, { active: true });
  });

  it('its tab shown again (a new standby token for it): it reads and draws again, still unseen', async () => {
    const { parent, made, fromParent } = await loadPrepared();
    await waitFor(() => posted(parent, 'prepared'));
    chrome._addTab({ windowId: 1, title: 'Delta', url: 'https://delta.example/' });
    const queries = chrome.tabs.query.mock.calls.length;
    fromParent({ tabazing: 'prepare', token: 'a-guess' });
    await tick(30);
    expect(chrome.tabs.query.mock.calls.length).toBe(queries); // a token that doesn't check out reads nothing
    fromParent({ tabazing: 'prepare', token: await createStandby(made[0].id, 1) });
    await waitFor(() => titles().includes('Delta'));
    expect(revealed()).toBe(false);
    expect(readyPosted(parent)).toBe(false);
    const again = chrome.tabs.query.mock.calls.length;
    fromParent({ tabazing: 'prepare', token: await createStandby(made[1].id, 1) }); // another tab's token: not this frame's
    await tick(30);
    expect(chrome.tabs.query.mock.calls.length).toBe(again);
  });

  it('a window named meanwhile shows its name after the launch', async () => {
    const { launch } = await loadPrepared({ others: ['Xray'], preferences: { allWindows: true } });
    const labels = () => allByTestId('window-label').map((label) => label.textContent);
    expect(labels()).toContain('Window 2');
    await chrome.storage.local.set({ windowNames: { 2: { name: 'Research', urls: [], t: 1 } } });
    await launch();
    await waitFor(() => labels().includes('Research'));
    expect(labels()).not.toContain('Window 2');
  });

  it('settings changed meanwhile are applied after the launch', async () => {
    const { launch } = await loadPrepared();
    await chrome.storage.local.set({ prefs: { theme: 'light' } });
    await launch();
    await waitFor(() => !switcher.state.done && document.documentElement.classList.contains('light'));
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('cards set to look otherwise meanwhile (Settings -> Cards) are drawn so after the launch', async () => {
    const { launch } = await loadPrepared();
    expect(byTestId('card-thumb')).not.toBe(null);
    await chrome.storage.local.set({ prefs: { cardPicture: 'none', cardButtons: 'none', cardSpacing: 'compact', dimAsleep: false } });
    await launch();
    await waitFor(() => !switcher.state.done && document.documentElement.classList.contains('spacing-compact') && !byTestId('card-thumb'));
    expect(document.documentElement.classList.contains('asleep-undimmed')).toBe(true);
    expect(allByTestId('card-tab').every((card) => !card.querySelector('button'))).toBe(true);
  });

  it('a workspace drawn in use that closed before the launch (in use no more): it opens on all tabs, not kept on screen as one closed while shown', async () => {
    const shop = { id: 'shop', name: 'Shop', color: 'green', key: 1, tabs: ['alpha', 'bravo', 'charlie', 'gone'].map((name) => ({ id: name, url: `https://${name}.example/`, title: name })) };
    await chrome.storage.local.set({ workspaces: { list: [shop], current: 'shop', last: null } });
    const { launch } = await loadPrepared();
    expect(allByTestId('card-member')).toHaveLength(1); // (drawn ahead: its view, its closed tab after its open ones)
    await chrome.storage.local.set({ workspaces: { list: [shop], current: null, last: 'shop' } });
    await launch();
    await waitFor(() => !byTestId('card-member'));
    expect(switcher.state.workspace).toBe(null);
    expect(switcher.state.workspaceLook).toBe(null);
    expect(byTestId('workspace-note').hidden).toBe(true);
  });

  it('after the launch, keys act and the background\'s "is one open?" is answered', async () => {
    const { launch } = await loadPrepared();
    await launch({ direction: 0 });
    await tick(20);
    key('ArrowRight');
    expect(selectedTitle()).toBe('Bravo');
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false }, { id: chrome.runtime.id }, respond);
    expect(respond).toHaveBeenCalledWith({ ok: true });
  });

  it('keys pressed while it reads the tabs again act once that is done', async () => {
    const { launch } = await loadPrepared();
    let release;
    // (the next call, once released, is answered as usual)
    chrome.tabs.query.mockImplementationOnce((...values) => new Promise((resolve) => { release = () => resolve(chrome.tabs.query(...values)); }));
    await launch({ direction: 0 });
    await waitFor(() => release);
    key('ArrowRight');
    expect(selectedTitle()).toBe('Alpha'); // waiting
    release();
    await waitFor(() => selectedTitle() === 'Bravo');
  });

  it('Alt+W, W while it opened, then Alt let go: the second press counts before the release (lands on Charlie)', async () => {
    const { parent, made, launch } = await loadPrepared();
    let answerReady;
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.READY ? new Promise((resolve) => { answerReady = resolve; }) : undefined));
    await launch({ hold: true, direction: 1 });
    window.dispatchEvent(new MessageEvent('message', { data: { tabazing: 'released' }, source: parent })); // Alt let go in the page
    await waitFor(() => answerReady);
    await tick(20);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    answerReady({ extra: 1 }); // the background kept the second W, pressed before the switcher could take it
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[2].id, { active: true });
  });
});

describe('prepared frame: the launch the background tells it straight', () => {
  it('shows it at once, without the page: selected, shown, READY said', async () => {
    const { parent, direct } = await loadPrepared();
    const token = direct({ direction: 0 });
    await waitFor(() => readyPosted(parent));
    expect(switcher.CONTEXT).toMatchObject({ mode: 'overlay', token, direction: 0 });
    expect(selectedTitle()).toBe('Alpha');
    expect(revealed()).toBe(true);
  });

  it('the stored launch is used up: the token its page passes on later opens nothing again', async () => {
    const { parent, made, direct, fromParent } = await loadPrepared();
    await chrome.storage.session.set({ launch: { token: 'both-ways', t: Date.now(), context: { sourceTab: made[0].id, window: 1, direction: 0, mode: 'overlay' } } });
    direct({ direction: 0 }, { launchToken: 'both-ways' });
    await waitFor(() => readyPosted(parent));
    await tick(10);
    expect(chrome.storage.session._data.has('launch')).toBe(false);
    const context = switcher.CONTEXT;
    fromParent({ tabazing: 'launch', token: 'both-ways' });
    await tick(20);
    expect(switcher.CONTEXT).toBe(context);
  });

  it('one for another tab, or not from the service worker (a sender with a tab is a page or another frame), is ignored', async () => {
    const { parent, made, direct } = await loadPrepared();
    direct({}, { tabId: made[0].id + 50 });
    direct({}, { sender: { id: chrome.runtime.id, tab: { id: made[0].id } } });
    direct({}, { sender: { id: 'another-extension' } });
    await tick(30);
    expect(readyPosted(parent)).toBe(false);
    expect(switcher.CONTEXT.token).toBeUndefined(); // (still the one it prepared with)
    expect(revealed()).toBe(false);
  });

  it('one that names no tab, or a popup window, opens nothing', async () => {
    const { parent, made } = await loadPrepared();
    const emit = (context) => chrome.runtime.onMessage._emit({ type: MESSAGE.LAUNCH, tabId: made[0].id, launch: 'x', context }, { id: chrome.runtime.id }, () => {});
    emit(null);
    emit({ sourceTab: -1, window: 1, mode: 'overlay' });
    emit({ sourceTab: made[0].id, window: 1, mode: 'window' });
    await tick(30);
    expect(readyPosted(parent)).toBe(false);
  });

  it('a frame that is not prepared for a tab (no standby token) takes none', async () => {
    const { parent, direct } = await loadPrepared({ token: 'guess' });
    direct();
    await tick(30);
    expect(readyPosted(parent)).toBe(false);
    expect(byTestId('app').hidden).toBe(true);
  });
});

describe('prepared frame: showing itself', () => {
  it('while the page\'s screenshot is being taken it stays unseen, and says READY only once told it is taken', async () => {
    const { parent, direct, fromWorker } = await loadPrepared();
    vi.useFakeTimers(); // (the wait for the screenshot is short: on a busy machine a real one could be over before it is looked at)
    const token = direct({ direction: 0, shot: true });
    for (let step = 0; step < 10 && !(switcher.CONTEXT.token === token && selectedTitle() === 'Alpha'); step++) await vi.advanceTimersByTimeAsync(5);
    expect(selectedTitle()).toBe('Alpha');
    await vi.advanceTimersByTimeAsync(20);
    expect(revealed()).toBe(false);
    expect(readyPosted(parent)).toBe(false);
    fromWorker({ type: MESSAGE.SHOT, launch: 'another-launch' });
    expect(revealed()).toBe(false);
    fromWorker({ type: MESSAGE.SHOT, launch: token });
    expect(revealed()).toBe(true);
    expect(readyPosted(parent)).toBe(true);
  });

  it('told the screenshot is taken before it has drawn: shows as soon as it has', async () => {
    const { parent, direct, fromWorker } = await loadPrepared();
    fromWorker({ type: MESSAGE.SHOT, launch: 'early' }); // (it can come before the launch has got here)
    direct({ direction: 0, shot: true }, { launchToken: 'early' });
    await waitFor(() => readyPosted(parent));
    expect(switcher.CONTEXT).toMatchObject({ token: 'early', shot: true });
    expect(revealed()).toBe(true);
  });

  it('never told: shows anyway once the background has stopped waiting too (it throws a later screenshot away)', async () => {
    const { direct } = await loadPrepared();
    let revealedAt = 0; // (when it shows, however long the test took to see it drawn)
    const watch = new MutationObserver(() => { if (!revealedAt && revealed()) revealedAt = Date.now(); });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const token = direct({ direction: 0, shot: true });
    await waitFor(() => switcher.CONTEXT.token === token && selectedTitle() === 'Alpha');
    await waitFor(() => revealedAt, { timeout: LIMITS.SHOT_WAIT_MILLISECONDS + 400 });
    watch.disconnect();
    expect(revealedAt - switcher.CONTEXT.at).toBeGreaterThanOrEqual(LIMITS.SHOT_WAIT_MILLISECONDS);
  });

  it('a launch called off (its page was too busy to show it: the popup window opens instead) ends it unseen and silent', async () => {
    const { parent, direct, fromWorker } = await loadPrepared();
    const token = direct({ direction: 0, shot: true });
    await waitFor(() => switcher.CONTEXT.token === token && selectedTitle() === 'Alpha');
    fromWorker({ type: MESSAGE.CANCEL, launch: token });
    expect(switcher.state.done).toBe(true);
    await tick(LIMITS.SHOT_WAIT_MILLISECONDS + 80);
    expect(revealed()).toBe(false);
    expect(readyPosted(parent)).toBe(false);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.CLOSED }));
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 1, hold: false }, { id: chrome.runtime.id }, respond);
    expect(respond).not.toHaveBeenCalled(); // (the popup answers from now on)
  });

  it('Alt let go before the launch got here (the page says so first): the quick tap still switches', async () => {
    const { made, direct, fromParent } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[1].id, made[2].id] });
    fromParent({ tabazing: 'released' });
    direct({ direction: 1, hold: true });
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[1].id, { active: true });
  });

  // (Chrome: its page puts a prepared frame on screen, with the keyboard, the moment the launch reaches the page; the
  // background's word of that launch can reach the frame after the key-up of a quick tap does)
  const altKey = (type, init = {}) => window.dispatchEvent(new KeyboardEvent(type, { key: 'Alt', code: 'AltLeft', bubbles: true, cancelable: true, ...init }));
  it('Alt let go in the frame itself before the launch got here (it already had the keyboard): the quick tap still switches', async () => {
    const { made, direct } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[1].id, made[2].id] });
    altKey('keyup');
    direct({ direction: 1, hold: true });
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[1].id, { active: true });
  });

  it('...but Alt pressed again before the launch got here is held: it stays open, holding, until Alt is let go', async () => {
    const { parent, made, direct } = await loadPrepared();
    await chrome.storage.session.set({ mru: [made[0].id, made[1].id, made[2].id] });
    altKey('keyup');
    altKey('keydown', { altKey: true });
    direct({ direction: 1, hold: true });
    await waitFor(() => readyPosted(parent) && chrome.runtime.sendMessage.mock.calls.some(([message]) => message && message.type === MESSAGE.READY));
    await tick(50);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(switcher.state.holding).toBe(true);
    altKey('keyup');
    await waitFor(() => chrome.tabs.update.mock.calls.length > 0);
    expect(chrome.tabs.update).toHaveBeenCalledWith(made[1].id, { active: true });
  });

  it('closing names the launch that is over, to the background and to its page', async () => {
    const { parent, direct } = await loadPrepared();
    const token = direct({ direction: 0 });
    await waitFor(() => readyPosted(parent));
    await switcher.finish('cancel');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.CLOSED, reason: 'cancel', launch: token }));
    expect(parent.postMessage).toHaveBeenCalledWith({ tabazing: 'close', token }, '*');
  });
});
