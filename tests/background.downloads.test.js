// background.js + utils/download-watch.js: the download manager's background half (the toolbar icon while downloads run, the
// rules, what a finished one does, the list forgetting old ones, retry and download again).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MESSAGE, KEY, DOWNLOADS_ALARM, DOWNLOAD_RETRY_ALARM, DOWNLOAD_PLAN_ALARM } from '../utils/constants.js';
import { downloadNamed } from '../utils/download-names.js';
import { flush, freshWorker, seed, fromSwitcherPage, fromPage, send } from './helpers/background.js';

freshWorker();
afterEach(() => vi.unstubAllGlobals());

const settle = async () => { await flush(10); await vi.advanceTimersByTimeAsync(400); await flush(10); };
const setPreferences = async (preferences) => { await chrome.storage.local.set({ [KEY.PREFERENCES]: preferences }); await settle(); };
const running = (fields = {}) => chrome._addDownloadItem({ state: 'in_progress', bytesReceived: 250, totalBytes: 1000, fileSize: 0, endTime: undefined, ...fields });
const started = async (item) => { chrome.downloads.onCreated._emit(item); await settle(); };
async function finish(item, state = 'complete', fields = {}) {
  Object.assign(chrome._data.downloadItems.get(item.id), { state, bytesReceived: item.totalBytes, endTime: new Date().toISOString(), ...fields });
  chrome.downloads.onChanged._emit({ id: item.id, state: { previous: 'in_progress', current: state } });
  await settle();
}
const lastBadge = () => chrome.action.setBadgeText.mock.calls.at(-1)[0].text;
// The notes said on a page (download-toast.js, through scripting.executeScript): their words, in order.
const noteTexts = (tabId) => chrome.scripting.executeScript.mock.calls
  .filter(([options]) => options.args && options.args[0] && options.args[0].notes && (tabId === undefined || options.target.tabId === tabId))
  .flatMap(([options]) => options.args[0].notes.map((note) => note.text));
const downloadPage = () => ({ id: chrome.runtime.id, url: chrome.runtime.getURL('markup/download.html'), tab: { id: 99 } });
async function ask(message, sender = downloadPage()) {
  const { result, respond } = send({ type: MESSAGE.DOWNLOADS, ...message }, sender);
  if (result !== true) return undefined;
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}

describe('the toolbar icon while downloads run', () => {
  it('the badge counts them in its own colour, and goes back to the tabs once none runs', async () => {
    seed();
    const item = running();
    await started(item);
    expect(lastBadge()).toBe('↓1');
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: '#1a73e8' });
    await finish(item);
    expect(lastBadge()).toBe('1');
    expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: '#1B2A4A' });
  });

  it('counts the tabs all along when Settings says not to count downloads', async () => {
    seed();
    await setPreferences({ downloadBadge: false });
    await started(running());
    expect(lastBadge()).toBe('1');
  });

  it('draws a progress ring round the icon while they run, read again every second; the icon goes back after', async () => {
    const drawn = [];
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['png']) })));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 32, height: 32 })));
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(width) { this.width = width; }
      getContext() {
        const size = this.width;
        return new Proxy({}, { get: (target, name) => (name === 'getImageData' ? () => ({ size, fraction: drawn.at(-1) }) : name === 'arc' ? (...values) => drawn.push(values[4] === -Math.PI / 2 ? values[5] : null) : () => {}) });
      }
    });
    seed();
    const item = running();
    await started(item);
    const { imageData } = chrome.action.setIcon.mock.calls.at(-1)[0];
    expect(Object.keys(imageData)).toEqual(['16', '32']);
    chrome.action.setIcon.mockClear();
    chrome._data.downloadItems.get(item.id).bytesReceived = 750;
    await vi.advanceTimersByTimeAsync(1100);
    await flush(10);
    expect(chrome.action.setIcon).toHaveBeenCalledTimes(1); // (75 %: drawn again)
    await finish(item);
    expect(chrome.action.setIcon).toHaveBeenLastCalledWith({ path: { 16: 'icons/icon16.png', 32: 'icons/icon32.png' } });
  });
});

describe('a download that finishes', () => {
  it('is said on the page on screen, with a chime, when Settings says so; a cancelled one isn’t', async () => {
    const { tab } = seed('https://site.test/');
    await setPreferences({ downloadToast: true, downloadSound: true, downloadAutoResume: false });
    const item = running({ filename: 'C:\\Downloads\\report.pdf' });
    await started(item);
    await finish(item);
    await vi.advanceTimersByTimeAsync(1500);
    await flush(10);
    expect(noteTexts(tab.id)).toEqual(['Downloaded report.pdf']);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: tab.id, frameIds: [0] }, files: ['utils/draggable.js', 'utils/page-tool-ui.js', 'download-toast.js'] });
    expect(chrome.offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ url: 'markup/offscreen.html' }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.OFFSCREEN_CHIME });
    expect(chrome.offscreen.closeDocument).toHaveBeenCalled();
    chrome.scripting.executeScript.mockClear();
    await finish(running({ filename: 'C:\\Downloads\\big.iso' }), 'interrupted', { error: 'NETWORK_FAILED' });
    await finish(running({ filename: 'C:\\Downloads\\gone.iso' }), 'interrupted', { error: 'USER_CANCELED' });
    await vi.advanceTimersByTimeAsync(1500);
    await flush(10);
    expect(noteTexts(tab.id)).toEqual(['Couldn’t download big.iso']);
  });

  it('a burst is said as one note per kind, only the moments Settings chose', async () => {
    const { tab } = seed('https://site.test/');
    await setPreferences({ downloadToast: true, downloadToastEvents: ['finished'] });
    for (const name of ['a.zip', 'b.zip', 'c.zip']) await finish(running({ filename: 'C:\\Downloads\\' + name }));
    await finish(running(), 'interrupted', { error: 'SERVER_FORBIDDEN' });
    await vi.advanceTimersByTimeAsync(1500);
    await flush(10);
    expect(noteTexts(tab.id)).toEqual(['3 downloads finished']);
  });

  it('says nothing by default', async () => {
    seed('https://site.test/');
    const item = running();
    await finish(item);
    await vi.advanceTimersByTimeAsync(1500);
    expect(noteTexts()).toEqual([]);
    expect(chrome.offscreen.createDocument).not.toHaveBeenCalled();
  });

  it('opens in a tab when its type is chosen, the browser shows it, and Chrome may open files', async () => {
    seed('https://site.test/');
    await setPreferences({ downloadAutoOpen: ['document'] });
    await finish(running({ filename: 'C:\\My files\\a.pdf' }));
    expect(chrome.tabs.create).not.toHaveBeenCalled(); // ("Allow access to file URLs" is off)
    chrome.extension.isAllowedFileSchemeAccess.mockResolvedValue(true);
    await finish(running({ filename: 'C:\\My files\\a.pdf' }));
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'file:///C:/My%20files/a.pdf', active: false });
    chrome.tabs.create.mockClear();
    await finish(running({ filename: 'C:\\My files\\page.html' }));
    await finish(running({ filename: 'C:\\My files\\b.png' })); // (an image: not chosen)
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});

describe('rules', () => {
  const determine = (item) => {
    const suggest = vi.fn();
    const [result] = chrome.downloads.onDeterminingFilename._emit({ id: 5, url: 'https://cdn.test/x', finalUrl: '', referrer: '', mime: '', ...item }, suggest);
    return { result, suggest };
  };
  const RULES = { rules: [{ id: 'a', when: 'type', value: 'image', folder: 'Pictures/{site}', rename: '', conflict: 'overwrite' }] };

  it('save a download that one takes in its folder; the rest as the browser chose (always answered)', async () => {
    await chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: RULES });
    await flush();
    const image = determine({ filename: 'cat.png', url: 'https://www.photos.test/cat.png' });
    expect(image.suggest).toHaveBeenCalledWith({ filename: 'Pictures/photos.test/cat.png', conflictAction: 'overwrite' });
    const other = determine({ filename: 'notes.txt' });
    expect(other.suggest).toHaveBeenCalledWith();
  });

  it('are read again by a worker that has only just started', async () => {
    await chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: RULES });
    chrome._clearListeners();
    vi.resetModules();
    await import('../background.js');
    const { suggest } = determine({ filename: 'cat.png' });
    await flush();
    expect(suggest).toHaveBeenCalledWith({ filename: 'Pictures/cdn.test/cat.png', conflictAction: 'overwrite' });
  });

  it('give this extension’s own downloads back the name and folder they asked for (Chrome drops it while this listens), else leave them be', async () => {
    await chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: RULES });
    await flush();
    const plain = determine({ filename: 'cat.png', byExtensionId: chrome.runtime.id });
    expect(plain.result).toBe(true);
    await flush();
    expect(plain.suggest).toHaveBeenCalledWith();
    const image = 'data:image/png;base64,' + 'A'.repeat(5000);
    await downloadNamed({ url: image, filename: 'Shots/screenshot-site.test.png', conflictAction: 'uniquify' });
    const named = determine({ filename: 'download.png', url: image, byExtensionId: chrome.runtime.id });
    await flush();
    expect(named.suggest).toHaveBeenCalledWith({ filename: 'Shots/screenshot-site.test.png', conflictAction: 'uniquify' });
    expect(Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('dn:'))).toEqual([]); // (once)
  });
});

describe('retry and download again (the download page)', () => {
  it('a failed one that can go on does; else it starts again from its address with its page as Referer, the old one leaving the list', async () => {
    const paused = chrome._addDownloadItem({ state: 'interrupted', error: 'NETWORK_FAILED', canResume: true });
    expect(await ask({ action: 'retry', id: paused.id })).toEqual({ ok: true, id: paused.id });
    expect(chrome.downloads.resume).toHaveBeenCalledWith(paused.id);
    const failed = chrome._addDownloadItem({ state: 'interrupted', error: 'SERVER_FAILED', url: 'https://files.test/a.zip', referrer: 'https://site.test/page' });
    const answer = await ask({ action: 'retry', id: failed.id });
    expect(answer.ok).toBe(true);
    expect(chrome.downloads.download).toHaveBeenCalledWith({ url: 'https://files.test/a.zip', conflictAction: 'uniquify' });
    expect(chrome._data.downloadItems.has(failed.id)).toBe(false);
    expect([...chrome._data.sessionRules.values()].some((rule) => rule.action.requestHeaders.some((header) => header.value === 'https://site.test/page'))).toBe(true);
  });

  it('downloading again keeps the old one; a page’s own blob: can’t be', async () => {
    const done = chrome._addDownloadItem({ url: 'https://files.test/b.zip' });
    expect((await ask({ action: 'again', id: done.id })).ok).toBe(true);
    expect(chrome._data.downloadItems.has(done.id)).toBe(true);
    const blob = chrome._addDownloadItem({ url: 'blob:https://site.test/1234' });
    expect(await ask({ action: 'again', id: blob.id })).toEqual({ ok: false });
  });

  it('only the download page and the switcher may ask', async () => {
    const { tab } = seed('https://evil.test/');
    const done = chrome._addDownloadItem();
    expect(await ask({ action: 'again', id: done.id }, fromPage(tab))).toBeUndefined();
    expect((await ask({ action: 'again', id: done.id }, fromSwitcherPage())).ok).toBe(true);
  });
});

describe('the list', () => {
  it('forgets finished and failed downloads after the days chosen (the files stay); never by default', async () => {
    expect(chrome.alarms.create).not.toHaveBeenCalledWith(DOWNLOADS_ALARM, expect.anything());
    await setPreferences({ downloadForgetDays: 7 });
    expect(chrome.alarms.create).toHaveBeenCalledWith(DOWNLOADS_ALARM, expect.objectContaining({ periodInMinutes: 360 }));
    const day = 24 * 60 * 60 * 1000;
    const old = chrome._addDownloadItem({ endTime: new Date(Date.now() - 8 * day).toISOString() });
    const oldFailed = chrome._addDownloadItem({ state: 'interrupted', endTime: new Date(Date.now() - 9 * day).toISOString() });
    const recent = chrome._addDownloadItem({ endTime: new Date(Date.now() - 2 * day).toISOString() });
    chrome.alarms.onAlarm._emit({ name: DOWNLOADS_ALARM });
    await settle();
    expect([...chrome._data.downloadItems.keys()]).toEqual([recent.id]);
    expect(chrome.downloads.removeFile).not.toHaveBeenCalled();
    expect([old.id, oldFailed.id].some((id) => chrome._data.downloadItems.has(id))).toBe(false);
  });

  it('hides Chrome’s own downloads bubble while Settings says so, and shows it again', async () => {
    await setPreferences({ downloadHideBrowserBar: true });
    expect(chrome.downloads.setUiOptions).toHaveBeenLastCalledWith({ enabled: false });
    await setPreferences({ downloadHideBrowserBar: false });
    expect(chrome.downloads.setUiOptions).toHaveBeenLastCalledWith({ enabled: true });
  });
});

describe('auto-resume', () => {
  const broken = (fields = {}) => running({ filename: 'C:\\Downloads\\big.iso', ...fields });
  const retries = async () => (await chrome.storage.local.get(KEY.DOWNLOAD_RETRIES))[KEY.DOWNLOAD_RETRIES] || {};

  it('a download the network broke goes on by itself after a wait, kept across the worker stopping', async () => {
    const item = broken({ canResume: true });
    await finish(item, 'interrupted', { error: 'NETWORK_FAILED', canResume: true });
    expect((await retries())[String(item.id)]).toMatchObject({ attempts: 1, error: 'NETWORK_FAILED' });
    expect(chrome.alarms.create).toHaveBeenCalledWith(DOWNLOAD_RETRY_ALARM, expect.objectContaining({ when: expect.any(Number) }));
    expect(chrome.downloads.resume).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    await flush(10);
    expect(chrome.downloads.resume).toHaveBeenCalledWith(item.id);
  });

  it('the alarm resumes those due after the worker started again; one the server can’t resume, or a cancelled one, is left', async () => {
    const item = chrome._addDownloadItem({ state: 'interrupted', error: 'NETWORK_FAILED', canResume: true });
    await chrome.storage.local.set({ [KEY.DOWNLOAD_RETRIES]: { [item.id]: { attempts: 2, at: Date.now() - 1, error: 'NETWORK_FAILED' } } });
    chrome.alarms.onAlarm._emit({ name: DOWNLOAD_RETRY_ALARM });
    await settle();
    expect(chrome.downloads.resume).toHaveBeenCalledWith(item.id);
    chrome.downloads.resume.mockClear();
    await finish(broken(), 'interrupted', { error: 'NETWORK_FAILED', canResume: false });
    await finish(broken({ canResume: true }), 'interrupted', { error: 'USER_CANCELED', canResume: true });
    await vi.advanceTimersByTimeAsync(10000);
    expect(chrome.downloads.resume).not.toHaveBeenCalled();
    expect(Object.keys(await retries()).filter((id) => id !== String(item.id))).toEqual([]);
  });

  it('waits while the computer is offline, and goes on the moment the connection is back', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const item = broken({ canResume: true });
    await finish(item, 'interrupted', { error: 'NETWORK_DISCONNECTED', canResume: true });
    await vi.advanceTimersByTimeAsync(3000);
    await flush(10);
    expect(chrome.downloads.resume).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    self.dispatchEvent(new Event('online'));
    await settle();
    expect(chrome.downloads.resume).toHaveBeenCalledWith(item.id);
  });

  it('as the browser starts, the downloads it interrupted go on; never when Settings turn auto-resume off', async () => {
    const item = chrome._addDownloadItem({ state: 'interrupted', error: 'USER_SHUTDOWN', canResume: true });
    chrome.runtime.onStartup._emit();
    await settle();
    await vi.advanceTimersByTimeAsync(4000);
    await flush(10);
    expect(chrome.downloads.resume).toHaveBeenCalledWith(item.id);
    chrome.downloads.resume.mockClear();
    await setPreferences({ downloadAutoResume: false });
    await finish(broken({ canResume: true }), 'interrupted', { error: 'NETWORK_FAILED', canResume: true });
    await vi.advanceTimersByTimeAsync(10000);
    expect(chrome.downloads.resume).not.toHaveBeenCalled();
  });

  it('one the browser won’t resume without a click (it has retried it itself) starts again from the beginning', async () => {
    const item = chrome._addDownloadItem({ url: 'https://files.test/big.iso', state: 'interrupted', error: 'SERVER_CONTENT_LENGTH_MISMATCH', canResume: true });
    chrome.downloads.resume.mockImplementation(async () => {}); // (answers, does nothing: Chrome after its own 5 tries)
    await chrome.storage.local.set({ [KEY.DOWNLOAD_RETRIES]: { [item.id]: { attempts: 1, at: Date.now() - 1, error: item.error } } });
    chrome.alarms.onAlarm._emit({ name: DOWNLOAD_RETRY_ALARM });
    await vi.advanceTimersByTimeAsync(4000);
    await flush(10);
    expect(chrome.downloads.resume).toHaveBeenCalledWith(item.id);
    expect([...chrome._data.downloads.values()]).toContainEqual(expect.objectContaining({ url: 'https://files.test/big.iso' }));
    expect(chrome.downloads.erase).toHaveBeenCalledWith({ id: item.id });
    expect(await retries()).toEqual({});
  });
});

describe('planned downloads', () => {
  it('one planned for later starts on its alarm, then leaves the plan', async () => {
    const answer = await ask({ action: 'plan-add', entry: { url: 'https://files.test/nightly.zip', repeat: 'once', at: Date.now() + 60 * 60 * 1000 } });
    expect(answer.ok).toBe(true);
    expect(chrome.alarms.create).toHaveBeenCalledWith(DOWNLOAD_PLAN_ALARM, expect.objectContaining({ when: expect.any(Number) }));
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 60 * 60 * 1000 + 1000);
    chrome.alarms.onAlarm._emit({ name: DOWNLOAD_PLAN_ALARM });
    await settle();
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://files.test/nightly.zip' }));
    expect((await chrome.storage.local.get(KEY.DOWNLOAD_PLAN))[KEY.DOWNLOAD_PLAN].entries).toEqual([]);
  });

  it('a daily one starts again the next day; outside the hours Settings allow it waits for them', async () => {
    vi.setSystemTime(new Date(2025, 5, 18, 12, 0));
    await setPreferences({ downloadWindow: true, downloadWindowFrom: '22:00', downloadWindowTo: '07:00' });
    await ask({ action: 'plan-add', entry: { url: 'https://files.test/daily.zip', repeat: 'daily', time: '12:30' } });
    vi.setSystemTime(new Date(2025, 5, 18, 12, 31));
    chrome.alarms.onAlarm._emit({ name: DOWNLOAD_PLAN_ALARM });
    await settle();
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(2025, 5, 18, 22, 1));
    chrome.alarms.onAlarm._emit({ name: DOWNLOAD_PLAN_ALARM });
    await settle();
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://files.test/daily.zip' }));
    const [entry] = (await chrome.storage.local.get(KEY.DOWNLOAD_PLAN))[KEY.DOWNLOAD_PLAN].entries;
    expect(entry).toMatchObject({ runs: 1, queued: false, nextRun: new Date(2025, 5, 19, 12, 30).getTime() });
  });

  it('only the download page and the switcher may plan', async () => {
    const { tab } = seed('https://evil.test/');
    expect(await ask({ action: 'plan-add', entry: { url: 'https://files.test/a.zip' } }, fromPage(tab))).toBeUndefined();
  });
});

describe('folders by type', () => {
  const determine = (item) => {
    const suggest = vi.fn();
    chrome.downloads.onDeterminingFilename._emit({ id: 5, url: 'https://cdn.test/x', finalUrl: '', referrer: '', mime: '', ...item }, suggest);
    return suggest;
  };

  it('Settings’ folders put each download in the folder of its type; off, the browser chooses', async () => {
    await setPreferences({ downloadFolders: 'type' });
    const image = determine({ filename: 'cat.png', url: 'https://photos.test/cat.png' });
    const unknown = determine({ filename: 'thing.xyz' });
    await flush(10);
    expect(image).toHaveBeenCalledWith({ filename: 'Images/cat.png', conflictAction: 'uniquify' });
    expect(unknown).toHaveBeenCalledWith();
    await setPreferences({ downloadFolders: 'off' });
    const plain = determine({ filename: 'cat.png' });
    await flush(10);
    expect(plain).toHaveBeenCalledWith();
  });
});

describe('the buttons of a note on the page', () => {
  it('act only on the downloads a note was shown for', async () => {
    const { tab } = seed('https://site.test/');
    await setPreferences({ downloadToast: true });
    const item = running({ filename: 'C:\\Downloads\\report.pdf' });
    await finish(item);
    await vi.advanceTimersByTimeAsync(1500);
    await flush(10);
    send({ type: MESSAGE.DOWNLOAD_TOAST_ACTION, action: 'show', ids: [String(item.id)] }, fromPage(tab));
    send({ type: MESSAGE.DOWNLOAD_TOAST_ACTION, action: 'show', ids: ['999'] }, fromPage(tab));
    await flush(10);
    expect(chrome.downloads.show.mock.calls).toEqual([[item.id]]);
  });
});

describe('turbo', () => {
  const offscreenPage = () => ({ id: chrome.runtime.id, url: chrome.runtime.getURL('markup/offscreen.html') });
  const jobs = async () => (await chrome.storage.local.get(KEY.TURBO_JOBS))[KEY.TURBO_JOBS] || [];
  const report = async (fields, sender = offscreenPage()) => { send({ type: MESSAGE.TURBO_REPORT, report: fields }, sender); await settle(); };

  it('runs in the offscreen page; its file, once complete, is handed to the browser’s downloads, then forgotten once saved', async () => {
    const answer = await ask({ action: 'add', download: { url: 'https://files.test/big.iso', turbo: true } });
    expect(answer).toEqual({ ok: true, turbo: expect.any(String) });
    expect(chrome.offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ reasons: expect.arrayContaining(['WORKERS', 'BLOBS']) }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.TURBO_HOST, command: 'start', job: expect.objectContaining({ id: answer.turbo, url: 'https://files.test/big.iso' }) }));
    await report({ id: answer.turbo, kind: 'probed', size: 5000, etag: '"a"', lastModified: '', mime: 'application/octet-stream', fresh: true });
    expect((await jobs())[0]).toMatchObject({ size: 5000, etag: '"a"', state: 'running' });
    await report({ id: answer.turbo, kind: 'done', url: 'blob:chrome-extension://id/1' });
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ url: 'blob:chrome-extension://id/1', filename: 'big.iso' }));
    const [job] = await jobs();
    expect(job.state).toBe('saving');
    chrome.downloads.onChanged._emit({ id: job.downloadId, state: { previous: 'in_progress', current: 'complete' } });
    await settle();
    expect(await jobs()).toEqual([]);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.TURBO_HOST, command: 'release', id: job.id }));
  });

  it('a server that sends no parts: downloaded the usual way; one that broke waits to be tried again', async () => {
    const first = await ask({ action: 'add', download: { url: 'https://files.test/plain.zip', turbo: true } });
    await report({ id: first.turbo, kind: 'fallback' });
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://files.test/plain.zip' }));
    const second = await ask({ action: 'add', download: { url: 'https://files.test/big.iso', turbo: true } });
    await report({ id: second.turbo, kind: 'failed', error: 'the connection ended early' });
    expect(await jobs()).toEqual([expect.objectContaining({ id: second.turbo, state: 'waiting', attempts: 1, retryAt: expect.any(Number) })]);
    await report({ id: second.turbo, kind: 'failed', error: 'HTTP 404', status: 404 });
    expect((await jobs())[0].state).toBe('failed');
  });

  it('listens only to the offscreen page', async () => {
    const { tab } = seed('https://evil.test/');
    const { turbo } = await ask({ action: 'add', download: { url: 'https://files.test/big.iso', turbo: true } });
    await report({ id: turbo, kind: 'done', url: 'blob:https://evil.test/1' }, fromPage(tab));
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    expect((await jobs())[0].state).toBe('running');
  });
});

describe('the toolbar button’s menu', () => {
  it('Downloads ▸ Download manager opens the download page next to the tab, in front', async () => {
    const { tab } = seed('https://site.test/');
    chrome.contextMenus.onClicked._emit({ menuItemId: 'download-manager' }, structuredClone(tab));
    await settle();
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: chrome.runtime.getURL('markup/download.html'), active: true }));
  });
});
