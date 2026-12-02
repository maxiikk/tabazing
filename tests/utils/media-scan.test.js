// utils/media-scan.js: the functions run in pages (here in jsdom's page).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { scanPageMedia, mediaSearchHook, mediaRecorderAction } from '../../utils/media-scan.js';
import { MEDIA_URL_PATTERN } from '../../utils/media-files.js';

afterEach(() => { document.head.innerHTML = ''; document.body.innerHTML = ''; delete window.ytInitialPlayerResponse; });
const byUrl = (result) => Object.fromEntries(result.items.map((item) => [item.url, item]));

describe('scanPageMedia', () => {
  it('finds media elements, their sources and tracks, pictures, links, cards, JSON-LD and URLs in scripts', () => {
    document.head.innerHTML = `
      <meta property="og:image" content="https://cdn.test/card.jpg">
      <meta property="og:video" content="https://cdn.test/card.mp4">
      <script type="application/ld+json">{"@type":"VideoObject","name":"Talk","contentUrl":"https://cdn.test/talk.mp4","duration":"PT1M30S","thumbnailUrl":["https://cdn.test/talk.jpg"]}</script>
      <script>var config = {"hls":"https:\\/\\/cdn.test\\/live\\/index.m3u8?token=1"};</script>`;
    document.body.innerHTML = `
      <video poster="/poster.jpg"><source src="/clip.webm" type="video/webm"><track src="/en.vtt" label="English"></video>
      <img src="/small.jpg" srcset="/small.jpg 300w, /large.jpg 1200w" alt="A cat">
      <img data-src="/lazy.png">
      <a href="/song.mp3">Song</a>
      <div style="background-image: url('/wall.webp')"></div>`;
    const result = scanPageMedia(MEDIA_URL_PATTERN);
    const found = byUrl(result);
    const base = location.origin;
    expect(result.image).toBe('https://cdn.test/card.jpg');
    expect(found[`${base}/clip.webm`]).toMatchObject({ kind: 'video', mime: 'video/webm', thumbnail: `${base}/poster.jpg` });
    expect(found[`${base}/en.vtt`]).toMatchObject({ kind: 'subtitle', name: 'English' });
    expect(found[`${base}/large.jpg`]).toMatchObject({ kind: 'image', name: 'A cat' });
    expect(found[`${base}/lazy.png`].kind).toBe('image');
    expect(found[`${base}/song.mp3`].name).toBe('Song');
    expect(found[`${base}/wall.webp`].kind).toBe('image');
    expect(found['https://cdn.test/card.mp4']).toBeDefined();
    expect(found['https://cdn.test/talk.mp4']).toMatchObject({ duration: 90, name: 'Talk', thumbnail: 'https://cdn.test/talk.jpg' });
    expect(found['https://cdn.test/live/index.m3u8?token=1']).toBeDefined();
  });

  it('an empty source (src="", which reads as the page’s own address) is not the page as a video', () => {
    document.body.innerHTML = '<video><source src="" type="video/mp4"></video><video src=""></video>';
    expect(scanPageMedia(MEDIA_URL_PATTERN).items.map((item) => item.url)).not.toContain(location.href.split('#')[0]);
  });

  it('reads YouTube\'s player response for the formats with an address, and its stream manifests', () => {
    window.ytInitialPlayerResponse = {
      videoDetails: { videoId: 'abcdefghijk', title: 'Clip', lengthSeconds: '61', thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/1.jpg' }] } },
      streamingData: {
        formats: [{ url: 'https://r1.googlevideo.com/videoplayback?itag=18', mimeType: 'video/mp4; codecs="avc1"', contentLength: '5000', approxDurationMs: '61000', width: 640, height: 360, qualityLabel: '360p' }],
        adaptiveFormats: [{ signatureCipher: 's=x&url=y', mimeType: 'video/mp4' }, { url: 'https://r1.googlevideo.com/videoplayback?itag=140', mimeType: 'audio/mp4', averageBitrate: 128000 }],
        hlsManifestUrl: 'https://manifest.googlevideo.com/hls.m3u8',
      },
    };
    const found = byUrl(scanPageMedia(MEDIA_URL_PATTERN));
    expect(found['https://r1.googlevideo.com/videoplayback?itag=18']).toMatchObject({ kind: 'video', size: 5000, duration: 61, height: 360, quality: '360p', title: 'Clip', thumbnail: 'https://i.ytimg.com/1.jpg' });
    expect(found['https://r1.googlevideo.com/videoplayback?itag=140']).toMatchObject({ kind: 'audio', audioOnly: true, bitrate: 128 });
    expect(found['https://manifest.googlevideo.com/hls.m3u8']).toMatchObject({ kind: 'video', duration: 61 });
  });
});

describe('mediaSearchHook', () => {
  it('reports media URLs in what the page parses and fetches, and a playlist by its own address', async () => {
    vi.useFakeTimers();
    const reports = [];
    const listener = (event) => reports.push(JSON.parse(event.detail));
    document.addEventListener('tabazing:found', listener);
    const realFetch = window.fetch, realParse = JSON.parse, realAtob = window.atob, realOpen = XMLHttpRequest.prototype.open;
    window.fetch = vi.fn(async () => { const answer = new Response('#EXTM3U\n#EXTINF:4,\na.ts\n'); Object.defineProperty(answer, 'url', { value: 'https://cdn.test/play/abc' }); answer.clone = () => answer; return answer; });
    try {
      mediaSearchHook({ urlPattern: MEDIA_URL_PATTERN });
      JSON.parse('{"src":"https://cdn.test/hidden/movie.mp4?sig=1"}');
      await window.fetch('https://cdn.test/play/abc');
      await vi.advanceTimersByTimeAsync(10);
      await vi.advanceTimersByTimeAsync(500);
      expect(reports).toEqual([{ urls: ['https://cdn.test/hidden/movie.mp4?sig=1'], streams: { 'https://cdn.test/play/abc': 'hls' } }]);
      expect(mediaRecorderAction('stop')).toBe(true);
    } finally {
      document.removeEventListener('tabazing:found', listener);
      window.fetch = realFetch;
      JSON.parse = realParse;
      delete window[Symbol.for('tabazing.search')];
      vi.useRealTimers();
    }
  });
});
