import { describe, it, expect } from 'vitest';
import {
  archiveFormat, linkType, siteDomain, collectLinks, archiveFromProbe, svgDataUrl, collectSvgs, largestSize, manifestIcons, discoverIcons, LINKS_MAX,
} from '../../utils/page-resources.js';

describe('what a link is', () => {
  it('finds an archive by its extension, the name it is downloaded as, its Content-Disposition or its type', () => {
    expect(archiveFormat({ url: 'https://a.com/files/tool-1.2.tar.gz?x=1' })).toBe('gz');
    expect(archiveFormat({ url: 'https://a.com/setup.7z' })).toBe('7z');
    expect(archiveFormat({ url: 'https://a.com/get?id=4', name: 'backup.zip' })).toBe('zip');
    expect(archiveFormat({ url: 'https://a.com/get?id=4', disposition: 'attachment; filename="disk.iso"' })).toBe('iso');
    expect(archiveFormat({ url: 'https://a.com/get?id=4', mime: 'application/x-7z-compressed; charset=binary' })).toBe('7z');
    expect(archiveFormat({ url: 'https://a.com/app.apk' })).toBe('apk');
    expect(archiveFormat({ url: 'https://a.com/report.pdf' })).toBe('');
    expect(archiveFormat({ url: 'https://a.com/zip/' })).toBe('');
  });
  it('guesses the type of the rest from the extension or the type attribute', () => {
    expect(linkType({ url: 'https://a.com/' })).toBe('page');
    expect(linkType({ url: 'https://a.com/about.html' })).toBe('page');
    expect(linkType({ url: 'https://a.com/paper.PDF' })).toBe('document');
    expect(linkType({ url: 'https://a.com/clip.mp4' })).toBe('video');
    expect(linkType({ url: 'https://a.com/x', mime: 'audio/mpeg' })).toBe('audio');
    expect(linkType({ url: 'https://a.com/setup.exe' })).toBe('program');
    expect(linkType({ url: 'https://a.com/feed.xml' })).toBe('data');
    expect(linkType({ url: 'https://a.com/pack.rar' })).toBe('archive');
    expect(linkType({ url: 'https://a.com/thing.qqq' })).toBe('other');
  });
  it('names a site by its last two names (three after a short second-level one)', () => {
    expect(siteDomain('https://www.news.example.com/a')).toBe('example.com');
    expect(siteDomain('https://shop.example.co.uk/')).toBe('example.co.uk');
    expect(siteDomain('http://localhost:8080/')).toBe('');
  });
});

describe('the Links and Archives rows', () => {
  const page = 'https://www.example.com/downloads';
  const frames = [
    { links: [
      { url: 'https://www.example.com/a#top', text: '' },
      { url: 'https://www.example.com/a#bottom', text: '  Page   A ' },
      { url: 'https://cdn.example.com/tool.zip', text: 'Get the tool' },
      { url: 'https://other.org/paper.pdf', text: 'Paper' },
      { url: 'https://other.org/get?id=1', text: 'Mystery', download: 'pack.7z' },
    ] },
    { links: [{ url: 'https://www.example.com/a', text: 'Again' }, { url: 'javascript:void(0)', text: 'no' }, { url: 'mailto:x@y.z', text: 'no' }, null, { url: 42 }] },
  ];
  const items = collectLinks(frames, page);
  const links = items.filter((item) => item.kind === 'link');
  const archives = items.filter((item) => item.kind === 'archive');

  it('lists each address once (its #fragment aside), with its first text and how often it was found; only web addresses', () => {
    expect(links.map((item) => item.url)).toEqual(['https://www.example.com/a', 'https://cdn.example.com/tool.zip', 'https://other.org/paper.pdf', 'https://other.org/get?id=1']);
    expect(links[0]).toMatchObject({ key: 'link:https://www.example.com/a', text: 'Page A', count: 3, type: 'page', format: 'html', host: 'www.example.com', external: false });
  });
  it('says which are on another site (a subdomain of the page’s is the same site), and what each is', () => {
    expect(links.map((item) => [item.type, item.external])).toEqual([['page', false], ['archive', false], ['document', true], ['archive', true]]);
    expect(links[2]).toMatchObject({ format: 'pdf', name: expect.any(String) });
  });
  it('makes an Archives row of every link to an archive, by its extension or the name it is downloaded as', () => {
    expect(archives.map((item) => [item.key, item.format])).toEqual([['archive:https://cdn.example.com/tool.zip', 'zip'], ['archive:https://other.org/get?id=1', '7z']]);
    expect(archives[1].name).toBe('pack');
  });
  it('keeps at most LINKS_MAX addresses (a page with endless links stays quick)', () => {
    const many = Array.from({ length: LINKS_MAX + 50 }, (_, i) => ({ url: `https://a.com/${i}`, text: String(i) }));
    expect(collectLinks([{ links: many }], 'https://a.com/').length).toBe(LINKS_MAX);
  });
  it('makes an archive of a link its HEAD request says is one', () => {
    const [mystery] = collectLinks([{ links: [{ url: 'https://a.com/download?id=9', text: 'Get' }] }], 'https://a.com/');
    expect(archiveFromProbe(mystery, { mime: 'text/html' })).toBe(null);
    expect(archiveFromProbe(mystery, { mime: 'application/octet-stream', disposition: 'attachment; filename="build 2.tar.xz"', size: 2048 }))
      .toMatchObject({ key: 'archive:https://a.com/download?id=9', kind: 'archive', format: 'xz', name: 'build 2.tar', size: 2048 });
  });
});

describe('the SVGs rows', () => {
  it('makes a data: URL of markup, escaping only what a URL can’t hold', () => {
    const url = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><path fill="#f00" d="M0 0h1v1z"/></svg>');
    expect(url.startsWith('data:image/svg+xml,')).toBe(true);
    expect(url).toContain('%23f00');
    expect(decodeURIComponent(url.slice('data:image/svg+xml,'.length))).toBe('<svg xmlns="http://www.w3.org/2000/svg"><path fill="#f00" d="M0 0h1v1z"/></svg>');
  });
  it('lists inline SVGs as data: URLs and files by their address, each once, named after what they show', () => {
    const items = collectSvgs([{ svgs: [
      { source: 'inline', markup: '<svg width="24" height="24"><circle r="4"/></svg>', name: 'Search', width: 24, height: 24, count: 3 },
      { source: 'inline', markup: '<svg width="24" height="24"><circle r="4"/></svg>', name: 'Search again' },
      { source: 'inline', markup: '<div>not an svg</div>' },
      { source: 'image', url: 'https://a.com/img/logo.svg', width: 120, height: 40 },
      { source: 'css', url: 'https://a.com/bg.svg' },
      { source: 'object', url: 'javascript:alert(1)' },
    ] }], 'My page');
    expect(items.map((item) => [item.type, item.name, item.width, item.height])).toEqual([['inline', 'Search', 24, 24], ['image', 'logo', 120, 40], ['css', 'bg', 0, 0]]);
    expect(items[0]).toMatchObject({ kind: 'svg', format: 'svg', count: 3 });
    expect(items[0].url.startsWith('data:image/svg+xml,')).toBe(true);
  });
  it('names an unnamed inline SVG after the page', () => {
    const [item] = collectSvgs([{ svgs: [{ source: 'inline', markup: '<svg><rect/></svg>' }] }], 'Docs');
    expect(item.name).toBe('Docs 1');
  });
});

describe('the Icons rows', () => {
  it('reads sizes as the largest side, "any" as any size', () => {
    expect(largestSize('16x16 32x32 48x48')).toBe(48);
    expect(largestSize('any')).toBe(Infinity);
    expect(largestSize('')).toBe(0);
  });
  it('reads a web app manifest’s icons, their addresses made whole from the manifest’s', () => {
    const icons = manifestIcons({ icons: [{ src: 'icons/192.png', sizes: '192x192', type: 'image/png' }, { src: '/512.png', sizes: '512x512', purpose: 'maskable' }, { nope: 1 }, { src: 'javascript:x' }] }, 'https://a.com/app/manifest.json');
    expect(icons).toEqual([
      { url: 'https://a.com/app/icons/192.png', sizes: '192x192', type: 'image/png', purpose: '' },
      { url: 'https://a.com/512.png', sizes: '512x512', type: '', purpose: 'maskable' },
    ]);
    expect(manifestIcons(null, 'https://a.com/')).toEqual([]);
  });
  it('lists the favicons, Apple touch and mask icons, the manifest’s, tiles and social pictures; the largest marked', () => {
    const icons = discoverIcons({
      icons: [
        { url: 'https://a.com/favicon-32.png', rel: 'icon', sizes: '32x32', type: 'image/png' },
        { url: 'https://a.com/favicon-32.png', rel: 'icon', sizes: '32x32', type: 'image/png' },
        { url: 'https://a.com/apple.png', rel: 'apple-touch-icon' },
        { url: 'https://a.com/mask.svg', rel: 'mask-icon', color: '#5bbad5' },
      ],
      manifest: [{ url: 'https://a.com/512.png', sizes: '512x512', type: 'image/png' }],
      tiles: [{ url: 'https://a.com/tile.png', name: 'msapplication-square150x150logo' }],
      social: [{ url: 'https://a.com/share.jpg', name: 'og:image', width: 1200, height: 630 }],
      fallback: 'https://a.com/favicon.ico',
    }, 'https://www.a.com/');
    expect(icons.map((icon) => [icon.role, icon.format, icon.side])).toEqual([
      ['favicon', 'png', 32], ['apple', 'png', 180], ['mask', 'svg', 0], ['manifest', 'png', 512], ['tile', 'png', 150], ['social', 'jpg', 630],
    ]);
    expect(icons.filter((icon) => icon.largest).map((icon) => icon.url)).toEqual(['https://a.com/512.png']);
    expect(icons[2]).toMatchObject({ scalable: true, color: '#5bbad5' });
    expect(icons[0].name).toBe('a.com favicon 32x32');
  });
  it('falls back to /favicon.ico when the page names no favicon; an SVG one counts as the largest', () => {
    const icons = discoverIcons({ fallback: 'https://a.com/favicon.ico' }, 'https://a.com/');
    expect(icons).toMatchObject([{ role: 'favicon', format: 'ico', url: 'https://a.com/favicon.ico', largest: true }]);
    const scalable = discoverIcons({ icons: [{ url: 'https://a.com/i.png', rel: 'icon', sizes: '64x64' }, { url: 'https://a.com/i.svg', rel: 'icon', type: 'image/svg+xml', sizes: 'any' }] }, 'https://a.com/');
    expect(scalable.find((icon) => icon.largest).format).toBe('svg');
  });
});
