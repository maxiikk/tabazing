// The media downloader's Download gallery… (the form, the live preview of a pattern, the review as the crawl goes, its
// filters, ticks and downloads) and its automatic download rules (a rule from what is picked, this site's rules on or off,
// the mark on the cards of the sites they run on). The background is faked.
import { describe, it, expect } from 'vitest';
import { waitFor, tick } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';

const PAGE = { url: 'https://photos.example.com/album', title: 'Album' };
const picture = (index, fields = {}) => ({ key: `${index}:https://cdn.example.com/${index}.jpg`, url: `https://cdn.example.com/${index}.jpg`, thumb: '', kind: 'image', format: 'jpg', width: 0, height: 0, size: 0, name: '', page: 1, pageUrl: PAGE.url, ...fields });
let sent = [];
let job = null;
let siteRules = [];
function answering() {
  sent = [];
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (!message) return undefined;
    sent.push(message);
    if (message.type === MESSAGE.MEDIA_FILES) {
      if (message.action === 'find') return { ok: true, items: [{ key: 'cover', url: 'https://cdn.example.com/cover.jpg', name: 'cover', kind: 'image', format: 'jpg', width: 1800, height: 1200, sources: ['page'] }], blocked: false, search: { deep: false, record: false }, recording: null, ...PAGE };
      if (message.action === 'download') return { ok: true, direct: 0, managed: message.items.length, failed: 0 };
      return { ok: true, items: [], ...PAGE };
    }
    if (message.type === MESSAGE.GALLERY) {
      if (message.action === 'get') return { ok: true, job: job && structuredClone(job) };
      if (message.action === 'start') { job = { id: 'g1', mode: message.mode, status: 'running', items: [], pages: 0, errors: 0, checked: 0, total: 0, start: message.start, pattern: message.pattern, title: '', options: message.options }; return { ok: true, id: 'g1' }; }
      return { ok: true };
    }
    if (message.type === MESSAGE.AUTO_RULES) {
      if (message.action === 'site') return { ok: true, rules: structuredClone(siteRules) };
      return { ok: true, started: 2 };
    }
    return undefined;
  });
}
const of = (type, action) => sent.filter((message) => message.type === type && message.action === action);
const typeIn = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };
const change = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };
const menuItem = (label) => waitFor(() => allByTestId('menu-item').find((entry) => entry.textContent.includes(label)));

async function openDownloader(options = {}) {
  await boot({ tabs: [{ title: PAGE.title, url: PAGE.url }], beforeImport: answering, ...options });
  byTestId('downloads-button').click();
  await waitFor(() => byTestId('downloads-list')?.getAttribute('aria-busy') === 'false');
  await tick(5);
}
async function openGallery() {
  byTestId('downloads-more').click();
  (await menuItem(translate('galleryOpen'))).click();
  return waitFor(() => byTestId('gallery-view') || byTestId('gallery-review'));
}

describe('Download gallery…: the form', () => {
  it('starts on the page shown, with the limits, and sends what was chosen', async () => {
    job = null;
    await openDownloader();
    await openGallery();
    expect(byTestId('gallery-start').value).toBe(PAGE.url);
    expect(byTestId('gallery-max-pages').value).toBe('20');
    expect(byTestId('gallery-delay').value).toBe('1');
    expect(byTestId('gallery-same-site').checked).toBe(true);
    expect(byTestId('gallery-pattern-section').hidden).toBe(true);
    typeIn(byTestId('gallery-max-pages'), '3');
    byTestId('gallery-videos').click();
    byTestId('gallery-go').click();
    await waitFor(() => byTestId('gallery-review'));
    expect(of(MESSAGE.GALLERY, 'start')[0]).toMatchObject({ mode: 'pages', start: PAGE.url, options: { maxPages: 3, delay: 1, sameSite: true, videos: true, selector: '' } });
    expect(byTestId('gallery-stop').hidden).toBe(false);
  });

  it('says what is wrong with an address, and previews a pattern live: how many, the first and last, too many', async () => {
    job = null;
    await openDownloader();
    await openGallery();
    typeIn(byTestId('gallery-start'), 'not an address');
    byTestId('gallery-go').click();
    await waitFor(() => !byTestId('gallery-error').hidden);
    expect(byTestId('gallery-error').textContent).toBe(translate('galleryStartFailed', { reason: 'url' }));
    expect(of(MESSAGE.GALLERY, 'start')).toEqual([]);
    change(byTestId('gallery-mode'), 'pattern');
    expect(byTestId('gallery-pages').hidden).toBe(true);
    typeIn(byTestId('gallery-pattern'), 'https://cdn.example.com/img[001-120].jpg');
    expect(byTestId('gallery-preview-count').textContent).toBe(translate('galleryPatternCount', { count: 120 }));
    const urls = allByTestId('gallery-preview-url').map((line) => line.textContent);
    expect(urls[0]).toBe('https://cdn.example.com/img001.jpg');
    expect(urls.at(-1)).toBe('https://cdn.example.com/img120.jpg');
    expect(byTestId('gallery-preview-gap')).toBeTruthy();
    typeIn(byTestId('gallery-pattern'), 'https://cdn.example.com/[a-z][a-z][a-z]/[0-9].jpg');
    expect(byTestId('gallery-preview-capped')).toBeTruthy();
    typeIn(byTestId('gallery-pattern'), 'https://cdn.example.com/[9-x].jpg');
    expect(byTestId('gallery-preview-error')).toBeTruthy();
    typeIn(byTestId('gallery-pattern'), 'https://cdn.example.com/img[1-3].jpg');
    byTestId('gallery-go').click();
    await waitFor(() => byTestId('gallery-review'));
    expect(of(MESSAGE.GALLERY, 'start')[0]).toMatchObject({ mode: 'pattern', pattern: 'https://cdn.example.com/img[1-3].jpg', options: { check: true } });
  });
});

describe('Download gallery…: the review', () => {
  it('shows what the crawl finds as it goes, filters it, ticks, and downloads into the gallery’s folder or as a ZIP', async () => {
    job = { id: 'g1', mode: 'pages', status: 'running', start: PAGE.url, title: 'Holiday', pages: 1, errors: 0, items: [picture(1, { width: 2000, height: 1500 }), picture(2, { width: 300, height: 200 })], options: {} };
    await openDownloader();
    await openGallery();
    expect(allByTestId('gallery-row')).toHaveLength(2);
    expect(byTestId('gallery-progress').textContent).toBe(translate('galleryProgress', { pages: 1, count: 2, errors: 0 }));
    // (the crawl goes on: its new rows come in, then it ends)
    job = { ...job, status: 'done', pages: 2, items: [...job.items, picture(3, { page: 2, size: 4096 })] };
    await waitFor(() => allByTestId('gallery-row').length === 3, { timeout: 3000 });
    await waitFor(() => byTestId('gallery-stop').hidden);
    expect(allByTestId('gallery-row-meta')[0].textContent).toContain('2000 × 1500');
    typeIn(byTestId('gallery-min-width'), '1000');
    // (a size not known passes)
    expect(allByTestId('gallery-row').map((row) => row.dataset.key)).toEqual([job.items[0].key, job.items[2].key]);
    byTestId('gallery-invert').click();
    expect(byTestId('gallery-download').disabled).toBe(true);
    byTestId('gallery-select-all').click();
    expect(byTestId('gallery-download').textContent).toBe(translate('downloadsDownloadCount', { count: 2 }));
    allByTestId('gallery-row-check')[1].click();
    expect(byTestId('gallery-zip').disabled).toBe(true);
    allByTestId('gallery-row-check')[1].click();
    byTestId('gallery-download').click();
    await waitFor(() => of(MESSAGE.MEDIA_FILES, 'download').length === 1);
    const download = of(MESSAGE.MEDIA_FILES, 'download')[0];
    expect(download.items.map((item) => [item.url, item.name])).toEqual([['https://cdn.example.com/1.jpg', 'p01-001'], ['https://cdn.example.com/3.jpg', 'p02-002']]);
    expect(download.options.folder).toBe('photos.example.com/Holiday');
    await waitFor(() => toastText() === translate('downloadsManaged', { count: 2 }));
    byTestId('gallery-zip').click();
    await waitFor(() => of(MESSAGE.MEDIA_FILES, 'download').length === 2);
    expect(of(MESSAGE.MEDIA_FILES, 'download')[1].options).toMatchObject({ zip: true });
  });

  it('Stop cancels the crawl', async () => {
    job = { id: 'g7', mode: 'pages', status: 'running', start: PAGE.url, title: '', pages: 0, errors: 0, items: [], options: {} };
    await openDownloader();
    await openGallery();
    byTestId('gallery-stop').click();
    await waitFor(() => of(MESSAGE.GALLERY, 'cancel').length === 1);
    expect(of(MESSAGE.GALLERY, 'cancel')[0]).toMatchObject({ id: 'g7' });
  });
});

describe('automatic download rules in the media downloader', () => {
  it('makes a rule from the picked pictures, and turns this site’s rules on or off', async () => {
    job = null;
    siteRules = [{ id: 'wide', name: 'Wide', host: '*.example.com', enabled: true, paused: false, when: 'button' }];
    await openDownloader();
    byTestId('downloads-more').click();
    (await menuItem(translate('autoRuleFromItems'))).click();
    await waitFor(() => of(MESSAGE.AUTO_RULES, 'draft').length === 1);
    expect(of(MESSAGE.AUTO_RULES, 'draft')[0]).toMatchObject({ url: PAGE.url, items: [{ url: 'https://cdn.example.com/cover.jpg', kind: 'image', width: 1800, height: 1200 }] });
    byTestId('downloads-more').click();
    const toggle = await menuItem(translate('autoRulesOnSite', { count: 1 }));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    await waitFor(() => of(MESSAGE.AUTO_RULES, 'site-toggle').length === 1);
    expect(of(MESSAGE.AUTO_RULES, 'site-toggle')[0]).toMatchObject({ url: PAGE.url, enabled: false });
    byTestId('downloads-more').click();
    (await menuItem(translate('autoRuleRun', { name: 'Wide' }))).click();
    await waitFor(() => toastText() === translate('autoRuleRanCount', { name: 'Wide', count: 2 }));
    siteRules = [];
  });

  it('marks the cards of the sites whose rules are on', async () => {
    const rules = [{ id: 'wide', name: 'Wide', host: '*.example.com', enabled: true }, { id: 'off', name: 'Off', host: 'other.test', enabled: false }];
    await boot({ tabs: [{ title: 'Album', url: PAGE.url }, { title: 'Other', url: 'https://other.test/' }], beforeImport: () => chrome.storage.local.set({ [KEY.AUTO_RULES]: rules }) });
    expect(byTestId('card-auto-rules', cardOf('Other'))).toBe(null);
    expect(byTestId('card-auto-rules-count', cardOf('Album')).textContent).toBe('1');
    expect(byTestId('card-auto-rules', cardOf('Album')).title).toBe(translate('cardAutoRules', { count: 1, names: 'Wide' }));
    await chrome.storage.local.set({ [KEY.AUTO_RULES]: [] });
    await waitFor(() => byTestId('card-auto-rules', cardOf('Album')) === null);
  });
});
