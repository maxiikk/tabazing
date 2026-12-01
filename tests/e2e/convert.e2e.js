// utils/convert.js in real Chrome (WebCodecs, the MP3 encoder's WebAssembly and worker under the extension's policy),
// in the extension's download page, where download.js calls it. The inputs are made there with Mediabunny itself (a
// coloured canvas and a tone); each output is read back with Mediabunny (format, codecs, duration, tags, whether its
// packets are the input's: copied, not re-encoded) and played from an http page (the extension's policy refuses
// blob: media) to check Chrome takes it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';

const SECONDS = 2;
let server, browser, page, player;

// In the download page: the modules, input makers, and `inspect`, what Mediabunny reads of a file.
async function setUp() {
  const { mediabunny, convert } = window;
  const { Output, BufferTarget, CanvasSource, AudioBufferSource, Input, BlobSource, ALL_FORMATS, EncodedPacketSink } = mediabunny;
  const containers = {
    mp4: () => new mediabunny.Mp4OutputFormat(),
    fmp4: () => new mediabunny.Mp4OutputFormat({ fastStart: 'fragmented' }),
    webm: () => new mediabunny.WebMOutputFormat(),
    ts: () => new mediabunny.MpegTsOutputFormat(),
  };
  const make = async (container, videoCodec, audioCodec, seconds) => {
    const output = new Output({ format: containers[container](), target: new BufferTarget() });
    const canvas = new OffscreenCanvas(320, 240);
    const context = canvas.getContext('2d');
    const video = new CanvasSource(canvas, { codec: videoCodec, bitrate: 500_000, keyFrameInterval: 0.5 });
    const audio = new AudioBufferSource({ codec: audioCodec, bitrate: 128_000 });
    output.addVideoTrack(video, { frameRate: 30 });
    output.addAudioTrack(audio);
    await output.start();
    for (let i = 0; i < seconds * 30; i++) {
      context.fillStyle = `hsl(${i * 6}, 80%, 50%)`;
      context.fillRect(0, 0, 320, 240);
      await video.add(i / 30, 1 / 30);
    }
    const sound = new AudioBuffer({ length: 48_000 * seconds, sampleRate: 48_000, numberOfChannels: 2 });
    for (let channel = 0; channel < 2; channel++) sound.getChannelData(channel).forEach((_, i, samples) => { samples[i] = Math.sin(i / 20) * 0.3; });
    await audio.add(sound);
    await output.finalize();
    return new Blob([output.target.buffer]);
  };
  const firstPacket = async (track) => {
    // Its size and its end: the same in a copy (H.264 from MPEG-TS gets length prefixes for its start codes, as long)
    const packet = await new EncodedPacketSink(track).getFirstPacket();
    return packet ? `${packet.data.byteLength}: ${packet.data.slice(-48).join()}` : null;
  };
  const inspect = async (blob) => {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const tags = await input.getMetadataTags();
    return {
      format: (await input.getFormat()).name,
      video: video && { codec: await video.getCodec(), first: await firstPacket(video) },
      audio: audio && { codec: await audio.getCodec(), first: await firstPacket(audio) },
      duration: await input.computeDuration(),
      tags: { title: tags.title, artist: tags.artist, album: tags.album, year: tags.date?.getUTCFullYear(), cover: tags.images?.[0]?.mimeType },
    };
  };
  window.files = {
    mp4: await make('mp4', 'avc', 'aac', 2),
    webm: await make('webm', 'vp9', 'opus', 2),
    ts: await make('ts', 'avc', 'aac', 2),
    fmp4: await make('fmp4', 'avc', 'aac', 2),
  };
  window.files.mov = await convert.convertMedia(window.files.mp4, { to: 'mov' });
  window.inspect = inspect;
}

// Converts window.files[from] in the download page: what Mediabunny reads of the input and of the output, the output's
// type and bytes (base64), the progress reported.
const run = (from, options) => page.evaluate(async (from, options) => {
  if (options.tags?.cover) options.tags.cover = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], { type: 'image/jpeg' });
  const progress = [];
  const started = performance.now();
  const blob = await window.convert.convertMedia(window.files[from], { ...options, onProgress: (value) => progress.push(value) });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    input: await window.inspect(window.files[from]), output: await window.inspect(blob), type: blob.type, base64: btoa(binary),
    progress, milliseconds: performance.now() - started,
  };
}, from, options);

// Plays the bytes in Chrome, from a blob in an http page: { duration, width } once it has its first frame (or an error).
const play = (result) => player.evaluate((base64, type) => new Promise((resolve) => {
  const element = document.createElement(type.startsWith('audio/') ? 'audio' : 'video');
  element.addEventListener('loadeddata', () => resolve({ duration: element.duration, width: element.videoWidth || 0 }));
  element.addEventListener('error', () => resolve({ error: element.error?.message || element.error?.code }));
  element.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))], { type }));
}), result.base64, result.type);

beforeAll(async () => {
  server = await startServers();
  let extension;
  ({ browser, extension } = await launch());
  page = await browser.newPage();
  await page.goto(`chrome-extension://${extension.id}/markup/download.html`);
  // (as text: vitest rewrites an import() written in this file)
  await page.evaluate("Promise.all([import('/utils/vendor/mediabunny.js'), import('/utils/convert.js')]).then(([mediabunny, convert]) => { Object.assign(window, { mediabunny, convert }); })");
  await page.evaluate(setUp);
  player = await browser.newPage();
  await player.goto(`${server.main}/p/player`);
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const near = (value, expected = SECONDS) => expect(Math.abs(value - expected)).toBeLessThan(0.15);

describe('convertMedia in Chrome', () => {
  it('MP4 → MOV copies the tracks into QuickTime, and it plays', async () => {
    const result = await run('mp4', { to: 'mov' });
    expect(result.output.format).toBe('QuickTime File Format');
    expect(result.type).toBe('video/quicktime');
    expect(result.output.video).toEqual(result.input.video);
    expect(result.output.audio).toEqual(result.input.audio);
    near(result.output.duration);
    expect(result.progress.at(-1)).toBe(1);
    const played = await play(result);
    near(played.duration);
    expect(played.width).toBe(320);
  });

  it('MOV → MP4 and MP4 → MKV copy the tracks, and they play', async () => {
    for (const [from, to, format] of [['mov', 'mp4', 'MP4'], ['mp4', 'mkv', 'Matroska']]) {
      const result = await run(from, { to });
      expect(result.output.format).toBe(format);
      expect(result.output.video).toEqual(result.input.video);
      expect(result.output.audio).toEqual(result.input.audio);
      near(result.output.duration);
      near((await play(result)).duration);
    }
  });

  it('MP4 (H.264 + AAC) → WebM re-encodes to VP9 / Opus, and it plays', async () => {
    const result = await run('mp4', { to: 'webm' });
    expect(result.output.format).toBe('WebM');
    expect(['vp9', 'vp8', 'av1']).toContain(result.output.video.codec);
    expect(result.output.audio.codec).toBe('opus');
    near(result.output.duration);
    const played = await play(result);
    near(played.duration);
    expect(played.width).toBe(320);
  });

  it('WebM → MP4 copies VP9 / Opus into MP4, and it plays', async () => {
    const result = await run('webm', { to: 'mp4' });
    expect(result.output.video).toEqual(result.input.video);
    expect(result.output.audio).toEqual(result.input.audio);
    near((await play(result)).duration);
  });

  it('MPEG-TS (an HLS download) → MP4 copies H.264 / AAC, and it plays', async () => {
    const result = await run('ts', { to: 'mp4' });
    expect(result.input.format).toBe('MPEG Transport Stream');
    expect(result.output.format).toBe('MP4');
    expect(result.output.video).toEqual(result.input.video);
    expect(result.output.audio.codec).toBe('aac');
    near((await play(result)).duration);
  });

  it('fragmented MP4 (YouTube’s files, HLS fMP4, DASH) → MOV copies the tracks; → MP3 encodes the sound', async () => {
    const mov = await run('fmp4', { to: 'mov' });
    expect(mov.output.video).toEqual(mov.input.video);
    expect(mov.output.audio).toEqual(mov.input.audio);
    near((await play(mov)).duration);
    const mp3 = await run('fmp4', { to: 'mp3' });
    expect(mp3.output.audio.codec).toBe('mp3');
    near(mp3.output.duration);
  });

  it('MP4 → MP3 keeps only the sound, through LAME, with the tags and the cover', async () => {
    const result = await run('mp4', { to: 'mp3', tags: { title: 'Song', artist: 'Someone', album: 'Record', date: '2024-05-01', cover: true } });
    expect(result.type).toBe('audio/mpeg');
    expect(result.output.format).toBe('MP3');
    expect(result.output.video).toBeNull();
    expect(result.output.audio.codec).toBe('mp3');
    expect(result.output.tags).toEqual({ title: 'Song', artist: 'Someone', album: 'Record', year: 2024, cover: 'image/jpeg' });
    near((await play(result)).duration, SECONDS);
  });

  it('MP4 → M4A copies the AAC, with the tags', async () => {
    const result = await run('mp4', { to: 'm4a', tags: { title: 'Song', cover: true } });
    expect(result.type).toBe('audio/mp4');
    expect(result.output.video).toBeNull();
    expect(result.output.audio).toEqual(result.input.audio);
    expect(result.output.tags).toMatchObject({ title: 'Song', cover: 'image/jpeg' });
  });

  it('MP4 → Opus, WAV: the sound in Ogg Opus and PCM', async () => {
    const opus = await run('mp4', { to: 'opus' });
    expect([opus.output.format, opus.output.audio.codec, opus.type]).toEqual(['Ogg', 'opus', 'audio/ogg']);
    near((await play(opus)).duration);
    const wav = await run('mp4', { to: 'wav' });
    expect(wav.output.format).toBe('WAVE');
    expect(wav.output.audio.codec).toMatch(/^pcm-/);
    near((await play(wav)).duration);
  });

  it('keeps the container when `to` is empty: a cut, copied', async () => {
    const result = await run('mp4', { trim: { start: 0.5, end: 1.5 } });
    expect(result.output.format).toBe('MP4');
    near(result.output.duration, 1);
    expect(await page.evaluate(async () => window.convert.keptFormat(window.files.mp4))).toEqual({ extension: 'mp4', mimeType: 'video/mp4' });
    expect(await page.evaluate(async () => window.convert.keptFormat(window.files.ts))).toEqual({ extension: 'ts', mimeType: 'video/mp2t' });
  });

  it('stops when the signal aborts, rejecting with its reason', async () => {
    const outcome = await page.evaluate(async () => {
      const controller = new AbortController();
      try {
        await window.convert.convertMedia(window.files.mp4, { to: 'webm', signal: controller.signal, onProgress: (value) => { if (value > 0) controller.abort(); } });
        return 'finished';
      } catch (error) {
        return error.name;
      }
    });
    expect(outcome).toBe('AbortError');
  });

  it('rejects a file it can’t read with "cannot convert"', async () => {
    const message = await page.evaluate(() => window.convert.convertMedia(new Blob(['not media']), { to: 'mp4' }).catch((error) => error.message));
    expect(message).toBe('cannot convert');
  });
});
