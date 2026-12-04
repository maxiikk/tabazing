// utils/audio-effects.js: the Media studio’s sound effects (speed, gain, limiter, fades, silences left out).
import { describe, it, expect } from 'vitest';
import { TimeStretch, Limiter, soundEffects } from '../../utils/audio-effects.js';
import { toGain, toDecibels } from '../../utils/loudness.js';

const RATE = 48000;
const tone = (seconds, frequency = 440, amplitude = 0.5) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / RATE));
// The frequency of a stretch of sine, from its rising zero crossings.
function frequencyOf(plane) {
  let crossings = 0;
  for (let i = 1; i < plane.length; i++) if (plane[i - 1] < 0 && plane[i] >= 0) crossings++;
  return crossings / (plane.length / RATE);
}
// Everything a stream of effects gives for a sound pushed in pieces.
function run(effect, plane, piece = 4800) {
  const out = [];
  for (let at = 0; at < plane.length; at += piece) out.push(...effect([plane.slice(at, at + piece)], at / RATE)[0]);
  return Float32Array.from(out);
}

describe('TimeStretch', () => {
  for (const speed of [2, 0.5, 1.5]) {
    it(`plays at ${speed}× keeping the pitch`, () => {
      const stretch = new TimeStretch(RATE, 1, speed);
      const out = run((planes) => stretch.push(planes), tone(4));
      expect(out.length / RATE).toBeGreaterThan(4 / speed - 0.15);
      expect(out.length / RATE).toBeLessThan(4 / speed + 0.05);
      expect(frequencyOf(out.subarray(RATE / 2, out.length - RATE / 2))).toBeGreaterThan(430);
      expect(frequencyOf(out.subarray(RATE / 2, out.length - RATE / 2))).toBeLessThan(450);
    });
  }

  it('keeps the level', () => {
    const stretch = new TimeStretch(RATE, 1, 1.25);
    const out = run((planes) => stretch.push(planes), tone(2));
    const peak = out.subarray(RATE / 4).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(peak).toBeGreaterThan(0.45);
    expect(peak).toBeLessThan(0.55);
  });
});

describe('Limiter', () => {
  it('keeps the peaks under the ceiling', () => {
    const plane = tone(1, 440, 2);
    new Limiter(RATE, -1).process([plane]);
    const peak = plane.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(toDecibels(peak)).toBeLessThanOrEqual(-1 + 1e-6);
  });

  it('leaves quiet sound alone', () => {
    const plane = tone(1, 440, 0.5);
    const before = plane.slice();
    new Limiter(RATE, -1).process([plane]);
    expect(plane).toEqual(before);
  });
});

describe('soundEffects', () => {
  it('is nothing when nothing is asked', () => {
    expect(soundEffects({ sampleRate: RATE, channels: 2 })).toBeNull();
  });

  it('applies a gain', () => {
    const out = run(soundEffects({ sampleRate: RATE, channels: 1, gain: 6 }), tone(0.5, 440, 0.25));
    const peak = out.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(peak).toBeCloseTo(0.25 * toGain(6), 2);
  });

  it('fades in from silence and out to it', () => {
    const out = run(soundEffects({ sampleRate: RATE, channels: 1, fadeIn: 0.5, fadeOut: 0.5, duration: 2 }), Float32Array.from({ length: 2 * RATE }, () => 1));
    expect(out[0]).toBe(0);
    expect(out[RATE / 4]).toBeCloseTo(0.5, 2);
    expect(out[RATE]).toBe(1);
    expect(out[2 * RATE - 1]).toBeLessThan(0.001);
  });

  it('leaves out the removed stretches', () => {
    const plane = Float32Array.from({ length: 3 * RATE }, (_, i) => (i < RATE ? 1 : i < 2 * RATE ? 0 : 2));
    const out = run(soundEffects({ sampleRate: RATE, channels: 1, removed: [{ start: 1, end: 2 }] }), plane);
    expect(out.length).toBe(2 * RATE);
    expect(out.includes(0)).toBe(false);
  });
});
