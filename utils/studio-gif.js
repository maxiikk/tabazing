// The Media studio's GIF maker (studio.js, its frames written by utils/gif-worker.js with gifenc) in numbers: the GIF's size
// and frames for the cut, how long each frame shows, how often it plays, how big it should come out, a few frames for a
// quick preview, and the pictures' colours spread (dithered) over the palette.

export const GIF_WIDTHS = Object.freeze([320, 480, 640]);
export const GIF_RATE = Object.freeze({ min: 5, max: 30 });
export const GIF_COLORS = Object.freeze({ min: 32, max: 256 });
/** Past these the GIF maker warns (seconds of GIF, bytes expected); past `frames` it won't make one. */
export const GIF_LIMITS = Object.freeze({ seconds: 15, bytes: 20 * 1024 * 1024, frames: 1800 });
/** The quick preview: a few frames, small, before the real thing. */
export const QUICK_PREVIEW = Object.freeze({ frames: 8, width: 240, colors: 64 });

/** The GIF's picture for a picture of `picture.width`×`picture.height`: `choice` 320 / 480 / 640, 'original' or 'custom' (`custom` wide); never wider than the picture. */
export function gifSize(picture, choice, custom = 0) {
  const wanted = choice === 'original' ? picture.width : choice === 'custom' ? Number(custom) || picture.width : Number(choice) || picture.width;
  const width = Math.max(16, Math.round(Math.min(wanted, picture.width)));
  return { width, height: Math.max(1, Math.round((width * picture.height) / picture.width)) };
}

/**
 * The frames of a cut from `start` to `end` (seconds of the source) played at `speed`, `rate` a second: { times (where each
 * is taken from the source), delays (how long each shows, in milliseconds: whole hundredths, as a GIF keeps them, their
 * rounding spread so the whole lasts as long as it should), duration (seconds of GIF) }.
 */
export function gifFrames({ start, end, speed = 1, rate }) {
  const duration = Math.max(0, end - start) / speed;
  const count = Math.max(1, Math.round(duration * rate));
  const times = [], delays = [];
  for (let i = 0; i < count; i++) {
    times.push(Math.min(start + (i * speed) / rate, Math.max(start, end - 0.001)));
    delays.push((Math.round(((i + 1) * 100) / rate) - Math.round((i * 100) / rate)) * 10);
  }
  return { times, delays, duration };
}

/** gifenc's `repeat` for playing forever (`loops` 0) or `loops` times: 0 forever, -1 once, else the plays after the first. */
export const gifRepeat = (loops) => (!(loops > 0) ? 0 : loops === 1 ? -1 : Math.round(loops) - 1);

/**
 * About how many bytes a GIF of `frames` frames of `width`×`height` comes to with `colors` colours (dithered pictures
 * compress worse): a palette and a few headers a frame, its pixels at log2(colors) bits squeezed by LZW to about half.
 */
export function estimateGifBytes({ width, height, frames, colors, dither }) {
  const bits = Math.max(1, Math.ceil(Math.log2(colors)));
  const pixels = ((width * height * bits) / 8) * (dither ? 0.7 : 0.5);
  return Math.round(800 + frames * (pixels + colors * 3 + 30));
}

/** What to warn about: { long (more than GIF_LIMITS.seconds), big (more than GIF_LIMITS.bytes expected), refused (too many frames to make) }. */
export const gifWarnings = ({ duration, bytes, frames }) => ({ long: duration > GIF_LIMITS.seconds, big: bytes > GIF_LIMITS.bytes, refused: frames > GIF_LIMITS.frames });

/** `count` of the frames, spread over them, each showing as long as the ones it stands for: { times, delays }. */
export function sampleFrames({ times, delays }, count) {
  if (times.length <= count) return { times: [...times], delays: [...delays] };
  const picked = { times: [], delays: [] };
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * times.length) / count), to = Math.floor(((i + 1) * times.length) / count);
    picked.times.push(times[from]);
    picked.delays.push(delays.slice(from, to).reduce((sum, delay) => sum + delay, 0));
  }
  return picked;
}

/**
 * The palette's index for each pixel of an RGBA picture, its rounding error spread to the next pixels (Floyd–Steinberg):
 * smooth gradients instead of bands. `palette`: [[r, g, b], …]. Nearest colours are remembered by 5-6-5 bits of colour.
 */
export function ditherIndexes(rgba, width, height, palette) {
  const indexes = new Uint8Array(width * height);
  const known = new Int16Array(65536).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
    if (known[key] >= 0) return known[key];
    let best = 0, bestDistance = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const [pr, pg, pb] = palette[i];
      const distance = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    known[key] = best;
    return best;
  };
  // (the errors carried: this row and the next, with a pixel of room each side)
  let current = new Float32Array((width + 2) * 3), next = new Float32Array((width + 2) * 3);
  const clampByte = (value) => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4, carried = (x + 1) * 3;
      const r = clampByte(rgba[at] + current[carried]), g = clampByte(rgba[at + 1] + current[carried + 1]), b = clampByte(rgba[at + 2] + current[carried + 2]);
      const index = nearest(r, g, b);
      indexes[y * width + x] = index;
      const color = palette[index];
      const errors = [r - color[0], g - color[1], b - color[2]];
      for (let channel = 0; channel < 3; channel++) {
        const error = errors[channel];
        current[carried + 3 + channel] += (error * 7) / 16;
        next[carried - 3 + channel] += (error * 3) / 16;
        next[carried + channel] += (error * 5) / 16;
        next[carried + 3 + channel] += error / 16;
      }
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return indexes;
}
