// utils/studio-size.js: compressing to a size in the Media studio.
import { describe, it, expect } from 'vitest';
import { planCompression, estimateBytes, correctedBitrate, scaleToShortSide, qualityVideoBitrate, qualityAudioBitrate, SIZE_PRESETS } from '../../utils/studio-size.js';

describe('planCompression', () => {
  it('fits a minute of 1080p in 25 MB at its own size, the estimate under the target', () => {
    const plan = planCompression({ targetBytes: 25e6, duration: 60, width: 1920, height: 1080, frameRate: 30 });
    expect(plan).toMatchObject({ width: 1920, height: 1080, scaled: false, audioBitrate: 128e3, tooSmall: false });
    expect(plan.videoBitrate).toBeGreaterThan(2.8e6);
    expect(plan.estimate).toBeLessThan(25e6);
    expect(plan.estimate).toBeGreaterThan(22e6);
  });

  it('walks down the ladder when the bitrate is too thin for the picture, with less for the sound', () => {
    const plan = planCompression({ targetBytes: 8e6, duration: 60, width: 1920, height: 1080, frameRate: 30 });
    expect(plan).toMatchObject({ width: 854, height: 480, scaled: true, audioBitrate: 96e3 });
    expect(plan.estimate).toBeLessThan(8e6);
  });

  it('measures the ladder on the short side of an upright video', () => {
    const plan = planCompression({ targetBytes: 10e6, duration: 60, width: 1080, height: 1920, frameRate: 30 });
    expect(Math.min(plan.width, plan.height)).toBeLessThan(1080);
    expect(plan.height).toBeGreaterThan(plan.width);
  });

  it('keeps under a cap on the short side (WhatsApp’s 720p) even with room to spare', () => {
    const whatsapp = SIZE_PRESETS.find((preset) => preset.id === 'whatsapp');
    const plan = planCompression({ targetBytes: whatsapp.megabytes * 1e6, duration: 10, width: 1920, height: 1080, maxHeight: whatsapp.maxHeight });
    expect(plan).toMatchObject({ width: 1280, height: 720, scaled: true });
  });

  it('needs fewer bits a pixel with a newer codec', () => {
    const options = { targetBytes: 10e6, duration: 60, width: 1920, height: 1080, frameRate: 30 };
    expect(planCompression({ ...options, videoCodec: 'av1' }).height).toBeGreaterThan(planCompression(options).height);
  });

  it('gives sound only the whole room', () => {
    const plan = planCompression({ targetBytes: 8e6, duration: 600 });
    expect(plan.videoBitrate).toBe(0);
    expect(plan.audioBitrate).toBeGreaterThan(90e3);
    expect(plan.estimate).toBeLessThan(8e6);
  });

  it('says when even the smallest picture can’t fit', () => {
    const plan = planCompression({ targetBytes: 8e6, duration: 7200, width: 1920, height: 1080 });
    expect(plan.tooSmall).toBe(true);
    expect(plan.height).toBe(360);
  });

  it('keeps sizes even', () => {
    expect(scaleToShortSide(1000, 563, 360)).toEqual({ width: 640, height: 360 });
    expect(scaleToShortSide(641, 359, 720)).toEqual({ width: 642, height: 360 });
  });
});

describe('correctedBitrate', () => {
  it('lowers the picture’s bitrate by how much the first try overshot', () => {
    const plan = { videoBitrate: 1e6, audioBitrate: 128e3 };
    const lower = correctedBitrate(plan, 12e6, 10e6, 60);
    expect(lower).toBeLessThan(1e6 * (10 / 12));
    expect(estimateBytes(60, lower, 128e3)).toBeLessThan(10e6);
  });
});

describe('estimates', () => {
  it('adds the container to the bitrates', () => {
    expect(estimateBytes(10, 1e6, 0)).toBeGreaterThan(1.25e6);
    expect(estimateBytes(10, 1e6, 0)).toBeLessThan(1.3e6);
  });

  it('follow Mediabunny’s quality levels', () => {
    expect(qualityVideoBitrate('avc', 1920, 1080, 'high')).toBeGreaterThan(qualityVideoBitrate('avc', 1280, 720, 'high'));
    expect(qualityVideoBitrate('av1', 1920, 1080, 'high')).toBeLessThan(qualityVideoBitrate('avc', 1920, 1080, 'high'));
    expect(qualityVideoBitrate('avc', 1920, 1080, 'low')).toBeLessThan(qualityVideoBitrate('avc', 1920, 1080, 'high'));
    expect(qualityAudioBitrate('pcm-s16', 2)).toBe(1411e3);
    expect(qualityAudioBitrate('aac', 2, 'high')).toBeGreaterThan(qualityAudioBitrate('aac', 1, 'high'));
  });
});
