// The media downloader: the button beside the search box and its card (what the page has, kinds, search, orders, filters,
// ticking rows, Options, the keys). The background is faked: each MEDIA_FILES message gets the answer it would give.
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { tick, waitFor, key, scrollable, wheel } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { collectLinks, collectSvgs, discoverIcons } from '../../utils/page-resources.js';

const PAGE = { url: 'https://tube.example/watch', title: 'Cats' };
const item = (name, fields) => ({ key: `https://cdn.example/${name}`, url: `https://cdn.example/${name}`, name, sources: ['network'], ...fields });
const MEDIA = [
  item('small', { kind: 'video', format: 'webm', size: 2e6, duration: 600, height: 360, quality: '360p', sources: ['page'] }),
  item('big', { kind: 'video', format: 'mp4', size: 50e6, duration: 120, height: 720, quality: '720p', thumbnail: 'https://cdn.example/big.jpg' }),
  item('middle', { kind: 'video', format: 'mp4', size: 9e6, duration: 300, height: 1080, quality: '1080p' }),
  item('song', { kind: 'audio', format: 'mp3', size: 5e6, duration: 200 }),
  item('cover', { kind: 'image', format: 'jpeg', size: 2e5 }),
  item('captions', { kind: 'subtitle', format: 'vtt', size: 3e3 }),
];

let sent = [];
let tracksModel = null; // what the background reads of a stream's tracks
function answering(items = MEDIA, { resources = [], ...extra } = {}) {
  sent = [];
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (!message || message.type !== MESSAGE.MEDIA_FILES) return undefined;
    sent.push(message);
    if (message.action === 'tracks') return tracksModel ? { ok: true, model: structuredClone(tracksModel) } : { ok: false };
    if (message.action === 'find') return { ok: true, items: structuredClone(items), blocked: false, search: { deep: false, record: false }, recording: null, ...PAGE, ...extra };
    if (message.action === 'resources') return { ok: true, items: structuredClone(resources), blocked: false, truncated: false, ...PAGE };
    if (message.action === 'probe') return { ok: true, results: message.items.map(({ key: itemKey }) => ({ key: itemKey, size: 7e6, duration: 90 })) };
    if (message.action === 'download') return { ok: true, direct: message.items.length, managed: 0, failed: 0 };
    if (message.action === 'fetch-image') return { ok: false, status: 404 };
    return { ok: true };
  });
}
const sentOf = (action) => sent.filter((message) => message.action === action);
const names = () => allByTestId('downloads-row-name').map((name) => name.textContent);
const row = (name) => allByTestId('downloads-row').find((element) => byTestId('downloads-row-name', element).textContent.startsWith(name + '.'));
const kind = (kindName) => allByTestId('downloads-kind').find((chip) => chip.dataset.kind === kindName);
const change = (element, value) => { element.value = value; element.dispatchEvent(new Event('change')); };
const typeIn = (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); };

async function openWith(items = MEDIA, options = {}) {
  await boot({ tabs: [{ title: 'Cats', url: PAGE.url }], beforeImport: () => answering(items, options.extra), ...options });
  byTestId('downloads-button').click();
  await waitFor(() => byTestId('downloads-list')?.getAttribute('aria-busy') === 'false' && sentOf('find').some((message) => message.scan));
  await tick(5);
  return byTestId('downloads-popover');
}

describe('the button', () => {
  it('sits beside the search box, says how many videos the page loaded, and opens the card as a dialog', async () => {
    await boot({ tabs: [{ title: 'Cats', url: PAGE.url }], beforeImport: () => answering() });
    const button = byTestId('downloads-button');
    expect(byTestId('search-box').nextElementSibling).toBe(button);
    await waitFor(() => !byTestId('downloads-count').hidden);
    expect(byTestId('downloads-count').textContent).toBe('3');
    expect(button.getAttribute('aria-label')).toBe(translate('downloadsButtonCount', { count: 3 }));
    expect(sentOf('find')[0]).toMatchObject({ scan: false }); // the badge only asks what the requests loaded: no scan
    button.click();
    const popover = await waitFor(() => byTestId('downloads-popover'));
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(byTestId('downloads-search'));
  });

  it('a page with no videos: no badge, the plain name', async () => {
    await boot({ tabs: [{ title: 'Cats', url: PAGE.url }], beforeImport: () => answering(MEDIA.filter((entry) => entry.kind !== 'video')) });
    await waitFor(() => sentOf('find').length);
    await tick(5);
    expect(byTestId('downloads-count').hidden).toBe(true);
    expect(byTestId('downloads-button').getAttribute('aria-label')).toBe(translate('downloadsTitle'));
  });
});

describe('the list', () => {
  it('opens on every kind, the largest first; Videos shows the videos, each with its name, details and picture', async () => {
    await openWith();
    expect(kind('all').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'song.mp3', 'small.webm', 'cover.jpg', 'captions.vtt']);
    kind('video').click();
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
    expect(kind('video').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('downloads-row-details', row('big')).textContent).toBe('MP4 · 720p · 2:00 · 50 MB');
    expect(byTestId('downloads-row-image', row('big')).getAttribute('src')).toBe('https://cdn.example/big.jpg');
    expect(byTestId('downloads-row-image', row('middle'))).toBe(null); // no picture: the kind's icon only
    expect(byTestId('downloads-row-thumb', row('middle')).querySelector('svg')).not.toBe(null);
    expect(byTestId('downloads-status').textContent).toBe(translate('downloadsShown', { shown: 3, total: 6 }));
  });

  it('the kinds, each with its count; one with none can be picked too, and says so', async () => {
    await openWith(MEDIA.filter((entry) => entry.kind !== 'subtitle'));
    expect(allByTestId('downloads-kind').map((chip) => [chip.dataset.kind, byTestId('downloads-kind-count', chip)?.textContent ?? null])).toEqual([
      ['all', '5'], ['video', '3'], ['audio', '1'], ['image', '1'], ['subtitle', '0'], ['link', null], ['archive', null], ['svg', null], ['icon', null], // (the page's own: counted once read)
    ]);
    expect(allByTestId('downloads-kind').every((chip) => !chip.disabled)).toBe(true);
    kind('subtitle').click();
    expect(kind('subtitle').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual([]);
    expect(byTestId('downloads-empty-text').textContent).toBe(translate('downloadsNoKind'));
    byTestId('downloads-empty-all').click();
    expect(kind('all').getAttribute('aria-pressed')).toBe('true');
    kind('audio').click();
    expect(names()).toEqual(['song.mp3']);
    kind('image').click();
    expect(names()).toEqual(['cover.jpg']);
    kind('all').click();
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'song.mp3', 'small.webm', 'cover.jpg']);
  });

  it('the wheel scrolls the list and Options (the overlay keeps it only from what can’t scroll)', async () => {
    await openWith();
    const list = scrollable(byTestId('downloads-list'), { height: 400 });
    expect(wheel(byTestId('downloads-row-name', row('big')), { deltaY: 100 }).defaultPrevented).toBe(false);
    expect(wheel(byTestId('downloads-heading'), { deltaY: 100 }).defaultPrevented).toBe(true);
    list.scrollTop = 300; // (at its end: down goes nowhere, up still scrolls)
    expect(wheel(byTestId('downloads-row-name', row('big')), { deltaY: 100 }).defaultPrevented).toBe(true);
    expect(wheel(byTestId('downloads-row-name', row('big')), { deltaY: -100 }).defaultPrevented).toBe(false);
    byTestId('downloads-select-all').click();
    byTestId('downloads-options').click();
    expect(wheel(scrollable(await waitFor(() => byTestId('downloads-options-body')), { height: 300 }), { deltaY: 100 }).defaultPrevented).toBe(false);
  });

  it('six orders, the one chosen kept for next time', async () => {
    await openWith();
    kind('video').click();
    const sort = byTestId('downloads-sort');
    change(sort, 'size-asc');
    expect(names()).toEqual(['small.webm', 'middle.mp4', 'big.mp4']);
    change(sort, 'name-asc');
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
    change(sort, 'name-desc');
    expect(names()).toEqual(['small.webm', 'middle.mp4', 'big.mp4']);
    change(sort, 'duration-desc');
    expect(names()).toEqual(['small.webm', 'middle.mp4', 'big.mp4']);
    change(sort, 'duration-asc');
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
    await waitFor(async () => (await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS))[KEY.DOWNLOAD_SETTINGS]?.sort === 'duration-asc');
    byTestId('downloads-close').click();
    byTestId('downloads-button').click();
    await waitFor(() => names().length === 6 && byTestId('downloads-sort').value === 'duration-asc');
    kind('video').click();
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
  });

  it('the search finds by name, format or address; nothing found offers to look in every kind and to clear', async () => {
    await openWith();
    kind('video').click();
    const search = byTestId('downloads-search');
    typeIn(search, 'webm');
    expect(names()).toEqual(['small.webm']);
    typeIn(search, 'song');
    expect(names()).toEqual([]);
    expect(byTestId('downloads-empty-text').textContent).toBe(translate('downloadsNoMatch'));
    byTestId('downloads-empty-all').click();
    expect(names()).toEqual(['song.mp3']);
    typeIn(search, 'nothing like it');
    byTestId('downloads-empty-clear').click();
    expect(search.value).toBe('');
    expect(names()).toHaveLength(6);
  });

  it('the filters: format, minimum size and quality, where it was found; their count on the button', async () => {
    await openWith();
    const toggle = byTestId('downloads-filters-toggle');
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    change(byTestId('downloads-filter-format'), 'mp4');
    expect(names()).toEqual(['big.mp4', 'middle.mp4']);
    change(byTestId('downloads-filter-quality'), '1080');
    expect(names()).toEqual(['middle.mp4']);
    expect(byTestId('downloads-filters-count').textContent).toBe('2');
    byTestId('downloads-filters-clear').click();
    change(byTestId('downloads-filter-size'), String(10e6));
    expect(names()).toEqual(['big.mp4']);
    change(byTestId('downloads-filter-size'), '0');
    change(byTestId('downloads-filter-source'), 'page');
    expect(names()).toEqual(['small.webm']);
  });

  it('sizes not known yet are asked of the servers, and shown', async () => {
    await openWith([item('unknown', { kind: 'video', format: 'mp4' })]);
    await waitFor(() => sentOf('probe').length);
    expect(sentOf('probe')[0].items).toEqual([{ key: 'https://cdn.example/unknown', url: 'https://cdn.example/unknown', format: 'mp4' }]);
    await waitFor(() => byTestId('downloads-row-details').textContent === 'MP4 · 1:30 · 7 MB');
  });

  it('nothing found: says so and offers a deep search; a page the browser keeps out says that', async () => {
    await openWith([]);
    expect(byTestId('downloads-empty-text').textContent).toBe(translate('downloadsNone'));
    expect(byTestId('downloads-empty-deep')).not.toBe(null);
    byTestId('downloads-close').click();
    answering([], { blocked: true });
    byTestId('downloads-button').click();
    await waitFor(() => byTestId('downloads-empty-text')?.textContent === translate('downloadsBlocked'));
    expect(byTestId('downloads-empty-deep')).toBe(null);
  });

  it('a player’s stream is recorded, not downloaded, and can’t be ticked', async () => {
    await openWith([item('Player', { kind: 'video', format: 'mse', recordable: true, sources: ['deep'] })]);
    expect(byTestId('downloads-row-name').textContent).toBe('Player');
    expect(byTestId('downloads-row-check').disabled).toBe(true);
    expect(byTestId('downloads-row-badge').textContent).toBe(translate('downloadsBadgeRecord'));
    expect(byTestId('downloads-row-download').getAttribute('aria-label')).toBe(translate('downloadsRecordName', { name: 'Player' }));
  });
});

describe('downloading', () => {
  it('Edit in Media studio (a video or sound row’s ⋯, and its preview) sends it to the download manager for the studio', async () => {
    await openWith();
    const menuItem = () => allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('studioEditInMenu')));
    kind('image').click();
    byTestId('downloads-row-more', row('cover')).click();
    await tick(2);
    expect(menuItem()).toBeUndefined();
    key('Escape');
    kind('video').click();
    byTestId('downloads-row-more', row('big')).click();
    (await waitFor(() => menuItem())).click();
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items).toEqual([expect.objectContaining({ url: 'https://cdn.example/big', name: 'big', extension: 'mp4' })]);
    expect(sentOf('download')[0].options).toMatchObject({ studio: true, tags: false });
    await waitFor(() => toastText() === translate('studioDownloading'));

    byTestId('downloads-row-more', row('middle')).click();
    (await waitFor(() => allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('downloadsPreview'))))).click();
    (await waitFor(() => byTestId('downloads-preview-studio'))).click();
    await waitFor(() => sentOf('download').length === 2);
    expect(sentOf('download')[1]).toMatchObject({ items: [expect.objectContaining({ name: 'middle' })], options: { studio: true } });
    expect(byTestId('downloads-preview-view')).toBe(null);
  });

  it('Edit (a picture row’s ⋯, or Convert with one picture ticked): the background opens it in the photo editor; not for a video', async () => {
    await openWith();
    const menuItem = () => allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('photoEditMenu')));
    kind('video').click();
    byTestId('downloads-row-more', row('big')).click();
    await tick(2);
    expect(menuItem()).toBeUndefined();
    key('Escape');
    kind('image').click();
    byTestId('downloads-row-more', row('cover')).click();
    (await waitFor(() => menuItem())).click();
    await waitFor(() => sentOf('edit-image').length);
    expect(sentOf('edit-image')[0]).toMatchObject({ url: 'https://cdn.example/cover', name: 'cover.jpeg', tabId: expect.any(Number) });

    await openWith();
    kind('image').click();
    byTestId('downloads-row-check', row('cover')).click();
    byTestId('downloads-convert').click();
    const edit = await waitFor(() => byTestId('downloads-convert-photo-editor'));
    expect(edit.hidden).toBe(false);
    edit.click();
    await waitFor(() => sentOf('edit-image').length);
    expect(sentOf('edit-image')[0]).toMatchObject({ url: 'https://cdn.example/cover' });
  });

  it('the header’s ⋯ Edit pictures in Image tools: the pictures listed downloaded for the image tools, not saved; none listed: off', async () => {
    await openWith();
    const menuItem = () => allByTestId('menu-item').find((entry) => entry.textContent.includes('Image tools'));
    kind('video').click();
    byTestId('downloads-more').click();
    const off = await waitFor(() => menuItem());
    expect(off.disabled || off.getAttribute('aria-disabled') === 'true').toBe(true);
    key('Escape');
    kind('image').click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem())).click();
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items).toEqual([expect.objectContaining({ name: 'cover' })]);
    expect(sentOf('download')[0].options).toMatchObject({ images: true, zip: false, tags: false });
    await waitFor(() => toastText() === translate('imagesDownloading', { count: 1 }));
  });

  it('a row’s button saves it to Downloads at once, with its name and extension', async () => {
    await openWith();
    byTestId('downloads-row-download', row('big')).click();
    await waitFor(() => sentOf('download').length);
    const [message] = sentOf('download');
    expect(message.items).toEqual([expect.objectContaining({ url: 'https://cdn.example/big', name: 'big', extension: 'mp4', size: 50e6 })]);
    expect(message.options).toMatchObject({ folder: '', conflict: 'uniquify', connections: 1, speedLimit: 0, saveAs: false });
    await waitFor(() => toastText() === translate('downloadsStarted', { count: 1 }));
  });

  it('ticked rows go together; Shift ticks a range; Select all ticks what is shown', async () => {
    await openWith();
    kind('video').click();
    const download = byTestId('downloads-download');
    expect(download.disabled).toBe(true);
    byTestId('downloads-row-check', row('big')).click();
    byTestId('downloads-row-check', row('small')).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(allByTestId('downloads-row-check').map((box) => box.checked)).toEqual([true, true, true]);
    expect(byTestId('downloads-selection').textContent).toBe(translate('downloadsSelected', { count: 3 }) + ' · 61 MB');
    expect(download.textContent).toBe(translate('downloadsDownloadCount', { count: 3 }));
    byTestId('downloads-select-all').click();
    expect(allByTestId('downloads-row-check').map((box) => box.checked)).toEqual([false, false, false]);
    byTestId('downloads-select-all').click();
    download.click();
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items.map((file) => file.name)).toEqual(['big', 'middle', 'small']);
  });

  it('Options: a folder, the names by a pattern, connections, a speed limit; kept for next time', async () => {
    await openWith();
    byTestId('downloads-row-check', row('big')).click();
    byTestId('downloads-row-check', row('middle')).click();
    byTestId('downloads-options').click();
    const view = await waitFor(() => byTestId('downloads-options-view'));
    expect(byTestId('downloads-popover').getAttribute('aria-labelledby')).toBe('downloads-options-heading');
    expect(byTestId('downloads-options-subject').textContent).toBe(translate('downloadsFiles', { count: 2 }));
    typeIn(byTestId('downloads-option-folder'), 'Cats/../videos');
    const pattern = byTestId('downloads-option-pattern');
    expect(document.activeElement).toBe(pattern);
    typeIn(pattern, '');
    allByTestId('downloads-option-token').find((token) => token.textContent === '{index}').click();
    pattern.value += ' ';
    allByTestId('downloads-option-token').find((token) => token.textContent === '{name}').click();
    expect(pattern.value).toBe('{index} {name}');
    expect(byTestId('downloads-option-path').textContent).toBe(translate('downloadsWhere', { path: 'Downloads/Cats/videos/1 big.mp4' }));
    change(byTestId('downloads-option-connections'), '8');
    change(byTestId('downloads-option-speed'), String(1e6));
    byTestId('downloads-option-save-as').click();
    view.requestSubmit(byTestId('downloads-option-download'));
    await waitFor(() => sentOf('download').length);
    const [message] = sentOf('download');
    expect(message.items.map((file) => file.name)).toEqual(['1 big', '2 middle']);
    expect(message.options).toMatchObject({ folder: 'Cats/videos', connections: 8, speedLimit: 1e6, saveAs: true, referer: PAGE.url });
    expect(message.options.pattern).toBeUndefined();
    expect(byTestId('downloads-options-view')).toBe(null);
    const kept = (await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS))[KEY.DOWNLOAD_SETTINGS];
    expect(kept).toMatchObject({ folder: 'Cats/videos', pattern: '{index} {name}', connections: 8, speedLimit: 1e6, saveAs: true, sort: 'size-desc' });
    // Next time Options starts from them; Reset goes back to the defaults.
    byTestId('downloads-row-more', row('big')).click();
    allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('downloadsWithOptions'))).click();
    await waitFor(() => byTestId('downloads-options-view'));
    expect(byTestId('downloads-option-folder').value).toBe('Cats/videos');
    expect(byTestId('downloads-option-name').value).toBe('big');
    expect(byTestId('downloads-option-connections').value).toBe('8');
    byTestId('downloads-option-reset').click();
    expect(byTestId('downloads-option-folder').value).toBe('');
    expect(byTestId('downloads-option-connections').value).toBe('1');
    expect(byTestId('downloads-option-save-as').checked).toBe(false);
  });

  it('one file’s Options: its own name, with its extension beside it', async () => {
    await openWith();
    byTestId('downloads-row-more', row('small')).click();
    allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('downloadsWithOptions'))).click();
    const view = await waitFor(() => byTestId('downloads-options-view'));
    expect(byTestId('downloads-option-extension').textContent).toBe('.webm');
    typeIn(byTestId('downloads-option-name'), 'My: clip?');
    view.requestSubmit(byTestId('downloads-option-download'));
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items[0]).toMatchObject({ name: 'My clip', extension: 'webm' }); // what Windows forbids in a name goes
  });

  it('Options: turbo, and a start later (a time already past is refused); planned ones are said so', async () => {
    await openWith();
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      if (!message || message.type !== MESSAGE.MEDIA_FILES) return undefined;
      sent.push(message);
      return { ok: true, direct: 0, managed: 0, failed: 0, planned: message.items.length };
    });
    byTestId('downloads-row-more', row('big')).click();
    allByTestId('menu-item').find((entry) => entry.textContent.includes(translate('downloadsWithOptions'))).click();
    const view = await waitFor(() => byTestId('downloads-options-view'));
    const startAt = byTestId('downloads-option-start-at');
    expect(startAt.hidden).toBe(true);
    byTestId('downloads-option-turbo').click();
    change(byTestId('downloads-option-start'), 'at');
    expect(startAt.hidden).toBe(false);
    typeIn(startAt, '2000-01-01T10:00');
    view.requestSubmit(byTestId('downloads-option-download'));
    expect(byTestId('downloads-option-start-error').hidden).toBe(false);
    expect(byTestId('downloads-option-start-error').textContent).toBe(translate('downloadsStartPast'));
    expect(startAt.getAttribute('aria-invalid')).toBe('true');
    expect(sentOf('download')).toEqual([]);
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    later.setSeconds(0, 0);
    const pad = (number) => String(number).padStart(2, '0');
    typeIn(startAt, `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}T${pad(later.getHours())}:${pad(later.getMinutes())}`);
    view.requestSubmit(byTestId('downloads-option-download'));
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].options).toMatchObject({ turbo: true, start: 'at', startAt: later.getTime() });
    await waitFor(() => toastText() === translate('downloadsPlanned', { count: 1 }));
    expect((await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS))[KEY.DOWNLOAD_SETTINGS]).toMatchObject({ turbo: true });
  });
});

describe('a site’s rows, the preview, commands and links', () => {
  const ID = 'abcdefghijk';
  const sound = { url: 'https://media.example/sound.m4a', format: 'm4a', size: 2e6 };
  const SITE = [
    {
      key: `youtube:${ID}:1080p`, provider: 'youtube', url: 'https://media.example/1080.mp4', name: 'Cats 1080p', title: 'Cats', kind: 'video', format: 'mp4', size: 80e6, height: 1080,
      duration: 120, quality: '1080p', codec: 'H.264', videoOnly: true, audio: sound, thumbnail: 'https://media.example/cats.jpg', tags: { title: 'Cats', artist: 'Cat channel' }, downloaded: true,
      variants: [
        { url: 'https://media.example/1080.mp4', format: 'mp4', codec: 'H.264', height: 1080, size: 80e6, audio: sound, videoOnly: true },
        { url: 'https://media.example/1080.webm', format: 'webm', codec: 'VP9', height: 1080, size: 60e6, audio: { url: 'https://media.example/sound.webm', format: 'webm', size: 2e6 }, videoOnly: true },
      ],
      sources: ['site'],
    },
    { key: `youtube:${ID}:subtitle:en`, provider: 'youtube', url: 'https://media.example/en.vtt', name: 'Cats (English)', kind: 'subtitle', format: 'vtt', quality: 'en', sources: ['site'] },
    { key: `youtube:${ID}:subtitle:de:auto`, provider: 'youtube', url: 'https://media.example/de.vtt', name: 'Cats (German)', kind: 'subtitle', format: 'vtt', quality: 'de', automatic: true, sources: ['site'] },
    {
      key: 'youtube:zyxwvutsrqp:playlist', provider: 'youtube', url: 'https://www.youtube.com/watch?v=zyxwvutsrqp', name: 'Next one', kind: 'video', format: 'mp4', duration: 60,
      resolve: { provider: 'youtube', id: 'zyxwvutsrqp' }, playlist: { title: 'Mix', index: 2 }, sources: ['playlist'],
    },
  ];
  const badges = (name) => allByTestId('downloads-row-badge', row(name)).map((badge) => badge.textContent);
  const menuItem = (label) => allByTestId('menu-item').find((entry) => entry.textContent.includes(label));
  const rowMenu = async (name, label) => {
    byTestId('downloads-row-more', row(name)).click();
    (await waitFor(() => menuItem(label))).click();
  };

  it('marks what was downloaded, a playlist’s place, a video without its sound; another codec is a file of its own', async () => {
    await openWith(SITE);
    expect(badges('Cats 1080p')).toEqual([translate('downloadsBadgeDownloaded'), translate('downloadsBadgeNoSound')]);
    expect(badges('Next one')).toEqual([translate('downloadsBadgePlaylist', { index: 2 })]);
    await rowMenu('Cats 1080p', translate('downloadsQuality'));
    (await waitFor(() => menuItem('VP9'))).click();
    await waitFor(() => row('Cats 1080p') && byTestId('downloads-row-name', row('Cats 1080p')).textContent === 'Cats 1080p.webm');
    byTestId('downloads-row-download', row('Cats 1080p')).click();
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items[0]).toMatchObject({ url: 'https://media.example/1080.webm', format: 'webm', extension: 'webm', audio: { url: 'https://media.example/sound.webm' }, tags: { artist: 'Cat channel' } });
  });

  it('Options: sections, a conversion, the video’s subtitles beside it, a part of it, its tags', async () => {
    await openWith(SITE);
    await rowMenu('Cats 1080p', translate('downloadsWithOptions'));
    const view = await waitFor(() => byTestId('downloads-options-view'));
    expect(allByTestId('downloads-section-save-legend').map((legend) => legend.textContent)).toEqual([translate('downloadsSectionSave')]);
    expect(byTestId('downloads-section-format')).not.toBe(null);
    expect(byTestId('downloads-section-transfer')).not.toBe(null);
    const subtitles = byTestId('downloads-option-subtitles');
    expect([...subtitles.options].map((option) => option.value)).toEqual(['', 'en', 'de:auto']);
    expect([...subtitles.options].map((option) => option.textContent)).toContain(translate('downloadsSubtitleAutomatic', { language: 'German' }));
    change(subtitles, 'en');
    const convert = byTestId('downloads-option-convert');
    expect([...convert.options].map((option) => option.value)).toEqual(['', 'mov', 'mkv', 'webm', 'm4a', 'mp3', 'opus', 'wav']);
    change(convert, 'mov');
    expect(byTestId('downloads-option-extension').textContent).toBe('.mov');
    // A wrong part is said, on its box, and nothing is sent.
    const from = byTestId('downloads-option-trim-from'), to = byTestId('downloads-option-trim-to');
    typeIn(from, '1:30');
    typeIn(to, '0:10');
    view.requestSubmit(byTestId('downloads-option-download'));
    expect(to.getAttribute('aria-invalid')).toBe('true');
    expect(to.getAttribute('aria-describedby')).toBe('downloads-option-trim-error');
    expect(byTestId('downloads-option-trim-error').hidden).toBe(false);
    expect(document.activeElement).toBe(to);
    expect(sentOf('download')).toEqual([]);
    typeIn(to, '1:45');
    expect(to.hasAttribute('aria-invalid')).toBe(false);
    byTestId('downloads-option-tags').click(); // (off)
    view.requestSubmit(byTestId('downloads-option-download'));
    await waitFor(() => sentOf('download').length);
    const [message] = sentOf('download');
    expect(message.items).toEqual([
      expect.objectContaining({ key: `youtube:${ID}:1080p`, convert: 'mov', audio: sound }),
      expect.objectContaining({ url: 'https://media.example/en.vtt', name: 'Cats 1080p.en', extension: 'vtt', kind: 'subtitle', convert: '' }),
    ]);
    expect(message.options).toMatchObject({ convert: 'mov', trim: { start: 90, end: 105 }, tags: false });
    expect(message.options.subtitles).toBeUndefined();
    const kept = (await chrome.storage.local.get(KEY.DOWNLOAD_SETTINGS))[KEY.DOWNLOAD_SETTINGS];
    expect(kept).toMatchObject({ convert: 'mov', subtitles: 'en', tags: false });
  });

  it('a playlist’s video found only when downloaded: any height or its sound; several go into one ZIP', async () => {
    await openWith(SITE);
    byTestId('downloads-row-check', row('Cats 1080p')).click();
    byTestId('downloads-row-check', row('Next one')).click();
    byTestId('downloads-options').click();
    const view = await waitFor(() => byTestId('downloads-options-view'));
    const quality = byTestId('downloads-option-quality');
    expect([...quality.options].map((option) => option.value)).toEqual(['best', '2160', '1440', '1080', '720', '480', '360', 'audio']);
    change(quality, '720');
    byTestId('downloads-option-zip').click();
    expect(byTestId('downloads-option-path').textContent).toBe(translate('downloadsWhere', { path: 'Downloads/Cats.zip' }));
    expect(byTestId('downloads-option-trim')).toBe(null); // (one file only)
    view.requestSubmit(byTestId('downloads-option-download'));
    await waitFor(() => sentOf('download').length);
    const [message] = sentOf('download');
    expect(message.options).toMatchObject({ quality: '720', zip: true });
    expect(message.items[1]).toMatchObject({ resolve: { provider: 'youtube', id: 'zyxwvutsrqp' } });
  });

  it('Preview plays the file in the card, its separate sound with it; Esc stops it and goes back to the row’s ⋯', async () => {
    await openWith(SITE);
    await rowMenu('Cats 1080p', translate('downloadsPreview'));
    const view = await waitFor(() => byTestId('downloads-preview-view'));
    expect(byTestId('downloads-popover').getAttribute('aria-labelledby')).toBe('downloads-preview-heading');
    expect(byTestId('downloads-list-view').hidden).toBe(true);
    const media = byTestId('downloads-preview-media', view), soundTrack = byTestId('downloads-preview-sound', view);
    expect(media.tagName).toBe('VIDEO');
    expect(media.getAttribute('src')).toBe('https://media.example/1080.mp4');
    expect(soundTrack.getAttribute('src')).toBe(sound.url);
    expect(document.activeElement).toBe(media);
    media.dispatchEvent(new Event('error'));
    expect(byTestId('downloads-preview-error').hidden).toBe(false);
    key('Escape');
    expect(byTestId('downloads-preview-view')).toBe(null);
    expect(media.hasAttribute('src')).toBe(false);
    expect(byTestId('downloads-popover')).not.toBe(null);
    expect(document.activeElement).toBe(byTestId('downloads-row-more', row('Cats 1080p')));
  });

  it('copies a command for yt-dlp, ffmpeg or curl, quoted for a shell', async () => {
    const clipboard = { writeText: vi.fn(async () => {}) };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    await openWith([...SITE, item('it’s', { kind: 'video', format: 'mp4', size: 1e6 })]);
    await rowMenu('Cats 1080p', translate('downloadsCopyCommand'));
    (await waitFor(() => menuItem(translate('downloadsCommandFor', { tool: 'yt-dlp' })))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 1);
    expect(clipboard.writeText).toHaveBeenLastCalledWith(`yt-dlp -f 'bv*[height<=1080]+ba/b[height<=1080]' -o 'Cats 1080p.%(ext)s' 'https://www.youtube.com/watch?v=${ID}'`);
    await waitFor(() => toastText() === translate('downloadsCommandCopied', { tool: 'yt-dlp' }));
    await rowMenu('Cats 1080p', translate('downloadsCopyCommand'));
    (await waitFor(() => menuItem(translate('downloadsCommandFor', { tool: 'ffmpeg' })))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 2);
    expect(clipboard.writeText).toHaveBeenLastCalledWith(`ffmpeg -headers 'Referer: ${PAGE.url}\r\n' -i 'https://media.example/1080.mp4' -headers 'Referer: ${PAGE.url}\r\n' -i '${sound.url}' -c copy 'Cats 1080p.mp4'`);
    await rowMenu('it’s', translate('downloadsCopyCommand'));
    (await waitFor(() => menuItem(translate('downloadsCommandFor', { tool: 'curl' })))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 3);
    expect(clipboard.writeText).toHaveBeenLastCalledWith(`curl -L -e '${PAGE.url}' -o 'it’s.mp4' 'https://cdn.example/it’s'`);
  });

  it('a link pasted in the search is looked up with Enter, its files listed first', async () => {
    await openWith();
    const found = { ...item('linked', { kind: 'video', format: 'mp4', size: 3e6 }), sources: ['link'] };
    const answer = chrome.runtime.sendMessage.getMockImplementation();
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.action === 'lookup' ? (sent.push(message), { ok: true, items: [found] }) : answer(message)));
    const search = byTestId('downloads-search');
    typeIn(search, 'https://other.example/clip');
    search.focus();
    key('Enter');
    await waitFor(() => names().includes('linked.mp4'));
    expect(sentOf('lookup')[0]).toMatchObject({ url: 'https://other.example/clip' });
    expect(names()).toEqual(['linked.mp4']); // (only what the link has: the filter shows its source)
    expect(search.value).toBe('');
    await waitFor(() => toastText() === translate('downloadsLinkFound', { count: 1 }));
  });
});

describe('streams: live, protected, their tracks', () => {
  const menuItem = (label) => allByTestId('menu-item').find((entry) => entry.textContent.includes(label));
  afterEach(() => { tracksModel = null; });

  it('a live stream: a LIVE badge; its button and ⋯ open Record, which starts it in the background with its limits', async () => {
    await openWith([item('Concert', { kind: 'video', format: 'hls', live: true, quality: '1080p' })], { preferences: { downloadRecordMinutes: 30 } });
    expect(byTestId('downloads-row-live').textContent).toBe(translate('downloadsBadgeLive'));
    const button = byTestId('downloads-row-download');
    expect(button.getAttribute('aria-label')).toBe(translate('downloadsRecordName', { name: 'Concert' }));
    byTestId('downloads-row-more').click();
    expect(await waitFor(() => menuItem(translate('downloadsRecordLive')))).toBeTruthy();
    document.querySelectorAll('.menu').forEach((menu) => menu.close());
    button.click();
    const view = await waitFor(() => byTestId('downloads-record-view'));
    expect(byTestId('downloads-record-view-heading').textContent).toBe(translate('downloadsRecordHeading'));
    expect(byTestId('downloads-record-minutes').value).toBe('30');
    expect(byTestId('downloads-record-note', view).textContent).toBe(translate('downloadsRecordNote'));
    change(byTestId('downloads-record-start'), 'rewind');
    change(byTestId('downloads-record-size'), '2000');
    byTestId('downloads-record-go').click();
    await waitFor(() => sentOf('record').length);
    expect(sentOf('record')[0]).toMatchObject({ url: 'https://cdn.example/Concert', start: 'rewind', minutes: 30, megabytes: 2000, name: 'Concert', prefer: { maxHeight: 0 } });
    await waitFor(() => !byTestId('downloads-record-view'));
    expect(toastText()).toBe(translate('downloadsRecordStarted'));
  });

  it('a protected stream: a lock, its button says why (not a download), and opens what DRM is, what was found, what can still be saved', async () => {
    tracksModel = {
      format: 'dash', live: false, duration: 60, drm: ['widevine', 'playready'], protected: true,
      videos: [{ id: 'v0', url: 'https://cdn.example/v.mp4', width: 1920, height: 1080, bandwidth: 5e6, codecs: 'avc1.640028', protected: true }],
      audios: [{ id: 'a0', url: 'https://cdn.example/a.mp4', language: 'en', name: '', channels: '2', codecs: 'mp4a.40.2', protected: true }],
      subtitles: [{ id: 's0', url: 'https://cdn.example/en.vtt', language: 'en', name: '', forced: false, format: 'vtt', protected: false }],
    };
    await openWith([item('Film', { kind: 'video', format: 'dash', protected: true, drm: ['widevine', 'playready'] })]);
    const why = translate('downloadsLockedName', { name: 'Film', system: 'Widevine and PlayReady' });
    expect(byTestId('downloads-row-lock').title).toBe(why);
    const button = byTestId('downloads-row-download');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe(why);
    button.click();
    const view = await waitFor(() => byTestId('downloads-drm-view'));
    expect(byTestId('downloads-drm-what', view).textContent).toBe(translate('downloadsDrmWhat'));
    expect(byTestId('downloads-drm-system', view).textContent).toBe(translate('downloadsDrmFound', { systems: 'Widevine and PlayReady' }));
    expect(byTestId('downloads-drm-never', view).textContent).toBe(translate('downloadsDrmNever'));
    const subtitle = await waitFor(() => byTestId('downloads-drm-subtitle'));
    expect(subtitle.textContent).toBe(translate('downloadsDrmSubtitle', { language: 'English' }));
    expect(byTestId('downloads-drm-sound')).toBe(null); // (its sound is encrypted too)
    expect(sentOf('download')).toEqual([]);
    subtitle.click();
    await waitFor(() => byTestId('downloads-subtitle-view'));
    change(byTestId('downloads-subtitle-format'), 'vtt');
    typeIn(byTestId('downloads-subtitle-shift'), '-250');
    byTestId('downloads-subtitle-styling').click();
    byTestId('downloads-subtitle-save').click();
    await waitFor(() => sentOf('subtitle').length);
    expect(sentOf('subtitle')[0]).toMatchObject({ track: { url: 'https://cdn.example/en.vtt', id: 's0', segmented: false }, streamUrl: 'https://cdn.example/Film', to: 'vtt', shift: -250, keepStyling: false });
  });

  it('a page whose player uses copy protection says so; its player’s stream is locked and can’t be recorded', async () => {
    await openWith([item('Player', { kind: 'video', format: 'mse', recordable: true, sources: ['deep'] })], { extra: { keySystems: ['widevine'] } });
    expect(byTestId('downloads-drm-page').textContent).toBe(translate('downloadsDrmPage', { systems: 'Widevine' }));
    expect(byTestId('downloads-row-lock')).toBeTruthy();
    expect(byTestId('downloads-row-download').getAttribute('aria-disabled')).toBe('true');
    byTestId('downloads-drm-why').click();
    expect(byTestId('downloads-drm-system', await waitFor(() => byTestId('downloads-drm-view'))).textContent).toBe(translate('downloadsDrmFound', { systems: 'Widevine' }));
    expect(sentOf('record')).toEqual([]);
  });

  it('Choose quality and tracks: the preferred ones ticked, several sound tracks and subtitles; MKV with them, an MP4’s subtitles beside it', async () => {
    tracksModel = {
      format: 'hls', live: false, duration: 100, drm: [], protected: false,
      videos: [
        { id: 'v0', url: 'https://cdn.example/1080.m3u8', width: 1920, height: 1080, bandwidth: 5e6, codecs: 'avc1.640028', frameRate: 25, audioGroup: 'aac', size: 62.5e6 },
        { id: 'v1', url: 'https://cdn.example/720.m3u8', width: 1280, height: 720, bandwidth: 2.5e6, codecs: 'avc1.4d401f', frameRate: 25, audioGroup: 'aac', size: 31.25e6 },
      ],
      audios: [
        { id: 'a0', url: 'https://cdn.example/en.m3u8', language: 'en', name: 'English', channels: '2', codecs: 'mp4a.40.2', group: 'aac', default: true },
        { id: 'a1', url: 'https://cdn.example/el.m3u8', language: 'el', name: 'Ελληνικά', channels: '6', codecs: 'mp4a.40.2', group: 'aac', default: false },
      ],
      subtitles: [{ id: 's0', url: 'https://cdn.example/subs-el.m3u8', language: 'el', name: 'Ελληνικά', forced: false, format: 'vtt', segmented: true }],
    };
    await openWith([item('Show', { kind: 'video', format: 'hls', duration: 100 })], { preferences: { downloadAudioLanguage: 'el', downloadMaxHeight: 720 } });
    byTestId('downloads-row-more').click();
    (await waitFor(() => menuItem(translate('downloadsChooseTracks')))).click();
    const view = await waitFor(() => byTestId('downloads-tracks-view') && allByTestId('downloads-track-video').length && byTestId('downloads-tracks-view'));
    const ticked = (type) => allByTestId(`downloads-track-${type}-input`, view).filter((box) => box.checked).map((box) => box.value);
    expect(ticked('video')).toEqual(['v1']); // (no larger than 720p)
    expect(ticked('audio')).toEqual(['a1']); // (Greek preferred)
    expect(ticked('subtitle')).toEqual([]);
    expect(allByTestId('downloads-track-audio-details', view)[1].textContent).toContain(translate('downloadsTrackChannels', { layout: 'other', channels: '5.1' }));
    expect(allByTestId('downloads-track-video-details', view)[0].textContent).toContain(translate('downloadsFrameRate', { rate: 25 }));
    allByTestId('downloads-track-video-input', view)[0].click();
    allByTestId('downloads-track-audio-input', view)[0].click();
    allByTestId('downloads-track-subtitle-input', view)[0].click();
    expect(byTestId('downloads-tracks-summary').textContent).toContain(translate('downloadsTracksSummary', { format: 'MKV' }));
    change(byTestId('downloads-tracks-container'), 'mp4');
    expect(byTestId('downloads-tracks-summary').textContent).toContain(translate('downloadsTracksSidecars'));
    change(byTestId('downloads-tracks-container'), 'mkv');
    byTestId('downloads-tracks-download').click();
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items[0]).toMatchObject({ format: 'hls', choice: { video: 'v0', audios: ['a1', 'a0'], subtitles: ['s0'] }, container: 'mkv' });
    expect(sentOf('download')[0].options).not.toHaveProperty('choice');
    await waitFor(() => !byTestId('downloads-tracks-view'));
    // the subtitles' language remembered for the next stream
    await waitFor(async () => ((await chrome.storage.local.get(KEY.PREFERENCES))[KEY.PREFERENCES] || {}).downloadSubtitleLanguages?.includes('el'));
  });

  it('Best stays one click: the best picture and the default sound', async () => {
    tracksModel = {
      format: 'dash', live: false, duration: 0, drm: [], protected: false,
      videos: [{ id: 'v0', width: 1920, height: 1080, bandwidth: 4e6, codecs: 'av01.0.08M.08' }, { id: 'v1', width: 640, height: 360, bandwidth: 8e5, codecs: 'vp09.00.10.08' }], // (largest first, as read)
      audios: [{ id: 'a0', language: 'de', name: '', channels: '2', codecs: 'opus', default: false }, { id: 'a1', language: 'fr', name: '', channels: '2', codecs: 'opus', default: true }],
      subtitles: [],
    };
    await openWith([item('Clip', { kind: 'video', format: 'dash' })], { preferences: { downloadMaxHeight: 360, downloadAudioLanguage: 'de' } });
    byTestId('downloads-row-more').click();
    (await waitFor(() => menuItem(translate('downloadsChooseTracks')))).click();
    const view = await waitFor(() => allByTestId('downloads-track-video').length && byTestId('downloads-tracks-view'));
    const ticked = (type) => allByTestId(`downloads-track-${type}-input`, view).filter((box) => box.checked).map((box) => box.value);
    expect([ticked('video'), ticked('audio')]).toEqual([['v1'], ['a0']]); // (the preferences: 360p, German)
    byTestId('downloads-tracks-best', view).click();
    expect(ticked('video')).toEqual(['v0']);
    expect(ticked('audio')).toEqual(['a1']);
  });
});

describe('the keys', () => {
  it('the arrows alone: ↓ on the button opens it, ↓ ↑ from part to part, ← → along one, letters to a row, one Tab stop for the rows', async () => {
    await openWith();
    byTestId('downloads-popover').close();
    const button = byTestId('downloads-button');
    button.focus();
    expect(button.matches(':focus-visible')).toBe(true);
    key('ArrowDown');
    await waitFor(() => byTestId('downloads-list')?.getAttribute('aria-busy') === 'false' && allByTestId('downloads-row').length);
    await tick(5);
    expect(document.activeElement).toBe(byTestId('downloads-search'));
    key('ArrowDown'); // the search -> the kinds (the one chosen)
    expect(document.activeElement).toBe(kind('all'));
    key('ArrowRight');
    expect(document.activeElement).toBe(kind('video'));
    key('End');
    expect(document.activeElement).toBe(allByTestId('downloads-kind').at(-1));
    key('Home');
    expect(document.activeElement).toBe(kind('all'));
    key('ArrowLeft'); // the first: it stays
    expect(document.activeElement).toBe(kind('all'));
    key('ArrowDown'); // the kinds -> the first row
    const checks = () => allByTestId('downloads-row-check');
    expect(document.activeElement).toBe(checks()[0]);
    key('ArrowRight');
    expect(document.activeElement).toBe(allByTestId('downloads-row-download')[0]);
    key('ArrowDown'); // the same button of the next row
    expect(document.activeElement).toBe(allByTestId('downloads-row-download')[1]);
    // One Tab stop: the row last on; the others out of Tab's way.
    const tabbable = [...byTestId('downloads-list').querySelectorAll('button, input')].filter((control) => control.tabIndex === 0);
    expect(tabbable).toEqual([allByTestId('downloads-row-download')[1]]);
    key('s'); // a letter: the row whose name starts with it
    expect(byTestId('downloads-row-name', document.activeElement.closest('[data-testid="downloads-row"]')).textContent).toMatch(/^s/);
    key('End');
    key('ArrowDown'); // past the last row: the bar under the list
    expect(byTestId('downloads-foot').contains(document.activeElement)).toBe(true);
    key('ArrowUp');
    expect(byTestId('downloads-list').contains(document.activeElement)).toBe(true);
    key('Escape');
    expect(byTestId('downloads-popover')).toBe(null);
    expect(document.activeElement).toBe(button);
  });

  it('the arrows leave the search’s caret, a select’s list and keys with Ctrl, Alt or Shift alone', async () => {
    await openWith();
    const search = byTestId('downloads-search');
    search.focus();
    for (const name of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) expect(key(name).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(search);
    expect(key('ArrowDown', { altKey: true }).defaultPrevented).toBe(false);
    expect(key('ArrowDown', { isComposing: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(search);
    kind('video').focus();
    expect(key('ArrowRight', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(kind('video'));
  });

  it('a row hidden with Delete leaves the focus on the one now in its place', async () => {
    await openWith();
    kind('video').click();
    const downloads = () => allByTestId('downloads-row-download');
    downloads()[2].focus();
    key('Delete');
    await waitFor(() => allByTestId('downloads-row').length === 2);
    expect(document.activeElement).toBe(downloads()[1]);
  });

  it('↓ ↑ Home End move between the rows, Enter on a row downloads it', async () => {
    await openWith();
    kind('video').click();
    const checks = () => allByTestId('downloads-row-check');
    checks()[0].focus();
    key('ArrowDown');
    expect(document.activeElement).toBe(checks()[1]);
    key('End');
    expect(document.activeElement).toBe(checks()[2]);
    key('Home');
    expect(document.activeElement).toBe(checks()[0]);
    key('Enter');
    await waitFor(() => sentOf('download').length);
    expect(sentOf('download')[0].items[0].name).toBe('big');
  });

  it('Ctrl+A in the list ticks every row', async () => {
    await openWith();
    allByTestId('downloads-row-check')[1].focus();
    key('a', { ctrlKey: true });
    expect(allByTestId('downloads-row-check').every((box) => box.checked)).toBe(true);
  });

  it('Esc empties the search first, then leaves Options, then closes the card, back on the button', async () => {
    await openWith();
    const search = byTestId('downloads-search');
    typeIn(search, 'big');
    search.focus();
    key('Escape');
    expect(search.value).toBe('');
    expect(byTestId('downloads-popover')).not.toBe(null);
    byTestId('downloads-row-check', row('big')).click();
    byTestId('downloads-options').click();
    await waitFor(() => byTestId('downloads-options-view'));
    key('Escape');
    expect(byTestId('downloads-options-view')).toBe(null);
    expect(byTestId('downloads-popover')).not.toBe(null);
    key('Escape');
    expect(byTestId('downloads-popover')).toBe(null);
    expect(document.activeElement).toBe(byTestId('downloads-button'));
  });

  it('Ctrl+Enter downloads the ticked rows (once); Ctrl+I turns the ticks round; / and Ctrl+F go to the search', async () => {
    await openWith();
    kind('video').click();
    const checks = () => allByTestId('downloads-row-check');
    checks()[0].click();
    checks()[0].focus();
    key('i', { ctrlKey: true });
    expect(checks().map((box) => box.checked)).toEqual([false, true, true]);
    key('/');
    expect(document.activeElement).toBe(byTestId('downloads-search'));
    expect(key('/').defaultPrevented).toBe(false); // (typed in the search, a / is a /)
    checks()[0].focus();
    key('f', { ctrlKey: true });
    expect(document.activeElement).toBe(byTestId('downloads-search'));
    checks()[1].focus();
    key('Enter', { ctrlKey: true });
    await waitFor(() => sentOf('download').length);
    await tick(5);
    expect(sentOf('download')).toHaveLength(1);
    expect(sentOf('download')[0].items.map((file) => file.name)).toEqual(['middle', 'small']);
  });

  it('← → Home End move between the kinds', async () => {
    await openWith();
    kind('all').focus();
    key('ArrowRight');
    expect(document.activeElement).toBe(kind('video'));
    key('ArrowLeft');
    expect(document.activeElement).toBe(kind('all'));
    key('End');
    expect(document.activeElement).toBe(allByTestId('downloads-kind').at(-1));
    key('Home');
    expect(document.activeElement).toBe(kind('all'));
  });
});

describe('more for the list', () => {
  const menuItem = (label) => allByTestId('menu-item').find((entry) => entry.textContent.includes(label));
  const checked = () => allByTestId('downloads-row-check').map((box) => box.checked);
  const readText = (blob) => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); });
  let saved;
  const realURL = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    saved = [];
    URL.createObjectURL = (blob) => { saved.push({ blob }); return 'blob:tabazing/' + saved.length; };
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { if (this.href.startsWith('blob:')) saved.at(-1).name = this.download; });
  });
  afterEach(() => { URL.createObjectURL = realURL.create; URL.revokeObjectURL = realURL.revoke; vi.restoreAllMocks(); });

  it('the filters: a minimum length (what plays), only the best of each, not downloaded yet; a site only when sites gave rows', async () => {
    await openWith(MEDIA.map((entry) => (entry.name === 'big' ? { ...entry, downloaded: true } : entry)));
    byTestId('downloads-filters-toggle').click();
    expect(byTestId('downloads-filter-site')).toBe(null);
    change(byTestId('downloads-filter-length'), '300');
    expect(names()).toEqual(['middle.mp4', 'small.webm', 'cover.jpg', 'captions.vtt']);
    expect(byTestId('downloads-filters-count').textContent).toBe('1');
    byTestId('downloads-filters-clear').click();
    byTestId('downloads-filter-new').click();
    expect(names()).toEqual(['middle.mp4', 'song.mp3', 'small.webm', 'cover.jpg', 'captions.vtt']);
    expect(byTestId('downloads-filter-new').checked).toBe(true);
  });

  it('the header’s ⋯: the ones not downloaded ticked, the ticks turned round', async () => {
    await openWith(MEDIA.map((entry) => (entry.name === 'big' ? { ...entry, downloaded: true } : entry)));
    kind('video').click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsSelectNew')))).click();
    expect(checked()).toEqual([false, true, true]);
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsInvert')))).click();
    expect(checked()).toEqual([true, false, false]);
  });

  it('...the ticked rows (else all shown) saved as a playlist or a table, named after the site', async () => {
    await openWith();
    byTestId('downloads-row-check', row('song')).click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsSavePlaylist')))).click();
    await waitFor(() => saved.length === 1);
    expect(saved[0].name).toBe('tube.example.m3u');
    expect(await readText(saved[0].blob)).toBe('#EXTM3U\n#EXTINF:200,song\nhttps://cdn.example/song\n');
    expect(toastText()).toBe(translate('downloadsListSaved', { name: 'tube.example.m3u' }));
    byTestId('downloads-row-check', row('song')).click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsSaveTable')))).click();
    await waitFor(() => saved.length === 2);
    expect(saved[1].name).toBe('tube.example.csv');
    expect((await readText(saved[1].blob)).split('\r\n')).toHaveLength(MEDIA.length + 2); // (the header, a line each, the end)
  });

  it('Delete hides a row (the focus on the next one), with Undo; the header’s ⋯ brings them back', async () => {
    await openWith();
    kind('video').click();
    allByTestId('downloads-row-check')[0].focus();
    key('Delete');
    expect(names()).toEqual(['middle.mp4', 'small.webm']);
    expect(document.activeElement).toBe(byTestId('downloads-row-check', row('middle')));
    expect(toastText()).toBe(translate('downloadsHid', { count: 1 }));
    byTestId('toast-action').click();
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
    key('Delete', { target: byTestId('downloads-row-check', row('small')) });
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsShowHidden', { count: 1 })))).click();
    expect(names()).toEqual(['big.mp4', 'middle.mp4', 'small.webm']);
  });

  it('a right-click on a row opens its ⋯ menu there (every MP4 ticked, hidden); so do Shift+F10 and the Menu key', async () => {
    await openWith();
    row('big').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }));
    (await waitFor(() => menuItem(translate('downloadsSelectFormat', { format: 'MP4' })))).click();
    expect(byTestId('downloads-row-check', row('big')).checked).toBe(true);
    expect(byTestId('downloads-row-check', row('middle')).checked).toBe(true);
    expect(byTestId('downloads-row-check', row('small')).checked).toBe(false);
    byTestId('downloads-row-check', row('song')).focus();
    key('F10', { shiftKey: true });
    (await waitFor(() => menuItem(translate('downloadsHide')))).click();
    expect(names()).not.toContain('song.mp3');
    byTestId('downloads-row-check', row('cover')).focus();
    key('ContextMenu');
    expect(await waitFor(() => menuItem(translate('copyTitle')))).toBeTruthy();
  });

  it('a row with a web address can be dragged out as a file', async () => {
    await openWith();
    const data = new Map();
    const event = new Event('dragstart', { bubbles: true });
    event.dataTransfer = { setData: (type, value) => data.set(type, value) };
    expect(row('big').draggable).toBe(true);
    row('big').dispatchEvent(event);
    expect(data.get('DownloadURL')).toBe('video/mp4:big.mp4:https://cdn.example/big');
    expect(data.get('text/uri-list')).toBe('https://cdn.example/big');
  });
});

describe('the page’s links, archives, SVGs and icons', () => {
  const LINKS = [
    { url: 'https://tube.example/about', text: 'About us' },
    { url: 'https://tube.example/files/pack.zip', text: 'The pack' },
    { url: 'https://docs.other/paper.pdf', text: 'Paper' },
    { url: 'https://tube.example/get?id=7', text: 'Mystery file' },
    ...Array.from({ length: 12 }, (_, i) => ({ url: `https://blog.other/post-${i}`, text: `Post ${i}` })),
  ];
  const RESOURCES = [
    ...collectLinks([{ links: LINKS }], PAGE.url),
    ...collectSvgs([{ svgs: [
      { source: 'inline', markup: '<svg width="24" height="24"><circle r="4"/></svg>', name: 'Search', width: 24, height: 24 },
      { source: 'image', url: 'https://tube.example/logo.svg', width: 120, height: 40 },
    ] }], 'Cats'),
    ...discoverIcons({ icons: [{ url: 'https://tube.example/favicon.png', rel: 'icon', sizes: '32x32', type: 'image/png' }], manifest: [{ url: 'https://tube.example/512.png', sizes: '512x512', type: 'image/png' }] }, PAGE.url),
  ];
  const openResources = (kindName, resources = RESOURCES) => openWith(MEDIA, { extra: { resources } }).then(async () => {
    kind(kindName).click();
    await waitFor(() => byTestId('downloads-list').getAttribute('aria-busy') === 'false' && sentOf('resources').length);
    await tick(2);
  });
  const linkRow = (text) => allByTestId('downloads-row').find((element) => byTestId('downloads-row-name', element).textContent === text);
  const details = (element) => byTestId('downloads-row-details', element).textContent;
  const menuItem = (label) => allByTestId('menu-item').find((entry) => entry.textContent.includes(label));
  let clipboard;
  beforeEach(() => {
    clipboard = { writeText: vi.fn(async () => {}) };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  });

  it('read from the page when one is first opened (once), then counted; each row says what it is', async () => {
    await openWith(MEDIA, { extra: { resources: RESOURCES } });
    expect(sentOf('resources')).toHaveLength(0); // (never before one is opened)
    kind('link').click();
    await waitFor(() => byTestId('downloads-list').getAttribute('aria-busy') === 'false' && names().length);
    expect(allByTestId('downloads-kind').slice(5).map((chip) => [chip.dataset.kind, byTestId('downloads-kind-count', chip).textContent])).toEqual([
      ['link', '16'], ['archive', '1'], ['svg', '2'], ['icon', '2'],
    ]);
    expect(details(linkRow('About us'))).toBe(`${translate('downloadsLinkPage')} · tube.example`);
    expect(details(linkRow('Paper'))).toBe(`${translate('downloadsLinkDocument')} · docs.other · PDF`);
    expect(allByTestId('downloads-row-badge', linkRow('Paper')).map((badge) => badge.textContent)).toEqual([translate('downloadsBadgeOtherSite')]);
    expect(byTestId('downloads-status').textContent).toBe(translate('downloadsShownLinks', { shown: 16, total: 16 }));
    kind('archive').click();
    expect(names()).toEqual(['pack.zip']);
    expect(details(row('pack'))).toBe('ZIP · tube.example');
    kind('svg').click();
    expect(names().sort()).toEqual(['Search.svg', 'logo.svg']);
    expect(details(row('Search'))).toBe(`${translate('downloadsSvgInline')} · 24 × 24`);
    expect(byTestId('downloads-row-image', row('Search')).getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
    kind('icon').click();
    expect(allByTestId('downloads-row-badge', row('tube.example icon 512x512')).map((badge) => badge.textContent)).toEqual([translate('downloadsBadgeLargest')]);
    expect(details(row('tube.example favicon 32x32'))).toBe(`PNG · ${translate('downloadsIconFavicon')} · 32 × 32`);
    kind('link').click();
    expect(sentOf('resources')).toHaveLength(1);
  });

  it('a kind with none says so; links filtered by type and by site', async () => {
    await openResources('icon', RESOURCES.filter((entry) => entry.kind !== 'icon'));
    expect(names()).toEqual([]);
    expect(byTestId('downloads-empty-text').textContent).toBe(translate('downloadsNoIcons'));
    kind('link').click();
    byTestId('downloads-filters-toggle').click();
    change(byTestId('downloads-filter-type'), 'document');
    expect(names()).toEqual(['Paper']);
    change(byTestId('downloads-filter-type'), '');
    change(byTestId('downloads-filter-place'), 'same');
    expect(names().sort()).toEqual(['About us', 'Mystery file', 'The pack']);
    expect(byTestId('downloads-filters-count').textContent).toBe('1');
  });

  it('a page with thousands of links draws them 200 at a time, Show more the next', async () => {
    const many = collectLinks([{ links: Array.from({ length: 450 }, (_, i) => ({ url: `https://tube.example/p/${i}`, text: `Page ${i}` })) }], PAGE.url);
    await openResources('link', many);
    expect(names()).toHaveLength(200);
    const more = byTestId('downloads-show-more');
    expect(more.hidden).toBe(false);
    expect(more.textContent).toBe(translate('downloadsShowMore', { count: 200 }));
    more.click();
    expect(names()).toHaveLength(400);
    expect(document.activeElement).toBe(allByTestId('downloads-row-check')[200]);
    expect(more.textContent).toBe(translate('downloadsShowMore', { count: 50 }));
    more.click();
    expect(names()).toHaveLength(450);
    expect(more.hidden).toBe(true);
  });

  it('the ticked links: copied as text, Markdown or HTML; downloaded together in one ZIP', async () => {
    await openResources('link');
    byTestId('downloads-row-check', linkRow('About us')).click();
    byTestId('downloads-row-check', linkRow('Paper')).click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsCopyAs')))).click();
    (await waitFor(() => menuItem(translate('downloadsCopyMarkdown')))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 1);
    expect(clipboard.writeText.mock.calls[0][0].split('\n').sort()).toEqual(['- [About us](https://tube.example/about)', '- [Paper](https://docs.other/paper.pdf)']);
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsCopyAs')))).click();
    (await waitFor(() => menuItem(translate('downloadsCopyHtml')))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 2);
    expect(clipboard.writeText.mock.calls[1][0]).toMatch(/^<ul>\n {2}<li><a href="https:\/\/[^"]+">[^<]+<\/a><\/li>\n {2}<li>.*<\/li>\n<\/ul>$/s);
    expect(byTestId('downloads-zip').disabled).toBe(false);
    byTestId('downloads-zip').click();
    await waitFor(() => sentOf('download').length);
    const [message] = sentOf('download');
    expect(message.options.zip).toBe(true);
    expect(message.items.map((file) => [file.url, file.kind]).sort()).toEqual([['https://docs.other/paper.pdf', 'link'], ['https://tube.example/about', 'link']]);
  });

  it('opens the ticked links in tabs behind this one; more than 10 asked first', async () => {
    await openResources('link');
    byTestId('downloads-row-check', linkRow('About us')).click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsOpenTabs', { count: 1 })))).click();
    await waitFor(() => chrome.tabs.create.mock.calls.length === 1);
    expect(chrome.tabs.create).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'https://tube.example/about', active: false }));
    byTestId('downloads-select-all').click();
    byTestId('downloads-more').click();
    (await waitFor(() => menuItem(translate('downloadsOpenTabs', { count: 16 })))).click();
    const confirm = await waitFor(() => menuItem(translate('downloadsOpenConfirm', { count: 16 })));
    expect(chrome.tabs.create.mock.calls).toHaveLength(1);
    confirm.click();
    await waitFor(() => chrome.tabs.create.mock.calls.length === 17);
    await waitFor(() => toastText() === translate('downloadsOpened', { count: 16 }));
  });

  it('Archives: links whose address says nothing asked of their servers on demand; an archive found joins the list', async () => {
    await openResources('archive');
    const answer = chrome.runtime.sendMessage.getMockImplementation();
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      if (message && message.action === 'inspect-links') {
        sent.push(message);
        return { ok: true, results: [{ key: 'archive:https://tube.example/files/pack.zip', size: 4096 }], archives: [{ ...RESOURCES.find((entry) => entry.url.includes('get?id=7')), key: 'archive:https://tube.example/get?id=7', kind: 'archive', type: 'archive', format: '7z', name: 'tool', size: 2048 }] };
      }
      return answer(message);
    });
    const check = byTestId('downloads-check-links');
    expect(byTestId('downloads-check-note').textContent).toBe(translate('downloadsCheckNote'));
    check.click();
    await waitFor(() => names().length === 2);
    const [message] = sentOf('inspect-links');
    expect(message.links.map((link) => link.url)[0]).toBe('https://tube.example/files/pack.zip'); // (an archive’s size first)
    expect(message.links.map((link) => link.url)).not.toContain('https://docs.other/paper.pdf'); // (its address says what it is)
    expect(names().sort()).toEqual(['pack.zip', 'tool.7z']);
    expect(toastText()).toBe(translate('downloadsLinksChecked', { count: 1 }));
  });

  it('an SVG’s ⋯ copies its code; Convert offers what the browser writes (the rest greyed out, saying why), ICO sizes, Trace for a picture', async () => {
    await openResources('svg');
    const ownText = Object.getOwnPropertyDescriptor(Blob.prototype, 'text');
    Blob.prototype.text = function () { // (jsdom's Blob has no text())
      return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(this); });
    };
    onTestFinished(() => { if (ownText) Object.defineProperty(Blob.prototype, 'text', ownText); else delete Blob.prototype.text; });
    byTestId('downloads-row-more', row('Search')).click();
    (await waitFor(() => menuItem(translate('downloadsCopySvg')))).click();
    await waitFor(() => clipboard.writeText.mock.calls.length === 1);
    expect(clipboard.writeText).toHaveBeenLastCalledWith('<svg width="24" height="24"><circle r="4"/></svg>');
    await waitFor(() => toastText() === translate('downloadsSvgCopied'));
    kind('icon').click();
    expect(byTestId('downloads-convert').hidden).toBe(false);
    byTestId('downloads-select-all').click();
    byTestId('downloads-convert').click();
    const view = await waitFor(() => byTestId('downloads-convert-view'));
    expect(byTestId('downloads-list-view').hidden).toBe(true);
    const chip = (target) => allByTestId('downloads-convert-format', view).find((entry) => entry.dataset.target === target);
    expect(allByTestId('downloads-convert-format', view).map((entry) => [entry.textContent, entry.disabled])).toEqual([
      ['PNG', false], ['JPEG', true], ['WebP', true], ['AVIF', true], ['ICO', false], ['SVG', false], // (jsdom’s canvas writes only PNG)
    ]);
    expect(chip('avif').title).toBe(translate('imagesCantWrite', { format: 'AVIF' }));
    expect(document.activeElement).toBe(chip('png'));
    expect(byTestId('downloads-convert-save').textContent).toBe(translate('downloadsConvertSave', { count: 2 }));
    chip('ico').click();
    expect(byTestId('downloads-convert-ico-sizes').hidden).toBe(false);
    expect(allByTestId('downloads-convert-ico-size').filter((box) => box.checked).map((box) => box.value)).toEqual(['16', '32', '48']);
    expect(byTestId('downloads-convert-save').textContent).toBe(translate('downloadsConvertSave', { count: 2 })); // (one ICO each)
    for (const box of allByTestId('downloads-convert-ico-size').filter((entry) => entry.checked)) box.click();
    expect(byTestId('downloads-convert-save').disabled).toBe(true);
    chip('png').click();
    change(byTestId('downloads-convert-preset'), 'pwa');
    expect(byTestId('downloads-convert-sizes').value).toBe('192, 512');
    expect(byTestId('downloads-convert-save').textContent).toBe(translate('downloadsConvertSave', { count: 4 }));
    chip('svg').click();
    expect(byTestId('downloads-convert-svg-section').hidden).toBe(false);
    expect(byTestId('downloads-convert-trace-note').hidden).toBe(true);
    change(byTestId('downloads-convert-svg-mode'), 'trace');
    expect(byTestId('downloads-convert-trace-note').hidden).toBe(false);
    expect(byTestId('downloads-convert-image-tools').hidden).toBe(false);
    expect(byTestId('downloads-convert-photo-editor').hidden).toBe(true); // (one picture at a time)
    byTestId('downloads-convert-back').click();
    expect(byTestId('downloads-convert-view')).toBe(null);
    expect(byTestId('downloads-list-view').hidden).toBe(false);
  });

  it('a picture that can’t be converted is listed with why, and a retry', async () => {
    await openResources('icon');
    byTestId('downloads-select-all').click();
    byTestId('downloads-convert').click();
    await waitFor(() => byTestId('downloads-convert-view'));
    byTestId('downloads-convert-save').click();
    const failures = await waitFor(() => byTestId('downloads-convert-failures'));
    expect(allByTestId('downloads-convert-failure-reason', failures).map((reason) => reason.textContent)).toEqual([translate('downloadsConvertFailed'), translate('downloadsConvertFailed')]);
    expect(byTestId('downloads-convert-progress').textContent).toBe(translate('downloadsConvertSomeFailed', { count: 2 }));
    expect(document.activeElement).toBe(byTestId('downloads-convert-retry'));
    expect(sentOf('fetch-image').map((message) => message.url).sort()).toEqual(['https://tube.example/512.png', 'https://tube.example/favicon.png']);
  });
});

describe('opened from the browser’s right-click menus', () => {
  it('on a kind: the downloader shows it at once', async () => {
    await boot({ tabs: [{ title: 'Cats', url: PAGE.url }], context: { show: 'downloads:audio', direction: 0, via: 'icon' }, beforeImport: () => answering() });
    await waitFor(() => byTestId('downloads-popover') && byTestId('downloads-list')?.getAttribute('aria-busy') === 'false');
    expect(kind('audio').getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['song.mp3']);
  });

  it('Find media at this link: looked up once the page’s media is in', async () => {
    const found = { ...item('linked', { kind: 'video', format: 'mp4', size: 3e6 }), sources: ['link'] };
    await boot({
      tabs: [{ title: 'Cats', url: PAGE.url }], context: { show: 'downloads:link:https://other.example/clip', direction: 0, via: 'icon' },
      beforeImport: () => {
        answering();
        const answer = chrome.runtime.sendMessage.getMockImplementation();
        chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.action === 'lookup' ? (sent.push(message), { ok: true, items: [found] }) : answer(message)));
      },
    });
    await waitFor(() => names().includes('linked.mp4'));
    expect(sentOf('lookup')).toEqual([expect.objectContaining({ url: 'https://other.example/clip' })]);
  });
});
