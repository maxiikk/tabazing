// utils/drawing-geometry.js: the boxes of drawn objects, moving and resizing them, what is under the pointer, the paths
// strokes are drawn with, and snapping on proximity (edges, centre lines, the nine anchor points, centre lines of the
// window, equal spacing) with its guides.
import { describe, it, expect } from 'vitest';
import { drawingGeometry } from '../../utils/drawing-geometry.js';

const geometry = drawingGeometry();
const { boundsOf, union, anchorPoints, moved, resized, resizeBox, hit, topAt, inMarquee, polylinePath, smoothPath, outlinePath, simplify, arrowHead, dashArray, snapMove, snapResize } = geometry;
const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });
const rect = (more) => ({ kind: 'rect', x: 100, y: 100, width: 200, height: 100, strokeWidth: 4, fill: '', ...more });
const stroke = (points, more) => ({ kind: 'pen', points, strokeWidth: 4, ...more });

describe('boxes', () => {
  it('a stroke’s box is around its points; a shape’s is its own; a union is around them all', () => {
    expect(boundsOf(stroke([10, 50, 40, 20, 30, 90]))).toEqual(box(10, 20, 30, 70));
    expect(boundsOf(rect())).toEqual(box(100, 100, 200, 100));
    expect(boundsOf(stroke([]))).toEqual(box(0, 0, 0, 0));
    expect(union([box(0, 0, 10, 10), box(50, -5, 10, 10)])).toEqual(box(0, -5, 60, 15));
    expect(union([])).toBeNull();
  });

  it('the nine anchor points: corners, the middle of each side, the centre', () => {
    expect(anchorPoints(box(0, 0, 100, 50))).toEqual([
      { x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 },
      { x: 0, y: 25 }, { x: 50, y: 25 }, { x: 100, y: 25 },
      { x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 },
    ]);
  });
});

describe('moving and resizing', () => {
  it('moves points or a box, as a new object (unchanged when not moved)', () => {
    const line = stroke([0, 0, 10, 10]);
    expect(moved(line, 5, -2).points).toEqual([5, -2, 15, 8]);
    expect(line.points).toEqual([0, 0, 10, 10]);
    expect(moved(rect(), 1.5, 2)).toMatchObject({ x: 101.5, y: 102 });
    expect(moved(line, 0, 0)).toBe(line);
  });

  it('stretches points from one box to another; a text’s letters grow with its height', () => {
    const line = stroke([0, 0, 100, 50]);
    expect(resized(line, box(0, 0, 100, 50), box(10, 10, 200, 25)).points).toEqual([10, 10, 210, 35]);
    expect(resized(stroke([0, 5, 100, 5]), box(0, 5, 100, 0), box(0, 0, 50, 10)).points).toEqual([0, 5, 50, 5]); // (a flat line stays on its middle)
    const text = { kind: 'text', x: 0, y: 0, width: 100, height: 20, fontSize: 16 };
    expect(resized(text, box(0, 0, 100, 20), box(5, 5, 200, 40))).toMatchObject({ x: 5, y: 5, width: 200, height: 40, fontSize: 32 });
  });

  it('a handle moves its side or corner, the one across stays; never smaller than the minimum, never turned inside out', () => {
    const of = box(100, 100, 200, 100);
    expect(resizeBox(of, 'se', 50, 20)).toEqual(box(100, 100, 250, 120));
    expect(resizeBox(of, 'nw', 50, 20)).toEqual(box(150, 120, 150, 80));
    expect(resizeBox(of, 'e', 30, 99)).toEqual(box(100, 100, 230, 100));
    expect(resizeBox(of, 'n', 0, 500)).toEqual(box(100, 196, 200, 4));
    expect(resizeBox(of, 'w', 999, 0, { minimum: 10 })).toEqual(box(290, 100, 10, 100));
  });

  it('keeping its aspect: a corner follows the larger change; a side grows it from its middle', () => {
    const of = box(0, 0, 200, 100);
    expect(resizeBox(of, 'se', 200, 10, { keepAspect: true })).toEqual(box(0, 0, 400, 200));
    expect(resizeBox(of, 'nw', -10, -100, { keepAspect: true })).toEqual(box(-200, -100, 400, 200));
    expect(resizeBox(of, 'e', 100, 0, { keepAspect: true })).toEqual(box(0, -25, 300, 150));
    expect(resizeBox(of, 's', 0, 100, { keepAspect: true })).toEqual(box(-100, 0, 400, 200));
  });
});

describe('what is under the pointer', () => {
  it('a stroke: near its line (half its width and a little more)', () => {
    const line = stroke([0, 0, 100, 0], { strokeWidth: 10 });
    expect(hit(line, 50, 8)).toBe(true);
    expect(hit(line, 50, 10)).toBe(false);
    expect(hit(line, 104, 0)).toBe(true);
    expect(hit(stroke([5, 5]), 7, 7)).toBe(true); // (a dot)
  });

  it('a shape: on its outline, or anywhere in it when it is filled; a text or an image: anywhere in its box', () => {
    expect(hit(rect(), 200, 150)).toBe(false);
    expect(hit(rect(), 101, 150)).toBe(true);
    expect(hit(rect({ fill: '#ff0000' }), 200, 150)).toBe(true);
    const ellipse = { kind: 'ellipse', x: 0, y: 0, width: 200, height: 100, strokeWidth: 2, fill: '' };
    expect(hit(ellipse, 100, 50)).toBe(false);
    expect(hit(ellipse, 0, 50)).toBe(true);
    expect(hit(ellipse, 5, 5)).toBe(false); // (the corner of its box is outside it)
    expect(hit({ ...ellipse, fill: '#000' }, 100, 50)).toBe(true);
    expect(hit({ kind: 'image', x: 0, y: 0, width: 50, height: 50 }, 25, 25)).toBe(true);
    expect(hit({ kind: 'text', x: 0, y: 0, width: 50, height: 20 }, 25, 40)).toBe(false);
  });

  it('the top one wins; a marquee takes what it touches, a stroke only where it is drawn', () => {
    const bottom = rect({ id: 'a', fill: '#000' }), top = rect({ id: 'b', fill: '#fff', x: 150 });
    expect(topAt([bottom, top], 200, 150).id).toBe('b');
    expect(topAt([bottom, top], 120, 150).id).toBe('a');
    expect(topAt([bottom, top], 900, 900)).toBeNull();
    const diagonal = stroke([0, 0, 100, 100], { id: 'd' });
    expect(inMarquee([diagonal], box(80, 0, 20, 20))).toEqual([]); // (its box, not its line)
    expect(inMarquee([diagonal], box(40, 40, 20, 20))).toEqual([diagonal]);
    expect(inMarquee([bottom, diagonal], box(250, 180, 100, 100))).toEqual([bottom]);
  });
});

describe('strokes', () => {
  it('a straight path, a smooth one through every point, a dot for one point', () => {
    expect(polylinePath([0, 0, 10, 5, 20, 0])).toBe('M0 0L10 5L20 0');
    expect(polylinePath([3, 4])).toBe('M3 4l0.01 0');
    const smooth = smoothPath([0, 0, 10, 10, 20, 0, 30, 10]);
    expect(smooth.startsWith('M0 0C')).toBe(true);
    expect(smooth.match(/C/g)).toHaveLength(3);
    expect(smooth.endsWith(' 30 10')).toBe(true);
    expect(smoothPath([0, 0, 10, 10])).toBe('M0 0L10 10');
  });

  it('a pressure stroke is a closed shape, wider where pressed harder; one point is a round dot', () => {
    const points = [0, 0, 20, 0, 40, 0, 60, 0, 80, 0];
    const thin = outlinePath(points, [0.1, 0.1, 0.1, 0.1, 0.1], 8), thick = outlinePath(points, [1, 1, 1, 1, 1], 8);
    const height = (d) => { const ys = [...d.matchAll(/[MLQA][^MLQAZ]*/g)].flatMap((part) => part[0].slice(1).trim().split(/[\s,]+/).map(Number).filter((_, i, all) => part[0][0] !== 'A' ? i % 2 === 1 : i === all.length - 1)); return Math.max(...ys) - Math.min(...ys); };
    expect(thin.endsWith('Z')).toBe(true);
    expect(height(thick)).toBeGreaterThan(height(thin) * 2);
    expect(outlinePath([5, 5], [0.5], 6)).toMatch(/^M2 5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z$/);
    expect(outlinePath([], [], 6)).toBe('');
  });

  it('keeps only the points that shape the stroke', () => {
    expect(simplify([0, 0, 1, 0.1, 2, 0, 3, 0.1, 4, 0])).toEqual([0, 4]);
    expect(simplify([0, 0, 5, 5, 10, 0])).toEqual([0, 1, 2]);
    expect(simplify([0, 0])).toEqual([0]);
  });

  it('an arrow’s head points along its line, the line stopping inside it; dashes follow the width', () => {
    const { points, end } = arrowHead(0, 0, 100, 0, 4);
    expect(points.slice(0, 2)).toEqual([100, 0]);
    expect(points[2]).toBeLessThan(100);
    expect(points[3]).toBeCloseTo(-points[5]);
    expect(end[0]).toBeGreaterThan(points[2]);
    expect(end[0]).toBeLessThan(100);
    expect(dashArray('solid', 4)).toBe('');
    expect(dashArray('dashed', 4)).toBe('12 8.8');
    expect(dashArray('dotted', 4)).toBe('0 8');
  });
});

describe('snapping', () => {
  const other = box(100, 100, 200, 100); // (centre 200, 150)

  it('nothing close: nothing moves, no guides', () => {
    expect(snapMove(box(500, 500, 50, 50), [other])).toEqual({ dx: 0, dy: 0, guides: [], markers: [] });
  });

  it('an edge within 6 px snaps to another’s edge, with a guide from one box to the far end of the other', () => {
    const result = snapMove(box(304, 400, 50, 50), [other]); // (its left near the other's right)
    expect(result.dx).toBe(-4);
    expect(result.dy).toBe(0);
    expect(result.guides).toEqual([{ x1: 300, y1: 100, x2: 300, y2: 450, kind: 'align' }]);
    expect(snapMove(box(307, 400, 50, 50), [other]).dx).toBe(0); // (7 px: too far)
  });

  it('centre lines snap to centre lines (top centre to bottom centre, centre to centre…), and the meeting points show', () => {
    const result = snapMove(box(173, 203, 50, 40), [other]); // (its centre 198, its top 3 px under the other's bottom)
    expect(result).toMatchObject({ dx: 2, dy: -3 });
    expect(result.markers).toContainEqual({ x: 200, y: 200 }); // (its top centre on the other's bottom centre)
    expect(result.guides.map((guide) => guide.kind)).toEqual(['align', 'align']);
    const centred = snapMove(box(152, 128, 100, 40), [other]);
    expect(centred).toMatchObject({ dx: -2, dy: 2 });
    expect(centred.markers).toContainEqual({ x: 200, y: 150 });
  });

  it('the closest line wins, on each axis apart', () => {
    expect(snapMove(box(95, 600, 50, 30), [other]).dx).toBe(5);
    expect(snapMove(box(97, 600, 196, 30), [other]).dx).toBe(3); // (its left 3 px off, its centre 5)
    expect(snapMove(box(0, 98, 10, 10), [other, box(0, 300, 10, 10)]).dy).toBe(2);
  });

  it('the window’s centre lines, with a guide across it', () => {
    const lines = { x: [{ value: 500, from: 0, to: 800 }], y: [{ value: 400, from: 0, to: 1000 }] };
    const result = snapMove(box(452, 600, 100, 50), [], { lines });
    expect(result.dx).toBe(-2);
    expect(result.guides).toEqual([{ x1: 500, y1: 0, x2: 500, y2: 800, kind: 'center' }]);
  });

  it('equal spacing between two others side by side, with its two gaps shown', () => {
    const left = box(0, 0, 100, 100), right = box(400, 0, 100, 100);
    const result = snapMove(box(204, 20, 100, 60), [left, right]); // (even: 200)
    expect(result.dx).toBe(-4);
    expect(result.guides.filter((guide) => guide.kind === 'spacing')).toEqual([{ x1: 100, y1: 50, x2: 200, y2: 50, kind: 'spacing' }, { x1: 300, y1: 50, x2: 400, y2: 50, kind: 'spacing' }]);
  });

  it('a threshold of its own; none at all when it is 0', () => {
    expect(snapMove(box(310, 400, 50, 50), [other], { threshold: 12 }).dx).toBe(-10);
    expect(snapMove(box(301, 400, 50, 50), [other], { threshold: 0 }).dx).toBe(0);
  });

  it('resizing: only the sides that move snap', () => {
    expect(snapResize(box(400, 103, 100, 50), 'w', [other]).box).toEqual(box(400, 103, 100, 50)); // (nothing near its left)
    const near = snapResize(box(304, 103, 100, 50), 'w', [other]); // (its left near the other's right; its top, near its top, doesn't move)
    expect(near.box).toEqual(box(300, 103, 104, 50));
    expect(near.guides).toEqual([{ x1: 300, y1: 100, x2: 300, y2: 200, kind: 'align' }]);
    expect(snapResize(box(304, 103, 100, 50), 'se', [other]).box).toEqual(box(304, 103, 100, 47)); // (its right: nothing near; its bottom: the other's centre line)
    expect(snapResize(box(0, 0, 97, 197), 'se', [other]).box).toEqual(box(0, 0, 100, 200));
  });

  it('resizing keeping its aspect: the closer side snaps, the other follows', () => {
    const result = snapResize(box(0, 0, 98, 49), 'se', [other], { keepAspect: true }); // (right 2 px off; bottom 51 px off)
    expect(result.box).toEqual(box(0, 0, 100, 50));
  });
});
