// utils/mux-tracks.js: the track plan, and real files muxed by Mediabunny (made-up packets: tests/helpers/made-up-media.js).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';

// (jsdom's TextEncoder gives bytes of another realm, which Mediabunny's MKV writer, made at its import, doesn't take for bytes)
vi.hoisted(() => {
  globalThis.TextEncoder = class {
    encode(text = '') { return new Uint8Array(Buffer.from(String(text), 'utf8')); }
  };
});
import { Input, BlobSource, ALL_FORMATS, EncodedPacketSink } from '../../utils/vendor/mediabunny.js';
import { trackPlan, muxTracks } from '../../utils/mux-tracks.js';
import { madeUpMedia } from '../helpers/made-up-media.js';

beforeAll(() => vi.stubGlobal('Blob', NodeBlob));
afterAll(() => vi.unstubAllGlobals());

const tracksOf = async (blob) => {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const tracks = [];
  for (const track of await input.getTracks()) {
    const first = await new EncodedPacketSink(track).getFirstPacket();
    tracks.push({ type: track.type, language: await track.getLanguageCode(), name: await track.getName(), default: (await track.getDisposition()).default, first: first.timestamp });
  }
  return tracks;
};

describe('trackPlan', () => {
  it('orders the tracks, tags their languages and marks one default of each kind', () => {
    const plan = trackPlan([
      { kind: 'subtitle', language: 'el', name: 'Ελληνικά' },
      { kind: 'audio', language: 'en', name: 'English' },
      { kind: 'video' },
      { kind: 'audio', language: 'de-DE', name: 'Deutsch', default: true },
      { kind: 'subtitle', language: 'en', name: 'English' },
    ]);
    expect(plan).toEqual([
      { kind: 'video', index: 2, languageCode: 'und', name: '', default: true },
      { kind: 'audio', index: 1, languageCode: 'eng', name: 'English', default: false },
      { kind: 'audio', index: 3, languageCode: 'deu', name: 'Deutsch', default: true },
      { kind: 'subtitle', index: 0, languageCode: 'ell', name: 'Ελληνικά', default: false },
      { kind: 'subtitle', index: 4, languageCode: 'eng', name: 'English', default: false },
    ]);
  });

  it('makes the first sound track the default when none is marked, and a marked subtitle track the default', () => {
    const plan = trackPlan([{ kind: 'audio' }, { kind: 'audio' }, { kind: 'subtitle' }, { kind: 'subtitle', default: true }]);
    expect(plan.map((step) => step.default)).toEqual([true, false, false, true]);
  });
});

describe('muxTracks', () => {
  it('muxes a picture, two sound tracks and subtitles into one MKV, starting at 0, with languages, names and defaults', async () => {
    const video = await madeUpMedia({ audio: false, start: 10 });
    const english = await madeUpMedia({ video: false, start: 10.05 });
    const german = await madeUpMedia({ video: false, start: 10.05 });
    const progress = [];
    const result = await muxTracks({
      media: [
        { data: video, take: 'video' },
        { data: english, take: 'audio', language: 'en', name: 'English' },
        { data: german, take: 'audio', language: 'de', name: 'Deutsch', default: true },
      ],
      subtitles: [{ text: '1\n00:00:00,100 --> 00:00:00,500\nΓεια σου\n', language: 'el', name: 'Ελληνικά' }],
      format: 'mkv',
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(result.mimeType).toBe('video/x-matroska');
    expect(result.tracks.map((track) => [track.kind, track.languageCode, track.default])).toEqual([
      ['video', 'und', true], ['audio', 'eng', false], ['audio', 'deu', true], ['subtitle', 'ell', false],
    ]);
    const tracks = await tracksOf(result.blob);
    expect(tracks.map((track) => [track.type, track.language, track.name, track.default])).toEqual([
      ['video', 'und', null, true], ['audio', 'eng', 'English', false], ['audio', 'deu', 'Deutsch', true],
    ]);
    expect(tracks[0].first).toBe(0);
    expect(tracks[1].first).toBeCloseTo(0.05);
    // (Mediabunny reads no subtitle tracks: the WebVTT track is found in the file itself)
    const bytes = Buffer.from(await result.blob.arrayBuffer());
    expect(bytes.includes('S_TEXT/WEBVTT')).toBe(true);
    expect(bytes.includes('Γεια σου')).toBe(true);
    expect(progress[progress.length - 1]).toBe(1);
  });

  it('writes MP4 with WebVTT subtitles, through `write` when given', async () => {
    const file = await madeUpMedia({ start: 0 });
    const chunks = [];
    const result = await muxTracks({
      media: [{ data: file, take: 'all', language: 'fr' }],
      subtitles: [{ parts: ['WEBVTT\n\n00:00:00.000 --> 00:00:00.400\nBonjour\n'], language: 'fr', default: true }],
      format: 'mp4',
      write: async (position, bytes) => { chunks.push([position, bytes.slice()]); },
    });
    expect(result.blob).toBeUndefined();
    const size = Math.max(...chunks.map(([position, bytes]) => position + bytes.length));
    const whole = new Uint8Array(size);
    for (const [position, bytes] of chunks) whole.set(bytes, position);
    const tracks = await tracksOf(new Blob([whole]));
    expect(tracks.map((track) => [track.type, track.language])).toEqual([['video', 'fra'], ['audio', 'fra']]);
    expect(Buffer.from(whole).includes('wvtt')).toBe(true);
  });

  it('joins the pieces of a recording end to end, the second one’s clock having started again', async () => {
    const before = await madeUpMedia({ audio: false, start: 50, count: 5 });
    const after = await madeUpMedia({ audio: false, start: 0, count: 5 });
    const result = await muxTracks({ media: [{ data: [before, after], take: 'video' }], format: 'mkv' });
    const input = new Input({ source: new BlobSource(result.blob), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const times = [];
    for await (const packet of new EncodedPacketSink(track).packets()) times.push(Math.round(packet.timestamp * 10) / 10);
    expect(times).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]);
  });

  it('refuses files without tracks it can copy', async () => {
    await expect(muxTracks({ media: [{ data: new Blob([new Uint8Array(64)]) }] })).rejects.toThrow();
  });
});
