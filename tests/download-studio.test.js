import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { downloadJobKey } from '../utils/constants.js';

// The download manager and the Media studio (studio.js): the studio's exports run as its jobs, a media download can be
// opened in the studio instead of saved, and a finished one edited there. The conversion (WebCodecs) and the hand-off
// (IndexedDB, BroadcastChannel) are stand-ins here.
const fakes = vi.hoisted(() => ({ channel: null, files: new Map(), editMedia: null, openInStudio: null }));
vi.mock('../utils/convert.js', async (importOriginal) => ({ ...(await importOriginal()), editMedia: (...args) => fakes.editMedia(...args) }));
vi.mock('../utils/studio-handoff.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getFile: async (key) => fakes.files.get(key) || null,
  openInStudio: (...args) => fakes.openInStudio(...args),
  studioChannel: () => fakes.channel,
}));

const BODY = readFileSync(resolve(process.cwd(), 'markup/download.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
async function waitFor(check, tries = 200) {
  for (let i = 0; i < tries; i++) { if (check()) return; await new Promise((done) => setTimeout(done, 5)); }
  throw new Error('waitFor: timed out');
}
const rowState = () => byTestId('download-job')?.dataset.state;
const posted = () => fakes.channel.postMessage.mock.calls.map(([message]) => message);

const SOURCE = { extension: 'mp4', duration: 20, size: 30e6, hasVideo: true, hasAudio: true, width: 1920, height: 1080 };
const exportJob = (edit = {}) => ({
  id: 'studio1', url: 'studio:kept', name: 'Holiday cut', extension: 'mp4', kind: 'video', format: 'mp4', size: 0, folder: '', conflict: 'uniquify', created: 1,
  studioExport: { key: 'kept', edit: { to: 'mp4', ...edit }, source: SOURCE },
});

async function open(...jobs) {
  chrome._clearListeners();
  if (jobs.length) await chrome.storage.session.set(Object.fromEntries(jobs.map((entry) => [downloadJobKey(entry.id), entry])));
  document.body.innerHTML = BODY;
  vi.resetModules();
  await import('../download.js');
  await new Promise((done) => setTimeout(done, 0));
}

beforeEach(() => {
  document.title = '';
  fakes.channel = { postMessage: vi.fn(), onmessage: null, close() {} };
  fakes.files = new Map([['kept', { blob: new Blob(['original']), name: 'Holiday', extension: 'mp4' }]]);
  fakes.editMedia = vi.fn(async (blob, edit, { onProgress }) => {
    onProgress(0.5);
    return { blob: new Blob(['x'.repeat(2000)]), size: 2000, extension: 'mp4' };
  });
  fakes.openInStudio = vi.fn(async () => 'key');
  vi.stubGlobal('BroadcastChannel', function BroadcastChannel() {});
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-length': '4' } })));
  URL.createObjectURL = vi.fn(() => 'blob:file');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => new Promise((done) => setTimeout(done, 250))); // (the page's late redraw, before the next test's page)

describe('the Media studio’s exports', () => {
  it('run as a job: the kept file edited, saved under its name, the studio told how far it is and the size', async () => {
    await open(exportJob());
    await waitFor(() => rowState() === 'done');
    expect(fakes.editMedia).toHaveBeenCalledWith(fakes.files.get('kept').blob, { to: 'mp4' }, expect.objectContaining({ source: SOURCE, signal: expect.any(AbortSignal) }));
    expect(fetch).not.toHaveBeenCalled();
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: 'Holiday cut.mp4' }));
    expect(posted()).toContainEqual({ type: 'progress', job: 'studio1', fraction: 0.5 });
    expect(posted()).toContainEqual({ type: 'exported', job: 'studio1', size: 2000, target: 0 });
    expect(byTestId('download-job-studio')).not.toBeNull(); // (and it can be edited again)
  });

  it('a file over the size asked for says so', async () => {
    await open(exportJob({ target: 1000 }));
    await waitFor(() => rowState() === 'done');
    expect(byTestId('download-job-status').textContent).toMatch(/1[,.]?0* ?(kB|KB|B)/);
    expect(posted()).toContainEqual({ type: 'exported', job: 'studio1', size: 2000, target: 1000 });
  });

  it('a kept file that is gone fails, saying to open it again', async () => {
    fakes.files.clear();
    await open(exportJob());
    await waitFor(() => rowState() === 'failed');
    expect(byTestId('download-job-status').textContent).toContain('studio');
    expect(posted()).toContainEqual(expect.objectContaining({ type: 'failed', job: 'studio1' }));
  });

  it('the studio’s Cancel stops it', async () => {
    fakes.editMedia = vi.fn((blob, edit, { signal }) => new Promise((done, fail) => {
      signal.addEventListener('abort', () => fail(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    await open(exportJob());
    await waitFor(() => rowState() === 'converting');
    fakes.channel.onmessage({ data: { type: 'cancel', job: 'studio1' } });
    await waitFor(() => rowState() === 'cancelled' && posted().some((message) => message.type === 'cancelled'));
    expect(posted()).toContainEqual({ type: 'cancelled', job: 'studio1' });
    expect(chrome.downloads.download).not.toHaveBeenCalled();
  });
});

describe('media downloads and the studio', () => {
  const download = (fields = {}) => ({ id: 'a', url: 'https://cdn.example.com/cats.mp4', name: 'Cats', extension: 'mp4', format: 'mp4', kind: 'video', connections: 1, retries: 0, created: 1, ...fields });

  it('one asked for the studio opens there instead of being saved', async () => {
    await open(download({ studio: true }));
    await waitFor(() => rowState() === 'done');
    expect(fakes.openInStudio).toHaveBeenCalledWith(expect.any(Blob), { blob: expect.any(Blob), name: 'Cats', extension: 'mp4' });
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    expect(byTestId('download-job-status').textContent).toContain('studio');
  });

  it('a saved one offers Edit in Media studio while its file is at hand', async () => {
    await open(download());
    await waitFor(() => rowState() === 'done');
    expect(chrome.downloads.download).toHaveBeenCalled();
    byTestId('download-job-studio').click();
    expect(fakes.openInStudio).toHaveBeenCalledWith(expect.any(Blob), expect.objectContaining({ name: 'Cats', extension: 'mp4' }));
  });
});
