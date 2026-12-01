import { describe, it, expect, beforeEach, vi } from 'vitest';
import { siteItem, pickSiteItem, siteTargets, resolveSite, forgetSites, MUSIC_PAGE } from '../../utils/media-sites.js';

beforeEach(() => forgetSites());

const ROW = { key: 'site:1', url: 'https://cdn.example/a.mp4', kind: 'video', format: 'mp4', provider: 'site' };

describe('siteItem', () => {
  it('keeps what a row may have, checked, and nothing else', () => {
    const row = siteItem({
      ...ROW, title: 'A', size: 5, duration: -3, height: 'tall', thumbnail: 'javascript:alert(1)', live: 'yes', videoOnly: true, extra: 'dropped',
      audio: { url: 'https://cdn.example/a.m4a', format: 'm4a', size: 2 }, headers: { Referer: 'https://site.example/', Cookie: 'no' },
      tags: { title: 'A', artist: 'B', cover: 'https://cdn.example/c.jpg', lyrics: 'no' }, resolve: { provider: 'youtube', id: 'abcdefghijk', music: true },
      playlist: { title: 'P', index: 3 }, variants: [{ url: 'https://cdn.example/1.mp4', format: 'mp4', height: 1080 }, { url: 'ftp://x', format: 'MP4!', height: 720 }],
    });
    expect(row).toEqual({
      ...ROW, title: 'A', duration: 0, size: 5, height: 0, width: 0, bitrate: 0, videoOnly: true,
      audio: { url: 'https://cdn.example/a.m4a', format: 'm4a', size: 2 }, headers: { Referer: 'https://site.example/' },
      tags: { title: 'A', artist: 'B', cover: 'https://cdn.example/c.jpg' }, resolve: { provider: 'youtube', id: 'abcdefghijk', music: true },
      playlist: { title: 'P', index: 3 }, variants: [{ url: 'https://cdn.example/1.mp4', format: 'mp4', height: 1080, width: 0, bandwidth: 0, size: 0 }, { height: 720, width: 0, bandwidth: 0, size: 0 }],
      sources: ['playlist'],
    });
  });

  it('nothing without an address, a format, a key or a known kind; a bad resolve is dropped', () => {
    for (const broken of [{ ...ROW, url: 'file:///a' }, { ...ROW, format: '' }, { ...ROW, key: '' }, { ...ROW, kind: 'game' }, null, 'row']) expect(siteItem(broken)).toBe(null);
    expect(siteItem({ ...ROW, resolve: { provider: 'you tube', id: 'x' } }).resolve).toBeUndefined();
  });

  it('a song only named links to its search on YouTube Music, found when downloaded', () => {
    const row = siteItem({ key: 'match:spotify:1', kind: 'audio', format: 'm4a', match: { title: 'Halo', artists: ['Beyoncé', 7], duration: 225 } });
    expect(row).toMatchObject({ url: 'https://music.youtube.com/search?q=Beyonc%C3%A9%20-%20Halo', match: { title: 'Halo', artists: ['Beyoncé'], album: '', duration: 225 }, sources: ['site'] });
  });
});

describe('pickSiteItem', () => {
  const rows = [
    { kind: 'video', height: 2160, size: 9, format: 'webm' }, { kind: 'video', height: 1080, size: 5, format: 'mp4' }, { kind: 'video', height: 720, size: 3, format: 'mp4' },
    { kind: 'audio', bitrate: 128, format: 'weba' }, { kind: 'audio', bitrate: 128, format: 'm4a' }, { kind: 'video', height: 4320, live: true },
  ];
  it('the best, the highest not above a height, the lowest when none is that low, or the best sound', () => {
    expect(pickSiteItem(rows).height).toBe(2160);
    expect(pickSiteItem(rows, { quality: '1440' }).height).toBe(1080);
    expect(pickSiteItem(rows, { quality: '360' }).height).toBe(720);
    expect(pickSiteItem(rows, { quality: 'audio' }).format).toBe('m4a');
    expect(pickSiteItem([])).toBe(null);
  });
});

describe('siteTargets', () => {
  it('the page’s video, its frames’ embeds, its playlist (not a mix)', () => {
    const youtube = (pageUrl, frameUrls) => siteTargets({ pageUrl, frameUrls }).filter(({ site }) => site.provider === 'youtube').map(({ target }) => target);
    expect(youtube('https://www.youtube.com/watch?v=abcdefghijk&list=PLcats12345', ['https://www.youtube.com/embed/zyxwvutsrqp', 'https://www.youtube.com/embed/abcdefghijk'])).toEqual([
      { provider: 'youtube', id: 'abcdefghijk', music: false }, { provider: 'youtube', id: 'zyxwvutsrqp', music: false }, { provider: 'youtube', list: 'PLcats12345', music: false },
    ]);
    expect(youtube('https://www.youtube.com/watch?v=abcdefghijk&list=RDabcdefghijk', [])).toHaveLength(1);
    expect(youtube('https://music.youtube.com/watch?v=abcdefghijk', [])).toEqual([{ provider: 'youtube', id: 'abcdefghijk', music: true }]);
  });

  it('a YouTube video a page’s player (Plyr, Vidstack) names before it embeds it', () => {
    const hints = [{ provider: 'embed', url: 'https://www.youtube.com/embed/zyxwvutsrqp' }, { provider: 'embed' }, { provider: 'jwplayer', id: 'abcdefgh' }];
    const found = siteTargets({ pageUrl: 'https://example.com/post', frameUrls: [], hints }).filter(({ site }) => site.provider === 'youtube').map(({ target }) => target);
    expect(found).toEqual([{ provider: 'youtube', id: 'zyxwvutsrqp', music: false }]);
  });

  it('music services open on Audio', () => {
    expect(['https://open.spotify.com/track/1', 'https://www.deezer.com/track/1', 'https://artist.bandcamp.com/album/x', 'https://soundcloud.com/a/b'].every((url) => MUSIC_PAGE.test(url))).toBe(true);
    expect(MUSIC_PAGE.test('https://www.youtube.com/watch?v=x')).toBe(false);
  });
});

describe('resolveSite', () => {
  const site = (answer) => ({ provider: 'test', resolveTarget: vi.fn(async () => answer()) });

  it('checks the rows, keeps the answer a few minutes', async () => {
    const test = site(() => ({ items: [ROW, { key: 'bad' }], protected: 'no' }));
    const first = await resolveSite({ site: test, target: { id: 1 } }, {});
    expect(first).toEqual({ items: [expect.objectContaining({ key: 'site:1', sources: ['site'] })], protected: false });
    await resolveSite({ site: test, target: { id: 1 } }, {});
    expect(test.resolveTarget).toHaveBeenCalledTimes(1);
    await resolveSite({ site: test, target: { id: 2 } }, {});
    expect(test.resolveTarget).toHaveBeenCalledTimes(2);
  });

  it('a failure or an empty answer is asked again next time; never throws', async () => {
    const failing = site(() => { throw new Error('down'); });
    expect(await resolveSite({ site: failing, target: {} }, {})).toEqual({ items: [], protected: false });
    await resolveSite({ site: failing, target: {} }, {});
    expect(failing.resolveTarget).toHaveBeenCalledTimes(2);
    const locked = site(() => ({ items: [], protected: true }));
    expect(await resolveSite({ site: locked, target: {} }, {})).toEqual({ items: [], protected: true });
    await resolveSite({ site: locked, target: {} }, {});
    expect(locked.resolveTarget).toHaveBeenCalledTimes(1); // (a protected one is known: not asked again)
  });
});
