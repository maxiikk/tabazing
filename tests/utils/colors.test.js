import { describe, it, expect } from 'vitest';
import {
  RECENT_COLORS_MAX, addRecentColor, codeFormats, colorTexts, contrastGrades, contrastRatio, hslToRgb, nearestName, paletteOf, parseColor,
  rgbToHsl, rgbToOklch, toHex, variableName,
} from '../../utils/colors.js';

describe('colours', () => {
  it('reads the colours CSS writes', () => {
    expect(parseColor('#f00')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseColor('#11223344')).toMatchObject({ r: 17, g: 34, b: 51 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('hsl(120 100% 50%)')).toEqual({ r: 0, g: 255, b: 0, a: 1 });
    expect(parseColor('color(srgb 1 0 0.5)')).toEqual({ r: 255, g: 0, b: 128, a: 1 });
    expect(parseColor('transparent').a).toBe(0);
    expect(parseColor('not a colour')).toBeNull();
  });

  it('writes a colour as HEX, RGB, HSL and OKLCH', () => {
    expect(colorTexts(parseColor('#ff0000'))).toEqual({ hex: '#FF0000', rgb: 'rgb(255, 0, 0)', hsl: 'hsl(0, 100%, 50%)', oklch: 'oklch(62.8% 0.258 29.2)' });
    expect(toHex({ r: 1, g: 2, b: 254 })).toBe('#0102FE');
    expect(rgbToOklch({ r: 255, g: 255, b: 255 }).l).toBeCloseTo(1, 3);
  });

  it('turns HSL back into the same RGB', () => {
    for (const color of [{ r: 12, g: 200, b: 99 }, { r: 250, g: 250, b: 3 }, { r: 128, g: 128, b: 128 }]) {
      expect(hslToRgb(rgbToHsl(color))).toMatchObject(color);
    }
  });

  it('measures contrast as WCAG does, with its grades', () => {
    expect(contrastRatio(parseColor('#fff'), parseColor('#000'))).toBeCloseTo(21, 5);
    expect(contrastRatio(parseColor('#777'), parseColor('#fff'))).toBeCloseTo(4.48, 2);
    expect(contrastGrades(4.6)).toEqual({ aa: true, aaa: false, aaLarge: true, aaaLarge: true });
    expect(contrastGrades(3.2)).toEqual({ aa: false, aaa: false, aaLarge: true, aaaLarge: false });
  });

  it('names a colour after the nearest CSS colour', () => {
    expect(nearestName(parseColor('#ff6347'))).toBe('tomato');
    expect(nearestName(parseColor('#fe6448'))).toBe('tomato');
    expect(variableName(parseColor('#0000fe'))).toBe('--color-blue');
  });

  it('writes the colour as code for other tools', () => {
    const formats = Object.fromEntries(codeFormats(parseColor('#ff0000')).map(({ id, value }) => [id, value]));
    expect(formats).toMatchObject({ 'css-variable': '--color-red: #FF0000;', tailwind: 'bg-[#FF0000]', compose: 'Color(0xFFFF0000)', glsl: 'vec3(1, 0, 0)' });
  });

  it('keeps the recent colours newest first, once each, the last 24', () => {
    expect(addRecentColor(['#111111', '#FF0000'], '#ff0000')).toEqual(['#FF0000', '#111111']);
    let recent = [];
    for (let i = 0; i < 30; i++) recent = addRecentColor(recent, toHex({ r: i, g: 0, b: 0 }));
    expect(recent).toHaveLength(RECENT_COLORS_MAX);
    expect(recent[0]).toBe('#1D0000');
  });

  it('makes a page’s palette: alike colours merged, most used first, see-through ones left out', () => {
    expect(paletteOf([
      { color: 'rgb(255, 0, 0)', weight: 5 }, { color: 'rgb(254, 0, 0)', weight: 3 }, { color: 'rgb(0, 0, 255)', weight: 10 }, { color: 'rgba(0, 0, 0, 0)', weight: 99 },
    ])).toEqual([{ hex: '#0000FF', weight: 10 }, { hex: '#FF0000', weight: 8 }]);
  });
});
