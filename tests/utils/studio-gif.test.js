// utils/studio-gif.js: the GIF maker's numbers (size, frames and their delays, loops, size estimate, warnings, preview, dithering).
import { describe, it, expect } from 'vitest';
import { gifSize, gifFrames, gifRepeat, estimateGifBytes, gifWarnings, sampleFrames, ditherIndexes, GIF_LIMITS } from '../../utils/studio-gif.js';

const sum = (values) => values.reduce((total, value) => total + value, 0);

describe('the GIF’s size', () => {
  it('takes the width chosen, keeps the shape and never makes it wider than the picture', () => {
    const picture = { width: 1920, height: 1080 };
    expect(gifSize(picture, '480')).toEqual({ width: 480, height: 270 });
    expect(gifSize(picture, 320)).toEqual({ width: 320, height: 180 });
    expect(gifSize(picture, 'original')).toEqual({ width: 1920, height: 1080 });
    expect(gifSize(picture, 'custom', 4000)).toEqual({ width: 1920, height: 1080 });
    expect(gifSize(picture, 'custom', 0)).toEqual({ width: 1920, height: 1080 });
    expect(gifSize({ width: 400, height: 300 }, '640')).toEqual({ width: 400, height: 300 });
  });
});

describe('the GIF’s frames', () => {
  it('a frame every 1/rate second of the cut, the delays (whole hundredths) adding up to its length', () => {
    const { times, delays, duration } = gifFrames({ start: 2, end: 4, rate: 10 });
    expect(duration).toBe(2);
    expect(times).toHaveLength(20);
    expect(times[0]).toBe(2);
    expect(times[19]).toBeCloseTo(3.9);
    expect(sum(delays)).toBe(2000);
    expect(delays.every((delay) => delay % 10 === 0)).toBe(true);
  });

  it('a rate that doesn’t divide 100 spreads the rounding: 15 a second lasts one second', () => {
    const { delays } = gifFrames({ start: 0, end: 1, rate: 15 });
    expect(delays).toHaveLength(15);
    expect(new Set(delays)).toEqual(new Set([60, 70]));
    expect(sum(delays)).toBe(1000);
  });

  it('sped up, the GIF is shorter and its frames further apart in the source', () => {
    const { times, duration } = gifFrames({ start: 0, end: 4, speed: 2, rate: 10 });
    expect(duration).toBe(2);
    expect(times).toHaveLength(20);
    expect(times[1]).toBeCloseTo(0.2);
    expect(times[19]).toBeCloseTo(3.8);
  });

  it('plays forever, once or N times (gifenc counts the plays after the first)', () => {
    expect(gifRepeat(0)).toBe(0);
    expect(gifRepeat(1)).toBe(-1);
    expect(gifRepeat(3)).toBe(2);
  });

  it('the quick preview takes a few frames spread over all, each showing as long as those it stands for', () => {
    const all = gifFrames({ start: 0, end: 2, rate: 10 });
    const picked = sampleFrames(all, 8);
    expect(picked.times).toHaveLength(8);
    expect(picked.times[0]).toBe(0);
    expect(sum(picked.delays)).toBe(sum(all.delays));
    expect(sampleFrames(all, 50).times).toEqual(all.times);
  });
});

describe('how big it comes out', () => {
  it('grows with the frames, the pixels and the colours; dithered ones compress worse', () => {
    const base = { width: 480, height: 270, frames: 50, colors: 128, dither: false };
    const bytes = estimateGifBytes(base);
    expect(bytes).toBeGreaterThan(480 * 270 * 50 * 0.3);
    expect(bytes).toBeLessThan(480 * 270 * 50);
    expect(estimateGifBytes({ ...base, frames: 100 })).toBeGreaterThan(bytes * 1.9);
    expect(estimateGifBytes({ ...base, colors: 32 })).toBeLessThan(bytes);
    expect(estimateGifBytes({ ...base, dither: true })).toBeGreaterThan(bytes);
  });

  it('warns when long or big, refuses too many frames', () => {
    expect(gifWarnings({ duration: 10, bytes: 1e6, frames: 100 })).toEqual({ long: false, big: false, refused: false });
    expect(gifWarnings({ duration: GIF_LIMITS.seconds + 1, bytes: GIF_LIMITS.bytes + 1, frames: GIF_LIMITS.frames + 1 })).toEqual({ long: true, big: true, refused: true });
  });
});

describe('dithering', () => {
  it('a colour of the palette is that colour; a grey between black and white is spread over both, about half each', () => {
    const palette = [[0, 0, 0], [255, 255, 255]];
    const size = 16;
    const grey = new Uint8ClampedArray(size * size * 4).fill(128);
    const indexes = ditherIndexes(grey, size, size, palette);
    const white = sum([...indexes]);
    expect(white).toBeGreaterThan(size * size * 0.4);
    expect(white).toBeLessThan(size * size * 0.6);

    const black = new Uint8ClampedArray(size * size * 4);
    expect([...ditherIndexes(black, size, size, palette)].every((index) => index === 0)).toBe(true);
  });
});
