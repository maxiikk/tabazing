// utils/link-preview.js: the link preview's rules (what a link is, what opens a preview, where it goes, its settings).
import { describe, it, expect, beforeEach } from 'vitest';
import '../../utils/link-preview.js';

const rules = globalThis.__tabazingLinkRules;
const PAGE = 'https://site.test/articles/one?x=1';
// The composed path of an event on `element`: it, then its ancestors.
const pathOf = (element) => { const path = []; for (let node = element; node; node = node.parentNode) path.push(node); return path; };
const html = (markup) => { document.body.innerHTML = markup; return (testid) => document.querySelector(`[data-testid="${testid}"]`); };

beforeEach(() => { document.body.innerHTML = ''; });

describe('settings', () => {
  it('cleanSettings: each choice checked, its first the default; switches on unless false', () => {
    expect(rules.cleanSettings(undefined)).toEqual({
      linkPreview: true, linkPreviewTrigger: 'shift-click', linkPreviewHoverDelay: 500, linkPreviewSize: 'remember', linkPreviewPosition: 'center',
      linkPreviewBackdrop: true, linkPreviewTheme: 'page', linkPreviewOffSites: [], linkPreviewNewTab: 'next', linkPreviewPerSite: false,
    });
    expect(rules.cleanSettings({ linkPreview: false, linkPreviewTrigger: 'long-press', linkPreviewHoverDelay: 1200, linkPreviewSize: 'large', linkPreviewPosition: 'left', linkPreviewBackdrop: false, linkPreviewTheme: 'dark', linkPreviewNewTab: 'end', linkPreviewPerSite: true }))
      .toMatchObject({ linkPreview: false, linkPreviewTrigger: 'long-press', linkPreviewHoverDelay: 1200, linkPreviewSize: 'large', linkPreviewPosition: 'left', linkPreviewBackdrop: false, linkPreviewTheme: 'dark', linkPreviewNewTab: 'end', linkPreviewPerSite: true });
    expect(rules.cleanSettings({ linkPreviewTrigger: 'click', linkPreviewHoverDelay: 501, linkPreviewSize: 'huge', linkPreviewPerSite: 'yes' }))
      .toMatchObject({ linkPreviewTrigger: 'shift-click', linkPreviewHoverDelay: 500, linkPreviewSize: 'remember', linkPreviewPerSite: false });
  });

  it('siteOf: a host, lower case, without www.; nothing for what isn’t one', () => {
    expect(rules.siteOf('https://WWW.Example.com:8080/a?b#c')).toBe('example.com');
    expect(rules.siteOf('news.example.co.uk')).toBe('news.example.co.uk');
    expect(rules.siteOf(' example.com. ')).toBe('example.com');
    for (const text of ['', null, 'not a site', 'javascript:alert(1)', 'a/b', 'https://', 'ex ample.com']) expect(rules.siteOf(text), String(text)).toBe('');
  });

  it('isOffSite: the site and its subdomains, not a site whose name only ends the same', () => {
    const sites = ['example.com'];
    expect(rules.isOffSite(sites, 'https://example.com/a')).toBe(true);
    expect(rules.isOffSite(sites, 'https://www.example.com/')).toBe(true);
    expect(rules.isOffSite(sites, 'https://docs.example.com/')).toBe(true);
    expect(rules.isOffSite(sites, 'https://badexample.com/')).toBe(false);
    expect(rules.isOffSite([], 'https://example.com/')).toBe(false);
    expect(rules.isOffSite(sites, 'about:blank')).toBe(false);
  });
});

describe('links', () => {
  it('previewableUrl: http(s) only, absolute; a jump within the page isn’t one', () => {
    expect(rules.previewableUrl('/b', PAGE)).toBe('https://site.test/b');
    expect(rules.previewableUrl('http://other.test', PAGE)).toBe('http://other.test/');
    expect(rules.previewableUrl('#top', PAGE)).toBe('');
    expect(rules.previewableUrl('?x=1#top', PAGE)).toBe('');
    expect(rules.previewableUrl('?x=2#top', PAGE)).toBe('https://site.test/articles/one?x=2#top');
    for (const text of ['javascript:void(0)', 'mailto:a@b.c', 'tel:123', 'data:text/html,x', 'blob:https://site.test/1', 'ftp://a.test/', '', 'http://']) expect(rules.previewableUrl(text, PAGE), text).toBe('');
  });

  it('linkOf: an <a> or <area> with an address, from where the event happened (inside the link too)', () => {
    const byTestId = html(`
      <a href="/next" data-testid="link"><span data-testid="inside"><b data-testid="deep">Next</b></span></a>
      <map><area href="https://map.test/" data-testid="area"></map>
      <a data-testid="placeholder"><span data-testid="placeholder-inside">x</span></a>`);
    expect(rules.linkOf(pathOf(byTestId('deep')), PAGE)).toEqual({ url: new URL('/next', document.baseURI).href, element: byTestId('link') });
    expect(rules.linkOf(pathOf(byTestId('area')), PAGE).url).toBe('https://map.test/');
    expect(rules.linkOf(pathOf(byTestId('placeholder-inside')), PAGE)).toBeNull();
  });

  it('linkOf: SVG links (href or xlink:href)', () => {
    const byTestId = html(`<svg><a href="https://svg.test/a" data-testid="svg-link"><text data-testid="svg-text">a</text></a>
      <a xlink:href="https://svg.test/old" xmlns:xlink="http://www.w3.org/1999/xlink" data-testid="xlink"><rect data-testid="svg-rect"/></a></svg>`);
    expect(rules.linkOf(pathOf(byTestId('svg-text')), PAGE)).toEqual({ url: 'https://svg.test/a', element: byTestId('svg-link') });
    expect(rules.linkOf(pathOf(byTestId('svg-rect')), PAGE).url).toBe('https://svg.test/old');
  });

  it('linkOf: no preview for javascript:, mailto:, downloads, jumps within the page, or form controls inside a link', () => {
    const byTestId = html(`
      <a href="javascript:void(0)" data-testid="script">x</a><a href="mailto:a@b.c" data-testid="mail">x</a>
      <a href="/file.zip" download data-testid="download">x</a><a href="#part" data-testid="jump">x</a>
      <a href="/a"><button data-testid="button">x</button></a><a href="/a"><input data-testid="input"></a>
      <div contenteditable="true"><a href="/a" data-testid="editable">x</a></div>`);
    for (const testid of ['script', 'mail', 'download', 'button', 'input']) expect(rules.linkOf(pathOf(byTestId(testid)), PAGE), testid).toBeNull();
    expect(rules.linkOf(pathOf(byTestId('jump')), document.baseURI)).toBeNull();
  });

  it('linkOf: data-href / data-url / data-link (absolute or from the root) on the element or a few levels up', () => {
    const byTestId = html(`
      <div data-href="https://card.test/1" data-testid="card"><div><div><span data-testid="card-text">x</span></div></div></div>
      <div data-url="/row/2" data-testid="row"><span data-testid="row-text">x</span></div>
      <div data-link="relative/path"><span data-testid="relative-text">x</span></div>
      <div data-href="https://far.test/"><div><div><div><div><div><div><span data-testid="far-text">x</span></div></div></div></div></div></div></div>`);
    expect(rules.linkOf(pathOf(byTestId('card-text')), PAGE)).toEqual({ url: 'https://card.test/1', element: byTestId('card') });
    expect(rules.linkOf(pathOf(byTestId('row-text')), PAGE).element).toBe(byTestId('row'));
    expect(rules.linkOf(pathOf(byTestId('relative-text')), PAGE)).toBeNull();
    expect(rules.linkOf(pathOf(byTestId('far-text')), PAGE)).toBeNull();
  });
});

describe('triggers', () => {
  const click = (more) => ({ button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...more });
  it('clickOpens: Shift+click, Alt+click, a middle click, each by its own setting; never with Ctrl or ⌘', () => {
    expect(rules.clickOpens('shift-click', click({ shiftKey: true }))).toBe(true);
    expect(rules.clickOpens('shift-click', click({}))).toBe(false);
    expect(rules.clickOpens('shift-click', click({ shiftKey: true, altKey: true }))).toBe(false);
    expect(rules.clickOpens('shift-click', click({ shiftKey: true, ctrlKey: true }))).toBe(false);
    expect(rules.clickOpens('shift-click', click({ shiftKey: true, metaKey: true }))).toBe(false);
    expect(rules.clickOpens('shift-click', click({ shiftKey: true, button: 1 }))).toBe(false);
    expect(rules.clickOpens('alt-click', click({ altKey: true }))).toBe(true);
    expect(rules.clickOpens('alt-click', click({ shiftKey: true }))).toBe(false);
    expect(rules.clickOpens('middle-click', click({ button: 1 }))).toBe(true);
    expect(rules.clickOpens('middle-click', click({}))).toBe(false);
    for (const trigger of ['long-press', 'hover', 'shift-hover', 'drag']) expect(rules.clickOpens(trigger, click({ shiftKey: true })), trigger).toBe(false);
  });

  it('hover triggers and the key each wants held', () => {
    expect(rules.TRIGGERS.filter(rules.isHoverTrigger)).toEqual(['shift-hover', 'alt-hover', 'hover']);
    expect(['shift-hover', 'alt-hover', 'hover', 'shift-click'].map(rules.hoverKey)).toEqual(['Shift', 'Alt', '', '']);
  });

  it('a long press holds still (less than the tolerance); a drag goes far enough, not too far, and lands nowhere', () => {
    const start = { x: 100, y: 100 };
    expect(rules.heldStill(start, 105, 104)).toBe(true);
    expect(rules.heldStill(start, 108, 100)).toBe(false);
    expect(rules.dragOpens(start, { x: 130, y: 100 }, 'none')).toBe(true);
    expect(rules.dragOpens(start, { x: 130, y: 100 }, '')).toBe(true);
    expect(rules.dragOpens(start, { x: 105, y: 100 }, 'none')).toBe(false);
    expect(rules.dragOpens(start, { x: 600, y: 100 }, 'none')).toBe(false);
    expect(rules.dragOpens(start, { x: 130, y: 100 }, 'copy')).toBe(false);
    expect(rules.LIMITS.LONG_PRESS_MILLISECONDS).toBe(400);
  });
});

describe('content', () => {
  it('mediaKind: images, videos, sounds and PDFs by their file’s name (escaped, any case); a page is none', () => {
    expect(rules.mediaKind('https://a.test/photo.JPG?w=2')).toBe('image');
    expect(rules.mediaKind('https://a.test/my%20photo.webp')).toBe('image');
    expect(rules.mediaKind('https://a.test/clip.mp4')).toBe('video');
    expect(rules.mediaKind('https://a.test/song.mp3#t=3')).toBe('audio');
    expect(rules.mediaKind('https://a.test/paper.pdf')).toBe('pdf');
    expect(rules.mediaKind('https://a.test/page.html')).toBe('');
    expect(rules.mediaKind('https://a.test/photo.jpg/edit')).toBe('');
    expect(rules.mediaKind('nonsense')).toBe('');
  });

  it('embedUrl: a YouTube video (every form of its address, with its start) or a Vimeo one plays in its player', () => {
    const player = (id, more = '') => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${more}`;
    expect(rules.embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(player('dQw4w9WgXcQ'));
    expect(rules.embedUrl('https://youtu.be/dQw4w9WgXcQ?t=1m5s')).toBe(player('dQw4w9WgXcQ', '&start=65'));
    expect(rules.embedUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42')).toBe(player('dQw4w9WgXcQ', '&start=42'));
    expect(rules.embedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(player('dQw4w9WgXcQ'));
    expect(rules.embedUrl('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871?autoplay=1');
    for (const url of ['https://www.youtube.com/', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/@channel', 'https://vimeo.com/channels/staff', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'nonsense']) expect(rules.embedUrl(url), url).toBe('');
  });

  it('isDarkColor: dark, light, or nothing for what is see-through', () => {
    expect(rules.isDarkColor('rgb(18, 18, 18)')).toBe(true);
    expect(rules.isDarkColor('rgb(255, 255, 255)')).toBe(false);
    expect(rules.isDarkColor('rgba(0, 0, 0, 0)')).toBeNull();
    expect(rules.isDarkColor('rgb(0 0 0 / 20%)')).toBeNull();
    expect(rules.isDarkColor('transparent')).toBeNull();
  });
});

describe('geometry', () => {
  const viewport = { width: 1200, height: 800 };
  it('placeRect: centred, beside the pointer (the other side where it doesn’t fit), docked to a side', () => {
    expect(rules.placeRect({ size: 'medium', position: 'center', viewport })).toEqual({ x: 192, y: 80, width: 816, height: 640 });
    const beside = rules.placeRect({ size: 'small', position: 'cursor', viewport, point: { x: 100, y: 300 } });
    expect(beside.x).toBe(116);
    const left = rules.placeRect({ size: 'small', position: 'cursor', viewport, point: { x: 1100, y: 300 } });
    expect(left.x + left.width).toBe(1084);
    expect(rules.placeRect({ size: 'medium', position: 'right', viewport })).toEqual({ x: 708, y: 12, width: 480, height: 776 });
    expect(rules.placeRect({ size: 'medium', position: 'left', viewport })).toEqual({ x: 12, y: 12, width: 480, height: 776 });
  });

  it('placeRect: "remember" takes the size and place it was given last, fitted into the window; medium without one', () => {
    expect(rules.placeRect({ size: 'remember', position: 'center', viewport, remembered: { x: 50, y: 60, width: 500, height: 400 } })).toEqual({ x: 50, y: 60, width: 500, height: 400 });
    expect(rules.placeRect({ size: 'remember', position: 'center', viewport, remembered: { x: 1000, y: 700, width: 500, height: 400 } })).toEqual({ x: 688, y: 388, width: 500, height: 400 });
    expect(rules.placeRect({ size: 'remember', position: 'center', viewport })).toEqual(rules.placeRect({ size: 'medium', position: 'center', viewport }));
  });

  it('resizeRect: by each edge and corner, the other edges kept, never under the minimum size or out of the window', () => {
    const start = { x: 100, y: 100, width: 600, height: 400 };
    expect(rules.resizeRect(start, 'right', 50, 0, viewport)).toEqual({ x: 100, y: 100, width: 650, height: 400 });
    expect(rules.resizeRect(start, 'left', -30, 0, viewport)).toEqual({ x: 70, y: 100, width: 630, height: 400 });
    expect(rules.resizeRect(start, 'top-left', 20, 20, viewport)).toEqual({ x: 120, y: 120, width: 580, height: 380 });
    expect(rules.resizeRect(start, 'bottom-right', -1000, -1000, viewport)).toEqual({ x: 100, y: 100, width: 320, height: 220 });
    expect(rules.resizeRect(start, 'left', 1000, 0, viewport)).toEqual({ x: 380, y: 100, width: 320, height: 400 });
    expect(rules.resizeRect(start, 'bottom-right', 5000, 5000, viewport)).toEqual({ x: 100, y: 100, width: 1100, height: 700 });
    expect(rules.resizeRect(start, 'top', -500, -500, viewport)).toEqual({ x: 100, y: 0, width: 600, height: 500 });
  });

  it('moveRect: anywhere, as long as enough of it stays on screen to move it back (its header)', () => {
    const start = { x: 100, y: 100, width: 600, height: 400 };
    expect(rules.moveRect(start, 40, -20, viewport)).toEqual({ x: 140, y: 80, width: 600, height: 400 });
    expect(rules.moveRect(start, -5000, -5000, viewport)).toEqual({ x: -520, y: 0, width: 600, height: 400 });
    expect(rules.moveRect(start, 5000, 5000, viewport)).toEqual({ x: 1120, y: 756, width: 600, height: 400 });
    expect(rules.maximizedRect(viewport)).toEqual({ x: 12, y: 12, width: 1176, height: 776 });
  });

  it('rememberPlace / rememberedRect: one place for all and one for each site, the newest kept', () => {
    let places = rules.rememberPlace(null, 'a.test', { x: 1.4, y: 2, width: 500, height: 300 }, 1);
    expect(rules.rememberedRect(places, 'a.test', false)).toEqual({ x: 1, y: 2, width: 500, height: 300 });
    places = rules.rememberPlace(places, 'b.test', { x: 9, y: 9, width: 400, height: 400 }, 2);
    expect(rules.rememberedRect(places, 'a.test', true)).toEqual({ x: 1, y: 2, width: 500, height: 300 });
    expect(rules.rememberedRect(places, 'a.test', false)).toEqual({ x: 9, y: 9, width: 400, height: 400 });
    expect(rules.rememberedRect(places, 'c.test', true)).toBeNull();
    for (let i = 0; i < 120; i++) places = rules.rememberPlace(places, `s${i}.test`, { x: 0, y: 0, width: 400, height: 300 }, 10 + i);
    expect(Object.keys(places.sites)).toHaveLength(rules.LIMITS.REMEMBERED_SITES);
    expect(places.sites['s119.test']).toBeTruthy();
    expect(places.sites['a.test']).toBeUndefined();
    expect(rules.rememberedRect({ all: { x: 'a', y: 0, width: 1, height: 1 } }, '', false)).toBeNull();
  });
});

describe('shortcuts', () => {
  const key = (key, more = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more });
  it('shortcutOf: each of the preview’s keys; letters by their place on the keyboard', () => {
    expect(rules.shortcutOf(key('Escape'))).toBe('close');
    expect(rules.shortcutOf(key('ArrowLeft', { altKey: true }))).toBe('back');
    expect(rules.shortcutOf(key('ArrowRight', { altKey: true }))).toBe('forward');
    expect(rules.shortcutOf(key('F5'))).toBe('reload');
    expect(rules.shortcutOf(key('к', { code: 'KeyR', ctrlKey: true }))).toBe('reload');
    expect(rules.shortcutOf(key('Enter', { metaKey: true }))).toBe('tab');
    expect(rules.shortcutOf(key('Enter', { ctrlKey: true, shiftKey: true }))).toBe('background');
    expect(rules.shortcutOf(key('Enter', { shiftKey: true }))).toBe('window');
    expect(rules.shortcutOf(key('ç', { code: 'KeyC', altKey: true }))).toBe('copy');
    expect(rules.shortcutOf(key('∫', { code: 'KeyB', altKey: true }))).toBe('backdrop');
    expect(rules.shortcutOf(key('π', { code: 'KeyP', altKey: true }))).toBe('pin');
    expect(rules.shortcutOf(key('µ', { code: 'KeyM', altKey: true }))).toBe('maximize');
    for (const event of [key('Enter'), key('a'), key('Escape', { shiftKey: true }), key('c', { code: 'KeyC', ctrlKey: true }), { ...key('Escape'), isComposing: true }, null]) expect(rules.shortcutOf(event)).toBe('');
  });

  it('shortcutText: as people write them, the Mac’s way on a Mac', () => {
    expect(rules.shortcutText('copy', false)).toBe('Alt+C');
    expect(rules.shortcutText('copy', true)).toBe('⌥C');
    expect(rules.shortcutText('background', false)).toBe('Ctrl+Shift+Enter');
    expect(rules.shortcutText('background', true)).toBe('⌘⇧↩');
    expect(rules.shortcutText('close', false)).toBe('Esc');
    expect(rules.shortcutText('nothing', false)).toBe('');
  });
});
