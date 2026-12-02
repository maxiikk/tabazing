// The switcher's ways to the browser's downloads: the header's ring while some run (utils/download-indicator.js) and its card,
// the drawer's and the palette's way to the download manager page, and Settings -> Downloads.
import { describe, it, expect, beforeEach } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId } from '../helpers/switcher-ui.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { getPreferences } from '../../utils/store.js';

const indicator = () => byTestId('download-indicator');
const managerAsked = () => chrome.runtime.sendMessage.mock.calls.some(([message]) => message && message.type === MESSAGE.MEDIA_FILES && message.action === 'manager');

beforeEach(() => {
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.MEDIA_FILES && message.action === 'manager' ? { ok: true } : undefined));
});

describe('the header’s ring', () => {
  it('stays hidden while nothing downloads', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\done.zip' });
    await boot();
    expect(indicator().hidden).toBe(true);
  });

  it('shows how many run and how far they are, and follows the browser', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\a.iso', state: 'in_progress', bytesReceived: 30, totalBytes: 100 });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\b.iso', state: 'in_progress', bytesReceived: 70, totalBytes: 100 });
    await boot();
    await waitFor(() => !indicator().hidden);
    expect(byTestId('download-indicator-count').textContent).toBe('2');
    expect(indicator().querySelector('.download-ring-value').getAttribute('stroke-dasharray')).toBe('50 100');
    expect(indicator().getAttribute('aria-label')).toBe(translate('downloadIndicatorProgress', { count: 2, percent: 50 }));
    for (const id of [1, 2]) Object.assign(chrome._data.downloadItems.get(id), { state: 'complete', bytesReceived: 100 });
    chrome.downloads.onChanged._emit({ id: 2, state: { previous: 'in_progress', current: 'complete' } });
    await waitFor(() => indicator().hidden);
  });

  it('stays hidden when Settings say so', async () => {
    chrome._addDownloadItem({ id: 1, state: 'in_progress', bytesReceived: 1, totalBytes: 9 });
    await boot({ preferences: { downloadIndicator: false } });
    await tick(20);
    expect(indicator().hidden).toBe(true);
  });

  it('opens a card of the running and the last finished ones, each with what can be done with it', async () => {
    chrome._addDownloadItem({ id: 1, filename: 'C:\\Downloads\\done.pdf', startTime: new Date(Date.now() - 60000).toISOString() });
    chrome._addDownloadItem({ id: 2, filename: 'C:\\Downloads\\big.iso', state: 'in_progress', bytesReceived: 10, totalBytes: 100 });
    await boot();
    await waitFor(() => !indicator().hidden);
    indicator().click();
    await waitFor(() => allByTestId('download-indicator-row').length === 2);
    expect(indicator().getAttribute('aria-expanded')).toBe('true');
    const [running, done] = allByTestId('download-indicator-row');
    expect(byTestId('download-indicator-name', running).textContent).toBe('big.iso');
    expect(byTestId('download-indicator-name', done).textContent).toBe('done.pdf');
    expect([...running.querySelectorAll('button')].map((button) => button.dataset.action)).toEqual(['pause', 'cancel']);
    expect([...done.querySelectorAll('button')].map((button) => button.dataset.action)).toEqual(['open', 'show']);
    expect(document.activeElement).toBe(byTestId('download-indicator-pause', running));
    byTestId('download-indicator-pause', running).click();
    await waitFor(() => chrome.downloads.pause.mock.calls.length === 1);
    expect(chrome.downloads.pause).toHaveBeenCalledWith(2);
    byTestId('download-indicator-open', done).click();
    await waitFor(() => chrome.downloads.open.mock.calls.length === 1);
    expect(chrome.downloads.open).toHaveBeenCalledWith(1);
    key('Escape', { target: byTestId('download-indicator-popover') });
    await waitFor(() => !byTestId('download-indicator-popover'));
    expect(indicator().getAttribute('aria-expanded')).toBe('false');
  });

  it('leads to the download manager page from its card', async () => {
    chrome._addDownloadItem({ id: 1, state: 'in_progress', bytesReceived: 1, totalBytes: 9 });
    await boot();
    await waitFor(() => !indicator().hidden);
    indicator().click();
    await waitFor(() => byTestId('download-indicator-manager'));
    byTestId('download-indicator-manager').click();
    await waitFor(managerAsked);
  });
});

describe('the way to the download manager page', () => {
  it('is in the drawer', async () => {
    await boot();
    expect(byTestId('download-manager-button-label').textContent).toBe(translate('menuDownloadManager'));
    byTestId('download-manager-button').click();
    await waitFor(managerAsked);
  });

  it('is in the palette', async () => {
    const switcher = await boot();
    switcher.openPalette({ from: 'switcher', text: translate('paletteOpenDownloadManager') });
    await tick(40);
    const i = switcher.state.palette.items.findIndex((item) => item.kind === 'action' && item.action.id === 'open-download-manager');
    expect(i).toBeGreaterThanOrEqual(0);
    switcher.state.palette.highlighted = i;
    switcher.paletteHighlight();
    key('Enter');
    await waitFor(managerAsked);
  });

  it('says so when the page can’t be opened', async () => {
    chrome.runtime.sendMessage.mockImplementation(async () => ({ ok: false }));
    await boot();
    byTestId('download-manager-button').click();
    await waitFor(() => byTestId('toast') && byTestId('toast').textContent.includes(translate('actionFailed')));
  });
});

describe('Settings -> Downloads', () => {
  async function openPane(switcher) {
    await chrome.storage.local.set({ [KEY.VIEW]: { sort: 'recent', collapsed: [], settingsTab: 'downloads' } });
    await switcher.openSettings();
    await waitFor(() => byTestId('settings-panel-downloads') && !byTestId('settings-panel-downloads').hidden);
  }

  it('saves the manager’s settings as they change', async () => {
    const switcher = await boot();
    await openPane(switcher);
    const confirm = byTestId('settings-download-confirm-delete');
    expect(confirm.checked).toBe(true);
    confirm.click();
    await waitFor(async () => (await getPreferences()).downloadConfirmDelete === false);
    const view = byTestId('settings-download-view');
    expect([...view.options].map((option) => option.value)).toEqual(['list', 'grid']);
    view.value = 'grid';
    view.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(async () => (await getPreferences()).downloadView === 'grid');
    byTestId('settings-download-columns-type').click();
    await waitFor(async () => (await getPreferences()).downloadColumns.includes('type'));
  });

  it('turns the header’s ring off at once', async () => {
    chrome._addDownloadItem({ id: 1, state: 'in_progress', bytesReceived: 1, totalBytes: 9 });
    const switcher = await boot();
    await waitFor(() => !indicator().hidden);
    await openPane(switcher);
    byTestId('settings-download-indicator').click();
    await waitFor(() => indicator().hidden);
    expect((await getPreferences()).downloadIndicator).toBe(false);
  });

  it('leads to the page, where the rules are', async () => {
    const switcher = await boot();
    await openPane(switcher);
    byTestId('settings-download-manager').click();
    await waitFor(managerAsked);
  });
});
