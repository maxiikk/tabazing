import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { downloadJobKey } from '../utils/constants.js';

// The download manager page: download.js runs at import (top-level await), against markup/download.html's own markup,
// and takes the jobs the background left in storage.session. Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/download.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function waitFor(check, tries = 200) {
  for (let i = 0; i < tries; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  throw new Error('waitFor: timed out');
}

const FILE = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const job = (fields = {}) => ({
  id: 'a', url: 'https://cdn.example.com/cats.mp4', name: 'Cats', extension: 'mp4', format: 'mp4', kind: 'video',
  connections: 2, retries: 0, created: 1, ...fields,
});
// A server without ranges: the whole file in one answer.
const answer = () => new Response(FILE, { status: 200, headers: { 'content-length': String(FILE.length) } });

async function open(...jobs) {
  chrome._clearListeners(); // the page a test before opened takes no job of this one's
  if (jobs.length) await chrome.storage.session.set(Object.fromEntries(jobs.map((entry) => [downloadJobKey(entry.id), entry])));
  document.body.innerHTML = BODY;
  vi.resetModules();
  await import('../download.js');
  await flush();
}
const rowState = () => byTestId('download-job')?.dataset.state;

beforeEach(() => {
  document.title = '';
  vi.stubGlobal('fetch', vi.fn(async () => answer()));
  URL.createObjectURL = vi.fn(() => 'blob:file');
  URL.revokeObjectURL = vi.fn();
});

describe('download page', () => {
  it('opens empty: the note shown, nothing to clear, the speed limits offered', async () => {
    await open();
    expect(document.title).toBe('Windowful tabs: downloads');
    expect(byTestId('download-empty').hidden).toBe(false);
    expect(byTestId('download-clear').disabled).toBe(true);
    expect(byTestId('download-keep-open').hidden).toBe(true);
    expect(allByTestId('download-speed-option').length).toBe(9);
  });

  it('takes a stored job, fetches it, and saves it under its folder and name', async () => {
    await open(job({ folder: 'Videos/Cats', conflict: 'overwrite' }));
    await waitFor(() => rowState() === 'done');
    expect(fetch).toHaveBeenCalledWith('https://cdn.example.com/cats.mp4', expect.objectContaining({ credentials: 'include' }));
    expect(chrome.downloads.download).toHaveBeenCalledWith({ url: 'blob:file', filename: 'Videos/Cats/Cats.mp4', conflictAction: 'overwrite', saveAs: false });
    expect(await chrome.storage.session.get(downloadJobKey('a'))).toEqual({}); // taken, not taken again
    expect(byTestId('download-job-name').textContent).toBe('Cats.mp4');
    expect(byTestId('download-job-progress').getAttribute('aria-valuenow')).toBe('100');
    expect(byTestId('download-empty').hidden).toBe(true);
  });

  it('a job stored while open is taken too', async () => {
    await open();
    await chrome.storage.session.set({ [downloadJobKey('b')]: job({ id: 'b', name: 'Dogs', extension: 'webm', format: 'webm' }) });
    await waitFor(() => rowState() === 'done');
    expect(chrome.downloads.download).toHaveBeenCalledWith(expect.objectContaining({ filename: 'Dogs.webm', conflictAction: 'uniquify' }));
  });

  it('a done row shows its file and goes with Clear finished; the blob is let go once saved', async () => {
    await open(job());
    await waitFor(() => rowState() === 'done');
    const [id] = await Promise.all(chrome.downloads.download.mock.results.map((result) => result.value));
    chrome.downloads.onChanged._emit({ id, state: { current: 'complete' } });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
    byTestId('download-job-show').click();
    expect(chrome.downloads.show).toHaveBeenCalledWith(id);
    expect(byTestId('download-clear').disabled).toBe(false);
    byTestId('download-clear').click();
    expect(byTestId('download-job')).toBeNull();
    expect(byTestId('download-empty').hidden).toBe(false);
  });

  it('a failed download says why and can be tried again', async () => {
    fetch.mockImplementation(async () => new Response('', { status: 404 }));
    await open(job());
    await waitFor(() => rowState() === 'failed');
    expect(byTestId('download-job-status').textContent).toContain('HTTP 404');
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    fetch.mockImplementation(async () => answer());
    byTestId('download-job-retry').click();
    await waitFor(() => rowState() === 'done');
    expect(chrome.downloads.download).toHaveBeenCalledTimes(1);
  });

  it('a refused or expired link says so: the reason, and what to do', async () => {
    fetch.mockImplementation(async () => new Response('', { status: 410 }));
    await open(job());
    await waitFor(() => rowState() === 'failed');
    expect(byTestId('download-job-status').textContent).toContain('HTTP 410');
    expect(byTestId('download-job-status').textContent).toContain('Reload the page');
  });

  it('a web page sent in the file’s place fails, instead of being saved (or "converted") as the file', async () => {
    fetch.mockImplementation(async () => new Response('<!doctype html><p>Gone</p>', { status: 200, headers: { 'content-type': 'text/html' } }));
    await open(job({ convert: 'mp3' }));
    await waitFor(() => rowState() === 'failed');
    expect(byTestId('download-job-status').textContent).toContain('web page');
    expect(chrome.downloads.download).not.toHaveBeenCalled();
  });

  it('...and so does one sent under a file’s type, found when it can’t be converted', async () => {
    fetch.mockImplementation(async () => new Response('<html><body>Access denied</body></html>', { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
    await open(job({ convert: 'mp3' }));
    await waitFor(() => rowState() === 'failed', 1000);
    expect(byTestId('download-job-status').textContent).toContain('web page');
    expect(chrome.downloads.download).not.toHaveBeenCalled();
  });

  it('a running download can be cancelled, then removed', async () => {
    fetch.mockImplementation((url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await open(job());
    await waitFor(() => rowState() === 'running');
    expect(byTestId('download-keep-open').hidden).toBe(false);
    expect(byTestId('download-job-pause')).not.toBeNull();
    byTestId('download-job-cancel').click();
    await waitFor(() => rowState() === 'cancelled');
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    byTestId('download-job-remove').click();
    expect(byTestId('download-job')).toBeNull();
  });

  it('a stream cancelled while its parts are still being found fetches none of them', async () => {
    let playlist;
    fetch.mockImplementation((url) => (url.endsWith('.m3u8') ? new Promise((done) => { playlist = done; }) : Promise.resolve(answer())));
    await open(job({ url: 'https://cdn.example.com/cats.m3u8', format: 'hls' }));
    await waitFor(() => playlist && rowState() === 'running');
    byTestId('download-job-cancel').click();
    await waitFor(() => rowState() === 'cancelled');
    playlist(new Response('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\none.ts\n#EXTINF:4,\ntwo.ts\n#EXT-X-ENDLIST\n', { status: 200 }));
    await new Promise((done) => setTimeout(done, 50));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://cdn.example.com/cats.m3u8']);
  });

  it('the tracks chosen in the picker are muxed into one file, its subtitles saved beside an MP4 as SRT', async () => {
    const muxTracks = vi.fn(async () => ({ blob: new Blob(['muxed'], { type: 'video/mp4' }), mimeType: 'video/mp4', tracks: [] }));
    vi.doMock('../utils/mux-tracks.js', () => ({ muxTracks }));
    const master = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="de",NAME="Deutsch",URI="de.m3u8"\n'
      + '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="fr",NAME="Fr",URI="fr.m3u8"\n'
      + '#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1280x720,CODECS="avc1.640028,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nv.m3u8\n';
    const playlist = (name) => `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${name}\n#EXT-X-ENDLIST\n`;
    const files = {
      'https://cdn.example.com/cats.m3u8': master, 'https://cdn.example.com/v.m3u8': playlist('v.ts'), 'https://cdn.example.com/de.m3u8': playlist('de.aac'),
      'https://cdn.example.com/fr.m3u8': playlist('fr.vtt'), 'https://cdn.example.com/fr.vtt': 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nBonjour\n',
    };
    fetch.mockImplementation(async (url) => (files[url] !== undefined ? new Response(files[url], { status: 200 }) : answer()));
    await open(job({ url: 'https://cdn.example.com/cats.m3u8', format: 'hls', choice: { video: 'v0', audios: ['a0'], subtitles: ['s0'] }, container: 'mp4' }));
    await waitFor(() => rowState() === 'done');
    vi.doUnmock('../utils/mux-tracks.js');
    const [options] = muxTracks.mock.calls[0];
    expect(options.format).toBe('mp4');
    expect(options.media.map((entry) => [entry.take, entry.language, entry.default])).toEqual([['video', '', true], ['audio', 'de', true]]);
    expect(options.subtitles).toEqual([expect.objectContaining({ language: 'fr', text: expect.stringContaining('Bonjour') })]);
    expect(chrome.downloads.download.mock.calls.map(([options]) => options.filename)).toEqual(['Cats.mp4', 'Cats.fr.srt']);
  });
});
