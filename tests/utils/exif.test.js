// utils/exif.js: a JPEG's EXIF orientation read from its bytes, cleared, and drawn upright.
import { describe, it, expect } from 'vitest';
import { jpegOrientation, withoutOrientation, orientationTransform } from '../../utils/exif.js';

// A JPEG's head: JFIF (APP0), then EXIF (APP1) with one entry, the orientation, then the picture's start and end.
function jpeg(orientation, littleEndian = true) {
  const tiff = new DataView(new ArrayBuffer(26));
  tiff.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
  tiff.setUint16(2, 42, littleEndian);
  tiff.setUint32(4, 8, littleEndian);
  tiff.setUint16(8, 1, littleEndian);
  tiff.setUint16(10, 0x0112, littleEndian);
  tiff.setUint16(12, 3, littleEndian);
  tiff.setUint32(14, 1, littleEndian);
  tiff.setUint16(18, orientation, littleEndian);
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer)];
  const length = payload.length + 2;
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xe1, length >> 8, length & 255, ...payload,
    0xff, 0xda, 0, 2, 0xff, 0xd9,
  ]);
}
const VALUE_AT = 2 + 18 + 4 + 6 + 18;

describe('reading the orientation', () => {
  it('finds it after other segments, in either byte order', () => {
    expect(jpegOrientation(jpeg(6))).toEqual({ orientation: 6, offset: VALUE_AT, littleEndian: true });
    expect(jpegOrientation(jpeg(8, false))).toEqual({ orientation: 8, offset: VALUE_AT, littleEndian: false });
  });

  it('upright (1) when there is none, it isn’t a JPEG, or the bytes are cut short', () => {
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9])).orientation).toBe(1);
    expect(jpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0])).orientation).toBe(1);
    expect(jpegOrientation(jpeg(6).slice(0, 40)).orientation).toBe(1);
    expect(jpegOrientation(jpeg(42)).orientation).toBe(1);
    expect(jpegOrientation(null).orientation).toBe(1);
  });

  it('withoutOrientation clears it in a copy', () => {
    const bytes = jpeg(6);
    const cleared = withoutOrientation(bytes);
    expect(jpegOrientation(cleared).orientation).toBe(1);
    expect(jpegOrientation(bytes).orientation).toBe(6);
    const upright = jpeg(1);
    expect(withoutOrientation(upright)).toBe(upright);
  });
});

describe('drawing it upright', () => {
  // Where a corner of the stored picture ends up.
  const place = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

  it('each orientation maps the stored picture onto the upright box, turned ones swapping width and height', () => {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const { width, height, matrix } = orientationTransform(orientation, 400, 300);
      expect([width, height]).toEqual(orientation >= 5 ? [300, 400] : [400, 300]);
      const corners = [[0, 0], [400, 0], [0, 300], [400, 300]].map(([x, y]) => place(matrix, x, y).map((value) => Math.round(value) + 0));
      expect(corners.map(([x, y]) => `${x},${y}`).sort()).toEqual([`0,0`, `${width},0`, `0,${height}`, `${width},${height}`].sort());
    }
  });

  it('6 (held turned right) puts the stored top-left corner at the top right', () => {
    const { matrix } = orientationTransform(6, 400, 300);
    expect(place(matrix, 0, 0)).toEqual([300, 0]);
    expect(orientationTransform(1, 400, 300).matrix).toEqual([1, 0, 0, 1, 0, 0]);
  });
});
