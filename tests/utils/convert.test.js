// utils/convert.js: the options convertMedia refuses (what converts to what: canConvert, in media-files.test.js).
// The conversions themselves need WebCodecs, which jsdom doesn't have: tests/e2e/convert.e2e.js runs them in Chrome.
import { describe, it, expect } from 'vitest';
import { convertMedia, editConversionOptions } from '../../utils/convert.js';
import { Quality } from '../../utils/vendor/mediabunny.js';

describe('convertMedia', () => {
  it('rejects a format it doesn’t know', async () => {
    await expect(convertMedia(new Blob(['x']), { to: 'avi' })).rejects.toThrow(new TypeError('Unknown format: avi'));
  });

  it('rejects with the reason of a signal already aborted, before reading the file', async () => {
    const controller = new AbortController();
    const reason = new Error('stopped');
    controller.abort(reason);
    await expect(convertMedia(new Blob(['x']), { to: 'mp4', signal: controller.signal })).rejects.toBe(reason);
  });
});

describe('editConversionOptions', () => {
  const VIDEO = { extension: 'mp4', duration: 120, hasVideo: true, hasAudio: true, width: 1920, height: 1080, sampleRate: 48000, channels: 2 };
  const base = { to: 'mp4', trim: { start: 10, end: 40 }, exact: false, soundChanges: false, crop: null, rotate: 0, flipHorizontal: false, flipVertical: false, speed: 1, reverse: false, mute: false, videoCodec: '', audioCodec: '', quality: 'high', target: 0, loudness: null, limiter: true, silence: null, fadeIn: 0, fadeOut: 0 };
  const options = (changes, extra) => editConversionOptions({ ...base, ...changes }, VIDEO, extra);

  it('copies a fast cut as it is', () => {
    expect(options({})).toEqual({ trim: { start: 10, end: 40 }, video: {}, audio: {} });
  });

  it('cuts exactly by encoding everything again', () => {
    const result = options({ exact: true });
    expect(result.copy).toBe(false);
    expect(result.video).toMatchObject({ forceTranscode: true, quality: expect.any(Quality) });
    expect(result.audio).toMatchObject({ forceTranscode: true, quality: expect.any(Quality) });
  });

  it('turns, flips, crops and resizes the picture', () => {
    const result = options({ exact: true, rotate: 90, flipVertical: true, crop: { left: 0, top: 419, width: 1080, height: 1079 }, width: 720, height: 720 });
    expect(result.video).toMatchObject({ rotate: 270, flip: true, crop: { left: 0, top: 420, width: 1080, height: 1080 }, width: 720, height: 720, fit: 'fill' });
  });

  it('leaves the size alone when it is the crop’s', () => {
    const result = options({ exact: true, crop: { left: 0, top: 0, width: 1080, height: 1080 }, width: 1080, height: 1080 });
    expect(result.video.width).toBeUndefined();
  });

  it('takes the size and the bitrates of a size target', () => {
    const result = options({ exact: true, soundChanges: true, target: 8e6 }, { width: 854, height: 480, videoBitrate: 900e3, audioBitrate: 96e3 });
    expect(result.video).toMatchObject({ width: 854, height: 480 });
    expect(result.video.quality).toBeInstanceOf(Quality);
    expect(result.audio.quality).toBeInstanceOf(Quality);
  });

  it('retimes the frames for a speed, dropping those over 60 a second', () => {
    const { video } = options({ exact: true, speed: 4 });
    const frame = (timestamp) => {
      const sample = { timestamp, duration: 1 / 30, setTimestamp(value) { this.timestamp = value; }, setDuration(value) { this.duration = value; } };
      return sample;
    };
    const kept = [0, 1 / 30, 2 / 30, 3 / 30, 4 / 30].map((timestamp) => video.process(frame(timestamp))).filter(Boolean);
    expect(kept.map((sample) => sample.timestamp)).toEqual([0, 2 / 120, 4 / 120]);
    expect(kept[0].duration).toBeCloseTo(1 / 120);
  });

  it('changes the sound with its effects, and only then', () => {
    expect(options({ soundChanges: true, speed: 1 }, { gain: 0 }).audio.process).toBeUndefined();
    const { audio } = options({ soundChanges: true, loudness: { mode: 'lufs', target: -14 } }, { gain: 6 });
    expect(audio).toMatchObject({ forceTranscode: true, processedNumberOfChannels: 2, processedSampleRate: 48000 });
    expect(audio.process).toEqual(expect.any(Function));
  });

  it('mutes, and drops the picture of a sound format', () => {
    expect(options({ mute: true }).audio).toEqual({ discard: true });
    expect(options({ to: 'mp3' }).video).toEqual({ discard: true });
  });

  it('moves the cut past the silences found', () => {
    expect(options({}, { trim: { start: 11.5, end: 38 } }).trim).toEqual({ start: 11.5, end: 38 });
  });

  it('makes frequent key frames and bakes the rotation in, for a clip to reverse', () => {
    expect(options({ exact: true, reverse: true }).video).toMatchObject({ keyFrameInterval: 0.5, allowTransformationMetadata: false, forceTranscode: true });
  });
});
