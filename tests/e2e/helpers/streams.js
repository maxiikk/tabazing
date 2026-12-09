// Live and on-demand streams for the real-browser tests (tests/e2e/streams.e2e.js, tests/e2e/firefox/streams.e2e.js): media
// made with Mediabunny in an extension page, cut at its fragments, served by a local server with HLS playlists over them.
import http from 'node:http';

export const M3U8 = 'application/vnd.apple.mpegurl';

// In an extension page with `window.mediabunny`: fragmented MP4s (one fragment a second) of a coloured picture or a tone, as base64.
export async function makeMedia({ seconds, kind, frequency = 440, codec = 'aac' }) {
  const { Output, BufferTarget, Mp4OutputFormat, CanvasSource, AudioBufferSource } = window.mediabunny;
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }), target: new BufferTarget() });
  if (kind === 'video') {
    const canvas = new OffscreenCanvas(320, 180);
    const context = canvas.getContext('2d');
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 300_000, keyFrameInterval: 1 });
    output.addVideoTrack(video, { frameRate: 10 });
    await output.start();
    for (let i = 0; i < seconds * 10; i++) {
      context.fillStyle = `hsl(${i * 9}, 80%, 50%)`;
      context.fillRect(0, 0, 320, 180);
      await video.add(i / 10, 1 / 10);
    }
  } else {
    const audio = new AudioBufferSource({ codec, bitrate: 128_000 });
    output.addAudioTrack(audio);
    await output.start();
    const sound = new AudioBuffer({ length: 48_000 * seconds, sampleRate: 48_000, numberOfChannels: 2 });
    for (let channel = 0; channel < 2; channel++) sound.getChannelData(channel).forEach((_, i, samples) => { samples[i] = Math.sin((i * frequency * 2 * Math.PI) / 48_000) * 0.3; });
    await audio.add(sound);
  }
  await output.finalize();
  const bytes = new Uint8Array(output.target.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
// In an extension page with `window.mediabunny`: what Mediabunny reads of a file (base64): its format, its tracks and how long it plays.
export async function inspect(base64) {
  const { Input, BufferSource, ALL_FORMATS } = window.mediabunny;
  const input = new Input({ source: new BufferSource(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))), formats: ALL_FORMATS });
  const tracks = await input.getTracks();
  const video = await input.getPrimaryVideoTrack();
  const start = video ? await video.getFirstTimestamp() : 0;
  return {
    format: (await input.getFormat()).name,
    tracks: await Promise.all(tracks.map(async (track) => ({ type: track.type, codec: await track.getCodec(), language: track.languageCode }))),
    seconds: video ? (await video.computeDuration()) - start : await input.computeDuration(),
  };
}

// A fragmented MP4 cut into its init segment (ftyp + moov) and its media segments (each moof with its mdat).
export function fragments(buffer) {
  const boxes = [];
  for (let at = 0; at + 8 <= buffer.length;) {
    let size = buffer.readUInt32BE(at);
    if (size === 1) size = Number(buffer.readBigUInt64BE(at + 8));
    if (size === 0) size = buffer.length - at;
    boxes.push({ type: buffer.toString('latin1', at + 4, at + 8), at, size });
    at += size;
  }
  const first = boxes.find((box) => box.type === 'moof');
  const segments = [];
  boxes.forEach((box, i) => {
    if (box.type !== 'moof') return;
    const data = boxes.slice(i + 1).find((next) => next.type === 'mdat');
    segments.push(buffer.subarray(box.at, data.at + data.size));
  });
  return { init: buffer.subarray(0, first.at), segments };
}

// A live playlist over `count` one-second segments: a sliding window of the last 4 of those published so far (3 at first,
// one more a second from its first request).
export function livePlaylist(count) {
  let started = 0;
  return () => {
    if (!started) started = Date.now();
    const published = Math.min(count, 3 + Math.floor((Date.now() - started) / 1000));
    const first = Math.max(0, published - 4);
    const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:1', `#EXT-X-MEDIA-SEQUENCE:${first}`, '#EXT-X-MAP:URI="init.mp4"'];
    for (let i = first; i < published; i++) lines.push('#EXTINF:1.000,', `${i}.m4s`);
    return [...lines, ''].join('\n');
  };
}
// A page that loads `playlist` every second, as a player would.
export const streamPage = (title, playlist) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body><script>
const load = () => fetch('${playlist}', { cache: 'no-store' }).catch(() => {}); load(); setInterval(load, 1000);
</script></body>`;

/** The server: `routes` (path -> () => { body, type }), each path asked for added to `fetched`. */
export function streamServer(routes, fetched) {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const address = request.url.split('?')[0];
      fetched.add(address);
      const route = routes.get(address);
      if (!route) { response.writeHead(404); return response.end(); }
      const { body, type } = route();
      response.writeHead(200, { 'content-type': type, 'content-length': body.length, 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      response.end(body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
/** A fragmented MP4's pieces served under `folder`: init.mp4, then 0.m4s, 1.m4s… (each through `transform`). */
export function serveParts(routes, folder, { init, segments }, transform = (segment) => segment) {
  routes.set(`/${folder}/init.mp4`, () => ({ body: init, type: 'video/mp4' }));
  segments.forEach((segment, i) => { const body = transform(segment); routes.set(`/${folder}/${i}.m4s`, () => ({ body, type: 'video/iso.segment' })); });
}
