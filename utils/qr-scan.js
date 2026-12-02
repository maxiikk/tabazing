// Reading QR codes in pictures: a screenshot of the page, an image on it, a file or a pasted picture. The browser's own
// BarcodeDetector where it has one (Chrome on macOS, ChromeOS and Android); everywhere else this file's reader, written
// for the job (nothing is sent anywhere): the picture made black and white by a local threshold, the three finder patterns
// found by their 1:1:3:1:1 runs, the grid read through the perspective they and the alignment pattern give, then the
// format and version words, unmasking, Reed–Solomon correction and the segments (numbers, letters, bytes, kanji, ECI).
import { ECC_LEVELS, MASKS, blockLayout, dataOrder, deinterleave, formatPositions, formatWord, functionPatterns, gfDivide, gfMultiply, gfPower, versionPositions, versionWord } from './qr.js';

const FORMATS = ECC_LEVELS.flatMap((level) => Array.from({ length: 8 }, (_, mask) => ({ level, mask, word: formatWord(level, mask) })));
const VERSIONS = Array.from({ length: 34 }, (_, i) => ({ version: i + 7, word: versionWord(i + 7) }));
const differingBits = (a, b) => { let x = (a ^ b) >>> 0, count = 0; while (x) { count += x & 1; x >>>= 1; } return count; };
const closest = (choices, ...words) => {
  let best = null;
  for (const choice of choices) for (const word of words) {
    const distance = differingBits(choice.word, word);
    if (!best || distance < best.distance) best = { ...choice, distance };
  }
  return best;
};

/**
 * `bytes` (data then `eccCount` error correction codewords) corrected: Berlekamp–Massey finds where the errors are,
 * Forney how big. Throws when there are more than the code can mend.
 */
export function correctErrors(bytes, eccCount) {
  const length = bytes.length;
  const evaluate = (coefficients, x) => { let value = 0; for (let i = coefficients.length - 1; i >= 0; i--) value = gfMultiply(value, x) ^ coefficients[i]; return value; };
  const syndromes = [];
  for (let i = 0; i < eccCount; i++) {
    let value = 0;
    const root = gfPower(i);
    for (const byte of bytes) value = gfMultiply(value, root) ^ byte;
    syndromes.push(value);
  }
  if (syndromes.every((value) => !value)) return Uint8Array.from(bytes);
  let locator = [1], previous = [1], errors = 0, shift = 1, lastDiscrepancy = 1;
  for (let k = 0; k < eccCount; k++) {
    let discrepancy = syndromes[k];
    for (let i = 1; i <= errors; i++) discrepancy ^= gfMultiply(locator[i] || 0, syndromes[k - i]);
    if (!discrepancy) { shift++; continue; }
    const factor = gfDivide(discrepancy, lastDiscrepancy), next = locator.slice();
    while (next.length < previous.length + shift) next.push(0);
    for (let i = 0; i < previous.length; i++) next[i + shift] ^= gfMultiply(factor, previous[i]);
    if (2 * errors <= k) { previous = locator; errors = k + 1 - errors; lastDiscrepancy = discrepancy; shift = 1; } else shift++;
    locator = next;
  }
  if (2 * errors > eccCount) throw new Error('Too many errors');
  const places = [];
  for (let p = 0; p < length; p++) if (!evaluate(locator, gfPower(-p))) places.push(p);
  if (places.length !== errors) throw new Error('Errors not found');
  const evaluator = new Array(eccCount).fill(0);
  for (let i = 0; i < eccCount; i++) for (let j = 0; j < locator.length && i + j < eccCount; j++) evaluator[i + j] ^= gfMultiply(syndromes[i], locator[j]);
  const result = Uint8Array.from(bytes);
  for (const p of places) {
    const inverse = gfPower(-p);
    let derivative = 0;
    for (let i = 1; i < locator.length; i += 2) derivative ^= gfMultiply(locator[i], gfPower(-p * (i - 1)));
    if (!derivative) throw new Error('Errors not found');
    result[length - 1 - p] ^= gfMultiply(gfPower(p), gfDivide(evaluate(evaluator, inverse), derivative));
  }
  for (let i = 0; i < eccCount; i++) {
    let value = 0;
    for (const byte of result) value = gfMultiply(value, gfPower(i)) ^ byte;
    if (value) throw new Error('Too many errors');
  }
  return result;
}

const ECI_ENCODINGS = { 1: 'iso-8859-1', 3: 'iso-8859-1', 4: 'iso-8859-2', 7: 'iso-8859-5', 9: 'iso-8859-7', 20: 'shift_jis', 22: 'windows-1251', 23: 'windows-1252', 26: 'utf-8', 28: 'big5', 29: 'gb18030', 30: 'euc-kr' };
function bytesToText(bytes, eci) {
  const data = Uint8Array.from(bytes);
  if (eci !== null && ECI_ENCODINGS[eci]) { try { return new TextDecoder(ECI_ENCODINGS[eci]).decode(data); } catch {} }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch {} // (what nearly every code is, ECI or not)
  return String.fromCharCode(...data); // the standard's own default, ISO-8859-1
}

/** The text of a code's data codewords (all blocks' data, in order). */
export function readSegments(data, version) {
  const total = data.length * 8, sizes = version < 10 ? 0 : version < 27 ? 1 : 2;
  let position = 0, text = '', eci = null;
  const read = (count) => {
    if (position + count > total) throw new Error('Data runs out');
    let value = 0;
    for (let i = 0; i < count; i++, position++) value = (value << 1) | ((data[position >> 3] >> (7 - (position & 7))) & 1);
    return value;
  };
  const alphanumeric = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  while (position + 4 <= total) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 1) {
      let count = read([10, 12, 14][sizes]);
      for (; count >= 3; count -= 3) { const value = read(10); if (value > 999) throw new Error('Bad number'); text += String(value).padStart(3, '0'); }
      if (count === 2) { const value = read(7); if (value > 99) throw new Error('Bad number'); text += String(value).padStart(2, '0'); }
      else if (count === 1) { const value = read(4); if (value > 9) throw new Error('Bad number'); text += value; }
    } else if (mode === 2) {
      let count = read([9, 11, 13][sizes]);
      for (; count >= 2; count -= 2) { const value = read(11); if (value >= 45 * 45) throw new Error('Bad character'); text += alphanumeric[Math.floor(value / 45)] + alphanumeric[value % 45]; }
      if (count === 1) { const value = read(6); if (value >= 45) throw new Error('Bad character'); text += alphanumeric[value]; }
    } else if (mode === 4) {
      const count = read([8, 16, 16][sizes]), bytes = [];
      for (let i = 0; i < count; i++) bytes.push(read(8));
      text += bytesToText(bytes, eci);
    } else if (mode === 7) {
      const first = read(8);
      eci = (first & 0x80) === 0 ? first : (first & 0xc0) === 0x80 ? ((first & 0x3f) << 8) | read(8) : ((first & 0x1f) << 16) | read(16);
    } else if (mode === 8) {
      const count = read([8, 10, 12][sizes]), bytes = [];
      for (let i = 0; i < count; i++) {
        const value = read(13), joined = (Math.floor(value / 0xc0) << 8) | (value % 0xc0), code = joined + (joined < 0x1f00 ? 0x8140 : 0xc140);
        bytes.push(code >> 8, code & 0xff);
      }
      try { text += new TextDecoder('shift_jis').decode(Uint8Array.from(bytes)); } catch { throw new Error('No kanji decoder'); }
    } else if (mode === 3) read(16); // structured append: which part of how many (each part is read as it is)
    else if (mode === 9) read(8); // FNC1 in the second place: its application indicator
    else if (mode !== 5) throw new Error('Unknown mode ' + mode); // (5: FNC1 in the first place, GS1: nothing more)
  }
  return text;
}

/**
 * The text of a code read as a grid (rows of 0 / 1, 1 dark, no quiet zone): the format word from whichever copy reads
 * better, the version from the size (or its version word, from 7 up), unmasked, corrected and read. Throws when it can't.
 */
export function decodeGrid(grid) {
  const size = grid.length, version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 40) throw new Error('Not a QR code size');
  const word = (positions) => positions.reduce((value, [x, y], i) => value | (grid[y][x] << i), 0);
  const format = closest(FORMATS, ...formatPositions(size).map(word));
  if (format.distance > 3) throw new Error('No format');
  const { reserved } = functionPatterns(version);
  const order = dataOrder(size, reserved), flip = MASKS[format.mask];
  const layout = blockLayout(version, format.level), codewords = new Uint8Array(layout.total);
  for (let i = 0; i < layout.total * 8; i++) {
    const x = order[2 * i], y = order[2 * i + 1];
    if (grid[y][x] ^ (flip(x, y) ? 1 : 0)) codewords[i >> 3] |= 0x80 >> (i & 7);
  }
  const data = [];
  for (const block of deinterleave(codewords, version, format.level)) data.push(...correctErrors(block.bytes, layout.eccPerBlock).slice(0, block.dataLength));
  return readSegments(data, version);
}
/** The version a grid's version words say (versions 7 and up), or 0 when they say nothing clear. */
export function gridVersion(grid) {
  const size = grid.length;
  if (size < 45) return 0;
  const words = versionPositions(size).map((positions) => positions.reduce((value, [x, y], i) => value | (grid[y][x] << i), 0));
  const found = closest(VERSIONS, ...words);
  return found.distance <= 3 ? found.version : 0;
}

// ---- the picture

/** Each pixel's lightness (0–255) from RGBA pixels, see-through ones counted as on white. */
export function luminance({ data, width, height }) {
  const result = new Uint8ClampedArray(width * height);
  for (let i = 0, at = 0; i < result.length; i++, at += 4) {
    const value = (data[at] * 299 + data[at + 1] * 587 + data[at + 2] * 114) / 1000, alpha = data[at + 3];
    result[i] = 255 - ((255 - value) * alpha) / 255;
  }
  return result;
}

/**
 * Black and white (1: dark), each 8 × 8 block against the average of the 5 × 5 blocks around it (a shadow or a gradient
 * across the picture doesn't matter); an even block counts as light unless the blocks before it say it is dark.
 */
export function binarize(lightness, width, height) {
  const BLOCK = 8, columns = Math.ceil(width / BLOCK), rows = Math.ceil(height / BLOCK);
  const blackPoints = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let sum = 0, count = 0, min = 255, max = 0;
    for (let y = row * BLOCK; y < Math.min(height, row * BLOCK + BLOCK); y++) for (let x = column * BLOCK; x < Math.min(width, column * BLOCK + BLOCK); x++) {
      const value = lightness[y * width + x];
      sum += value; count++;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    let average = sum / count;
    if (max - min <= 24) {
      average = min / 2;
      if (row > 0 && column > 0) {
        const around = (blackPoints[(row - 1) * columns + column] + 2 * blackPoints[row * columns + column - 1] + blackPoints[(row - 1) * columns + column - 1]) / 4;
        if (min < around) average = around;
      }
    }
    blackPoints[row * columns + column] = average;
  }
  const bits = new Uint8Array(width * height);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let sum = 0, count = 0;
    for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++) for (let c = Math.max(0, column - 2); c <= Math.min(columns - 1, column + 2); c++) { sum += blackPoints[r * columns + c]; count++; }
    const threshold = sum / count;
    for (let y = row * BLOCK; y < Math.min(height, row * BLOCK + BLOCK); y++) for (let x = column * BLOCK; x < Math.min(width, column * BLOCK + BLOCK); x++) bits[y * width + x] = lightness[y * width + x] <= threshold ? 1 : 0;
  }
  return bits;
}

// Runs of dark, light, dark, light, dark in about 1:1:3:1:1, as across a finder pattern's middle.
function finderRatio(counts) {
  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (total < 7 || counts.some((count) => !count)) return false;
  const module = total / 7, allowed = module * 0.6;
  return Math.abs(module - counts[0]) < allowed && Math.abs(module - counts[1]) < allowed && Math.abs(3 * module - counts[2]) < 3 * allowed
    && Math.abs(module - counts[3]) < allowed && Math.abs(module - counts[4]) < allowed;
}
// The five runs through (x, y) along (dx, dy), both ways: where the middle run's centre is from (x, y), and their length.
function crossCheck(bits, width, height, x, y, dx, dy, total) {
  const at = (i) => { const px = x + i * dx, py = y + i * dy; return px >= 0 && py >= 0 && px < width && py < height ? bits[py * width + px] : -1; };
  const counts = [0, 0, 0, 0, 0], limit = total;
  let i = 0;
  while (at(i) === 1) { counts[2]++; i--; }
  while (at(i) === 0 && counts[1] <= limit) { counts[1]++; i--; }
  while (at(i) === 1 && counts[0] <= limit) { counts[0]++; i--; }
  i = 1;
  while (at(i) === 1) { counts[2]++; i++; }
  while (at(i) === 0 && counts[3] <= limit) { counts[3]++; i++; }
  while (at(i) === 1 && counts[4] <= limit) { counts[4]++; i++; }
  const sum = counts.reduce((a, b) => a + b, 0);
  if (!finderRatio(counts) || 5 * Math.abs(sum - total) >= 2 * total) return null;
  return { offset: i - counts[4] - counts[3] - counts[2] / 2, total: sum };
}

/** The finder patterns in a black and white picture: [{ x, y, module, count }] (count: how many rows saw it). */
export function findFinders(bits, width, height) {
  const found = [];
  const confirm = (counts, end, y) => {
    const total = counts.reduce((a, b) => a + b, 0);
    const centerX = end - counts[4] - counts[3] - counts[2] / 2;
    const down = crossCheck(bits, width, height, Math.floor(centerX), y, 0, 1, total);
    if (!down) return;
    const centerY = y + down.offset;
    const across = crossCheck(bits, width, height, Math.floor(centerX), Math.floor(centerY), 1, 0, total);
    if (!across) return;
    const x = Math.floor(centerX) + across.offset, module = (across.total + down.total) / 14;
    const diagonal = crossCheck(bits, width, height, Math.floor(x), Math.floor(centerY), 1, 1, Math.round(total * 1.2));
    if (!diagonal && module >= 3) return; // (a diagonal of a few pixels is too rough to go by)
    const same = found.find((finder) => Math.abs(finder.x - x) <= finder.module * 1.5 && Math.abs(finder.y - centerY) <= finder.module * 1.5 && module / finder.module < 1.5 && finder.module / module < 1.5);
    if (same) {
      const count = same.count + 1;
      same.x = (same.x * same.count + x) / count; same.y = (same.y * same.count + centerY) / count; same.module = (same.module * same.count + module) / count; same.count = count;
    } else found.push({ x, y: centerY, module, count: 1 });
  };
  for (let y = 0; y < height; y++) {
    let counts = [0, 0, 0, 0, 0], state = 0;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (bits[row + x]) {
        if (state === 1 || state === 3) state++;
        counts[state]++;
      } else if (state === 0) {
        if (counts[0]) { state = 1; counts[1]++; }
      } else if (state === 2) { state = 3; counts[3]++; }
      else if (state === 4) {
        if (finderRatio(counts)) confirm(counts, x, y);
        counts = [counts[2], counts[3], counts[4], 1, 0];
        state = 3;
      } else counts[state]++;
    }
    if (state === 4 && finderRatio(counts)) confirm(counts, width, y);
  }
  return found;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/**
 * The threesomes of finders that could be one code's corners, the likeliest first: [{ topLeft, topRight, bottomLeft }]
 * (a right angle at the top left, two sides about as long, the modules about as big).
 */
export function finderTriples(finders, limit = 30) {
  const pool = [...finders].sort((a, b) => b.count - a.count).slice(0, limit), triples = [];
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) for (let k = j + 1; k < pool.length; k++) {
    const points = [pool[i], pool[j], pool[k]];
    const modules = points.map((point) => point.module);
    if (Math.max(...modules) / Math.min(...modules) > 1.6) continue;
    const sides = [[0, 1, 2], [0, 2, 1], [1, 2, 0]].map(([a, b, opposite]) => ({ length: distance(points[a], points[b]), opposite }));
    sides.sort((a, b) => b.length - a.length);
    const [hypotenuse, first, second] = sides;
    const module = modules.reduce((a, b) => a + b, 0) / 3;
    if (first.length / second.length > 1.3 || first.length / module < 10 || first.length / module > 190) continue;
    const square = Math.abs(hypotenuse.length ** 2 - first.length ** 2 - second.length ** 2) / hypotenuse.length ** 2;
    if (square > 0.2) continue;
    const corner = points[hypotenuse.opposite], [one, two] = points.filter((point) => point !== corner);
    const cross = (one.x - corner.x) * (two.y - corner.y) - (one.y - corner.y) * (two.x - corner.x);
    const [topRight, bottomLeft] = cross > 0 ? [one, two] : [two, one];
    triples.push({ topLeft: corner, topRight, bottomLeft, score: square + (first.length / second.length - 1) + (Math.max(...modules) / Math.min(...modules) - 1) / 2 });
  }
  return triples.sort((a, b) => a.score - b.score);
}

/** The perspective that takes the four points `from` ([{ x, y }]) to the four `to`: a function (x, y) -> { x, y }. */
export function perspective(from, to) {
  const rows = [], values = [];
  for (let i = 0; i < 4; i++) {
    const { x: u, y: v } = from[i], { x, y } = to[i];
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); values.push(x);
    rows.push([0, 0, 0, u, v, 1, -u * y, -v * y]); values.push(y);
  }
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    [values[column], values[pivot]] = [values[pivot], values[column]];
    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      if (!factor) continue;
      for (let k = column; k < 8; k++) rows[row][k] -= factor * rows[column][k];
      values[row] -= factor * values[column];
    }
  }
  const h = values.map((value, i) => value / rows[i][i]);
  return (u, v) => { const w = h[6] * u + h[7] * v + 1; return { x: (h[0] * u + h[1] * v + h[2]) / w, y: (h[3] * u + h[4] * v + h[5]) / w }; };
}

// The bottom right alignment pattern near where the finders say it is: the best match of its 5 × 5 modules' look (dark
// centre, light ring, dark ring) within a few modules of there; null when nothing looks like one.
function findAlignment(bits, width, height, estimate, across, down, module) {
  const dark = (x, y) => { const px = Math.floor(x), py = Math.floor(y); return px >= 0 && py >= 0 && px < width && py < height ? bits[py * width + px] : 0; };
  const radius = module * 6, step = Math.max(1, module / 4);
  let best = null;
  for (let y = estimate.y - radius; y <= estimate.y + radius; y += step) for (let x = estimate.x - radius; x <= estimate.x + radius; x += step) {
    let score = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const expected = Math.max(Math.abs(i), Math.abs(j)) !== 1 ? 1 : 0;
      if (dark(x + i * across.x + j * down.x, y + i * across.y + j * down.y) === expected) score++;
    }
    const away = Math.hypot(x - estimate.x, y - estimate.y);
    if (!best || score > best.score || (score === best.score && away < best.away)) best = { x, y, score, away };
  }
  return best && best.score >= 23 ? best : null;
}

// Read the code these finders are the corners of, at `version`: { text, corners, version } or null.
function readAt(bits, width, height, { topLeft, topRight, bottomLeft }, version) {
  const size = version * 4 + 17, span = size - 7;
  const across = { x: (topRight.x - topLeft.x) / span, y: (topRight.y - topLeft.y) / span }, down = { x: (bottomLeft.x - topLeft.x) / span, y: (bottomLeft.y - topLeft.y) / span };
  const module = (Math.hypot(across.x, across.y) + Math.hypot(down.x, down.y)) / 2;
  let corner = { u: size - 3.5, v: size - 3.5, x: topRight.x + bottomLeft.x - topLeft.x, y: topRight.y + bottomLeft.y - topLeft.y };
  if (version >= 2) {
    const along = size - 10; // (from the top left finder's centre to the alignment pattern's, in modules)
    const estimate = { x: topLeft.x + (across.x + down.x) * along, y: topLeft.y + (across.y + down.y) * along };
    const alignment = findAlignment(bits, width, height, estimate, across, down, module);
    if (alignment) corner = { u: size - 6.5, v: size - 6.5, x: alignment.x, y: alignment.y };
  }
  const map = perspective([{ x: 3.5, y: 3.5 }, { x: size - 3.5, y: 3.5 }, { x: 3.5, y: size - 3.5 }, { x: corner.u, y: corner.v }], [topLeft, topRight, bottomLeft, corner]);
  if (!map) return null;
  const grid = Array.from({ length: size }, (_, y) => {
    const row = new Uint8Array(size);
    for (let x = 0; x < size; x++) {
      const point = map(x + 0.5, y + 0.5), px = Math.floor(point.x), py = Math.floor(point.y);
      row[x] = px >= 0 && py >= 0 && px < width && py < height ? bits[py * width + px] : 0;
    }
    return row;
  });
  const corners = [map(0, 0), map(size, 0), map(size, size), map(0, size)];
  for (const candidate of [grid, grid.map((_, y) => Uint8Array.from(grid, (row) => row[y]))]) { // (as it is, and mirrored)
    try { return { text: decodeGrid(candidate), corners }; } catch {}
  }
  return { suggested: gridVersion(grid) };
}

// The code at these three finders: the version its version word says, else the one their distance says and those beside it.
function readTriple(bits, width, height, triple) {
  const { topLeft, topRight, bottomLeft } = triple;
  const module = (topLeft.module + topRight.module + bottomLeft.module) / 3;
  const modulesAcross = (distance(topLeft, topRight) + distance(topLeft, bottomLeft)) / 2 / module + 7;
  const guess = Math.round((modulesAcross - 17) / 4);
  const versions = [guess, guess - 1, guess + 1, guess - 2, guess + 2], tried = new Set();
  while (versions.length) {
    const version = versions.shift();
    if (version < 1 || version > 40 || tried.has(version)) continue;
    tried.add(version);
    const found = readAt(bits, width, height, triple, version);
    if (!found) continue;
    if (found.text !== undefined) return found;
    if (found.suggested && !tried.has(found.suggested)) versions.unshift(found.suggested);
  }
  return null;
}

/**
 * Every QR code in a picture (RGBA pixels: { data, width, height }, as ImageData): [{ text, corners: [{ x, y }] × 4 (top
 * left, top right, bottom right, bottom left, in its pixels) }]. Dark on light, and light on dark.
 */
export function scanPixels(image) {
  const { width, height } = image, lightness = luminance(image), results = [];
  const black = binarize(lightness, width, height);
  for (const bits of [black, black.map((bit) => 1 - bit)]) {
    const used = new Set();
    let attempts = 0;
    for (const triple of finderTriples(findFinders(bits, width, height))) {
      if (used.has(triple.topLeft) || used.has(triple.topRight) || used.has(triple.bottomLeft)) continue;
      if (++attempts > 40) break;
      const found = readTriple(bits, width, height, triple);
      if (!found) continue;
      used.add(triple.topLeft); used.add(triple.topRight); used.add(triple.bottomLeft);
      const center = found.corners.reduce((sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }), { x: 0, y: 0 });
      if (!results.some((result) => result.text === found.text && Math.hypot(result.center.x - center.x, result.center.y - center.y) < 10)) results.push({ text: found.text, corners: found.corners, center });
    }
    if (results.length) break;
  }
  return results.map(({ text, corners }) => ({ text, corners }));
}

/** The pixels of an image (a Blob or an ImageBitmap), made smaller when it has more than `maxPixels`: { data, width, height, scale }. */
export async function pixelsOf(source, maxPixels = 6_000_000) {
  const bitmap = typeof source.close === 'function' && 'width' in source ? source : await createImageBitmap(source);
  const scale = Math.min(1, Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return { data, width, height, scale };
}

/**
 * The QR codes in an image (a Blob or an ImageBitmap): [{ text, corners }], corners in the image's own pixels. The
 * browser's BarcodeDetector first where it reads QR codes, else (or when it finds none) this file's reader.
 */
export async function detectCodes(source) {
  const bitmap = typeof source.close === 'function' && 'width' in source ? source : await createImageBitmap(source);
  if (typeof BarcodeDetector === 'function') {
    try {
      if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        const codes = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap);
        if (codes.length) return codes.map((code) => ({ text: code.rawValue, corners: code.cornerPoints.map(({ x, y }) => ({ x, y })) }));
      }
    } catch {}
  }
  const pixels = await pixelsOf(bitmap);
  return scanPixels(pixels).map(({ text, corners }) => ({ text, corners: corners.map(({ x, y }) => ({ x: x / pixels.scale, y: y / pixels.scale })) }));
}
