import { describe, it, expect, beforeEach } from 'vitest';
import { scanPageResources } from '../../utils/resource-scan.js';

// jsdom lays nothing out: an SVG is given a size to count as shown.
const shown = (element, width, height) => { element.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height }); };

describe('what a page holds, read in it', () => {
  beforeEach(() => {
    document.head.innerHTML = `
      <title>Fixture</title>
      <link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
      <link rel="apple-touch-icon-precomposed" href="/apple.png">
      <link rel="mask-icon" href="/mask.svg" color="#5bbad5">
      <link rel="manifest" href="/site.webmanifest">
      <link rel="stylesheet" href="/style.css">
      <meta property="og:image" content="/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
      <meta name="twitter:image" content="https://cdn.a.com/card.png">
      <meta name="msapplication-TileImage" content="/tile.png">`;
    document.body.innerHTML = `
      <svg style="display:none"><symbol id="star" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></symbol></svg>
      <a href="/files/pack.zip" download="pack.zip">Get <b>the</b>   pack</a>
      <a href="mailto:x@y.z">Mail</a>
      <a href="https://other.org/">
        <img alt="Other site">
      </a>
      <map><area href="/area" alt="Area"></map>
      <button data-download-url="/files/report.pdf">Report</button>
      <svg id="icon" aria-label="Star" width="24" height="24"><use href="#star"/></svg>
      <svg id="written" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><title>Written</title><use xlink:href="#star"/></svg>
      <img src="/logo.svg" alt="Logo">
      <img src="/photo.jpg" alt="Photo">
      <object data="/chart.svg" type="image/svg+xml"></object>`;
    shown(document.getElementById('icon'), 24, 24);
    shown(document.getElementById('written'), 10, 10);
  });

  it('reads every link and link-like data attribute, whole, with its text; only web addresses', () => {
    const found = scanPageResources();
    expect(found).toMatchObject({ url: location.href, title: 'Fixture', top: true, truncated: false });
    const origin = location.origin;
    expect(found.links.map((link) => [link.url, link.text])).toEqual([
      [`${origin}/files/pack.zip`, 'Get the pack'], ['https://other.org/', 'Other site'], [`${origin}/area`, 'Area'], [`${origin}/files/report.pdf`, 'Report'],
    ]);
    expect(found.links[0].download).toBe('pack.zip');
    expect(found.links[3].data).toBe(true);
  });

  it('serializes an inline SVG to stand alone: the symbol it uses copied in, its namespace and size; files by address', () => {
    const { svgs } = scanPageResources();
    const inline = svgs.find((svg) => svg.source === 'inline');
    expect(inline).toMatchObject({ name: 'Star', width: 24, height: 24, count: 1 });
    const parsed = new DOMParser().parseFromString(inline.markup, 'image/svg+xml');
    expect(parsed.querySelector('parsererror')).toBe(null);
    expect(parsed.documentElement.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg');
    expect(parsed.querySelector('defs > symbol#star path')).not.toBe(null);
    const written = svgs.find((svg) => svg.name === 'Written'); // (its namespaces written in the page: declared once)
    const writtenParsed = new DOMParser().parseFromString(written.markup, 'image/svg+xml');
    expect(writtenParsed.querySelector('parsererror')).toBe(null);
    expect(writtenParsed.querySelector('defs > symbol#star')).not.toBe(null);
    expect(written.markup.match(/xmlns=/g)).toHaveLength(1);
    expect(svgs.filter((svg) => svg.source !== 'inline').map((svg) => [svg.source, svg.url])).toEqual([['image', `${location.origin}/logo.svg`], ['object', `${location.origin}/chart.svg`]]);
    expect(svgs.some((svg) => svg.markup && svg.markup.includes('display'))).toBe(false); // (a hidden sprite sheet isn’t one)
  });

  it('reads the icons, the manifest’s address, tiles and social pictures', () => {
    const found = scanPageResources();
    const origin = location.origin;
    expect(found.icons).toEqual([
      { url: `${origin}/favicon-32.png`, rel: 'icon', sizes: '32x32', type: 'image/png', color: '' },
      { url: `${origin}/apple.png`, rel: 'apple-touch-icon', sizes: '', type: '', color: '' },
      { url: `${origin}/mask.svg`, rel: 'mask-icon', sizes: '', type: '', color: '#5bbad5' },
    ]);
    expect(found.manifest).toBe(`${origin}/site.webmanifest`);
    expect(found.tiles).toEqual([{ url: `${origin}/tile.png`, name: 'msapplication-tileimage' }]);
    expect(found.social).toEqual([
      { url: `${origin}/share.jpg`, name: 'og:image', width: 1200, height: 630 },
      { url: 'https://cdn.a.com/card.png', name: 'twitter:image' },
    ]);
  });
});
