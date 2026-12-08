import { describe, it, expect } from 'vitest';
import {
  aspectRatio, straightenSize, resizedDimensions, anchorOffset, fitView, zoomAt, steppedZoom, toPicture, multiply, applyMatrix, invert,
  rotation, quarterTurn, flip, cropTo, canvasTo, straighten, rectangleBetween, constrainedEnd, snappedAngle, fitsCanvas, SIDE_MAX, ZOOM_MAX,
} from '../../../utils/photo-editor/geometry.js';

// Whether a width × height rectangle, centred and upright in the picture turned by `degrees`, shows only the picture.
function insideTurned(pictureWidth, pictureHeight, degrees, width, height) {
  const turnBack = rotation(-degrees);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([x, y]) => {
    const point = applyMatrix(turnBack, x * width / 2, y * height / 2);
    return Math.abs(point.x) <= pictureWidth / 2 + 1e-6 && Math.abs(point.y) <= pictureHeight / 2 + 1e-6;
  });
}

describe('crop aspects', () => {
  it('reads a ratio, turned for portrait; free has none and the original keeps the picture’s', () => {
    expect(aspectRatio('16:9', 800, 600)).toBeCloseTo(16 / 9);
    expect(aspectRatio('16:9', 800, 600, true)).toBeCloseTo(9 / 16);
    expect(aspectRatio('1:1', 800, 600, true)).toBe(1);
    expect(aspectRatio('free', 800, 600)).toBe(0);
    expect(aspectRatio('original', 800, 600)).toBeCloseTo(4 / 3);
    expect(aspectRatio('original', 800, 600, true)).toBeCloseTo(4 / 3);
  });
  it('holds a drag to the ratio from its start corner, in the direction dragged', () => {
    expect(constrainedEnd({ x: 10, y: 10 }, { x: 110, y: 20 }, 2)).toEqual({ x: 110, y: 60 });
    expect(constrainedEnd({ x: 100, y: 100 }, { x: 90, y: 40 }, 1)).toEqual({ x: 40, y: 40 });
    expect(constrainedEnd({ x: 0, y: 0 }, { x: 7, y: 3 }, 0)).toEqual({ x: 7, y: 3 });
  });
  it('makes a rectangle from two corners in any order, kept inside the picture', () => {
    expect(rectangleBetween({ x: 50.4, y: 80 }, { x: 10, y: 20.6 }, 100, 100)).toEqual({ x: 10, y: 21, width: 40, height: 59 });
    expect(rectangleBetween({ x: -20, y: -5 }, { x: 300, y: 50 }, 200, 100)).toEqual({ x: 0, y: 0, width: 200, height: 50 });
  });
  it('crops by moving the picture so the rectangle’s corner is the new origin', () => {
    const change = cropTo({ x: 30, y: 40, width: 100.2, height: 50.6 });
    expect([change.width, change.height]).toEqual([100, 51]);
    expect(applyMatrix(change.matrix, 30, 40)).toEqual({ x: 0, y: 0 });
  });
});

describe('straightening', () => {
  it('keeps the whole picture when it isn’t turned or is turned upside down', () => {
    expect(straightenSize(400, 300, 0)).toEqual({ width: 400, height: 300 });
    expect(straightenSize(400, 300, 180)).toEqual({ width: 400, height: 300 });
  });
  it('keeps the inner square of a square turned by 45°', () => {
    expect(straightenSize(100, 100, 45)).toEqual({ width: 70, height: 70 });
  });
  it('finds a rectangle that shows only the picture, and no larger one does', () => {
    for (const [width, height] of [[1200, 800], [800, 1200], [1000, 1000], [3000, 400]]) {
      for (const degrees of [0.5, -3, 7.25, 15, -30, 44]) {
        const size = straightenSize(width, height, degrees);
        expect(insideTurned(width, height, degrees, size.width, size.height), `${width}×${height} at ${degrees}°`).toBe(true);
        expect(insideTurned(width, height, degrees, size.width + 3, size.height + 3), `${width}×${height} at ${degrees}° (larger)`).toBe(false);
      }
    }
  });
  it('turns about the centre: the picture’s centre lands on the new one', () => {
    const change = straighten(1000, 600, 12);
    const centre = applyMatrix(change.matrix, 500, 300);
    expect(centre.x).toBeCloseTo(change.width / 2);
    expect(centre.y).toBeCloseTo(change.height / 2);
  });
});

describe('resizing and the canvas size', () => {
  it('keeps the proportions from the side typed, or takes both as typed', () => {
    expect(resizedDimensions(400, 300, { width: 200, height: 999 }, 'width', true)).toEqual({ width: 200, height: 150 });
    expect(resizedDimensions(400, 300, { width: 999, height: 600 }, 'height', true)).toEqual({ width: 800, height: 600 });
    expect(resizedDimensions(400, 300, { width: 123, height: 45 }, 'width', false)).toEqual({ width: 123, height: 45 });
  });
  it('keeps each side between 1 and the largest the browser draws', () => {
    expect(resizedDimensions(400, 300, { width: 0, height: -5 }, 'width', false)).toEqual({ width: 1, height: 1 });
    expect(resizedDimensions(100, 10, { width: 1, height: 1 }, 'width', true)).toEqual({ width: 1, height: 1 });
    expect(resizedDimensions(10, 100, { width: SIDE_MAX * 2, height: 1 }, 'width', true).width).toBe(SIDE_MAX);
    expect(fitsCanvas(SIDE_MAX, SIDE_MAX)).toBe(false);
    expect(fitsCanvas(4000, 3000)).toBe(true);
    expect(fitsCanvas(0, 10)).toBe(false);
  });
  it('places the old picture by its anchor, growing or shrinking', () => {
    expect(anchorOffset('nw', 100, 100, 300, 200)).toEqual({ x: 0, y: 0 });
    expect(anchorOffset('centre', 100, 100, 300, 200)).toEqual({ x: 100, y: 50 });
    expect(anchorOffset('se', 100, 100, 300, 200)).toEqual({ x: 200, y: 100 });
    expect(anchorOffset('n', 100, 100, 300, 200)).toEqual({ x: 100, y: 0 });
    expect(anchorOffset('w', 100, 100, 300, 200)).toEqual({ x: 0, y: 50 });
    expect(anchorOffset('se', 300, 200, 100, 100)).toEqual({ x: -200, y: -100 });
    expect(applyMatrix(canvasTo(100, 100, 300, 200, 'e').matrix, 0, 0)).toEqual({ x: 200, y: 50 });
  });
});

describe('turning and flipping', () => {
  it('turns a quarter either way, the sides swapping and the corners landing inside', () => {
    const clockwise = quarterTurn(400, 300, true);
    expect([clockwise.width, clockwise.height]).toEqual([300, 400]);
    expect(applyMatrix(clockwise.matrix, 0, 0)).toEqual({ x: 300, y: 0 });
    expect(applyMatrix(clockwise.matrix, 400, 300)).toEqual({ x: 0, y: 400 });
    const back = quarterTurn(300, 400, false);
    const point = applyMatrix(multiply(back.matrix, clockwise.matrix), 25, 75);
    expect(point.x).toBeCloseTo(25);
    expect(point.y).toBeCloseTo(75);
  });
  it('flips across the middle', () => {
    expect(applyMatrix(flip(400, 300, true).matrix, 10, 20)).toEqual({ x: 390, y: 20 });
    expect(applyMatrix(flip(400, 300, false).matrix, 10, 20)).toEqual({ x: 10, y: 280 });
  });
  it('inverts a matrix', () => {
    const matrix = multiply(rotation(30), [2, 0, 0, 3, 40, -7]);
    const point = applyMatrix(multiply(invert(matrix), matrix), 12, 34);
    expect(point.x).toBeCloseTo(12);
    expect(point.y).toBeCloseTo(34);
  });
  it('snaps a line to the nearest 45°', () => {
    const end = snappedAngle({ x: 0, y: 0 }, { x: 100, y: 8 });
    expect(end.x).toBeCloseTo(Math.hypot(100, 8));
    expect(end.y).toBeCloseTo(0);
    const diagonal = snappedAngle({ x: 0, y: 0 }, { x: 50, y: 45 });
    expect(diagonal.x).toBeCloseTo(diagonal.y);
  });
});

describe('zoom', () => {
  it('fits the picture in the area, centred, never past 100%', () => {
    expect(fitView(2000, 1000, 1064, 564)).toEqual({ zoom: 0.5, x: 32, y: 32 });
    expect(fitView(100, 50, 800, 600).zoom).toBe(1);
  });
  it('keeps the point under the pointer where it is', () => {
    const view = { zoom: 0.5, x: 40, y: 30 }, pointer = { x: 300, y: 200 };
    const next = zoomAt(view, 2, pointer);
    expect(next.zoom).toBe(2);
    const before = toPicture(view, pointer.x, pointer.y), after = toPicture(next, pointer.x, pointer.y);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(view, 1000, pointer).zoom).toBe(ZOOM_MAX);
  });
  it('steps through the zoom levels', () => {
    expect(steppedZoom(1, 1)).toBe(1.5);
    expect(steppedZoom(1, -1)).toBe(0.667);
    expect(steppedZoom(0.7, 1)).toBe(1);
    expect(steppedZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
  });
});
