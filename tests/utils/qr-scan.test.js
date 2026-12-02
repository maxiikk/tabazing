import { describe, it, expect } from 'vitest';
import { encodeQr, qrPixels, reedSolomon } from '../../utils/qr.js';
import { correctErrors, decodeGrid, gridVersion, readSegments, scanPixels } from '../../utils/qr-scan.js';
import { qrScene } from '../helpers/qr-scene.js';

const texts = (found) => found.map(({ text }) => text).sort();

describe('QR decoder', () => {
  it('corrects up to half as many wrong bytes as it has error correction codewords', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236];
    const sent = [...data, ...reedSolomon(data, 13)];
    const received = sent.slice();
    for (const at of [0, 3, 7, 12, 15, 20]) received[at] ^= 0x5a;
    expect([...correctErrors(received, 13)]).toEqual(sent);
    for (const at of [1, 2, 4, 5, 6, 8, 9, 10]) received[at] ^= 0x33;
    expect(() => correctErrors(received, 13)).toThrow();
  });

  it('reads every mode back from a grid', () => {
    for (const text of ['01234567', 'HELLO WORLD', 'https://example.com/?q=ünïcödé', 'Καλημέρα κόσμε ✓ 😀']) {
      for (const level of ['L', 'M', 'Q', 'H']) expect(decodeGrid(encodeQr(text, { level }).modules)).toBe(text);
    }
  });

  it('reads codes of large versions and their version words', () => {
    const code = encodeQr('long text '.repeat(60), { level: 'M' });
    expect(code.version).toBeGreaterThanOrEqual(7);
    expect(gridVersion(code.modules)).toBe(code.version);
    expect(decodeGrid(code.modules)).toBe('long text '.repeat(60));
  });

  it('reads a damaged code with level H', () => {
    const code = encodeQr('error correction test', { level: 'H' });
    const grid = code.modules.map((row) => row.map(Number));
    for (let y = 8; y < 14; y++) for (let x = 8; x < 14; x++) grid[y][x] = (x + y) % 2;
    expect(decodeGrid(grid)).toBe('error correction test');
  });

  it('reads the ECI and kanji segments other generators write', () => {
    // ECI 26 (UTF-8), then 2 bytes "hé"... as mode 4, then the terminator
    const bits = '0111' + '00011010' + '0100' + '00000011' + '01101000' + '11000011' + '10101001' + '0000';
    const bytes = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g).map((byte) => parseInt(byte, 2));
    expect(readSegments(bytes, 1)).toBe('hé');
  });

  it('round-trips: encode, draw, scan', () => {
    for (const [text, level, scale] of [['https://example.com/', 'L', 1], ['SCAN ME 42', 'Q', 3], ['Grüße aus Αθήνα', 'H', 5]]) {
      const code = encodeQr(text, { level });
      expect(texts(scanPixels(qrPixels(code, { scale })))).toEqual([text]);
    }
  });

  it('finds codes turned, inverted and in perspective', () => {
    const code = encodeQr('https://example.com/first', { level: 'M' });
    expect(texts(scanPixels(qrScene(400, 400, [{ code, x: 120, y: 60, scale: 6, angle: 0.26 }])))).toEqual(['https://example.com/first']);
    expect(texts(scanPixels(qrScene(400, 400, [{ code, x: 300, y: 300, scale: 6, angle: 3.5 }])))).toEqual(['https://example.com/first']);
    expect(texts(scanPixels(qrScene(300, 300, [{ code, x: 40, y: 40, scale: 6, invert: true }], 20)))).toEqual(['https://example.com/first']);
    expect(texts(scanPixels(qrScene(400, 400, [{ code, x: 60, y: 60, scale: 7, skew: 0.25 }])))).toEqual(['https://example.com/first']);
  });

  it('finds every code in a busy picture, with its corners', () => {
    const first = encodeQr('https://example.com/first'), second = encodeQr('SECOND CODE 12345', { level: 'Q' }), third = encodeQr('third code', { level: 'H' });
    const found = scanPixels(qrScene(1000, 500, [
      { code: first, x: 50, y: 50, scale: 5 },
      { code: second, x: 420, y: 100, scale: 8 },
      { code: third, x: 780, y: 300, scale: 4, angle: 0.1 },
    ], 'noise'));
    expect(texts(found)).toEqual(['SECOND CODE 12345', 'https://example.com/first', 'third code']);
    const corners = found.find(({ text }) => text === 'https://example.com/first').corners;
    expect(corners).toHaveLength(4);
    expect(corners[0].x).toBeCloseTo(60, -1);
    expect(corners[0].y).toBeCloseTo(60, -1);
  });

  it('finds nothing in a picture without codes', () => {
    expect(scanPixels(qrScene(200, 200, [], 'noise'))).toEqual([]);
  });
});
