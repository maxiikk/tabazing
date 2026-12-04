// The Media studio's edit (studio.js) as the export takes it (utils/convert.js editMedia, run by download.js): what the
// tools are set to, made into plain numbers for the file at hand, and what the result will be (its picture, length and
// expected size), before anything is converted.
import { rotatedSize, evenCrop, isWholeFrame, outputSize } from './studio-geometry.js';
import { SIZE_PRESETS, MEGABYTE, planCompression, qualityVideoBitrate, qualityAudioBitrate, estimateBytes } from './studio-size.js';
import { LOUDNESS_TARGETS } from './loudness.js';

/** The formats the studio writes: '' keeps the file's own. */
export const STUDIO_FORMATS = Object.freeze({ video: ['mp4', 'webm', 'mkv', 'mov'], audio: ['m4a', 'mp3', 'opus', 'wav'] });
export const SPEEDS = Object.freeze([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);
export const QUALITIES = Object.freeze(['very-low', 'low', 'medium', 'high', 'very-high']);
/** What can be reversed: its frames are held a key frame's stretch at a time, the sound whole. */
export const REVERSE_LIMIT = Object.freeze({ seconds: 60, shortSide: 1080 });
const VIDEO_DEFAULT_CODEC = { webm: 'vp9', mkv: 'avc', mp4: 'avc', mov: 'avc' };
const AUDIO_DEFAULT_CODEC = { m4a: 'aac', mp3: 'mp3', opus: 'opus', wav: 'pcm-s16', mp4: 'aac', mov: 'aac', mkv: 'opus', webm: 'opus' };

/** Every tool at rest. */
export function defaultEdit() {
  return {
    start: 0, end: 0, cut: 'fast',
    aspect: 'free', crop: null, size: 'original', customWidth: 0, customHeight: 0,
    rotate: 0, flipHorizontal: false, flipVertical: false, speed: 1, reverse: false, mute: false,
    loudness: '', limiter: true, trimSilence: false, removeSilence: false, silenceThreshold: -50, silenceMinimum: 0.5, fadeIn: 0, fadeOut: 0,
    compress: '', customMegabytes: 0,
    to: '', videoCodec: '', audioCodec: '', quality: 'high',
    // (the GIF maker, the frame grabber, the clips joined and the music: they don't change the export of the file alone)
    gifRate: 12, gifWidth: '480', gifCustomWidth: 480, gifLoops: 0, gifColors: 128, gifDither: true,
    frameFormat: 'png', frameQuality: 90, frameEvery: 5, sheetColumns: 4, sheetRows: 4, sheetWidth: 1600,
    mergeSize: 'first', mergeFit: 'contain',
    musicMode: 'mix', soundVolume: 100, musicVolume: 100, musicLoop: true, musicFadeOut: 2,
  };
}

/** The tools' settings that only the GIF maker, the frame grabber, the clips or the music use, by tool. */
export const TOOL_SETTINGS = Object.freeze({
  gif: ['gifRate', 'gifWidth', 'gifCustomWidth', 'gifLoops', 'gifColors', 'gifDither'],
  frames: ['frameFormat', 'frameQuality', 'frameEvery', 'sheetColumns', 'sheetRows', 'sheetWidth'],
  clips: ['mergeSize', 'mergeFit'],
  music: ['musicMode', 'soundVolume', 'musicVolume', 'musicLoop', 'musicFadeOut'],
});

/**
 * What the export joins: the clips added after the file open (each kept as `key`, cut from `start` to `end`) and the
 * music, as convert.js combineMedia takes them; null when there is nothing to join.
 */
export function combineOf(edit, clips, music) {
  if (!clips.length && !music) return null;
  return {
    clips: clips.map((clip) => ({ key: clip.key, start: clip.start, end: clip.end })),
    size: edit.mergeSize, fit: edit.mergeFit, exact: edit.cut === 'exact',
    music: music ? {
      key: music.key, mode: edit.musicMode, soundVolume: edit.soundVolume / 100, musicVolume: edit.musicVolume / 100, loop: !!edit.musicLoop,
      fadeOut: Math.max(0, edit.musicFadeOut || 0),
    } : null,
  };
}

/** The file's kind of output for a format ('' keeps the source's). */
export const outputKind = (to, source) => (STUDIO_FORMATS.audio.includes(to) || !source.hasVideo ? 'audio' : 'video');

/** The compress preset chosen (null: none). */
export function compressTarget(edit) {
  if (edit.compress === 'custom') return edit.customMegabytes > 0 ? { id: 'custom', megabytes: edit.customMegabytes } : null;
  return SIZE_PRESETS.find((preset) => preset.id === edit.compress) || null;
}

/** The format written: the one chosen, WhatsApp's MP4, or the source's own (`source.extension`). */
export function formatOf(edit, source) {
  const target = compressTarget(edit);
  if (target && target.format && source.hasVideo && outputKind(edit.to, source) === 'video') return target.format;
  return edit.to || source.extension || (source.hasVideo ? 'mp4' : 'm4a');
}

/** The cut, in seconds of the source: { start, end }. */
export function cutOf(edit, source) {
  const start = Math.max(0, Math.min(edit.start || 0, source.duration));
  const end = edit.end > start ? Math.min(edit.end, source.duration) : source.duration;
  return { start, end };
}

/** The picture written: { width, height } after turning, cropping and resizing (or compressing), or null for sound only. */
export function pictureOf(edit, source, plan = null) {
  if (!source.hasVideo || outputKind(formatOf(edit, source), source) === 'audio') return null;
  if (plan && plan.width) return { width: plan.width, height: plan.height };
  const turned = rotatedSize(source.width, source.height, edit.rotate);
  const crop = edit.crop && !isWholeFrame(edit.crop, turned.width, turned.height) ? evenCrop(edit.crop, turned.width, turned.height) : null;
  const cropped = crop ? { width: crop.width, height: crop.height } : turned;
  return outputSize(cropped.width, cropped.height, edit.size, { width: edit.customWidth, height: edit.customHeight });
}

/** Whether the picture has to be re-encoded (anything but cutting and changing the container). */
export function picturesChange(edit, source) {
  if (!source.hasVideo) return false;
  const turned = rotatedSize(source.width, source.height, edit.rotate);
  const picture = pictureOf(edit, source);
  return !!edit.rotate || edit.flipHorizontal || edit.flipVertical || edit.speed !== 1 || edit.reverse || !!compressTarget(edit) || !!edit.videoCodec
    || (edit.crop && !isWholeFrame(edit.crop, turned.width, turned.height)) || (picture && (picture.width !== (turned.width & ~1) || picture.height !== (turned.height & ~1)) && edit.size !== 'original');
}
/** Whether the sound has to be re-encoded. */
export function soundChanges(edit, source) {
  return source.hasAudio && !edit.mute && (!!edit.loudness || edit.speed !== 1 || edit.reverse || !!edit.fadeIn || !!edit.fadeOut || edit.removeSilence
    || !!compressTarget(edit) || !!edit.audioCodec);
}
/** Whether a fast cut (at the key frames, nothing re-encoded) is possible: else the cut is exact anyway. */
export const fastCutPossible = (edit, source) => !picturesChange(edit, source) && !soundChanges(edit, source);

/** Whether the clip can be reversed: short and small enough (REVERSE_LIMIT). */
export function canReverse(edit, source) {
  const { start, end } = cutOf(edit, source);
  return end - start <= REVERSE_LIMIT.seconds && (!source.hasVideo || Math.min(source.width, source.height) <= REVERSE_LIMIT.shortSide);
}

/** The result's length in seconds (silences found later shorten it more). */
export function durationOf(edit, source) {
  const { start, end } = cutOf(edit, source);
  return (end - start) / (edit.speed || 1);
}

/** The codecs the result is planned with (the chosen ones, else the format's usual ones). */
export function codecsOf(edit, source) {
  const format = formatOf(edit, source), target = compressTarget(edit);
  return {
    video: (target && target.videoCodec) || edit.videoCodec || VIDEO_DEFAULT_CODEC[format] || source.videoCodec || 'avc',
    audio: (target && target.audioCodec) || edit.audioCodec || AUDIO_DEFAULT_CODEC[format] || source.audioCodec || 'aac',
  };
}

/**
 * The export as convert.js's editMedia takes it: plain numbers for this source.
 * { to, trim, exact (cut exactly, everything encoded again), soundChanges (the sound encoded again), crop, width, height, rotate, flipHorizontal, flipVertical, speed, reverse, mute, videoCodec,
 *   audioCodec, quality, target, maxHeight, loudness, limiter, silence, fadeIn, fadeOut }
 */
export function exportEdit(edit, source) {
  const { start, end } = cutOf(edit, source);
  const turned = source.hasVideo ? rotatedSize(source.width, source.height, edit.rotate) : null;
  const crop = turned && edit.crop && !isWholeFrame(edit.crop, turned.width, turned.height) ? evenCrop(edit.crop, turned.width, turned.height) : null;
  const picture = pictureOf(edit, source);
  const target = compressTarget(edit);
  const loudness = LOUDNESS_TARGETS.find((entry) => entry.id === edit.loudness) || null;
  const to = formatOf(edit, source);
  return {
    to, trim: { start, end }, exact: edit.cut === 'exact' || picturesChange(edit, source), soundChanges: soundChanges(edit, source),
    crop, ...(picture ? { width: picture.width, height: picture.height } : {}),
    rotate: edit.rotate || 0, flipHorizontal: !!edit.flipHorizontal, flipVertical: !!edit.flipVertical,
    speed: edit.speed || 1, reverse: !!edit.reverse && canReverse(edit, source), mute: !!edit.mute,
    videoCodec: (target && target.videoCodec) || edit.videoCodec || '', audioCodec: (target && target.audioCodec) || edit.audioCodec || '',
    quality: QUALITIES.includes(edit.quality) ? edit.quality : 'high',
    target: target ? Math.round(target.megabytes * MEGABYTE) : 0, maxHeight: (target && target.maxHeight) || 0,
    loudness: loudness ? { mode: loudness.mode, target: loudness.target } : null, limiter: edit.limiter !== false,
    silence: edit.trimSilence || edit.removeSilence ? { threshold: edit.silenceThreshold, minimum: edit.silenceMinimum, middle: !!edit.removeSilence && outputKind(to, source) === 'audio' } : null,
    fadeIn: Math.max(0, edit.fadeIn || 0), fadeOut: Math.max(0, edit.fadeOut || 0),
  };
}

/**
 * What the export should give: { width, height, duration, bytes, plan } — the picture (0 for sound only), seconds, the
 * expected size in bytes, and for a size target the plan (planCompression). A cut copied as it is weighs its share of the
 * source.
 */
export function exportEstimate(edit, source) {
  const done = exportEdit(edit, source);
  const duration = durationOf(edit, source);
  const kind = outputKind(done.to, source);
  const codecs = codecsOf(edit, source);
  const keepsSound = source.hasAudio && !done.mute;
  if (done.target) {
    const picture = kind === 'video' ? pictureOf(edit, source) : null;
    const plan = planCompression({
      targetBytes: done.target, duration, width: picture ? picture.width : 0, height: picture ? picture.height : 0,
      frameRate: (source.frameRate || 30) * done.speed, audio: keepsSound, videoCodec: codecs.video, maxHeight: done.maxHeight,
    });
    return { width: plan.width, height: plan.height, duration, bytes: plan.estimate, plan };
  }
  const picture = kind === 'video' ? pictureOf(edit, source) : null;
  if (!done.exact && source.size > 0 && source.duration > 0) {
    const share = (done.trim.end - done.trim.start) / source.duration;
    const bytes = kind === 'audio' && source.hasVideo ? estimateBytes(duration, 0, qualityAudioBitrate(codecs.audio, source.channels || 2, done.quality)) : Math.round(source.size * share);
    return { width: picture ? picture.width : 0, height: picture ? picture.height : 0, duration, bytes, plan: null };
  }
  const videoBitrate = picture ? (picturesChange(edit, source) || !source.videoBitrate ? qualityVideoBitrate(codecs.video, picture.width, picture.height, done.quality) : source.videoBitrate) : 0;
  const audioBitrate = keepsSound ? (soundChanges(edit, source) || !source.audioBitrate ? qualityAudioBitrate(codecs.audio, source.channels || 2, done.quality) : source.audioBitrate) : 0;
  return { width: picture ? picture.width : 0, height: picture ? picture.height : 0, duration, bytes: estimateBytes(duration, videoBitrate, audioBitrate), plan: null };
}
