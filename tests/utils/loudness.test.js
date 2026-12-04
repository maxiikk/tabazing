// utils/loudness.js: integrated loudness (ITU-R BS.1770 / EBU Tech 3341’s test signals), true peak and silences.
import { describe, it, expect } from 'vitest';
import { LoudnessMeter, SilenceFinder, gainFor, silenceCuts, toGain } from '../../utils/loudness.js';

const RATE = 48000;
// `seconds` of a sine at `db` dBFS, `channels` planes alike.
function sine(seconds, db, { frequency = 997, channels = 1, phase = 0 } = {}) {
  const amplitude = toGain(db);
  const plane = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / RATE + phase));
  return Array.from({ length: channels }, () => plane.slice());
}
const silence = (seconds, channels = 1) => Array.from({ length: channels }, () => new Float32Array(Math.round(seconds * RATE)));
function measure(pieces, channels) {
  const meter = new LoudnessMeter(RATE, channels);
  // (pushed in odd-sized pieces, as decoders give them)
  for (const planes of pieces) for (let at = 0; at < planes[0].length; at += 1777) meter.push(planes.map((plane) => plane.subarray(at, at + 1777)));
  return meter.result();
}

describe('LoudnessMeter', () => {
  it('reads a full-scale 997 Hz sine in one channel as −3.01 LUFS', () => {
    expect(measure([sine(5, 0)], 1).integrated).toBeCloseTo(-3.01, 1);
  });

  it('reads EBU Tech 3341’s stereo sine at −23 dBFS as −23 LUFS', () => {
    expect(measure([sine(20, -23, { channels: 2 })], 2).integrated).toBeCloseTo(-23, 1);
  });

  it('leaves the quieter parts out by the relative gate (EBU Tech 3341, case 3)', () => {
    const result = measure([sine(10, -36, { channels: 2 }), sine(60, -23, { channels: 2 }), sine(10, -36, { channels: 2 })], 2);
    expect(result.integrated).toBeCloseTo(-23, 1);
  });

  it('leaves silence out by the absolute gate', () => {
    // (the blocks across the edges of the tone count, a little quieter: as with any BS.1770 meter)
    expect(measure([silence(10, 2), sine(10, -23, { channels: 2 }), silence(10, 2)], 2).integrated).toBeCloseTo(-23, 0);
    expect(measure([silence(3)], 1).integrated).toBe(-Infinity);
  });

  it('finds the true peak between the samples', () => {
    // A quarter of the sample rate, 45° out: every sample at 0.707, the wave reaching 1.
    const result = measure([sine(1, 0, { frequency: RATE / 4, phase: Math.PI / 4 })], 1);
    expect(result.samplePeak).toBeCloseTo(-3.01, 1);
    expect(result.truePeak).toBeGreaterThan(-0.6);
    expect(measure([sine(1, -6)], 1).truePeak).toBeCloseTo(-6, 1);
  });

  it('counts the duration', () => {
    expect(measure([sine(2.5, -20)], 1).duration).toBeCloseTo(2.5, 5);
  });
});

describe('gainFor', () => {
  it('brings the loudness or the true peak to the target', () => {
    expect(gainFor({ integrated: -20, truePeak: -3 }, { mode: 'lufs', target: -14 })).toBe(6);
    expect(gainFor({ integrated: -20, truePeak: -3 }, { mode: 'peak', target: -1 })).toBe(2);
  });

  it('does nothing to silence and stays within reason', () => {
    expect(gainFor({ integrated: -Infinity, truePeak: -Infinity }, { mode: 'lufs', target: -14 })).toBe(0);
    expect(gainFor({ integrated: -69, truePeak: -60 }, { mode: 'lufs', target: -14 })).toBe(40);
  });
});

describe('SilenceFinder', () => {
  function find(pieces, options) {
    const finder = new SilenceFinder(RATE, options);
    for (const planes of pieces) finder.push(planes);
    return finder.result();
  }

  it('finds the stretches under the threshold that last long enough', () => {
    const result = find([sine(1, -20), silence(1), sine(1, -20), silence(0.2), sine(1, -20), silence(0.8)], { threshold: -50, minimum: 0.5 });
    expect(result.duration).toBeCloseTo(5, 5);
    expect(result.silences).toHaveLength(2);
    expect(result.silences[0].start).toBeCloseTo(1, 1);
    expect(result.silences[0].end).toBeCloseTo(2, 1);
    expect(result.silences[1]).toEqual({ start: expect.closeTo(4.2, 1), end: 5 });
  });

  it('counts quiet sound as silence under a higher threshold', () => {
    expect(find([sine(1, -20), sine(1, -45), sine(1, -20)], { threshold: -40, minimum: 0.5 }).silences).toHaveLength(1);
    expect(find([sine(1, -20), sine(1, -45), sine(1, -20)], { threshold: -50, minimum: 0.5 }).silences).toHaveLength(0);
  });
});

describe('silenceCuts', () => {
  const silences = [{ start: 0, end: 1.5 }, { start: 4, end: 6 }, { start: 9, end: 10 }];

  it('leaves out the silence at the start and the end, keeping a little', () => {
    expect(silenceCuts(silences, 10)).toEqual({ start: 1.4, end: 9.1, removed: [] });
  });

  it('shortens the silences in the middle when asked', () => {
    const cuts = silenceCuts(silences, 10, { middle: true });
    expect(cuts.removed).toEqual([{ start: 4.1, end: expect.closeTo(5.9, 5) }]);
  });

  it('keeps everything when it is all silence', () => {
    expect(silenceCuts([{ start: 0, end: 10 }], 10)).toEqual({ start: 0, end: 10, removed: [] });
  });
});
