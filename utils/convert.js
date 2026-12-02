// Media conversion for the media downloader, with Mediabunny (utils/vendor/, `npm run vendor`): a downloaded file is
// turned into another container (MOV → MP4, MP4 → MKV, … — its tracks copied as they are, no re-encoding, whenever the
// new container can hold their codecs), re-encoded where it can't (MP4 → WebM: VP9 / Opus) or reduced to its sound
// (an audio target on a video: MP3 through LAME in WebAssembly, AAC, Opus, WAV). It can also cut the file
// (`trim`) and write tags (title, artist, album, date, cover). Runs in an extension page (WebCodecs); no chrome.*.
//
// Reads MP4 / M4A (fragmented ones too: YouTube's files, HLS fMP4 and DASH downloads), MOV, WebM / MKV, MP3, AAC
// (ADTS), Ogg, WAV, FLAC and MPEG-TS (.ts: HLS downloads).
import {
  Input, Output, Conversion, BlobSource, StreamTarget, ALL_FORMATS, getFirstEncodableAudioCodec,
  MP4, QTFF, MATROSKA, WEBM, MP3, OGG, WAVE, FLAC, ADTS, MPEG_TS,
  Mp4OutputFormat, MovOutputFormat, MkvOutputFormat, WebMOutputFormat, Mp3OutputFormat, OggOutputFormat,
  WavOutputFormat, FlacOutputFormat, AdtsOutputFormat, MpegTsOutputFormat,
} from './vendor/mediabunny.js';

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
