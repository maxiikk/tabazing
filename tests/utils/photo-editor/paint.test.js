import { describe, it, expect } from 'vitest';
import { dabPoints, dabSpacing, floodMask, pixelate, hexToRgb, rgbToHex } from '../../../utils/photo-editor/paint.js';
import { FILTERS, filterAdjustments } from '../../../utils/photo-editor/filters.js';
import { isNeutral } from '../../../utils/photo-editor/adjustments.js';

describe('brush strokes', () => {
  it('spaces the dabs evenly, carrying on across the stroke’s segments', () => {
    const first = dabPoints({ x: 0, y: 0 }, { x: 25, y: 0 }, 10);
    expect(first.points.map((point) => point.x)).toEqual([10, 20]);
    expect(first.travelled).toBe(5);
    const second = dabPoints({ x: 25, y: 0 }, { x: 45, y: 0 }, 10, first.travelled);
    expect(second.points.map((point) => point.x)).toEqual([30, 40]);
    expect(dabPoints({ x: 0, y: 0 }, { x: 3, y: 4 }, 10).points).toEqual([]);
  });
  it('puts soft brushes’ dabs closer together', () => {
    expect(dabSpacing(40, 0)).toBeLessThan(dabSpacing(40, 100));
    expect(dabSpacing(1, 0)).toBe(0.5);
  });
});

describe('fill', () => {
  // A 5 × 3 picture: a white field with a black wall in column 2 and a nearly white pixel in a corner.
  const width = 5, height = 3;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) data.set([0, 0, 0, 255], (y * width + 2) * 4);
  data.set([240, 240, 240, 255], 0);

  it('floods the touching pixels of a close colour, stopped by a wall', () => {
    const mask = floodMask(data, width, height, 1, 1, 32);
    expect([...mask]).toEqual([1, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 0, 0]);
  });
  it('leaves out colours beyond the tolerance', () => {
    expect(floodMask(data, width, height, 1, 1, 5)[0]).toBe(0);
  });
  it('fills nothing from outside the picture', () => {
    expect(floodMask(data, width, height, -1, 0)).toBeNull();
    expect(floodMask(data, width, height, 5, 0)).toBeNull();
  });
});

describe('pixelate', () => {
  it('averages each block of the area, leaving the rest alone', () => {
    const width = 4, height = 2;
    const data = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255, 7, 7, 7, 255, 9, 9, 9, 255, 200, 200, 200, 255, 100, 100, 100, 255, 7, 7, 7, 255, 9, 9, 9, 255]);
    pixelate(data, width, height, { x: 0, y: 0, width: 2, height: 2 }, 2);
    expect([data[0], data[4], data[16], data[20]]).toEqual([100, 100, 100, 100]);
    expect([data[8], data[12]]).toEqual([7, 9]);
  });
});

describe('colours', () => {
  it('reads and writes hex colours', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0]);
    expect(hexToRgb('nonsense')).toEqual([0, 0, 0]);
    expect(rgbToHex(255, 128, 0)).toBe('#ff8000');
    expect(rgbToHex(300, -4, 15.6)).toBe('#ff0010');
  });
});

describe('filters', () => {
  it('each make a look of their own, the original none', () => {
    expect(isNeutral(filterAdjustments('original'))).toBe(true);
    for (const filter of FILTERS.filter((each) => each.id !== 'original')) expect(isNeutral(filterAdjustments(filter.id)), filter.id).toBe(false);
    expect(new Set(FILTERS.map((filter) => filter.id)).size).toBe(FILTERS.length);
  });
  it('scale toward no change with their strength', () => {
    expect(filterAdjustments('vivid', 50).saturation).toBe(11);
    expect(filterAdjustments('fade', 50).curves.rgb).toEqual([[0, 17], [128, 130], [255, 246]]);
    expect(isNeutral(filterAdjustments('noir', 0))).toBe(true);
    expect(isNeutral(filterAdjustments('unknown'))).toBe(true);
  });
});
