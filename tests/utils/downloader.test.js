import { describe, it, expect, vi, afterEach } from 'vitest';
import { Transfer, createLimiter, planStream, planChosen, pickVariant, CANCELLED } from '../../utils/downloader.js';

// A server holding these files; it answers ranges unless `noRanges`, and fails the first `failures` requests of a URL.
function server(files, { noRanges = false, failures = {}, chunk = 64 } = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, init = {}) => {
    calls.push({ url, range: init.headers && init.headers.Range });
    if (init.signal && init.signal.aborted) throw new DOMException('aborted', 'AbortError');
    if (failures[url] > 0) { failures[url]--; return new Response('busy', { status: 503 }); }
    const body = files[url];
    if (body === undefined) return new Response('', { status: 404 });
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
    const range = init.headers && init.headers.Range && /bytes=(\d+)-(\d*)/.exec(init.headers.Range);
    if (range && !noRanges) {
      const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      if (start >= bytes.length) return new Response('', { status: 416 });
      return new Response(stream(bytes.slice(start, end + 1), chunk), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` } });
    }
    return new Response(stream(bytes, chunk), { status: 200, headers: { 'content-length': String(bytes.length) } });
  });
  return { fetch, calls };
}
const stream = (bytes, chunk) => new ReadableStream({
  start(controller) { for (let i = 0; i < bytes.length; i += chunk) controller.enqueue(bytes.slice(i, i + chunk)); controller.close(); },
});
const bytesOf = (blob) => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(new Uint8Array(reader.result)); reader.readAsArrayBuffer(blob); });
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const sample = (length) => Uint8Array.from({ length }, (_, i) => i % 251);

afterEach(() => vi.useRealTimers());

describe('Transfer.file', () => {
  it('reads a large file in ranges over several connections, in order', async () => {
    const data = sample(3 * 1024 * 1024 + 7);
    const { fetch, calls } = server({ 'https://a.com/f': data }, { chunk: 65536 });
    const progress = [];
    const transfer = new Transfer({ fetch, connections: 4, onProgress: (state) => progress.push(state) });
    expect(same(await bytesOf(await transfer.file('https://a.com/f')), data)).toBe(true);
    expect(calls.length).toBeGreaterThan(2);
    expect(calls.every((call) => call.range)).toBe(true);
    expect(progress.at(-1)).toMatchObject({ loaded: data.length, total: data.length });
  });

  it('reads a server without ranges in one go', async () => {
    const data = sample(5000);
    const { fetch } = server({ 'https://a.com/f': data }, { noRanges: true });
    const transfer = new Transfer({ fetch, connections: 8 });
    expect(same(await bytesOf(await transfer.file('https://a.com/f')), data)).toBe(true);
    expect(transfer.resumable).toBe(false);
  });

  it('tries again after an error, and gives up after the retries', async () => {
    const data = sample(1000);
    const flaky = server({ 'https://a.com/f': data }, { failures: { 'https://a.com/f': 1 } });
    expect(same(await bytesOf(await new Transfer({ fetch: flaky.fetch, retries: 2 }).file('https://a.com/f')), data)).toBe(true);
    const broken = server({ 'https://a.com/f': data }, { failures: { 'https://a.com/f': 5 } });
    await expect(new Transfer({ fetch: broken.fetch, retries: 1 }).file('https://a.com/f')).rejects.toThrow('HTTP 503');
  });

  it('a web page in the file’s place (an expired link) is refused at once, not saved nor asked again', async () => {
    const fetch = vi.fn(async () => new Response('<!doctype html><title>Not found</title>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    await expect(new Transfer({ fetch, retries: 3 }).file('https://a.com/f.mp4')).rejects.toMatchObject({ notMedia: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('is cancelled', async () => {
    const { fetch } = server({ 'https://a.com/f': sample(1000) });
    const transfer = new Transfer({ fetch });
    transfer.cancel();
    await expect(transfer.file('https://a.com/f')).rejects.toThrow(CANCELLED);
  });

  it('pauses, and takes up again where it stopped', async () => {
    const data = sample(2 * 1024 * 1024);
    const { fetch } = server({ 'https://a.com/f': data }, { chunk: 4096 });
    let paused = false;
    const transfer = new Transfer({ fetch, connections: 2, onProgress: ({ loaded }) => { if (!paused && loaded > 100000) { paused = true; transfer.pause(); setTimeout(() => transfer.resume(), 20); } } });
    expect(same(await bytesOf(await transfer.file('https://a.com/f')), data)).toBe(true);
    expect(paused).toBe(true);
    expect(transfer.loaded).toBe(data.length);
  });
});

describe('createLimiter', () => {
  it('makes readers wait for what they take over the rate', async () => {
    vi.useFakeTimers();
    let time = 0;
    const limiter = createLimiter(1000, () => time);
    let done = false;
    limiter.take(3000).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1500);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(done).toBe(true);
  });

  it('without a rate, never waits', async () => {
    await expect(createLimiter(0).take(1e9)).resolves.toBeUndefined();
  });
});

describe('Transfer.segments', () => {
  it('joins the parts in order, the init section first, decrypting AES-128 ones', async () => {
    const key = crypto.getRandomValues(new Uint8Array(16));
    const iv = new Uint8Array(16); iv[15] = 1;
    const plain = new TextEncoder().encode('secret part');
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'AES-CBC' }, false, ['encrypt']);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, cryptoKey, plain));
    const { fetch } = server({ 'https://a.com/init': 'I', 'https://a.com/1': 'one ', 'https://a.com/2': encrypted, 'https://a.com/k': key });
    const map = { url: 'https://a.com/init' };
    const parts = await new Transfer({ fetch, connections: 3 }).segments([
      { url: 'https://a.com/1', map },
      { url: 'https://a.com/2', map, sequence: 1, key: { method: 'AES-128', url: 'https://a.com/k' } },
    ]);
    expect(new TextDecoder().decode(await bytesOf(new Blob(parts)))).toBe('Ione secret part');
  });
});

describe('planStream', () => {
  const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",DEFAULT=YES,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360,AUDIO="a"\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1280x720,AUDIO="a"\nhigh.m3u8\n';
  const VIDEO = '#EXTM3U\n#EXTINF:2,\nv1.ts\n#EXT-X-ENDLIST\n';
  const AUDIO = '#EXTM3U\n#EXT-X-MAP:URI="a.mp4"\n#EXTINF:2,\na1.m4s\n#EXT-X-ENDLIST\n';
  const files = { 'https://a.com/m.m3u8': MASTER, 'https://a.com/high.m3u8': VIDEO, 'https://a.com/low.m3u8': VIDEO, 'https://a.com/audio.m3u8': AUDIO };

  it('picks the quality asked for (the best by default) and its separate audio track', async () => {
    const { fetch, calls } = server(files);
    const tracks = await planStream('https://a.com/m.m3u8', { fetch });
    expect(tracks.map((track) => [track.role, track.type, track.extension, track.url])).toEqual([
      ['video', 'segments', 'ts', 'https://a.com/high.m3u8'], ['audio', 'segments', 'm4a', 'https://a.com/audio.m3u8'],
    ]);
    await planStream('https://a.com/m.m3u8', { fetch, variant: { height: 360 }, audio: false });
    expect(calls.at(-1).url).toBe('https://a.com/low.m3u8');
  });

  it('refuses DRM and what isn\'t a stream', async () => {
    const { fetch } = server({ 'https://a.com/d.mpd': '<MPD><Period><AdaptationSet><ContentProtection/><Representation id="1"/></AdaptationSet></Period></MPD>', 'https://a.com/x': 'hello' });
    await expect(planStream('https://a.com/d.mpd', { fetch })).rejects.toThrow('protected');
    await expect(planStream('https://a.com/x', { fetch })).rejects.toThrow('not a stream');
  });

  it('picks the nearest variant', () => {
    const variants = [{ height: 1080, bandwidth: 5 }, { height: 720, bandwidth: 3 }, { height: 720, bandwidth: 2 }];
    expect(pickVariant(variants, null)).toBe(variants[0]);
    expect(pickVariant(variants, { height: 720, bandwidth: 2 })).toBe(variants[2]);
  });
});

describe('planChosen', () => {
  const MASTER = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",DEFAULT=YES,URI="en.m3u8"\n'
    + '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="de",NAME="Deutsch",URI="de.m3u8"\n'
    + '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="fr",NAME="Fran",URI="fr.m3u8"\n'
    + '#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nlow.m3u8\n'
    + '#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1280x720,CODECS="avc1.640028,mp4a.40.2",AUDIO="a",SUBTITLES="s"\nhigh.m3u8\n';
  const PLAYLIST = (name) => `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${name}\n#EXT-X-ENDLIST\n`;
  const files = {
    'https://a.com/m.m3u8': MASTER, 'https://a.com/low.m3u8': PLAYLIST('l.ts'), 'https://a.com/high.m3u8': PLAYLIST('h.ts'),
    'https://a.com/en.m3u8': PLAYLIST('en.aac'), 'https://a.com/de.m3u8': PLAYLIST('de.aac'), 'https://a.com/fr.m3u8': PLAYLIST('fr.vtt'),
  };

  it('fetches the chosen picture, every chosen sound track and the subtitles, tagged, the first sound the default', async () => {
    const { fetch } = server(files);
    const plan = await planChosen('https://a.com/m.m3u8', { video: 'v0', audios: ['a1', 'a0'], subtitles: ['s0'] }, { fetch });
    expect(plan.tracks.map((track) => [track.role, track.type, track.url, track.language, track.default])).toEqual([
      ['video', 'segments', 'https://a.com/high.m3u8', '', true],
      ['audio', 'segments', 'https://a.com/en.m3u8', 'en', true],
      ['audio', 'segments', 'https://a.com/de.m3u8', 'de', false],
      ['subtitle', 'text', 'https://a.com/fr.m3u8', 'fr', false],
    ]);
    expect(plan.container).toBe('mkv');
    expect((await planChosen('https://a.com/m.m3u8', { video: 'v1', audios: ['a0'], subtitles: [] }, { fetch })).container).toBe('mp4');
  });

  it('refuses a live stream and chosen tracks that are protected', async () => {
    const live = server({ 'https://a.com/l.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\na.ts\n' });
    await expect(planChosen('https://a.com/l.m3u8', { video: 'v0', audios: [], subtitles: [] }, { fetch: live.fetch })).rejects.toThrow('live');
    const locked = server({ 'https://a.com/p.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST\n' });
    await expect(planChosen('https://a.com/p.m3u8', { video: 'v0', audios: [], subtitles: [] }, { fetch: locked.fetch })).rejects.toThrow('protected');
  });
});