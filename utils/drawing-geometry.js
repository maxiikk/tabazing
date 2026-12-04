// The geometry of drawings on a page (draw.js): the box of each kind of object, moving and resizing them, which one is under
// the pointer, the paths their strokes are drawn with (smoothed, with the pen's pressure), and snapping on proximity: a
// moving or resizing object's edges, centre lines and nine anchor points (corners, the middle of each side, the centre) to
// those of the other objects and to the window's and the page's centre lines, with the guides that show it.
//
// drawingGeometry() is what the page runs (injected by the background before draw.js): it refers to nothing outside itself.

/** The drawings' geometry, as the page runs it: `install` puts it at window.__tabazingDrawingGeometry for draw.js. */
export function drawingGeometry(install = false) {
  const POINT_KINDS = ['pen', 'marker', 'line', 'arrow']; // drawn through points: { points: [x0, y0, x1, y1, …] }
  const BOX_KINDS = ['rect', 'ellipse', 'text', 'image']; // in a box: { x, y, width, height }
  const SNAP_DISTANCE = 6; // pixels: closer than this, an edge, centre line or point snaps to another's
  const SAME = 0.5; // pixels: closer than this, two lines are one (a guide shows)
  const MINIMUM_SIZE = 4;
  const isPointKind = (kind) => POINT_KINDS.includes(kind);
  const round = (value) => Math.round(value * 100) / 100;
  const box = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

  // ---------------------------------------------------------------- boxes
  /** An object's box on the page: { left, top, right, bottom, width, height } (its stroke not counted). */
  function boundsOf(item) {
    if (isPointKind(item.kind)) {
      const points = item.points || [];
      if (points.length < 2) return box(0, 0, 0, 0);
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (let i = 0; i + 1 < points.length; i += 2) {
        if (points[i] < left) left = points[i];
        if (points[i] > right) right = points[i];
        if (points[i + 1] < top) top = points[i + 1];
        if (points[i + 1] > bottom) bottom = points[i + 1];
      }
      return box(left, top, right, bottom);
    }
    return box(item.x, item.y, item.x + item.width, item.y + item.height);
  }
  /** The box around these boxes (null for none). */
  function union(boxes) {
    if (!boxes.length) return null;
    return box(Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top)), Math.max(...boxes.map((b) => b.right)), Math.max(...boxes.map((b) => b.bottom)));
  }
  const intersects = (a, b) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
  const contains = (outer, inner) => inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
  /** The nine points of a box that snap: its corners, the middle of each side and its centre. */
  function anchorPoints(of) {
    const xs = [of.left, of.left + of.width / 2, of.right], ys = [of.top, of.top + of.height / 2, of.bottom];
    const out = [];
    for (const y of ys) for (const x of xs) out.push({ x, y });
    return out;
  }

  // ---------------------------------------------------------------- moving and resizing
  /** `item` moved by (dx, dy): a new object. */
  function moved(item, dx, dy) {
    if (!dx && !dy) return item;
    if (isPointKind(item.kind)) return { ...item, points: item.points.map((value, i) => round(value + (i % 2 ? dy : dx))) };
    return { ...item, x: round(item.x + dx), y: round(item.y + dy) };
  }
  /** `item`, whose box was `from`, stretched to fill `to` (a text's letters grow with its height): a new object. */
  function resized(item, from, to) {
    const scaleX = from.width ? to.width / from.width : 1, scaleY = from.height ? to.height / from.height : 1;
    if (isPointKind(item.kind)) {
      return {
        ...item,
        points: item.points.map((value, i) => (i % 2 ? round(to.top + (from.height ? (value - from.top) * scaleY : to.height / 2)) : round(to.left + (from.width ? (value - from.left) * scaleX : to.width / 2)))),
      };
    }
    const out = { ...item, x: round(to.left), y: round(to.top), width: round(Math.max(1, to.width)), height: round(Math.max(1, to.height)) };
    if (item.kind === 'text' && Number.isFinite(item.fontSize)) out.fontSize = Math.max(6, Math.min(400, round(item.fontSize * scaleY)));
    return out;
  }
  /**
   * `of` resized by dragging its `handle` ('n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw') by (dx, dy): the side or corner
   * across from it stays; never smaller than `minimum`; `keepAspect`: as wide for its height as it was (a side's handle
   * grows it from its middle).
   */
  function resizeBox(of, handle, dx, dy, { keepAspect = false, minimum = MINIMUM_SIZE } = {}) {
    let { left, top, right, bottom } = of;
    const west = handle.includes('w'), east = handle.includes('e'), north = handle.includes('n'), south = handle.includes('s');
    if (west) left = Math.min(left + dx, right - minimum);
    if (east) right = Math.max(right + dx, left + minimum);
    if (north) top = Math.min(top + dy, bottom - minimum);
    if (south) bottom = Math.max(bottom + dy, top + minimum);
    if (keepAspect && of.width > 0 && of.height > 0) {
      const ratio = of.width / of.height;
      let width = right - left, height = bottom - top;
      if ((west || east) && (north || south)) {
        if (width / of.width > height / of.height) height = width / ratio; else width = height * ratio;
        width = Math.max(width, minimum, minimum * ratio);
        height = width / ratio;
        if (west) left = right - width; else right = left + width;
        if (north) top = bottom - height; else bottom = top + height;
      } else if (west || east) {
        height = Math.max(width / ratio, minimum);
        width = height * ratio;
        if (west) left = right - width; else right = left + width;
        const middle = (of.top + of.bottom) / 2;
        top = middle - height / 2;
        bottom = middle + height / 2;
      } else {
        width = Math.max(height * ratio, minimum);
        height = width / ratio;
        if (north) top = bottom - height; else bottom = top + height;
        const middle = (of.left + of.right) / 2;
        left = middle - width / 2;
        right = middle + width / 2;
      }
    }
    return box(left, top, right, bottom);
  }

  // ---------------------------------------------------------------- what is under the pointer
  function distanceToSegment(x, y, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length)) : 0;
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
  }
  function distanceToPolyline(points, x, y) {
    if (points.length < 2) return Infinity;
    if (points.length < 4) return Math.hypot(x - points[0], y - points[1]);
    let best = Infinity;
    for (let i = 0; i + 3 < points.length; i += 2) best = Math.min(best, distanceToSegment(x, y, points[i], points[i + 1], points[i + 2], points[i + 3]));
    return best;
  }
  /** Whether (x, y) is on `item`: on its stroke (with `tolerance` pixels more), or in it when it is filled or a text or an image. */
  function hit(item, x, y, tolerance = 4) {
    const reach = (item.strokeWidth || 0) / 2 + tolerance;
    if (isPointKind(item.kind)) return distanceToPolyline(item.points || [], x, y) <= reach;
    const of = boundsOf(item);
    if (item.kind === 'text' || item.kind === 'image') return x >= of.left - tolerance && x <= of.right + tolerance && y >= of.top - tolerance && y <= of.bottom + tolerance;
    if (item.kind === 'ellipse') {
      const rx = of.width / 2, ry = of.height / 2, cx = of.left + rx, cy = of.top + ry;
      if (rx <= 0 || ry <= 0) return distanceToSegment(x, y, of.left, of.top, of.right, of.bottom) <= reach;
      const along = Math.hypot((x - cx) / rx, (y - cy) / ry);
      if (item.fill && along <= 1) return true;
      return Math.abs(along - 1) * Math.min(rx, ry) <= reach;
    }
    const inside = x >= of.left && x <= of.right && y >= of.top && y <= of.bottom;
    if (item.fill && inside) return true;
    const outline = [of.left, of.top, of.right, of.top, of.right, of.bottom, of.left, of.bottom, of.left, of.top];
    return distanceToPolyline(outline, x, y) <= reach;
  }
  /** The object on top at (x, y) among `items` (in their order on the page: the last one is on top), or null. */
  function topAt(items, x, y, tolerance = 4) {
    for (let i = items.length - 1; i >= 0; i--) if (hit(items[i], x, y, tolerance)) return items[i];
    return null;
  }
  // Whether the segment crosses the box (Liang–Barsky).
  function segmentCrosses(x1, y1, x2, y2, of) {
    let low = 0, high = 1;
    const dx = x2 - x1, dy = y2 - y1;
    for (const [p, q] of [[-dx, x1 - of.left], [dx, of.right - x1], [-dy, y1 - of.top], [dy, of.bottom - y1]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) { if (t > high) return false; if (t > low) low = t; } else { if (t < low) return false; if (t < high) high = t; }
    }
    return true;
  }
  /** The objects a box dragged over the page (a marquee) takes: those it touches (a stroke: where it is drawn, not its box). */
  function inMarquee(items, marquee) {
    return items.filter((item) => {
      const of = boundsOf(item);
      if (!intersects(of, marquee)) return false;
      if (!isPointKind(item.kind) || contains(marquee, of)) return true;
      const points = item.points;
      if (points.length < 4) return true;
      for (let i = 0; i + 3 < points.length; i += 2) if (segmentCrosses(points[i], points[i + 1], points[i + 2], points[i + 3], marquee)) return true;
      return false;
    });
  }

  // ---------------------------------------------------------------- strokes
  const number = (value) => String(Math.round(value * 100) / 100);
  /** A straight path through the points ("M x y L x y …"). */
  function polylinePath(points) {
    if (points.length < 2) return '';
    let d = 'M' + number(points[0]) + ' ' + number(points[1]);
    if (points.length < 4) return d + 'l0.01 0';
    for (let i = 2; i + 1 < points.length; i += 2) d += 'L' + number(points[i]) + ' ' + number(points[i + 1]);
    return d;
  }
  /** A smooth path through every point (Catmull–Rom, as cubic Béziers). */
  function smoothPath(points) {
    const count = points.length / 2;
    if (count < 3) return polylinePath(points);
    const at = (i) => { const k = Math.max(0, Math.min(count - 1, i)) * 2; return [points[k], points[k + 1]]; };
    let d = 'M' + number(points[0]) + ' ' + number(points[1]);
    for (let i = 0; i < count - 1; i++) {
      const [x0, y0] = at(i - 1), [x1, y1] = at(i), [x2, y2] = at(i + 1), [x3, y3] = at(i + 2);
      d += 'C' + number(x1 + (x2 - x0) / 6) + ' ' + number(y1 + (y2 - y0) / 6) + ' ' + number(x2 - (x3 - x1) / 6) + ' ' + number(y2 - (y3 - y1) / 6) + ' ' + number(x2) + ' ' + number(y2);
    }
    return d;
  }
  /**
   * The outline of a pen stroke whose width follows the pen's pressure (0–1 at each point; 0.5 is a mouse's): a shape to fill,
   * smoothed, with round ends. `width`: the stroke's width at half pressure.
   */
  function outlinePath(points, pressures, width) {
    const count = points.length / 2;
    if (count < 2) {
      const r = width / 2;
      return count ? `M${number(points[0] - r)} ${number(points[1])}a${number(r)} ${number(r)} 0 1 0 ${number(2 * r)} 0a${number(r)} ${number(r)} 0 1 0 ${number(-2 * r)} 0Z` : '';
    }
    // (each point's pressure eased with its neighbours', so the width swells and thins, never jumps)
    const radius = [];
    for (let i = 0; i < count; i++) {
      let sum = 0, weight = 0;
      for (let k = -2; k <= 2; k++) {
        const j = i + k;
        if (j < 0 || j >= count) continue;
        const pressure = pressures && Number.isFinite(pressures[j]) ? pressures[j] : 0.5;
        const w = 3 - Math.abs(k);
        sum += pressure * w;
        weight += w;
      }
      radius.push(Math.max(0.35, (width / 2) * (0.35 + 1.3 * (sum / weight))));
    }
    const left = [], right = [];
    for (let i = 0; i < count; i++) {
      const previous = Math.max(0, i - 1), next = Math.min(count - 1, i + 1);
      let nx = points[next * 2] - points[previous * 2], ny = points[next * 2 + 1] - points[previous * 2 + 1];
      const length = Math.hypot(nx, ny) || 1;
      nx /= length;
      ny /= length;
      const x = points[i * 2], y = points[i * 2 + 1], r = radius[i];
      left.push([x - ny * r, y + nx * r]);
      right.push([x + ny * r, y - nx * r]);
    }
    const ring = [...left, ...right.reverse()];
    // (through the middles of the outline's sides, its points as the curves' controls: smooth, cheap)
    const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const start = middle(ring[0], ring[1]);
    let d = 'M' + number(start[0]) + ' ' + number(start[1]);
    for (let i = 1; i < ring.length; i++) {
      const control = ring[i], end = middle(ring[i], ring[(i + 1) % ring.length]);
      if (i === left.length) { // the end of the stroke: a round cap
        const r = radius[count - 1];
        d += 'L' + number(left[left.length - 1][0]) + ' ' + number(left[left.length - 1][1]) + 'A' + number(r) + ' ' + number(r) + ' 0 0 0 ' + number(control[0]) + ' ' + number(control[1]);
        continue;
      }
      d += 'Q' + number(control[0]) + ' ' + number(control[1]) + ' ' + number(end[0]) + ' ' + number(end[1]);
    }
    const r = radius[0];
    return d + 'L' + number(ring[ring.length - 1][0]) + ' ' + number(ring[ring.length - 1][1]) + 'A' + number(r) + ' ' + number(r) + ' 0 0 0 ' + number(ring[0][0]) + ' ' + number(ring[0][1]) + 'Z';
  }
  /** The points worth keeping of a stroke (Ramer–Douglas–Peucker, `tolerance` pixels): their indexes, first and last always. */
  function simplify(points, tolerance = 0.6) {
    const count = points.length / 2;
    if (count <= 2) return [...Array(count).keys()];
    const keep = new Uint8Array(count);
    keep[0] = keep[count - 1] = 1;
    const stack = [[0, count - 1]];
    while (stack.length) {
      const [first, last] = stack.pop();
      let far = -1, distance = tolerance;
      for (let i = first + 1; i < last; i++) {
        const d = distanceToSegment(points[i * 2], points[i * 2 + 1], points[first * 2], points[first * 2 + 1], points[last * 2], points[last * 2 + 1]);
        if (d > distance) { far = i; distance = d; }
      }
      if (far >= 0) { keep[far] = 1; stack.push([first, far], [far, last]); }
    }
    const out = [];
    for (let i = 0; i < count; i++) if (keep[i]) out.push(i);
    return out;
  }
  /** An arrow's head at (x2, y2), coming from (x1, y1), for a line `width` wide: its tip and two back corners, and where the line stops. */
  function arrowHead(x1, y1, x2, y2, width) {
    const angle = Math.atan2(y2 - y1, x2 - x1), length = Math.min(Math.max(10, width * 3.6), Math.max(10, Math.hypot(x2 - x1, y2 - y1) * 0.6));
    const spread = Math.PI / 7.5;
    const back = (turn) => [x2 - length * Math.cos(angle + turn), y2 - length * Math.sin(angle + turn)];
    const [ax, ay] = back(spread), [bx, by] = back(-spread);
    const base = length * Math.cos(spread) * 0.82;
    return { points: [x2, y2, ax, ay, bx, by].map(round), end: [round(x2 - base * Math.cos(angle)), round(y2 - base * Math.sin(angle))] };
  }
  /** The SVG dash pattern of a stroke `width` wide ('' for a solid one). */
  function dashArray(dash, width) {
    const w = Math.max(1, width);
    if (dash === 'dashed') return number(w * 3) + ' ' + number(w * 2.2);
    if (dash === 'dotted') return '0 ' + number(w * 2);
    return '';
  }

  // ---------------------------------------------------------------- snapping
  // The lines an axis snaps to: each other object's two edges and centre line (theirs), and `extra` ({ value, from, to }:
  // the window's and the page's centre lines).
  function targetsOf(others, axis, extra) {
    const out = [];
    for (const other of others) {
      const low = axis === 'x' ? other.left : other.top, size = axis === 'x' ? other.width : other.height;
      for (const value of [low, low + size / 2, low + size]) out.push({ value, box: other });
    }
    for (const line of extra || []) out.push({ value: line.value, line });
    return out;
  }
  // The nearest of `sources` to one of `targets` within `threshold`: { delta } (0 and no match when none is close).
  function nearest(sources, targets, threshold) {
    let best = null;
    for (const source of sources) {
      for (const target of targets) {
        const delta = target.value - source;
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta };
      }
    }
    return best;
  }
  // The guides of the lines the box now sits on: a vertical one at each x (or a horizontal one at each y) where one of its
  // edges or centre line meets another's, from the end of one box to the far end of the other.
  function guidesFor(of, axis, targets, values) {
    const guides = [];
    for (const target of targets) {
      if (!values.some((value) => Math.abs(value - target.value) < SAME)) continue;
      let from, to;
      if (target.line) { from = target.line.from; to = target.line.to; } else if (axis === 'x') { from = Math.min(of.top, target.box.top); to = Math.max(of.bottom, target.box.bottom); } else { from = Math.min(of.left, target.box.left); to = Math.max(of.right, target.box.right); }
      guides.push(axis === 'x' ? { x1: target.value, y1: from, x2: target.value, y2: to, kind: target.line ? 'center' : 'align' } : { x1: from, y1: target.value, x2: to, y2: target.value, kind: target.line ? 'center' : 'align' });
    }
    // (one guide per line: the longest)
    const merged = new Map();
    for (const guide of guides) {
      const key = axis === 'x' ? Math.round(guide.x1 * 2) : Math.round(guide.y1 * 2);
      const kept = merged.get(key);
      if (!kept) { merged.set(key, guide); continue; }
      if (axis === 'x') { kept.y1 = Math.min(kept.y1, guide.y1); kept.y2 = Math.max(kept.y2, guide.y2); } else { kept.x1 = Math.min(kept.x1, guide.x1); kept.x2 = Math.max(kept.x2, guide.x2); }
      if (guide.kind === 'center') kept.kind = 'center';
    }
    return [...merged.values()];
  }
  // The points that meet: those of the box's nine that are on one of the other boxes' nine.
  function markersFor(of, others) {
    const out = [];
    const mine = anchorPoints(of);
    for (const other of others) {
      for (const point of anchorPoints(other)) {
        if (mine.some((own) => Math.abs(own.x - point.x) < SAME && Math.abs(own.y - point.y) < SAME) && !out.some((kept) => Math.abs(kept.x - point.x) < SAME && Math.abs(kept.y - point.y) < SAME)) out.push({ x: point.x, y: point.y });
      }
    }
    return out;
  }
  // Where the box would be as far from the one before it as from the one after it, along an axis (equal spacing): targets
  // for its low edge, each with the gaps it would show.
  function spacingTargets(of, others, axis) {
    const low = axis === 'x' ? 'left' : 'top', high = axis === 'x' ? 'right' : 'bottom', size = axis === 'x' ? 'width' : 'height';
    const crossLow = axis === 'x' ? 'top' : 'left', crossHigh = axis === 'x' ? 'bottom' : 'right';
    const beside = others.filter((other) => other[crossLow] < of[crossHigh] && other[crossHigh] > of[crossLow]);
    const out = [];
    for (const before of beside) {
      for (const after of beside) {
        if (before === after || after[low] - before[high] < of[size]) continue;
        const start = (before[high] + after[low] - of[size]) / 2;
        if (start < before[high] || start + of[size] > after[low]) continue;
        const cross = (Math.max(of[crossLow], before[crossLow], after[crossLow]) + Math.min(of[crossHigh], before[crossHigh], after[crossHigh])) / 2;
        out.push({ value: start, gaps: [[before[high], start], [start + of[size], after[low]]], cross });
      }
    }
    return out;
  }
  function spacingGuides(axis, target, delta) {
    return target.gaps.map(([from, to], i) => {
      const a = i ? from + delta : from, b = i ? to : to + delta;
      return axis === 'x' ? { x1: a, y1: target.cross, x2: b, y2: target.cross, kind: 'spacing' } : { x1: target.cross, y1: a, x2: target.cross, y2: b, kind: 'spacing' };
    });
  }
  /**
   * Snapping a moving box (`of`, where the pointer has it now) to `others` (the other objects' boxes) and to `lines`
   * ({ x: [{ value, from, to }], y: […] }: centre lines): { dx, dy } to add, and the guides ({ x1, y1, x2, y2, kind:
   * 'align' | 'center' | 'spacing' }) and points ({ x, y }) to show.
   */
  function snapMove(of, others, { threshold = SNAP_DISTANCE, lines = {} } = {}) {
    const result = { dx: 0, dy: 0, guides: [], markers: [] };
    for (const axis of ['x', 'y']) {
      const low = axis === 'x' ? of.left : of.top, size = axis === 'x' ? of.width : of.height;
      const targets = targetsOf(others, axis, lines[axis]);
      const aligned = nearest([low, low + size / 2, low + size], targets, threshold);
      const spaced = spacingTargets(of, others, axis);
      const even = nearest([low], spaced, threshold);
      let delta = 0, spacing = null;
      if (aligned && (!even || Math.abs(aligned.delta) <= Math.abs(even.delta))) delta = aligned.delta;
      else if (even) { delta = even.delta; spacing = spaced.find((target) => Math.abs(target.value - low - delta) < 1e-6); }
      result[axis === 'x' ? 'dx' : 'dy'] = round(delta);
      const now = low + delta;
      result.guides.push(...guidesFor(axis === 'x' ? { ...of, left: now, right: now + size } : { ...of, top: now, bottom: now + size }, axis, targets, [now, now + size / 2, now + size]));
      if (spacing) result.guides.push(...spacingGuides(axis, spacing, 0));
    }
    const placed = box(of.left + result.dx, of.top + result.dy, of.right + result.dx, of.bottom + result.dy);
    result.markers = markersFor(placed, others);
    for (const guide of result.guides) {
      if (guide.kind === 'spacing') continue;
      for (const point of [[guide.x1, guide.y1], [guide.x2, guide.y2]]) if (!result.markers.some((kept) => Math.abs(kept.x - point[0]) < SAME && Math.abs(kept.y - point[1]) < SAME)) result.markers.push({ x: point[0], y: point[1] });
    }
    return result;
  }
  /**
   * Snapping a box being resized by its `handle` (`of`, where the pointer has it now): the sides that move snap to the
   * others' edges and centre lines (and `lines`); `keepAspect`: only the closer one, the other side following. { box,
   * guides, markers }.
   */
  function snapResize(of, handle, others, { threshold = SNAP_DISTANCE, lines = {}, keepAspect = false, minimum = MINIMUM_SIZE } = {}) {
    const moving = { x: handle.includes('w') ? 'left' : handle.includes('e') ? 'right' : '', y: handle.includes('n') ? 'top' : handle.includes('s') ? 'bottom' : '' };
    const found = {};
    for (const axis of ['x', 'y']) if (moving[axis]) found[axis] = nearest([of[moving[axis]]], targetsOf(others, axis, lines[axis]), threshold);
    if (keepAspect && found.x && found.y) { if (Math.abs(found.x.delta) <= Math.abs(found.y.delta)) found.y = null; else found.x = null; }
    let left = of.left, top = of.top, right = of.right, bottom = of.bottom;
    if (found.x) { if (moving.x === 'left') left = Math.min(left + found.x.delta, right - minimum); else right = Math.max(right + found.x.delta, left + minimum); }
    if (found.y) { if (moving.y === 'top') top = Math.min(top + found.y.delta, bottom - minimum); else bottom = Math.max(bottom + found.y.delta, top + minimum); }
    if (keepAspect && of.width > 0 && of.height > 0 && (found.x || found.y)) {
      const ratio = of.width / of.height;
      if (found.x && moving.y) { const height = (right - left) / ratio; if (moving.y === 'top') top = bottom - height; else bottom = top + height; }
      if (found.y && moving.x) { const width = (bottom - top) * ratio; if (moving.x === 'left') left = right - width; else right = left + width; }
    }
    const out = box(round(left), round(top), round(right), round(bottom));
    const guides = [];
    for (const axis of ['x', 'y']) {
      if (!found[axis]) continue;
      guides.push(...guidesFor(out, axis, targetsOf(others, axis, lines[axis]), [out[moving[axis]]]));
    }
    return { box: out, guides, markers: markersFor(out, others) };
  }

  const api = {
    POINT_KINDS, BOX_KINDS, SNAP_DISTANCE, MINIMUM_SIZE, isPointKind, boundsOf, union, intersects, anchorPoints, moved, resized, resizeBox,
    distanceToSegment, hit, topAt, inMarquee, polylinePath, smoothPath, outlinePath, simplify, arrowHead, dashArray, snapMove, snapResize,
  };
  if (install) window.__tabazingDrawingGeometry = api;
  return api;
}
