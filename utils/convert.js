// Media conversion for the media downloader, with Mediabunny (utils/vendor/, `npm run vendor`): a downloaded file is
// turned into another container (MOV → MP4, MP4 → MKV, … — its tracks copied as they are, no re-encoding, whenever the
// new container can hold their codecs), re-encoded where it can't (MP4 → WebM: VP9 / Opus) or reduced to its sound
// (an audio target on a video: MP3 through LAME in WebAssembly, AAC, Opus, WAV). It can also cut the file
// (`trim`) and write tags (title, artist, album, date, cover). Runs in an extension page (WebCodecs); no chrome.*.
//
// Reads MP4 / M4A (fragmented ones too: YouTube's files, HLS fMP4 and DASH downloads), MOV, WebM / MKV, MP3, AAC
// (ADTS), Ogg, WAV, FLAC and MPEG-TS (.ts: HLS downloads).
import {
  Input, Output, Conversion, BlobSource, StreamTarget, ALL_FORMATS, getFirstEncodableAudioCodec, getEncodableVideoCodecs, getEncodableAudioCodecs,
  Quality, AudioSample, AudioSampleSink, VideoSample, VideoSampleSink, CanvasSink, EncodedPacketSink, VideoSampleSource, AudioSampleSource,
  EncodedVideoPacketSource, EncodedAudioPacketSource,
  MP4, QTFF, MATROSKA, WEBM, MP3, OGG, WAVE, FLAC, ADTS, MPEG_TS,
  Mp4OutputFormat, MovOutputFormat, MkvOutputFormat, WebMOutputFormat, Mp3OutputFormat, OggOutputFormat,
  WavOutputFormat, FlacOutputFormat, AdtsOutputFormat, MpegTsOutputFormat,
} from './vendor/mediabunny.js';
import { evenCrop, isWholeFrame, orientation, rotatedSize, paintPicture } from './studio-geometry.js';
import { mergePlan, mixGains, mapChannels, Resampler, fitRect } from './studio-merge.js';
import { planCompression, correctedBitrate } from './studio-size.js';
import { LoudnessMeter, SilenceFinder, gainFor, silenceCuts } from './loudness.js';
import { soundEffects } from './audio-effects.js';

export { CONVERT_FORMATS, canConvert } from './media-files.js';

// The extension's policy refuses the blob: workers Mediabunny and the MP3 encoder would make: theirs, from the extension.
globalThis[Symbol.for('mediabunny:workerUrl')] ??= new URL('./vendor/mediabunny.worker.js', import.meta.url).href;
globalThis[Symbol.for('@mediabunny/mp3-encoder:workerUrl')] ??= new URL('./vendor/mp3-encoder.worker.js', import.meta.url).href;

// Each output: its container, kind and MIME type; `audioCodecs`, the codecs it should hold (the first one this browser
// encodes is used when the source's isn't one of them); without, any codec the container takes (the source's copied).
// ts, ogg, flac and aac are only written when keeping a file's own container.
const OUTPUTS = {
  mp4: { kind: 'video', mimeType: 'video/mp4', container: () => new Mp4OutputFormat({ fastStart: false }) },
  mov: { kind: 'video', mimeType: 'video/quicktime', container: () => new MovOutputFormat({ fastStart: false }) },
  mkv: { kind: 'video', mimeType: 'video/x-matroska', container: () => new MkvOutputFormat() },
  webm: { kind: 'video', mimeType: 'video/webm', container: () => new WebMOutputFormat() },
  ts: { kind: 'video', mimeType: 'video/mp2t', container: () => new MpegTsOutputFormat() },
  m4a: { kind: 'audio', mimeType: 'audio/mp4', container: () => new Mp4OutputFormat({ fastStart: false }), audioCodecs: ['aac'] },
  mp3: { kind: 'audio', mimeType: 'audio/mpeg', container: () => new Mp3OutputFormat(), audioCodecs: ['mp3'] },
  opus: { kind: 'audio', mimeType: 'audio/ogg', container: () => new OggOutputFormat(), audioCodecs: ['opus'] },
  ogg: { kind: 'audio', mimeType: 'audio/ogg', container: () => new OggOutputFormat() },
  wav: { kind: 'audio', mimeType: 'audio/wav', container: () => new WavOutputFormat() },
  flac: { kind: 'audio', mimeType: 'audio/flac', container: () => new FlacOutputFormat(), audioCodecs: ['flac'] },
  aac: { kind: 'audio', mimeType: 'audio/aac', container: () => new AdtsOutputFormat(), audioCodecs: ['aac'] },
};

const KEPT = new Map([[QTFF, 'mov'], [WEBM, 'webm'], [MATROSKA, 'mkv'], [MP3, 'mp3'], [OGG, 'ogg'], [WAVE, 'wav'], [FLAC, 'flac'], [ADTS, 'aac'], [MPEG_TS, 'ts']]);

const cannotConvert = () => new Error('cannot convert');

async function keptExtension(input) {
  let format;
  try { format = await input.getFormat(); } catch { throw cannotConvert(); }
  if (format === MP4) return (await input.getPrimaryVideoTrack()) ? 'mp4' : 'm4a';
  if (!KEPT.has(format)) throw cannotConvert();
  return KEPT.get(format);
}

/**
 * The format `convertMedia(blob, { to: '' })` writes (the file's own container): { extension, mimeType }.
 * Throws 'cannot convert' for a file it can't read.
 */
export async function keptFormat(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const extension = await keptExtension(input);
    return { extension, mimeType: OUTPUTS[extension].mimeType };
  } finally {
    input.dispose();
  }
}

/**
 * A WritableStream for Mediabunny's StreamTarget that gathers the file into Blob parts as it is written (the browser
 * keeps large blobs on disk), so the converted file is never whole in memory. Writes at a position already written
 * (headers patched once their sizes are known) replace that range of the parts.
 */
function blobWriter() {
  let parts = []; // { start, blob }: in order, together the file so far
  let size = 0;
  const append = (data) => {
    parts.push({ start: size, blob: new Blob([data]) });
    size += data.byteLength;
  };
  const overwrite = (data, position) => {
    const end = position + data.byteLength;
    parts = parts.flatMap((part) => {
      const partEnd = part.start + part.blob.size;
      if (partEnd <= position || part.start >= end) return [part];
      const pieces = [];
      if (part.start < position) pieces.push({ start: part.start, blob: part.blob.slice(0, position - part.start) });
      if (part.start <= position) pieces.push({ start: position, blob: new Blob([data]) });
      if (partEnd > end) pieces.push({ start: end, blob: part.blob.slice(end - part.start) });
      return pieces;
    });
  };
  const writable = new WritableStream({
    write({ data, position }) {
      if (position > size) append(new Uint8Array(position - size));
      const overlap = Math.min(data.byteLength, size - position);
      if (overlap > 0) overwrite(data.subarray(0, overlap), position);
      if (overlap < data.byteLength) append(data.subarray(Math.max(overlap, 0)));
    },
  });
  return { writable, blob: (type) => new Blob(parts.map((part) => part.blob), { type }) };
}

function trimOption(trim) {
  const range = {};
  for (const key of ['start', 'end']) if (Number.isFinite(trim?.[key]) && trim[key] >= 0) range[key] = trim[key];
  return Object.keys(range).length ? range : undefined;
}

/** Mediabunny's tags function: the source's tags, with what is given in their place. */
function tagsOption(tags) {
  if (!tags) return undefined;
  const given = {};
  for (const key of ['title', 'artist', 'album']) if (typeof tags[key] === 'string' && tags[key].trim()) given[key] = tags[key].trim();
  const date = tags.date ? new Date(tags.date) : null;
  if (date && !Number.isNaN(date.getTime())) given.date = date;
  return async ({ creationTime, ...inputTags }) => {
    const result = { ...inputTags, ...given };
    if (tags.cover instanceof Blob && tags.cover.size) {
      const cover = { data: new Uint8Array(await tags.cover.arrayBuffer()), mimeType: tags.cover.type || 'image/jpeg', kind: 'coverFront' };
      result.images = [cover, ...(inputTags.images || []).filter((image) => image.kind !== 'coverFront')];
    }
    return result;
  };
}

async function audioOption(track, output) {
  if (!output.audioCodecs || output.audioCodecs.includes(await track.getCodec())) return {};
  const codec = await getFirstEncodableAudioCodec(output.audioCodecs);
  return codec ? { codec } : {};
}

let mp3EncoderLoaded = null;
const loadMp3Encoder = () => (mp3EncoderLoaded ??= import('./vendor/mp3-encoder.js').then(({ registerMp3Encoder }) => registerMp3Encoder()));

/**
 * Converts a media file (a Blob) to the format `to` (one of CONVERT_FORMATS; '' keeps its container: see keptFormat),
 * resolving to the new file, a Blob of its MIME type. Tracks are copied when the new container can hold their codecs,
 * else re-encoded; an audio format drops the picture.
 *   trim        { start, end }, in seconds, either may be left out: the part of the file to keep (copied tracks are
 *               cut at the key frames around it);
 *   tags        { title, artist, album, date (a Date or a date string), cover (an image Blob) }: written over the
 *               file's own where the container has tags (not MPEG-TS);
 *   onProgress  called with 0…1 as it goes;
 *   signal      an AbortSignal: aborting stops it, rejecting with the signal's reason.
 * Rejects with 'cannot convert' for a file it can't read (`unreadable` set on the error) or a codec this browser can't encode
 * for that container.
 */
export async function convertMedia(blob, { to = '', trim, tags, onProgress = () => {}, signal } = {}) {
  if (to && !Object.hasOwn(OUTPUTS, to)) throw new TypeError(`Unknown format: ${to}`);
  signal?.throwIfAborted();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const format = await input.getFormat().catch(() => null);
    if (!format) throw Object.assign(cannotConvert(), { unreadable: true });
    const extension = to || await keptExtension(input);
    const output = OUTPUTS[extension];
    if (output.audioCodecs?.includes('mp3')) await loadMp3Encoder();
    const writer = blobWriter();
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: output.container(), target: new StreamTarget(writer.writable, { chunked: true }) }),
      video: output.kind === 'audio' ? { discard: true } : {},
      audio: (track) => audioOption(track, output),
      trim: trimOption(trim),
      tags: tagsOption(tags),
      showWarnings: false,
    }).catch((error) => { throw error instanceof TypeError ? error : cannotConvert(); });
    const kinds = output.kind === 'audio' ? ['audio'] : ['video', 'audio'];
    const lost = conversion.discardedTracks.some(({ track, reason }) => reason !== 'discarded_by_user' && kinds.includes(track.type)
      && !conversion.utilizedTracks.some((utilized) => utilized.type === track.type));
    if (!conversion.isValid || !conversion.utilizedTracks.length || lost) throw cannotConvert();
    signal?.throwIfAborted();
    conversion.onProgress = (progress) => onProgress(progress);
    const cancel = () => void conversion.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await conversion.execute();
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    return writer.blob(output.mimeType);
  } finally {
    input.dispose();
  }
}

// ---------------------------------------------------------------------------------------------- the Media studio
const AUDIO_CODECS_OF = { mp4: ['aac', 'opus', 'mp3'], mov: ['aac', 'opus', 'mp3'], mkv: ['opus', 'aac', 'mp3', 'flac', 'vorbis'], webm: ['opus', 'vorbis'] };
const VIDEO_CODECS = ['avc', 'hevc', 'vp9', 'av1', 'vp8'];
const VIDEO_CODECS_OF = { mp4: ['avc', 'hevc', 'vp9', 'av1'], mov: ['avc', 'hevc'], mkv: ['avc', 'hevc', 'vp9', 'av1', 'vp8'], webm: ['vp9', 'av1', 'vp8'] };

/**
 * What the studio needs to know of a file: { extension, duration, size, hasVideo, hasAudio, width, height (as shown: its
 * rotation applied), frameRate, videoCodec, videoBitrate, audioCodec, audioBitrate, sampleRate, channels }. Throws
 * 'cannot convert' (`unreadable`) for a file it can't read.
 */
export async function probeMedia(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const extension = await keptExtension(input).catch(() => { throw Object.assign(cannotConvert(), { unreadable: true }); });
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw Object.assign(cannotConvert(), { unreadable: true });
    const info = { extension, duration: await input.computeDuration(), size: blob.size, hasVideo: !!video, hasAudio: !!audio };
    if (video) {
      const stats = await video.computePacketStats(120).catch(() => null);
      Object.assign(info, {
        width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), videoCodec: await video.getCodec(),
        frameRate: stats && Number.isFinite(stats.averagePacketRate) ? stats.averagePacketRate : 30, videoBitrate: Math.round((await video.getAverageBitrate().catch(() => 0)) || 0),
        decodable: await video.canDecode().catch(() => false),
      });
    }
    if (audio) {
      Object.assign(info, {
        audioCodec: await audio.getCodec(), sampleRate: await audio.getSampleRate(), channels: await audio.getNumberOfChannels(),
        audioBitrate: Math.round((await audio.getAverageBitrate().catch(() => 0)) || 0),
      });
    }
    return info;
  } finally {
    input.dispose();
  }
}

/** Where a fast cut starting at `time` really starts: the key frame at or before it (the time itself for sound only). */
export async function keyFrameBefore(blob, time) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return time;
    const packet = await new EncodedPacketSink(video).getKeyPacket(time, { metadataOnly: true });
    return packet ? Math.max(0, packet.timestamp) : 0;
  } finally {
    input.dispose();
  }
}

/** The codecs this browser can write into a studio format, for a picture of this size: { video: [...], audio: [...] }. */
export async function encodableCodecs(to, { width = 1280, height = 720 } = {}) {
  const output = OUTPUTS[to];
  if (!output) return { video: [], audio: [] };
  const audio = await getEncodableAudioCodecs(output.audioCodecs || AUDIO_CODECS_OF[to] || ['aac', 'opus']);
  if (output.kind === 'audio') return { video: [], audio };
  return { video: await getEncodableVideoCodecs(VIDEO_CODECS_OF[to] || VIDEO_CODECS, { width, height }), audio };
}

// A decoded piece of sound as Float32 planes, and planes as a piece.
function planesOf(sample) {
  return Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
    const plane = new Float32Array(sample.numberOfFrames);
    sample.copyTo(plane, { planeIndex, format: 'f32-planar' });
    return plane;
  });
}
function sampleOf(planes, sampleRate, timestamp) {
  const frames = planes[0].length;
  const data = new Float32Array(frames * planes.length);
  planes.forEach((plane, channel) => data.set(plane, channel * frames));
  return new AudioSample({ data, format: 'f32-planar', numberOfChannels: planes.length, sampleRate, timestamp });
}

/** The picture's frames retimed for a speed (at most 60 a second kept when sped up). */
function retimed(speed) {
  let last = -Infinity;
  return (sample) => {
    const timestamp = sample.timestamp / speed;
    if (speed > 1 && timestamp < last + 1 / 60 - 1e-6) return null;
    last = timestamp;
    sample.setTimestamp(timestamp);
    sample.setDuration(sample.duration / speed);
    return sample;
  };
}

/**
 * The studio's export (exportEdit, utils/studio-edit.js) as Mediabunny's Conversion options, for a source (probeMedia):
 * { video, audio, trim, copy? }. `extra`: what the analysis found — gain (dB), removed (stretches left out, in the cut's
 * time), the trim moved past silences, the bitrates of a size target.
 */
export function editConversionOptions(edit, source, extra = {}) {
  const output = OUTPUTS[edit.to] || OUTPUTS.mp4;
  const trim = extra.trim || edit.trim;
  const options = { trim: trimOption(trim) };
  if (edit.exact && options.trim) options.copy = false;
  const speed = edit.speed || 1;
  if (output.kind === 'audio' || !source.hasVideo) options.video = { discard: true };
  else {
    const turned = rotatedSize(source.width, source.height, edit.rotate || 0);
    const video = { ...orientation(edit) };
    if (!video.rotate) delete video.rotate;
    if (!video.flip) delete video.flip;
    if (edit.crop && !isWholeFrame(edit.crop, turned.width, turned.height)) video.crop = evenCrop(edit.crop, turned.width, turned.height);
    const width = extra.width || edit.width, height = extra.height || edit.height;
    const picture = video.crop || turned;
    if (width && height && (width !== picture.width || height !== picture.height)) Object.assign(video, { width, height, fit: 'fill' });
    if (edit.videoCodec) video.codec = edit.videoCodec;
    const bitrate = extra.videoBitrate || 0;
    if (edit.exact) Object.assign(video, { forceTranscode: true, quality: bitrate ? new Quality({ bitrate, bitrateMode: 'constant' }) : new Quality(edit.quality || 'high') });
    if (speed !== 1) video.process = retimed(speed);
    if (edit.reverse) Object.assign(video, { keyFrameInterval: 0.5, allowTransformationMetadata: false, forceTranscode: true });
    options.video = video;
  }
  if (edit.mute || !source.hasAudio) options.audio = { discard: true };
  else {
    const audio = {};
    if (edit.audioCodec) audio.codec = edit.audioCodec;
    if (edit.exact || edit.soundChanges) Object.assign(audio, { forceTranscode: true, quality: extra.audioBitrate ? new Quality({ bitrate: extra.audioBitrate }) : new Quality(edit.quality || 'high') });
    const sampleRate = source.sampleRate || 48000, channels = source.channels || 2;
    const duration = extra.duration || ((trim.end - trim.start) / speed);
    const effects = soundEffects({
      sampleRate, channels, removed: extra.removed || [], speed, gain: extra.gain || 0, limiter: !!edit.loudness && edit.limiter !== false,
      fadeIn: edit.fadeIn || 0, fadeOut: edit.fadeOut || 0, duration,
    });
    if (effects) {
      let written = 0;
      audio.process = (sample) => {
        const planes = effects(planesOf(sample), sample.timestamp);
        if (!planes[0] || !planes[0].length) return null;
        const piece = sampleOf(planes, sample.sampleRate, written / sample.sampleRate);
        written += planes[0].length;
        return piece;
      };
      audio.processedNumberOfChannels = channels;
      audio.processedSampleRate = sampleRate;
    }
    options.audio = audio;
  }
  return options;
}

/** The sound of the cut measured: its loudness and its silences (each only when asked). */
async function analyseSound(input, edit, { onProgress, signal }) {
  const track = await input.getPrimaryAudioTrack();
  if (!track || edit.mute || (!edit.loudness && !edit.silence)) return null;
  const sampleRate = await track.getSampleRate(), channels = await track.getNumberOfChannels();
  const meter = edit.loudness ? new LoudnessMeter(sampleRate, channels) : null;
  const finder = edit.silence ? new SilenceFinder(sampleRate, { threshold: edit.silence.threshold, minimum: edit.silence.minimum }) : null;
  const { start, end } = edit.trim;
  for await (const sample of new AudioSampleSink(track).samples(start, end)) {
    try {
      signal?.throwIfAborted();
      // (only the part inside the cut)
      const from = Math.max(0, Math.round((start - sample.timestamp) * sample.sampleRate));
      const to = Math.min(sample.numberOfFrames, Math.round((end - sample.timestamp) * sample.sampleRate));
      if (to <= from) continue;
      const planes = planesOf(sample).map((plane) => (from || to < plane.length ? plane.subarray(from, to) : plane));
      meter?.push(planes);
      finder?.push(planes);
      onProgress(Math.min(1, (sample.timestamp - start) / Math.max(0.001, end - start)));
    } finally {
      sample.close();
    }
  }
  return { loudness: meter ? meter.result() : null, silence: finder ? finder.result() : null };
}

/**
 * Exports the studio's edit of a file (exportEdit, utils/studio-edit.js) through the conversion: measures the sound first
 * when it is normalized or its silences trimmed, cuts, turns, flips, crops, resizes, changes the speed, the sound's level
 * and fades, re-encodes to a size target (once more, with a lower bitrate, when the first try is too big), reverses (a
 * second pass: utils/studio-edit.js REVERSE_LIMIT). Resolves to { blob, extension, size, attempts, loudness, plan }.
 *   source      probeMedia's answer for the file;
 *   onProgress  0…1 as it goes; signal: an AbortSignal (aborting rejects with its reason).
 */
export async function editMedia(blob, edit, { source, onProgress = () => {}, signal } = {}) {
  signal?.throwIfAborted();
  const info = source || await probeMedia(blob);
  const output = OUTPUTS[edit.to];
  if (!output) throw new TypeError(`Unknown format: ${edit.to}`);
  if (output.audioCodecs?.includes('mp3') || edit.audioCodec === 'mp3') await loadMp3Encoder();
  const steps = [edit.loudness || edit.silence ? 0.15 : 0, 1, edit.reverse ? 0.6 : 0];
  const total = steps.reduce((sum, step) => sum + step, 0);
  let done = 0;
  const part = (index) => (fraction) => onProgress(Math.min(1, (done + steps[index] * fraction) / total));
  const extra = {};
  let measured = null;
  if (steps[0]) {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try { measured = await analyseSound(input, edit, { onProgress: part(0), signal }); } finally { input.dispose(); }
    done += steps[0];
    if (measured?.silence) {
      const cuts = silenceCuts(measured.silence.silences, edit.trim.end - edit.trim.start, { middle: edit.silence.middle });
      extra.trim = { start: edit.trim.start + cuts.start, end: edit.trim.start + cuts.end };
      extra.removed = cuts.removed.map((range) => ({ start: range.start - cuts.start, end: range.end - cuts.start }));
    }
    if (measured?.loudness) extra.gain = gainFor(measured.loudness, edit.loudness);
  }
  const trim = extra.trim || edit.trim;
  const removedSeconds = (extra.removed || []).reduce((sum, range) => sum + range.end - range.start, 0);
  extra.duration = (trim.end - trim.start - removedSeconds) / (edit.speed || 1);
  let plan = null;
  if (edit.target) {
    plan = planCompression({
      targetBytes: edit.target, duration: extra.duration, width: output.kind === 'video' ? edit.width || info.width : 0, height: output.kind === 'video' ? edit.height || info.height : 0,
      frameRate: Math.min(60, (info.frameRate || 30) * (edit.speed || 1)), audio: info.hasAudio && !edit.mute,
      videoCodec: edit.videoCodec || (edit.to === 'webm' ? 'vp9' : 'avc'), maxHeight: edit.maxHeight,
    });
    Object.assign(extra, { videoBitrate: plan.videoBitrate, audioBitrate: plan.audioBitrate, ...(plan.width ? { width: plan.width, height: plan.height } : {}) });
  }
  const pass = async (passExtra, progress) => {
    const reverse = edit.reverse && output.kind === 'video' ? edit : null;
    // (a clip to reverse is first made with frequent key frames and a generous bitrate, then reversed at the asked one)
    const first = reverse ? { ...passExtra, videoBitrate: passExtra.videoBitrate ? passExtra.videoBitrate * 3 : 0 } : passExtra;
    let result = await convertWith(blob, edit, info, first, output, progress, signal);
    if (edit.reverse) {
      done += steps[1];
      result = await reverseMedia(result, output, { videoBitrate: passExtra.videoBitrate, audioBitrate: passExtra.audioBitrate, quality: edit.quality, onProgress: part(2), signal });
      done -= steps[1];
    }
    return result;
  };
  let result = await pass(extra, part(1));
  let attempts = 1;
  if (plan && result.size > edit.target && extra.videoBitrate) {
    extra.videoBitrate = correctedBitrate(plan, result.size, edit.target, extra.duration);
    onProgress(0);
    done = steps[0];
    result = await pass(extra, part(1));
    attempts = 2;
  }
  onProgress(1);
  return { blob: result, extension: edit.to, size: result.size, attempts, plan, loudness: measured?.loudness || null, gain: extra.gain || 0 };
}

/** One conversion of the edit, to a Blob of the output's type. */
async function convertWith(blob, edit, info, extra, output, onProgress, signal) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const writer = blobWriter();
    const options = editConversionOptions(edit, info, extra);
    const audio = options.audio;
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: output.container(), target: new StreamTarget(writer.writable, { chunked: true }) }),
      ...options,
      audio: audio.discard || audio.codec ? audio : async (track) => ({ ...(await audioOption(track, output)), ...audio }),
      showWarnings: false,
    }).catch((error) => { throw error instanceof TypeError ? error : cannotConvert(); });
    const kinds = output.kind === 'audio' ? ['audio'] : ['video', 'audio'];
    const lost = conversion.discardedTracks.some(({ track, reason }) => reason !== 'discarded_by_user' && kinds.includes(track.type)
      && !conversion.utilizedTracks.some((utilized) => utilized.type === track.type));
    if (!conversion.isValid || !conversion.utilizedTracks.length || lost) throw cannotConvert();
    signal?.throwIfAborted();
    conversion.onProgress = (progress) => onProgress(progress);
    const cancel = () => void conversion.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await conversion.execute();
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    return writer.blob(output.mimeType);
  } finally {
    input.dispose();
  }
}

/**
 * A clip played backwards: its frames read a key frame's stretch at a time from the end (copied out of the decoder, so it
 * can go on), its sound read whole and turned round, both encoded again into the output's container.
 */
async function reverseMedia(blob, output, { videoBitrate, audioBitrate, quality, onProgress, signal }) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    const writer = blobWriter();
    const target = new Output({ format: output.container(), target: new StreamTarget(writer.writable, { chunked: true }) });
    const videoSource = video ? new VideoSampleSource({ codec: await video.getCodec(), bitrate: videoBitrate ? new Quality({ bitrate: videoBitrate, bitrateMode: 'constant' }) : new Quality(quality || 'high') }) : null;
    const audioCodec = audio ? await audio.getCodec() : null;
    const audioSource = audio ? new AudioSampleSource({ codec: audioCodec, ...(['flac'].includes(audioCodec) || String(audioCodec).startsWith('pcm') ? {} : { bitrate: audioBitrate ? new Quality({ bitrate: audioBitrate }) : new Quality(quality || 'high') }) }) : null;
    if (videoSource) target.addVideoTrack(videoSource);
    if (audioSource) target.addAudioTrack(audioSource);
    await target.start();
    // The sound, whole (it is short): turned round, added a second at a time as the pictures get there.
    let sound = null, sampleRate = 48000, soundAdded = 0;
    if (audio) {
      const pieces = [];
      for await (const sample of new AudioSampleSink(audio).samples()) { pieces.push(planesOf(sample)); sampleRate = sample.sampleRate; sample.close(); }
      const channels = pieces[0]?.length || 0;
      sound = Array.from({ length: channels }, (_, channel) => {
        const plane = new Float32Array(pieces.reduce((sum, piece) => sum + piece[channel].length, 0));
        let at = 0;
        for (const piece of pieces) { plane.set(piece[channel], at); at += piece[channel].length; }
        return plane.reverse();
      });
    }
    const addSound = async (until) => {
      if (!sound || !sound.length) return;
      const end = Math.min(sound[0].length, Math.round(until * sampleRate));
      while (soundAdded < end) {
        const next = Math.min(end, soundAdded + sampleRate);
        const piece = sampleOf(sound.map((plane) => plane.slice(soundAdded, next)), sampleRate, soundAdded / sampleRate);
        await audioSource.add(piece);
        piece.close();
        soundAdded = next;
      }
    };
    if (video) {
      const keys = [];
      for await (const packet of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) if (packet.type === 'key') keys.push(packet.timestamp);
      const sink = new VideoSampleSink(video);
      const width = await video.getDisplayWidth(), height = await video.getDisplayHeight();
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      for (let index = keys.length - 1; index >= 0; index--) {
        signal?.throwIfAborted();
        const frames = [];
        for await (const sample of sink.samples(keys[index], index + 1 < keys.length ? keys[index + 1] : Infinity)) {
          context.drawImage(sample.toCanvasImageSource(), 0, 0, width, height);
          frames.push(new VideoSample(canvas, { timestamp: Math.max(0, duration - sample.timestamp - sample.duration), duration: sample.duration }));
          sample.close();
        }
        for (const frame of frames.reverse()) { await videoSource.add(frame); frame.close(); }
        const reached = duration - keys[index];
        await addSound(reached);
        onProgress(Math.min(1, reached / Math.max(0.001, duration)));
      }
    }
    await addSound(Infinity);
    await target.finalize();
    return writer.blob(output.mimeType);
  } finally {
    input.dispose();
  }
}

// ------------------------------------------------------------------------------------------- clips joined, music added
const MERGE_AUDIO_CODECS = (to) => OUTPUTS[to].audioCodecs || AUDIO_CODECS_OF[to] || (to === 'wav' ? ['pcm-s16'] : ['aac', 'opus']);
/** The codecs a format holds as they are (what joined clips can be copied in): { video, audio }. */
export const containerCodecs = (to) => (OUTPUTS[to] ? { video: VIDEO_CODECS_OF[to] || [], audio: MERGE_AUDIO_CODECS(to) } : { video: [], audio: [] });
const SOUND_BLOCK = 4096; // sound frames mixed at a time

const hex = (buffer) => (buffer ? Array.from(new Uint8Array(ArrayBuffer.isView(buffer) ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer), (value) => value.toString(16).padStart(2, '0')).join('') : '');

/** A clip's tracks and what mergePlan compares of them. */
async function describeClip(input) {
  const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
  if (!video && !audio) throw Object.assign(cannotConvert(), { unreadable: true });
  const clip = { video, audio, hasVideo: !!video, hasAudio: !!audio, duration: await input.computeDuration() };
  if (video) {
    const stats = await video.computePacketStats(120).catch(() => null);
    const config = await video.getDecoderConfig().catch(() => null);
    Object.assign(clip, {
      videoCodec: await video.getCodec(), width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), rotation: await video.getRotation(),
      frameRate: stats && Number.isFinite(stats.averagePacketRate) ? stats.averagePacketRate : 30, videoDecoderConfig: config,
      videoConfig: config ? `${config.codec}|${config.codedWidth}x${config.codedHeight}|${hex(config.description)}` : '',
    });
    clip.videoConfig += `|${clip.rotation}`;
  }
  if (audio) {
    Object.assign(clip, {
      audioCodec: await audio.getCodec(), sampleRate: await audio.getSampleRate(), channels: await audio.getNumberOfChannels(),
      audioDecoderConfig: await audio.getDecoderConfig().catch(() => null),
    });
  }
  return clip;
}

/** The music as a stream of planes at the joined sound's rate and channels, looped when asked, silence once it ends. */
function musicFeed(track, sampleRate, channels, loop) {
  let iterator = null, resampler = null, pending = [], pendingLength = 0, ended = false, heard = false;
  const pull = async () => {
    if (!iterator) { iterator = new AudioSampleSink(track).samples()[Symbol.asyncIterator](); resampler = null; }
    const next = await iterator.next();
    if (next.done) {
      iterator = null;
      if (!loop || !heard) ended = true;
      return;
    }
    const sample = next.value;
    try {
      resampler ??= new Resampler(sample.sampleRate, sampleRate);
      const planes = resampler.push(mapChannels(planesOf(sample), channels));
      if (planes[0]?.length) { pending.push(planes); pendingLength += planes[0].length; heard = true; }
    } finally { sample.close(); }
  };
  return {
    async read(count) {
      while (pendingLength < count && !ended) await pull();
      const out = Array.from({ length: channels }, () => new Float32Array(count));
      let at = 0;
      while (at < count && pending.length) {
        const piece = pending[0], take = Math.min(count - at, piece[0].length);
        piece.forEach((plane, channel) => out[channel].set(plane.subarray(0, take), at));
        at += take;
        pendingLength -= take;
        if (take === piece[0].length) pending.shift(); else pending[0] = piece.map((plane) => plane.subarray(take));
      }
      return out;
    },
    stop: () => { iterator?.return?.(); },
  };
}

/**
 * Clips joined into one file, music under (or instead of) their sound: the studio's Clips and Music tools
 * (utils/studio-merge.js plans it). The pictures are copied as they are when every clip shares its codec, setup, size and
 * frame rate (cut at the key frames), else drawn again at one size (the first clip's picture after the studio's crop, turn
 * and resize, or the largest clip's), the others letterboxed or filling it, at the first clip's frame rate. The sound is
 * brought to one rate and number of channels and mixed with the music (its volume, looped or not, faded out at the end).
 *   clips   [{ blob, start, end }]: the first one is the file open in the studio (`edit`: exportEdit, its crop, turn,
 *           flips and size);
 *   options { size ('first' | 'largest'), fit ('contain' | 'cover'), exact, music: { blob, mode, soundVolume, musicVolume,
 *           loop, fadeOut } or null, onProgress, signal }.
 * Resolves to { blob, extension, size, plan, duration }.
 */
export async function combineMedia(clips, edit, { size = 'first', fit = 'contain', exact = false, music = null, onProgress = () => {}, signal } = {}) {
  signal?.throwIfAborted();
  const output = OUTPUTS[edit.to];
  if (!output) throw new TypeError(`Unknown format: ${edit.to}`);
  const inputs = clips.map((clip) => new Input({ source: new BlobSource(clip.blob), formats: ALL_FORMATS }));
  const musicInput = music ? new Input({ source: new BlobSource(music.blob), formats: ALL_FORMATS }) : null;
  let target = null, feed = null, finished = false;
  try {
    const parts = [];
    for (const [index, input] of inputs.entries()) {
      const described = await describeClip(input);
      const start = Math.max(0, Math.min(clips[index].start || 0, described.duration));
      const end = clips[index].end > start ? Math.min(clips[index].end, described.duration) : described.duration;
      parts.push({ ...described, start, end, input });
    }
    const musicTrack = musicInput ? await musicInput.getPrimaryAudioTrack() : null;
    if (music && !musicTrack) throw Object.assign(cannotConvert(), { unreadable: true });
    const first = parts[0];
    const turnedFirst = first.hasVideo ? rotatedSize(first.width, first.height, edit.rotate || 0) : null;
    const picture = first.hasVideo && edit.width ? { width: edit.width, height: edit.height } : turnedFirst;
    const pictureChanges = first.hasVideo && (!!edit.rotate || edit.flipHorizontal || edit.flipVertical || !!edit.crop || !!edit.videoCodec
      || picture.width !== (turnedFirst.width & ~1) || picture.height !== (turnedFirst.height & ~1));
    const plan = mergePlan(parts, {
      kind: output.kind, picture, size, pictureChanges, soundChanges: !!edit.audioCodec, exact, mute: !!edit.mute || music?.mode === 'replace', music: !!musicTrack,
      videoCodecs: VIDEO_CODECS_OF[edit.to] || [], audioCodecs: MERGE_AUDIO_CODECS(edit.to),
    });
    if (output.audioCodecs?.includes('mp3') || edit.audioCodec === 'mp3') await loadMp3Encoder();

    // Where each clip really starts (a copied picture starts at the key frame before), and where it goes in the file.
    let offset = 0;
    for (const part of parts) {
      if (plan.video === 'copy') {
        const key = await new EncodedPacketSink(part.video).getKeyPacket(part.start, { verifyKeyPackets: true }) || await new EncodedPacketSink(part.video).getFirstKeyPacket();
        part.key = key;
        part.start = key ? Math.max(0, key.timestamp) : 0;
      }
      part.offset = offset;
      offset += part.end - part.start;
    }
    const total = Math.max(0.001, offset);

    const writer = blobWriter();
    target = new Output({ format: output.container(), target: new StreamTarget(writer.writable, { chunked: true }) });
    let videoSource = null, audioSource = null;
    if (plan.video === 'copy') {
      videoSource = new EncodedVideoPacketSource(first.videoCodec);
      target.addVideoTrack(videoSource, { rotation: first.rotation || 0 });
    } else if (plan.video === 'encode') {
      const encodable = await getEncodableVideoCodecs(VIDEO_CODECS_OF[edit.to] || VIDEO_CODECS, { width: plan.width, height: plan.height });
      const codec = [edit.videoCodec, first.videoCodec, ...encodable].find((each) => each && encodable.includes(each));
      if (!codec) throw cannotConvert();
      videoSource = new VideoSampleSource({ codec, bitrate: new Quality(edit.quality || 'high') });
      target.addVideoTrack(videoSource, { frameRate: plan.frameRate });
    }
    const firstSound = parts.find((part) => part.hasAudio);
    if (plan.audio === 'copy') {
      audioSource = new EncodedAudioPacketSource(firstSound.audioCodec);
      target.addAudioTrack(audioSource);
    } else if (plan.audio === 'encode') {
      const list = MERGE_AUDIO_CODECS(edit.to);
      const encodable = await getEncodableAudioCodecs(list, { numberOfChannels: plan.channels, sampleRate: plan.sampleRate });
      const codec = [edit.audioCodec, firstSound?.audioCodec, ...encodable].find((each) => each && encodable.includes(each));
      if (!codec) throw cannotConvert();
      const lossless = codec === 'flac' || String(codec).startsWith('pcm');
      audioSource = new AudioSampleSource({ codec, ...(lossless ? {} : { bitrate: new Quality(edit.quality || 'high') }) });
      target.addAudioTrack(audioSource);
    }
    if (!videoSource && !audioSource) throw cannotConvert();
    await target.start();

    // The sound, added up to a time as the pictures get there (the file's tracks interleaved).
    if (musicTrack && plan.audio === 'encode') feed = musicFeed(musicTrack, plan.sampleRate, plan.channels, !!music.loop);
    const keepClipSound = !edit.mute && music?.mode !== 'replace';
    const sound = audioSource ? (plan.audio === 'copy' ? copiedSound(parts, audioSource) : mixedSound(parts, plan, { keepClipSound, music, feed, total }, audioSource)) : null;
    const soundUntil = (time) => (sound ? sound.until(time) : Promise.resolve());
    const reached = (time) => onProgress(Math.min(1, time / total));

    if (plan.video === 'copy') {
      let meta = { decoderConfig: first.videoDecoderConfig };
      for (const part of parts) {
        const sink = new EncodedPacketSink(part.video);
        for await (const packet of sink.packets(part.key || undefined)) {
          signal?.throwIfAborted();
          if (packet.type === 'key' && packet.timestamp >= part.end - 1e-6) break;
          if (packet.timestamp >= part.end - 1e-6 || packet.timestamp < part.start - 1e-6) continue;
          const time = part.offset + packet.timestamp - part.start;
          await videoSource.add(packet.clone({ timestamp: time }), meta || undefined);
          meta = null;
          await soundUntil(time);
          reached(time);
        }
      }
    } else if (plan.video === 'encode') {
      const canvas = new OffscreenCanvas(plan.width, plan.height);
      const context = canvas.getContext('2d');
      const step = 1 / plan.frameRate;
      let written = 0;
      for (const [index, part] of parts.entries()) {
        const length = part.end - part.start;
        const count = Math.max(1, Math.round(length * plan.frameRate));
        const times = Array.from({ length: count }, (_, i) => part.start + i * step);
        const paint = (image) => {
          context.setTransform(1, 0, 0, 1, 0, 0);
          context.fillStyle = '#000';
          context.fillRect(0, 0, plan.width, plan.height);
          if (!image) return;
          if (index === 0) {
            const box = edit.crop || { left: 0, top: 0, ...turnedFirst };
            const place = fitRect(picture.width, picture.height, plan.width, plan.height, fit);
            paintPicture(context, image, { width: part.width, height: part.height, edit, box, scaleX: place.width / box.width, scaleY: place.height / box.height, x: place.x, y: place.y });
          } else {
            const place = fitRect(part.width, part.height, plan.width, plan.height, fit);
            context.drawImage(image, place.x, place.y, place.width, place.height);
          }
        };
        const decodable = part.hasVideo && await part.video.canDecode().catch(() => false);
        const pictures = decodable ? new CanvasSink(part.video, { poolSize: 2 }).canvasesAtTimestamps(times) : null;
        for (let i = 0; i < count; i++) {
          signal?.throwIfAborted();
          const wrapped = pictures ? (await pictures.next()).value : null;
          paint(wrapped ? wrapped.canvas : null);
          const time = part.offset + i * step;
          const frame = new VideoSample(canvas, { timestamp: written * step, duration: step });
          await videoSource.add(frame);
          frame.close();
          written++;
          await soundUntil(time);
          reached(time);
        }
        await pictures?.return?.();
      }
    }
    await soundUntil(Infinity);
    reached(total);
    await target.finalize();
    finished = true;
    const result = writer.blob(output.mimeType);
    return { blob: result, extension: edit.to, size: result.size, plan, duration: total };
  } catch (error) {
    if (target && !finished) await target.cancel().catch(() => {});
    signal?.throwIfAborted();
    throw error;
  } finally {
    feed?.stop();
    for (const input of inputs) input.dispose();
    musicInput?.dispose();
  }
}

/** The clips' sound copied as it is (they all share its codec and setup): until(time) adds it up to `time`. */
function copiedSound(parts, source) {
  const packets = (async function* () {
    let meta = { decoderConfig: parts.find((part) => part.hasAudio).audioDecoderConfig };
    for (const part of parts) {
      for await (const packet of new EncodedPacketSink(part.audio).packets()) {
        if (packet.timestamp < part.start - 1e-6) continue;
        if (packet.timestamp >= part.end - 1e-6) break;
        yield { packet: packet.clone({ timestamp: part.offset + packet.timestamp - part.start }), meta };
        meta = null;
      }
    }
  })();
  let next = null;
  return {
    async until(time) {
      for (;;) {
        next ??= await packets.next();
        if (next.done || next.value.packet.timestamp > time) return;
        await source.add(next.value.packet, next.value.meta || undefined);
        next = null;
      }
    },
  };
}

/**
 * The clips' sound (silence where a clip has none, or when it is left out) at the plan's rate and channels, mixed with
 * the music (utils/studio-merge.js mixGains): until(time) adds it up to `time`.
 */
function mixedSound(parts, plan, { keepClipSound, music, feed, total }, source) {
  const { sampleRate, channels } = plan;
  // Each clip's sound, exactly as long as the clip.
  const blocks = (async function* () {
    for (const part of parts) {
      const length = Math.round((part.end - part.start) * sampleRate);
      let given = 0;
      if (keepClipSound && part.hasAudio) {
        const resampler = new Resampler(part.sampleRate, sampleRate);
        for await (const sample of new AudioSampleSink(part.audio).samples(part.start, part.end)) {
          try {
            const from = Math.max(0, Math.round((part.start - sample.timestamp) * sample.sampleRate));
            const to = Math.min(sample.numberOfFrames, Math.round((part.end - sample.timestamp) * sample.sampleRate));
            if (to <= from) continue;
            let planes = planesOf(sample).map((plane) => plane.subarray(from, to));
            planes = resampler.push(mapChannels(planes, channels));
            const take = Math.min(planes[0].length, length - given);
            if (take <= 0) continue;
            yield planes.map((plane) => plane.subarray(0, take));
            given += take;
          } finally { sample.close(); }
        }
      }
      while (given < length) {
        const take = Math.min(SOUND_BLOCK, length - given);
        yield Array.from({ length: channels }, () => new Float32Array(take));
        given += take;
      }
    }
  })();
  let written = 0, done = false;
  const gains = { mode: keepClipSound ? 'mix' : 'replace', soundVolume: music ? music.soundVolume : 1, musicVolume: music ? music.musicVolume : 0, fadeOut: music ? music.fadeOut : 0, duration: total };
  return {
    async until(time) {
      while (!done && written / sampleRate <= time) {
        const next = await blocks.next();
        if (next.done) { done = true; return; }
        const planes = next.value, length = planes[0].length;
        if (!length) continue;
        const start = mixGains(gains, written / sampleRate), end = mixGains(gains, (written + length) / sampleRate);
        const tune = feed ? await feed.read(length) : null;
        const mixed = planes.map((plane, channel) => {
          const out = new Float32Array(length);
          for (let i = 0; i < length; i++) {
            const along = i / length;
            const soundGain = start.sound + (end.sound - start.sound) * along;
            const musicGain = start.music + (end.music - start.music) * along;
            out[i] = plane[i] * soundGain + (tune ? tune[channel][i] * musicGain : 0);
          }
          return out;
        });
        const piece = sampleOf(mixed, sampleRate, written / sampleRate);
        await source.add(piece);
        piece.close();
        written += length;
      }
    },
  };
}

/**
 * A file opened for the studio's timeline (studio.js), read only as far as asked: frames(times, { width, height }) yields
 * its pictures at those times, small (a Mediabunny WrappedCanvas, or null where there is none); pictures(times) yields
 * them whole, as the file shows them (for the GIF and the frames grabbed: each one is drawn before the next is asked for);
 * waveform(count) the loudest sample of each of `count` equal stretches of its sound (0…1), decoded as it streams.
 * dispose() lets it go.
 */
export function openMedia(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  let canvasSink = null, pictureSink = null;
  const decodableTrack = async () => {
    const track = await input.getPrimaryVideoTrack();
    return track && (await track.canDecode().catch(() => false)) ? track : null;
  };
  return {
    async *frames(times, { width, height }) {
      const track = await decodableTrack();
      if (!track) return;
      canvasSink ??= new CanvasSink(track, { width, height, fit: 'cover', poolSize: 0 });
      yield* canvasSink.canvasesAtTimestamps(times);
    },
    async *pictures(times) {
      const track = await decodableTrack();
      if (!track) return;
      pictureSink ??= new CanvasSink(track, { poolSize: 2 });
      yield* pictureSink.canvasesAtTimestamps(times);
    },
    async waveform(count, { signal, onProgress = () => {} } = {}) {
      const track = await input.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode().catch(() => false))) return null;
      const duration = await input.computeDuration();
      const peaks = new Float32Array(count);
      const perSecond = count / Math.max(0.001, duration);
      for await (const sample of new AudioSampleSink(track).samples()) {
        try {
          signal?.throwIfAborted();
          const planes = planesOf(sample);
          const step = perSecond / sample.sampleRate;
          let bucket = sample.timestamp * perSecond;
          for (let i = 0; i < sample.numberOfFrames; i++, bucket += step) {
            const index = Math.min(count - 1, Math.max(0, Math.floor(bucket)));
            for (const plane of planes) {
              const value = Math.abs(plane[i]);
              if (value > peaks[index]) peaks[index] = Math.min(1, value);
            }
          }
          onProgress(Math.min(1, (sample.timestamp + sample.duration) / Math.max(0.001, duration)), peaks);
        } finally {
          sample.close();
        }
      }
      return peaks;
    },
    dispose: () => input.dispose(),
  };
}
