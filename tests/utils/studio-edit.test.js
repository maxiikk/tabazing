// utils/studio-edit.js: the Media studio’s tools made into the export’s plain numbers, and what the export should give.
import { describe, it, expect } from 'vitest';
import {
  defaultEdit, formatOf, cutOf, pictureOf, fastCutPossible, canReverse, durationOf, exportEdit, exportEstimate, codecsOf,
} from '../../utils/studio-edit.js';

const VIDEO = {
  extension: 'mp4', duration: 120, size: 60e6, hasVideo: true, hasAudio: true, width: 1920, height: 1080, frameRate: 30,
  videoCodec: 'avc', videoBitrate: 3.8e6, audioCodec: 'aac', audioBitrate: 128e3, sampleRate: 48000, channels: 2,
};
const SONG = { extension: 'mp3', duration: 200, size: 4e6, hasVideo: false, hasAudio: true, audioCodec: 'mp3', audioBitrate: 160e3, sampleRate: 44100, channels: 2 };
const edit = (changes) => ({ ...defaultEdit(), ...changes });

describe('the cut', () => {
  it('is the whole file until the handles move, and stays in it', () => {
    expect(cutOf(defaultEdit(), VIDEO)).toEqual({ start: 0, end: 120 });
    expect(cutOf(edit({ start: 10, end: 500 }), VIDEO)).toEqual({ start: 10, end: 120 });
    expect(durationOf(edit({ start: 10, end: 30, speed: 2 }), VIDEO)).toBe(10);
  });

  it('copies the tracks when nothing else changes, else is exact', () => {
    expect(fastCutPossible(edit({ start: 10, end: 30 }), VIDEO)).toBe(true);
    expect(exportEdit(edit({ start: 10, end: 30 }), VIDEO)).toMatchObject({ exact: false, soundChanges: false, trim: { start: 10, end: 30 } });
    expect(exportEdit(edit({ start: 10, end: 30, cut: 'exact' }), VIDEO).exact).toBe(true);
    expect(exportEdit(edit({ rotate: 90 }), VIDEO).exact).toBe(true);
    expect(exportEdit(edit({ loudness: 'streaming' }), VIDEO)).toMatchObject({ exact: false, soundChanges: true });
  });
});

describe('the format', () => {
  it('keeps the file’s own unless one is chosen; WhatsApp’s is MP4', () => {
    expect(formatOf(defaultEdit(), VIDEO)).toBe('mp4');
    expect(formatOf(edit({ to: 'webm' }), VIDEO)).toBe('webm');
    expect(formatOf(edit({ to: 'webm', compress: 'whatsapp' }), VIDEO)).toBe('mp4');
    expect(formatOf(edit({ to: 'mp3', compress: 'whatsapp' }), VIDEO)).toBe('mp3');
    expect(formatOf(defaultEdit(), SONG)).toBe('mp3');
  });

  it('plans with the format’s usual codecs', () => {
    expect(codecsOf(edit({ to: 'webm' }), VIDEO)).toEqual({ video: 'vp9', audio: 'opus' });
    expect(codecsOf(edit({ compress: 'whatsapp', to: 'mkv' }), VIDEO)).toEqual({ video: 'avc', audio: 'aac' });
  });
});

describe('the picture', () => {
  it('is turned, cropped and resized', () => {
    expect(pictureOf(edit({ rotate: 90 }), VIDEO)).toEqual({ width: 1080, height: 1920 });
    expect(pictureOf(edit({ crop: { left: 420, top: 0, width: 1080, height: 1080 }, size: '720' }), VIDEO)).toEqual({ width: 720, height: 720 });
    expect(pictureOf(edit({ to: 'm4a' }), VIDEO)).toBeNull();
  });

  it('is exported in even pixels, with turns and flips', () => {
    const done = exportEdit(edit({ crop: { left: 1, top: 1, width: 607.5, height: 1079 }, flipHorizontal: true }), VIDEO);
    expect(done).toMatchObject({ crop: { left: 2, top: 0, width: 608, height: 1080 }, width: 608, height: 1080, flipHorizontal: true, exact: true });
  });

  it('isn’t cropped when the box is the whole frame', () => {
    expect(exportEdit(edit({ crop: { left: 0, top: 0, width: 1920, height: 1080 } }), VIDEO).crop).toBeNull();
  });
});

describe('reversing', () => {
  it('only takes short clips', () => {
    expect(canReverse(edit({ start: 0, end: 60 }), VIDEO)).toBe(true);
    expect(canReverse(defaultEdit(), VIDEO)).toBe(false);
    expect(exportEdit(edit({ reverse: true }), VIDEO).reverse).toBe(false);
    expect(canReverse(edit({ end: 30 }), { ...VIDEO, width: 3840, height: 2160 })).toBe(false);
  });
});

describe('the sound', () => {
  it('exports the loudness target, the silences and the fades', () => {
    const done = exportEdit(edit({ loudness: 'podcast', trimSilence: true, removeSilence: true, fadeIn: 1 }), SONG);
    expect(done).toMatchObject({ loudness: { mode: 'lufs', target: -16 }, silence: { threshold: -50, minimum: 0.5, middle: true }, fadeIn: 1, limiter: true });
  });

  it('only leaves silences out of the middle of sound alone', () => {
    expect(exportEdit(edit({ removeSilence: true }), VIDEO).silence.middle).toBe(false);
    expect(exportEdit(edit({ removeSilence: true, to: 'm4a' }), VIDEO).silence.middle).toBe(true);
  });
});

describe('exportEstimate', () => {
  it('fits a size target under it', () => {
    const estimate = exportEstimate(edit({ compress: 'discord', start: 0, end: 60 }), VIDEO);
    expect(estimate.bytes).toBeLessThanOrEqual(25e6);
    expect(estimate.plan.videoBitrate).toBeGreaterThan(0);
    expect(estimate).toMatchObject({ width: 1920, height: 1080, duration: 60 });
  });

  it('weighs a copied cut as its share of the file', () => {
    expect(exportEstimate(edit({ start: 0, end: 60 }), VIDEO).bytes).toBe(30e6);
  });

  it('weighs a custom size target', () => {
    const estimate = exportEstimate(edit({ compress: 'custom', customMegabytes: 5 }), SONG);
    expect(estimate.bytes).toBeLessThanOrEqual(5e6);
    expect(estimate.width).toBe(0);
  });
});
