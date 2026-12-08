import { describe, it, expect } from 'vitest';
import {
  rasterLayer, textLayer, shapeLayer, isVector, textFont, textBounds, shapeBounds, layerCorners, layerContains, compositeLayers, rasterise,
  mergeDown, flatten, moveLayer, transformLayers, addedBytes,
} from '../../../utils/photo-editor/layers.js';
import { quarterTurn, translation } from '../../../utils/photo-editor/geometry.js';

// A 2D context that writes down what is drawn, with the alpha and blend mode at the time.
function recordingContext() {
  const calls = [];
  const context = {
    calls, globalAlpha: 1, globalCompositeOperation: 'source-over',
    drawImage(source) { calls.push({ draw: source.label, alpha: context.globalAlpha, blend: context.globalCompositeOperation }); },
    fillText(text) { calls.push({ text, alpha: context.globalAlpha, blend: context.globalCompositeOperation }); },
    setTransform(...matrix) { calls.push({ setTransform: matrix }); },
    transform(...matrix) { calls.push({ transform: matrix }); },
  };
  return new Proxy(context, { get: (target, name) => (name in target ? target[name] : () => {}) });
}
const createCanvas = (width, height) => {
  const context = recordingContext();
  return { width, height, label: `new ${width}×${height}`, context, getContext: () => context };
};
const picture = (label, width = 10, height = 10) => ({ width, height, label });
const measure = (font, line) => line.length * 10;

describe('layers', () => {
  it('tell texts and shapes from pixels', () => {
    expect(isVector(textLayer({}, 'Text'))).toBe(true);
    expect(isVector(shapeLayer({}, 'Shape'))).toBe(true);
    expect(isVector(rasterLayer(picture('a'), 'Pixels'))).toBe(false);
    expect(textLayer({}, 'a').id).not.toBe(textLayer({}, 'b').id);
  });
  it('measure a text’s box by its lines and alignment', () => {
    const layer = textLayer({ text: 'ab\nabcd', size: 20, x: 100, y: 50, align: 'center', italic: true, weight: 400 }, 'Text');
    expect(textFont(layer)).toBe('italic 400 20px system-ui, sans-serif');
    expect(textBounds(layer, measure)).toEqual({ x: 80, y: 50, width: 40, height: 50 });
    expect(textBounds({ ...layer, align: 'right' }, measure).x).toBe(60);
  });
  it('measure a shape’s box with its line’s thickness and an arrow’s head', () => {
    expect(shapeBounds(shapeLayer({ x1: 50, y1: 40, x2: 10, y2: 20, strokeWidth: 4 }, 'Shape'))).toEqual({ x: 8, y: 18, width: 44, height: 24 });
    expect(shapeBounds(shapeLayer({ shape: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, strokeWidth: 4 }, 'Arrow')).height).toBe(4 + 16);
  });
  it('find a text or shape under a point after it was moved', () => {
    const layer = shapeLayer({ x1: 0, y1: 0, x2: 20, y2: 20, strokeWidth: 0, matrix: translation(100, 100) }, 'Shape');
    expect(layerContains(layer, { x: 110, y: 110 }, measure)).toBe(true);
    expect(layerContains(layer, { x: 10, y: 10 }, measure)).toBe(false);
    expect(layerContains(rasterLayer(picture('a'), 'Pixels'), { x: 1, y: 1 }, measure)).toBe(false);
    expect(layerCorners(layer, measure)[2]).toEqual({ x: 120, y: 120 });
  });
});

describe('compositing', () => {
  it('draws bottom first, each with its opacity and blend mode, leaving hidden, invisible and skipped layers out', () => {
    const layers = [
      rasterLayer(picture('bottom'), 'Bottom'),
      { ...rasterLayer(picture('hidden'), 'Hidden'), visible: false },
      { ...rasterLayer(picture('middle'), 'Middle'), opacity: 0.5, blend: 'multiply' },
      { ...rasterLayer(picture('clear'), 'Clear'), opacity: 0 },
      { ...textLayer({ text: 'Hi' }, 'Text'), blend: 'screen' },
      rasterLayer(picture('skipped'), 'Skipped'),
    ];
    const context = recordingContext();
    compositeLayers(context, layers, { width: 10, height: 10, skip: layers[5].id });
    const drawn = context.calls.filter((call) => call.draw || call.text);
    expect(drawn).toEqual([
      { draw: 'bottom', alpha: 1, blend: 'source-over' },
      { draw: 'middle', alpha: 0.5, blend: 'multiply' },
      { text: 'Hi', alpha: 1, blend: 'screen' },
    ]);
  });
  it('draws a preview in place of a layer’s pixels', () => {
    const layer = rasterLayer(picture('pixels'), 'Pixels');
    const context = recordingContext();
    compositeLayers(context, [layer], { width: 10, height: 10, sources: new Map([[layer.id, picture('preview')]]) });
    expect(context.calls.filter((call) => call.draw).map((call) => call.draw)).toEqual(['preview']);
  });
  it('flattens into one layer of the picture’s size, keeping the bottom layer’s id', () => {
    const layers = [rasterLayer(picture('a'), 'A'), rasterLayer(picture('b'), 'B')];
    const [flat] = flatten(layers, createCanvas, 30, 20, 'Picture');
    expect([flat.id, flat.name, flat.canvas.width, flat.canvas.height]).toEqual([layers[0].id, 'Picture', 30, 20]);
    expect(flat.canvas.context.calls.filter((call) => call.draw).map((call) => call.draw)).toEqual(['a', 'b']);
  });
});

describe('arranging layers', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((name) => rasterLayer(picture(name), name));
  it('moves a layer up or down, leaving the list given alone', () => {
    const layers = [a, b, c];
    expect(moveLayer(layers, 0, 2).map((layer) => layer.name)).toEqual(['b', 'c', 'a']);
    expect(moveLayer(layers, 2, 1).map((layer) => layer.name)).toEqual(['a', 'c', 'b']);
    expect(moveLayer(layers, 0, 3)).toBe(layers);
    expect(layers.map((layer) => layer.name)).toEqual(['a', 'b', 'c']);
  });
  it('merges a layer down into the one below, which keeps its id, name and place', () => {
    const upper = { ...b, opacity: 0.4, blend: 'overlay' };
    const merged = mergeDown([a, upper, c], 1, createCanvas, 10, 10);
    expect(merged.map((layer) => layer.name)).toEqual(['a', 'c']);
    expect(merged[0].id).toBe(a.id);
    expect(merged[0].canvas.context.calls.filter((call) => call.draw)).toEqual([
      { draw: 'a', alpha: 1, blend: 'source-over' },
      { draw: 'b', alpha: 0.4, blend: 'overlay' },
    ]);
    expect(mergeDown([a, b], 0, createCanvas, 10, 10)).toEqual([a, b]);
  });
  it('rasterises a text into pixels with the same id, name, opacity and blend', () => {
    const text = { ...textLayer({ text: 'Hi' }, 'Title'), opacity: 0.7, blend: 'screen' };
    const pixels = rasterise(text, createCanvas, 50, 40);
    expect(pixels).toMatchObject({ id: text.id, kind: 'raster', name: 'Title', opacity: 0.7, blend: 'screen' });
    expect([pixels.canvas.width, pixels.canvas.height]).toEqual([50, 40]);
    expect(rasterise(a, createCanvas, 50, 40)).toBe(a);
  });
  it('turns every layer with the picture: pixels redrawn, texts and shapes kept editable', () => {
    const text = textLayer({ text: 'Hi' }, 'Text');
    const [pixels, turnedText] = transformLayers([a, text], quarterTurn(10, 10, true), createCanvas);
    expect(pixels.canvas).not.toBe(a.canvas);
    expect(pixels.canvas.context.calls[0]).toEqual({ setTransform: [0, 1, -1, 0, 10, 0] });
    expect(turnedText.kind).toBe('text');
    expect(turnedText.matrix).toEqual([0, 1, -1, 0, 10, 0]);
  });
  it('counts only the canvases a step added', () => {
    const big = rasterLayer(picture('big', 100, 50), 'Big');
    expect(addedBytes([a, big])).toBe(10 * 10 * 4 + 100 * 50 * 4);
    expect(addedBytes([a, big], [a])).toBe(100 * 50 * 4);
    expect(addedBytes([a, textLayer({}, 'Text')], [a])).toBe(0);
  });
});
