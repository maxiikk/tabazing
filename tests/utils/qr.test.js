import { describe, it, expect } from 'vitest';
import {
  ECC_LEVELS, MASKS, reedSolomon, gfMultiply, gfDivide, blockLayout, alignmentPositions, formatWord, versionWord, functionPatterns,
  dataOrder, makeSegment, fittingVersion, encodeQr, qrPath, qrSvg, qrPixels,
} from '../../utils/qr.js';

// The codewords a code's modules hold, read back in placement order with its mask taken off.
function codewordsOf(code) {
  const { reserved } = functionPatterns(code.version), order = dataOrder(code.size, reserved), flip = MASKS[code.mask];
  const { total } = blockLayout(code.version, code.level), bytes = new Array(total).fill(0);
  for (let i = 0; i < total * 8; i++) {
    const x = order[2 * i], y = order[2 * i + 1];
    if (!!code.modules[y][x] !== flip(x, y)) bytes[i >> 3] |= 0x80 >> (i & 7);
  }
  return bytes;
}
const bitsOf = (word, length) => word.toString(2).padStart(length, '0');

describe('QR encoder', () => {
  it('encodes HELLO WORLD at 1-Q as the standard’s example', () => {
    const code = encodeQr('HELLO WORLD', { level: 'Q' });
    expect(code).toMatchObject({ version: 1, level: 'Q', mask: 0, size: 21 });
    expect(codewordsOf(code)).toEqual([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]);
  });

  it('encodes digits in numeric mode (01234567 at 1-M)', () => {
    const code = encodeQr('01234567', { level: 'M' });
    expect(makeSegment('01234567').mode).toBe('numeric');
    expect(codewordsOf(code)).toEqual([16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17, 165, 36, 212, 193, 237, 54, 199, 135, 44, 85]);
  });

  it('computes Reed–Solomon codewords over GF(256)', () => {
    expect(reedSolomon([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236], 13)).toEqual([168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]);
    expect(gfDivide(gfMultiply(87, 200), 200)).toBe(87);
  });

  it('chooses the shortest mode', () => {
    expect(makeSegment('HELLO WORLD').mode).toBe('alphanumeric');
    expect(makeSegment('hello').mode).toBe('byte');
    expect(makeSegment('Καλημέρα ✓').count).toBe(new TextEncoder().encode('Καλημέρα ✓').length);
  });

  it('has the standard format and version words', () => {
    expect(['L', 'M', 'Q', 'H'].map((level) => bitsOf(formatWord(level, 0), 15))).toEqual(['111011111000100', '101010000010010', '011010101011111', '001011010001001']);
    expect(bitsOf(versionWord(7), 18)).toBe('000111110010010100');
  });

  it('places alignment patterns where the standard puts them', () => {
    expect(alignmentPositions(1)).toEqual([]);
    expect(alignmentPositions(7)).toEqual([6, 22, 38]);
    expect(alignmentPositions(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentPositions(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
  });

  it('has the standard block layout', () => {
    expect(blockLayout(5, 'Q')).toMatchObject({ blocks: 4, eccPerBlock: 18, total: 134, dataCodewords: 62 });
    expect(blockLayout(40, 'L')).toMatchObject({ blocks: 25, eccPerBlock: 30, total: 3706, dataCodewords: 2956 });
  });

  it('grows the version with the text and the error correction level', () => {
    expect(encodeQr('x'.repeat(100), { level: 'L' }).version).toBe(fittingVersion(makeSegment('x'.repeat(100)), 'L'));
    const sizes = ECC_LEVELS.map((level) => encodeQr('https://example.com/a/longer/path?with=query', { level }).version);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(encodeQr('a', { minVersion: 5 }).size).toBe(37);
    const largest = encodeQr('y'.repeat(2900), { level: 'L' });
    expect(largest.version).toBe(40);
    expect(largest.size).toBe(177);
  });

  it('says a text that fits no version is too long', () => {
    expect(() => encodeQr('z'.repeat(3000), { level: 'L' })).toThrow(expect.objectContaining({ code: 'too-long' }));
  });

  it('draws the code as an SVG path, crisp, with its quiet zone and an optional logo', () => {
    const code = encodeQr('HELLO WORLD', { level: 'Q' });
    expect(qrPath(code, 4)).toMatch(/^M4 4h7v1h-7z/);
    const svg = qrSvg(code, { margin: 4, foreground: '#112233', background: '#fafafa', logo: 'data:image/png;base64,AAAA' });
    expect(svg).toContain('viewBox="0 0 29 29"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('#112233');
    expect(svg).toContain('<image');
  });

  it('draws the code as pixels', () => {
    const code = encodeQr('HELLO WORLD', { level: 'Q' });
    const pixels = qrPixels(code, { scale: 2, margin: 4 });
    expect(pixels.width).toBe(58);
    expect(pixels.data.length).toBe(58 * 58 * 4);
    expect([...pixels.data.slice(0, 4)]).toEqual([255, 255, 255, 255]); // the quiet zone
    const corner = ((4 * 2) * 58 + 4 * 2) * 4; // the finder pattern's corner
    expect([...pixels.data.slice(corner, corner + 4)]).toEqual([0, 0, 0, 255]);
  });
});
