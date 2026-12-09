// Download gallery… in the background (utils/gallery-crawl.js): a crawl kept in storage.session as it goes, a pattern
// checked for what is there, cancelling, and the download manager's list.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { KEY } from '../../utils/constants.js';
import { galleryAction, onGalleryFinished } from '../../utils/gallery-crawl.js';

const SITE = 'https://pictures.test';
// The site: its pages (HTML) and files (what HEAD answers), each address once; anything else 404.
function serve(pages, files = {}) {
  const fetch = vi.fn(async (url, init = {}) => {
    const address = String(url);
    const respond = (status, body, type) => ({
      ok: status >= 200 && status < 300, status, url: address, body: null, text: async () => body,
      headers: { get: (name) => ({ 'content-type': type, 'content-length': status === 200 && type !== 'text/html' ? '2048' : null })[name.toLowerCase()] ?? null },
    });
    if (address in pages) return respond(200, pages[address], 'text/html');
    if (address in files && (init.method === 'HEAD' || init.headers)) return respond(200, '', files[address]);
    return respond(404, '', 'text/html');
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const gallery = (number, next) => `<html><head><title>Holiday</title>${next ? `<link rel="next" href="${next}">` : ''}</head><body>
  <a href="/full/${number}a.jpg"><img src="/thumb/${number}a.jpg"></a><a href="/full/${number}b.jpg"><img src="/thumb/${number}b.jpg"></a></body></html>`;
const ended = async (id) => {
  let job;
  await vi.waitFor(async () => { ({ job } = await galleryAction({ action: 'get', id })); expect(job.status).not.toBe('running'); }, { timeout: 4000 });
  return job;
};

let finished;
beforeEach(() => { finished = vi.fn(); onGalleryFinished(finished); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('a crawl', () => {
  it('follows the pages, collecting the full-size pictures, and says when it is done', async () => {
    const fetch = serve({ [`${SITE}/g`]: gallery(1, '/g?page=2'), [`${SITE}/g?page=2`]: gallery(2, '/g?page=3'), [`${SITE}/g?page=3`]: gallery(3) });
    const tab = { id: 5, url: `${SITE}/g`, incognito: false };
    const { ok, id } = await galleryAction({ action: 'start', mode: 'pages', start: `${SITE}/g`, options: { delay: 0, maxPages: 10 } }, tab);
    expect(ok).toBe(true);
    const job = await ended(id);
    expect(job).toMatchObject({ status: 'done', pages: 3, errors: 0, title: 'Holiday', tabId: 5 });
    expect(job.items.map((item) => [item.url, item.page])).toEqual([1, 2, 3].flatMap((page) => [[`${SITE}/full/${page}a.jpg`, page], [`${SITE}/full/${page}b.jpg`, page]]));
    expect(job.items[0].thumb).toBe(`${SITE}/thumb/1a.jpg`);
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'include' });
    expect(finished).toHaveBeenCalledWith(expect.objectContaining({ id, status: 'done' }));
    // (the download manager's list: no items, their number)
    const { jobs } = await galleryAction({ action: 'list' });
    expect(jobs[0]).toMatchObject({ id, found: 6 });
    expect(jobs[0].items).toBeUndefined();
    await galleryAction({ action: 'remove', id });
    expect((await galleryAction({ action: 'list' })).jobs).toEqual([]);
  });

  it('refuses an address that is not a web page; caps the pages asked', async () => {
    serve({});
    expect(await galleryAction({ action: 'start', mode: 'pages', start: 'file:///c:/x.html' }, null)).toEqual({ ok: false, error: 'url' });
    const { id } = await galleryAction({ action: 'start', mode: 'pages', start: `${SITE}/none`, options: { maxPages: 99999, delay: 0 } }, null);
    const job = await ended(id);
    expect(job.options.maxPages).toBe(500);
    expect(job.items).toEqual([]);
  });

  it('stops when cancelled (no toast), and keeps it as cancelled', async () => {
    serve({ [`${SITE}/g`]: gallery(1, '/g/2'), [`${SITE}/g/2`]: gallery(2) });
    const { id } = await galleryAction({ action: 'start', mode: 'pages', start: `${SITE}/g`, options: { delay: 30 } }, null);
    await vi.waitFor(async () => expect((await galleryAction({ action: 'get', id })).job.pages).toBe(1));
    await galleryAction({ action: 'cancel', id });
    const job = await ended(id);
    expect(job).toMatchObject({ status: 'cancelled', pages: 1 });
    expect(finished).not.toHaveBeenCalled();
  });

  it('shows a job whose worker stopped as interrupted', async () => {
    await chrome.storage.session.set({ [KEY.GALLERY_JOBS]: { old: { id: 'old', status: 'running', items: [], started: 1 } } });
    expect((await galleryAction({ action: 'get', id: 'old' })).job.status).toBe('interrupted');
    await galleryAction({ action: 'cancel', id: 'old' });
    expect((await galleryAction({ action: 'get', id: 'old' })).job.status).toBe('cancelled');
  });
});

describe('a pattern', () => {
  it('lists its addresses, or only those that are there when asked to check', async () => {
    serve({}, { [`${SITE}/img01.jpg`]: 'image/jpeg', [`${SITE}/img03.jpg`]: 'image/jpeg' });
    const listed = await ended((await galleryAction({ action: 'start', mode: 'pattern', pattern: `${SITE}/img[01-04].jpg` }, null)).id);
    expect(listed).toMatchObject({ status: 'done', total: 4, checked: 4 });
    expect(listed.items.map((item) => item.url)).toEqual([1, 2, 3, 4].map((n) => `${SITE}/img0${n}.jpg`));
    const checked = await ended((await galleryAction({ action: 'start', mode: 'pattern', pattern: `${SITE}/img[01-04].jpg`, options: { check: true } }, null)).id);
    expect(checked.items.map((item) => [item.url, item.size])).toEqual([[`${SITE}/img01.jpg`, 2048], [`${SITE}/img03.jpg`, 2048]]);
    expect(checked.checked).toBe(4);
  });

  it('refuses one with nothing to expand', async () => {
    const answer = await galleryAction({ action: 'start', mode: 'pattern', pattern: 'not a pattern' }, null);
    expect(answer.ok).toBe(false);
    expect(answer.error).toBeTruthy();
  });
});
