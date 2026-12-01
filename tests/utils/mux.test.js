// utils/mux.js: a video-only and an audio-only file joined into one — fragmented and progressive MP4, and WebM —
// built here from small synthetic files, the joined one read back box by box (element by element).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { joinTracks } from '../../utils/mux.js';

// jsdom's Blob can't be read back (no arrayBuffer): Node's can, as the browser's can
beforeAll(() => vi.stubGlobal('Blob', NodeBlob));
afterAll(() => vi.unstubAllGlobals());

const encoder = new TextEncoder(), decoder = new TextDecoder();

function concatenate(parts) {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
function uint32(value) { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value); return bytes; }
function uint64(value) { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, BigInt(value)); return bytes; }
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

// ---- MP4 ----

const box = (type, ...parts) => { const payload = concatenate(parts); return concatenate([uint32(payload.length + 8), encoder.encode(type), payload]); };
const fullBox = (type, version, flags, ...parts) => box(type, uint32(version * 2 ** 24 + flags), ...parts);

/** A one-track moov: mvhd, trak (tkhd, optional edts, mdia with the sample table), mvex when fragmented. */
function movie({ movieTimescale, movieDuration, timescale, handler, chunkOffsets = [], large = false, fragmented, editDuration }) {
  const chunks = large ? fullBox('co64', 0, 0, uint32(chunkOffsets.length), ...chunkOffsets.map(uint64)) : fullBox('stco', 0, 0, uint32(chunkOffsets.length), ...chunkOffsets.map(uint32));
  return box('moov',
    fullBox('mvhd', 0, 0, uint32(0), uint32(0), uint32(movieTimescale), uint32(movieDuration), new Uint8Array(76), uint32(2)),
    box('trak',
      fullBox('tkhd', 0, 3, uint32(0), uint32(0), uint32(1), uint32(0), uint32(movieDuration), new Uint8Array(60)),
      ...(editDuration ? [box('edts', fullBox('elst', 0, 0, uint32(1), uint32(editDuration), uint32(0), uint32(0x10000)))] : []),
      box('mdia',
        fullBox('mdhd', 0, 0, uint32(0), uint32(0), uint32(timescale), uint32(0), uint32(0)),
        fullBox('hdlr', 0, 0, uint32(0), encoder.encode(handler), new Uint8Array(13)),
        box('minf', box('stbl', fullBox('stsd', 0, 0, uint32(0)), chunks)))),
    ...(fragmented ? [box('mvex', fullBox('trex', 0, 0, uint32(1), uint32(1), uint32(0), uint32(0), uint32(0)))] : []));
}

/** A moof + mdat: `base` writes the moof's absolute position as tfhd's base data offset; `mediaData` 'large' a 64-bit mdat size, 'open' size 0. */
function fragment({ time, sampleDuration, samples, base = null, mediaData = 'normal' }) {
  const payload = concatenate(samples.map((sample) => encoder.encode(sample)));
  const headerLength = mediaData === 'large' ? 16 : 8;
  const moof = (dataOffset) => box('moof',
    fullBox('mfhd', 0, 0, uint32(77)),
    box('traf',
      fullBox('tfhd', 0, base === null ? 0x020000 : 0x000001, uint32(1), ...(base === null ? [] : [uint64(base)])),
      fullBox('tfdt', 1, 0, uint64(time)),
      fullBox('trun', 0, 0x301, uint32(samples.length), uint32(dataOffset), ...samples.flatMap((sample) => [uint32(sampleDuration), uint32(sample.length)]))));
  const header = mediaData === 'large' ? concatenate([uint32(1), encoder.encode('mdat'), uint64(16 + payload.length)])
    : concatenate([uint32(mediaData === 'open' ? 0 : 8 + payload.length), encoder.encode('mdat')]);
  return concatenate([moof(moof(0).length + headerLength), header, payload]);
}

/** A fragmented file: ftyp, moov, sidx, then its fragments ({ time, samples, absolute?, mediaData? }). */
function fragmentedMp4({ movieTimescale, movieDuration, timescale, handler, sampleDuration, fragments }) {
  const parts = [box('ftyp', encoder.encode(handler === 'vide' ? 'dash' : 'M4A '), uint32(0)), movie({ movieTimescale, movieDuration, timescale, handler, fragmented: true }), box('sidx', new Uint8Array(24))];
  for (const { time, samples, absolute, mediaData } of fragments) {
    const base = absolute ? parts.reduce((total, part) => total + part.length, 0) : null;
    parts.push(fragment({ time, sampleDuration, samples, base, mediaData }));
  }
  return new Blob(parts);
}

/** The boxes in bytes[start, end): [{ type, start, payload (after the header), end }]. */
function boxes(bytes, start = 0, end = bytes.length) {
  const view = viewOf(bytes), out = [];
  for (let at = start; at < end;) {
    let size = view.getUint32(at), payload = at + 8;
    if (size === 1) { size = Number(view.getBigUint64(at + 8)); payload = at + 16; } else if (size === 0) size = end - at;
    out.push({ type: decoder.decode(bytes.subarray(at + 4, at + 8)), start: at, payload, end: at + size });
    at += size;
  }
  return out;
}
const inside = (bytes, parent, ...types) => types.reduce((found, type) => found && boxes(bytes, found.payload, found.end).find((entry) => entry.type === type), parent);
const insideAll = (bytes, parent, type) => boxes(bytes, parent.payload, parent.end).filter((entry) => entry.type === type);
const field = (bytes, found, offset) => viewOf(bytes).getUint32(found.payload + offset); // offset from the version and flags

/** The fragments of a joined file: [{ sequence, trackId, time, samples }], the samples read where trun points. */
function readFragments(bytes) {
  return boxes(bytes).filter((entry) => entry.type === 'moof').map((moof) => {
    const tfhd = inside(bytes, moof, 'traf', 'tfhd'), trun = inside(bytes, moof, 'traf', 'trun'), tfdt = inside(bytes, moof, 'traf', 'tfdt');
    const base = field(bytes, tfhd, 0) & 1 ? Number(viewOf(bytes).getBigUint64(tfhd.payload + 8)) : moof.start;
    let at = base + field(bytes, trun, 8);
    const samples = [];
    for (let i = 0; i < field(bytes, trun, 4); i++) {
      const size = field(bytes, trun, 16 + i * 8);
      samples.push(decoder.decode(bytes.subarray(at, at + size)));
      at += size;
    }
    return { sequence: field(bytes, inside(bytes, moof, 'mfhd'), 4), trackId: field(bytes, tfhd, 4), time: Number(viewOf(bytes).getBigUint64(tfdt.payload + 4)), samples };
  });
}

const VIDEO_FRAGMENTS = [{ time: 0, samples: ['V0a', 'V0b'] }, { time: 2000, samples: ['V1a', 'V1b'] }, { time: 4000, samples: ['V2a', 'V2b'] }];
const AUDIO_FRAGMENTS = [{ time: 0, samples: ['A0a', 'A0b'] }, { time: 72000, samples: ['A1a', 'A1b'] }, { time: 144000, samples: ['A2a', 'A2b'] }, { time: 216000, samples: ['A3a', 'A3b'] }];
const fragmentedVideo = (fragments = VIDEO_FRAGMENTS) => fragmentedMp4({ movieTimescale: 1000, movieDuration: 6000, timescale: 1000, handler: 'vide', sampleDuration: 1000, fragments });
const fragmentedAudio = (fragments = AUDIO_FRAGMENTS) => fragmentedMp4({ movieTimescale: 48000, movieDuration: 312000, timescale: 48000, handler: 'soun', sampleDuration: 36000, fragments });

describe('joining fragmented MP4', () => {
  it('gives one moov with both tracks and the fragments interleaved by time, renumbered', async () => {
    const joined = await joinTracks(fragmentedVideo(), fragmentedAudio());
    expect(joined.type).toBe('video/mp4');
    const bytes = await bytesOf(joined);
    const top = boxes(bytes);
    expect(top.map((entry) => entry.type).slice(0, 3)).toEqual(['ftyp', 'moov', 'moof']);
    expect(top.some((entry) => entry.type === 'sidx')).toBe(false);
    expect(decoder.decode(bytes.subarray(top[0].payload, top[0].payload + 4))).toBe('dash');

    const moov = top[1];
    const mvhd = inside(bytes, moov, 'mvhd');
    expect(field(bytes, mvhd, 16)).toBe(6500); // the audio's 6.5 s, in the video's movie timescale
    expect(viewOf(bytes).getUint32(mvhd.end - 4)).toBe(3);
    const traks = insideAll(bytes, moov, 'trak');
    expect(traks.map((trak) => field(bytes, inside(bytes, trak, 'tkhd'), 12))).toEqual([1, 2]);
    expect(field(bytes, inside(bytes, traks[1], 'tkhd'), 20)).toBe(6500);
    expect(insideAll(bytes, inside(bytes, moov, 'mvex'), 'trex').map((trex) => field(bytes, trex, 4))).toEqual([1, 2]);

    const fragments = readFragments(bytes);
    expect(fragments.map((entry) => entry.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    // 0 s video, 0 s audio, 1.5 s audio, 2 s video, 3 s audio, 4 s video, 4.5 s audio
    expect(fragments.map((entry) => entry.trackId)).toEqual([1, 2, 2, 1, 2, 1, 2]);
    expect(fragments.map((entry) => entry.samples[0])).toEqual(['V0a', 'A0a', 'A1a', 'V1a', 'A2a', 'V2a', 'A3a']);
    expect(fragments.flatMap((entry) => entry.samples)).toEqual(expect.arrayContaining(['V0b', 'A3b', 'V2b']));
    expect(fragments[2].time).toBe(72000);
  });

  it('keeps every sample where trun says: absolute base data offsets moved, 64-bit and to-the-end mdat sizes', async () => {
    const video = fragmentedVideo([...VIDEO_FRAGMENTS, { time: 6000, samples: ['V3a', 'V3b'] }].map((entry, i) => ({ ...entry, mediaData: i === 1 ? 'large' : 'normal' })));
    const audio = fragmentedAudio(AUDIO_FRAGMENTS.map((entry, i) => ({ ...entry, absolute: true, mediaData: i === 3 ? 'open' : 'normal' })));
    const bytes = await bytesOf(await joinTracks(video, audio));
    const fragments = readFragments(bytes);
    expect(fragments.map((entry) => entry.samples.join())).toEqual(['V0a,V0b', 'A0a,A0b', 'A1a,A1b', 'V1a,V1b', 'A2a,A2b', 'V2a,V2b', 'A3a,A3b', 'V3a,V3b']);
    // the size 0 mdat got its size: it isn't last any more
    const top = boxes(bytes);
    expect(top.slice(-4).map((entry) => entry.type)).toEqual(['moof', 'mdat', 'moof', 'mdat']);
    expect(top.at(-1).end).toBe(bytes.length);
  });
});

describe('joining progressive MP4', () => {
  /** ftyp, moov and mdat (in that order, or the mdat first), the chunk offsets pointing at each chunk in the mdat. */
  function progressiveMp4({ chunks, moovFirst, ...track }) {
    const ftyp = box('ftyp', encoder.encode('isom'), uint32(0));
    const payload = encoder.encode(chunks.join(''));
    const offsetsFrom = (dataStart) => chunks.map((_, i) => dataStart + chunks.slice(0, i).join('').length);
    if (!moovFirst) return new Blob([ftyp, box('mdat', payload), movie({ ...track, chunkOffsets: offsetsFrom(ftyp.length + 8) })]);
    const moovLength = movie({ ...track, chunkOffsets: offsetsFrom(0) }).length;
    return new Blob([ftyp, movie({ ...track, chunkOffsets: offsetsFrom(ftyp.length + moovLength + 8) }), box('mdat', payload)]);
  }

  it('gives one moov with both tracks, each chunk offset moved to where its chunk now is', async () => {
    const video = progressiveMp4({ chunks: ['VIDEO-0', 'VIDEO-1', 'VIDEO-2'], movieTimescale: 1000, movieDuration: 6000, timescale: 1000, handler: 'vide' });
    const audio = progressiveMp4({ chunks: ['AUDIO-0', 'AUDIO-1'], moovFirst: true, large: true, movieTimescale: 48000, movieDuration: 312000, timescale: 48000, handler: 'soun', editDuration: 312000 });
    const joined = await joinTracks(video, audio);
    const bytes = await bytesOf(joined);
    const top = boxes(bytes);
    expect(top.map((entry) => entry.type)).toEqual(['ftyp', 'moov', 'mdat', 'mdat']);
    const moov = top[1];
    expect(inside(bytes, moov, 'mvex')).toBeUndefined();
    expect(field(bytes, inside(bytes, moov, 'mvhd'), 16)).toBe(6500);
    const traks = insideAll(bytes, moov, 'trak');
    expect(traks.map((trak) => field(bytes, inside(bytes, trak, 'tkhd'), 12))).toEqual([1, 2]);
    expect(field(bytes, inside(bytes, traks[1], 'edts', 'elst'), 8)).toBe(6500);
    const chunksOf = (trak) => {
      const stco = inside(bytes, trak, 'mdia', 'minf', 'stbl', 'stco');
      return Array.from({ length: field(bytes, stco, 4) }, (_, i) => decoder.decode(bytes.subarray(field(bytes, stco, 8 + i * 4), field(bytes, stco, 8 + i * 4) + 7)));
    };
    expect(chunksOf(traks[0])).toEqual(['VIDEO-0', 'VIDEO-1', 'VIDEO-2']);
    expect(chunksOf(traks[1])).toEqual(['AUDIO-0', 'AUDIO-1']); // the audio's co64 written as stco: the file is small
  });
});

// ---- WebM ----

function idBytes(id) {
  const out = [];
  for (let rest = id; rest > 0; rest = Math.floor(rest / 256)) out.unshift(rest % 256);
  return Uint8Array.from(out);
}
const UNKNOWN_SIZE = Uint8Array.of(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff);
function element(id, ...parts) {
  const payload = concatenate(parts);
  return concatenate([idBytes(id), payload.length < 127 ? Uint8Array.of(0x80 | payload.length) : Uint8Array.of(0x40 | (payload.length >> 8), payload.length & 0xff), payload]);
}
const unknownSizeElement = (id, ...parts) => concatenate([idBytes(id), UNKNOWN_SIZE, ...parts]);
const unsignedElement = (id, value) => element(id, value > 255 ? Uint8Array.of(value >> 8, value & 0xff) : Uint8Array.of(value));
function floatElement(id, value) { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setFloat32(0, value); return element(id, bytes); }
function blockData(track, relative, text) {
  const header = new Uint8Array(4);
  header[0] = 0x80 | track;
  new DataView(header.buffer).setInt16(1, relative);
  header[3] = 0x80;
  return concatenate([header, encoder.encode(text)]);
}
const simpleBlock = (relative, text) => element(0xa3, blockData(1, relative, text));
const blockGroup = (relative, text) => element(0xa0, element(0xa1, blockData(1, relative, text)), unsignedElement(0x9b, 20));
const cluster = (timecode, ...blocks) => element(0x1f43b675, unsignedElement(0xe7, timecode), ...blocks);

/** A one-track WebM: EBML header, Segment { Info, Tracks, the clusters }, the Segment of unknown size when asked. */
function webm({ scale = 1000000, duration, uid, codec, clusters, unknownSegment = false }) {
  const header = element(0x1a45dfa3, unsignedElement(0x4286, 1), element(0x4282, encoder.encode('webm')));
  const body = [
    element(0x1549a966, element(0x2ad7b1, Uint8Array.of(scale >> 16, (scale >> 8) & 0xff, scale & 0xff)), floatElement(0x4489, duration)),
    element(0x1654ae6b, element(0xae, unsignedElement(0xd7, 1), unsignedElement(0x73c5, uid), element(0x86, encoder.encode(codec)))),
    ...clusters,
  ];
  return new Blob([header, unknownSegment ? unknownSizeElement(0x18538067, ...body) : element(0x18538067, ...body)]);
}

function readVint(bytes, at, isId) {
  const length = Math.clz32(bytes[at]) - 23;
  let value = isId ? bytes[at] : bytes[at] & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + bytes[at + i];
  return { value, length };
}
/** The elements in bytes[start, end): [{ id, start, dataStart, end }]. */
function elements(bytes, start = 0, end = bytes.length) {
  const out = [];
  for (let at = start; at < end;) {
    const id = readVint(bytes, at, true), size = readVint(bytes, at + id.length, false);
    const dataStart = at + id.length + size.length;
    out.push({ id: id.value, start: at, dataStart, end: dataStart + size.value });
    at = dataStart + size.value;
  }
  return out;
}
const childrenOf = (bytes, parent) => elements(bytes, parent.dataStart, parent.end);
const childOf = (bytes, parent, id) => childrenOf(bytes, parent).find((entry) => entry.id === id);
const unsignedOf = (bytes, entry) => bytes.subarray(entry.dataStart, entry.end).reduce((value, byte) => value * 256 + byte, 0);

/** A cluster's timecode and blocks: { timecode, blocks: [{ track, time (absolute), text }] }. */
function readCluster(bytes, entry) {
  const timecode = unsignedOf(bytes, childOf(bytes, entry, 0xe7));
  const blocks = childrenOf(bytes, entry).filter((child) => child.id === 0xa3 || child.id === 0xa0).map((child) => {
    const block = child.id === 0xa0 ? childOf(bytes, child, 0xa1) : child;
    const view = viewOf(bytes);
    return { track: bytes[block.dataStart] & 0x7f, time: timecode + view.getInt16(block.dataStart + 1), text: decoder.decode(bytes.subarray(block.dataStart + 4, block.end)) };
  });
  return { timecode, blocks };
}

const webmVideo = () => webm({ duration: 6000, uid: 7, codec: 'V_VP9', clusters: [
  cluster(0, simpleBlock(0, 'v0'), simpleBlock(1000, 'v1')),
  cluster(2000, simpleBlock(0, 'v2'), simpleBlock(1000, 'v3')),
  cluster(4000, simpleBlock(0, 'v4'), simpleBlock(1000, 'v5')),
] });

describe('joining WebM', () => {
  it('gives one Segment with both tracks, the clusters interleaved (the audio cut where the video’s start), Cues and a SeekHead', async () => {
    const audio = webm({ duration: 6500, uid: 7, codec: 'A_OPUS', unknownSegment: true, clusters: [
      cluster(0, simpleBlock(0, 'a0'), simpleBlock(1000, 'a1'), simpleBlock(2500, 'a2')),
      unknownSizeElement(0x1f43b675, unsignedElement(0xe7, 3000), simpleBlock(0, 'a3'), blockGroup(1000, 'a4'), simpleBlock(2000, 'a5')),
    ] });
    const joined = await joinTracks(webmVideo(), audio);
    expect(joined.type).toBe('video/webm');
    const bytes = await bytesOf(joined);
    const [header, segment, ...rest] = elements(bytes);
    expect(header.id).toBe(0x1a45dfa3);
    expect(decoder.decode(bytes.subarray(childOf(bytes, header, 0x4282).dataStart, childOf(bytes, header, 0x4282).end))).toBe('webm');
    expect(segment.id).toBe(0x18538067);
    expect(segment.end).toBe(bytes.length);
    expect(rest).toEqual([]);

    const top = childrenOf(bytes, segment);
    expect(top.map((entry) => entry.id).filter((id) => id !== 0x1f43b675)).toEqual([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1c53bb6b]);
    for (const seek of childrenOf(bytes, top[0])) {
      const id = unsignedOf(bytes, childOf(bytes, seek, 0x53ab)), position = unsignedOf(bytes, childOf(bytes, seek, 0x53ac));
      expect(readVint(bytes, segment.dataStart + position, true).value).toBe(id);
    }
    const info = top.find((entry) => entry.id === 0x1549a966);
    const duration = childOf(bytes, info, 0x4489);
    expect(viewOf(bytes).getFloat64(duration.dataStart)).toBe(6500);
    expect(unsignedOf(bytes, childOf(bytes, info, 0x2ad7b1))).toBe(1000000);

    const entries = childrenOf(bytes, top.find((entry) => entry.id === 0x1654ae6b));
    expect(entries.map((entry) => unsignedOf(bytes, childOf(bytes, entry, 0xd7)))).toEqual([1, 2]);
    const uids = entries.map((entry) => unsignedOf(bytes, childOf(bytes, entry, 0x73c5)));
    expect(uids[0]).toBe(7);
    expect(uids[1]).not.toBe(7);

    const clusters = top.filter((entry) => entry.id === 0x1f43b675).map((entry) => readCluster(bytes, entry));
    expect(clusters.map((entry) => entry.timecode)).toEqual([0, 0, 2000, 2500, 3000, 4000, 4000]);
    expect(clusters.map((entry) => entry.blocks.map((block) => `${block.track}:${block.text}@${block.time}`).join(' '))).toEqual([
      '1:v0@0 1:v1@1000', '2:a0@0 2:a1@1000', '1:v2@2000 1:v3@3000', '2:a2@2500', '2:a3@3000', '1:v4@4000 1:v5@5000', '2:a4@4000 2:a5@5000',
    ]);

    const cuePoints = childrenOf(bytes, top.find((entry) => entry.id === 0x1c53bb6b));
    expect(cuePoints.map((point) => unsignedOf(bytes, childOf(bytes, point, 0xb3)))).toEqual([0, 2000, 4000]);
    for (const point of cuePoints) {
      const positions = childOf(bytes, point, 0xb7);
      expect(unsignedOf(bytes, childOf(bytes, positions, 0xf7))).toBe(1);
      const target = top.find((entry) => entry.start === segment.dataStart + unsignedOf(bytes, childOf(bytes, positions, 0xf1)));
      expect(target.id).toBe(0x1f43b675);
      const found = readCluster(bytes, target);
      expect(found.timecode).toBe(unsignedOf(bytes, childOf(bytes, point, 0xb3)));
      expect(found.blocks.every((block) => block.track === 1)).toBe(true);
    }
  });

  it('moves the audio’s timecodes to the video’s timecode scale', async () => {
    // half-millisecond units: 0, 1000 and 2500 ms; 6.5 s long
    const audio = webm({ scale: 500000, duration: 13000, uid: 9, codec: 'A_OPUS', clusters: [cluster(0, simpleBlock(0, 'a0'), simpleBlock(2000, 'a1'), simpleBlock(5000, 'a2'))] });
    const bytes = await bytesOf(await joinTracks(webmVideo(), audio));
    const segment = elements(bytes)[1];
    const top = childrenOf(bytes, segment);
    const blocks = top.filter((entry) => entry.id === 0x1f43b675).flatMap((entry) => readCluster(bytes, entry).blocks).filter((block) => block.track === 2);
    expect(blocks.map((block) => `${block.text}@${block.time}`)).toEqual(['a0@0', 'a1@1000', 'a2@2500']);
    expect(viewOf(bytes).getFloat64(childOf(bytes, top.find((entry) => entry.id === 0x1549a966), 0x4489).dataStart)).toBe(6500);
  });
});

describe('what can’t be joined', () => {
  it('throws "cannot join" for files of different containers or that are neither', async () => {
    await expect(joinTracks(fragmentedVideo(), webm({ duration: 1, uid: 1, codec: 'A_OPUS', clusters: [] }))).rejects.toThrow('cannot join');
    await expect(joinTracks(new Blob(['not a video at all']), new Blob(['nor audio']))).rejects.toThrow('cannot join');
  });

  it('throws "cannot join" for a fragmented file with a progressive one', async () => {
    const progressive = new Blob([box('ftyp', encoder.encode('isom'), uint32(0)), movie({ movieTimescale: 1000, movieDuration: 0, timescale: 1000, handler: 'soun' }), box('mdat')]);
    await expect(joinTracks(fragmentedVideo(), progressive)).rejects.toThrow('cannot join');
  });
});
