import { describe, it, expect } from 'vitest';
import {
  targetFile, cleanSizes, parseSizes, drawnSize, plannedFiles, icoFile, embeddedSvg, traceOptions, tracedSvg, resizedSvg, traceImage, convertPicture, ICON_SIZES,
  keptSize, pictureTypes, dataUrlLength, pickPicture, PICTURE_SIDES, PICTURE_SIDE,
} from '../../utils/image-convert.js';

describe('a picture kept in storage (Draw)', () => {
  it('its longest side at most the setting’s (2048 unless changed), its shape kept; a smaller one as it is', () => {
    expect([PICTURE_SIDES, PICTURE_SIDE]).toEqual([[1024, 2048, 4096], 2048]);
    expect(keptSize(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536, resized: true });
    expect(keptSize(1000, 6000, 1024)).toEqual({ width: 171, height: 1024, resized: true });
    expect(keptSize(2048, 100, 2048)).toEqual({ width: 2048, height: 100, resized: false });
    expect(keptSize(800, 600, 0)).toEqual({ width: 800, height: 600, resized: false });
  });
  it('WebP first; JPEG where nothing is see-through, PNG where something is', () => {
    expect(pictureTypes(false)).toEqual(['image/webp', 'image/jpeg']);
    expect(pictureTypes(true)).toEqual(['image/webp', 'image/png']);
  });
  it('as a data: URL: its header and the bytes in base64', () => {
    expect(dataUrlLength('image/png', 3)).toBe('data:image/png;base64,'.length + 4);
    expect(dataUrlLength('image/webp', 1_000_000)).toBe('data:image/webp;base64,'.length + 1_333_336);
  });
  it('keeps the smallest that fits; the picture as it was when it is no bigger (a PNG kept, not made a bigger WebP)', () => {
    const webp = { type: 'image/webp', bytes: 300 }, jpeg = { type: 'image/jpeg', bytes: 200 }, png = { type: 'image/png', bytes: 900 };
    expect(pickPicture([webp, jpeg])).toBe(jpeg);
    expect(pickPicture([webp, png], { type: 'image/png', bytes: 250 })).toEqual({ type: 'image/png', bytes: 250 });
    expect(pickPicture([webp, png], { type: 'image/png', bytes: 5000 })).toBe(webp);
    expect(pickPicture([webp], { type: 'image/bmp', bytes: 10 })).toBe(webp); // (not a type a drawing keeps)
    expect(pickPicture([webp, jpeg], null, dataUrlLength('image/jpeg', 200))).toBe(jpeg);
    expect(pickPicture([webp, jpeg], null, 100)).toBe(null); // none fits: made smaller still
    expect(pickPicture([{ type: 'image/tiff', bytes: 1 }])).toBe(null);
  });
});

describe('the files a conversion makes', () => {
  it('reads sizes typed in, keeps each once in order within the limits (an ICO’s at most 256)', () => {
    expect(parseSizes('32, 16 48x48;180×180 big 0')).toEqual([32, 16, 48, 180, 0]);
    expect(cleanSizes([32, 16, 32, 0, 5000, '64'])).toEqual([16, 32, 64]);
    expect(cleanSizes([16, 512, 256], 'ico')).toEqual([16, 256]);
    expect(cleanSizes('16')).toEqual([]);
  });
  it('draws the longer side at the size asked, in a square for an icon; as it is without one', () => {
    expect(drawnSize(200, 100, 50)).toEqual({ width: 50, height: 25, canvasWidth: 50, canvasHeight: 25 });
    expect(drawnSize(200, 100, 50, true)).toEqual({ width: 50, height: 25, canvasWidth: 50, canvasHeight: 50 });
    expect(drawnSize(30, 40, 0)).toEqual({ width: 30, height: 40, canvasWidth: 30, canvasHeight: 40 });
  });
  it('one ICO holding every side (16, 32 and 48 unless told); one file per side for the rest, the side in its name', () => {
    expect(plannedFiles('logo', 'ico', [])).toEqual([{ sides: [16, 32, 48], name: 'logo.ico' }]);
    expect(plannedFiles('logo', 'ico', [256, 64])).toEqual([{ sides: [64, 256], name: 'logo.ico' }]);
    expect(plannedFiles('logo', 'png', [])).toEqual([{ sides: [0], name: 'logo.png' }]);
    expect(plannedFiles('logo', 'webp', [180])).toEqual([{ sides: [180], name: 'logo.webp' }]);
    expect(plannedFiles('a/b', 'jpeg', [512, 192])).toEqual([{ sides: [192], name: 'a b-192x192.jpg' }, { sides: [512], name: 'a b-512x512.jpg' }]);
    expect(plannedFiles('', 'svg', [])[0].name).toBe('image.svg');
    expect(targetFile('ico')).toEqual({ type: 'image/x-icon', extension: 'ico' });
    expect(ICON_SIZES).toEqual([16, 32, 48, 64, 128, 256]);
  });
});

describe('an ICO file', () => {
  it('a 6-byte header, a 16-byte entry per picture (256 written 0), then the PNGs as they are', () => {
    const small = Uint8Array.of(1, 2, 3), large = Uint8Array.of(9, 8, 7, 6, 5);
    const bytes = icoFile([{ width: 16, height: 16, data: small }, { width: 256, height: 256, data: large }, { width: 32, height: 32, data: new Uint8Array() }]);
    const view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(6 + 32 + 3 + 5);
    expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([0, 1, 2]);
    const entry = (at) => [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3], view.getUint16(at + 4, true), view.getUint16(at + 6, true), view.getUint32(at + 8, true), view.getUint32(at + 12, true)];
    expect(entry(6)).toEqual([16, 16, 0, 0, 1, 32, 3, 38]);
    expect(entry(22)).toEqual([0, 0, 0, 0, 1, 32, 5, 41]);
    expect([...bytes.slice(38)]).toEqual([1, 2, 3, 9, 8, 7, 6, 5]);
  });
});

describe('an SVG', () => {
  it('Embed: the picture as it is in an <image>, its address escaped', () => {
    const svg = embeddedSvg({ href: 'data:image/png;base64,AA"<&', width: 10.4, height: 20 });
    expect(svg).toBe('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="20" viewBox="0 0 10 20">'
      + '<image width="10" height="20" href="data:image/png;base64,AA&quot;&lt;&amp;" xlink:href="data:image/png;base64,AA&quot;&lt;&amp;"/></svg>');
    expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror')).toBe(null);
  });
  it('the tracer’s options: the colours asked (16 when it isn’t one offered), finer for more detail, the same palette every time', () => {
    expect(traceOptions()).toMatchObject({ numberofcolors: 16, ltres: 1, pathomit: 8, colorsampling: 2, viewbox: false, desc: false });
    expect(traceOptions({ colors: 4, detail: 'high' })).toMatchObject({ numberofcolors: 4, ltres: 0.5, pathomit: 1 });
    expect(traceOptions({ colors: 5, detail: 'nope' })).toMatchObject({ numberofcolors: 16, ltres: 1 });
    expect(traceOptions({ detail: 'low' }).pathomit).toBeGreaterThan(traceOptions({ detail: 'high' }).pathomit);
  });
  it('a traced SVG scaled to the size asked, without the tracer’s note; another SVG resized, a viewBox kept or added', () => {
    expect(tracedSvg('<svg width="4" height="2" version="1.1" xmlns="http://www.w3.org/2000/svg" desc="Created with imagetracer.js version 1.2.6" ><path/></svg>', { tracedWidth: 4, tracedHeight: 2, width: 400, height: 200 }))
      .toBe('<svg width="400" height="200" viewBox="0 0 4 2" version="1.1" xmlns="http://www.w3.org/2000/svg" ><path/></svg>');
    expect(resizedSvg('<svg xmlns="http://www.w3.org/2000/svg" width=\'24px\' height="24"><g/></svg>', { width: 48, height: 48, originalWidth: 24, originalHeight: 24 }))
      .toBe('<svg width="48" height="48" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><g/></svg>');
    expect(resizedSvg('<svg viewBox="0 0 10 5" width="10"><g/></svg>', { width: 100, height: 50, originalWidth: 10, originalHeight: 5 }))
      .toBe('<svg width="100" height="50" viewBox="0 0 10 5"><g/></svg>');
  });
  it('Trace: the real tracer (imagetracerjs, here without a worker) makes a path for each colour', async () => {
    const width = 8, height = 8, data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set(i % width < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
    const svg = await traceImage({ width, height, data }, traceOptions({ colors: 2, detail: 'high' }));
    const scaled = tracedSvg(svg, { tracedWidth: width, tracedHeight: height, width: 64, height: 64 });
    expect(scaled).toMatch(/^<svg width="64" height="64" viewBox="0 0 8 8"/);
    expect(scaled).not.toContain('desc=');
    expect(scaled).toContain('rgb(255,0,0)');
    expect(scaled).toContain('rgb(0,0,255)');
    expect(new DOMParser().parseFromString(scaled, 'image/svg+xml').querySelector('parsererror')).toBe(null);
  });
  it('an SVG converted to SVG at another size stays vector: its markup resized, not drawn', async () => {
    const markup = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>';
    const blob = new Blob([markup], { type: 'image/svg+xml' });
    blob.text = async () => markup; // (jsdom’s Blob has no text())
    const [file] = await convertPicture({ type: 'image/svg+xml', blob, width: 20, height: 10 }, 'shape', { target: 'svg', sizes: [200] }, () => { throw new Error('not traced'); });
    expect(file).toMatchObject({ name: 'shape.svg', width: 200, height: 100 });
    const text = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(file.blob); });
    expect(text).toBe('<svg width="200" height="100" viewBox="0 0 20 10" xmlns="http://www.w3.org/2000/svg"><rect width="20" height="10"/></svg>');
  });
});
