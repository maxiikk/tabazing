// utils/studio-merge.js: how clips are joined (copied or encoded), the music mixed, the sound brought to one rate.
import { describe, it, expect } from 'vitest';
import { mergePlan, mergeEstimate, mergeDuration, mixGains, musicPosition, mapChannels, Resampler, fitRect } from '../../utils/studio-merge.js';

const CLIP = {
  hasVideo: true, hasAudio: true, videoCodec: 'avc', videoConfig: 'avc1.64001f', width: 1280, height: 720, frameRate: 30,
  audioCodec: 'aac', sampleRate: 48000, channels: 2,
};
const FORMAT = { videoCodecs: ['avc', 'hevc'], audioCodecs: ['aac', 'opus'] };

describe('the plan', () => {
  it('clips alike are copied as they are', () => {
    expect(mergePlan([CLIP, { ...CLIP }], FORMAT)).toMatchObject({ video: 'copy', audio: 'copy', why: '', width: 1280, height: 720, frameRate: 30 });
  });

  it('clips of other sizes, frame rates or codec setups are encoded at the first one’s size (or the largest)', () => {
    const big = { ...CLIP, width: 1920, height: 1080 };
    expect(mergePlan([CLIP, big], FORMAT)).toMatchObject({ video: 'encode', audio: 'copy', why: 'differ', width: 1280, height: 720 });
    expect(mergePlan([CLIP, big], { ...FORMAT, size: 'largest' })).toMatchObject({ width: 1920, height: 1080 });
    expect(mergePlan([CLIP, { ...CLIP, frameRate: 25 }], FORMAT).video).toBe('encode');
    expect(mergePlan([CLIP, { ...CLIP, frameRate: 29.97 }], FORMAT).video).toBe('copy');
    expect(mergePlan([CLIP, { ...CLIP, videoConfig: 'avc1.4d401f' }], FORMAT).video).toBe('encode');
  });

  it('a cropped first clip sets the size, and everything is encoded', () => {
    const plan = mergePlan([CLIP, { ...CLIP }], { ...FORMAT, pictureChanges: true, picture: { width: 721, height: 721 } });
    expect(plan).toMatchObject({ video: 'encode', why: 'edits', width: 722, height: 722 });
  });

  it('music, sound edits or muting encode the sound; muted clips with no music have none', () => {
    expect(mergePlan([CLIP, CLIP], { ...FORMAT, music: true })).toMatchObject({ video: 'copy', audio: 'encode' });
    expect(mergePlan([CLIP, CLIP], { ...FORMAT, soundChanges: true }).audio).toBe('encode');
    expect(mergePlan([CLIP, CLIP], { ...FORMAT, mute: true }).audio).toBe('none');
    expect(mergePlan([CLIP, { ...CLIP, sampleRate: 44100 }], FORMAT)).toMatchObject({ audio: 'encode', sampleRate: 48000 });
  });

  it('a codec the format can’t hold is encoded; a clip without sound makes the sound encoded', () => {
    expect(mergePlan([{ ...CLIP, videoCodec: 'vp9' }, { ...CLIP, videoCodec: 'vp9' }], FORMAT)).toMatchObject({ video: 'encode', why: 'format' });
    expect(mergePlan([CLIP, { ...CLIP, hasAudio: false }], FORMAT).audio).toBe('encode');
  });

  it('sound only: no picture', () => {
    expect(mergePlan([CLIP, CLIP], { ...FORMAT, kind: 'audio' })).toMatchObject({ video: 'none', audio: 'copy' });
  });
});

describe('the estimate', () => {
  it('copied clips weigh their share of their file; encoded ones what their bitrate gives', () => {
    const clips = [{ ...CLIP, start: 0, end: 5, duration: 10, size: 10e6 }, { ...CLIP, start: 2, end: 4, duration: 4, size: 2e6 }];
    expect(mergeDuration(clips)).toBe(7);
    expect(mergeEstimate(clips, mergePlan(clips, FORMAT))).toBe(6e6);
    const encoded = mergeEstimate(clips, { ...mergePlan(clips, FORMAT), video: 'encode' });
    expect(encoded).toBeGreaterThan(1e5);
    expect(mergeEstimate(clips, { ...mergePlan(clips, FORMAT), video: 'encode' }, { quality: 'low' })).toBeLessThan(encoded);
  });
});

describe('the music', () => {
  it('mixed under the clips’ sound or replacing it, each at its volume, fading out at the end', () => {
    expect(mixGains({ mode: 'mix', soundVolume: 0.8, musicVolume: 0.5, duration: 10 }, 3)).toEqual({ sound: 0.8, music: 0.5 });
    expect(mixGains({ mode: 'replace', soundVolume: 0.8, musicVolume: 1, duration: 10 }, 3)).toEqual({ sound: 0, music: 1 });
    expect(mixGains({ musicVolume: 1, fadeOut: 2, duration: 10 }, 7)).toEqual({ sound: 1, music: 1 });
    expect(mixGains({ musicVolume: 1, fadeOut: 2, duration: 10 }, 9).music).toBeCloseTo(0.5);
    expect(mixGains({ musicVolume: 1, fadeOut: 2, duration: 10 }, 10).music).toBe(0);
  });

  it('loops round, or ends', () => {
    expect(musicPosition(3, 10, false)).toBe(3);
    expect(musicPosition(13, 10, true)).toBe(3);
    expect(musicPosition(13, 10, false)).toBe(-1);
    expect(musicPosition(1, 0, true)).toBe(-1);
  });
});

describe('the sound', () => {
  it('one channel copied to two, two averaged to one', () => {
    const mono = new Float32Array([0.5, -0.5]);
    expect(mapChannels([mono], 2)).toEqual([mono, mono]);
    expect([...mapChannels([new Float32Array([1, 0]), new Float32Array([0, 0])], 1)[0]]).toEqual([0.5, 0]);
  });

  it('resampled as it streams: half the samples at half the rate, a steady line stays steady across the pieces', () => {
    const resampler = new Resampler(48000, 24000);
    let count = 0;
    const values = [];
    for (let piece = 0; piece < 10; piece++) {
      const ramp = Float32Array.from({ length: 480 }, (_, i) => piece * 480 + i);
      const [out] = resampler.push([ramp]);
      count += out.length;
      values.push(...out);
    }
    expect(Math.abs(count - 2400)).toBeLessThanOrEqual(1);
    for (let i = 1; i < values.length; i++) expect(values[i] - values[i - 1]).toBeCloseTo(2);
  });

  it('upsampled, twice the samples', () => {
    const resampler = new Resampler(22050, 44100);
    let count = 0;
    for (let piece = 0; piece < 4; piece++) count += resampler.push([new Float32Array(1000)])[0].length;
    expect(Math.abs(count - 8000)).toBeLessThanOrEqual(2);
  });
});

describe('fitting a picture in the box', () => {
  it('letterboxed (contain) or filling it (cover), centred', () => {
    expect(fitRect(1920, 1080, 1080, 1080)).toEqual({ x: 0, y: 236.25, width: 1080, height: 607.5 });
    const cover = fitRect(1920, 1080, 1080, 1080, 'cover');
    expect(cover.height).toBe(1080);
    expect(cover.x).toBeCloseTo(-420);
  });
});
