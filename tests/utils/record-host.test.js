// utils/record-host.js: a recording kept in pieces (a new one after each discontinuity), put together into one file when it
// stops, kept as it came when it can't be, thrown away when cancelled, and what it reports as it goes.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';

// (see tests/utils/mux-tracks.test.js)
vi.hoisted(() => {
  globalThis.TextEncoder = class {
    encode(text = '') { return new Uint8Array(Buffer.from(String(text), 'utf8')); }
  };
});
import { Input, BlobSource, ALL_FORMATS } from '../../utils/vendor/mediabunny.js';
import { createRecordHost, containerOf } from '../../utils/record-host.js';
import { madeUpMedia } from '../helpers/made-up-media.js';

let made = [];
beforeAll(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (blob) => { made.push(blob); return `blob:record/${made.length}`; }, revokeObjectURL: () => {} }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => { made = []; });

const fakeTime = () => {
  let time = 1_000_000;
  return { now: () => time, sleep: async (milliseconds) => { time += milliseconds; } };
};
const playlist = (count, { ended = true, discontinuities = true } = {}) => [
  '#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:0',
  ...Array.from({ length: count }, (_, i) => [...(discontinuities && i ? ['#EXT-X-DISCONTINUITY'] : []), '#EXTINF:1.0,', `${i}.bin`]).flat(),
  ...(ended ? ['#EXT-X-ENDLIST'] : []),
].join('\n');
const server = (files) => vi.fn(async (url) => {
  const body = files[new URL(url).pathname.slice(1)];
  return body === undefined ? new Response('', { status: 404 }) : new Response(body, { status: 200 });
});
const host = (fetch, extra = {}) => {
  const reports = [];
  const time = fakeTime();
  return { reports, host: createRecordHost({ report: (entry) => reports.push(entry), fetch, files: false, ...time, ...extra }) };
};

describe('containerOf', () => {
  it('tells MPEG-TS, packed AAC and fMP4 apart by their first bytes', () => {
    const ts = new Uint8Array(376); ts[0] = 0x47; ts[188] = 0x47;
    expect(containerOf(ts)).toBe('ts');
    expect(containerOf(new Uint8Array([0x49, 0x44, 0x33, 4]))).toBe('aac');
    expect(containerOf(new Uint8Array([0xff, 0xf1, 0x50]))).toBe('aac');
    expect(containerOf(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))).toBe('mp4');
    expect(containerOf(new Uint8Array())).toBe('');
  });
});

describe('createRecordHost', () => {
  it('records each piece between discontinuities and joins them into one file with every second of them', async () => {
    const pieces = await Promise.all([0, 1, 2].map(() => madeUpMedia({ count: 10, step: 0.1 })));
    const files = { 'live.m3u8': playlist(3), ...Object.fromEntries(await Promise.all(pieces.map(async (blob, i) => [`${i}.bin`, new Uint8Array(await blob.arrayBuffer())]))) };
    const { host: recorder, reports } = host(server(files));
    await recorder.start({ id: 'one', format: 'hls', start: 'rewind', limits: {}, tracks: [{ url: 'https://a.com/live.m3u8', kind: 'video' }] });
    const kinds = reports.map((entry) => entry.kind);
    expect(kinds[0]).toBe('started');
    expect(kinds).toContain('progress');
    const done = reports.find((entry) => entry.kind === 'done');
    expect(done).toMatchObject({ remuxed: true, reason: 'ended', segments: 3, gaps: 0, discontinuities: 2, seconds: 3 });
    expect(['mp4', 'mkv']).toContain(done.extension);
    const input = new Input({ source: new BlobSource(made[0]), formats: ALL_FORMATS });
    expect(await input.computeDuration()).toBeCloseTo(3, 1);
    expect((await input.getTracks()).map((track) => track.type).sort()).toEqual(['audio', 'video']);
    expect(recorder.list()).toEqual({ running: [], finished: ['one'] });
    await recorder.release('one');
    expect(recorder.list().finished).toEqual([]);
  });

  it('keeps the parts as they came (.ts) when they can’t be put into one file', async () => {
    const part = new Uint8Array(376).fill(1); part[0] = 0x47; part[188] = 0x47;
    const { host: recorder, reports } = host(server({ 'live.m3u8': playlist(2, { discontinuities: false }), '0.bin': part, '1.bin': part }));
    await recorder.start({ id: 'raw', format: 'hls', start: 'rewind', limits: {}, tracks: [{ url: 'https://a.com/live.m3u8', kind: 'video' }] });
    expect(reports.at(-1)).toMatchObject({ kind: 'done', remuxed: false, extension: 'ts', size: 752 });
    expect(made[0].type).toBe('video/mp2t');
  });

  it('stops at the size cap, and a cancelled recording reports stopped and keeps nothing', async () => {
    const part = new Uint8Array(1000); part[0] = 0x47;
    const live = { 'live.m3u8': playlist(5, { ended: false, discontinuities: false }), ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`${i}.bin`, part])) };
    const capped = host(server(live));
    await capped.host.start({ id: 'cap', format: 'hls', start: 'rewind', limits: { bytes: 2500 }, tracks: [{ url: 'https://a.com/live.m3u8', kind: 'video' }] });
    expect(capped.reports.find((entry) => entry.kind === 'finishing').reason).toBe('size');
    expect(capped.reports.at(-1)).toMatchObject({ kind: 'done', size: 3000 });

    let recorder;
    const fetch = vi.fn(async (url) => {
      if (url.endsWith('2.bin')) recorder.stop('gone', 'cancel');
      return server(live)(url);
    });
    const cancelled = host(fetch);
    recorder = cancelled.host;
    await recorder.start({ id: 'gone', format: 'hls', start: 'rewind', limits: {}, tracks: [{ url: 'https://a.com/live.m3u8', kind: 'video' }] });
    expect(cancelled.reports.at(-1)).toEqual({ id: 'gone', kind: 'stopped', reason: 'cancel' });
    expect(made).toHaveLength(1); // (only the capped one's file)
  });

  it('fails with the DRM it found when the stream is protected', async () => {
    const protectedList = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\n0.ts\n';
    const { host: recorder, reports } = host(server({ 'live.m3u8': protectedList }));
    await recorder.start({ id: 'drm', format: 'hls', start: 'now', limits: {}, tracks: [{ url: 'https://a.com/live.m3u8', kind: 'video' }] });
    expect(reports.at(-1)).toMatchObject({ kind: 'failed', error: 'protected', drm: ['fairplay'] });
  });
});
