import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY, MESSAGE } from '../utils/constants.js';
import { translate } from '../utils/translations.js';

// The download manager's part of the download page (download-list.js): every browser download, against markup/download.html's
// own markup and the fake chrome.downloads (chrome._addDownloadItem). Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/download.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id, root = document) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const pause = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function waitFor(check, tries = 200) {
  for (let i = 0; i < tries; i++) { if (check()) return; await pause(5); }
  throw new Error('waitFor: timed out');
}
const rows = () => allByTestId('manager-row');
const rowOf = (id) => rows().find((row) => row.dataset.downloadId === String(id));
const names = () => rows().map((row) => byTestId('manager-row-name', row).textContent);
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo) => new Date(Date.now() - hoursAgo * HOUR).toISOString();

async function open() {
  chrome._clearListeners();
  document.body.innerHTML = BODY;
  vi.resetModules();
  await import('../download-list.js');
  await waitFor(() => byTestId('manager-stats') && (rows().length || !byTestId('manager-empty').hidden));
}
function type(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function choose(select, value) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
const key = (target, name, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, ...options }));

beforeEach(() => {
  document.title = '';
  vi.stubGlobal('requestAnimationFrame', (callback) => setTimeout(callback, 0));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
});

describe('download manager: the list', () => {
  it('says so when there are no downloads', async () => {
    await open();
    expect(byTestId('manager-empty').hidden).toBe(false);
    expect(byTestId('manager-empty-text').textContent).toBe('No downloads yet');
    expect(byTestId('manager-stat-active-detail').textContent).toBe('Nothing running');
  });

  it('shows every download, newest first, with its status, site, size and the summary above', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\report.pdf', url: 'https://docs.example.com/report.pdf', mime: 'application/pdf', fileSize: 2048, totalBytes: 2048, bytesReceived: 2048, startTime: at(3) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\movie.mp4', url: 'https://videos.example.org/movie.mp4', state: 'in_progress', bytesReceived: 500, totalBytes: 1000, fileSize: 0, endTime: undefined, startTime: at(1) });
    chrome._addDownloadItem({ id: 3, filename: 'C:\\Downloads\\setup.exe', url: 'https://example.net/setup.exe', state: 'interrupted', error: 'NETWORK_FAILED', startTime: at(2) });
    await open();
    expect(names()).toEqual(['movie.mp4', 'setup.exe', 'report.pdf']);
    expect(rowOf(2).dataset.state).toBe('running');
    expect(byTestId('manager-row-status', rowOf(3)).textContent).toBe('Network error');
    expect(byTestId('manager-row-status', rowOf(1)).textContent).toBe('Done · 2 kB');
    expect(byTestId('manager-row-site-name', rowOf(1)).textContent).toBe('docs.example.com');
    expect(byTestId('manager-row-progress', rowOf(2)).hidden).toBe(false);
    expect(byTestId('manager-row-progress', rowOf(2)).getAttribute('aria-valuenow')).toBe('50');
    expect(byTestId('manager-row-progress', rowOf(1)).hidden).toBe(true);
    expect(byTestId('manager-stat-active-value').textContent).toBe('1');
    expect(byTestId('manager-empty').hidden).toBe(true);
    expect(byTestId('manager-row-type-icon', rowOf(3)).textContent).toBe('EXE');
  });

  it('finds them by name or site, filters them by state and type, and clears the filters', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\cat.png', url: 'https://pics.example.com/cat.png', mime: 'image/png', startTime: at(1) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\notes.txt', url: 'https://example.org/notes.txt', mime: 'text/plain', startTime: at(2) });
    chrome._addDownloadItem({ id: 3, filename: 'C:\\Downloads\\broken.zip', url: 'https://example.org/broken.zip', state: 'interrupted', error: 'SERVER_FAILED', startTime: at(3) });
    await open();
    type(byTestId('manager-search'), 'pics.example');
    await waitFor(() => rows().length === 1);
    expect(names()).toEqual(['cat.png']);
    expect(byTestId('manager-clear-filters').hidden).toBe(false);
    type(byTestId('manager-search'), 'nothing-like-it');
    await waitFor(() => !byTestId('manager-empty').hidden);
    expect(byTestId('manager-empty-text').textContent).toBe('No download fits these filters');
    byTestId('manager-empty-clear').click();
    await waitFor(() => rows().length === 3);
    choose(byTestId('manager-filter-state'), 'failed');
    await waitFor(() => rows().length === 1);
    expect(names()).toEqual(['broken.zip']);
    choose(byTestId('manager-filter-state'), 'all');
    choose(byTestId('manager-filter-type'), 'image');
    await waitFor(() => names().join() === 'cat.png');
    expect(names()).toEqual(['cat.png']);
  });

  it('sorts by a column (again: the other way) and groups by type', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\b.pdf', fileSize: 10, startTime: at(1) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\a.png', fileSize: 30, startTime: at(2) });
    chrome._addDownloadItem({ id: 3, filename: 'C:\\Downloads\\c.zip', fileSize: 20, startTime: at(3) });
    await open();
    byTestId('manager-column-name').click();
    await waitFor(() => names()[0] === 'a.png');
    expect(names()).toEqual(['a.png', 'b.pdf', 'c.zip']);
    byTestId('manager-column-name').click();
    await waitFor(() => names()[0] === 'c.zip');
    choose(byTestId('manager-sort'), 'size');
    await waitFor(() => names()[0] === 'a.png' || names()[0] === 'b.pdf');
    expect((await chrome.storage.local.get(KEY.PREFERENCES))[KEY.PREFERENCES]).toMatchObject({ downloadSort: 'size' });
    choose(byTestId('manager-group'), 'type');
    await waitFor(() => allByTestId('manager-group-header').length === 3);
    expect(allByTestId('manager-group-name').map((name) => name.textContent)).toEqual(['Images', 'Documents', 'Archives']);
    expect(byTestId('manager-group-count').textContent).toMatch(/^1 file · /);
  });

  it('switches to the grid of cards', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.png', mime: 'image/png' });
    await open();
    byTestId('manager-view-grid').click();
    await waitFor(() => allByTestId('manager-card').length === 1);
    expect(byTestId('manager-view-grid').getAttribute('aria-checked')).toBe('true');
    expect(rows()).toEqual([]);
  });

  it('the arrows: the view’s list / grid choose as they move, the column heads move along; one Tab stop each', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.png', mime: 'image/png' });
    await open();
    await waitFor(() => byTestId('manager-view-list').tabIndex === 0);
    expect(byTestId('manager-view-grid').tabIndex).toBe(-1);
    byTestId('manager-view-list').focus();
    key(byTestId('manager-view-list'), 'ArrowRight', { altKey: true }); // (not the group’s)
    expect(document.activeElement).toBe(byTestId('manager-view-list'));
    key(byTestId('manager-view-list'), 'ArrowRight');
    expect(document.activeElement).toBe(byTestId('manager-view-grid'));
    await waitFor(() => allByTestId('manager-card').length === 1);
    expect(byTestId('manager-view-grid').getAttribute('aria-checked')).toBe('true');
    expect(byTestId('manager-view-grid').tabIndex).toBe(0);
    key(byTestId('manager-view-grid'), 'ArrowRight'); // (round to the first)
    await waitFor(() => rows().length === 1);
    expect(document.activeElement).toBe(byTestId('manager-view-list'));
    await waitFor(() => !byTestId('manager-column-head').hidden && !!byTestId('manager-column-name'));
    const heads = [...byTestId('manager-column-head').querySelectorAll('button')];
    expect(heads.filter((head) => head.tabIndex === 0)).toHaveLength(1);
    heads[0].focus();
    key(heads[0], 'End');
    expect(document.activeElement).toBe(heads.at(-1));
  });
});

describe('download manager: what can be done', () => {
  it('pauses a running one, resumes a paused one, and asks the background to try a failed one again', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.iso', state: 'in_progress', bytesReceived: 10, totalBytes: 100, startTime: at(1) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\b.iso', state: 'in_progress', paused: true, canResume: true, bytesReceived: 10, totalBytes: 100, startTime: at(2) });
    chrome._addDownloadItem({ id: 3, filename: 'C:\\Downloads\\c.iso', state: 'interrupted', error: 'NETWORK_FAILED', url: 'https://example.com/c.iso', startTime: at(3) });
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true, id: 9 });
    await open();
    byTestId('manager-row-pause', rowOf(1)).click();
    byTestId('manager-row-resume', rowOf(2)).click();
    byTestId('manager-row-retry', rowOf(3)).click();
    await waitFor(() => chrome.runtime.sendMessage.mock.calls.length > 0);
    expect(chrome.downloads.pause).toHaveBeenCalledWith(1);
    expect(chrome.downloads.resume).toHaveBeenCalledWith(2);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DOWNLOADS, action: 'retry', id: 3 });
  });

  it('opens a finished one with Enter, and pauses with Space', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.pdf', startTime: at(1) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\b.iso', state: 'in_progress', bytesReceived: 1, totalBytes: 9, startTime: at(0.5) });
    await open();
    rowOf(1).focus();
    key(rowOf(1), 'Enter');
    await waitFor(() => chrome.downloads.open.mock.calls.length === 1);
    expect(chrome.downloads.open).toHaveBeenCalledWith(1);
    rowOf(2).focus();
    key(rowOf(2), ' ');
    await waitFor(() => chrome.downloads.pause.mock.calls.length === 1);
    expect(chrome.downloads.pause).toHaveBeenCalledWith(2);
  });

  it('takes one off the list with Undo; for good when the page goes', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.pdf', startTime: at(1) });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\b.pdf', startTime: at(2) });
    await open();
    rowOf(1).focus();
    key(rowOf(1), 'Delete');
    await waitFor(() => rows().length === 1);
    expect(byTestId('manager-toast-text').textContent).toBe('Removed 1 download from the list');
    byTestId('manager-toast-action').click();
    await waitFor(() => rows().length === 2);
    key(rowOf(2), 'Delete');
    await waitFor(() => rows().length === 1);
    window.dispatchEvent(new Event('pagehide'));
    expect(chrome.downloads.erase).toHaveBeenCalledWith({ id: 2 });
    expect(chrome.downloads.removeFile).not.toHaveBeenCalled();
  });

  it('asks before deleting a file, and deletes it only when told to', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.pdf' });
    await open();
    byTestId('manager-row-more', rowOf(1)).click();
    byTestId('manager-menu-delete').click();
    await waitFor(() => byTestId('manager-confirm'));
    expect(byTestId('manager-confirm-text').textContent).toBe('Delete “a.pdf” from the disk?');
    const panel = byTestId('manager-confirm'), grip = byTestId('manager-confirm-grip');
    expect(byTestId('manager-confirm-head').contains(grip)).toBe(true);
    panel.getBoundingClientRect = () => ({ left: 300, top: 200, width: 400, height: 200, right: 700, bottom: 400, x: 300, y: 200 });
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect([panel.style.left, panel.style.top]).toEqual(['290px', '200px']); // (moved by its grip: utils/draggable.js)
    await pause(10);
    expect((await chrome.storage.local.get('popupPositions')).popupPositions['manager-confirm']).toMatchObject({ y: 200, edgeY: 'top' });
    byTestId('manager-confirm-cancel').click();
    await pause(10);
    expect(chrome.downloads.removeFile).not.toHaveBeenCalled();
    byTestId('manager-row-more', rowOf(1)).click();
    byTestId('manager-menu-delete').click();
    await waitFor(() => byTestId('manager-confirm'));
    byTestId('manager-confirm-ok').click();
    await waitFor(() => chrome.downloads.removeFile.mock.calls.length === 1);
    expect(chrome.downloads.removeFile).toHaveBeenCalledWith(1);
  });

  it('chooses several with Shift and offers what fits them all in the bar above', async () => {
    for (let id = 1; id <= 3; id++) chrome._addDownloadItem({ id, filename: `C:\\Downloads\\f${id}.zip`, url: `https://example.com/f${id}.zip`, startTime: at(id) });
    await open();
    rowOf(1).click();
    rowOf(3).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await waitFor(() => !byTestId('manager-bulk').hidden);
    expect(byTestId('manager-bulk-count').textContent).toBe('3 selected');
    expect(rows().every((row) => row.getAttribute('aria-selected') === 'true')).toBe(true);
    byTestId('manager-bulk-copyLink').click();
    await waitFor(() => navigator.clipboard.writeText.mock.calls.length === 1);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://example.com/f1.zip\nhttps://example.com/f2.zip\nhttps://example.com/f3.zip');
    byTestId('manager-bulk-clear').click();
    await waitFor(() => byTestId('manager-bulk').hidden);
  });

  it('opens a menu on right-click with what can be done with it', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.pdf', referrer: 'https://example.com/page' });
    await open();
    rowOf(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    const menu = byTestId('manager-menu');
    expect(menu.getAttribute('aria-label')).toBe('a.pdf');
    expect(allByTestId('manager-menu-label', menu).map((label) => label.textContent))
      .toEqual(['Open', 'Show in folder', 'Open the page it came from', 'Download again', 'Copy link', 'Copy file name', 'Remove from the list', 'Delete file']);
    byTestId('manager-menu-source').click();
    await waitFor(() => chrome.tabs.create.mock.calls.length === 1);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/page' });
    expect(byTestId('manager-menu')).toBeNull();
  });

  it('a finished video or sound file can be edited in the Media studio, which asks for the file by name', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.pdf', mime: 'application/pdf' });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\Holiday clip.mp4', mime: 'video/mp4' });
    await open();
    rowOf(1).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    expect(byTestId('manager-menu-studio')).toBeNull();
    key(byTestId('manager-menu'), 'Escape');
    rowOf(2).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    byTestId('manager-menu-studio').click();
    await waitFor(() => chrome.tabs.create.mock.calls.length === 1);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringMatching(/markup\/studio\.html\?pick=Holiday%20clip\.mp4$/), active: true }));
  });
});

describe('download manager: live', () => {
  it('follows the browser: a new download shows, a finished one changes and is announced', async () => {
    await open();
    const item = chrome._addDownloadItem({ id: 5, filename: 'C:\\Downloads\\live.zip', state: 'in_progress', bytesReceived: 0, totalBytes: 100 });
    chrome.downloads.onCreated._emit(item);
    await waitFor(() => rowOf(5));
    expect(rowOf(5).dataset.state).toBe('running');
    chrome.downloads.onChanged._emit({ id: 5, state: { previous: 'in_progress', current: 'complete' }, bytesReceived: { previous: 0, current: 100 } });
    await waitFor(() => rowOf(5).dataset.state === 'done');
    await waitFor(() => byTestId('manager-live').textContent === 'Downloaded live.zip');
    chrome.downloads.onErased._emit(5);
    await waitFor(() => !rowOf(5));
  });

  it('marks the media downloader’s files', async () => {
    chrome._addDownloadItem({ id: 7, filename: 'C:\\Downloads\\clip.mp4', url: 'blob:chrome-extension://x/1' });
    await chrome.storage.local.set({ [KEY.DOWNLOAD_SOURCES]: { 7: { job: { url: 'https://videos.example.com/clip.m3u8', referer: 'https://videos.example.com/watch', name: 'clip', extension: 'mp4' }, at: 1 } } });
    await open();
    expect(byTestId('manager-row-badge', rowOf(7)).hidden).toBe(false);
    expect(byTestId('manager-row-badge', rowOf(7)).textContent).toBe('Media');
    expect(byTestId('manager-row-site-name', rowOf(7)).textContent).toBe('videos.example.com');
  });
});

describe('download manager: settings and rules', () => {
  it('saves its settings as they change', async () => {
    await open();
    byTestId('manager-settings-button').click();
    const dialog = byTestId('manager-settings');
    expect(byTestId('manager-settings-title', dialog).textContent).toBe('Download manager settings');
    const confirm = byTestId('manager-setting-downloadConfirmDelete', dialog);
    expect(confirm.checked).toBe(true);
    confirm.click();
    choose(byTestId('manager-setting-downloadForgetDays', dialog), '7');
    await waitFor(async () => true);
    await pause(10);
    expect((await chrome.storage.local.get(KEY.PREFERENCES))[KEY.PREFERENCES]).toMatchObject({ downloadConfirmDelete: false, downloadForgetDays: 7 });
    key(dialog, 'Escape');
    expect(byTestId('manager-settings')).toBeNull();
  });

  it('edits the rules, tries a link against them and saves them', async () => {
    await open();
    byTestId('manager-rules-button').click();
    await waitFor(() => byTestId('manager-rules'));
    expect(byTestId('manager-rules-empty').textContent).toBe('No rules yet: downloads are saved as usual.');
    byTestId('manager-rule-add').click();
    expect(allByTestId('manager-rule').length).toBe(1);
    const rule = byTestId('manager-rule');
    type(byTestId('manager-rule-folder', rule), 'Pictures/{site}');
    type(byTestId('manager-rule-test-url'), 'https://cdn.example.com/cat.png');
    expect(byTestId('manager-rule-test-result').textContent).toBe('Saved as: Pictures/cdn.example.com/cat.png');
    type(byTestId('manager-rule-test-url'), 'https://cdn.example.com/notes.txt');
    expect(byTestId('manager-rule-test-result').textContent).toBe('No rule fits: it would be saved as usual.');
    choose(byTestId('manager-rule-condition', rule), 'name');
    const value = byTestId('manager-rule-value');
    type(value, '(');
    expect(value.getAttribute('aria-invalid')).toBe('true');
    type(value, 'notes');
    expect(value.getAttribute('aria-invalid')).toBe('false');
    expect(byTestId('manager-rule-test-result').textContent).toBe('Saved as: Pictures/cdn.example.com/notes.txt');
    byTestId('manager-rules-close').click();
    const saved = (await chrome.storage.local.get(KEY.DOWNLOAD_RULES))[KEY.DOWNLOAD_RULES];
    expect(saved.rules).toEqual([expect.objectContaining({ enabled: true, when: 'name', value: 'notes', folder: 'Pictures/{site}', conflict: 'uniquify' })]);
  });

  it('says why there are no rules where the browser lets no extension name downloads', async () => {
    const asking = chrome.downloads.onDeterminingFilename;
    delete chrome.downloads.onDeterminingFilename;
    try {
      await open();
      byTestId('manager-rules-button').click();
      await waitFor(() => byTestId('manager-rules-unsupported'));
      expect(byTestId('manager-rules-unsupported').textContent).toMatch(/doesn’t let extensions do\.$/);
      expect(byTestId('manager-rule-add')).toBeNull();
    } finally {
      chrome.downloads.onDeterminingFilename = asking;
    }
  });
});

describe('download manager: the queue and the plan', () => {
  const MINUTE = 60 * 1000;
  async function seedQueue() {
    await chrome.storage.local.set({
      [KEY.TURBO_JOBS]: [{ id: 't1', url: 'https://files.test/big.iso', name: 'big.iso', state: 'running', size: 1000, done: 500, speed: 100, connections: 4,
        segments: [{ start: 0, end: 500, position: 250 }, { start: 500, end: 1000, position: 750 }] }],
      [KEY.DOWNLOAD_PLAN]: { entries: [{ id: 'p1', url: 'https://files.test/nightly.zip', repeat: 'daily', time: '03:00', nextRun: Date.now() + 105 * MINUTE, enabled: true }] }, // (not 90: half way, any time passing would round it down)
    });
  }

  it('shows the turbo downloads with their parts, and the planned ones with when they start', async () => {
    await seedQueue();
    await open();
    await waitFor(() => !byTestId('manager-queue').hidden);
    const turbo = byTestId('manager-queue-turbo');
    expect(byTestId('manager-queue-name', turbo).textContent).toBe('big.iso');
    expect(byTestId('manager-queue-turbo-badge', turbo).hidden).toBe(false);
    expect(byTestId('manager-queue-status', turbo).textContent).toContain('4 connections');
    expect(allByTestId('manager-queue-segment', turbo)).toHaveLength(2);
    expect(byTestId('manager-queue-progress', turbo).getAttribute('aria-valuenow')).toBe('50');
    const plan = byTestId('manager-queue-plan');
    expect(byTestId('manager-queue-name', plan).textContent).toBe('nightly.zip');
    expect(byTestId('manager-queue-status', plan).textContent).toBe('Every day at 03:00 · in 2 hours');
    expect(byTestId('manager-queue-summary').textContent).toBe('Up to 3 downloads at once');
  });

  it('a line’s buttons ask the background', async () => {
    await seedQueue();
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true });
    await open();
    await waitFor(() => byTestId('manager-queue-plan-remove'));
    byTestId('manager-queue-plan-remove').click();
    byTestId('manager-queue-turbo-pause').click();
    await waitFor(() => chrome.runtime.sendMessage.mock.calls.length >= 2);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DOWNLOADS, action: 'plan-remove', id: 'p1' });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DOWNLOADS, action: 'turbo-pause', id: 't1' });
  });

  it('a live recording: how long, how large, how many segments, its bit rate and gaps; Stop asks the background', async () => {
    await chrome.storage.local.set({ [KEY.RECORDINGS]: [
      { id: 'r1', url: 'https://live.test/channel.m3u8', title: 'Channel', state: 'recording', elapsed: 95000, bytes: 3e6, segments: 19, bitrate: 2.5e5, gaps: 1 },
      { id: 'r2', url: 'https://live.test/other.m3u8', title: 'Other', state: 'failed', error: 'interrupted' },
    ] });
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true });
    await open();
    await waitFor(() => allByTestId('manager-queue-record').length === 2);
    const [live, failed] = allByTestId('manager-queue-record');
    expect(byTestId('manager-queue-name', live).textContent).toBe('Channel');
    const status = byTestId('manager-queue-status', live).textContent;
    expect(status).toContain('19 segments');
    expect(status).toContain(translate('recordBitrate', { kilobits: 250 }));
    expect(status).toContain(translate('recordGaps', { count: 1 }));
    expect(byTestId('manager-queue-status', failed).textContent).toBe(translate('recordFailedStatus', { error: 'interrupted' }));
    byTestId('manager-queue-record-stop', live).click();
    await waitFor(() => chrome.runtime.sendMessage.mock.calls.length);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DOWNLOADS, action: 'record-stop', id: 'r1' });
  });

  it('Add download: checks the address and the time, then plans it', async () => {
    chrome.runtime.sendMessage.mockResolvedValue({ ok: true });
    await open();
    byTestId('manager-add-button').click();
    await waitFor(() => byTestId('manager-plan-form'));
    type(byTestId('manager-plan-url'), 'files.test/a.zip');
    byTestId('manager-plan-save').click();
    await waitFor(() => byTestId('manager-plan-problem').textContent);
    expect(byTestId('manager-plan-problem').textContent).toBe('Enter a web address that starts with https://, http:// or ftp://');
    expect(byTestId('manager-plan-url').getAttribute('aria-invalid')).toBe('true');
    type(byTestId('manager-plan-url'), 'https://files.test/a.zip');
    choose(byTestId('manager-plan-start'), 'at');
    expect(byTestId('manager-plan-at-label').hidden).toBe(false);
    type(byTestId('manager-plan-at'), '2000-01-01T10:00');
    byTestId('manager-plan-save').click();
    await waitFor(() => byTestId('manager-plan-problem').textContent === 'Choose a time in the future');
    choose(byTestId('manager-plan-start'), 'daily');
    expect(byTestId('manager-plan-at-label').hidden).toBe(true);
    type(byTestId('manager-plan-time'), '04:30');
    byTestId('manager-plan-turbo').click();
    byTestId('manager-plan-save').click();
    await waitFor(() => !byTestId('manager-plan-form'));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.DOWNLOADS, action: 'plan-add',
      entry: expect.objectContaining({ url: 'https://files.test/a.zip', repeat: 'daily', time: '04:30', turbo: true, days: [] }) });
  });

  it('Resume all resumes, right from the click, every paused or broken one that can go on, and says how many', async () => {
    const paused = chrome._addDownloadItem({ state: 'in_progress', paused: true, canResume: true });
    const broken = chrome._addDownloadItem({ state: 'interrupted', error: 'NETWORK_FAILED', canResume: true });
    chrome._addDownloadItem({ state: 'interrupted', error: 'USER_CANCELED', canResume: true });
    chrome._addDownloadItem({ state: 'interrupted', error: 'SERVER_FAILED', canResume: false });
    await open();
    byTestId('manager-resume-all').click();
    await waitFor(() => byTestId('manager-toast-text') && byTestId('manager-toast-text').textContent);
    expect(chrome.downloads.resume.mock.calls.map(([id]) => id).sort()).toEqual([paused.id, broken.id].sort());
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'resume-all' }));
    expect(byTestId('manager-toast-text').textContent).toBe('Resuming 2 downloads');
  });
});

describe('download manager: Download gallery… crawls in the queue', () => {
  it('shows each crawl with what it found; Stop and Remove ask the background', async () => {
    let jobs = [
      { id: 'g1', mode: 'pages', status: 'running', start: 'https://pictures.test/album', title: 'Holiday', pages: 3, errors: 1, found: 42, options: {} },
      { id: 'g2', mode: 'pattern', status: 'done', reason: 'end', pattern: 'https://pictures.test/img[1-9].jpg', pages: 0, checked: 9, total: 9, found: 7, options: { check: true } },
    ];
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type === MESSAGE.GALLERY && message.action === 'list') return { ok: true, jobs: structuredClone(jobs) };
      return { ok: true };
    });
    await open();
    await waitFor(() => allByTestId('manager-queue-gallery').length === 2);
    const [running, ended] = allByTestId('manager-queue-gallery');
    expect(byTestId('manager-queue-name', running).textContent).toBe(translate('managerGalleryName', { name: 'Holiday' }));
    expect(byTestId('manager-queue-status', running).textContent).toBe(translate('galleryProgress', { pages: 3, count: 42, errors: 1 }));
    expect(byTestId('manager-queue-status', ended).textContent).toBe(`${translate('galleryChecked', { checked: 9, total: 9, count: 7 })} · ${translate('galleryStatus', { status: 'end' })}`);
    byTestId('manager-queue-gallery-cancel', running).click();
    byTestId('manager-queue-gallery-remove', ended).click();
    await waitFor(() => chrome.runtime.sendMessage.mock.calls.some(([message]) => message.action === 'remove'));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.GALLERY, action: 'cancel', id: 'g1' });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.GALLERY, action: 'remove', id: 'g2' });
    // (the crawls change in the session: read again)
    jobs = [];
    await chrome.storage.session.set({ [KEY.GALLERY_JOBS]: {} });
    await waitFor(() => allByTestId('manager-queue-gallery').length === 0);
  });
});

describe('download manager: automatic download rules', () => {
  const RULE = {
    id: 'wide', name: 'Wide pictures', enabled: true, paused: false, host: '*.example.com', path: '', collect: ['images'], linkPattern: '',
    conditions: { minWidth: 1500, minHeight: 0, minSize: 0, maxSize: 0, extensions: [], urlContains: '', urlRegex: '' }, when: 'new', folder: '{site}', privateWindows: false, perMinute: 30, created: 1,
  };
  let rules, sent, answers;
  beforeEach(() => {
    rules = [structuredClone(RULE), { ...structuredClone(RULE), id: 'held', name: 'Held', paused: true }];
    sent = [];
    answers = {};
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      if (message.type !== MESSAGE.AUTO_RULES) return { ok: true, jobs: [] };
      sent.push(message);
      if (answers[message.action]) return answers[message.action](message);
      if (message.action === 'list') return { ok: true, rules: structuredClone(rules), stats: { wide: { count: 12, last: Date.UTC(2026, 0, 2, 10) } }, private: false };
      if (message.action === 'save') { const rule = { ...message.rule, id: message.rule.id || 'new1' }; rules = [...rules.filter((x) => x.id !== rule.id), rule]; return { ok: true, id: rule.id }; }
      if (message.action === 'remove') { rules = rules.filter((x) => x.id !== message.id); return { ok: true }; }
      if (message.action === 'run') return { ok: true, started: 3 };
      return { ok: true };
    });
  });
  const ruleRow = (id) => allByTestId('manager-auto-rule').find((row) => row.dataset.key === id);
  async function openRules() {
    await open();
    byTestId('manager-auto-rules-button').click();
    await waitFor(() => allByTestId('manager-auto-rule').length === rules.length);
  }

  it('lists the rules: on or paused, where and what, how many downloaded; the switch, Run, Forget and Delete ask the background', async () => {
    await openRules();
    const wide = ruleRow('wide');
    expect(byTestId('manager-auto-rule-name', wide).textContent).toBe('Wide pictures');
    expect(byTestId('manager-auto-rule-enabled', wide).checked).toBe(true);
    expect(byTestId('manager-auto-rule-paused', wide).hidden).toBe(true);
    expect(byTestId('manager-auto-rule-paused', ruleRow('held')).hidden).toBe(false);
    expect(byTestId('manager-auto-rule-enabled', ruleRow('held')).checked).toBe(false);
    expect(byTestId('manager-auto-rule-where', wide).textContent).toContain('*.example.com');
    expect(byTestId('manager-auto-rule-stats', wide).textContent).toContain(translate('managerAutoRuleCount', { count: 12 }));
    byTestId('manager-auto-rule-enabled', ruleRow('held')).click();
    byTestId('manager-auto-rule-run', wide).click();
    await waitFor(() => sent.some((message) => message.action === 'run'));
    expect(sent).toContainEqual({ type: MESSAGE.AUTO_RULES, action: 'toggle', id: 'held', enabled: true });
    expect(sent).toContainEqual({ type: MESSAGE.AUTO_RULES, action: 'run', id: 'wide' });
    await waitFor(() => byTestId('manager-toast-text')?.textContent === translate('autoRuleRanCount', { name: 'Wide pictures', count: 3 }));
    byTestId('manager-auto-rule-forget', ruleRow('wide')).click();
    await waitFor(() => sent.some((message) => message.action === 'forget'));
    // (Delete asks once more, on the button itself)
    byTestId('manager-auto-rule-delete', ruleRow('held')).click();
    expect(byTestId('manager-auto-rule-delete-sure', ruleRow('held'))).toBeTruthy();
    expect(sent.some((message) => message.action === 'remove')).toBe(false);
    byTestId('manager-auto-rule-delete', ruleRow('held')).click();
    await waitFor(() => allByTestId('manager-auto-rule').length === 1);
    expect(sent).toContainEqual({ type: MESSAGE.AUTO_RULES, action: 'remove', id: 'held' });
  });

  it('the editor: checks the site, the kinds and the expression, then saves what was filled in', async () => {
    rules = [];
    await openRules();
    expect(byTestId('manager-auto-rules-empty')).toBeTruthy();
    byTestId('manager-auto-rule-add').click();
    const editor = byTestId('manager-auto-rule-editor');
    expect(editor.hidden).toBe(false);
    expect(byTestId('manager-auto-rule-editor-title').textContent).toBe(translate('managerAutoRuleNewTitle'));
    expect(byTestId('manager-auto-rule-private-label').hidden).toBe(true); // (the extension isn't allowed in private windows)
    byTestId('manager-auto-rule-save').click();
    await waitFor(() => byTestId('manager-auto-rule-problem').textContent);
    expect(byTestId('manager-auto-rule-problem').textContent).toBe(translate('managerAutoRuleError', { error: 'host' }));
    type(byTestId('manager-auto-rule-host'), 'https://*.photos.example.com/feed');
    byTestId('manager-auto-rule-collect-images').click();
    byTestId('manager-auto-rule-save').click();
    await waitFor(() => byTestId('manager-auto-rule-problem').textContent === translate('managerAutoRuleError', { error: 'collect' }));
    byTestId('manager-auto-rule-collect-images').click();
    expect(byTestId('manager-auto-rule-links-label').hidden).toBe(true);
    byTestId('manager-auto-rule-collect-links').click();
    byTestId('manager-auto-rule-collect-links').dispatchEvent(new Event('change', { bubbles: true }));
    expect(byTestId('manager-auto-rule-links-label').hidden).toBe(false);
    type(byTestId('manager-auto-rule-regex'), '(');
    expect(byTestId('manager-auto-rule-regex').getAttribute('aria-invalid')).toBe('true');
    byTestId('manager-auto-rule-save').click();
    await waitFor(() => byTestId('manager-auto-rule-problem').textContent === translate('managerAutoRuleError', { error: 'regex' }));
    type(byTestId('manager-auto-rule-regex'), '');
    type(byTestId('manager-auto-rule-name'), 'Big');
    type(byTestId('manager-auto-rule-links'), '*/download/*');
    type(byTestId('manager-auto-rule-min-width'), '1500');
    type(byTestId('manager-auto-rule-min-size'), '200');
    choose(byTestId('manager-auto-rule-when'), 'load');
    type(byTestId('manager-auto-rule-folder'), '{site}/{rule}');
    byTestId('manager-auto-rule-save').click();
    await waitFor(() => allByTestId('manager-auto-rule').length === 1);
    const saved = sent.find((message) => message.action === 'save').rule;
    expect(saved).toMatchObject({
      name: 'Big', host: '*.photos.example.com', collect: ['images', 'links'], linkPattern: '*/download/*', when: 'load', folder: '{site}/{rule}', perMinute: 30, privateWindows: false,
      conditions: { minWidth: 1500, minSize: 200 * 1024, urlRegex: '' },
    });
    expect(editor.hidden).toBe(true);
  });

  it('Test lists what would download in the open page now; a failure says why', async () => {
    answers.test = async () => ({ ok: true, page: { title: 'Feed', url: 'https://www.example.com/feed' }, total: 9, count: 2, items: [
      { url: 'https://cdn.example.com/a.jpg', kind: 'image', width: 2000, height: 1000 }, { url: 'https://cdn.example.com/b.jpg', kind: 'image', width: 0, height: 0 },
    ] });
    await openRules();
    byTestId('manager-auto-rule-try', ruleRow('wide')).click();
    await waitFor(() => allByTestId('manager-auto-rule-found-item').length === 2);
    expect(byTestId('manager-auto-rule-test-result').textContent).toBe(translate('managerAutoRuleTestResult', { count: 2, total: 9, title: 'Feed' }));
    expect(allByTestId('manager-auto-rule-found-dimensions').map((dimensions) => dimensions.textContent.trim())).toEqual(['2000×1000']);
    expect(sent.find((message) => message.action === 'test').rule).toMatchObject({ id: 'wide' });
    answers.test = async () => ({ ok: false, error: 'no-tab' });
    byTestId('manager-auto-rule-try', ruleRow('wide')).click();
    await waitFor(() => byTestId('manager-auto-rule-test-result').textContent === translate('managerAutoRuleTestFailed', { error: 'no-tab' }));
  });

  it('opens a rule made in the media downloader in the editor, once', async () => {
    chrome._clearListeners();
    await chrome.storage.session.set({ [KEY.AUTO_RULE_DRAFT]: { rule: { ...structuredClone(RULE), id: undefined, name: 'example.com', conditions: { ...RULE.conditions, minWidth: 1600 } }, at: Date.now() } });
    await open();
    await waitFor(() => byTestId('manager-auto-rule-editor') && !byTestId('manager-auto-rule-editor').hidden);
    expect(byTestId('manager-auto-rule-editor-title').textContent).toBe(translate('managerAutoRuleNewTitle'));
    expect(byTestId('manager-auto-rule-min-width').value).toBe('1600');
    expect(byTestId('manager-auto-rule-host').value).toBe('*.example.com');
    expect(await chrome.storage.session.get(KEY.AUTO_RULE_DRAFT)).toEqual({});
  });
});
