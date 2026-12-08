// The photo editor's layers: a picture's pixels (raster), a text or a shape that stays editable until rasterised. Layers are
// listed bottom first and never changed in place: every edit makes new layer objects (and new canvases for pixels), so
// the history (history.js) keeps earlier states by keeping their objects.
import { IDENTITY, multiply, invert, applyMatrix } from './geometry.js';

/** The canvas blend modes a layer can use (globalCompositeOperation). */
export const BLEND_MODES = Object.freeze(['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']);
export const SHAPES = Object.freeze(['rectangle', 'ellipse', 'line', 'arrow']);
export const TEXT_ALIGNS = Object.freeze(['left', 'center', 'right']);
export const FONTS = Object.freeze(['system-ui, sans-serif', 'Georgia, serif', 'ui-monospace, monospace', 'Impact, sans-serif', '"Comic Sans MS", cursive', '"Brush Script MT", cursive']);

let lastId = 0;
export const newLayerId = () => `layer${Date.now().toString(36)}${(++lastId).toString(36)}`;

const base = (kind, name) => ({ id: newLayerId(), kind, name, visible: true, opacity: 1, blend: 'source-over' });
export const rasterLayer = (canvas, name) => ({ ...base('raster', name), canvas });
export function textLayer(options, name) {
  return {
    ...base('text', name), text: '', font: FONTS[0], size: 48, weight: 700, italic: false, color: '#ffffff', strokeColor: '#000000', strokeWidth: 0,
    shadow: false, align: 'left', x: 0, y: 0, matrix: [...IDENTITY], ...options,
  };
}
export function shapeLayer(options, name) {
  return { ...base('shape', name), shape: 'rectangle', x1: 0, y1: 0, x2: 0, y2: 0, stroke: '#ffffff', strokeWidth: 4, fill: '', matrix: [...IDENTITY], ...options };
}
export const isVector = (layer) => layer.kind === 'text' || layer.kind === 'shape';

export const textFont = (layer) => `${layer.italic ? 'italic ' : ''}${layer.weight} ${layer.size}px ${layer.font}`;
export const textLines = (text) => String(text).split(/\r?\n/);
export const lineHeight = (layer) => layer.size * 1.25;

/** A text layer's box before its matrix: { x, y, width, height }. `measure(font, line)`: a line's width. */
export function textBounds(layer, measure) {
  const lines = textLines(layer.text);
  const width = Math.max(1, ...lines.map((line) => measure(textFont(layer), line)));
  const height = lineHeight(layer) * lines.length;
  const x = layer.align === 'center' ? layer.x - width / 2 : layer.align === 'right' ? layer.x - width : layer.x;
  return { x, y: layer.y, width, height };
}
/** A shape layer's box before its matrix, its line's thickness included. */
export function shapeBounds(layer) {
  const pad = layer.strokeWidth / 2 + (layer.shape === 'arrow' ? arrowHead(layer) / 2 : 0);
  const x = Math.min(layer.x1, layer.x2) - pad, y = Math.min(layer.y1, layer.y2) - pad;
  return { x, y, width: Math.abs(layer.x2 - layer.x1) + pad * 2, height: Math.abs(layer.y2 - layer.y1) + pad * 2 };
}
const arrowHead = (layer) => Math.max(10, layer.strokeWidth * 4);

/** The layer's box (text, shape) in picture coordinates: its four corners after its matrix. */
export function layerCorners(layer, measure) {
  const box = layer.kind === 'text' ? textBounds(layer, measure) : shapeBounds(layer);
  return [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]].map(([x, y]) => applyMatrix(layer.matrix, x, y));
}
/** True when a picture point is on a text or shape layer's box. */
export function layerContains(layer, point, measure) {
  if (!isVector(layer)) return false;
  const local = applyMatrix(invert(layer.matrix), point.x, point.y);
  const box = layer.kind === 'text' ? textBounds(layer, measure) : shapeBounds(layer);
  const slack = 4;
  return local.x >= box.x - slack && local.x <= box.x + box.width + slack && local.y >= box.y - slack && local.y <= box.y + box.height + slack;
}

function drawText(context, layer) {
  context.font = textFont(layer);
  context.textAlign = layer.align;
  context.textBaseline = 'top';
  const lines = textLines(layer.text), height = lineHeight(layer);
  if (layer.shadow) {
    context.shadowColor = 'rgba(0, 0, 0, .55)';
    context.shadowBlur = layer.size * 0.18;
    context.shadowOffsetX = layer.size * 0.05;
    context.shadowOffsetY = layer.size * 0.07;
  }
  if (layer.strokeWidth > 0) {
    context.lineJoin = 'round';
    context.lineWidth = layer.strokeWidth * 2;
    context.strokeStyle = layer.strokeColor;
    lines.forEach((line, index) => context.strokeText(line, layer.x, layer.y + index * height));
    context.shadowColor = 'transparent';
  }
  context.fillStyle = layer.color;
  lines.forEach((line, index) => context.fillText(line, layer.x, layer.y + index * height));
}

function drawShape(context, layer) {
  const { x1, y1, x2, y2 } = layer;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.lineWidth = layer.strokeWidth;
  context.strokeStyle = layer.stroke;
  context.fillStyle = layer.fill || layer.stroke;
  context.beginPath();
  if (layer.shape === 'rectangle') context.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  else if (layer.shape === 'ellipse') context.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
  else {
    const angle = Math.atan2(y2 - y1, x2 - x1), head = arrowHead(layer);
    const endX = layer.shape === 'arrow' ? x2 - Math.cos(angle) * head * 0.6 : x2, endY = layer.shape === 'arrow' ? y2 - Math.sin(angle) * head * 0.6 : y2;
    context.moveTo(x1, y1);
    context.lineTo(endX, endY);
    if (layer.strokeWidth > 0) context.stroke();
    if (layer.shape === 'arrow') {
      context.beginPath();
      context.moveTo(x2, y2);
      context.lineTo(x2 - Math.cos(angle - 0.45) * head, y2 - Math.sin(angle - 0.45) * head);
      context.lineTo(x2 - Math.cos(angle + 0.45) * head, y2 - Math.sin(angle + 0.45) * head);
      context.closePath();
      context.fillStyle = layer.stroke;
      context.fill();
    }
    return;
  }
  if (layer.fill) context.fill();
  if (layer.strokeWidth > 0) context.stroke();
}

/**
 * One layer drawn on a context as it is (no opacity or blend: compositeLayers adds those). `source`: its pixels instead (a
 * preview), stretched over the layer's (a smaller preview shows at the layer's size).
 */
export function drawLayer(context, layer, source = null) {
  if (layer.kind === 'raster') {
    if (source) context.drawImage(source, 0, 0, layer.canvas.width, layer.canvas.height);
    else context.drawImage(layer.canvas, 0, 0);
    return;
  }
  context.save();
  context.transform(...layer.matrix);
  if (layer.kind === 'text') drawText(context, layer);
  else drawShape(context, layer);
  context.restore();
}

/**
 * The layers on a context, bottom first, each with its opacity and blend mode; hidden ones left out. `sources`: a Map of
 * layer id → pixels drawn instead of the layer's (the adjustments' live preview, a stroke being painted).
 */
export function compositeLayers(context, layers, { width, height, sources = new Map(), skip = null } = {}) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, width, height);
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0 || layer.id === skip) continue;
    context.globalAlpha = layer.opacity;
    context.globalCompositeOperation = layer.blend;
    drawLayer(context, layer, sources.get(layer.id) || null);
  }
  context.restore();
}

/** A copy of a canvas (`createCanvas(width, height)` makes a new one). */
export function copyCanvas(canvas, createCanvas) {
  const copy = createCanvas(canvas.width, canvas.height);
  copy.getContext('2d').drawImage(canvas, 0, 0);
  return copy;
}

/** A layer as pixels: a raster layer of the picture's size, with the same id, name, opacity and blend. */
export function rasterise(layer, createCanvas, width, height) {
  if (layer.kind === 'raster') return layer;
  const canvas = createCanvas(width, height);
  drawLayer(canvas.getContext('2d'), layer);
  return { id: layer.id, kind: 'raster', name: layer.name, visible: layer.visible, opacity: layer.opacity, blend: layer.blend, canvas };
}

/** The layer at `index` drawn onto the one below it: → the new list (one layer fewer). */
export function mergeDown(layers, index, createCanvas, width, height) {
  if (index <= 0 || index >= layers.length) return layers;
  const upper = layers[index], lower = layers[index - 1];
  const canvas = createCanvas(width, height), context = canvas.getContext('2d');
  drawLayer(context, lower);
  context.globalAlpha = upper.opacity;
  context.globalCompositeOperation = upper.blend;
  if (upper.visible) drawLayer(context, upper);
  const merged = { id: lower.id, kind: 'raster', name: lower.name, visible: lower.visible, opacity: lower.opacity, blend: lower.blend, canvas };
  return [...layers.slice(0, index - 1), merged, ...layers.slice(index + 1)];
}

/** All the layers as one raster layer (the picture as it looks). */
export function flatten(layers, createCanvas, width, height, name) {
  const canvas = createCanvas(width, height);
  compositeLayers(canvas.getContext('2d'), layers, { width, height });
  return [{ ...rasterLayer(canvas, name), id: layers[0] ? layers[0].id : newLayerId() }];
}

/** The layer at `from` moved to `to` (indexes, bottom first). */
export function moveLayer(layers, from, to) {
  if (from === to || from < 0 || to < 0 || from >= layers.length || to >= layers.length) return layers;
  const list = [...layers];
  const [layer] = list.splice(from, 1);
  list.splice(to, 0, layer);
  return list;
}

/**
 * A whole-picture change ({ width, height, matrix }: geometry.js) on every layer: pixels redrawn through the matrix on new
 * canvases (smoothly), texts and shapes keep being editable, the matrix added to theirs.
 */
export function transformLayers(layers, change, createCanvas, smoothing = true) {
  return layers.map((layer) => {
    if (isVector(layer)) return { ...layer, matrix: multiply(change.matrix, layer.matrix) };
    const canvas = createCanvas(change.width, change.height), context = canvas.getContext('2d');
    context.imageSmoothingEnabled = smoothing;
    context.imageSmoothingQuality = 'high';
    context.setTransform(...change.matrix);
    context.drawImage(layer.canvas, 0, 0);
    return { ...layer, canvas };
  });
}

/** Bytes the canvases of `layers` hold that `previous` didn't (what one history step costs). */
export function addedBytes(layers, previous = []) {
  const known = new Set(previous.filter((layer) => layer.canvas).map((layer) => layer.canvas));
  return layers.reduce((sum, layer) => sum + (layer.canvas && !known.has(layer.canvas) ? layer.canvas.width * layer.canvas.height * 4 : 0), 0);
}
