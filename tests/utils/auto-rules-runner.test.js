// The auto rules' background side (utils/auto-rules-runner.js): the watcher registered for the rules' sites only, what a
// page reports downloaded once per rule, the throttle's pause, private windows, and the buttons' actions.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { KEY } from '../../utils/constants.js';

vi.mock('../../utils/media-downloads.js', async (importOriginal) => ({
  ...(await importOriginal()),
  downloadMedia: vi.fn(async (tabId, files) => ({ managed: files.length })),
  probeFile: vi.fn(async (url) => (url.includes('missing') ? null : { size: url.includes('big') ? 5_000_000 : 1000 })),
}));
const { downloadMedia } = await import('../../utils/media-downloads.js');
const { syncAutoRules, autoRulesFound, autoRulesAction, autoRulesFromPage, watchAutoRules } = await import('../../utils/auto-rules-runner.js');

const tab = (fields = {}) => ({ id: 7, url: 'https://photos.example.com/feed', title: 'Feed', incognito: false, ...fields });
const saveRules = (rules) => chrome.storage.local.set({ [KEY.AUTO_RULES]: rules });
const rule = (fields = {}) => ({ id: 'wide', name: 'Wide', host: '*.example.com', collect: ['images'], conditions: { minWidth: 1500 }, when: 'new', ...fields });
const picture = (name, width) => ({ url: `https://cdn.example.com/${name}.jpg`, kind: 'image', width, height: 800 });
const downloadedUrls = () => downloadMedia.mock.calls.flatMap(([, files]) => files.map((file) => file.url));

beforeEach(() => { downloadMedia.mockClear(); });

describe('the watcher', () => {
  it('is registered for the sites of the rules that run by themselves, and unregistered when none do', async () => {
    await saveRules([rule(), rule({ id: 'other', host: 'pictures.test', when: 'button' })]);
    expect(await syncAutoRules()).toBe(1);
    const [script] = await chrome.scripting.getRegisteredContentScripts({ ids: ['tabazing-auto-rules'] });
    expect(script.js).toEqual(['auto-rules-watch.js']);
    expect(script.matches).toEqual(['*://*.example.com/*']); // (the site itself too)
    await saveRules([rule({ enabled: false })]);
    expect(await syncAutoRules()).toBe(0);
    expect(await chrome.scripting.getRegisteredContentScripts({ ids: ['tabazing-auto-rules'] })).toEqual([]);
  });

  it('is put in the open pages of a rule\'s site when asked', async () => {
    chrome._data.tabs.push({ id: 31, windowId: 1, url: 'https://www.example.com/a', incognito: false }, { id: 32, windowId: 1, url: 'https://elsewhere.test/', incognito: false });
    await saveRules([rule()]);
    chrome.scripting.executeScript.mockClear();
    await syncAutoRules({ inject: true });
    expect(chrome.scripting.executeScript.mock.calls.map(([call]) => call.target.tabId)).toEqual([31]);
  });

  it('hears its page\'s rules, none in a private window unless allowed there and ticked', async () => {
    await saveRules([rule(), rule({ id: 'private', privateWindows: true })]);
    expect((await autoRulesFromPage(tab(), { action: 'hello' })).rules.map((x) => x.id)).toEqual(['wide', 'private']);
    expect((await autoRulesFromPage(tab({ incognito: true }), { action: 'hello' })).rules).toEqual([]);
    chrome.extension.isAllowedIncognitoAccess.mockResolvedValue(true);
    expect((await autoRulesFromPage(tab({ incognito: true }), { action: 'hello' })).rules.map((x) => x.id)).toEqual(['private']);
    expect((await autoRulesFromPage(tab({ url: 'https://elsewhere.test/' }), { action: 'hello' })).rules).toEqual([]);
  });
});

describe('what a page reports', () => {
  it('downloads what matches once per rule (remembered), in its folder, saying so once for the lot', async () => {
    const downloaded = vi.fn();
    watchAutoRules({ downloaded });
    await saveRules([rule({ id: 'once', folder: 'big/{site}' })]);
    const items = [picture('large', 2000), picture('small', 600), { url: 'https://cdn.example.com/clip.mp4', kind: 'video' }];
    expect(await autoRulesFound(tab(), { phase: 'load', items, visit: 'v1' })).toEqual({ ok: true, started: 1 });
    expect(downloadedUrls()).toEqual(['https://cdn.example.com/large.jpg']);
    expect(downloadMedia.mock.calls[0][2]).toMatchObject({ folder: 'big/photos.example.com', start: 'queue' });
    // (a reload: a new visit, the same files)
    expect(await autoRulesFound(tab(), { phase: 'load', items, visit: 'v2' })).toEqual({ ok: true, started: 0 });
    expect(await autoRulesFound(tab(), { phase: 'new', items: [picture('later', 1800)], visit: 'v2' })).toEqual({ ok: true, started: 1 });
    expect(downloadMedia).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(downloaded).toHaveBeenCalledWith(expect.objectContaining({ rule: expect.objectContaining({ id: 'once' }), count: 2, images: true })), { timeout: 4000 });
    expect(downloaded).toHaveBeenCalledTimes(1);
    const list = await autoRulesAction({ action: 'list' });
    expect(list.stats.once).toEqual({ count: 2, last: expect.any(Number) });
    await autoRulesAction({ action: 'forget', id: 'once' });
    expect((await autoRulesAction({ action: 'list' })).stats.once.count).toBe(0);
  });

  it('leaves what comes later to "new" rules, and asks the server for sizes when a rule says how big', async () => {
    await saveRules([rule({ id: 'onload', when: 'load', conditions: {} }), rule({ id: 'sized', collect: ['archives'], conditions: { minSize: 1_000_000 } })]);
    expect(await autoRulesFound(tab(), { phase: 'new', items: [picture('fresh', 100)], visit: 'v3' })).toEqual({ ok: true, started: 0 });
    const archives = ['https://cdn.example.com/big.zip', 'https://cdn.example.com/small.zip', 'https://cdn.example.com/missing.zip'].map((url) => ({ url }));
    expect(await autoRulesFound(tab(), { phase: 'load', items: archives, visit: 'v3' })).toEqual({ ok: true, started: 1 });
    expect(downloadedUrls()).toEqual(['https://cdn.example.com/big.zip']);
  });

  it('pauses a rule that fires far too often, with a toast, and downloads nothing more', async () => {
    const paused = vi.fn();
    watchAutoRules({ paused });
    await saveRules([rule({ id: 'busy', perMinute: 2, conditions: {} })]);
    expect((await autoRulesFound(tab(), { phase: 'load', items: [picture('a', 10), picture('b', 10)], visit: 'v4' })).started).toBe(2);
    expect((await autoRulesFound(tab(), { phase: 'new', items: [picture('c', 10), picture('d', 10), picture('e', 10)], visit: 'v4' })).started).toBe(0);
    expect(paused).toHaveBeenCalledWith(expect.objectContaining({ rule: expect.objectContaining({ id: 'busy' }) }));
    expect((await autoRulesAction({ action: 'list' })).rules[0].paused).toBe(true);
    expect((await autoRulesFound(tab(), { phase: 'new', items: [picture('f', 10)], visit: 'v4' })).started).toBe(0);
    // (turning it on again lifts the pause)
    await autoRulesAction({ action: 'toggle', id: 'busy', enabled: true });
    expect((await autoRulesAction({ action: 'list' })).rules[0].paused).toBe(false);
  });

  it('does nothing in a private window the extension may not run in', async () => {
    chrome.extension.isAllowedIncognitoAccess.mockResolvedValue(false);
    await saveRules([rule({ id: 'hidden', privateWindows: true, conditions: {} })]);
    expect(await autoRulesFound(tab({ incognito: true }), { phase: 'load', items: [picture('p', 10)], visit: 'v5' })).toEqual({ ok: true, started: 0 });
    expect(downloadMedia).not.toHaveBeenCalled();
  });
});

describe('the buttons', () => {
  it('save (a new one, else the same one changed), toggle by site, remove', async () => {
    expect(await autoRulesAction({ action: 'save', rule: { host: 'nothing' } })).toEqual({ ok: false, error: 'host' });
    const { id } = await autoRulesAction({ action: 'save', rule: rule({ id: undefined }) });
    await autoRulesAction({ action: 'save', rule: { ...rule(), id, name: 'Renamed' } });
    let { rules } = await autoRulesAction({ action: 'list' });
    expect(rules.map((x) => x.name)).toEqual(['Renamed']);
    expect((await autoRulesAction({ action: 'site', url: 'https://www.example.com/x' })).rules).toHaveLength(1);
    await autoRulesAction({ action: 'site-toggle', url: 'https://www.example.com/x', enabled: false });
    expect((await autoRulesAction({ action: 'list' })).rules[0].enabled).toBe(false);
    await autoRulesAction({ action: 'remove', id });
    ({ rules } = await autoRulesAction({ action: 'list' }));
    expect(rules).toEqual([]);
  });

  it('a draft from picked items waits for the download page', async () => {
    expect(await autoRulesAction({ action: 'draft', url: 'https://photos.example.com/a', items: [picture('x', 1600)] })).toEqual({ ok: true });
    const { [KEY.AUTO_RULE_DRAFT]: draft } = await chrome.storage.session.get(KEY.AUTO_RULE_DRAFT);
    expect(draft.rule).toMatchObject({ host: '*.example.com', collect: ['images'], conditions: { minWidth: 1600 } });
  });

  it('test lists what would download in the open page, downloading nothing; run downloads it', async () => {
    chrome._data.tabs.push({ id: 41, windowId: 1, url: 'https://www.example.com/g', title: 'Gallery', active: true, incognito: false });
    chrome.tabs.sendMessage.mockImplementation(async () => ({ items: [picture('huge', 3000), picture('tiny', 100)] }));
    await saveRules([rule({ id: 'tested', when: 'button' })]);
    const test = await autoRulesAction({ action: 'test', rule: rule({ id: 'tested', when: 'button' }) });
    expect(test).toMatchObject({ ok: true, page: { title: 'Gallery' }, total: 2, count: 1, items: [{ url: 'https://cdn.example.com/huge.jpg', width: 3000 }] });
    expect(downloadMedia).not.toHaveBeenCalled();
    expect(await autoRulesAction({ action: 'run', id: 'tested' })).toMatchObject({ ok: true, started: 1 });
    expect(downloadedUrls()).toEqual(['https://cdn.example.com/huge.jpg']);
    expect(await autoRulesAction({ action: 'run', id: 'gone' })).toEqual({ ok: false, error: 'rule' });
  });
});
