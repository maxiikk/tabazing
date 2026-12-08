import { describe, it, expect } from 'vitest';
import {
  classify, sizeFromHeaders, dispositionName, wholeFileUrl, googleVideo, mediaUrlsIn, safeFileName, safeFolder, mediaName, extensionFor,
  fillPattern, mergeMedia, filterMedia, sortMedia, countKinds, mediaKey, qualityOf, canConvert, bestMedia, bestOfEach, playlistText, csvText, blobOfDataUrl, zipName,
} from '../../utils/media-files.js';

describe('classify', () => {
  it('goes by the content type first, then by the extension when the type says nothing', () => {
    expect(classify({ url: 'https://a.com/x', mime: 'video/mp4' })).toEqual({ kind: 'video', format: 'mp4' });
    expect(classify({ url: 'https://a.com/song.mp3?x=1', mime: 'application/octet-stream' })).toEqual({ kind: 'audio', format: 'mp3' });
    expect(classify({ url: 'https://a.com/live/index.m3u8', mime: 'text/plain' })).toEqual({ kind: 'video', format: 'hls' });
    expect(classify({ url: 'https://a.com/x', mime: 'application/dash+xml' })).toEqual({ kind: 'video', format: 'dash' });
    expect(classify({ url: 'https://a.com/sub.vtt', mime: '' })).toEqual({ kind: 'subtitle', format: 'vtt' });
    expect(classify({ url: 'https://a.com/photo', mime: 'image/jpeg' })).toEqual({ kind: 'image', format: 'jpg' });
  });

  it('is not media for pages and scripts, even with a media extension', () => {
    expect(classify({ url: 'https://a.com/page.mp4', mime: 'text/html' })).toBeNull();
    expect(classify({ url: 'https://a.com/app.js', mime: 'application/javascript' })).toBeNull();
  });

  it('leaves out the parts of a stream, but keeps a part read in ranges (a whole file)', () => {
    expect(classify({ url: 'https://a.com/seg1.ts', mime: 'video/mp2t' })).toBeNull();
    expect(classify({ url: 'https://a.com/v/chunk-12.m4s', mime: 'video/iso.segment' })).toBeNull();
    expect(classify({ url: 'https://a.com/v/seg-3-v1.mp4', mime: 'video/mp4' })).toBeNull();
    expect(classify({ url: 'https://a.com/v/seg-3-v1.mp4', mime: 'video/mp4', size: 50e6 })).toEqual({ kind: 'video', format: 'mp4' });
    expect(classify({ url: 'https://a.com/30080.m4s', mime: 'video/mp4', status: 206 })).toEqual({ kind: 'video', format: 'mp4' });
  });
});

describe('sizes and names from headers', () => {
  it('takes Content-Range\'s total before Content-Length', () => {
    expect(sizeFromHeaders([{ name: 'Content-Length', value: '100' }, { name: 'Content-Range', value: 'bytes 0-99/5000' }])).toBe(5000);
    expect(sizeFromHeaders([{ name: 'content-length', value: '100' }])).toBe(100);
    expect(sizeFromHeaders(new Headers({ 'content-range': 'bytes 0-0/*' }))).toBe(0);
  });

  it('reads both forms of Content-Disposition', () => {
    expect(dispositionName('attachment; filename="My clip.mp4"')).toBe('My clip.mp4');
    expect(dispositionName("attachment; filename=x.mp4; filename*=UTF-8''%CE%B3%CE%B1%CF%84%CE%B1.mp4")).toBe('γατα.mp4');
    expect(dispositionName('inline')).toBe('');
  });

  it('drops the range a player reads from the URL', () => {
    expect(wholeFileUrl('https://video.fbcdn.net/v.mp4?oh=1&bytestart=0&byteend=999#t=3')).toBe('https://video.fbcdn.net/v.mp4?oh=1');
  });
});

describe('googleVideo', () => {
  const url = 'https://rr1---sn-x.googlevideo.com/videoplayback?expire=1&id=o-ABC&itag=137&mime=video%2Fmp4&clen=123456&dur=212.5&range=0-9999&rn=3';
  it('reads a YouTube file: its format, size, length and quality, without the range', () => {
    expect(googleVideo(url)).toMatchObject({ key: 'youtube:o-ABC:137', itag: 137, size: 123456, duration: 212.5, format: 'mp4', height: 1080, videoOnly: true, audioOnly: false });
    expect(googleVideo(url).url).not.toMatch(/range=|rn=/);
  });

  it('knows audio formats, and skips what can\'t be a file', () => {
    expect(googleVideo('https://r.googlevideo.com/videoplayback?itag=251&mime=audio%2Fwebm&id=x')).toMatchObject({ audioOnly: true, format: 'weba', bitrate: 160 });
    expect(googleVideo('https://r.googlevideo.com/videoplayback?sabr=1&itag=1')).toEqual({ skip: true });
    expect(googleVideo('https://example.com/videoplayback?itag=18')).toBeNull();
  });

  it('is one item per video and format, whatever range is asked', () => {
    expect(mediaKey(url)).toBe(mediaKey(url.replace('range=0-9999', 'range=10000-19999')));
  });
});

describe('mediaUrlsIn', () => {
  it('finds media URLs in scripts and JSON, escaped or not', () => {
    const text = 'var p={"hls":"https:\\/\\/cdn.a.com\\/v\\/master.m3u8?t=1","mp4":"https:\\u002F\\u002Fcdn.a.com\\u002Fclip.mp4"}; x("https://a.com/no.html")';
    expect(mediaUrlsIn(text)).toEqual(['https://cdn.a.com/v/master.m3u8?t=1', 'https://cdn.a.com/clip.mp4']);
  });
});

describe('names', () => {
  it('makes a name every system takes', () => {
    expect(safeFileName(' a/b:c*?"<>|.  ')).toBe('a b c');
    expect(safeFileName('CON')).toBe('CON_');
    expect(safeFileName('x'.repeat(300))).toHaveLength(120);
    expect(safeFolder('../Videos//Cats/./')).toBe('Videos/Cats');
  });

  it('names a file by its URL, or by the page when the URL says nothing', () => {
    expect(mediaName({ url: 'https://a.com/files/Holiday%20trip.mp4', title: 'Page' })).toBe('Holiday trip');
    expect(mediaName({ url: 'https://a.com/hls/master.m3u8', title: 'Cats: the movie' })).toBe('Cats the movie');
    expect(mediaName({ url: 'https://x.googlevideo.com/videoplayback?itag=1', title: 'Song' })).toBe('Song');
    expect(mediaName({ url: 'https://a.com/d', disposition: 'attachment; filename="Report.mp3"' })).toBe('Report');
    expect(mediaName({ url: 'https://a.com/0f3a9c1e2b7d4a5c8e6f1a2b3c4d5e6f.mp4', title: 'Video page' })).toBe('Video page');
  });

  it('fills a name pattern, keeping unknown tokens as written', () => {
    expect(fillPattern('{index} - {site} - {name} {quality} {nope}', { index: 2, site: 'a.com', name: 'Cats', quality: '720p' })).toBe('2 - a.com - Cats 720p {nope}');
  });

  it('saves a stream as an mp4 until its parts say otherwise', () => {
    expect(extensionFor({ format: 'hls', kind: 'video' })).toBe('mp4');
    expect(extensionFor({ format: 'hls', kind: 'video', extension: 'ts' })).toBe('ts');
    expect(extensionFor({ format: 'webm', kind: 'video' })).toBe('webm');
  });

  it('says a quality', () => {
    expect(qualityOf({ height: 720 })).toBe('720p');
    expect(qualityOf({ kind: 'audio', bitrate: 128 })).toBe('128 kbps');
    expect(qualityOf({})).toBe('');
  });
});

describe('mergeMedia', () => {
  it('keeps what either find knows', () => {
    const merged = mergeMedia(
      { url: 'u', name: 'a', size: 0, sources: ['network'], found: 5 },
      { url: 'u', name: 'b', size: 10, duration: 4, thumbnail: 't', sources: ['page'], found: 3, videoOnly: true },
    );
    expect(merged).toMatchObject({ name: 'a', size: 10, duration: 4, thumbnail: 't', sources: ['network', 'page'], found: 3, videoOnly: true });
  });

  it('a real size replaces an estimate', () => {
    expect(mergeMedia({ size: 900, estimated: true }, { size: 500 })).toMatchObject({ size: 500, estimated: false });
  });
});

describe('the list', () => {
  const items = [
    { name: 'b clip', kind: 'video', format: 'mp4', size: 100, duration: 30, height: 720, url: 'https://a.com/1', sources: ['network'] },
    { name: 'A song', kind: 'audio', format: 'mp3', size: 0, duration: 200, url: 'https://b.com/2', sources: ['page'] },
    { name: 'c clip 10', kind: 'video', format: 'hls', size: 500, duration: 0, height: 1080, url: 'https://a.com/3', sources: ['page'] },
    { name: 'c clip 9', kind: 'video', format: 'webm', size: 0, duration: 10, height: 360, url: 'https://a.com/4', sources: ['deep'] },
  ];
  const names = (list) => list.map((item) => item.name);

  it('sorts by size, name and length either way, the unknown last', () => {
    expect(names(sortMedia(items, 'size-desc'))).toEqual(['c clip 10', 'b clip', 'A song', 'c clip 9']);
    expect(names(sortMedia(items, 'size-asc'))).toEqual(['b clip', 'c clip 10', 'A song', 'c clip 9']);
    expect(names(sortMedia(items, 'name-asc'))).toEqual(['A song', 'b clip', 'c clip 9', 'c clip 10']);
    expect(names(sortMedia(items, 'name-desc'))).toEqual(['c clip 10', 'c clip 9', 'b clip', 'A song']);
    expect(names(sortMedia(items, 'duration-desc'))).toEqual(['A song', 'b clip', 'c clip 9', 'c clip 10']);
    expect(names(sortMedia(items, 'duration-asc'))).toEqual(['c clip 9', 'b clip', 'A song', 'c clip 10']);
  });

  it('filters by kind, words, format, size, height and where it was found', () => {
    expect(names(filterMedia(items, { kinds: new Set(['video']) }))).toEqual(['b clip', 'c clip 10', 'c clip 9']);
    expect(names(filterMedia(items, { query: 'CLIP b.com' }))).toEqual([]);
    expect(names(filterMedia(items, { query: 'clip a.com hls' }))).toEqual(['c clip 10']);
    expect(names(filterMedia(items, { formats: new Set(['mp4', 'mp3']) }))).toEqual(['b clip', 'A song']);
    expect(names(filterMedia(items, { minSize: 200 }))).toEqual(['c clip 10']);
    expect(names(filterMedia(items, { minHeight: 720 }))).toEqual(['b clip', 'A song', 'c clip 10']);
    expect(names(filterMedia(items, { sources: new Set(['deep']) }))).toEqual(['c clip 9']);
  });

  it('counts each kind', () => {
    expect(countKinds(items)).toEqual({ video: 3, audio: 1, image: 0, subtitle: 0 });
  });

  it('filters by length (what plays), site and what was downloaded', () => {
    const more = [...items, { name: 'pic', kind: 'image', format: 'png', url: 'https://a.com/5', provider: 'vimeo', downloaded: true }];
    expect(names(filterMedia(more, { minDuration: 30 }))).toEqual(['b clip', 'A song', 'pic']);
    expect(names(filterMedia(more, { providers: new Set(['vimeo']) }))).toEqual(['pic']);
    expect(names(filterMedia(more, { hideDownloaded: true }))).toEqual(names(items));
  });

  it('filters the page’s links by what they are and whether they are on its site', () => {
    const links = [
      { name: 'home', kind: 'link', type: 'page', url: 'https://a.com/', external: false },
      { name: 'paper', kind: 'link', type: 'document', url: 'https://b.com/p.pdf', external: true },
      { name: 'about', kind: 'link', type: 'page', url: 'https://c.com/about', external: true },
    ];
    expect(names(filterMedia(links, { types: new Set(['page']) }))).toEqual(['home', 'about']);
    expect(names(filterMedia(links, { place: 'same' }))).toEqual(['home']);
    expect(names(filterMedia(links, { place: 'other', types: new Set(['page']) }))).toEqual(['about']);
  });
});

describe('a ZIP’s name and a data: URL’s bytes', () => {
  const when = new Date(2025, 2, 7);
  const read = (blob, how) => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader[how](blob); }); // (jsdom’s Blob has no text())
  it('names a ZIP after the page’s site, its title (unless it is the site’s name) and the day', () => {
    expect(zipName({ url: 'https://www.example.com/a', title: 'Holiday photos' }, when)).toBe('example.com - Holiday photos - 2025-03-07');
    expect(zipName({ url: 'https://example.com/', title: 'Example' }, when)).toBe('example.com - 2025-03-07');
    expect(zipName({ url: 'file:///C:/x.html', title: 'a/b: c?' }, when)).not.toMatch(/[\\/:?]/);
    expect(zipName({}, when)).toBe('2025-03-07');
  });
  it('reads a data: URL as a Blob of its type, percent-encoded or base64 (a page may not fetch one)', async () => {
    const svg = blobOfDataUrl('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E');
    expect(svg.type).toBe('image/svg+xml');
    expect(await read(svg, 'readAsText')).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const png = blobOfDataUrl('data:image/png;base64,iVBORw0KGgo=');
    expect(png.type).toBe('image/png');
    expect([...new Uint8Array(await read(png, 'readAsArrayBuffer'))]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(blobOfDataUrl('https://a.com/x.png')).toBe(null);
  });
});

describe('the best', () => {
  const row = (key, more) => ({ key, name: key, url: 'https://a.com/' + key, ...more });
  const sd = row('youtube:x:360', { kind: 'video', provider: 'youtube', height: 360, size: 9 });
  const hd = row('youtube:x:1080', { kind: 'video', provider: 'youtube', height: 1080, videoOnly: true, size: 50 });
  const hdSound = row('youtube:x:720', { kind: 'video', provider: 'youtube', height: 720, size: 30 });
  const low = row('youtube:x:a1', { kind: 'audio', provider: 'youtube', bitrate: 64 });
  const high = row('youtube:x:a2', { kind: 'audio', provider: 'youtube', bitrate: 160 });
  const other = row('youtube:y:360', { kind: 'video', provider: 'youtube', height: 360 });
  const caption = row('youtube:x:en', { kind: 'subtitle', provider: 'youtube' });
  const loose = row('page:1', { kind: 'video', height: 240 });

  it('bestMedia: a video with its sound first, then the tallest; never a recorded stream or a protected one', () => {
    expect(bestMedia([sd, hd, hdSound], 'video')).toBe(hdSound);
    expect(bestMedia([sd, { ...hd, audio: true }], 'video').key).toBe(hd.key);
    expect(bestMedia([low, high], 'audio')).toBe(high);
    expect(bestMedia([sd, row('live', { kind: 'video', height: 2160, live: true })], 'video')).toBe(sd);
    expect(bestMedia([row('m', { kind: 'video', format: 'mse', height: 2160 }), row('p', { kind: 'video', protected: true, height: 2160 })], 'video')).toBe(null);
  });

  it('bestOfEach: each site’s video keeps its best video and best sound; subtitles and what no site gave stay', () => {
    expect([...bestOfEach([sd, hd, hdSound, low, high, other, caption, loose])].map((item) => item.key).sort())
      .toEqual(['page:1', 'youtube:x:720', 'youtube:x:a2', 'youtube:x:en', 'youtube:y:360']);
    expect(filterMedia([sd, hdSound, loose], { bestOnly: true })).toEqual([hdSound, loose]);
  });
});

describe('the list, saved', () => {
  const list = [
    { name: 'Clip\none', kind: 'video', format: 'mp4', quality: '720p', duration: 61.4, size: 2048, url: 'https://a.com/1.mp4' },
    { name: '=HYPERLINK("x")', kind: 'audio', format: 'mp3', url: 'https://a.com/2.mp3' },
    { name: 'blob', kind: 'video', format: 'mse', url: 'blob:https://a.com/3' },
  ];

  it('playlistText: an M3U of what has a web address, a line per name', () => {
    expect(playlistText(list)).toBe('#EXTM3U\n#EXTINF:61,Clip one\nhttps://a.com/1.mp4\n#EXTINF:-1,=HYPERLINK("x")\nhttps://a.com/2.mp3\n');
  });

  it('csvText: quoted cells, CRLF lines, a formula kept as text', () => {
    expect(csvText(list)).toBe([
      '"name","kind","format","quality","duration","size","url"',
      '"Clip one","video","mp4","720p","61","2048","https://a.com/1.mp4"',
      '"\'=HYPERLINK(""x"")","audio","mp3","","","","https://a.com/2.mp3"',
    ].join('\r\n') + '\r\n');
  });
});

describe('canConvert', () => {
  it('offers another container for a video, and its sound in audio formats', () => {
    expect(canConvert('mov', 'mp4', 'video')).toBe(true);
    expect(canConvert('mp4', 'mkv', 'video')).toBe(true);
    expect(canConvert('webm', 'mp3', 'video')).toBe(true);
    expect(canConvert('MP4', 'mov')).toBe(true);
  });

  it('takes HLS (.ts or fMP4) and DASH downloads', () => {
    for (const from of ['ts', 'hls', 'dash']) {
      expect(canConvert(from, 'mp4', 'video')).toBe(true);
      expect(canConvert(from, 'm4a', 'video')).toBe(true);
    }
  });

  it('no video format for a file without a picture', () => {
    expect(canConvert('mp3', 'mp4')).toBe(false);
    expect(canConvert('m4a', 'webm')).toBe(false);
    expect(canConvert('mp4', 'mov', 'audio')).toBe(false);
    expect(canConvert('hls', 'mp4', 'audio')).toBe(false);
    expect(canConvert('mp3', 'm4a')).toBe(true);
    expect(canConvert('hls', 'mp3', 'audio')).toBe(true);
  });

  it('not to its own format, to one it doesn’t write, or from one it doesn’t know', () => {
    expect(canConvert('mp4', 'mp4', 'video')).toBe(false);
    expect(canConvert('mp3', 'mp3')).toBe(false);
    expect(canConvert('mp4', 'avi', 'video')).toBe(false);
    expect(canConvert('wav', 'flac')).toBe(false);
    expect(canConvert('exe', 'mp4')).toBe(false);
    expect(canConvert(undefined, 'mp3')).toBe(false);
  });
});
