import { describe, it, expect } from 'vitest';
import {
  neutralAdjustments, cleanAdjustments, isNeutral, curveLut, levelsValue, channelLuts, hueMatrix, noiseAt, pixelColor, blurPixels,
  applyAdjustments, histogram, percentile, autoLevels,
} from '../../../utils/photo-editor/adjustments.js';

const adjusted = (changes) => cleanAdjustments({ ...neutralAdjustments(), ...changes });
const identity = Uint8Array.from({ length: 256 }, (value, i) => i);
const isRising = (lut) => lut.every((value, i) => i === 0 || value >= lut[i - 1]);

describe('curves', () => {
  it('leaves values as they are for the straight curve', () => {
    expect(curveLut([[0, 0], [255, 255]])).toEqual(identity);
  });
  it('passes through its points without overshooting between them', () => {
    const lut = curveLut([[0, 0], [64, 40], [192, 220], [255, 255]]);
    expect([lut[0], lut[64], lut[192], lut[255]]).toEqual([0, 40, 220, 255]);
    expect(isRising(lut)).toBe(true);
    const steep = curveLut([[0, 0], [100, 250], [110, 255], [255, 255]]);
    expect(isRising(steep)).toBe(true);
    expect(Math.max(...steep)).toBe(255);
  });
  it('stays flat past its end points, in any order given', () => {
    const lut = curveLut([[200, 230], [50, 20]]);
    expect([lut[0], lut[50], lut[200], lut[255]]).toEqual([20, 20, 230, 230]);
  });
});

describe('levels', () => {
  const levels = { inBlack: 50, inWhite: 200, gamma: 1, outBlack: 20, outWhite: 120 };
  it('stretches the input range over the output one', () => {
    expect(levelsValue(50 / 255, levels) * 255).toBeCloseTo(20);
    expect(levelsValue(200 / 255, levels) * 255).toBeCloseTo(120);
    expect(levelsValue(125 / 255, levels) * 255).toBeCloseTo(70);
    expect(levelsValue(0, levels) * 255).toBeCloseTo(20);
    expect(levelsValue(1, levels) * 255).toBeCloseTo(120);
  });
  it('brightens the middle tones with a gamma above 1', () => {
    expect(levelsValue(0.25, { ...levels, inBlack: 0, inWhite: 255, outBlack: 0, outWhite: 255, gamma: 2 })).toBeCloseTo(0.5);
  });
});

describe('channel look-up tables', () => {
  it('change nothing when neutral', () => {
    const luts = channelLuts(neutralAdjustments());
    expect(luts.r).toEqual(identity);
    expect(luts.g).toEqual(identity);
    expect(luts.b).toEqual(identity);
  });
  it('invert', () => {
    const { r } = channelLuts(adjusted({ invert: true }));
    expect([r[0], r[100], r[255]]).toEqual([255, 155, 0]);
  });
  it('posterize to as many levels as asked, from 2 up', () => {
    expect(new Set(channelLuts(adjusted({ posterize: 2 })).g)).toEqual(new Set([0, 255]));
    expect(new Set(channelLuts(adjusted({ posterize: 4 })).g).size).toBe(4);
    expect(channelLuts(adjusted({ posterize: 1 })).g).toEqual(identity);
  });
  it('warm the reds and cool the blues for a higher temperature', () => {
    const luts = channelLuts(adjusted({ temperature: 50 }));
    expect(luts.r[150]).toBeGreaterThan(150);
    expect(luts.b[150]).toBeLessThan(150);
    expect(luts.g[150]).toBe(150);
  });
  it('apply the levels and curves of one channel to it alone', () => {
    const luts = channelLuts(adjusted({ levels: { r: { inBlack: 0, inWhite: 128, gamma: 1, outBlack: 0, outWhite: 255 } }, curves: { b: [[0, 255], [255, 0]] } }));
    expect(luts.r[128]).toBe(255);
    expect(luts.b[0]).toBe(255);
    expect(luts.g).toEqual(identity);
  });
  it('brighten for exposure and brightness, and spread the tones for contrast', () => {
    expect(channelLuts(adjusted({ exposure: 50 })).r[100]).toBe(200);
    expect(channelLuts(adjusted({ brightness: 50 })).r[100]).toBeGreaterThan(100);
    const contrast = channelLuts(adjusted({ contrast: 50 })).r;
    expect(contrast[64]).toBeLessThan(64);
    expect(contrast[192]).toBeGreaterThan(192);
  });
});

describe('cleaning adjustments', () => {
  it('keeps values in range and leaves out what isn’t valid', () => {
    const clean = cleanAdjustments({
      contrast: 500, gamma: 0, hue: 'red', invert: 'yes',
      levels: { r: { inBlack: 200, inWhite: 100, gamma: 50 } },
      curves: { g: [[255, 255], [0, 10], [0, 0], ['x', 1]], b: [[3, 4]] },
    });
    expect([clean.contrast, clean.gamma, clean.hue, clean.invert]).toEqual([100, 0.2, 0, false]);
    expect(clean.levels.r).toEqual({ inBlack: 200, inWhite: 201, gamma: 10, outBlack: 0, outWhite: 255 });
    expect(clean.curves.g).toEqual([[0, 10], [255, 255]]);
    expect(clean.curves.b).toEqual([[0, 0], [255, 255]]);
    expect(cleanAdjustments(null)).toEqual(neutralAdjustments());
  });
  it('knows when they change nothing', () => {
    expect(isNeutral(neutralAdjustments())).toBe(true);
    expect(isNeutral(undefined)).toBe(true);
    expect(isNeutral(adjusted({ invert: true }))).toBe(false);
    expect(isNeutral(adjusted({ vignette: -3 }))).toBe(false);
    expect(isNeutral(adjusted({ curves: { rgb: [[0, 0], [128, 140], [255, 255]] } }))).toBe(false);
    expect(isNeutral(adjusted({ levels: { b: { gamma: 1.2 } } }))).toBe(false);
  });
});

describe('colour', () => {
  it('keeps colours for a turn of 0 or 360°, and keeps grays gray at any turn', () => {
    for (const degrees of [0, 360]) hueMatrix(degrees).forEach((value, i) => expect(value).toBeCloseTo([1, 0, 0, 0, 1, 0, 0, 0, 1][i], 2));
    const [r, g, b] = pixelColor(120, 120, 120, adjusted({ hue: 73 }));
    expect(r).toBeCloseTo(120, 0);
    expect(g).toBeCloseTo(120, 0);
    expect(b).toBeCloseTo(120, 0);
  });
  it('turns gray, sepia or black and white', () => {
    const [r, g, b] = pixelColor(255, 0, 0, adjusted({ grayscale: 100 }));
    expect(r).toBeCloseTo(54.2, 0);
    expect(g).toBeCloseTo(r);
    expect(b).toBeCloseTo(r);
    const sepia = pixelColor(100, 100, 100, adjusted({ sepia: 100 }));
    expect(sepia[0]).toBeGreaterThan(sepia[1]);
    expect(sepia[1]).toBeGreaterThan(sepia[2]);
    expect(pixelColor(200, 200, 200, adjusted({ threshold: 128 }))).toEqual([255, 255, 255]);
    expect(pixelColor(60, 60, 60, adjusted({ threshold: 128 }))).toEqual([0, 0, 0]);
  });
  it('takes the colour out with saturation at -100, and boosts dull colours more than vivid ones with vibrance', () => {
    const [r, g, b] = pixelColor(200, 100, 50, adjusted({ saturation: -100 }));
    expect(g).toBeCloseTo(r);
    expect(b).toBeCloseTo(r);
    const spread = ([red, , blue]) => red - blue;
    const dull = pixelColor(140, 120, 110, adjusted({ vibrance: 60 })), vivid = pixelColor(250, 20, 10, adjusted({ vibrance: 60 }));
    expect(spread(dull) / 30).toBeGreaterThan(spread(vivid) / 240);
  });
  it('makes the same noise for the same pixel, within ±0.5', () => {
    const values = Array.from({ length: 500 }, (value, i) => noiseAt(i % 37, Math.floor(i / 37)));
    expect(values.every((value) => value >= -0.5 && value < 0.5)).toBe(true);
    expect(noiseAt(12, 34)).toBe(noiseAt(12, 34));
    expect(new Set(values).size).toBeGreaterThan(450);
  });
});

describe('applying adjustments to pixels', () => {
  const picture = (width, height, pixel) => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (value, i) => pixel(Math.floor(i / 4) % width, Math.floor(i / 4 / width), i % 4)) });
  const gradient = picture(8, 6, (x, y, channel) => (channel === 3 ? 200 : (x * 30 + y * 7 + channel * 11) % 256));

  it('changes nothing when neutral, and leaves the source alone', () => {
    const result = applyAdjustments(gradient, neutralAdjustments());
    expect(result.data).toEqual(gradient.data);
    expect(result.data).not.toBe(gradient.data);
  });
  it('inverts the colours but keeps the alpha', () => {
    const result = applyAdjustments(gradient, adjusted({ invert: true }));
    expect(result.data[4]).toBe(255 - gradient.data[4]);
    expect(result.data[7]).toBe(200);
  });
  it('darkens the corners for a vignette, the centre staying', () => {
    const gray = picture(20, 20, (x, y, channel) => (channel === 3 ? 255 : 128));
    const result = applyAdjustments(gray, adjusted({ vignette: 100 }));
    expect(result.data[0]).toBeLessThan(20);
    expect(result.data[(10 * 20 + 10) * 4]).toBe(128);
  });
  it('blurs a lone bright pixel into its neighbours, a flat picture staying flat', () => {
    const dot = picture(9, 9, (x, y, channel) => (channel === 3 ? 255 : x === 4 && y === 4 ? 255 : 0));
    const result = applyAdjustments(dot, adjusted({ blur: 3 }));
    expect(result.data[(4 * 9 + 4) * 4]).toBeLessThan(255);
    expect(result.data[(4 * 9 + 5) * 4]).toBeGreaterThan(0);
    const flat = picture(9, 9, () => 90);
    expect(blurPixels(new Uint8ClampedArray(flat.data), 9, 9, 6)).toEqual(flat.data);
  });
});

describe('histogram and auto levels', () => {
  it('counts every channel and the brightness, leaving transparent pixels out', () => {
    const counts = histogram(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 10, 20, 30, 255]));
    expect([counts.r[255], counts.r[10], counts.r[0], counts.g[0], counts.b[30]]).toEqual([1, 1, 0, 1, 1]);
    expect(counts.luma[54]).toBe(1);
    expect(counts.luma.reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(histogram(new Uint8ClampedArray([1, 1, 1, 255, 2, 2, 2, 255, 3, 3, 3, 255]), 2).r[2]).toBe(0);
  });
  it('finds percentiles', () => {
    const counts = new Uint32Array(256);
    counts[10] = 100; counts[200] = 100;
    expect(percentile(counts, 0.25)).toBe(10);
    expect(percentile(counts, 0.75)).toBe(200);
    expect(percentile(new Uint32Array(256), 0.01)).toBe(0);
    expect(percentile(new Uint32Array(256), 0.99)).toBe(255);
  });
  it('stretches each channel from its darkest to its brightest, leaving one that is all one value', () => {
    const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256);
    for (let value = 50; value <= 150; value++) r[value] = 10;
    g[100] = 500;
    b[0] = 1; for (let value = 30; value <= 220; value++) b[value] = 10; b[255] = 1;
    const levels = autoLevels({ r, g, b });
    expect([levels.r.inBlack, levels.r.inWhite]).toEqual([50, 150]);
    expect([levels.g.inBlack, levels.g.inWhite]).toEqual([0, 255]);
    expect([levels.b.inBlack, levels.b.inWhite]).toEqual([30, 220]);
    expect(isNeutral(cleanAdjustments({ levels }))).toBe(false);
  });
});
