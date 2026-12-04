// A JPEG's EXIF orientation (how the camera was held: 1 upright … 8), read from its bytes without decoding the picture, so
// the batch image tools (images.js, utils/image-worker.js) can turn it upright themselves, the same in every browser, and
// write it without its metadata (EXIF, GPS) and without being turned twice.

const ORIENTATION_TAG = 0x0112;

/** A JPEG's orientation: { orientation (1…8; 1 when it has none), offset (where its value is in the bytes, or -1), littleEndian }. */
export function jpegOrientation(bytes) {
  const none = { orientation: 1, offset: -1, littleEndian: false };
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return none;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return none;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; } // (padding)
    if (marker === 0xd9 || marker === 0xda) return none; // (the end, or the picture itself: no EXIF before it)
    const length = view.getUint16(at + 2);
    const start = at + 4;
    if (marker === 0xe1 && length >= 16 && start + 6 <= bytes.length && view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) {
      const found = tiffOrientation(view, start + 6, Math.min(bytes.length, at + 2 + length));
      if (found) return found;
    }
    at += 2 + length;
  }
  return none;
}

// The orientation in a TIFF header at `tiff` (EXIF's first directory), read no further than `end`.
function tiffOrientation(view, tiff, end) {
  if (tiff + 8 > end) return null;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const littleEndian = order === 0x4949;
  if (view.getUint16(tiff + 2, littleEndian) !== 42) return null;
  const directory = tiff + view.getUint32(tiff + 4, littleEndian);
  if (directory + 2 > end) return null;
  const entries = view.getUint16(directory, littleEndian);
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > end) return null;
    if (view.getUint16(entry, littleEndian) !== ORIENTATION_TAG) continue;
    const value = view.getUint16(entry + 8, littleEndian);
    return { orientation: value >= 1 && value <= 8 ? value : 1, offset: entry + 8, littleEndian };
  }
  return null;
}

/** The JPEG's bytes with its orientation set to 1 (a copy): the browser then decodes it as it is stored. */
export function withoutOrientation(bytes) {
  const { orientation, offset, littleEndian } = jpegOrientation(bytes);
  if (orientation === 1 || offset < 0) return bytes;
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint16(offset, 1, littleEndian);
  return copy;
}

/**
 * How to draw a picture of `width`×`height` (as stored) upright for an orientation: { width, height (upright), matrix
 * (for a 2D context's transform, then drawImage at 0, 0, width, height) }.
 */
export function orientationTransform(orientation, width, height) {
  const turned = orientation >= 5 && orientation <= 8;
  const matrix = {
    2: [-1, 0, 0, 1, width, 0], 3: [-1, 0, 0, -1, width, height], 4: [1, 0, 0, -1, 0, height],
    5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, height, 0], 7: [0, -1, -1, 0, height, width], 8: [0, -1, 1, 0, 0, width],
  }[orientation] || [1, 0, 0, 1, 0, 0];
  return { width: turned ? height : width, height: turned ? width : height, matrix };
}
