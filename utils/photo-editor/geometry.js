// The photo editor's geometry: crop aspects, straightening, resizing, the canvas size's anchor, zoom and pan, and the 2D
// matrices ([a, b, c, d, e, f], as canvas transforms) that whole-picture changes apply to text and shape layers.

export const ASPECTS = Object.freeze(['free', 'original', '1:1', '4:3', '16:9', '3:2']);
export const ANCHORS = Object.freeze(['nw', 'n', 'ne', 'w', 'centre', 'e', 'sw', 's', 'se']);
export const ZOOM_MIN = 0.02;
export const ZOOM_MAX = 32;
export const SIDE_MAX = 16384;
export const AREA_MAX = 16384 * 16384 / 2;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** The width / height ratio of an aspect (0: free); `portrait` turns it the other way. */
export function aspectRatio(aspect, width, height, portrait = false) {
  let ratio = 0;
  if (aspect === 'original') ratio = width / height;
  else if (/^\d+:\d+$/.test(aspect)) { const [a, b] = aspect.split(':').map(Number); ratio = a / b; }
  if (!ratio || aspect === 'original') return ratio;
  return portrait ? 1 / ratio : ratio;
}

/**
 * Straightening: the largest rectangle, upright in the turned picture, that holds only the picture (no corners from
 * outside it) → { width, height }.
 */
export function straightenSize(width, height, degrees) {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const angle = Math.abs(degrees * Math.PI / 180) % Math.PI;
  const turn = angle > Math.PI / 2 ? Math.PI - angle : angle;
  const sin = Math.sin(turn), cos = Math.cos(turn);
  if (sin < 1e-10) return { width, height };
  const wide = width >= height, long = wide ? width : height, short = wide ? height : width;
  let innerWidth, innerHeight;
  if (short <= 2 * sin * cos * long || Math.abs(sin - cos) < 1e-10) {
    const half = 0.5 * short;
    [innerWidth, innerHeight] = wide ? [half / sin, half / cos] : [half / cos, half / sin];
  } else {
    const cos2 = cos * cos - sin * sin;
    innerWidth = (width * cos - height * sin) / cos2;
    innerHeight = (height * cos - width * sin) / cos2;
  }
  return { width: Math.max(1, Math.floor(innerWidth)), height: Math.max(1, Math.floor(innerHeight)) };
}

/**
 * A new size from the one typed: with `keep` the other side follows the proportions. `changed`: 'width' or 'height'.
 * Both at least 1 and at most SIDE_MAX.
 */
export function resizedDimensions(width, height, wanted, changed, keep) {
  const side = (value) => clamp(Math.round(value) || 1, 1, SIDE_MAX);
  if (!keep) return { width: side(wanted.width), height: side(wanted.height) };
  if (changed === 'height') { const newHeight = side(wanted.height); return { width: side(newHeight * width / height), height: newHeight }; }
  const newWidth = side(wanted.width);
  return { width: newWidth, height: side(newWidth * height / width) };
}

/** Where the old picture goes in a new canvas size, by its anchor ('nw' … 'se', 'centre') → its { x, y }. */
export function anchorOffset(anchor, oldWidth, oldHeight, newWidth, newHeight) {
  const [, vertical, horizontal] = /^([ns]?)([we]?)$/.exec(anchor) || ['', '', ''];
  const column = horizontal === 'w' ? 0 : horizontal === 'e' ? 1 : 0.5;
  const row = vertical === 'n' ? 0 : vertical === 's' ? 1 : 0.5;
  return { x: Math.round((newWidth - oldWidth) * column), y: Math.round((newHeight - oldHeight) * row) };
}

/** The view that fits a picture in an area (with a margin), centred: { zoom, x, y } (screen = picture × zoom + x, y). */
export function fitView(width, height, areaWidth, areaHeight, margin = 32) {
  const zoom = clamp(Math.min((areaWidth - margin * 2) / width, (areaHeight - margin * 2) / height, 1), ZOOM_MIN, ZOOM_MAX);
  return { zoom, x: Math.round((areaWidth - width * zoom) / 2), y: Math.round((areaHeight - height * zoom) / 2) };
}

/** The view zoomed to `zoom`, the picture's point under `point` (screen) staying there. */
export function zoomAt(view, zoom, point) {
  const next = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
  const pictureX = (point.x - view.x) / view.zoom, pictureY = (point.y - view.y) / view.zoom;
  return { zoom: next, x: point.x - pictureX * next, y: point.y - pictureY * next };
}

const STEPS = [0.02, 0.03, 0.05, 0.0625, 0.083, 0.125, 0.167, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 5, 6, 8, 12, 16, 24, 32];
/** The next zoom level up (`direction` 1) or down (-1). */
export function steppedZoom(zoom, direction) {
  if (direction > 0) return STEPS.find((step) => step > zoom * 1.001) || ZOOM_MAX;
  return [...STEPS].reverse().find((step) => step < zoom / 1.001) || ZOOM_MIN;
}

/** A screen point → the picture's. */
export const toPicture = (view, x, y) => ({ x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom });

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);
/** `outer` after `inner`: the matrix doing `inner` first. */
export function multiply(outer, inner) {
  const [a, b, c, d, e, f] = outer, [g, h, i, j, k, l] = inner;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}
export const applyMatrix = (matrix, x, y) => ({ x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] });
export function invert(matrix) {
  const [a, b, c, d, e, f] = matrix, determinant = a * d - b * c;
  if (!determinant) return [...IDENTITY];
  return [d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant];
}
export const translation = (x, y) => [1, 0, 0, 1, x, y];
export const scaling = (x, y) => [x, 0, 0, y, 0, 0];
export function rotation(degrees) {
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return [cos, sin, -sin, cos, 0, 0];
}

/**
 * The whole-picture changes, each as { width, height, matrix }: the new size and how a point of the old picture moves.
 */
export function quarterTurn(width, height, clockwise) {
  return { width: height, height: width, matrix: clockwise ? [0, 1, -1, 0, height, 0] : [0, -1, 1, 0, 0, width] };
}
export function flip(width, height, horizontal) {
  return { width, height, matrix: horizontal ? [-1, 0, 0, 1, width, 0] : [1, 0, 0, -1, 0, height] };
}
export function cropTo(rectangle) {
  return { width: Math.round(rectangle.width), height: Math.round(rectangle.height), matrix: translation(-Math.round(rectangle.x), -Math.round(rectangle.y)) };
}
export function resizeTo(width, height, newWidth, newHeight) {
  return { width: newWidth, height: newHeight, matrix: scaling(newWidth / width, newHeight / height) };
}
export function canvasTo(width, height, newWidth, newHeight, anchor) {
  const { x, y } = anchorOffset(anchor, width, height, newWidth, newHeight);
  return { width: newWidth, height: newHeight, matrix: translation(x, y) };
}
/** Turned by `degrees` about the centre and cut to the largest upright rectangle inside. */
export function straighten(width, height, degrees) {
  const size = straightenSize(width, height, degrees);
  const matrix = multiply(translation(size.width / 2, size.height / 2), multiply(rotation(degrees), translation(-width / 2, -height / 2)));
  return { ...size, matrix };
}

/** A rectangle from two corners, kept inside width × height, in whole pixels. */
export function rectangleBetween(start, end, width, height) {
  const left = clamp(Math.round(Math.min(start.x, end.x)), 0, width), top = clamp(Math.round(Math.min(start.y, end.y)), 0, height);
  const right = clamp(Math.round(Math.max(start.x, end.x)), 0, width), bottom = clamp(Math.round(Math.max(start.y, end.y)), 0, height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A drag from `start` to `end` held to a ratio (width / height; 0: free), from the start corner. */
export function constrainedEnd(start, end, ratio) {
  if (!ratio) return end;
  const dx = end.x - start.x, dy = end.y - start.y;
  const width = Math.max(Math.abs(dx), Math.abs(dy) * ratio);
  return { x: start.x + Math.sign(dx || 1) * width, y: start.y + Math.sign(dy || 1) * width / ratio };
}

/** A line's end snapped to the nearest 45° from its start (Shift while drawing a line). */
export function snappedAngle(start, end) {
  const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}

/** True when a size can be a picture here (each side ≤ SIDE_MAX, the area within AREA_MAX). */
export const fitsCanvas = (width, height) => width >= 1 && height >= 1 && width <= SIDE_MAX && height <= SIDE_MAX && width * height <= AREA_MAX;
