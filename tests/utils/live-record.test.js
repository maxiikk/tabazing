// utils/live-record.js: reading a live playlist again and again, taking each new part once and in order, where to start,
// when to stop, discontinuities and playlists that start over, parts that fail, AES-128 and live DASH templates.
import { describe, it, expect, vi } from 'vitest';
import { pollDelay, stopReason, startSegments, createTracker, withRetries, recordTrack, readPlaylist } from '../../utils/live-record.js';
import { decryptSegment, aesKey } from '../../utils/downloader.js';

const hex = (text) => new Uint8Array(text.match(/../g).map((pair) => parseInt(pair, 16)));
const parts = (from, to, extra = {}) => Array.from({ length: to - from + 1 }, (_, i) => ({ url: `https://a.com/${from + i}.ts`, duration: 4, sequence: from + i, discontinuity: 0, ...extra }));
const playlist = (from, count, { ended = false, discontinuityAt = -1, key = '' } = {}) => [
  '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:4', `#EXT-X-MEDIA-SEQUENCE:${from}`, ...(key ? [key] : []),
  ...Array.from({ length: count }, (_, i) => [...(from + i === discontinuityAt ? ['#EXT-X-DISCONTINUITY'] : []), '#EXTINF:4.0,', `${from + i}.ts`]).flat(),
  ...(ended ? ['#EXT-X-ENDLIST'] : []),
].join('\n');

// A clock the fake sleep moves on, and a server whose answers can depend on it.
const fakeTime = (start = 0) => {
  let time = start;
  return { now: () => time, sleep: vi.fn(async (milliseconds) => { time += milliseconds; }) };
};
const fakeServer = (answer) => {
  const asked = [];
  const fetch = vi.fn(async (url) => {
    asked.push(url);
    const body = answer(url);
    if (body === undefined) return new Response('', { status: 404 });
    if (body instanceof Error) return new Response('', { status: 503 });
    return new Response(body, { status: 200 });
  });
  return { fetch, asked };
};
const recorder = () => {
  const written = [];
  return { written, write: vi.fn(async (bytes, segment) => { written.push({ text: new TextDecoder().decode(bytes), segment }); }) };
};

describe('pollDelay', () => {
  it('waits the target duration or the minimum update period, half of it after nothing new, within 1 to 30 seconds', () => {
    expect(pollDelay({ targetDuration: 6 })).toBe(6000);
    expect(pollDelay({ targetDuration: 6, fresh: false })).toBe(3000);
    expect(pollDelay({ minimumUpdatePeriod: 2, targetDuration: 6 })).toBe(2000);
    expect(pollDelay({ targetDuration: 0.2 })).toBe(1000);
    expect(pollDelay({ targetDuration: 120 })).toBe(30000);
    expect(pollDelay({})).toBe(4000);
  });
});

describe('stopReason', () => {
  const limits = { seconds: 1800, bytes: 2e9 };
  it('goes on while no limit is reached', () => {
    expect(stopReason({ elapsed: 60_000, bytes: 1e6, limits })).toBe('');
    expect(stopReason({ elapsed: 1e9, bytes: 1e12, limits: {} })).toBe('');
  });
  it('stops at whichever comes first: Stop, the stream’s end, the time, the size', () => {
    expect(stopReason({ elapsed: 1800_000, bytes: 0, limits })).toBe('time');
    expect(stopReason({ elapsed: 0, bytes: 2e9, limits })).toBe('size');
    expect(stopReason({ elapsed: 1800_000, bytes: 2e9, limits, ended: true })).toBe('ended');
    expect(stopReason({ elapsed: 1800_000, bytes: 2e9, limits, stopped: true, ended: true })).toBe('manual');
  });
});

describe('startSegments', () => {
  const list = [{ url: 'init.mp4', init: true }, ...parts(10, 14)];
  it('starts from now at the newest part', () => expect(startSegments(list, 'now').map((part) => part.sequence)).toEqual([14]));
  it('starts from the start of the rewind window at every part still listed', () => expect(startSegments(list, 'rewind').map((part) => part.sequence)).toEqual([10, 11, 12, 13, 14]));
});

describe('createTracker', () => {
  it('takes each part of a sliding window once, in order', () => {
    const tracker = createTracker('hls');
    expect(tracker.take(parts(10, 14), { start: 'rewind' }).fresh.map((part) => part.sequence)).toEqual([10, 11, 12, 13, 14]);
    expect(tracker.take(parts(12, 16)).fresh.map((part) => part.sequence)).toEqual([15, 16]);
    expect(tracker.take(parts(12, 16)).fresh).toEqual([]);
    expect(tracker.take(parts(15, 19)).fresh.map((part) => part.sequence)).toEqual([17, 18, 19]);
  });
  it('starts from now at the newest part, and counts parts that left the window unread', () => {
    const tracker = createTracker('hls');
    expect(tracker.take(parts(10, 14)).fresh.map((part) => part.sequence)).toEqual([14]);
    const { fresh, missed } = tracker.take(parts(20, 24));
    expect(fresh.map((part) => part.sequence)).toEqual([20, 21, 22, 23, 24]);
    expect(missed).toBe(5);
  });
  it('marks the part after a discontinuity as starting afresh', () => {
    const tracker = createTracker('hls');
    tracker.take(parts(1, 3), { start: 'rewind' });
    const { fresh } = tracker.take([...parts(2, 3), ...parts(4, 5, { discontinuity: 1 })]);
    expect(fresh.map((part) => [part.sequence, !!part.restart])).toEqual([[4, true], [5, false]]);
  });
  it('takes up a playlist that started over (its numbers went back) from its unseen parts', () => {
    const tracker = createTracker('hls');
    tracker.take(parts(500, 505), { start: 'rewind' });
    const restarted = Array.from({ length: 3 }, (_, i) => ({ url: `https://a.com/new-${i}.ts`, duration: 4, sequence: i, discontinuity: 0 }));
    const { fresh } = tracker.take(restarted);
    expect(fresh.map((part) => part.url)).toEqual(restarted.map((part) => part.url));
    expect(fresh[0].restart).toBe(true);
    expect(tracker.take([...restarted, { url: 'https://a.com/new-3.ts', duration: 4, sequence: 3, discontinuity: 0 }]).fresh.map((part) => part.sequence)).toEqual([3]);
  });
  it('knows DASH parts by their time ($Time$ templates), else their number', () => {
    const tracker = createTracker('dash');
    const timed = (times) => times.map((time, i) => ({ url: `t${time}.m4s`, time, number: i + 1 }));
    tracker.take(timed([0, 90000, 180000]), { start: 'rewind' });
    expect(tracker.take(timed([90000, 180000, 270000, 360000])).fresh.map((part) => part.time)).toEqual([270000, 360000]);
    const numbered = createTracker('dash');
    numbered.take([{ url: '7.m4s', number: 7 }], {});
    expect(numbered.take([{ url: '7.m4s', number: 7 }, { url: '8.m4s', number: 8 }]).fresh.map((part) => part.number)).toEqual([8]);
  });
});

describe('withRetries', () => {
  it('tries again after a growing wait, then gives up with the last error', async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    expect(await withRetries(async () => { if (++calls < 3) throw new Error('busy'); return 'ok'; }, { retries: 3, sleep })).toBe('ok');
    expect(sleep.mock.calls.map(([wait]) => wait)).toEqual([500, 1000]);
    sleep.mockClear();
    await expect(withRetries(async () => { throw new Error('down'); }, { retries: 5, sleep })).rejects.toThrow('down');
    expect(sleep.mock.calls.map(([wait]) => wait)).toEqual([500, 1000, 2000, 4000, 8000]);
  });
});

describe('AES-128', () => {
  it('decrypts a known vector (RFC 3602, case 1) and its PKCS#7 padding', async () => {
    const key = await aesKey(hex('06a9214036b8a15b512e03d534120006'));
    const plain = await decryptSegment(hex('e353779c1079aeb82708942dbe77181ab97c825e1c785146542d396941bce55d'), key, hex('3dafba429d9eb430b422da802c9fac41'));
    expect(new TextDecoder().decode(plain)).toBe('Single block msg');
  });
});

describe('recordTrack (HLS)', () => {
  // A live playlist of 4-second parts, one more out every 4 seconds of the fake clock, the last 5 listed.
  const live = (clock, { endAt = Infinity, failing = new Set() } = {}) => fakeServer((url) => {
    const newest = Math.floor(clock.now() / 4000) + 4;
    if (url.endsWith('live.m3u8')) return playlist(Math.max(0, newest - 4), Math.min(5, newest + 1), { ended: newest >= endAt });
    const number = Number(url.match(/(\d+)\.ts$/)[1]);
    if (failing.has(number)) return new Error('busy');
    return number <= newest ? `part ${number}` : undefined;
  });

  it('records each new part once and in order, from now, until the time is up', async () => {
    const clock = fakeTime();
    const server = live(clock);
    const { written, write } = recorder();
    const result = await recordTrack({ url: 'https://a.com/live.m3u8', start: 'now', until: () => (clock.now() >= 20_000 ? 'time' : ''), write, fetch: server.fetch, sleep: clock.sleep, now: clock.now });
    expect(result).toEqual({ ended: false });
    expect(written.map((entry) => entry.text)).toEqual(['part 4', 'part 5', 'part 6', 'part 7', 'part 8']);
  });

  it('starts from the rewind window and ends with the stream (#EXT-X-ENDLIST)', async () => {
    const clock = fakeTime();
    clock.sleep(40_000);
    const server = live(clock, { endAt: 14 });
    const { written, write } = recorder();
    const result = await recordTrack({ url: 'https://a.com/live.m3u8', start: 'rewind', until: () => '', write, fetch: server.fetch, sleep: clock.sleep, now: clock.now });
    expect(result).toEqual({ ended: true });
    expect(written.map((entry) => entry.text)).toEqual([10, 11, 12, 13, 14].map((number) => `part ${number}`));
  });

  it('skips a part that keeps failing and notes the gap', async () => {
    const clock = fakeTime();
    clock.sleep(40_000);
    const server = live(clock, { endAt: 14, failing: new Set([12]) });
    const { written, write } = recorder();
    const onGap = vi.fn();
    await recordTrack({ url: 'https://a.com/live.m3u8', start: 'rewind', until: () => '', write, onGap, retries: 2, fetch: server.fetch, sleep: clock.sleep, now: clock.now });
    expect(written.map((entry) => entry.text)).toEqual(['part 10', 'part 11', 'part 13', 'part 14']);
    expect(onGap).toHaveBeenCalledWith({ url: 'https://a.com/12.ts', sequence: 12 });
    expect(server.asked.filter((url) => url.endsWith('/12.ts'))).toHaveLength(3);
  });

  it('decrypts AES-128 parts with the key and IV the playlist gives', async () => {
    const clock = fakeTime();
    const key = '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x3dafba429d9eb430b422da802c9fac41';
    const server = fakeServer((url) => {
      if (url.endsWith('.m3u8')) return playlist(0, 2, { ended: true, key });
      if (url.endsWith('key.bin')) return hex('06a9214036b8a15b512e03d534120006');
      return hex('e353779c1079aeb82708942dbe77181ab97c825e1c785146542d396941bce55d');
    });
    const { written, write } = recorder();
    await recordTrack({ url: 'https://a.com/live.m3u8', start: 'rewind', until: () => '', write, fetch: server.fetch, sleep: clock.sleep });
    expect(written.map((entry) => entry.text)).toEqual(['Single block msg', 'Single block msg']);
    expect(server.asked.filter((url) => url.endsWith('key.bin'))).toHaveLength(1);
  });

  it('writes an fMP4 stream’s init section first and again only when it changes', async () => {
    const clock = fakeTime();
    const text = ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXT-X-MAP:URI="init1.mp4"', '#EXTINF:4,', '1.m4s', '#EXTINF:4,', '2.m4s', '#EXT-X-DISCONTINUITY', '#EXT-X-MAP:URI="init2.mp4"', '#EXTINF:4,', '3.m4s', '#EXT-X-ENDLIST'].join('\n');
    const server = fakeServer((url) => (url.endsWith('.m3u8') ? text : url.split('/').pop()));
    const { written, write } = recorder();
    await recordTrack({ url: 'https://a.com/live.m3u8', start: 'rewind', until: () => '', write, fetch: server.fetch, sleep: clock.sleep });
    expect(written.map((entry) => entry.text)).toEqual(['init1.mp4', '1.m4s', '2.m4s', 'init2.mp4', '3.m4s']);
    expect(written[3].segment.init).toBe(true);
  });

  it('refuses a DRM-protected playlist at once', async () => {
    const clock = fakeTime();
    const server = fakeServer(() => playlist(0, 2, { key: '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"' }));
    await expect(recordTrack({ url: 'https://a.com/live.m3u8', until: () => '', write: vi.fn(), fetch: server.fetch, sleep: clock.sleep })).rejects.toMatchObject({ message: 'protected', drm: ['fairplay'] });
    expect(server.fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up when the playlist can’t be read several times in a row', async () => {
    const clock = fakeTime();
    const server = fakeServer(() => new Error('down'));
    await expect(recordTrack({ url: 'https://a.com/live.m3u8', until: () => '', write: vi.fn(), retries: 0, fetch: server.fetch, sleep: clock.sleep })).rejects.toThrow('HTTP 503');
    expect(server.fetch).toHaveBeenCalledTimes(6);
  });
});

describe('recordTrack (DASH)', () => {
  const START = Date.parse('2020-01-01T00:00:00Z');
  const manifest = [
    '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2020-01-01T00:00:00Z" minimumUpdatePeriod="PT2S" timeShiftBufferDepth="PT8S">',
    '<Period start="PT0S"><AdaptationSet contentType="video" mimeType="video/mp4">',
    '<SegmentTemplate timescale="1" duration="2" startNumber="1" initialization="init-$RepresentationID$.mp4" media="$RepresentationID$-$Number$.m4s"/>',
    '<Representation id="hd" bandwidth="2000000" width="1280" height="720"/><Representation id="sd" bandwidth="500000" width="640" height="360"/>',
    '</AdaptationSet></Period></MPD>',
  ].join('');

  it('lists a live $Number$ template’s parts out by now, within the time shift buffer', () => {
    const { segments, live, timing } = readPlaylist(manifest, 'https://a.com/live.mpd', 'dash', { id: 'sd', kind: 'video' }, START + 20_000);
    expect(live).toBe(true);
    expect(timing.minimumUpdatePeriod).toBe(2);
    expect(segments.map((part) => part.url.split('/').pop())).toEqual(['sd-7.m4s', 'sd-8.m4s', 'sd-9.m4s', 'sd-10.m4s']);
    expect(segments[0].initSegment.url).toBe('https://a.com/init-sd.mp4');
  });

  it('records the chosen representation as its parts come out, the init section first', async () => {
    const clock = fakeTime(START);
    clock.sleep(20_000);
    const server = fakeServer((url) => (url.endsWith('.mpd') ? manifest : url.split('/').pop()));
    const { written, write } = recorder();
    await recordTrack({ url: 'https://a.com/live.mpd', kind: 'dash', representation: { id: 'hd', kind: 'video' }, start: 'now', until: () => (clock.now() >= START + 27_000 ? 'time' : ''), write, fetch: server.fetch, sleep: clock.sleep, now: clock.now });
    expect(written.map((entry) => entry.text)).toEqual(['init-hd.mp4', 'hd-10.m4s', 'hd-11.m4s', 'hd-12.m4s', 'hd-13.m4s']);
  });
});
