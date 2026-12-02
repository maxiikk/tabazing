// Pictures of QR codes for the scanner's tests: codes drawn (turned, inverted, in perspective) on a plain or noisy
// background, as RGBA pixels { data, width, height } like a canvas's ImageData.

/**
 * @param {number} width
 * @param {number} height
 * @param {Array<{ code, x, y, scale, angle?, invert?, skew?, margin? }>} placements codes from encodeQr, (x, y) their
 *   corner, scale pixels per module, angle in radians, skew how much farther the bottom is (perspective)
 * @param {number|'noise'} background
 */
export function qrScene(width, height, placements, background = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const value = background === 'noise' ? 180 + (((i * 2654435761) >>> 24) % 60) : background;
    data.set([value, value, value, 255], i * 4);
  }
  for (const { code, x: left, y: top, scale, angle = 0, invert = false, skew = 0, margin = 2 } of placements) {
    const side = (code.size + margin * 2) * scale, cosine = Math.cos(angle), sine = Math.sin(angle);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - left, dy = y + 0.5 - top;
      let u = cosine * dx + sine * dy, v = -sine * dx + cosine * dy;
      const depth = 1 + (skew * v) / side;
      u /= depth; v /= depth;
      if (u < 0 || v < 0 || u >= side || v >= side) continue;
      const column = Math.floor(u / scale) - margin, row = Math.floor(v / scale) - margin;
      const dark = column >= 0 && row >= 0 && column < code.size && row < code.size && !!code.modules[row][column];
      const value = dark !== invert ? 20 : 235, at = (y * width + x) * 4;
      data[at] = data[at + 1] = data[at + 2] = value;
    }
  }
  return { data, width, height };
}
