// background.js + utils/link-preview-tabs.js: the link preview's background half: its one-time tokens, the rules that let
// the pages it shows be framed (only while it is open, only for the extension's own frames in its tab), its header's
// buttons, the right-click menu's "Preview link" and the palette's "Preview a link…".
import { describe, it, expect, vi } from 'vitest';
import { MESSAGE, KEY, PEEK_PAGE } from '../utils/constants.js';
import { flush, freshWorker, seed, fromSwitcherPage, send } from './helpers/background.js';
import { RULE_IDS } from '../utils/link-preview-tabs.js';

freshWorker();
const PEEK_URL = chrome.runtime.getURL(PEEK_PAGE);
const PEEK_FRAME = 7;
const fromFrame = (tab, frameId) => ({ id: chrome.runtime.id, url: tab.url, tab: structuredClone(tab), frameId });
const fromPeek = (tab, frameId = PEEK_FRAME) => ({ id: chrome.runtime.id, url: PEEK_URL, tab: structuredClone(tab), frameId });
async function ask(message, sender) {
  const { result, respond } = send({ type: MESSAGE.LINK_PREVIEW, ...message }, sender);
  if (result !== true) return result;
  for (let i = 0; i < 30 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}
const rules = () => [...chrome._data.sessionRules.values()];
const previews = () => chrome.storage.session._data.get(KEY.LINK_PREVIEWS) || {};
const shown = () => chrome.tabs.sendMessage.mock.calls.filter(([, message]) => message.type === MESSAGE.LINK_PREVIEW_SHOW).map(([tabId, message, options]) => ({ tabId, ...message, frameId: options && options.frameId }));
const pageAnswers = (reply) => chrome.tabs.sendMessage.mockImplementation(async (tabId, message) => (message.type === MESSAGE.LINK_PREVIEW_SHOW ? reply : undefined));
// An open preview on `tab`'s page: its top frame asked for it and its peek page claimed it.
async function openPreview(tab, url = 'https://refuses.test/page') {
  const { token, page } = await ask({ action: 'open', url }, fromFrame(tab, 0));
  const claim = await ask({ action: 'claim', token }, fromPeek(tab));
  return { token, page, claim };
}
// A peek page's port, as runtime.onConnect hands it over.
function peekPort(sender) {
  const listeners = { message: [], disconnect: [] };
  const port = {
    name: 'tabazing-peek', sender,
    postMessage: vi.fn(), disconnect: vi.fn(),
    onMessage: { addListener: (listener) => listeners.message.push(listener) },
    onDisconnect: { addListener: (listener) => listeners.disconnect.push(listener) },
    say: async (message) => { await Promise.all(listeners.message.map((listener) => listener(message))); await flush(); },
    gone: async () => { listeners.disconnect.forEach((listener) => listener()); await flush(10); },
  };
  chrome.runtime.onConnect._emit(port);
  return port;
}

describe('opening a preview', () => {
  it('the page’s top frame gets a one-time token and the peek page’s address; nothing is let framed yet', async () => {
    const { tab } = seed('https://site.test/list');
    const reply = await ask({ action: 'open', url: 'https://refuses.test/page' }, fromFrame(tab, 0));
    expect(reply).toEqual({ token: expect.stringMatching(/^[0-9a-f]{36}$/), page: PEEK_URL });
    expect(previews()[tab.id]).toEqual({ token: reply.token, url: 'https://refuses.test/page', claimed: false, frameId: -1, ruleIds: [] });
    expect(rules()).toEqual([]);
    expect(await ask({ action: 'open', url: 'javascript:alert(1)' }, fromFrame(tab, 0))).toEqual({ ok: false });
    expect(await ask({ action: 'warm' }, fromFrame(tab, 0))).toEqual({ page: PEEK_URL });
  });

  it('its peek page claims it once, with its token: it learns the link, and only now the framing rules are added', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await ask({ action: 'open', url: 'https://refuses.test/page' }, fromFrame(tab, 0));
    expect(await ask({ action: 'claim', token: 'wrong' }, fromPeek(tab))).toEqual({ ok: false });
    expect(await ask({ action: 'claim', token }, fromFrame(tab, 3))).toEqual({ ok: false }); // (a page's frame is no peek page)
    expect(rules()).toEqual([]);
    expect(await ask({ action: 'claim', token }, fromPeek(tab))).toEqual({ ok: true, url: 'https://refuses.test/page', tabId: tab.id, site: 'site.test' });
    expect(await ask({ action: 'claim', token }, fromPeek(tab, 9))).toEqual({ ok: false }); // (once)
    expect(previews()[tab.id]).toMatchObject({ claimed: true, frameId: PEEK_FRAME });
    expect(rules().length).toBe(3);
  });

  it('the rules: only frames the extension loads, in that tab; they take away X-Frame-Options and a frame-ancestors policy', async () => {
    const { tab } = seed('https://site.test/list');
    await openPreview(tab);
    const [frameOptions, policy, referer] = rules();
    const condition = { tabIds: [tab.id], initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] };
    for (const rule of rules()) {
      expect(rule.id).toBeGreaterThanOrEqual(RULE_IDS.FIRST);
      expect(rule.id).toBeLessThanOrEqual(RULE_IDS.LAST);
      expect(rule.condition).toMatchObject(condition);
      expect(Object.keys(rule.condition).sort()).toEqual(Object.keys(condition).concat(rule === policy ? ['responseHeaders'] : rule === referer ? ['requestDomains'] : []).sort());
    }
    expect(frameOptions.action).toEqual({ type: 'modifyHeaders', responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }] });
    expect(policy.action).toEqual({ type: 'modifyHeaders', responseHeaders: [{ header: 'content-security-policy', operation: 'remove' }] });
    expect(policy.condition.responseHeaders).toEqual([{ header: 'content-security-policy', values: ['*frame-ancestors*'] }]);
    expect(referer.condition.requestDomains).toEqual(['youtube-nocookie.com', 'youtube.com']);
    expect(referer.action).toEqual({ type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: 'https://site.test/' }] });
  });

  it('where the browser can’t match on a response header (older Chrome, Firefox), the policy rule matches without it', async () => {
    const { tab } = seed('https://site.test/list');
    chrome.declarativeNetRequest.updateSessionRules.mockImplementationOnce(async ({ addRules }) => { if (addRules.some((rule) => rule.condition.responseHeaders)) throw new Error('Unknown key responseHeaders'); });
    await openPreview(tab);
    const policy = rules().find((rule) => rule.action.responseHeaders && rule.action.responseHeaders[0].header === 'content-security-policy');
    expect(policy.condition).toEqual({ tabIds: [tab.id], initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] });
  });

  it('the media downloader’s rules (ids below the range) are left as they are, and two previews in two tabs have rules of their own', async () => {
    chrome._data.sessionRules.set(5, { id: 5, priority: 1, condition: {}, action: { type: 'block' } });
    const first = seed('https://one.test/').tab;
    const second = chrome._addTab({ url: 'https://two.test/' });
    await openPreview(first);
    await openPreview(second);
    expect(rules().filter((rule) => rule.id >= RULE_IDS.FIRST).length).toBe(6);
    expect(new Set(rules().filter((rule) => rule.id >= RULE_IDS.FIRST).map((rule) => rule.condition.tabIds[0]))).toEqual(new Set([first.id, second.id]));
    expect(await ask({ action: 'close', token: previews()[first.id].token }, fromFrame(first, 0))).toEqual({ ok: true });
    expect(rules().map((rule) => rule.condition.tabIds && rule.condition.tabIds[0])).toEqual([undefined, second.id, second.id, second.id]);
  });

  it('a page in a private window gets none', async () => {
    const { tab } = seed('https://site.test/', { incognito: true });
    chrome._data.tabs.find((x) => x.id === tab.id).incognito = true;
    expect(await ask({ action: 'open', url: 'https://refuses.test/' }, fromFrame({ ...tab, incognito: true }, 0))).toEqual({ ok: false });
    expect(previews()).toEqual({});
  });
});

describe('closing it', () => {
  it('the page closing it (with its token) ends it: its rules go; another token changes nothing', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await openPreview(tab);
    await ask({ action: 'close', token: 'other' }, fromFrame(tab, 0));
    expect(rules().length).toBe(3);
    await ask({ action: 'close', token }, fromFrame(tab, 2)); // (only the top frame's panel can)
    expect(rules().length).toBe(3);
    await ask({ action: 'close', token }, fromFrame(tab, 0));
    expect(rules()).toEqual([]);
    expect(previews()).toEqual({});
  });

  it('its peek page’s port: taken with the token; its going (the panel closed, the page gone) ends the preview', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await openPreview(tab);
    const stranger = peekPort(fromPeek(tab));
    await stranger.say({ token: 'nope' });
    expect(stranger.disconnect).toHaveBeenCalled();
    const port = peekPort(fromPeek(tab));
    await port.say({ token });
    expect(port.postMessage).toHaveBeenCalledWith({ ok: true });
    expect(rules().length).toBe(3);
    await port.gone();
    expect(rules()).toEqual([]);
    expect(previews()).toEqual({});
  });

  it('a port that isn’t the peek page’s is refused', async () => {
    const { tab } = seed('https://site.test/list');
    const port = peekPort(fromFrame(tab, 0));
    expect(port.disconnect).toHaveBeenCalled();
  });

  it('its tab closing ends it; so does the browser starting (none of the rules stays)', async () => {
    const { tab } = seed('https://site.test/list');
    await openPreview(tab);
    chrome.tabs.onRemoved._emit(tab.id, { windowId: tab.windowId, isWindowClosing: false });
    await flush(10);
    expect(rules()).toEqual([]);
    const other = chrome._addTab({ url: 'https://two.test/' });
    await openPreview(other);
    chrome._data.sessionRules.set(5, { id: 5, priority: 1, condition: {}, action: { type: 'block' } });
    chrome.runtime.onStartup._emit();
    await flush(20);
    expect(rules().map((rule) => rule.id)).toEqual([5]);
    expect(chrome.storage.session._data.has(KEY.LINK_PREVIEWS)).toBe(false);
  });

  it('a new preview in the same tab ends the one before', async () => {
    const { tab } = seed('https://site.test/list');
    const first = await openPreview(tab);
    const second = await openPreview(tab, 'https://other.test/');
    expect(second.claim.ok).toBe(true);
    expect(rules().length).toBe(3);
    expect(await ask({ action: 'tab', token: first.token, url: 'https://refuses.test/page' }, fromPeek(tab))).toEqual({ ok: false });
  });
});

describe('a frame’s link, the right-click menu and the palette: shown by the page’s top frame', () => {
  it('a link in a frame: the top frame is asked to show it (with a token), and says so', async () => {
    const { tab } = seed('https://site.test/list');
    pageAnswers({ ok: true });
    expect(await ask({ action: 'open', url: 'https://refuses.test/x' }, fromFrame(tab, 4))).toEqual({ ok: true });
    expect(shown()).toEqual([{ tabId: tab.id, type: MESSAGE.LINK_PREVIEW_SHOW, url: 'https://refuses.test/x', token: previews()[tab.id].token, page: PEEK_URL, frameId: 0 }]);
  });

  it('a page that doesn’t answer (no script there): no preview is kept', async () => {
    const { tab } = seed('https://site.test/list');
    expect(await ask({ action: 'open', url: 'https://refuses.test/x' }, fromFrame(tab, 4))).toEqual({ ok: false });
    expect(previews()).toEqual({});
  });

  it('the palette asks for one in its tab (and only an http(s) link)', async () => {
    const { tab } = seed('https://site.test/list');
    pageAnswers({ ok: true });
    expect(await ask({ action: 'open', url: 'https://a.test/', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: true });
    expect(shown().map((message) => [message.tabId, message.url])).toEqual([[tab.id, 'https://a.test/']]);
    expect(await ask({ action: 'open', url: 'file:///etc/passwd', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: false });
    expect(await ask({ action: 'open', url: 'https://a.test/' }, fromSwitcherPage())).toEqual({ ok: false });
  });

  it('"Preview link" in the right-click menu: in a preview on the page; where the page can’t show one, in a tab next to it', async () => {
    const { tab } = seed('https://site.test/list');
    pageAnswers({ ok: true });
    chrome.contextMenus.onClicked._emit({ menuItemId: 'link-preview', linkUrl: 'https://a.test/x', frameId: 0 }, structuredClone(tab));
    await vi.advanceTimersByTimeAsync(50); await flush(20);
    expect(shown().map((message) => message.url)).toEqual(['https://a.test/x']);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    pageAnswers(undefined);
    chrome.contextMenus.onClicked._emit({ menuItemId: 'link-preview', linkUrl: 'https://a.test/y', frameId: 0 }, structuredClone(tab));
    await vi.advanceTimersByTimeAsync(50); await flush(20);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://a.test/y', index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId });
  });
});

describe('its header’s buttons (the peek page, with its token)', () => {
  it('open in a tab: next to it (or at the end: Settings), and the preview closes', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await openPreview(tab);
    expect(await ask({ action: 'tab', token, url: 'https://refuses.test/later' }, fromPeek(tab))).toEqual({ ok: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://refuses.test/later', active: true, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
    expect(shown()).toEqual([{ tabId: tab.id, type: MESSAGE.LINK_PREVIEW_SHOW, close: true, token, frameId: 0 }]);
    expect(rules()).toEqual([]);
    await chrome.storage.local.set({ [KEY.PREFERENCES]: { linkPreviewNewTab: 'end' } });
    const again = await openPreview(tab);
    await ask({ action: 'tab', token: again.token, url: 'https://refuses.test/' }, fromPeek(tab));
    expect(chrome.tabs.create).toHaveBeenLastCalledWith({ url: 'https://refuses.test/', active: true, windowId: tab.windowId });
  });

  it('a background tab leaves the preview open; a new window closes it', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await openPreview(tab);
    expect(await ask({ action: 'background', token, url: 'https://refuses.test/page' }, fromPeek(tab))).toEqual({ ok: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://refuses.test/page', active: false }));
    expect(rules().length).toBe(3);
    expect(await ask({ action: 'window', token, url: 'https://refuses.test/page' }, fromPeek(tab))).toEqual({ ok: true });
    expect(chrome.windows.create).toHaveBeenCalledWith({ url: 'https://refuses.test/page', focused: true });
    expect(rules()).toEqual([]);
  });

  it('turn it off on this site: the page’s site (not the link’s) is kept, the preview closes, and the page says so', async () => {
    const { tab } = seed('https://www.site.test/list');
    const { token } = await openPreview(tab);
    expect(await ask({ action: 'off', token }, fromPeek(tab))).toEqual({ ok: true });
    await flush(20);
    expect(chrome.storage.local._data.get(KEY.PREFERENCES).linkPreviewOffSites).toEqual(['site.test']);
    expect(rules()).toEqual([]);
    const toast = chrome.tabs.sendMessage.mock.calls.find(([, message]) => message.type === MESSAGE.PAGE_TOAST);
    expect(toast[1].text).toContain('site.test');
  });

  it('without its token, from another frame, or a link that isn’t http(s): nothing', async () => {
    const { tab } = seed('https://site.test/list');
    const { token } = await openPreview(tab);
    expect(await ask({ action: 'tab', token: 'x', url: 'https://a.test/' }, fromPeek(tab))).toEqual({ ok: false });
    expect(await ask({ action: 'tab', token, url: 'https://a.test/' }, fromPeek(tab, 99))).toEqual({ ok: false });
    expect(await ask({ action: 'tab', token, url: 'javascript:alert(1)' }, fromPeek(tab))).toEqual({ ok: false });
    expect(await ask({ action: 'tab', token, url: 'https://a.test/' }, fromFrame(tab, PEEK_FRAME))).toEqual({ ok: false });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});
