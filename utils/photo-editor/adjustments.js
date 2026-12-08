// The photo editor's adjustments (photo-editor.js): what each slider means, folded into per-channel look-up tables (tone,
// levels, curves, colour balance, invert, posterize) and per-pixel steps (colour, blur, sharpen, vignette, noise). The same
// maths runs on the CPU here (the filter thumbnails, the fallback, the tests) and on the GPU (gl-adjust.js).

/** Each slider: its range, step and neutral value. */
export const ADJUSTMENT_RANGES = Object.freeze({
  exposure: { min: -100, max: 100, step: 1, neutral: 0 },
  brightness: { min: -100, max: 100, step: 1, neutral: 0 },
  contrast: { min: -100, max: 100, step: 1, neutral: 0 },
  highlights: { min: -100, max: 100, step: 1, neutral: 0 },
  shadows: { min: -100, max: 100, step: 1, neutral: 0 },
  gamma: { min: 0.2, max: 3, step: 0.01, neutral: 1 },
  temperature: { min: -100, max: 100, step: 1, neutral: 0 },
  tint: { min: -100, max: 100, step: 1, neutral: 0 },
  saturation: { min: -100, max: 100, step: 1, neutral: 0 },
  vibrance: { min: -100, max: 100, step: 1, neutral: 0 },
  hue: { min: -180, max: 180, step: 1, neutral: 0 },
  sharpen: { min: 0, max: 100, step: 1, neutral: 0 },
  blur: { min: 0, max: 50, step: 0.5, neutral: 0 },
  vignette: { min: -100, max: 100, step: 1, neutral: 0 },
  noise: { min: 0, max: 100, step: 1, neutral: 0 },
  grayscale: { min: 0, max: 100, step: 1, neutral: 0 },
  sepia: { min: 0, max: 100, step: 1, neutral: 0 },
  threshold: { min: 0, max: 255, step: 1, neutral: 0 },
  posterize: { min: 0, max: 32, step: 1, neutral: 0 },
});
export const SLIDERS = Object.freeze(Object.keys(ADJUSTMENT_RANGES));
export const CHANNELS = Object.freeze(['rgb', 'r', 'g', 'b']);

export const neutralLevels = () => ({ inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 });
export const neutralCurve = () => [[0, 0], [255, 255]];

/** The adjustments that change nothing. */
export function neutralAdjustments() {
  const adjustments = { invert: false };
  for (const name of SLIDERS) adjustments[name] = ADJUSTMENT_RANGES[name].neutral;
  adjustments.levels = Object.fromEntries(CHANNELS.map((channel) => [channel, neutralLevels()]));
  adjustments.curves = Object.fromEntries(CHANNELS.map((channel) => [channel, neutralCurve()]));
  return adjustments;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isNeutralLevels = (levels) => levels.inBlack === 0 && levels.inWhite === 255 && levels.gamma === 1 && levels.outBlack === 0 && levels.outWhite === 255;
const isNeutralCurve = (points) => points.length === 2 && points[0][0] === 0 && points[0][1] === 0 && points[1][0] === 255 && points[1][1] === 255;

/** Adjustments from anything (a preset, a saved session): every value known and in range. */
export function cleanAdjustments(value = {}) {
  const clean = neutralAdjustments();
  if (!value || typeof value !== 'object') return clean;
  for (const name of SLIDERS) {
    const { min, max } = ADJUSTMENT_RANGES[name];
    if (Number.isFinite(value[name])) clean[name] = clamp(value[name], min, max);
  }
  clean.invert = value.invert === true;
  for (const channel of CHANNELS) {
    const levels = value.levels && value.levels[channel];
    if (levels && typeof levels === 'object') {
      for (const key of Object.keys(clean.levels[channel])) if (Number.isFinite(levels[key])) clean.levels[channel][key] = key === 'gamma' ? clamp(levels[key], 0.1, 10) : clamp(Math.round(levels[key]), 0, 255);
      if (clean.levels[channel].inWhite <= clean.levels[channel].inBlack) clean.levels[channel].inWhite = Math.min(255, clean.levels[channel].inBlack + 1);
    }
    const curve = value.curves && value.curves[channel];
    if (Array.isArray(curve) && curve.length >= 2) {
      const points = curve.filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
        .map(([x, y]) => [clamp(Math.round(x), 0, 255), clamp(Math.round(y), 0, 255)]).sort((a, b) => a[0] - b[0])
        .filter((point, index, list) => index === 0 || point[0] !== list[index - 1][0]);
      if (points.length >= 2) clean.curves[channel] = points;
    }
  }
  return clean;
}

/** True when the adjustments change nothing. */
export function isNeutral(adjustments) {
  if (!adjustments) return true;
  if (adjustments.invert) return false;
  if (SLIDERS.some((name) => adjustments[name] !== ADJUSTMENT_RANGES[name].neutral)) return false;
  return CHANNELS.every((channel) => isNeutralLevels(adjustments.levels[channel]) && isNeutralCurve(adjustments.curves[channel]));
}

/**
 * A curve through its points (x, y in 0…255), smooth and never overshooting (monotone cubic, Fritsch–Carlson), flat past
 * its ends → 256 output values.
 */
export function curveLut(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const lut = new Uint8Array(256);
  const count = sorted.length;
  if (count < 2) { for (let i = 0; i < 256; i++) lut[i] = i; return lut; }
  const slopes = [], tangents = new Array(count);
  for (let i = 0; i < count - 1; i++) slopes.push((sorted[i + 1][1] - sorted[i][1]) / Math.max(1e-9, sorted[i + 1][0] - sorted[i][0]));
  tangents[0] = slopes[0];
  tangents[count - 1] = slopes[count - 2];
  for (let i = 1; i < count - 1; i++) tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  for (let i = 0; i < count - 1; i++) {
    if (slopes[i] === 0) { tangents[i] = 0; tangents[i + 1] = 0; continue; }
    const a = tangents[i] / slopes[i], b = tangents[i + 1] / slopes[i];
    const length = a * a + b * b;
    if (length > 9) { const t = 3 / Math.sqrt(length); tangents[i] = t * a * slopes[i]; tangents[i + 1] = t * b * slopes[i]; }
  }
  let segment = 0;
  for (let x = 0; x < 256; x++) {
    let y;
    if (x <= sorted[0][0]) y = sorted[0][1];
    else if (x >= sorted[count - 1][0]) y = sorted[count - 1][1];
    else {
      while (x > sorted[segment + 1][0]) segment++;
      const [x0, y0] = sorted[segment], [x1, y1] = sorted[segment + 1];
      const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
      y = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * tangents[segment] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * tangents[segment + 1];
    }
    lut[x] = clamp(Math.round(y), 0, 255);
  }
  return lut;
}

/** Levels (input black / white, gamma, output black / white) on one value in 0…1. */
export function levelsValue(value, levels) {
  const range = Math.max(1, levels.inWhite - levels.inBlack);
  let x = clamp((value * 255 - levels.inBlack) / range, 0, 1);
  if (levels.gamma !== 1) x = Math.pow(x, 1 / levels.gamma);
  return (levels.outBlack + x * (levels.outWhite - levels.outBlack)) / 255;
}

/**
 * The tone of one channel in 0…1, before curves: levels, exposure, brightness, contrast, shadows / highlights, gamma, then
 * the channel's colour balance (`balance`: its temperature / tint factor).
 */
function toneValue(value, adjustments, channel, balance) {
  let x = levelsValue(levelsValue(value, adjustments.levels.rgb), adjustments.levels[channel]);
  if (adjustments.exposure) x *= Math.pow(2, adjustments.exposure / 50);
  if (adjustments.brightness) x += adjustments.brightness / 100 * 0.4;
  if (adjustments.contrast) x = (x - 0.5) * (adjustments.contrast > 0 ? 1 + adjustments.contrast / 50 : 1 + adjustments.contrast / 100) + 0.5;
  x = clamp(x, 0, 1);
  if (adjustments.shadows) x += adjustments.shadows / 100 * 0.6 * x * (1 - x) * (1 - x) * 2.25;
  if (adjustments.highlights) x += adjustments.highlights / 100 * 0.6 * x * x * (1 - x) * 2.25;
  x = clamp(x, 0, 1);
  if (adjustments.gamma !== 1) x = Math.pow(x, 1 / adjustments.gamma);
  return clamp(x * balance, 0, 1);
}

/**
 * The look-up tables of the adjustments: { r, g, b } of 256 values each, with everything that works on one channel at a
 * time (tone, levels, temperature and tint, curves, invert, posterize).
 */
export function channelLuts(adjustments) {
  const temperature = adjustments.temperature / 100 * 0.2, tint = adjustments.tint / 100 * 0.2;
  const balance = { r: 1 + temperature, g: 1 - tint, b: 1 - temperature };
  const master = curveLut(adjustments.curves.rgb);
  const levels = adjustments.posterize >= 2 ? adjustments.posterize : 0;
  const luts = {};
  for (const channel of ['r', 'g', 'b']) {
    const own = curveLut(adjustments.curves[channel]);
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let value = own[master[Math.round(toneValue(i / 255, adjustments, channel, balance[channel]) * 255)]];
      if (adjustments.invert) value = 255 - value;
      if (levels) value = Math.round(Math.round(value / 255 * (levels - 1)) / (levels - 1) * 255);
      lut[i] = value;
    }
    luts[channel] = lut;
  }
  return luts;
}

/** The colour matrix (3×3, row by row) turning hues by `degrees` and keeping the brightness (as CSS hue-rotate). */
export function hueMatrix(degrees) {
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return [
    0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
  ];
}

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** A repeatable random value in -0.5…0.5 for a pixel (the noise looks the same each time it is drawn). */
export function noiseAt(x, y) {
  let hash = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0;
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296 - 0.5;
}

/** Colour of one pixel (values 0…255) after hue, saturation, vibrance, grayscale, sepia and threshold → [r, g, b]. */
export function pixelColor(r, g, b, adjustments, matrix = adjustments.hue ? hueMatrix(adjustments.hue) : null) {
  if (matrix) [r, g, b] = [matrix[0] * r + matrix[1] * g + matrix[2] * b, matrix[3] * r + matrix[4] * g + matrix[5] * b, matrix[6] * r + matrix[7] * g + matrix[8] * b];
  if (adjustments.saturation || adjustments.vibrance) {
    const gray = luma(r, g, b);
    let factor = 1 + adjustments.saturation / 100;
    if (adjustments.vibrance) {
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const saturated = max ? (max - min) / max : 0;
      factor *= 1 + adjustments.vibrance / 100 * (1 - saturated) * 1.5;
    }
    r = gray + (r - gray) * factor; g = gray + (g - gray) * factor; b = gray + (b - gray) * factor;
  }
  if (adjustments.grayscale) {
    const gray = luma(r, g, b), amount = adjustments.grayscale / 100;
    r += (gray - r) * amount; g += (gray - g) * amount; b += (gray - b) * amount;
  }
  if (adjustments.sepia) {
    const amount = adjustments.sepia / 100;
    const sepiaRed = 0.393 * r + 0.769 * g + 0.189 * b, sepiaGreen = 0.349 * r + 0.686 * g + 0.168 * b, sepiaBlue = 0.272 * r + 0.534 * g + 0.131 * b;
    r += (sepiaRed - r) * amount; g += (sepiaGreen - g) * amount; b += (sepiaBlue - b) * amount;
  }
  if (adjustments.threshold) {
    const value = luma(r, g, b) >= adjustments.threshold ? 255 : 0;
    r = g = b = value;
  }
  return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255)];
}

/** A box blur of RGBA pixels, three times over (close to a gaussian of `radius`), edges repeated. In place. */
export function blurPixels(data, width, height, radius) {
  const box = Math.max(0, Math.round(radius / 1.7));
  if (!box || width < 2 || height < 2) return data;
  const scratch = new Float32Array(data.length);
  const span = box * 2 + 1;
  const pass = (from, to, horizontal) => {
    const lines = horizontal ? height : width, length = horizontal ? width : height;
    for (let line = 0; line < lines; line++) {
      const at = (i) => (horizontal ? (line * width + clamp(i, 0, length - 1)) : (clamp(i, 0, length - 1) * width + line)) * 4;
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0;
        for (let i = -box; i <= box; i++) sum += from[at(i) + channel];
        for (let i = 0; i < length; i++) {
          to[at(i) + channel] = sum / span;
          sum += from[at(i + box + 1) + channel] - from[at(i - box) + channel];
        }
      }
    }
  };
  for (let round = 0; round < 3; round++) { pass(data, scratch, true); pass(scratch, data, false); }
  return data;
}

/**
 * The adjustments on pixels: `image` { data (RGBA), width, height } → a new { data, width, height }. `scale`: how much
 * smaller this is than the picture (a preview), so blur and sharpen look the same.
 */
export function applyAdjustments(image, adjustments, { scale = 1 } = {}) {
  const { width, height } = image;
  const data = new Uint8ClampedArray(image.data);
  if (adjustments.blur) blurPixels(data, width, height, adjustments.blur * scale);
  if (adjustments.sharpen) {
    const soft = blurPixels(new Uint8ClampedArray(data), width, height, Math.max(1.7, 2 * scale));
    const amount = adjustments.sharpen / 100 * 2;
    for (let i = 0; i < data.length; i++) if ((i & 3) !== 3) data[i] = data[i] + (data[i] - soft[i]) * amount;
  }
  const luts = channelLuts(adjustments);
  const matrix = adjustments.hue ? hueMatrix(adjustments.hue) : null;
  const colour = adjustments.saturation || adjustments.vibrance || adjustments.hue || adjustments.grayscale || adjustments.sepia || adjustments.threshold;
  const vignette = adjustments.vignette / 100, noise = adjustments.noise / 100 * 80;
  const centreX = width / 2, centreY = height / 2, reach = Math.hypot(centreX, centreY) || 1;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      let r = luts.r[data[i]], g = luts.g[data[i + 1]], b = luts.b[data[i + 2]];
      if (colour) [r, g, b] = pixelColor(r, g, b, adjustments, matrix);
      if (vignette) {
        const edge = clamp((Math.hypot(x + 0.5 - centreX, y + 0.5 - centreY) / reach - 0.35) / 0.65, 0, 1);
        const weight = edge * edge * (3 - 2 * edge) * Math.abs(vignette);
        const target = vignette > 0 ? 0 : 255;
        r += (target - r) * weight; g += (target - g) * weight; b += (target - b) * weight;
      }
      if (noise) {
        const amount = noiseAt(Math.floor(x / scale), Math.floor(y / scale)) * noise;
        r += amount; g += amount; b += amount;
      }
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    }
  }
  return { data, width, height };
}

/** How many pixels have each value: { r, g, b, luma } of 256 counts each, every `step`-th pixel (transparent ones left out). */
export function histogram(data, step = 1) {
  const result = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), luma: new Uint32Array(256) };
  const stride = Math.max(1, Math.floor(step)) * 4;
  for (let i = 0; i < data.length; i += stride) {
    if (data[i + 3] === 0) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    result.r[r]++; result.g[g]++; result.b[b]++;
    result.luma[Math.round(luma(r, g, b))]++;
  }
  return result;
}

/** The value below which `fraction` of the counted pixels are. */
export function percentile(counts, fraction) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return fraction < 0.5 ? 0 : 255;
  const wanted = total * fraction;
  let seen = 0;
  for (let value = 0; value < 256; value++) {
    seen += counts[value];
    if (seen > wanted) return value;
  }
  return 255;
}

/** Auto levels: each channel stretched from its darkest 0.5 % to its brightest 0.5 % → the adjustments' levels. */
export function autoLevels(counts, clip = 0.005) {
  const levels = { rgb: neutralLevels() };
  for (const channel of ['r', 'g', 'b']) {
    let black = percentile(counts[channel], clip), white = percentile(counts[channel], 1 - clip);
    if (white - black < 8) { black = 0; white = 255; }
    levels[channel] = { ...neutralLevels(), inBlack: black, inWhite: white };
  }
  return levels;
}
