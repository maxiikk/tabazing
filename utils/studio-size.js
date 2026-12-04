// The Media studio's sizes (studio.js, download.js): compressing to a file size (the bitrate a target leaves, the picture
// made smaller when that bitrate would be too thin for it), and what an export is expected to weigh.

/** A megabyte as the targets count it (1,000,000 bytes, under the MiB some sites mean, so either fits). */
export const MEGABYTE = 1e6;
/** The targets: their size, and for some the format and the largest picture they want. */
export const SIZE_PRESETS = Object.freeze([
  { id: '8', megabytes: 8 },
  { id: '10', megabytes: 10 },
  { id: 'discord', megabytes: 25 },
  { id: '50', megabytes: 50 },
  { id: '100', megabytes: 100 },
  { id: 'whatsapp', megabytes: 16, format: 'mp4', videoCodec: 'avc', audioCodec: 'aac', maxHeight: 720 },
  { id: 'email', megabytes: 20 },
]);
/** The heights tried, largest first, when the bitrate is too low for the picture (the short side, for an upright video). */
export const HEIGHT_LADDER = Object.freeze([1080, 720, 480, 360]);
// Bits per pixel per frame below which a picture looks blocky, by codec (the newer ones need fewer).
const MINIMUM_BITS_PER_PIXEL = { avc: 0.045, vp8: 0.05, vp9: 0.03, hevc: 0.03, av1: 0.022 };
const SAFETY = 0.94;               // of the target, kept for what the encoders give over their bitrate
const OVERHEAD_BYTES = 24 * 1024;  // the container's headers
const OVERHEAD_SHARE = 0.01;       // and its per-packet bookkeeping, about 1%
const MINIMUM_VIDEO_BITRATE = 40e3;

/** Mediabunny's bitrate for a quality level (utils/vendor/mediabunny.js computeVideoBitrate), to estimate an export's size. */
const QUALITY_LEVELS = { 'very-low': 0, low: 0.25, medium: 0.5, high: 0.75, 'very-high': 1 };
const CODEC_EFFICIENCY = { avc: 1, hevc: 0.6, vp9: 0.6, av1: 0.4, vp8: 1.2 };
export function qualityVideoBitrate(codec, width, height, quality = 'high') {
  const factor = 0.3 * Math.exp(2.5538 * (QUALITY_LEVELS[quality] ?? QUALITY_LEVELS.high));
  const base = 3e6 * Math.pow((width * height) / (1920 * 1080), 0.95);
  return Math.ceil((base * (CODEC_EFFICIENCY[codec] ?? 1) * factor) / 1000) * 1000;
}
/** The sound's bitrate at a quality level, for a codec (none for lossless or PCM). */
const AUDIO_BASE = { aac: 128e3, opus: 64e3, mp3: 160e3, vorbis: 64e3 };
export function qualityAudioBitrate(codec, channels = 2, quality = 'high') {
  if (!AUDIO_BASE[codec]) return codec === 'flac' ? 700e3 : codec ? 1411e3 * (channels / 2) : 0;
  const factor = 0.3 * Math.exp(2.5538 * (QUALITY_LEVELS[quality] ?? QUALITY_LEVELS.high));
  return Math.round((AUDIO_BASE[codec] * (channels / 2) * factor) / 1000) * 1000;
}

/** The sound's bitrate for a video squeezed into `bitsPerSecond` in all: less when there is little room. */
export function audioBitrateFor(bitsPerSecond) {
  if (bitsPerSecond < 300e3) return 48e3;
  if (bitsPerSecond < 800e3) return 64e3;
  if (bitsPerSecond < 2e6) return 96e3;
  return 128e3;
}

const even = (value) => Math.max(2, Math.round(value / 2) * 2);
/** A picture of `width` × `height` brought to `shortSide` on its short side (never larger), both even. */
export function scaleToShortSide(width, height, shortSide) {
  const short = Math.min(width, height);
  if (!(shortSide > 0) || short <= shortSide) return { width: even(width), height: even(height) };
  const ratio = shortSide / short;
  return { width: even(width * ratio), height: even(height * ratio) };
}

/**
 * How to make a file of `duration` seconds weigh `targetBytes`: { videoBitrate, audioBitrate, width, height, scaled, estimate,
 * tooSmall } — the bitrates in bits per second, the picture (`scaled`: made smaller for the bitrate), the bytes it should
 * weigh, and whether even the smallest picture at the lowest bitrate can't fit (it is made as small as it goes).
 *   width, height  the picture after cropping and resizing (0 for sound only);
 *   frameRate      its frames per second (30 if unknown);
 *   audio          whether it keeps its sound; audioBitrate: the one to use (else chosen for the room);
 *   videoCodec     'avc', 'vp9', …; maxHeight: a cap on the short side (WhatsApp's 720).
 */
export function planCompression({ targetBytes, duration, width = 0, height = 0, frameRate = 30, audio = true, audioBitrate = 0, videoCodec = 'avc', maxHeight = 0 }) {
  const seconds = Math.max(0.1, Number(duration) || 0);
  const usable = Math.max(0, targetBytes * SAFETY * (1 - OVERHEAD_SHARE) - OVERHEAD_BYTES) * 8;
  const total = usable / seconds;
  const sound = audio ? audioBitrate || audioBitrateFor(total) : 0;
  if (!width || !height) {
    const soundOnly = audio ? Math.max(32e3, Math.min(audioBitrate || 320e3, Math.floor(total / 1000) * 1000)) : 0;
    return { videoBitrate: 0, audioBitrate: soundOnly, width: 0, height: 0, scaled: false, estimate: estimateBytes(seconds, 0, soundOnly), tooSmall: total < 32e3 };
  }
  let videoBitrate = Math.floor((total - sound) / 1000) * 1000;
  const tooSmall = videoBitrate < MINIMUM_VIDEO_BITRATE;
  videoBitrate = Math.max(MINIMUM_VIDEO_BITRATE, videoBitrate);
  const fps = frameRate > 0 ? Math.min(frameRate, 60) : 30;
  const minimum = MINIMUM_BITS_PER_PIXEL[videoCodec] ?? MINIMUM_BITS_PER_PIXEL.avc;
  const capped = scaleToShortSide(width, height, maxHeight || Infinity);
  const fits = (candidate) => videoBitrate / (candidate.width * candidate.height * fps) >= minimum;
  let size = capped;
  for (const step of HEIGHT_LADDER) {
    if (fits(size)) break;
    if (step < Math.min(capped.width, capped.height)) size = scaleToShortSide(capped.width, capped.height, step);
  }
  const original = scaleToShortSide(width, height, Infinity);
  return {
    videoBitrate, audioBitrate: sound, width: size.width, height: size.height, scaled: size.width !== original.width || size.height !== original.height,
    estimate: estimateBytes(seconds, videoBitrate, sound), tooSmall,
  };
}

/** The bytes `seconds` of media at these bitrates should weigh, its container included. */
export function estimateBytes(seconds, videoBitrate, audioBitrate) {
  return Math.round((((videoBitrate + audioBitrate) * seconds) / 8) * (1 + OVERHEAD_SHARE) + OVERHEAD_BYTES);
}

/**
 * The video bitrate for a second try, when the first made `actualBytes` for a target of `targetBytes`: scaled down by how
 * much the picture overshot, with a little more margin.
 */
export function correctedBitrate(plan, actualBytes, targetBytes, duration) {
  const seconds = Math.max(0.1, Number(duration) || 0);
  const soundBytes = (plan.audioBitrate * seconds) / 8;
  const pictureBytes = Math.max(1, actualBytes - soundBytes - OVERHEAD_BYTES);
  const room = Math.max(0, targetBytes * SAFETY * (1 - OVERHEAD_SHARE) - soundBytes - OVERHEAD_BYTES);
  return Math.max(MINIMUM_VIDEO_BITRATE, Math.floor((plan.videoBitrate * (room / pictureBytes) * 0.95) / 1000) * 1000);
}
