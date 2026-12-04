// The Media studio's sound effects, applied to each decoded piece of sound as it is converted (utils/convert.js's audio
// `process`): long silences left out, the speed changed without changing the pitch (WSOLA time-stretching), a gain, a
// limiter that keeps the peaks under a ceiling, and fades. Pieces come and go as planes of Float32 samples, one per
// channel; the effects keep what they need between pieces.
import { toGain, LIMITER_CEILING } from './loudness.js';

/**
 * Changes the speed of sound pushed to it in pieces, keeping its pitch: WSOLA — 50 ms windows overlapped by half, each
 * taken from where the speed says, shifted by up to ±10 ms to where it best continues the one before (found on a
 * decimated mix, so it stays fast). push(planes) gives back the planes ready so far (maybe empty).
 */
export class TimeStretch {
  constructor(sampleRate, channels, speed) {
    this.channels = channels;
    this.speed = speed;
    this.frameSize = Math.max(64, Math.round(sampleRate * 0.05 / 2) * 2);
    this.hop = this.frameSize / 2; // the output's hop; the input's is hop × speed
    this.tolerance = Math.round(sampleRate * 0.01);
    this.stride = Math.max(1, Math.round(sampleRate / 12000));
    this.window = Float32Array.from({ length: this.frameSize }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.frameSize));
    this.input = Array.from({ length: channels }, () => new Float32Array(0));
    this.inputStart = 0;  // the input frame input[0] is
    this.nominal = 0;     // where the next window should be taken, in input frames
    this.previous = -1;   // where the last one was taken
    this.output = Array.from({ length: channels }, () => new Float32Array(this.frameSize));
  }

  push(planes) {
    this.input = this.input.map((buffer, channel) => {
      const added = planes[Math.min(channel, planes.length - 1)];
      const joined = new Float32Array(buffer.length + added.length);
      joined.set(buffer);
      joined.set(added, buffer.length);
      return joined;
    });
    const ready = Array.from({ length: this.channels }, () => []);
    const available = this.inputStart + this.input[0].length;
    while (Math.floor(this.nominal) + this.tolerance + this.frameSize <= available && (this.previous < 0 || this.previous + this.hop + this.frameSize <= available)) {
      const at = this.previous < 0 ? Math.floor(this.nominal) : this.bestStart(Math.floor(this.nominal));
      for (let channel = 0; channel < this.channels; channel++) {
        const source = this.input[channel], output = this.output[channel], offset = at - this.inputStart;
        for (let i = 0; i < this.frameSize; i++) output[i] += source[offset + i] * this.window[i];
        ready[channel].push(output.slice(0, this.hop));
        output.copyWithin(0, this.hop);
        output.fill(0, this.frameSize - this.hop);
      }
      this.previous = at;
      this.nominal += this.hop * this.speed;
    }
    // Let go of the input no window will need again.
    const keep = Math.max(0, Math.min(Math.floor(this.nominal) - this.tolerance, this.previous < 0 ? Infinity : this.previous + this.hop) - this.inputStart);
    if (keep > 0) {
      this.input = this.input.map((buffer) => buffer.slice(keep));
      this.inputStart += keep;
    }
    return ready.map((pieces) => concat(pieces));
  }

  /** Where near `nominal` a window best continues the last one (its natural continuation, a hop later). */
  bestStart(nominal) {
    const target = this.previous + this.hop - this.inputStart;
    const low = Math.max(this.inputStart, nominal - this.tolerance), high = nominal + this.tolerance;
    let best = nominal, bestScore = -Infinity;
    for (let at = low; at <= high; at += this.stride) {
      const offset = at - this.inputStart;
      let score = 0;
      for (let i = 0; i < this.frameSize; i += this.stride * 2) {
        let a = 0, b = 0;
        for (let channel = 0; channel < this.channels; channel++) { a += this.input[channel][target + i]; b += this.input[channel][offset + i]; }
        score += a * b;
      }
      if (score > bestScore) { bestScore = score; best = at; }
    }
    return best;
  }
}

function concat(pieces) {
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const joined = new Float32Array(total);
  let at = 0;
  for (const piece of pieces) { joined.set(piece, at); at += piece.length; }
  return joined;
}

/**
 * Keeps the peaks under `ceiling` dBFS: the gain drops at once to what the loudest channel needs and comes back over
 * `release` seconds. process(planes) changes them in place.
 */
export class Limiter {
  constructor(sampleRate, ceiling = LIMITER_CEILING, release = 0.08) {
    this.ceiling = toGain(ceiling);
    this.recover = 1 - Math.exp(-1 / (release * sampleRate));
    this.gain = 1;
  }

  process(planes) {
    const frames = planes[0]?.length || 0;
    for (let i = 0; i < frames; i++) {
      let peak = 0;
      for (const plane of planes) { const magnitude = Math.abs(plane[i]); if (magnitude > peak) peak = magnitude; }
      const wanted = peak > this.ceiling ? this.ceiling / peak : 1;
      this.gain = wanted < this.gain ? wanted : this.gain + (wanted - this.gain) * this.recover;
      for (const plane of planes) plane[i] *= this.gain;
    }
    return planes;
  }
}

/**
 * The sound's effects, in order, as one function: (planes, time) → planes, `time` the piece's start in the cut being
 * converted (seconds). Returns null when there is nothing to do.
 *   removed   [{ start, end }]: stretches left out (the cut's time);
 *   speed     0.25…4 (1: as it is); gain: dB; limiter: keep the peaks under −1 dBFS;
 *   fadeIn, fadeOut  seconds; duration: the result's length (for the fade out).
 */
export function soundEffects({ sampleRate, channels, removed = [], speed = 1, gain = 0, limiter = false, fadeIn = 0, fadeOut = 0, duration = 0 }) {
  if (!removed.length && speed === 1 && !gain && !limiter && !fadeIn && !fadeOut) return null;
  const stretch = speed !== 1 ? new TimeStretch(sampleRate, channels, speed) : null;
  const limit = limiter ? new Limiter(sampleRate) : null;
  const amplify = toGain(gain);
  let written = 0; // frames given out so far
  return (planes, time) => {
    let pieces = planes;
    if (removed.length) pieces = leaveOut(pieces, time, sampleRate, removed);
    if (stretch) pieces = stretch.push(pieces);
    const frames = pieces[0]?.length || 0;
    if (!frames) return pieces;
    if (amplify !== 1) for (const plane of pieces) for (let i = 0; i < frames; i++) plane[i] *= amplify;
    if (limit) limit.process(pieces);
    if (fadeIn || fadeOut) {
      for (let i = 0; i < frames; i++) {
        const at = (written + i) / sampleRate;
        let factor = 1;
        if (fadeIn && at < fadeIn) factor = at / fadeIn;
        if (fadeOut && duration && at > duration - fadeOut) factor = Math.min(factor, Math.max(0, (duration - at) / fadeOut));
        if (factor !== 1) for (const plane of pieces) plane[i] *= factor;
      }
    }
    written += frames;
    return pieces;
  };
}

/** The planes of a piece starting at `time`, without what falls in the removed stretches. */
function leaveOut(planes, time, sampleRate, removed) {
  const frames = planes[0]?.length || 0;
  const end = time + frames / sampleRate;
  const touching = removed.filter((range) => range.end > time && range.start < end);
  if (!touching.length) return planes;
  const keep = new Uint8Array(frames).fill(1);
  for (const range of touching) {
    const from = Math.max(0, Math.round((range.start - time) * sampleRate)), to = Math.min(frames, Math.round((range.end - time) * sampleRate));
    keep.fill(0, from, to);
  }
  return planes.map((plane) => plane.filter((_, i) => keep[i]));
}
