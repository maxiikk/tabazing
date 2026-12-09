// Several tracks muxed into one file with Mediabunny (utils/vendor/): the media downloader's chosen quality with one or more
// sound tracks and subtitles (download.js), and a live recording's separate picture and sound (utils/record-host.js).
// The tracks' packets are copied as they are (no re-encoding), in time order across the tracks, their times moved so the
// file starts at 0 and kept going forward over a stream's discontinuities (its clock starting again). MKV takes any codec
// and any number of sound and subtitle tracks; MP4 takes the usual codecs and subtitles as WebVTT (wvtt: Mediabunny writes
// no tx3g / mov_text, so a player that shows only those needs the .srt beside it). Each track gets its language (ISO 639-2,
// as both containers name them), its name, and whether it is the default one. Runs in a page or a worker; no chrome.*.
import {
  Input, Output, BlobSource, BufferSource, StreamTarget, ALL_FORMATS, EncodedPacketSink, EncodedVideoPacketSource, EncodedAudioPacketSource,
  TextSubtitleSource, Mp4OutputFormat, MkvOutputFormat,
} from './vendor/mediabunny.js';
import { joinVttParts, convertSubtitles } from './subtitles.js';
import { languageCode } from './stream-tracks.js';

/**
 * The file's tracks in order, with their metadata: the picture first, then each sound and each subtitle track as given,
 * each named and tagged with its language; the default one of each kind is the one marked so, else the first (subtitles:
 * only one marked so, none otherwise, as players then show none until asked).
 *   tracks  [{ kind: 'video' | 'audio' | 'subtitle', language, name, default }]
 * → [{ kind, index (in `tracks`), languageCode, name, default }]
 */
export function trackPlan(tracks) {
  const order = ['video', 'audio', 'subtitle'];
  const plan = [];
  for (const kind of order) {
    const ofKind = tracks.map((track, index) => ({ track, index })).filter((entry) => entry.track.kind === kind);
    const chosen = ofKind.find((entry) => entry.track.default) || (kind === 'subtitle' ? null : ofKind[0]);
    for (const { track, index } of ofKind) {
      plan.push({ kind, index, languageCode: languageCode(track.language), name: String(track.name || '').trim(), default: !!chosen && chosen.index === index });
    }
  }
  return plan;
}

/**
 * A WritableStream for Mediabunny's StreamTarget that gathers the file into Blob parts as it is written (the browser
 * keeps large blobs on disk), so the file is never whole in memory. Writes at a position already written (headers
 * patched once their sizes are known) replace that range of the parts.
 */
export function blobWriter() {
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

const sourceOf = (data) => (data instanceof Blob ? new BlobSource(data) : new BufferSource(data));

/** One track's packets over the pieces of its file, each piece's moved to start where the one before ended. */
async function* piecePackets(tracks) {
  let end = null;
  for (const track of tracks) {
    let shift = null;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      shift ??= end === null ? 0 : end - packet.timestamp;
      const timestamp = packet.timestamp + shift;
      end = Math.max(end ?? -Infinity, timestamp + packet.duration);
      yield shift ? packet.clone({ timestamp }) : packet;
    }
  }
}
const JUMP_BACK_SECONDS = 1; // (a packet this much before the last one: the stream's clock started again)

/**
 * The tracks muxed into one file.
 *   media      [{ data (a Blob or ArrayBuffer: a file; or an array of them: the pieces of one, a recording's parts before and
 *              after its clock started again, joined end to end), take: 'video' | 'audio' | 'all', language, name, default }]:
 *              which tracks of each file go in ('all': its picture and its sound), the language, name and default flag for them;
 *   subtitles  [{ text (WebVTT, SRT or TTML) or parts (a stream's WebVTT parts), language, name, default }];
 *   format     'mkv' or 'mp4';
 *   write      (position, bytes) => Promise: where the file goes (a file written in place); without, it is gathered and
 *              resolved as a Blob;
 *   onProgress 0…1; signal: an AbortSignal.
 * Resolves to { blob?, mimeType, tracks: [{ kind, languageCode, name, default }] }. Rejects with 'no tracks' when the files
 * have none it can copy, 'codecs' when MP4 can't hold one.
 */
export async function muxTracks({ media = [], subtitles = [], format = 'mkv', write = null, onProgress = () => {}, signal } = {}) {
  const pieces = media.map((entry) => (Array.isArray(entry.data) ? entry.data : [entry.data]).map((data) => new Input({ source: sourceOf(data), formats: ALL_FORMATS })));
  const inputs = pieces.flat();
  try {
    // Every track to copy, with what it is (`tracks`: the same one in each piece of the file).
    const wanted = [];
    for (const [index, entry] of media.entries()) {
      const take = entry.take || 'all';
      for (const kind of ['video', 'audio']) {
        if (take !== 'all' && take !== kind) continue;
        const tracks = [];
        for (const input of pieces[index]) {
          const track = await (kind === 'video' ? input.getPrimaryVideoTrack() : input.getPrimaryAudioTrack()).catch(() => null);
          if (track && (await track.getCodec())) tracks.push(track);
        }
        if (!tracks.length) continue;
        const [track] = tracks;
        wanted.push({ kind, track, tracks, language: entry.language || (await track.getLanguageCode()), name: entry.name || '', default: !!entry.default });
      }
    }
    if (!wanted.some((entry) => entry.kind === 'video' || entry.kind === 'audio')) throw new Error('no tracks');
    const containerFormat = format === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new MkvOutputFormat();
    const supported = containerFormat.getSupportedCodecs();
    for (const entry of wanted) if (!supported.includes(await entry.track.getCodec())) throw new Error('codecs');
    const writer = write ? null : blobWriter();
    const writable = write ? new WritableStream({ write: ({ data, position }) => write(position, data) }) : writer.writable;
    const output = new Output({ format: containerFormat, target: new StreamTarget(writable, { chunked: true }) });
    const plan = trackPlan([...wanted, ...subtitles.map((subtitle) => ({ ...subtitle, kind: 'subtitle' }))]);
    const metadataOf = (step) => ({ languageCode: step.languageCode, ...(step.name ? { name: step.name } : {}), disposition: { default: step.default } });
    const copies = [];
    for (const step of plan.filter((entry) => entry.kind !== 'subtitle')) {
      const entry = wanted[step.index];
      const codec = await entry.track.getCodec();
      const source = entry.kind === 'video' ? new EncodedVideoPacketSource(codec) : new EncodedAudioPacketSource(codec);
      if (entry.kind === 'video') output.addVideoTrack(source, { ...metadataOf(step), rotation: (await entry.track.getRotation().catch(() => 0)) || 0 });
      else output.addAudioTrack(source, metadataOf(step));
      copies.push({ entry, source, decoderConfig: await entry.track.getDecoderConfig(), packets: piecePackets(entry.tracks), first: true, offset: 0, last: -Infinity });
    }
    const texts = [];
    for (const step of plan.filter((entry) => entry.kind === 'subtitle')) {
      const source = new TextSubtitleSource('webvtt');
      output.addSubtitleTrack(source, metadataOf(step));
      texts.push({ subtitle: subtitles[step.index - wanted.length], source });
    }
    await output.start();

    // Where the file's time 0 is: the earliest first packet of all.
    const heads = await Promise.all(copies.map((copy) => copy.packets.next()));
    const start = Math.min(...heads.filter((head) => !head.done).map((head) => head.value.timestamp));
    const lengths = await Promise.all(pieces.map(async (list) => (await Promise.all(list.map((input) => input.computeDuration().catch(() => 0)))).reduce((sum, length) => sum + length, 0)));
    const end = Math.max(0, ...lengths);
    const duration = Math.max(0.001, end - (Number.isFinite(start) ? start : 0));
    copies.forEach((copy, index) => { copy.head = heads[index]; });
    for (;;) {
      signal?.throwIfAborted();
      const ready = copies.filter((copy) => !copy.head.done);
      if (!ready.length) break;
      const copy = ready.reduce((earliest, candidate) => (candidate.head.value.timestamp + candidate.offset < earliest.head.value.timestamp + earliest.offset ? candidate : earliest));
      const packet = copy.head.value;
      let timestamp = packet.timestamp + copy.offset - start;
      if (timestamp < copy.last - JUMP_BACK_SECONDS) { copy.offset += copy.last - timestamp; timestamp = copy.last; }
      timestamp = Math.max(0, timestamp);
      copy.last = Math.max(copy.last, timestamp + packet.duration);
      await copy.source.add(packet.clone({ timestamp }), copy.first ? { decoderConfig: copy.decoderConfig } : undefined);
      copy.first = false;
      onProgress(Math.min(0.99, timestamp / duration));
      copy.head = await copy.packets.next();
    }
    for (const copy of copies) copy.source.close();
    for (const { subtitle, source } of texts) {
      const text = subtitle.parts ? joinVttParts(subtitle.parts) : convertSubtitles(subtitle.text, { to: 'vtt' });
      await source.add(text);
      source.close();
    }
    await output.finalize();
    onProgress(1);
    const mimeType = format === 'mp4' ? 'video/mp4' : 'video/x-matroska';
    return {
      ...(writer ? { blob: writer.blob(mimeType) } : {}), mimeType,
      tracks: plan.map((step) => ({ kind: step.kind, languageCode: step.languageCode, name: step.name, default: step.default })),
    };
  } finally {
    for (const input of inputs) input.dispose();
  }
}
