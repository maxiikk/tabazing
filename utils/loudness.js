// Loudness and silence, measured as the sound is decoded (utils/convert.js's analysis pass; the Media studio's
// Normalize and Trim silence): integrated loudness after ITU-R BS.1770-4 (K-weighting, 400 ms blocks overlapping by
// 75%, the −70 LUFS absolute and −10 LU relative gates), the true peak (4× oversampled), and the stretches quieter than
// a threshold. Channels come as planes of Float32 samples (−1…1).

/** The loudness targets: integrated loudness (LUFS) or the true peak (dBTP). */
export const LOUDNESS_TARGETS = Object.freeze([
  { id: 'streaming', mode: 'lufs', target: -14 },
  { id: 'podcast', mode: 'lufs', target: -16 },
  { id: 'broadcast', mode: 'lufs', target: -23 },
  { id: 'peak', mode: 'peak', target: -1 },
]);
/** The ceiling the limiter keeps the peaks under, in dBFS. */
export const LIMITER_CEILING = -1;

const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;
const decibels = (power) => 10 * Math.log10(power);
export const toGain = (db) => Math.pow(10, db / 20);
export const toDecibels = (gain) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

/** The two K-weighting biquads for a sample rate (BS.1770's 48 kHz filters, made for others as libebur128 does). */
export function kWeighting(sampleRate) {
  const shelf = (() => {
    const f0 = 1681.974450955533, gain = 3.999843853973347, q = 0.7071752369554196;
    const k = Math.tan((Math.PI * f0) / sampleRate), vh = Math.pow(10, gain / 20), vb = Math.pow(vh, 0.4996667741545416);
    const a0 = 1 + k / q + k * k;
    return { b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  })();
  const highPass = (() => {
    const f0 = 38.13547087602444, q = 0.5003270373238773;
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const a0 = 1 + k / q + k * k;
    return { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  })();
  return [shelf, highPass];
}

// The channels' weights (BS.1770): 1, but the surround ones of 5.1 count 1.41 and its LFE not at all.
const weightOf = (channel, count) => (count === 6 ? [1, 1, 1, 0, 1.41, 1.41][channel] : 1);

// The 4× oversampling filter for the true peak: a windowed sinc, 12 taps a phase.
const TAPS = 12;
const PHASES = (() => {
  const phases = [];
  for (let phase = 1; phase < 4; phase++) {
    const taps = new Float64Array(TAPS);
    for (let i = 0; i < TAPS; i++) {
      const x = i - TAPS / 2 + 1 - phase / 4;
      const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2));
      taps[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * window;
    }
    phases.push(taps);
  }
  return phases;
})();

/**
 * Measures the loudness of sound pushed to it in pieces: push(planes) as it is decoded, then result() → { integrated
 * (LUFS, -Infinity for silence), truePeak (dBTP), samplePeak (dBFS), duration (seconds) }.
 */
export class LoudnessMeter {
  constructor(sampleRate, channels) {
    this.sampleRate = sampleRate;
    this.channels = channels;
    this.filters = Array.from({ length: channels }, () => kWeighting(sampleRate).map((coefficients) => ({ ...coefficients, x1: 0, x2: 0, y1: 0, y2: 0 })));
    this.stepFrames = Math.round(sampleRate / 10); // 100 ms: a quarter of a block
    this.stepEnergy = 0;
    this.stepFill = 0;
    this.steps = []; // each 100 ms's weighted sum of squares
    this.samplePeak = 0;
    this.truePeak = 0;
    this.oversample = sampleRate < 96000;
    this.history = Array.from({ length: channels }, () => new Float64Array(TAPS * 2));
    this.historyAt = new Array(channels).fill(TAPS - 1);
    this.frames = 0;
  }

  push(planes) {
    const frames = planes[0]?.length || 0;
    for (let i = 0; i < frames; i++) {
      let energy = 0;
      for (let channel = 0; channel < this.channels; channel++) {
        const input = planes[Math.min(channel, planes.length - 1)][i];
        let value = input;
        for (const filter of this.filters[channel]) {
          const output = filter.b0 * value + filter.b1 * filter.x1 + filter.b2 * filter.x2 - filter.a1 * filter.y1 - filter.a2 * filter.y2;
          filter.x2 = filter.x1; filter.x1 = value; filter.y2 = filter.y1; filter.y1 = output;
          value = output;
        }
        energy += weightOf(channel, this.channels) * value * value;
        this.peaks(channel, input);
      }
      this.stepEnergy += energy;
      if (++this.stepFill === this.stepFrames) {
        this.steps.push(this.stepEnergy);
        this.stepEnergy = 0;
        this.stepFill = 0;
      }
    }
    this.frames += frames;
  }

  peaks(channel, value) {
    const magnitude = Math.abs(value);
    if (magnitude > this.samplePeak) this.samplePeak = magnitude;
    if (magnitude > this.truePeak) this.truePeak = magnitude;
    if (!this.oversample) return;
    // (the last TAPS samples, written twice over so that they can be read in order from any point)
    const history = this.history[channel];
    const at = this.historyAt[channel] = (this.historyAt[channel] + 1) % TAPS;
    history[at] = value;
    history[at + TAPS] = value;
    const from = at + 1;
    for (const taps of PHASES) {
      let sum = 0;
      for (let i = 0; i < TAPS; i++) sum += taps[i] * history[from + i];
      const between = Math.abs(sum);
      if (between > this.truePeak) this.truePeak = between;
    }
  }

  result() {
    const blockFrames = this.stepFrames * 4;
    const blocks = [];
    for (let i = 0; i + 4 <= this.steps.length; i++) blocks.push((this.steps[i] + this.steps[i + 1] + this.steps[i + 2] + this.steps[i + 3]) / blockFrames);
    const loudness = (power) => -0.691 + decibels(power);
    const aboveAbsolute = blocks.filter((power) => loudness(power) > ABSOLUTE_GATE);
    let integrated = -Infinity;
    if (aboveAbsolute.length) {
      const gate = loudness(aboveAbsolute.reduce((sum, power) => sum + power, 0) / aboveAbsolute.length) + RELATIVE_GATE;
      const gated = aboveAbsolute.filter((power) => loudness(power) > gate);
      if (gated.length) integrated = loudness(gated.reduce((sum, power) => sum + power, 0) / gated.length);
    }
    return { integrated, truePeak: toDecibels(this.truePeak), samplePeak: toDecibels(this.samplePeak), duration: this.frames / this.sampleRate };
  }
}

/**
 * The gain, in dB, that brings a measurement to a target: { mode: 'lufs', target } (the limiter then keeps the peaks
 * under −1 dBTP) or { mode: 'peak', target } (the true peak to the target). 0 for silence.
 */
export function gainFor(measured, { mode = 'lufs', target = -14 } = {}) {
  const from = mode === 'peak' ? measured.truePeak : measured.integrated;
  if (!Number.isFinite(from)) return 0;
  return Math.max(-60, Math.min(40, target - from));
}

/**
 * Finds the stretches quieter than `threshold` dBFS (the loudest channel's level over 10 ms windows) lasting at least
 * `minimum` seconds: push(planes) as the sound is decoded, then result() → { silences: [{ start, end }], duration }.
 */
export class SilenceFinder {
  constructor(sampleRate, { threshold = -50, minimum = 0.5 } = {}) {
    this.sampleRate = sampleRate;
    this.limit = toGain(threshold) ** 2;
    this.minimum = minimum;
    this.windowFrames = Math.max(1, Math.round(sampleRate / 100));
    this.windowEnergy = 0;
    this.windowFill = 0;
    this.frames = 0;
    this.quietSince = 0; // when the current quiet stretch began (in frames), -1 while it is loud
    this.silences = [];
  }

  push(planes) {
    const frames = planes[0]?.length || 0;
    for (let i = 0; i < frames; i++) {
      let loudest = 0;
      for (const plane of planes) { const square = plane[i] * plane[i]; if (square > loudest) loudest = square; }
      this.windowEnergy += loudest;
      if (++this.windowFill === this.windowFrames) this.closeWindow(this.frames + i + 1);
    }
    this.frames += frames;
  }

  closeWindow(end) {
    const quiet = this.windowEnergy / this.windowFill <= this.limit;
    const start = end - this.windowFill;
    if (quiet && this.quietSince < 0) this.quietSince = start;
    if (!quiet && this.quietSince >= 0) { this.keep(this.quietSince, start); this.quietSince = -1; }
    this.windowEnergy = 0;
    this.windowFill = 0;
  }

  keep(start, end) {
    if ((end - start) / this.sampleRate >= this.minimum) this.silences.push({ start: start / this.sampleRate, end: end / this.sampleRate });
  }

  result() {
    if (this.windowFill) this.closeWindow(this.frames);
    if (this.quietSince >= 0) { this.keep(this.quietSince, this.frames); this.quietSince = -1; }
    return { silences: this.silences, duration: this.frames / this.sampleRate };
  }
}

/**
 * What silences mean for a cut of `duration` seconds: { start, end } — the quiet stretch it starts with and the one it ends
 * with left out (a little of each kept, `padding` seconds, so the sound doesn't start abruptly) — and `removed`, the quiet
 * stretches in between, shortened to leave `padding` on both sides (only when `middle`).
 */
export function silenceCuts(silences, duration, { middle = false, padding = 0.1 } = {}) {
  let start = 0, end = duration;
  const first = silences[0], last = silences[silences.length - 1];
  if (first && first.start <= 0.01) start = Math.max(0, first.end - padding);
  if (last && last.end >= duration - 0.01 && last.start > start) end = Math.min(duration, last.start + padding);
  if (end - start < 0.1) return { start: 0, end: duration, removed: [] };
  const removed = !middle ? [] : silences
    .filter((silence) => silence.start > start + padding && silence.end < end - padding)
    .map((silence) => ({ start: silence.start + padding, end: silence.end - padding }))
    .filter((range) => range.end > range.start);
  return { start, end, removed };
}
