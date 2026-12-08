// Settings -> Storage (switcher.js storageSettings, warnIfStorageFull): what each feature keeps, the Clean up of what can go
// (asked first where it can't come back), the largest side of a picture put on a page, and the warning as the switcher
// opens when a place with a quota is nearly full.
import { describe, it, expect, vi } from 'vitest';
import { waitFor, tick } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, toastButton } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';
import { getPreferences } from '../../utils/store.js';
import { formatBytes } from '../../utils/media-files.js';
import { entryBytes } from '../../utils/storage-usage.js';
import { dayOf } from '../../utils/review.js';

const PICTURE = 'data:image/png;base64,' + 'A'.repeat(400);
const seed = () => chrome.storage.local.set({
  [KEY.CLOSED_LOG]: [{ url: 'https://gone.example/', title: 'Gone', closedAt: Date.now() }],
  'pv:https://a.example/': 'data:image/webp;base64,' + 'B'.repeat(800),
  drawings: { 'a.example/': { url: 'https://a.example/', title: 'A', t: 1, count: 1, bytes: 10, rev: 'r' } },
  'dw:a.example/': { items: [], images: { used1234: 10 } },
  'dwi:used1234': PICTURE,
  'dwi:lost1234': PICTURE,
});
const row = (feature) => allByTestId('settings-storage-row').find((element) => element.dataset.feature === feature);
const size = (feature) => byTestId('settings-storage-size', row(feature)).textContent;
const clean = (feature) => byTestId('settings-storage-clean', row(feature));
async function openPane() {
  const switcher = await boot({ beforeImport: seed });
  await chrome.storage.local.set({ [KEY.VIEW]: { sort: 'recent', collapsed: [], settingsTab: 'storage' } });
  await switcher.openSettings();
  await waitFor(() => byTestId('settings-panel-storage') && !byTestId('settings-panel-storage').hidden);
  await waitFor(() => row('caches'));
  return switcher;
}

describe('Settings -> Storage', () => {
  it('lists every feature with what it keeps, and a Clean up only where something can go', async () => {
    await openPane();
    expect(allByTestId('settings-storage-row').map((element) => element.dataset.feature))
      .toEqual(['notes', 'stickyNotes', 'drawings', 'siteCode', 'requestRules', 'closedTabs', 'downloads', 'photoEditor', 'caches', 'usage', 'other']);
    expect(size('caches')).toBe(formatBytes(entryBytes('pv:https://a.example/', 'data:image/webp;base64,' + 'B'.repeat(800)), 'en'));
    expect(byTestId('settings-storage-name', row('drawings')).textContent).toBe(translate('storageFeature', { feature: 'drawings' }));
    expect(clean('caches').disabled).toBe(false);
    expect(clean('photoEditor').disabled).toBe(true); // (nothing kept)
    expect(byTestId('settings-storage-clean-none', row('notes'))).not.toBeNull();
    expect(clean('notes')).toBeNull();
    expect(byTestId('settings-storage-summary').textContent).not.toBe(translate('storageMeasuring'));
    expect(allByTestId('settings-storage-place').length).toBeGreaterThanOrEqual(2);
    expect(byTestId('settings-storage-warning').hidden).toBe(true);
  });

  it('cleans up the caches and the pictures no drawing shows at once, saying how many went', async () => {
    await openPane();
    const before = size('caches');
    clean('caches').click();
    await waitFor(() => toastText() === translate('storageCleaned', { count: 1 }));
    expect(Object.keys(await chrome.storage.local.get(null))).not.toContain('pv:https://a.example/');
    await waitFor(() => size('caches') !== before);
    expect(clean('caches').disabled).toBe(true);
    clean('drawings').click();
    await waitFor(async () => !(await chrome.storage.local.get('dwi:lost1234'))['dwi:lost1234']);
    expect((await chrome.storage.local.get('dwi:used1234'))['dwi:used1234']).toBe(PICTURE);
    await waitFor(() => toastText() === translate('storageCleaned', { count: 1 }));
  });

  it('asks before cleaning up what can’t come back (the recently closed tabs)', async () => {
    await openPane();
    clean('closedTabs').click();
    await waitFor(() => byTestId('settings-storage-clean-confirm'));
    expect((await chrome.storage.local.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG]).toHaveLength(1);
    byTestId('settings-storage-clean-ok').click();
    await waitFor(async () => !((await chrome.storage.local.get(KEY.CLOSED_LOG))[KEY.CLOSED_LOG] || []).length);
    await waitFor(() => clean('closedTabs').disabled);
  });

  it('keeps a picture put on a page at the largest side chosen', async () => {
    await openPane();
    const sides = byTestId('settings-picture-side');
    expect(sides.value).toBe('2048');
    expect([...sides.options].map((option) => option.value)).toEqual(['1024', '2048', '4096']);
    sides.value = '1024';
    sides.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(async () => (await getPreferences()).pictureSide === 1024);
  });

  it('shows a place past 80% of its quota', async () => {
    const switcher = await boot({ beforeImport: seed });
    vi.spyOn(chrome.storage.session, 'getBytesInUse').mockResolvedValue(9.5 * 1024 * 1024);
    await chrome.storage.local.set({ [KEY.VIEW]: { sort: 'recent', collapsed: [], settingsTab: 'storage' } });
    await switcher.openSettings();
    await waitFor(() => !byTestId('settings-storage-warning').hidden);
    expect(byTestId('settings-storage-warning').textContent).toBe(translate('storageWarning', { place: 'session', percent: '95%' }));
  });
});

describe('as the switcher opens', () => {
  it('says once a day that a place is nearly full, with a way to Settings -> Storage', async () => {
    await boot({
      beforeImport: async () => {
        await seed();
        vi.spyOn(chrome.storage.session, 'getBytesInUse').mockResolvedValue(9.5 * 1024 * 1024);
      },
    });
    const said = translate('storageWarning', { place: 'session', percent: '95%' });
    await waitFor(() => toastText() === said);
    expect((await chrome.storage.session.get(KEY.STORAGE_WARNED))[KEY.STORAGE_WARNED]).toBe(dayOf());
    toastButton().click();
    await waitFor(() => byTestId('settings-panel-storage') && !byTestId('settings-panel-storage').hidden);
  });

  it('says nothing when it already did today, or nothing is nearly full', async () => {
    await boot({
      beforeImport: async () => {
        await chrome.storage.session.set({ [KEY.STORAGE_WARNED]: dayOf() });
        vi.spyOn(chrome.storage.session, 'getBytesInUse').mockResolvedValue(9.5 * 1024 * 1024);
      },
    });
    await tick(50);
    expect(toastText()).not.toContain('95%');
    await boot();
    await tick(50);
    expect(toastText()).not.toContain('%');
  });
});
