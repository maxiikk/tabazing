// A video-only file and an audio-only file joined into one playable file, in the page, without ffmpeg: the media
// downloader (download.js) gets YouTube's best qualities as separate video and audio streams (adaptive formats).
//   - MP4 + M4A, fragmented (moov, then moof/mdat pairs: YouTube's DASH files): one moov with both tracks (the audio as
//     track 2) and the fragments of both interleaved by time, renumbered, each moof still followed by its own mdat.
//   - MP4 + M4A, progressive (one moov with the sample tables, one mdat): one moov with both tracks, each track's chunk
//     offsets (stco, or co64 past 4 GB) moved to where its media data is in the new file.
//   - WebM + WebM audio: one Segment with both tracks (the audio as track 2), the clusters of both interleaved by time
//     (the audio's cut where the video's start, so a seek finds the audio after it), Cues for the video's clusters and
//     a SeekHead.
// The files can be gigabytes: only their headers (boxes, elements) are read, a slice at a time, and the joined Blob is
// made of the few new bytes and slices of the inputs. Only the audio's WebM clusters are read whole (their blocks name
// the track). Pure: no chrome.*, no DOM.

const READ_WINDOW_BYTES = 64 * 1024;
const MAX_UINT32 = 0xffffffff;

const cannotJoin = () => new Error('cannot join');
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes, start, end) => String.fromCharCode(...bytes.subarray(start, end));
const totalLength = (parts) => parts.reduce((total, part) => total + part.length, 0);

function concatenate(parts) {
  const out = new Uint8Array(totalLength(parts));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** Reads a Blob's bytes a window at a time: the headers of boxes and elements are many small reads close together. */
function createReader(blob) {
  let cachedStart = 0, cached = new Uint8Array(0);
  return async (start, end) => {
    end = Math.min(end, blob.size);
    if (start < cachedStart || end > cachedStart + cached.length) {
      cached = new Uint8Array(await blob.slice(start, Math.min(blob.size, Math.max(end, start + READ_WINDOW_BYTES))).arrayBuffer());
      cachedStart = start;
    }
    return cached.subarray(start - cachedStart, end - cachedStart);
  };
}

/** Which of the two containers a file is: 'mp4', 'webm' or ''. */
async function containerOf(blob) {
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (head.length >= 4 && viewOf(head).getUint32(0) === EBML_HEADER) return 'webm';
  if (head.length >= 8 && ['ftyp', 'styp', 'moov', 'free', 'skip'].includes(ascii(head, 4, 8))) return 'mp4';
  return '';
}

/** The second track is numbered 2 (1 when the first one already is 2). */
const secondTrackNumber = (first) => first === 2 ? 1 : 2;

/** The items of two lists each sorted by time, merged by time (on a tie, the first list's item goes first). */
function interleave(first, second, timeOf) {
  const out = [];
  let i = 0, j = 0;
  while (i < first.length || j < second.length) {
    if (j >= second.length || (i < first.length && timeOf(first[i]) <= timeOf(second[j]))) out.push(first[i++]);
    else out.push(second[j++]);
  }
  return out;
}

/** One file of a video-only file and an audio-only file of the same container: MP4 (+ M4A) or WebM (+ WebM audio). Throws Error('cannot join') when they can't be. */
export async function joinTracks(video, audio) {
  const [videoContainer, audioContainer] = await Promise.all([containerOf(video), containerOf(audio)]);
  if (!videoContainer || videoContainer !== audioContainer) throw cannotJoin();
  try {
    return videoContainer === 'mp4' ? await joinMp4(video, audio) : await joinWebm(video, audio);
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw cannotJoin(); // a box or element missing, or running past its end
    throw error;
  }
}

// ---- MP4 ----

const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'moof', 'traf']);
const BASE_DATA_OFFSET_PRESENT = 0x1;
const SAMPLE_DESCRIPTION_INDEX_PRESENT = 0x2;
const DEFAULT_SAMPLE_DURATION_PRESENT = 0x8;
const DATA_OFFSET_PRESENT = 0x1;
const FIRST_SAMPLE_FLAGS_PRESENT = 0x4;
const SAMPLE_DURATION_PRESENT = 0x100;

const readNumber = (view, at, size) => size === 8 ? Number(view.getBigUint64(at)) : view.getUint32(at);
const writeNumber = (view, at, size, value) => size === 8 ? view.setBigUint64(at, BigInt(value)) : view.setUint32(at, Math.min(value, MAX_UINT32));
const headerSizeOf = (box) => viewOf(box).getUint32(0) === 1 ? 16 : 8;

/** The boxes in bytes[start, end): [{ type, start, end }]. */
function boxesIn(bytes, start, end) {
  const view = viewOf(bytes), boxes = [];
  for (let at = start; at + 8 <= end;) {
    let size = view.getUint32(at), headerSize = 8;
    if (size === 1) { size = readNumber(view, at + 8, 8); headerSize = 16; } else if (size === 0) size = end - at;
    if (size < headerSize || at + size > end) throw cannotJoin();
    boxes.push({ type: ascii(bytes, at + 4, at + 8), start: at, end: at + size });
    at += size;
  }
  return boxes;
}

/** The boxes inside a box: [{ type, bytes }], the bytes being views into it. */
const children = (box) => boxesIn(box, headerSizeOf(box), box.length).map(({ type, start, end }) => ({ type, bytes: box.subarray(start, end) }));
const childOf = (box, type) => children(box).find((entry) => entry.type === type)?.bytes;
const descendant = (box, ...types) => types.reduce((found, type) => found && childOf(found, type), box);

function makeBox(type, ...payloads) {
  const header = new Uint8Array(8);
  viewOf(header).setUint32(0, 8 + totalLength(payloads));
  header.set(new TextEncoder().encode(type), 4);
  return concatenate([header, ...payloads]);
}

/** A media data box header for a payload of this many bytes (a 64-bit size past 4 GB). */
function mediaDataHeader(payloadSize) {
  const large = payloadSize + 8 > MAX_UINT32;
  const header = new Uint8Array(large ? 16 : 8), view = viewOf(header);
  header.set(new TextEncoder().encode('mdat'), 4);
  if (large) { view.setUint32(0, 1); view.setBigUint64(8, BigInt(payloadSize + 16)); } else view.setUint32(0, payloadSize + 8);
  return header;
}

/** A full box's version, flags and where its fields start. */
function fullBox(box) {
  const view = viewOf(box), at = headerSizeOf(box);
  return { view, version: box[at], flags: view.getUint32(at) & 0xffffff, at: at + 4 };
}

/** Where an mvhd's or mdhd's timescale and duration are. */
function headerTiming(box) {
  const { view, version, at } = fullBox(box);
  return version === 1
    ? { view, timescale: view.getUint32(at + 16), durationAt: at + 20, durationSize: 8 }
    : { view, timescale: view.getUint32(at + 8), durationAt: at + 12, durationSize: 4 };
}

/** A box with every box inside it passed through `rewrite(type, bytes)`, which gives its new bytes. */
function rewriteBox(box, rewrite) {
  const type = ascii(box, 4, 8);
  if (!MP4_CONTAINERS.has(type)) return rewrite(type, box);
  return rewrite(type, makeBox(type, ...children(box).map((entry) => rewriteBox(entry.bytes, rewrite))));
}

/** When a fragment starts (its tfdt, null without one) and how long it is, in its track's timescale. */
function fragmentTiming(moof, trexSampleDuration) {
  let start = null, duration = 0;
  for (const traf of children(moof).filter((entry) => entry.type === 'traf')) {
    let sampleDuration = trexSampleDuration;
    for (const { type, bytes } of children(traf.bytes)) {
      if (type === 'tfhd') {
        const { view, flags, at } = fullBox(bytes);
        const durationAt = at + 4 + (flags & BASE_DATA_OFFSET_PRESENT ? 8 : 0) + (flags & SAMPLE_DESCRIPTION_INDEX_PRESENT ? 4 : 0);
        if (flags & DEFAULT_SAMPLE_DURATION_PRESENT) sampleDuration = view.getUint32(durationAt);
      } else if (type === 'tfdt' && start === null) {
        const { view, version, at } = fullBox(bytes);
        start = readNumber(view, at, version === 1 ? 8 : 4);
      } else if (type === 'trun') {
        const { view, flags, at } = fullBox(bytes);
        const count = view.getUint32(at);
        if (!(flags & SAMPLE_DURATION_PRESENT)) { duration += count * sampleDuration; continue; }
        const samplesAt = at + 4 + (flags & DATA_OFFSET_PRESENT ? 4 : 0) + (flags & FIRST_SAMPLE_FLAGS_PRESENT ? 4 : 0);
        const entrySize = 4 * [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length;
        for (let i = 0; i < count; i++) duration += view.getUint32(samplesAt + i * entrySize);
      }
    }
  }
  return { start, duration };
}

/**
 * An MP4 file's one track and where its parts are: { ftyp, moov, trak, trackId, mvex, trex, movieTimescale,
 * durationSeconds, fragments: [{ start, moof, tail, size, time }], mediaData: [{ payloadStart, end }] }. A fragment's
 * tail is what follows its moof up to the end of its mdat (Blob slices); its time is when it starts, in seconds.
 */
async function readMp4(blob) {
  const read = createReader(blob);
  const file = { ftyp: new Uint8Array(0), moov: null, fragments: [], mediaData: [] };
  let open = null;
  for (let at = 0; at + 8 <= blob.size;) {
    const header = await read(at, at + 16), view = viewOf(header);
    let size = view.getUint32(0), headerSize = 8;
    const unsized = size === 0;
    if (size === 1) { size = readNumber(view, 8, 8); headerSize = 16; } else if (unsized) size = blob.size - at;
    if (size < headerSize || at + size > blob.size) throw cannotJoin();
    const type = ascii(header, 4, 8), end = at + size;
    if (type === 'moof') {
      if (open) throw cannotJoin();
      open = { start: at, moof: (await read(at, end)).slice(), tailStart: end };
    } else if (type === 'ftyp' || type === 'moov') {
      file[type] = (await read(at, end)).slice();
    } else if (type === 'mdat' && open) {
      if (unsized && size > MAX_UINT32) throw cannotJoin();
      // a size 0 ("to the end of the file") mdat gets its size: it won't be last any more
      open.tail = unsized ? [blob.slice(open.tailStart, at), mediaDataHeader(size - 8), blob.slice(at + 8, end)] : [blob.slice(open.tailStart, end)];
      open.size = open.moof.length + end - open.tailStart;
      file.fragments.push(open);
      open = null;
    } else if (type === 'mdat') {
      file.mediaData.push({ payloadStart: at + headerSize, end });
    }
    at = end;
  }
  if (!file.moov || open) throw cannotJoin();
  const traks = children(file.moov).filter((entry) => entry.type === 'trak');
  if (traks.length !== 1) throw cannotJoin();
  file.trak = traks[0].bytes;
  const tkhd = fullBox(childOf(file.trak, 'tkhd'));
  file.trackId = tkhd.view.getUint32(tkhd.at + (tkhd.version === 1 ? 16 : 8));
  file.mvex = childOf(file.moov, 'mvex');
  if (file.fragments.length && !file.mvex) throw cannotJoin();
  const movie = headerTiming(childOf(file.moov, 'mvhd')), media = headerTiming(descendant(file.trak, 'mdia', 'mdhd'));
  file.movieTimescale = movie.timescale;
  file.trex = file.mvex && children(file.mvex).find((entry) => entry.type === 'trex')?.bytes;
  const trexFields = file.trex && fullBox(file.trex);
  const trexSampleDuration = trexFields ? trexFields.view.getUint32(trexFields.at + 8) : 0;
  let ended = 0;
  for (const fragment of file.fragments) {
    const { start, duration } = fragmentTiming(fragment.moof, trexSampleDuration);
    fragment.time = (start ?? ended) / media.timescale;
    ended = (start ?? ended) + duration;
  }
  const movieDuration = readNumber(movie.view, movie.durationAt, movie.durationSize);
  file.durationSeconds = movieDuration ? movieDuration / movie.timescale : ended / media.timescale;
  return file;
}

/** An stco or co64 box with every chunk offset moved, written as co64 when `large`. */
function movedChunkOffsets(box, move, large) {
  const { view, at } = fullBox(box);
  const entrySize = ascii(box, 4, 8) === 'co64' ? 8 : 4, newEntrySize = large ? 8 : 4;
  const count = view.getUint32(at);
  const payload = new Uint8Array(8 + count * newEntrySize), out = viewOf(payload);
  out.setUint32(4, count);
  for (let i = 0; i < count; i++) writeNumber(out, 8 + i * newEntrySize, newEntrySize, move(readNumber(view, at + 4 + i * entrySize, entrySize)));
  return makeBox(large ? 'co64' : 'stco', payload);
}

/**
 * The joined moov: the video's mvhd (the longer duration, next_track_ID after both), the video's trak, the audio's
 * trak as `audioTrackId` (its durations in the video's movie timescale), mvex with both trex. `chunks` ({ video, audio,
 * large }) moves a progressive file's chunk offsets.
 */
function joinedMoov(video, audio, audioTrackId, chunks) {
  const movieTimescale = video.movieTimescale;
  const toMovie = (value) => Math.round(value * movieTimescale / audio.movieTimescale);
  const duration = Math.round(Math.max(video.durationSeconds, audio.durationSeconds) * movieTimescale);
  const moveChunks = (move) => (type, bytes) => (type === 'stco' || type === 'co64') && chunks ? movedChunkOffsets(bytes, move, chunks.large) : bytes;

  const mvhd = childOf(video.moov, 'mvhd').slice(), movie = headerTiming(mvhd);
  writeNumber(movie.view, movie.durationAt, movie.durationSize, duration);
  movie.view.setUint32(mvhd.length - 4, Math.max(video.trackId, audioTrackId) + 1);

  const videoTrak = rewriteBox(video.trak, moveChunks(chunks?.video));
  const audioTrak = rewriteBox(audio.trak, (type, bytes) => {
    if (type === 'tkhd') {
      const tkhd = bytes.slice(), { view, version, at } = fullBox(tkhd);
      view.setUint32(at + (version === 1 ? 16 : 8), audioTrackId);
      const durationAt = at + (version === 1 ? 24 : 16), size = version === 1 ? 8 : 4;
      writeNumber(view, durationAt, size, toMovie(readNumber(view, durationAt, size)));
      return tkhd;
    }
    if (type === 'elst') {
      const elst = bytes.slice(), { view, version, at } = fullBox(elst);
      const size = version === 1 ? 8 : 4;
      for (let i = 0, count = view.getUint32(at); i < count; i++) {
        const entryAt = at + 4 + i * (version === 1 ? 20 : 12);
        writeNumber(view, entryAt, size, toMovie(readNumber(view, entryAt, size)));
      }
      return elst;
    }
    return moveChunks(chunks?.audio)(type, bytes);
  });

  const boxes = [mvhd, videoTrak, audioTrak];
  if (video.mvex) {
    if (!video.trex || !audio.trex) throw cannotJoin();
    const videoTrex = video.trex, audioTrex = audio.trex.slice();
    const audioFields = fullBox(audioTrex);
    audioFields.view.setUint32(audioFields.at, audioTrackId);
    const mehdSource = childOf(video.mvex, 'mehd') ?? childOf(audio.mvex, 'mehd');
    const mvexBoxes = [videoTrex, audioTrex];
    if (mehdSource) {
      const mehd = mehdSource.slice(), { view, version, at } = fullBox(mehd);
      writeNumber(view, at, version === 1 ? 8 : 4, duration);
      mvexBoxes.unshift(mehd);
    }
    boxes.push(makeBox('mvex', ...mvexBoxes));
  }
  boxes.push(...children(video.moov).filter((entry) => !['mvhd', 'trak', 'mvex'].includes(entry.type)).map((entry) => entry.bytes));
  return makeBox('moov', ...boxes);
}

/** A moof with its sequence number, its track id and (when it has one) its absolute base data offset rewritten. */
function rewrittenMoof(fragment, sequenceNumber, trackId, newStart) {
  const moof = fragment.moof.slice();
  for (const { type, bytes } of children(moof)) {
    if (type === 'mfhd') { const { view, at } = fullBox(bytes); view.setUint32(at, sequenceNumber); }
    if (type !== 'traf') continue;
    const tfhd = childOf(bytes, 'tfhd');
    if (!tfhd) throw cannotJoin();
    const { view, flags, at } = fullBox(tfhd);
    view.setUint32(at, trackId);
    if (flags & BASE_DATA_OFFSET_PRESENT) writeNumber(view, at + 4, 8, readNumber(view, at + 4, 8) - fragment.start + newStart);
  }
  return moof;
}

async function joinMp4(videoBlob, audioBlob) {
  const [video, audio] = await Promise.all([readMp4(videoBlob), readMp4(audioBlob)]);
  if (Boolean(video.mvex) !== Boolean(audio.mvex)) throw cannotJoin();
  const audioTrackId = secondTrackNumber(video.trackId);
  if (video.mvex) {
    const moov = joinedMoov(video, audio, audioTrackId, null);
    const tagged = (file, trackId) => file.fragments.map((fragment) => ({ fragment, trackId }));
    const ordered = interleave(tagged(video, video.trackId), tagged(audio, audioTrackId), (item) => item.fragment.time);
    const parts = [video.ftyp, moov];
    let position = video.ftyp.length + moov.length;
    ordered.forEach(({ fragment, trackId }, index) => {
      parts.push(rewrittenMoof(fragment, index + 1, trackId, position), ...fragment.tail);
      position += fragment.size;
    });
    return new Blob(parts, { type: 'video/mp4' });
  }
  for (const large of [false, true]) {
    const identity = (offset) => offset;
    let position = video.ftyp.length + joinedMoov(video, audio, audioTrackId, { video: identity, audio: identity, large }).length;
    const place = (file, blob) => file.mediaData.map(({ payloadStart, end }) => {
      const header = mediaDataHeader(end - payloadStart), newPayloadStart = position + header.length;
      position = newPayloadStart + end - payloadStart;
      return { payloadStart, end, shift: newPayloadStart - payloadStart, parts: [header, blob.slice(payloadStart, end)] };
    });
    const videoData = place(video, videoBlob), audioData = place(audio, audioBlob);
    if (!large && position > MAX_UINT32) continue;
    const mover = (placed) => (offset) => {
      const range = placed.find((data) => data.payloadStart <= offset && offset <= data.end);
      if (!range) throw cannotJoin();
      return offset + range.shift;
    };
    const moov = joinedMoov(video, audio, audioTrackId, { video: mover(videoData), audio: mover(audioData), large });
    return new Blob([video.ftyp, moov, ...[...videoData, ...audioData].flatMap((data) => data.parts)], { type: 'video/mp4' });
  }
}

// ---- WebM ----

const EBML_HEADER = 0x1a45dfa3;
const DOC_TYPE = 0x4282;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const SEEK = 0x4dbb;
const SEEK_ID = 0x53ab;
const SEEK_POSITION = 0x53ac;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_NUMBER = 0xd7;
const TRACK_UID = 0x73c5;
const CUES = 0x1c53bb6b;
const CUE_POINT = 0xbb;
const CUE_TIME = 0xb3;
const CUE_TRACK_POSITIONS = 0xb7;
const CUE_TRACK = 0xf7;
const CUE_CLUSTER_POSITION = 0xf1;
const CLUSTER = 0x1f43b675;
const TIMECODE = 0xe7;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const BLOCK_DURATION = 0x9b;
const CRC_32 = 0xbf;
const VOID = 0xec;
// what ends a Cluster of unknown size: the next element of the Segment (or the next file's EBML header)
const SEGMENT_LEVEL = new Set([SEEK_HEAD, INFO, TRACKS, CUES, CLUSTER, 0x1254c367, 0x1043a770, 0x1941a469, EBML_HEADER, SEGMENT]);
const DEFAULT_TIMECODE_SCALE = 1000000;

/** An EBML variable-size integer at bytes[at]: { value, length, unknown }. An ID keeps its marker bit; a size with every value bit set is unknown. */
function readVint(bytes, at, isId = false) {
  const first = bytes[at];
  if (!first) throw cannotJoin();
  const length = Math.clz32(first) - 23, mask = 0xff >> length;
  if (at + length > bytes.length || (isId && length > 4)) throw cannotJoin();
  let value = isId ? first : first & mask, unknown = (first & mask) === mask;
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[at + i];
    unknown &&= bytes[at + i] === 0xff;
  }
  return { value, length, unknown: !isId && unknown };
}

const readBigUnsigned = (bytes) => bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
const readUnsigned = (bytes) => Number(readBigUnsigned(bytes));

/** An unsigned integer as big-endian bytes, at least `length` of them. */
function unsignedBytes(value, length = 1) {
  const out = [];
  for (let rest = BigInt(value); rest > 0n || out.length < length; rest >>= 8n) out.unshift(Number(rest & 0xffn));
  return Uint8Array.from(out);
}

/** An EBML variable-size integer, `length` bytes long (the shortest that holds it when not given). */
function vintBytes(value, length = 0) {
  if (!length) for (length = 1; value >= 2 ** (7 * length) - 1;) length++;
  const out = unsignedBytes(value, length);
  out[0] |= 0x80 >> (length - 1);
  return out;
}

const element = (id, ...payloads) => concatenate([unsignedBytes(id), vintBytes(totalLength(payloads)), ...payloads]);
const unsignedElement = (id, value, length) => element(id, unsignedBytes(value, length));
function floatElement(id, value) {
  const payload = new Uint8Array(8);
  viewOf(payload).setFloat64(0, value);
  return element(id, payload);
}

/** The elements in bytes[start, end), all of known size: [{ id, start, dataStart, end }]. */
function elementsIn(bytes, start = 0, end = bytes.length) {
  const elements = [];
  for (let at = start; at < end;) {
    const id = readVint(bytes, at, true), size = readVint(bytes, at + id.length);
    const dataStart = at + id.length + size.length;
    if (size.unknown || dataStart + size.value > end) throw cannotJoin();
    elements.push({ id: id.value, start: at, dataStart, end: dataStart + size.value });
    at = dataStart + size.value;
  }
  return elements;
}

const dataOf = (bytes, entry) => bytes.subarray(entry.dataStart, entry.end);

/**
 * A WebM file's one track and where its clusters are: { ebmlHeader, infoChildren, timecodeScale, duration,
 * trackEntry, trackNumber, trackUid, clusters: [{ start, dataStart, end, sized, timecode }] }.
 */
async function readWebm(blob) {
  const read = createReader(blob);
  const headerAt = async (at) => {
    const bytes = await read(at, at + 12);
    const id = readVint(bytes, 0, true), size = readVint(bytes, id.length);
    const dataStart = at + id.length + size.length;
    return { id: id.value, start: at, dataStart, end: size.unknown ? null : dataStart + size.value };
  };
  const ebml = await headerAt(0);
  if (ebml.end === null) throw cannotJoin();
  const file = { ebmlHeader: (await read(0, ebml.end)).slice(), clusters: [], timecodeScale: DEFAULT_TIMECODE_SCALE, duration: null };
  const docType = elementsIn(file.ebmlHeader, ebml.dataStart).find((entry) => entry.id === DOC_TYPE);
  if (!docType || !['webm', 'matroska'].includes(ascii(file.ebmlHeader, docType.dataStart, docType.end).replace(/\0+$/, ''))) throw cannotJoin();
  let segment = await headerAt(ebml.end);
  while (segment.id === VOID && segment.end !== null) segment = await headerAt(segment.end);
  if (segment.id !== SEGMENT) throw cannotJoin();
  const segmentEnd = segment.end ?? blob.size;
  if (segmentEnd > blob.size) throw cannotJoin();

  let tracks = null;
  for (let at = segment.dataStart; at < segmentEnd;) {
    const entry = await headerAt(at);
    if (entry.end === null) {
      if (entry.id !== CLUSTER) throw cannotJoin();
      for (entry.end = entry.dataStart; entry.end < segmentEnd;) {
        const inside = await headerAt(entry.end);
        if (SEGMENT_LEVEL.has(inside.id)) break;
        if (inside.end === null) throw cannotJoin();
        entry.end = inside.end;
      }
    } else entry.sized = true;
    if (entry.end > segmentEnd) throw cannotJoin();
    if (entry.id === INFO) {
      const info = (await read(entry.dataStart, entry.end)).slice();
      file.infoChildren = elementsIn(info).filter((child) => child.id !== CRC_32 && child.id !== VOID).map((child) => ({ id: child.id, bytes: info.subarray(child.start, child.end), data: dataOf(info, child) }));
      const scale = file.infoChildren.find((child) => child.id === TIMECODE_SCALE);
      if (scale) file.timecodeScale = readUnsigned(scale.data);
      const duration = file.infoChildren.find((child) => child.id === DURATION)?.data;
      if (duration?.length === 4 || duration?.length === 8) file.duration = duration.length === 4 ? viewOf(duration).getFloat32(0) : viewOf(duration).getFloat64(0);
    } else if (entry.id === TRACKS) {
      tracks = (await read(entry.dataStart, entry.end)).slice();
    } else if (entry.id === CLUSTER) {
      let timecode = null;
      for (let inside = entry.dataStart; inside < entry.end && timecode === null;) {
        const child = await headerAt(inside);
        if (child.end === null || child.id === SIMPLE_BLOCK || child.id === BLOCK_GROUP) break;
        if (child.id === TIMECODE) timecode = readUnsigned(await read(child.dataStart, child.end));
        inside = child.end;
      }
      if (timecode === null) throw cannotJoin();
      file.clusters.push({ start: entry.start, dataStart: entry.dataStart, end: entry.end, sized: Boolean(entry.sized), timecode });
    }
    at = entry.end;
  }
  const entries = tracks ? elementsIn(tracks).filter((entry) => entry.id === TRACK_ENTRY) : [];
  if (!file.infoChildren || entries.length !== 1) throw cannotJoin();
  file.trackEntry = tracks.subarray(entries[0].start, entries[0].end);
  file.trackChildren = elementsIn(tracks, entries[0].dataStart, entries[0].end).map((child) => ({ id: child.id, bytes: tracks.subarray(child.start, child.end), data: dataOf(tracks, child) }));
  const number = file.trackChildren.find((child) => child.id === TRACK_NUMBER), uid = file.trackChildren.find((child) => child.id === TRACK_UID);
  if (!number) throw cannotJoin();
  file.trackNumber = readUnsigned(number.data);
  file.trackUid = uid ? readBigUnsigned(uid.data) : 0n;
  return file;
}

/**
 * An audio cluster read and made into clusters that start where the video's clusters start (`cuts`: their timecodes,
 * and the index of the next one): a seek lands on a video cluster, and the audio playing from there must come after
 * it. Its blocks go on track `to`, their timecodes in the video's timecode scale (`ratio`): [{ timecode, bytes }].
 */
async function audioClusters(blob, cluster, { from, to, ratio }, cuts) {
  const bytes = new Uint8Array(await blob.slice(cluster.dataStart, cluster.end).arrayBuffer());
  const pieces = [];
  let piece = null;
  for (const entry of elementsIn(bytes)) {
    if (entry.id !== SIMPLE_BLOCK && entry.id !== BLOCK_GROUP) continue; // Position, PrevSize and CRC-32 would be wrong
    const inside = entry.id === BLOCK_GROUP ? elementsIn(bytes, entry.dataStart, entry.end) : null;
    const blockEntry = inside ? inside.find((child) => child.id === BLOCK) : entry;
    if (!blockEntry) throw cannotJoin();
    const block = dataOf(bytes, blockEntry), view = viewOf(block), number = readVint(block, 0);
    const time = Math.round((cluster.timecode + view.getInt16(number.length)) * ratio);
    for (; cuts.index < cuts.times.length && cuts.times[cuts.index] <= time; cuts.index++) piece = null;
    if (!piece) pieces.push(piece = { timecode: time, parts: [] });
    const relative = time - piece.timecode;
    if (relative < -32768 || relative > 32767) throw cannotJoin();
    if (number.value === from) block.set(vintBytes(to, number.length));
    view.setInt16(number.length, relative);
    piece.parts.push(inside && ratio !== 1
      ? element(BLOCK_GROUP, ...inside.map((child) => child.id === BLOCK_DURATION
        ? unsignedElement(BLOCK_DURATION, Math.round(readUnsigned(dataOf(bytes, child)) * ratio))
        : bytes.subarray(child.start, child.end)))
      : bytes.subarray(entry.start, entry.end));
  }
  return pieces.map(({ timecode, parts }) => ({ timecode, bytes: element(CLUSTER, unsignedElement(TIMECODE, timecode), ...parts) }));
}

/** A SeekHead whose positions are 8 bytes long, so its size doesn't depend on them. */
const seekHead = (seeks) => element(SEEK_HEAD, ...seeks.map(([id, position]) => element(SEEK, element(SEEK_ID, unsignedBytes(id)), unsignedElement(SEEK_POSITION, position, 8))));

async function joinWebm(videoBlob, audioBlob) {
  const [video, audio] = await Promise.all([readWebm(videoBlob), readWebm(audioBlob)]);
  const audioNumber = secondTrackNumber(video.trackNumber);
  const ratio = audio.timecodeScale / video.timecodeScale;
  const durations = [video.duration, audio.duration === null ? null : audio.duration * ratio].filter((duration) => duration !== null);
  const info = element(INFO, ...video.infoChildren.filter((child) => child.id !== DURATION).map((child) => child.bytes),
    ...(durations.length ? [floatElement(DURATION, Math.max(...durations))] : []));
  const audioUid = audio.trackUid && audio.trackUid !== video.trackUid ? audio.trackUid : video.trackUid + 1n;
  const audioEntry = element(TRACK_ENTRY, ...audio.trackChildren.filter((child) => child.id !== CRC_32).map((child) =>
    child.id === TRACK_NUMBER ? unsignedElement(TRACK_NUMBER, audioNumber) : child.id === TRACK_UID ? unsignedElement(TRACK_UID, audioUid) : child.bytes));
  const tracks = element(TRACKS, video.trackEntry, audioEntry);

  const hasCues = video.clusters.length > 0;
  const seekIds = hasCues ? [INFO, TRACKS, CUES] : [INFO, TRACKS];
  const seekHeadLength = seekHead(seekIds.map((id) => [id, 0])).length;
  const cuts = { times: video.clusters.map((cluster) => cluster.timecode), index: 0 };
  const audioPieces = [];
  for (const cluster of audio.clusters) audioPieces.push(...await audioClusters(audioBlob, cluster, { from: audio.trackNumber, to: audioNumber, ratio }, cuts));
  const ordered = interleave(video.clusters, audioPieces, (cluster) => cluster.timecode);
  const clusterParts = [], cuePoints = [];
  let position = seekHeadLength + info.length + tracks.length;
  for (const cluster of ordered) {
    if (cluster.bytes) {
      clusterParts.push(cluster.bytes);
      position += cluster.bytes.length;
      continue;
    }
    cuePoints.push(element(CUE_POINT, unsignedElement(CUE_TIME, cluster.timecode),
      element(CUE_TRACK_POSITIONS, unsignedElement(CUE_TRACK, video.trackNumber), unsignedElement(CUE_CLUSTER_POSITION, position))));
    const parts = cluster.sized
      ? [videoBlob.slice(cluster.start, cluster.end)]
      : [concatenate([unsignedBytes(CLUSTER), vintBytes(cluster.end - cluster.dataStart, 8)]), videoBlob.slice(cluster.dataStart, cluster.end)];
    clusterParts.push(...parts);
    position += parts.reduce((total, part) => total + (part.size ?? part.length), 0);
  }
  const cues = hasCues ? element(CUES, ...cuePoints) : new Uint8Array(0);
  const head = seekHead(seekIds.map((id) => [id, { [INFO]: seekHeadLength, [TRACKS]: seekHeadLength + info.length, [CUES]: position }[id]]));
  const segmentSize = position + cues.length;
  const segmentHeader = concatenate([unsignedBytes(SEGMENT), vintBytes(segmentSize, 8)]);
  return new Blob([video.ebmlHeader, segmentHeader, head, info, tracks, ...clusterParts, cues], { type: 'video/webm' });
}
