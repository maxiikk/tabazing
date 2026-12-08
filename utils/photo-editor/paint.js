// The photo editor's painting maths: where a brush's dabs go along a stroke, the area a fill floods, pixelating an area.

/**
 * The dabs from `from` to `to`, `spacing` apart, carrying on from the last stroke segment (`travelled`: how far past its
 * last dab it went) → { points, travelled }.
 */
export function dabPoints(from, to, spacing, travelled = 0) {
  const gap = Math.max(0.5, spacing);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const points = [];
  let at = gap - travelled;
  while (at <= length) {
    const t = length ? at / length : 0;
    points.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    at += gap;
  }
  return { points, travelled: length - (at - gap) };
}

/** The space between dabs for a brush `size` px wide (a quarter of it for hard brushes, closer for soft ones). */
export const dabSpacing = (size, hardness) => Math.max(0.5, size * (0.08 + hardness / 100 * 0.17));

/**
 * The pixels a fill at (x, y) floods: those touching it (4 ways) whose colour is within `tolerance` (0…255, the biggest
 * channel difference, alpha included) of its colour → a Uint8Array mask (1: filled), or null when the point is outside.
 */
export function floodMask(data, width, height, x, y, tolerance = 32) {
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const mask = new Uint8Array(width * height);
  const start = (y * width + x) * 4;
  const target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
  const matches = (pixel) => {
    const i = pixel * 4;
    return Math.abs(data[i] - target[0]) <= tolerance && Math.abs(data[i + 1] - target[1]) <= tolerance
      && Math.abs(data[i + 2] - target[2]) <= tolerance && Math.abs(data[i + 3] - target[3]) <= tolerance;
  };
  const stack = [y * width + x];
  while (stack.length) {
    const pixel = stack.pop();
    if (mask[pixel]) continue;
    const row = Math.floor(pixel / width) * width;
    let left = pixel, right = pixel;
    while (left > row && !mask[left - 1] && matches(left - 1)) left--;
    while (right < row + width - 1 && !mask[right + 1] && matches(right + 1)) right++;
    for (let i = left; i <= right; i++) {
      mask[i] = 1;
      if (i - width >= 0 && !mask[i - width] && matches(i - width)) stack.push(i - width);
      if (i + width < width * height && !mask[i + width] && matches(i + width)) stack.push(i + width);
    }
  }
  return mask;
}

/** An area of RGBA pixels made of blocks `block` px wide, each the average of its pixels. In place. */
export function pixelate(data, width, height, rectangle, block) {
  const size = Math.max(2, Math.round(block));
  const left = Math.max(0, Math.floor(rectangle.x)), top = Math.max(0, Math.floor(rectangle.y));
  const right = Math.min(width, Math.ceil(rectangle.x + rectangle.width)), bottom = Math.min(height, Math.ceil(rectangle.y + rectangle.height));
  for (let blockY = top; blockY < bottom; blockY += size) {
    for (let blockX = left; blockX < right; blockX += size) {
      const endX = Math.min(right, blockX + size), endY = Math.min(bottom, blockY + size);
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let y = blockY; y < endY; y++) for (let x = blockX; x < endX; x++) {
        const i = (y * width + x) * 4;
        sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; sum[3] += data[i + 3]; count++;
      }
      for (let y = blockY; y < endY; y++) for (let x = blockX; x < endX; x++) {
        const i = (y * width + x) * 4;
        data[i] = sum[0] / count; data[i + 1] = sum[1] / count; data[i + 2] = sum[2] / count; data[i + 3] = sum[3] / count;
      }
    }
  }
  return data;
}

/** '#rrggbb' → [r, g, b]. */
export function hexToRgb(hex) {
  const value = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!value) return [0, 0, 0];
  const number = parseInt(value[1], 16);
  return [number >> 16 & 255, number >> 8 & 255, number & 255];
}
/** [r, g, b] → '#rrggbb'. */
export const rgbToHex = (r, g, b) => `#${[r, g, b].map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`;
