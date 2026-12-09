// Drawing on web pages (the Draw page tool; classic content script, no imports): pens (an ink pen that follows the pen's
// pressure, a pencil, dashed or dotted), a highlighter, lines, arrows, rectangles, ellipses, text and pictures, drawn over
// the page and kept with it, where they were put. Opened (Ctrl+Alt+A), a toolbar floats over the page and the page is a
// drawing layer; closed (Esc, Done), the drawings stay on the page without catching its clicks, and come back each time it
// opens. Selected objects move (drag, arrow keys), resize (8 handles), restyle, copy, duplicate, go forward or back, and
// snap on proximity: their edges, centre lines and nine points to the other objects' and to the window's centre lines.
// Never declared in the manifest: the background injects it into a page's top frame only when the page has drawings shown
// (as it finishes loading) or the Draw page tool opens on it, right after pageAnchors() (utils/page-anchors.js: where each
// object goes back to as the page changes size or content) and drawingGeometry() (utils/drawing-geometry.js: boxes,
// strokes, hit tests and snapping).
//
// The page is untrusted: everything is in a closed shadow root (the page can't reach in or restyle it), the keys pressed
// while drawing go no further than the drawing, the text is shown as text nodes, and every change is asked of the
// background, which keeps the drawings of the page its tab shows (it knows the address; this never says which).
//
// Cheap on any page: the drawings are SVG in boxes of no size (the page never grows or scrolls because of them), drawn in
// one frame when something changed, and placed again only when something that could move them happened (the page resized
// or changed), only while the page has some. The pointer is read through coalesced events, the stroke drawn once a frame.
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const DRAW = 'tabazing:draw'; // keep in sync with MESSAGE.DRAW in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingDraw;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const anchors = window.__tabazingPageAnchors, geometry = window.__tabazingDrawingGeometry, ui = window.__tabazingPageToolUi;
  if (!anchors || !geometry || !ui) return;
  const { boundsOf, union, anchorPoints, moved, resized, resizeBox, hit, topAt, inMarquee, isPointKind, polylinePath, smoothPath, outlinePath, simplify, arrowHead, dashArray, snapMove, snapResize } = geometry;
  const { rotationOf, angleOf, normalAngle, turnPoint, localBoundsOf, cornersOf, resizeTurned, regrown, rotated, snapAngle, cropOf, pictureFrame, resizeCrop, panCrop, cropped } = geometry;

  // Keep in sync with LIMITS.DRAWING_* in utils/constants.js.
  const ITEMS_MAX = 500;
  const POINTS_MAX = 5000;
  const TEXT_MAX = 5000;
  const IMAGE_MAX = 3_000_000;
  const PAGE_MAX = 8_000_000;
  const IMAGE_SIDE = 2048; // a picture made smaller here (when the background can't) is no bigger than this (pixels, its longest side)
  const HISTORY_MAX = 100;
  const SAVE_MILLISECONDS = 400;
  const MUTATION_MILLISECONDS = 100;
  const TOAST_MILLISECONDS = 6000;
  const NUDGE_MILLISECONDS = 800; // arrow presses closer together than this are one change to undo
  const STEP = 1, BIG_STEP = 10; // pixels an arrow key moves the selection by (with Shift)
  const PASTE_OFFSET = 16;
  const DRAG_START = 3; // pixels the pointer goes before a press on an object is a drag
  const HANDLE_SIZE = 9, HANDLE_REACH = 8;
  const SELECTION_PAD = 4;
  const TURN_HANDLE_GAP = 24; // pixels from the top of the selection to its turning handle
  const TURN_STEP = 15, FINE_TURN_STEP = 1; // degrees: Shift's steps while turning, a key's turn (with Shift)
  const TURN_SNAP = 3; // degrees: closer than this to a quarter turn, a turn snaps to it (Alt: never)
  const CROP_MINIMUM = 8; // pixels: the smallest part of a picture a crop keeps
  const ACCENT = '#3b82f6';
  const GUIDE = '#ff2d95';
  const SWATCHES = {
    black: '#1f2937', grey: '#9ca3af', white: '#ffffff', red: '#ef4444', orange: '#f97316',
    yellow: '#facc15', green: '#22c55e', blue: '#3b82f6', purple: '#a855f7', pink: '#ec4899',
  };
  const FONTS = {
    sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    serif: 'Georgia, Cambria, "Times New Roman", serif',
    mono: 'ui-monospace, "Cascadia Code", "SF Mono", Consolas, "Liberation Mono", monospace',
    hand: '"Segoe Print", "Bradley Hand", "Chalkboard SE", "Comic Sans MS", "Comic Neue", cursive',
  };
  const LINE_HEIGHT = 1.25;
  // The tools, in the toolbar's order, with their keys (pressed alone while drawing). `group`: a line before the next group.
  const TOOLS = [
    { id: 'select', key: 'V' }, { id: 'pen', key: 'P' }, { id: 'marker', key: 'H' }, { id: 'eraser', key: 'E', group: true },
    { id: 'line', key: 'L' }, { id: 'arrow', key: 'A' }, { id: 'rect', key: 'R' }, { id: 'ellipse', key: 'O', group: true },
    { id: 'text', key: 'T' }, { id: 'image', key: 'I' },
  ];
  // What each kind of object (and the tool that draws it) can be given in the style panel.
  const PROPERTIES = {
    pen: ['stroke', 'size', 'dash', 'pen', 'opacity'],
    marker: ['stroke', 'size', 'opacity'],
    line: ['stroke', 'size', 'dash', 'opacity'],
    arrow: ['stroke', 'size', 'dash', 'opacity'],
    rect: ['stroke', 'fill', 'pattern', 'size', 'dash', 'radius', 'opacity'],
    ellipse: ['stroke', 'fill', 'pattern', 'size', 'dash', 'opacity'],
    text: ['stroke', 'size', 'font', 'opacity'],
    image: ['opacity'],
  };
  const SIZES = { // the size slider's range and presets, by kind
    pen: { min: 1, max: 40, presets: [2, 4, 8] }, marker: { min: 6, max: 64, presets: [12, 20, 32] },
    shape: { min: 1, max: 40, presets: [2, 4, 8] }, text: { min: 10, max: 120, presets: [16, 24, 40] },
  };
  const sizesOf = (kind) => SIZES[kind] || SIZES.shape;
  // The style the next object of each kind is drawn with: what was chosen last for that kind.
  const styles = {
    pen: { stroke: SWATCHES.black, strokeWidth: 4, dash: 'solid', pen: 'smooth', opacity: 1 },
    marker: { stroke: SWATCHES.yellow, strokeWidth: 20, opacity: 0.5 },
    line: { stroke: SWATCHES.black, strokeWidth: 3, dash: 'solid', opacity: 1 },
    arrow: { stroke: SWATCHES.red, strokeWidth: 3, dash: 'solid', opacity: 1 },
    rect: { stroke: SWATCHES.blue, fill: '', pattern: 'solid', strokeWidth: 3, dash: 'solid', radius: 8, opacity: 1 },
    ellipse: { stroke: SWATCHES.green, fill: '', pattern: 'solid', strokeWidth: 3, dash: 'solid', opacity: 1 },
    text: { stroke: SWATCHES.black, fontSize: 24, font: 'sans', opacity: 1 },
    image: { opacity: 1 },
  };
  const ICONS = {
    select: '<path d="M3.6 2.4l8.9 4.8-3.8 1.1-1.9 3.9z"/><path d="M8.7 8.3l3.4 3.4"/>',
    pen: '<path d="M11.1 2.4l2.5 2.5-7.7 7.7-3.4.9.9-3.4z"/><path d="M9.5 4l2.5 2.5"/>',
    marker: '<path d="M10.2 2.3l3.5 3.5-5.5 5.5-3.5-3.5z"/><path d="M4.7 7.8l-1.4 3.6 1.3 1.3 3.6-1.4M2 14.3h4.5"/>',
    eraser: '<path d="M6.3 13.5h7.2M3.1 9.4l6.4-6.4a1.4 1.4 0 0 1 2 0l2.5 2.5a1.4 1.4 0 0 1 0 2l-6.1 6H6.1l-3-3a.8.8 0 0 1 0-1.1z"/><path d="M6.3 6.2l4.6 4.6"/>',
    line: '<path d="M3 13L13 3"/>',
    arrow: '<path d="M3 13L13 3M7 3h6v6"/>',
    rect: '<rect x="2.5" y="3.5" width="11" height="9" rx="1.6"/>',
    ellipse: '<ellipse cx="8" cy="8" rx="5.8" ry="4.6"/>',
    text: '<path d="M3 4.5V3h10v1.5M8 3v10M6 13h4"/>',
    image: '<rect x="2.5" y="3" width="11" height="10" rx="1.6"/><circle cx="5.9" cy="6.3" r="1.1"/><path d="M2.8 11.4l3.4-3.1 2.6 2.4 1.8-1.6 2.8 2.5"/>',
    undo: '<path d="M5.8 3.5L2.8 6.5l3 3"/><path d="M3.3 6.5h6.2a3.5 3.5 0 0 1 0 7H7"/>',
    redo: '<path d="M10.2 3.5l3 3-3 3"/><path d="M12.7 6.5H6.5a3.5 3.5 0 0 0 0 7H9"/>',
    clear: '<path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9M6.7 6.6v4.4M9.3 6.6v4.4"/>',
    hide: '<path d="M2 8s2.2-4.3 6-4.3S14 8 14 8s-2.2 4.3-6 4.3S2 8 2 8z"/><circle cx="8" cy="8" r="1.9"/><path d="M2.6 2.6l10.8 10.8"/>',
    done: '<path d="M3.5 8.3l2.9 2.9 6-6.4" stroke-width="2"/>',
    grip: '<path d="M6 4.5h.01M10 4.5h.01M6 8h.01M10 8h.01M6 11.5h.01M10 11.5h.01" stroke-width="2.2"/>',
    forward: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3.2a.8.8 0 0 0-.8-.7H3.3a.8.8 0 0 0-.8.7v6.4a.8.8 0 0 0 .8.8h.2"/><path d="M9.5 11.5v-4M7.7 9.2l1.8-1.8 1.8 1.8"/>',
    backward: '<rect x="2.5" y="2.5" width="8" height="8" rx="1.5"/><path d="M12.5 5.5h.3a.8.8 0 0 1 .7.8v6.4a.8.8 0 0 1-.7.8H6.3a.8.8 0 0 1-.8-.8v-.2"/><path d="M6.5 4.5v4M4.7 6.8l1.8 1.8 1.8-1.8"/>',
    duplicate: '<path d="M5 2.5h7.3a1.2 1.2 0 0 1 1.2 1.2V11"/><rect x="2.5" y="5" width="8.5" height="8.5" rx="1.6"/><path d="M6.75 7.4v3.7M4.9 9.25h3.7"/>',
    remove: '<path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9"/>',
    none: '<circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8l7.6-7.6"/>',
    rotateLeft: '<path d="M3.2 6.6A5.2 5.2 0 1 1 3.6 11"/><path d="M2.6 3.2v3.6h3.6"/>',
    rotateRight: '<path d="M12.8 6.6A5.2 5.2 0 1 0 12.4 11"/><path d="M13.4 3.2v3.6H9.8"/>',
    straighten: '<path d="M2.5 11.5h11M4.5 8.5h7M8 2.5v6"/>',
    crop: '<path d="M4.5 1.5v9.5a.5.5 0 0 0 .5.5h9.5"/><path d="M1.5 4.5H11a.5.5 0 0 1 .5.5v9.5"/>',
    uncrop: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.6" stroke-dasharray="2.2 2"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"/>',
    apply: '<path d="M3.5 8.3l2.9 2.9 6-6.4" stroke-width="2"/>',
    cancel: '<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/>',
  };
  // A turning arrow, as the cursor over the turning handle (the browser's grab where a page doesn't allow it).
  const TURN_CURSOR = 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 14A7 7 0 1 0 8 6.6" stroke="#fff" stroke-width="4.5"/><path d="M8.6 2.8L8 6.6l3.8.9" stroke="#fff" stroke-width="4.5"/><path d="M5.5 14A7 7 0 1 0 8 6.6" stroke="#111" stroke-width="1.8"/><path d="M8.6 2.8L8 6.6l3.8.9" stroke="#111" stroke-width="1.8"/></g></svg>') + '") 12 12, grab';
  // The cursor that says which way a side or corner goes, from the way it points on the page (degrees; east: 0).
  const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
  const HANDLE_ANGLES = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 };
  const resizeCursor = (name, angle) => RESIZE_CURSORS[Math.round((((HANDLE_ANGLES[name] + angle) % 180) + 180) % 180 / 45) % 4];
  const CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize', start: 'crosshair', end: 'crosshair' };
  const HANDLES = ['nw', 'n', 'ne', 'w', '', 'e', 'sw', 's', 'se']; // anchorPoints()'s order (the centre: none)

  const STYLE = `
    .drawing { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; }
    .markers { z-index: 2147483642; mix-blend-mode: multiply; }
    .markers.dusk { mix-blend-mode: screen; }
    .ink { z-index: 2147483643; }
    .overlay { z-index: 2147483645; }
    .drawing[hidden], .surface[hidden], .dock[hidden], .texts[hidden] { display: none; }
    .texts { position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483645; }
    .surface { position: fixed; inset: 0; z-index: 2147483644; pointer-events: auto; cursor: crosshair; touch-action: none; outline: none; -webkit-user-select: none; user-select: none; }
    .surface.select { cursor: default; }
    .surface.eraser { cursor: cell; }
    .surface.text { cursor: text; }
    .editor { position: absolute; margin: 0; padding: 0; border: 0; outline: 1.5px dashed ${ACCENT}; outline-offset: 4px; border-radius: 2px; background: transparent; resize: none;
      overflow: hidden; white-space: pre; line-height: ${LINE_HEIGHT}; pointer-events: auto; min-width: 2ch; caret-color: currentColor; }
    .editor::placeholder { color: inherit; opacity: 0.4; }
    .dock { position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;
      font: 13px/1.4 var(--font); color: var(--text); -webkit-font-smoothing: antialiased; }
    @keyframes slide { from { opacity: 0; transform: translateX(-8px); } }
    .bar, .panel { pointer-events: auto; background: var(--surface); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius-card); box-shadow: var(--shadow); }
    .bar { position: absolute; top: 14px; left: 50%; translate: -50% 0; display: flex; flex-wrap: wrap; justify-content: center; max-width: calc(100vw - 16px); width: max-content; align-items: center; gap: 2px; padding: 5px; animation: ui-enter var(--duration) var(--ease-out); }
    .bar.placed { translate: none; }
    svg.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; flex: none; pointer-events: none; }
    button { font: inherit; color: inherit; margin: 0; padding: 0; border: 0; background: transparent; cursor: pointer; }
    .tool { width: 34px; height: 34px; border-radius: var(--radius-control); display: grid; place-items: center; color: var(--text); transition: background-color 0.12s, color 0.12s, box-shadow 0.12s; }
    .tool:hover { background: var(--hover); }
    .tool:active { transform: scale(0.94); }
    .tool[aria-pressed="true"] { color: var(--accent-text); background: var(--accent); box-shadow: var(--shadow-small); }
    .tool:disabled { opacity: 0.35; cursor: default; background: transparent; }
    .tool.done { width: auto; padding-inline: 12px 14px; gap: 6px; display: flex; align-items: center; font-weight: 600; background: var(--raised); margin-inline-start: 2px; }
    .tool.done:hover { background: var(--pressed); }
    .grip { width: 22px; height: 34px; }
    .grip.dragging { cursor: grabbing; }
    .divider { width: 1px; height: 22px; margin-inline: 5px; background: var(--line); flex: none; }
    .panel { position: absolute; top: 74px; inset-inline-start: 14px; animation: slide var(--duration) var(--ease-out); width: 252px; max-height: calc(100vh - 90px); overflow: auto; padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 10px; scrollbar-width: thin; }
    .panel[hidden], .row[hidden] { display: none; }
    .panel > .ui-grip { width: 34px; height: 16px; margin: -6px auto 2px; }
    @media (max-width: 720px) { .panel { top: auto; bottom: 14px; max-height: 42vh; } }
    .row { display: flex; flex-direction: column; gap: 6px; }
    .label { display: flex; align-items: center; justify-content: space-between; font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted); }
    .value { font-variant-numeric: tabular-nums; text-transform: none; letter-spacing: 0; color: var(--text); font-weight: 500; }
    .swatches { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .swatch { width: 20px; height: 20px; border-radius: 50%; background: var(--swatch); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent); transition: transform 0.1s; position: relative; }
    .swatch:hover { transform: scale(1.14); }
    .swatch[aria-checked="true"] { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent), 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
    .swatch.none { background: transparent; display: grid; place-items: center; color: var(--muted); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 30%, transparent); }
    .swatch.none svg { width: 16px; height: 16px; stroke: var(--danger); }
    .custom { position: relative; width: 20px; height: 20px; border-radius: 50%; background: conic-gradient(#ff4d4d, #ffcf33, #3ddc84, #33c3ff, #7a5cff, #ff4dd2, #ff4d4d);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent); overflow: hidden; cursor: pointer; }
    .custom.chosen { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
    .custom input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; border: 0; padding: 0; }
    .custom:focus-within { outline: 3px solid var(--focus); outline-offset: 2px; }
    .segments { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--raised); }
    .segment { flex: 1; height: 30px; border-radius: 7px; display: grid; place-items: center; color: var(--muted); transition: background-color 0.12s, color 0.12s; }
    .segment:hover { background: var(--hover); color: var(--text); }
    .segment[aria-checked="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow-small); }
    .segment svg { width: 32px; height: 14px; overflow: visible; }
    .segment.square svg { width: 16px; height: 16px; }
    .segment .sample { font-size: 15px; line-height: 1; }
    .slider { display: flex; align-items: center; gap: 8px; }
    input[type="range"] { flex: 1; min-width: 0; margin: 0; height: 18px; accent-color: var(--accent); cursor: pointer; background: transparent; }
    .preset { width: 26px; height: 26px; border-radius: var(--radius-control); display: grid; place-items: center; }
    .preset:hover { background: var(--hover); }
    .preset[aria-checked="true"] { background: var(--accent-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent); }
    .dot { border-radius: 50%; background: var(--text); }
    .actions { display: flex; gap: 4px; }
    .actions .tool { width: 100%; height: 32px; flex: 1; }
    .actions .tool.danger:hover { color: var(--danger); background: var(--danger-soft); }
    .actions .tool.wide { flex: 2; display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 600; padding-inline: 8px; }
    .actions .tool.accent { color: var(--accent-text); background: var(--accent); box-shadow: var(--shadow-small); }
    .actions .tool.accent:hover { background: var(--accent); filter: brightness(1.07); }
    .actions[hidden] { display: none; }
    .hint { font-size: 12px; color: var(--muted); line-height: 1.45; }
    .tip { top: 0; left: 0; opacity: 0; transition: opacity 0.12s; }
    .tip.shown { opacity: 1; }
    .tip[hidden] { display: none; }
    .tip:not(.keyed) kbd { display: none; }
    .toast { z-index: 2147483647; pointer-events: auto; }
    .toast[hidden] { display: none; }
    .status { position: fixed; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .file { display: none; }
    @media (prefers-reduced-motion: reduce) { .bar, .panel, .toast, .tool, .swatch, .tip { animation: none !important; transition: none !important; } }
    @media print { .drawing, .surface, .dock, .texts, .tip, .toast { display: none !important; } }
  `;

  let texts = null;
  let items = []; // the page's objects, the bottom one first
  const imageData = new Map(); // image id -> its data: URL
  let storedImages = new Set(); // the images the background keeps already
  let saved = new Map(); // id -> the object as last saved (the very same one: a changed object is a new one)
  let selected = new Set();
  let tool = 'pen';
  let drawing = false; // the toolbar is up and the page is a drawing layer
  let hidden = false; // the page's drawings put away (Hide drawings on this page), until it is drawn on again
  let privateWindow = false; // drawn in a private window: nothing is kept
  let pageKey = '', lastRevision = '';
  let undoStack = [], redoStack = [];
  let clipboard = null; // objects copied (Ctrl+C), with the images they use
  const deltas = new Map(); // id -> { dx, dy }: how far the page moved an object since it was put there
  const ask = (message) => (alive() ? chrome.runtime.sendMessage({ type: DRAW, ...message }) : Promise.reject(new Error('gone')));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const root = document.documentElement;
  const pageSize = () => ({ width: root.clientWidth || window.innerWidth, height: Math.max(root.scrollHeight, root.clientHeight) });
  const byId = (id) => items.find((item) => item.id === id);
  const selectedItems = () => items.filter((item) => selected.has(item.id));

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-drawing');
  // (no stacking context of its own: the highlighter's ink is multiplied with the page under it)
  host.setAttribute('style', 'position:absolute!important;top:0!important;left:0!important;width:0!important;height:0!important;margin:0!important;padding:0!important;border:0!important;'
    + 'display:block!important;z-index:auto!important;overflow:visible!important;transform:none!important;filter:none!important;contain:none!important;opacity:1!important;'
    + 'isolation:auto!important;mix-blend-mode:normal!important;pointer-events:none!important;');
  const shadow = host.attachShadow({ mode: 'closed' });
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, className, testid) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (testid) element.dataset.testid = testid;
    return element;
  };
  const shape = (tag, attributes = {}) => {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== null && value !== '') element.setAttribute(name, String(value));
    return element;
  };
  const layerSvg = (className, testid) => {
    // (1 pixel: an svg of no size draws nothing)
    const element = shape('svg', { class: 'drawing ' + className, width: 1, height: 1, overflow: 'visible', 'aria-hidden': 'true' });
    element.dataset.testid = testid;
    return element;
  };
  ui.adopt(shadow, STYLE);
  ui.look(host);
  const markers = layerSvg('markers', 'draw-markers');
  const ink = layerSvg('ink', 'draw-layer');
  const definitions = shape('defs');
  ink.append(definitions);
  const overlay = layerSvg('overlay', 'draw-overlay');
  overlay.hidden = true;
  const textLayer = make('div', 'texts');
  const surface = make('div', 'surface', 'draw-surface');
  surface.hidden = true;
  surface.tabIndex = -1;
  surface.setAttribute('role', 'application');
  const dock = make('div', 'dock', 'draw-dock');
  dock.hidden = true;
  const tip = make('div', 'tip ui-tooltip', 'draw-tip');
  tip.hidden = true;
  tip.setAttribute('role', 'tooltip');
  const toast = make('div', 'toast ui-toast', 'draw-toast');
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  const status = make('div', 'status', 'draw-status');
  status.setAttribute('aria-live', 'polite');
  const fileInput = make('input', 'file', 'draw-file');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.tabIndex = -1;
  shadow.append(markers, ink, overlay, textLayer, surface, dock, tip, toast, status, fileInput);
  const attach = () => { if (!host.isConnected && root) root.append(host); };
  const template = document.createElement('template');
  const icon = (name) => {
    template.innerHTML = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">' + ICONS[name] + '</svg>'; // (the constants above: never the page's text)
    return template.content.firstChild.cloneNode(true);
  };
  function button(className, testid, label, iconName, keyName) {
    const element = make('button', className, testid);
    element.type = 'button';
    if (label) { element.setAttribute('aria-label', label); element.dataset.tip = label; }
    if (keyName) { element.dataset.key = keyName; element.setAttribute('aria-keyshortcuts', keyName.replace(/\b(Ctrl)\b/, 'Control')); }
    if (iconName) element.append(icon(iconName));
    return element;
  }

  // ---------------------------------------------------------------- where each object is now
  // How far the page moved each object since it was put there (anchors.follow, as a sticky note): its box's corner, from
  // where it was put to where it goes now. Less than a pixel: none (an object stays exactly where it was put).
  const textCache = new WeakMap();
  let textCacheRound = 0;
  const textFor = (element) => {
    const kept = textCache.get(element);
    if (kept && kept.round === textCacheRound) return kept.text;
    const text = anchors.textOf(element);
    textCache.set(element, { text, round: textCacheRound });
    return text;
  };
  const found = new Map(); // selector -> the element it found last (while still on the page)
  function anchorElement(selector) {
    const kept = found.get(selector);
    if (kept && kept.isConnected) return kept;
    let element = null;
    try { element = document.querySelector(selector); } catch {}
    if (element === host) element = null;
    if (element) found.set(selector, element); else found.delete(selector);
    return element;
  }
  function measureDeltas() {
    const hostBox = host.getBoundingClientRect(), page = pageSize(), boxes = new Map();
    const next = new Map();
    for (const item of items) {
      if (gesture && gesture.started && selected.has(item.id)) { if (deltas.has(item.id)) next.set(item.id, deltas.get(item.id)); continue; }
      const own = boundsOf(item);
      let anchor = null;
      if (item.anchor) {
        const element = anchorElement(item.anchor.selector);
        if (element) {
          if (!boxes.has(element)) {
            const box = element.getBoundingClientRect();
            boxes.set(element, box.width || box.height ? { left: box.left - hostBox.left, top: box.top - hostBox.top, width: box.width, height: box.height, text: textFor(element) } : null);
          }
          anchor = boxes.get(element);
        }
      }
      const at = anchors.follow({ x: own.left, y: own.top, viewportWidth: item.viewportWidth, anchor: item.anchor }, { width: own.width, height: own.height }, { width: page.width, height: page.height, anchor });
      let dx = at.x - Math.round(own.left), dy = at.y - Math.round(own.top);
      if (Math.abs(dx) <= 1) dx = 0;
      if (Math.abs(dy) <= 1) dy = 0;
      if (dx || dy) next.set(item.id, { dx, dy });
    }
    let changed = next.size !== deltas.size;
    for (const [id, delta] of next) { const before = deltas.get(id); if (!before || before.dx !== delta.dx || before.dy !== delta.dy) changed = true; }
    deltas.clear();
    for (const [id, delta] of next) deltas.set(id, delta);
    return changed;
  }
  // An object where it is shown now (moved as the page moved it).
  const shownCache = new WeakMap();
  function shown(item) {
    const delta = deltas.get(item.id);
    if (!delta) return item;
    const kept = shownCache.get(item);
    if (kept && kept.dx === delta.dx && kept.dy === delta.dy) return kept.value;
    const value = moved(item, delta.dx, delta.dy);
    shownCache.set(item, { dx: delta.dx, dy: delta.dy, value });
    return value;
  }
  const shownItems = () => items.map(shown);
  // The objects with these ids taken where they are shown (about to be changed: the page's move is theirs now).
  function bake(ids) {
    items = items.map((item) => {
      if (!ids.has(item.id) || !deltas.has(item.id)) return item;
      const value = shown(item);
      deltas.delete(item.id);
      return value;
    });
  }
  // An object put (or moved) where it is now: stuck to the page's element under its middle, the window's width noted.
  function settle(item) {
    const own = boundsOf(item), hostBox = host.getBoundingClientRect(), page = pageSize();
    let anchor = null;
    const x = own.left + own.width / 2 + hostBox.left, y = own.top + own.height / 2 + hostBox.top;
    if (x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight) {
      const element = anchors.anchorAt(x, y, host);
      if (element) {
        const box = element.getBoundingClientRect();
        anchor = anchors.describe(element, { left: box.left - hostBox.left, top: box.top - hostBox.top, width: box.width, height: box.height }, own.left, own.top);
        if (!anchor.selector) anchor = null;
      }
    }
    return { ...item, anchor, viewportWidth: page.width, t: Date.now() };
  }

  // ---------------------------------------------------------------- drawing the objects
  const fillPatterns = new Set();
  // A fill: none, a colour, or a pattern of it (hatched, cross-hatched, dots), made once per colour.
  function fillOf(item) {
    if (!item.fill) return 'none';
    if (!item.pattern || item.pattern === 'solid') return item.fill;
    const id = 'pattern-' + item.pattern + '-' + item.fill.slice(1);
    if (!fillPatterns.has(id)) {
      fillPatterns.add(id);
      const pattern = shape('pattern', { id, width: 8, height: 8, patternUnits: 'userSpaceOnUse', ...(item.pattern !== 'dots' && { patternTransform: 'rotate(45)' }) });
      pattern.dataset.testid = 'draw-pattern';
      if (item.pattern === 'dots') pattern.append(shape('circle', { cx: 4, cy: 4, r: 1.7, fill: item.fill }));
      else {
        pattern.append(shape('rect', { x: 0, y: 0, width: 2.2, height: 8, fill: item.fill }));
        if (item.pattern === 'cross') pattern.append(shape('rect', { x: 0, y: 0, width: 8, height: 2.2, fill: item.fill }));
      }
      definitions.append(pattern);
    }
    return `url(#${id})`;
  }
  let pencilFilter = false;
  function pencilTexture() {
    if (!pencilFilter) {
      pencilFilter = true;
      const filter = shape('filter', { id: 'pencil', x: '-5%', y: '-5%', width: '110%', height: '110%' });
      filter.append(shape('feTurbulence', { type: 'fractalNoise', baseFrequency: 1.1, numOctaves: 2, seed: 3, result: 'grain' }),
        shape('feDisplacementMap', { in: 'SourceGraphic', in2: 'grain', scale: 1.6, xChannelSelector: 'R', yChannelSelector: 'G' }));
      definitions.append(filter);
    }
    return 'url(#pencil)';
  }
  const textLines = (text) => text.split('\n');
  function textElement(item) {
    const element = shape('text', { x: item.x, y: item.y, fill: item.stroke, 'font-size': item.fontSize, 'dominant-baseline': 'central', style: 'white-space: pre' });
    element.setAttribute('font-family', FONTS[item.font] || FONTS.sans);
    const lineHeight = item.fontSize * LINE_HEIGHT;
    textLines(item.text).forEach((line, i) => {
      const span = shape('tspan', { x: item.x, y: item.y + i * lineHeight + lineHeight / 2 });
      span.textContent = line || ' ';
      element.append(span);
    });
    return element;
  }
  // An object's SVG (a group: its opacity is the whole object's, so its own overlaps never darken; turned in a group of its
  // own, as the outer one is moved where the page took it).
  function build(item) {
    const group = shape('g', { opacity: item.opacity < 1 ? item.opacity : '' });
    group.dataset.testid = item.draft ? 'draw-draft' : 'draw-object';
    group.dataset.kind = item.kind;
    const angle = rotationOf(item);
    let parent = group;
    if (angle) {
      parent = shape('g', { transform: `rotate(${angle} ${item.x + item.width / 2} ${item.y + item.height / 2})` });
      parent.dataset.testid = 'draw-turned';
      group.append(parent);
    }
    const dash = dashArray(item.dash, item.strokeWidth);
    const stroked = { fill: 'none', stroke: item.stroke, 'stroke-width': item.strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': dash };
    switch (item.kind) {
      case 'pen':
        if (item.pen === 'pencil') parent.append(shape('path', { d: smoothPath(item.points), ...stroked, filter: pencilTexture() }));
        else if (item.dash && item.dash !== 'solid') parent.append(shape('path', { d: smoothPath(item.points), ...stroked }));
        else parent.append(shape('path', { d: outlinePath(item.points, item.pressures, item.strokeWidth), fill: item.stroke }));
        break;
      case 'marker': parent.append(shape('path', { d: item.points.length > 2 ? smoothPath(item.points) : polylinePath(item.points), ...stroked, 'stroke-linecap': 'butt', 'stroke-dasharray': '' })); break;
      case 'line': parent.append(shape('path', { d: polylinePath(item.points), ...stroked })); break;
      case 'arrow': {
        const [x1, y1, x2, y2] = item.points, head = arrowHead(x1, y1, x2, y2, item.strokeWidth);
        parent.append(shape('path', { d: polylinePath([x1, y1, ...head.end]), ...stroked }),
          shape('polygon', { points: head.points.join(' '), fill: item.stroke, stroke: item.stroke, 'stroke-width': Math.min(item.strokeWidth, 3), 'stroke-linejoin': 'round' }));
        break;
      }
      case 'rect': {
        const radius = Math.min(item.radius || 0, item.width / 2, item.height / 2);
        parent.append(shape('rect', { x: item.x, y: item.y, width: item.width, height: item.height, rx: radius || '', ...stroked, fill: fillOf(item) }));
        break;
      }
      case 'ellipse':
        parent.append(shape('ellipse', { cx: item.x + item.width / 2, cy: item.y + item.height / 2, rx: item.width / 2, ry: item.height / 2, ...stroked, fill: fillOf(item) }));
        break;
      case 'text': parent.append(textElement(item)); break;
      case 'image': {
        const data = imageData.get(item.image);
        if (data) parent.append(picture(data, item, cropOf(item)));
        else parent.append(shape('rect', { x: item.x, y: item.y, width: item.width, height: item.height, fill: 'rgba(127,127,127,0.12)', stroke: '#9ca3af', 'stroke-dasharray': '6 4' }));
        break;
      }
    }
    return group;
  }
  // A picture in the box `into` ({ x, y, width, height }), showing the part `crop` keeps of it (the picture itself never
  // changes: the part is a window onto all of it).
  const CROP_SCALE = 1000;
  function picture(data, into, crop) {
    if (crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1) return shape('image', { href: data, x: into.x, y: into.y, width: into.width, height: into.height, preserveAspectRatio: 'none' });
    const viewport = shape('svg', { x: into.x, y: into.y, width: into.width, height: into.height, viewBox: [crop.x, crop.y, crop.width, crop.height].map((value) => value * CROP_SCALE).join(' '), preserveAspectRatio: 'none', overflow: 'hidden' });
    viewport.dataset.testid = 'draw-cropped';
    viewport.append(shape('image', { href: data, x: 0, y: 0, width: CROP_SCALE, height: CROP_SCALE, preserveAspectRatio: 'none' }));
    return viewport;
  }
  const views = new Map(); // id -> { item, element, delta }
  let draft = null, draftView = null; // the stroke or shape being drawn, and its SVG
  let editing = null; // the text being written: { item, textarea, fresh }
  let cropping = null; // the picture being cropped: { id, frame (all of it), box (the part kept), in its own frame }
  let frame = 0;
  let layoutDue = true;
  let stopped = false; // (taken down: what was still on its way, as the fonts being ready, draws nothing)
  const schedule = () => { if (!frame && !stopped) frame = requestAnimationFrame(render); };
  const relayout = () => { layoutDue = true; schedule(); };
  function render() {
    frame = 0;
    if (!texts) return;
    attach();
    if (layoutDue && items.length && !hidden) { layoutDue = false; measureDeltas(); }
    const shownIds = new Set();
    const order = { markers: [], ink: [] };
    for (const item of hidden ? [] : items) {
      shownIds.add(item.id);
      let view = views.get(item.id);
      if (!view || view.item !== item) {
        const element = build(item);
        if (view) view.element.replaceWith(element);
        view = { item, element, delta: null };
        views.set(item.id, view);
      }
      const delta = deltas.get(item.id) || null;
      if (delta !== view.delta) {
        view.delta = delta;
        if (delta) view.element.setAttribute('transform', `translate(${delta.dx} ${delta.dy})`);
        else view.element.removeAttribute('transform');
      }
      view.element.style.visibility = (editing && editing.item && editing.item.id === item.id) || (cropping && cropping.id === item.id) ? 'hidden' : '';
      order[item.kind === 'marker' ? 'markers' : 'ink'].push(view.element);
    }
    for (const [id, view] of views) if (!shownIds.has(id)) { view.element.remove(); views.delete(id); }
    if (draftView && (!draft || draftView.item !== draft || draftView.stale)) { draftView.element.remove(); draftView = null; }
    if (draft) {
      if (!draftView) draftView = { item: draft, element: build(draft) };
      order[draft.kind === 'marker' ? 'markers' : 'ink'].push(draftView.element);
    }
    arrange(markers, order.markers, null);
    arrange(ink, order.ink, definitions);
    markers.classList.toggle('dusk', items.some((item) => item.kind === 'marker') && pageIsDark());
    if (drawing) paintOverlay();
  }
  // The layer's children in this order (moved only when they aren't: no work when nothing changed).
  function arrange(layer, elements, first) {
    let node = first ? first.nextSibling : layer.firstChild;
    for (const element of elements) {
      if (node === element) { node = node.nextSibling; continue; }
      layer.insertBefore(element, node);
    }
  }
  let darkCache = null;
  function pageIsDark() {
    if (darkCache !== null) return darkCache;
    darkCache = false;
    for (const element of [document.body, root]) {
      if (!element) continue;
      const match = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/.exec(getComputedStyle(element).backgroundColor || '');
      const alpha = match && match[4] !== undefined ? parseFloat(match[4]) / (match[4].endsWith('%') ? 100 : 1) : 1;
      if (!match || alpha < 0.5) continue;
      darkCache = (0.2126 * match[1] + 0.7152 * match[2] + 0.0722 * match[3]) / 255 < 0.4;
      break;
    }
    return darkCache;
  }

  // ---------------------------------------------------------------- the selection, handles and snapping guides
  let guides = { lines: [], points: [] };
  let marquee = null;
  let hovered = null;
  const padOf = (item) => SELECTION_PAD + (item.kind === 'text' || item.kind === 'image' ? 0 : item.strokeWidth / 2);
  const padded = (of, pad) => ({ left: of.left - pad, top: of.top - pad, right: of.right + pad, bottom: of.bottom + pad, width: of.width + 2 * pad, height: of.height + 2 * pad });
  const middleOf = (of) => ({ x: of.left + of.width / 2, y: of.top + of.height / 2 });
  const isEnds = (item) => item.kind === 'line' || item.kind === 'arrow';
  const middleOfEnds = (item) => ({ x: (item.points[0] + item.points[2]) / 2, y: (item.points[1] + item.points[3]) / 2 });
  // (an angle of its own: a box's turn, the way a line or an arrow points; a free stroke has none)
  const hasAngle = (item) => !isPointKind(item.kind) || isEnds(item);
  // (turned off its own upright: a box; a line or an arrow neither level nor upright)
  const crooked = (item) => (isEnds(item) ? angleOf(item) % 90 !== 0 : !!rotationOf(item));
  function selectionBox() {
    const chosen = selectedItems().map(shown);
    return chosen.length ? union(chosen.map(boundsOf)) : null;
  }
  // What the selection's handles are around: { box (padded), angle, middle (what it turns about) }. A single boxed object:
  // its own box, turned as it is; else the box around them all (while they are being turned: that box, turned with them).
  function selectionFrame() {
    const chosen = selectedItems().map(shown);
    if (!chosen.length) return null;
    if (chosen.length === 1 && !isPointKind(chosen[0].kind)) {
      const own = localBoundsOf(chosen[0]);
      return { box: padded(own, padOf(chosen[0])), angle: rotationOf(chosen[0]), middle: middleOf(own) };
    }
    const pad = chosen.length === 1 ? padOf(chosen[0]) : SELECTION_PAD;
    if (gesture && gesture.started && gesture.type === 'rotate') return { box: padded(gesture.box, pad), angle: gesture.turn || 0, middle: gesture.pivot };
    const box = selectionBox();
    return { box: padded(box, pad), angle: 0, middle: middleOf(box) };
  }
  const inFrame = (around, x, y) => turnPoint(x, y, around.middle.x, around.middle.y, around.angle);
  // A line's angle as its turning handle stands from it: on the side above it (so within a quarter turn of upright).
  const upright = (angle) => (angle > 90 ? angle - 180 : angle <= -90 ? angle + 180 : angle);
  // Where the selection's handles are: the two ends of a single line or arrow and the turning handle beside its middle,
  // else the eight around it and the turning handle over it ({ name, x, y, angle (of its frame) }).
  function handlePoints() {
    const chosen = selectedItems().map(shown);
    if (!chosen.length || cropping) return [];
    if (chosen.length === 1 && isEnds(chosen[0])) {
      const [x1, y1, x2, y2] = chosen[0].points, middle = middleOfEnds(chosen[0]), pad = padOf(chosen[0]);
      // (while it turns, the handle stays on the side it was taken from)
      const angle = gesture && gesture.started && gesture.type === 'rotate' && gesture.frame !== undefined ? gesture.frame + (gesture.turn || 0) : upright(angleOf(chosen[0]));
      const around = { middle, angle };
      return [
        { name: 'start', x: x1, y: y1, angle: 0 }, { name: 'end', x: x2, y: y2, angle: 0 },
        { name: 'rotate', ...inFrame(around, middle.x, middle.y - pad - TURN_HANDLE_GAP), angle, from: inFrame(around, middle.x, middle.y - pad) },
      ];
    }
    const around = selectionFrame();
    const points = anchorPoints(around.box).map((point, i) => ({ name: HANDLES[i], ...inFrame(around, point.x, point.y), angle: around.angle })).filter((point) => point.name);
    points.push({ name: 'rotate', ...inFrame(around, around.middle.x, around.box.top - TURN_HANDLE_GAP), angle: around.angle, from: inFrame(around, around.middle.x, around.box.top) });
    return points;
  }
  const handleAt = (x, y) => handlePoints().find((point) => Math.abs(point.x - x) <= HANDLE_REACH && Math.abs(point.y - y) <= HANDLE_REACH) || null;
  const handleCursor = (point) => (point.name === 'rotate' ? TURN_CURSOR : HANDLE_ANGLES[point.name] === undefined ? CURSORS[point.name] : resizeCursor(point.name, point.angle));
  function paintOverlay() {
    const parts = [];
    const outline = (box, pad, testid, color = ACCENT, dash = '') => {
      const element = shape('rect', { x: box.left - pad, y: box.top - pad, width: box.width + 2 * pad, height: box.height + 2 * pad, fill: 'none', stroke: color, 'stroke-width': 1.25, 'stroke-dasharray': dash, rx: 2 });
      element.dataset.testid = testid;
      parts.push(element);
    };
    // (a turned object: around it as it is turned)
    const outlineItem = (item, testid, color = ACCENT, dash = '') => {
      if (!rotationOf(item)) { outline(boundsOf(item), padOf(item), testid, color, dash); return; }
      const element = shape('polygon', { points: cornersOf(item, padOf(item)).map((point) => point.x + ',' + point.y).join(' '), fill: 'none', stroke: color, 'stroke-width': 1.25, 'stroke-dasharray': dash, 'stroke-linejoin': 'round' });
      element.dataset.testid = testid;
      parts.push(element);
    };
    if (cropping) { paintCrop(parts); overlay.replaceChildren(...parts); return; }
    if (hovered && !selected.has(hovered.id) && byId(hovered.id)) outlineItem(shown(byId(hovered.id)), 'draw-hover', tool === 'eraser' ? '#ef4444' : ACCENT, '3 3');
    const chosen = selectedItems().map(shown);
    for (const item of chosen) outlineItem(item, 'draw-selection', ACCENT, chosen.length > 1 ? '4 3' : '');
    if (chosen.length > 1) {
      const around = selectionFrame();
      const corners = [[around.box.left, around.box.top], [around.box.right, around.box.top], [around.box.right, around.box.bottom], [around.box.left, around.box.bottom]].map(([x, y]) => inFrame(around, x, y));
      const element = around.angle
        ? shape('polygon', { points: corners.map((point) => point.x + ',' + point.y).join(' '), fill: 'none', stroke: ACCENT, 'stroke-width': 1.25 })
        : shape('rect', { x: around.box.left - 2, y: around.box.top - 2, width: around.box.width + 4, height: around.box.height + 4, fill: 'none', stroke: ACCENT, 'stroke-width': 1.25, rx: 2 });
      element.dataset.testid = 'draw-selection-box';
      parts.push(element);
    }
    const turning = gesture && gesture.started && gesture.type === 'rotate';
    if (!gesture || !gesture.started || gesture.type !== 'move') {
      for (const point of handlePoints()) {
        if (turning && point.name !== 'rotate') continue;
        let element;
        if (point.name === 'rotate') {
          const stem = shape('line', { x1: point.from.x, y1: point.from.y, x2: point.x, y2: point.y, stroke: ACCENT, 'stroke-width': 1.25 });
          stem.dataset.testid = 'draw-rotate-stem';
          parts.push(stem);
          element = shape('circle', { cx: point.x, cy: point.y, r: HANDLE_SIZE / 2 + 1, fill: turning ? ACCENT : '#fff', stroke: ACCENT, 'stroke-width': 1.5 });
        } else if (point.name === 'start' || point.name === 'end') {
          element = shape('circle', { cx: point.x, cy: point.y, r: HANDLE_SIZE / 2 + 0.5, fill: '#fff', stroke: ACCENT, 'stroke-width': 1.5 });
        } else {
          element = shape('rect', { x: point.x - HANDLE_SIZE / 2, y: point.y - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE, rx: 2, fill: '#fff', stroke: ACCENT, 'stroke-width': 1.5 });
          if (point.angle) element.setAttribute('transform', `rotate(${point.angle} ${point.x} ${point.y})`);
        }
        element.dataset.testid = 'draw-handle';
        element.dataset.handle = point.name;
        parts.push(element);
      }
    }
    for (const line of guides.lines) {
      // (an alignment guide reaches a little past the objects it lines up, so it shows beside their edges)
      const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) || 1, reach = line.kind === 'spacing' ? 0 : 12 / length;
      const x1 = line.x1 - (line.x2 - line.x1) * reach, y1 = line.y1 - (line.y2 - line.y1) * reach, x2 = line.x2 + (line.x2 - line.x1) * reach, y2 = line.y2 + (line.y2 - line.y1) * reach;
      const element = shape('line', { x1, y1, x2, y2, stroke: GUIDE, 'stroke-width': 1.25, 'stroke-dasharray': line.kind === 'center' ? '5 4' : '' });
      element.dataset.testid = 'draw-guide';
      element.dataset.kind = line.kind;
      parts.push(element);
      if (line.kind === 'spacing') {
        const vertical = line.x1 === line.x2;
        for (const [x, y] of [[line.x1, line.y1], [line.x2, line.y2]]) parts.push(shape('line', vertical ? { x1: x - 4, y1: y, x2: x + 4, y2: y, stroke: GUIDE } : { x1: x, y1: y - 4, x2: x, y2: y + 4, stroke: GUIDE }));
      }
    }
    for (const point of guides.points) {
      const element = shape('path', { d: `M${point.x - 3} ${point.y - 3}l6 6m0 -6l-6 6`, stroke: GUIDE, 'stroke-width': 1.5, 'stroke-linecap': 'round' });
      element.dataset.testid = 'draw-snap-point';
      parts.push(element);
    }
    if (marquee) {
      const element = shape('rect', { x: marquee.left, y: marquee.top, width: marquee.width, height: marquee.height, fill: 'rgba(59, 130, 246, 0.08)', stroke: ACCENT, 'stroke-width': 1 });
      element.dataset.testid = 'draw-marquee';
      parts.push(element);
    }
    if (turning && gesture.readout) parts.push(angleReadout(gesture.readout));
    overlay.replaceChildren(...parts);
  }
  const degrees = (angle) => Math.round(angle * 10) / 10 + '\u00b0';
  // The angle being turned to, by the pointer.
  function angleReadout({ angle, x, y }) {
    const group = shape('g', { transform: `translate(${Math.round(x + 18)} ${Math.round(y + 18)})` });
    group.dataset.testid = 'draw-angle';
    const label = degrees(angle);
    const width = 14 + label.length * 7.4;
    group.append(shape('rect', { x: 0, y: 0, width, height: 22, rx: 6, fill: 'rgba(23, 25, 33, 0.92)' }));
    const text = shape('text', { x: width / 2, y: 11.5, fill: '#fff', 'font-size': 12, 'font-weight': 600, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-family': 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' });
    text.dataset.testid = 'draw-angle-value';
    text.textContent = label;
    group.append(text);
    return group;
  }
  // The picture being cropped: all of it dimmed, the part kept bright, framed, with a grid of thirds and its handles.
  function paintCrop(parts) {
    const place = cropPlace();
    if (!place) return;
    const { item, own, angle, middle } = place, { frame: whole, box: kept } = cropping;
    const group = shape('g', { transform: (angle ? `rotate(${angle} ${middle.x} ${middle.y}) ` : '') + `translate(${own.left} ${own.top})` });
    group.dataset.testid = 'draw-crop-area';
    const data = imageData.get(item.image);
    if (data) {
      const full = shape('g', { opacity: item.opacity < 1 ? item.opacity : '' });
      full.append(picture(data, { x: whole.left, y: whole.top, width: whole.width, height: whole.height }, { x: 0, y: 0, width: 1, height: 1 }));
      group.append(full);
    }
    const rectangle = (of) => `M${of.left} ${of.top}H${of.right}V${of.bottom}H${of.left}Z`;
    const veil = shape('path', { d: rectangle(whole) + rectangle(kept), 'fill-rule': 'evenodd', fill: 'rgba(12, 14, 22, 0.58)' });
    veil.dataset.testid = 'draw-crop-veil';
    const edge = shape('path', { d: rectangle(whole), fill: 'none', stroke: 'rgba(255, 255, 255, 0.5)', 'stroke-width': 1, 'stroke-dasharray': '4 4' });
    edge.dataset.testid = 'draw-crop-frame';
    const box = shape('rect', { x: kept.left, y: kept.top, width: kept.width, height: kept.height, fill: 'none', stroke: '#fff', 'stroke-width': 1.5 });
    box.dataset.testid = 'draw-crop-box';
    const thirds = [1, 2].map((i) => `M${kept.left + (kept.width * i) / 3} ${kept.top}V${kept.bottom}M${kept.left} ${kept.top + (kept.height * i) / 3}H${kept.right}`).join('');
    const grid = shape('path', { d: thirds, stroke: 'rgba(255, 255, 255, 0.55)', 'stroke-width': 0.75 });
    grid.dataset.testid = 'draw-crop-grid';
    group.append(veil, edge, grid, box);
    const arm = Math.min(14, kept.width / 3, kept.height / 3);
    for (const point of cropHandles(kept)) {
      const across = point.name.includes('w') ? 1 : point.name.includes('e') ? -1 : 0, down = point.name.includes('n') ? 1 : point.name.includes('s') ? -1 : 0;
      const d = across && down
        ? `M${point.x} ${point.y + down * arm}V${point.y}H${point.x + across * arm}`
        : across ? `M${point.x} ${point.y - arm / 2}V${point.y + arm / 2}` : `M${point.x - arm / 2} ${point.y}H${point.x + arm / 2}`;
      const shadow = shape('path', { d, fill: 'none', stroke: 'rgba(0, 0, 0, 0.35)', 'stroke-width': 6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      shadow.dataset.testid = 'draw-crop-handle-shadow';
      const handle = shape('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      handle.dataset.testid = 'draw-crop-handle';
      handle.dataset.handle = point.name;
      group.append(shadow, handle);
    }
    parts.push(group);
  }

  // ---------------------------------------------------------------- changes, undo and saving
  function remember() {
    undoStack.push({ items, selected: [...selected] });
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack = [];
    paintHistory();
  }
  function restore(from, to) {
    const state = from.pop();
    if (!state) return;
    to.push({ items, selected: [...selected] });
    items = state.items;
    selected = new Set(state.selected.filter((id) => items.some((item) => item.id === id)));
    changed();
  }
  const undo = () => { if (cropping) { cancelCrop(); return; } closeEditor(); restore(undoStack, redoStack); };
  const redo = () => { cancelCrop(); closeEditor(); restore(redoStack, undoStack); };
  // Something changed: drawn again, its style panel and buttons up to date, kept soon.
  function changed() {
    relayout();
    paintPanel();
    paintHistory();
    scheduleSave();
    watch();
  }
  let saveTimer = 0, saving = false, saveAgain = false, privateSaid = false;
  function scheduleSave() {
    if (privateWindow || !texts) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_MILLISECONDS);
  }
  // What changed since the last save, to the background: objects new or changed, ids gone, images not kept yet.
  async function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (privateWindow) return;
    if (saving) { saveAgain = true; return; }
    const put = [], images = {}, now = new Set();
    for (const item of items) {
      now.add(item.id);
      if (saved.get(item.id) === item) continue;
      put.push(item);
      if (item.kind === 'image' && !storedImages.has(item.image) && imageData.has(item.image)) images[item.image] = imageData.get(item.image);
    }
    const remove = [...saved.keys()].filter((id) => !now.has(id));
    if (!put.length && !remove.length) return;
    saving = true;
    const answer = await ask({ action: 'save', key: pageKey, put, remove, images }).catch(() => null);
    saving = false;
    if (answer && answer.moved) { saveAgain = false; loadState(); return; }
    if (answer && answer.tooBig) showToast(texts.tooBig);
    else if (answer && answer.failed) showToast(answer.quota ? texts.storageFull : texts.saveFailed); // (kept on the page: the next change tries again)
    else if (answer && typeof answer.rev === 'string') {
      for (const item of put) saved.set(item.id, item);
      for (const id of remove) saved.delete(id);
      storedImages = new Set(answer.images || []);
      lastRevision = answer.rev;
      if (answer.full) showToast(texts.full);
    }
    if (saveAgain) { saveAgain = false; save(); }
  }
  // The objects in their order again, each numbered by its place (only those whose place changed are new).
  function renumber() {
    items = items.map((item, i) => (item.z === i ? item : { ...item, z: i }));
  }
  const nextZ = () => (items.length ? items[items.length - 1].z + 1 : 0);
  const roomFor = (count) => {
    if (items.length + count <= ITEMS_MAX) return true;
    showToast(texts.full);
    return false;
  };

  // ---------------------------------------------------------------- the pointer on the drawing layer
  let gesture = null;
  const pagePoint = (event) => { const box = host.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  // The other objects to snap to (those near the window), and the window's and the page's centre lines.
  function snapTargets() {
    const box = host.getBoundingClientRect(), page = pageSize();
    const view = { left: -box.left, top: -box.top, right: -box.left + window.innerWidth, bottom: -box.top + window.innerHeight };
    const near = (of) => of.right >= view.left - 400 && of.left <= view.right + 400 && of.bottom >= view.top - 400 && of.top <= view.bottom + 400;
    const others = items.filter((item) => !selected.has(item.id)).map((item) => boundsOf(shown(item))).filter(near).slice(-200);
    const middleX = view.left + (view.right - view.left) / 2, middleY = view.top + (view.bottom - view.top) / 2;
    return {
      others,
      lines: {
        x: [{ value: middleX, from: view.top, to: view.bottom }, ...(Math.abs(page.width / 2 - middleX) > 1 ? [{ value: page.width / 2, from: view.top, to: view.bottom }] : [])],
        y: [{ value: middleY, from: view.left, to: view.right }],
      },
    };
  }
  // A pen's pressure, else (a mouse, a finger) one from the speed: a quick stroke thins, a slow one swells a little.
  function pressureOf(event, last) {
    if (event.pointerType === 'pen' && event.pressure > 0) return event.pressure;
    if (!last) return 0.55;
    const speed = Math.hypot(event.clientX - last.clientX, event.clientY - last.clientY) / Math.max(1, (event.timeStamp || 0) - (last.timeStamp || 0));
    return clamp(0.62 - speed * 0.05, 0.32, 0.62);
  }
  function onPointerDown(event) {
    if (event.button !== 0 || gesture) return;
    if (editing) { closeEditor(); event.preventDefault(); return; }
    hideTip();
    event.preventDefault(); // (the mouse's own focus change would take it from a text being opened)
    surface.focus({ preventScroll: true });
    try { surface.setPointerCapture(event.pointerId); } catch {}
    const point = pagePoint(event);
    const base = { pointerId: event.pointerId, start: point, started: false, shift: event.shiftKey };
    if (cropping) {
      // (a press on a handle crops; in the picture, moves the part kept; anywhere else, the crop is done)
      const place = cropPlace();
      const local = place ? cropPoint(place, point) : null;
      const handle = local ? cropHandleAt(local) : null;
      if (handle) gesture = { ...base, type: 'crop', handle: handle.name, local, from: cropping.box };
      else if (local && inside(cropping.frame, local)) gesture = { ...base, type: 'crop-pan', local, from: cropping.box };
      if (gesture) { schedule(); return; }
      applyCrop();
    }
    if (tool === 'pen' || tool === 'marker') {
      if (!roomFor(1)) return;
      const style = styles[tool];
      draft = { id: newId(), kind: tool, draft: true, ...style, points: [point.x, point.y], ...(tool === 'pen' && { pressures: [pressureOf(event, null)] }) };
      gesture = { ...base, type: 'stroke', last: { clientX: event.clientX, clientY: event.clientY, timeStamp: event.timeStamp } };
    } else if (tool === 'line' || tool === 'arrow') {
      if (!roomFor(1)) return;
      draft = { id: newId(), kind: tool, draft: true, ...styles[tool], points: [point.x, point.y, point.x, point.y] };
      gesture = { ...base, type: 'shape' };
    } else if (tool === 'rect' || tool === 'ellipse') {
      if (!roomFor(1)) return;
      draft = { id: newId(), kind: tool, draft: true, ...styles[tool], x: point.x, y: point.y, width: 1, height: 1 };
      gesture = { ...base, type: 'shape' };
    } else if (tool === 'text') {
      const target = topAt(shownItems(), point.x, point.y, 4);
      if (target && target.kind === 'text') openEditor(byId(target.id));
      else openEditor(null, point);
      return;
    } else if (tool === 'eraser') {
      gesture = { ...base, type: 'erase', erased: false };
      erase(point);
    } else if (tool === 'select') {
      const handle = handleAt(point.x, point.y);
      if (handle) gesture = { ...base, type: handle.name === 'rotate' ? 'rotate' : handle.name === 'start' || handle.name === 'end' ? 'end' : 'resize', handle: handle.name };
      else {
        const target = topAt(shownItems(), point.x, point.y, 4);
        const box = !event.shiftKey && selected.size ? selectionBox() : null;
        if (!target && box && point.x >= box.left - SELECTION_PAD && point.x <= box.right + SELECTION_PAD && point.y >= box.top - SELECTION_PAD && point.y <= box.bottom + SELECTION_PAD) {
          gesture = { ...base, type: 'move' }; // (inside the selection: it moves, even where it has no ink)
        } else if (target) {
          if (event.shiftKey) {
            if (selected.has(target.id)) selected.delete(target.id); else selected.add(target.id);
            gesture = { ...base, type: 'move', toggled: true };
          } else {
            if (!selected.has(target.id)) selected = new Set([target.id]);
            gesture = { ...base, type: 'move' };
          }
          announce(target);
        } else {
          gesture = { ...base, type: 'marquee', before: event.shiftKey ? new Set(selected) : new Set() };
          if (!event.shiftKey) selected.clear();
        }
      }
      paintPanel();
    }
    schedule();
  }
  function onPointerMove(event) {
    if (!gesture) { hover(event); return; }
    if (event.pointerId !== gesture.pointerId) return;
    const point = pagePoint(event);
    if (!gesture.started) {
      if (gesture.type !== 'stroke' && gesture.type !== 'erase' && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < DRAG_START) return;
      gesture.started = true;
      begin(gesture);
    }
    const free = event.altKey;
    switch (gesture.type) {
      case 'stroke': {
        const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
        for (const one of events.length ? events : [event]) {
          const at = pagePoint(one), points = draft.points;
          if (points.length >= POINTS_MAX * 2) break;
          if (Math.hypot(at.x - points[points.length - 2], at.y - points[points.length - 1]) < 0.75) continue;
          points.push(Math.round(at.x * 10) / 10, Math.round(at.y * 10) / 10);
          if (draft.pressures) draft.pressures.push(pressureOf(one, gesture.last));
          gesture.last = { clientX: one.clientX, clientY: one.clientY, timeStamp: one.timeStamp };
        }
        if (draftView) draftView.stale = true; // (drawn again with its new points)
        break;
      }
      case 'shape': draft = { ...shapeTo(draft, gesture.start, point, event.shiftKey), draft: true }; break;
      case 'erase': erase(point); break;
      case 'marquee': {
        const left = Math.min(gesture.start.x, point.x), top = Math.min(gesture.start.y, point.y), right = Math.max(gesture.start.x, point.x), bottom = Math.max(gesture.start.y, point.y);
        marquee = { left, top, right, bottom, width: right - left, height: bottom - top };
        selected = new Set([...gesture.before, ...inMarquee(shownItems(), marquee).map((item) => item.id)]);
        paintPanel();
        break;
      }
      case 'move': {
        let dx = point.x - gesture.start.x, dy = point.y - gesture.start.y;
        guides = { lines: [], points: [] };
        if (!free && gesture.box) {
          const box = gesture.box, candidate = { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy, width: box.width, height: box.height };
          const snap = snapMove(candidate, gesture.targets.others, { lines: gesture.targets.lines });
          dx += snap.dx;
          dy += snap.dy;
          guides = { lines: snap.guides, points: snap.markers };
        }
        items = items.map((item) => (gesture.origin.has(item.id) ? moved(gesture.origin.get(item.id), dx, dy) : item));
        break;
      }
      case 'resize': {
        const dx = point.x - gesture.start.x, dy = point.y - gesture.start.y;
        const keepAspect = gesture.keepAspect !== event.shiftKey;
        if (gesture.turned) { // (one turned object: in its own frame, no snapping)
          const origin = gesture.turned;
          items = items.map((item) => (item.id === origin.id ? resizeTurned(origin, gesture.handle, dx, dy, { keepAspect }) : item));
          break;
        }
        let box = resizeBox(gesture.box, gesture.handle, dx, dy, { keepAspect });
        guides = { lines: [], points: [] };
        if (!free) {
          const snap = snapResize(box, gesture.handle, gesture.targets.others, { lines: gesture.targets.lines, keepAspect });
          box = snap.box;
          guides = { lines: snap.guides, points: snap.markers };
        }
        items = items.map((item) => (gesture.origin.has(item.id) ? resized(gesture.origin.get(item.id), gesture.box, box) : item));
        break;
      }
      case 'end': {
        const origin = gesture.origin.values().next().value, [x1, y1, x2, y2] = origin.points;
        const fixed = gesture.handle === 'start' ? [x2, y2] : [x1, y1];
        let at = event.shiftKey ? angled(fixed, point) : point;
        guides = { lines: [], points: [] };
        if (!free && !event.shiftKey) {
          const snap = snapMove({ left: at.x, top: at.y, right: at.x, bottom: at.y, width: 0, height: 0 }, gesture.targets.others, { lines: gesture.targets.lines });
          at = { x: at.x + snap.dx, y: at.y + snap.dy };
          guides = { lines: snap.guides, points: snap.markers };
        }
        const points = gesture.handle === 'start' ? [at.x, at.y, x2, y2] : [x1, y1, at.x, at.y];
        items = items.map((item) => (item.id === origin.id ? { ...origin, points: points.map((value) => Math.round(value * 10) / 10) } : item));
        break;
      }
      case 'rotate': {
        // (Shift: to steps of 15°; near a quarter turn, to it, unless Alt; one object's own angle, several: how far they turned)
        const turn = (Math.atan2(point.y - gesture.pivot.y, point.x - gesture.pivot.x) - gesture.from) * 180 / Math.PI;
        const angle = event.shiftKey ? snapAngle(gesture.base + turn, { step: TURN_STEP }) : snapAngle(gesture.base + turn, { near: free ? 0 : TURN_SNAP });
        gesture.turn = normalAngle(angle - gesture.base);
        gesture.readout = { angle, x: point.x, y: point.y };
        items = items.map((item) => (gesture.origin.has(item.id) ? rotated(gesture.origin.get(item.id), gesture.pivot, gesture.turn) : item));
        break;
      }
      case 'crop':
      case 'crop-pan': {
        const place = cropPlace();
        if (!place) break;
        const local = cropPoint(place, point), dx = local.x - gesture.local.x, dy = local.y - gesture.local.y;
        cropping.box = gesture.type === 'crop'
          ? resizeCrop(gesture.from, cropping.frame, gesture.handle, dx, dy, { keepAspect: event.shiftKey, minimum: CROP_MINIMUM })
          : panCrop(gesture.from, cropping.frame, dx, dy);
        break;
      }
    }
    schedule();
  }
  // A drag on the selection starts: one change to undo, the objects taken where they are shown, the others to snap to.
  function begin(of) {
    if (of.type === 'move' || of.type === 'resize' || of.type === 'end' || of.type === 'rotate') {
      if (of.toggled && !selected.size) { of.type = 'none'; return; }
      remember();
      bake(selected);
      of.origin = new Map(selectedItems().map((item) => [item.id, item]));
      of.box = union([...of.origin.values()].map(boundsOf));
      of.targets = snapTargets();
      const list = [...of.origin.values()], lone = list.length === 1 ? list[0] : null;
      // (several objects, some turned: stretched evenly, as unevenly would skew them)
      of.keepAspect = list.some((item) => item.kind === 'image' || item.kind === 'text') || (list.length > 1 && list.some(rotationOf));
      if (of.type === 'resize' && lone && rotationOf(lone)) of.turned = lone;
      if (of.type === 'rotate') {
        // (a line or an arrow: about its middle, from the angle it stands at)
        of.pivot = lone && isEnds(lone) ? middleOfEnds(lone) : middleOf(of.box);
        of.base = lone ? angleOf(lone) : 0;
        if (lone && isEnds(lone)) of.frame = upright(of.base);
        of.from = Math.atan2(of.start.y - of.pivot.y, of.start.x - of.pivot.x);
        of.turn = 0;
      }
      hideTip();
    }
  }
  function onPointerUp(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const ended = gesture;
    gesture = null;
    guides = { lines: [], points: [] };
    marquee = null;
    try { surface.releasePointerCapture(event.pointerId); } catch {}
    if (ended.type === 'stroke') finishStroke();
    else if (ended.type === 'shape') finishShape(ended);
    else if (ended.started && (ended.type === 'move' || ended.type === 'resize' || ended.type === 'end' || ended.type === 'rotate')) {
      items = items.map((item) => (ended.origin.has(item.id) ? settle(item) : item));
      changed();
    } else if (ended.type === 'erase' && ended.erased) changed();
    paintPanel();
    schedule();
  }
  function onPointerCancel(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const ended = gesture;
    gesture = null;
    draft = null;
    guides = { lines: [], points: [] };
    marquee = null;
    if (ended.started && ended.origin) { const state = undoStack.pop(); if (state) { items = state.items; paintHistory(); } }
    schedule();
  }
  // A shape from where it was started to where the pointer is (Shift: a square, a circle, a line at 15° steps).
  function shapeTo(of, start, point, even) {
    if (of.kind === 'line' || of.kind === 'arrow') {
      const at = even ? angled([start.x, start.y], point) : point;
      return { ...of, points: [start.x, start.y, at.x, at.y] };
    }
    let width = point.x - start.x, height = point.y - start.y;
    if (even) { const side = Math.max(Math.abs(width), Math.abs(height)); width = Math.sign(width || 1) * side; height = Math.sign(height || 1) * side; }
    return { ...of, x: Math.min(start.x, start.x + width), y: Math.min(start.y, start.y + height), width: Math.max(1, Math.abs(width)), height: Math.max(1, Math.abs(height)) };
  }
  function angled([x, y], point) {
    const step = Math.PI / 12, angle = Math.round(Math.atan2(point.y - y, point.x - x) / step) * step, length = Math.hypot(point.x - x, point.y - y);
    return { x: x + Math.cos(angle) * length, y: y + Math.sin(angle) * length };
  }
  const finalItem = (item) => { const { draft: _, ...rest } = item; return settle({ ...rest, z: nextZ(), t: Date.now() }); };
  function finishStroke() {
    const stroke = draft;
    draft = null;
    if (!stroke) return;
    if (stroke.points.length === 2) stroke.points.push(stroke.points[0] + 0.1, stroke.points[1]); // (a dot)
    const kept = simplify(stroke.points, stroke.kind === 'marker' ? 0.9 : 0.4);
    const points = [], pressures = [];
    for (const i of kept) { points.push(stroke.points[i * 2], stroke.points[i * 2 + 1]); if (stroke.pressures) pressures.push(Math.round(stroke.pressures[i] * 100) / 100); }
    remember();
    items = [...items, finalItem({ ...stroke, points, ...(stroke.pressures && { pressures }) })];
    changed();
  }
  function finishShape(ended) {
    let of = draft;
    draft = null;
    if (!of) return;
    if (!ended.started) { // (a click: one of a usual size, there)
      const { x, y } = ended.start;
      of = of.kind === 'line' || of.kind === 'arrow' ? { ...of, points: [x, y, x + 120, y] } : { ...of, x: x - 70, y: y - 45, width: 140, height: 90 };
    } else if (of.kind === 'line' || of.kind === 'arrow' ? Math.hypot(of.points[2] - of.points[0], of.points[3] - of.points[1]) < 2 : of.width < 2 && of.height < 2) return;
    remember();
    const item = finalItem(of);
    items = [...items, item];
    changed();
    if (!ended.started) { setTool('select'); selected = new Set([item.id]); paintPanel(); }
  }
  function erase(point) {
    const shownList = shownItems();
    const gone = new Set();
    for (const item of shownList) if (hit(item, point.x, point.y, 6)) gone.add(item.id);
    if (!gone.size) return;
    if (!gesture.erased) { remember(); gesture.erased = true; }
    items = items.filter((item) => !gone.has(item.id));
    for (const id of gone) selected.delete(id);
    hovered = null;
    schedule();
  }
  // Without a press: the cursor says what a press would do (resize, move); the object under it is outlined.
  function hover(event) {
    if (cropping) {
      const place = cropPlace(), local = place ? cropPoint(place, pagePoint(event)) : null;
      const handle = local ? cropHandleAt(local) : null;
      surface.style.cursor = handle ? resizeCursor(handle.name, place.angle) : local && inside(cropping.frame, local) ? 'move' : '';
      return;
    }
    if (tool !== 'select' && tool !== 'eraser') return;
    const point = pagePoint(event);
    const handle = tool === 'select' ? handleAt(point.x, point.y) : null;
    const target = handle ? null : topAt(shownItems(), point.x, point.y, 4);
    surface.style.cursor = handle ? handleCursor(handle) : target && tool === 'select' ? 'move' : '';
    const next = target ? { id: target.id } : null;
    if ((next && next.id) !== (hovered && hovered.id)) { hovered = next; schedule(); }
  }

  // ---------------------------------------------------------------- text
  let measurer = null;
  function measure(text, fontSize, font) {
    const lines = textLines(text);
    let width = 0;
    if (!measurer && typeof OffscreenCanvas === 'function') { try { measurer = new OffscreenCanvas(1, 1).getContext('2d'); } catch {} }
    if (measurer) {
      measurer.font = `${fontSize}px ${FONTS[font] || FONTS.sans}`;
      for (const line of lines) width = Math.max(width, measurer.measureText(line).width);
    } else width = Math.max(...lines.map((line) => line.length)) * fontSize * 0.56;
    return { width: Math.max(Math.ceil(width) + 2, fontSize * 0.6), height: Math.ceil(lines.length * fontSize * LINE_HEIGHT) };
  }
  // Writing a text: a new one where the page was clicked, or one there (its box).
  function openEditor(item, at = null) {
    if (!item && !roomFor(1)) return;
    const style = item || styles.text;
    const textarea = make('textarea', 'editor', 'draw-text-editor');
    textarea.spellcheck = true;
    textarea.wrap = 'off';
    textarea.placeholder = texts.placeholder;
    textarea.setAttribute('aria-label', texts.tools.text);
    textarea.maxLength = TEXT_MAX;
    textarea.value = item ? item.text : '';
    const position = item ? shown(item) : { x: at.x, y: at.y - (style.fontSize * LINE_HEIGHT) / 2 };
    Object.assign(textarea.style, {
      left: position.x + 'px', top: position.y + 'px', color: style.stroke, fontSize: style.fontSize + 'px', fontFamily: FONTS[style.font] || FONTS.sans, opacity: String(style.opacity ?? 1),
    });
    if (item && rotationOf(item)) Object.assign(textarea.style, { transformOrigin: `${item.width / 2}px ${item.height / 2}px`, transform: `rotate(${rotationOf(item)}deg)` });
    editing = { item, textarea, x: position.x, y: position.y };
    const fit = () => {
      const size = measure(textarea.value || texts.placeholder, style.fontSize, style.font);
      textarea.style.width = size.width + style.fontSize + 'px';
      textarea.style.height = size.height + 'px';
    };
    fit();
    textarea.addEventListener('input', fit);
    textarea.addEventListener('blur', () => { if (editing && editing.textarea === textarea) closeEditor(); });
    textLayer.append(textarea);
    textarea.focus({ preventScroll: true });
    if (item) textarea.select();
    schedule();
  }
  // The text written: kept (an empty one goes).
  function closeEditor() {
    if (!editing) return;
    const { item, textarea, x, y } = editing;
    editing = null;
    textarea.remove();
    const text = textarea.value.replace(/\s+$/, '').slice(0, TEXT_MAX);
    if (item && text === item.text) { schedule(); return; }
    if (!text.trim()) {
      if (item) { remember(); items = items.filter((other) => other.id !== item.id); selected.delete(item.id); changed(); }
      schedule();
      return;
    }
    const style = item || styles.text;
    const size = measure(text, style.fontSize, style.font);
    remember();
    if (item) {
      bake(new Set([item.id]));
      items = items.map((other) => (other.id === item.id ? settle(regrown({ ...other, text }, size.width, size.height)) : other));
    } else {
      const fresh = finalItem({ id: newId(), kind: 'text', ...styles.text, text, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...size });
      items = [...items, fresh];
    }
    changed();
    if (drawing) surface.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- pictures
  const readFile = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  // A picture made small enough to keep: at most IMAGE_SIDE pixels on its longest side, WebP (JPEG where WebP can't be
  // written), a little smaller and plainer until it fits; null when even that is too big.
  async function encode(blob) {
    const bitmap = await createImageBitmap(blob);
    const natural = { width: bitmap.width, height: bitmap.height };
    let scale = Math.min(1, IMAGE_SIDE / Math.max(natural.width, natural.height));
    try {
      for (let tries = 0; tries < 5; tries++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(natural.width * scale));
        canvas.height = Math.max(1, Math.round(natural.height * scale));
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.85, 0.74, 0.6]) {
          let data = canvas.toDataURL('image/webp', quality);
          if (!data.startsWith('data:image/webp')) {
            const flat = document.createElement('canvas');
            flat.width = canvas.width;
            flat.height = canvas.height;
            const paper = flat.getContext('2d');
            paper.fillStyle = '#fff';
            paper.fillRect(0, 0, flat.width, flat.height);
            paper.drawImage(canvas, 0, 0);
            data = flat.toDataURL('image/jpeg', quality);
          }
          if (data.length <= IMAGE_MAX) return { data, natural };
        }
        scale *= 0.7;
      }
    } finally { if (typeof bitmap.close === 'function') bitmap.close(); }
    return null;
  }
  const pageBytes = () => JSON.stringify(items).length + [...new Set(items.filter((item) => item.kind === 'image').map((item) => item.image))].reduce((total, id) => total + (imageData.get(id) || '').length, 0);
  // A picture put on the page (from the file picker, the clipboard, or dropped there), at `at` or the middle of the window.
  async function insertImage(blob, at = null) {
    if (!roomFor(1)) return;
    if (!blob || !/^image\//.test(blob.type || '')) { showToast(texts.imageFailed); return; }
    let encoded = null;
    try {
      // (made smaller by the background, to Settings -> Storage's largest side; here when it can't)
      const answer = privateWindow ? null : await ask({ action: 'picture', data: await readFile(blob) }).catch(() => null);
      if (answer && answer.tooBig) { showToast(texts.imageTooBig); return; }
      if (answer && typeof answer.data === 'string') {
        encoded = { data: answer.data, natural: { width: answer.width, height: answer.height } };
        if (answer.reduced) showToast(answer.reduced);
      } else {
        encoded = blob.size <= IMAGE_MAX * 0.7 && /^image\/(webp|jpeg)$/.test(blob.type) && typeof createImageBitmap !== 'function'
          ? { data: await readFile(blob), natural: null }
          : await encode(blob);
      }
    } catch { showToast(texts.imageFailed); return; }
    if (!encoded) { showToast(texts.imageTooBig); return; }
    if (pageBytes() + encoded.data.length > PAGE_MAX) { showToast(texts.tooBig); return; }
    const box = host.getBoundingClientRect();
    const natural = encoded.natural || { width: 320, height: 240 };
    const scale = Math.min(1, (window.innerWidth * 0.5) / natural.width, (window.innerHeight * 0.6) / natural.height, 640 / natural.width);
    const width = Math.max(8, Math.round(natural.width * scale)), height = Math.max(8, Math.round(natural.height * scale));
    const middle = at || { x: window.innerWidth / 2 - box.left, y: window.innerHeight / 2 - box.top };
    const page = pageSize();
    const id = newId(), imageId = newId();
    imageData.set(imageId, encoded.data);
    remember();
    const item = finalItem({ id, kind: 'image', image: imageId, ...styles.image, x: clamp(Math.round(middle.x - width / 2), 0, page.width - width), y: Math.max(0, Math.round(middle.y - height / 2)), width, height });
    items = [...items, item];
    setTool('select');
    selected = new Set([id]);
    changed();
  }
  function pickImage() {
    fileInput.value = '';
    fileInput.click();
  }
  fileInput.addEventListener('change', () => { const file = fileInput.files && fileInput.files[0]; if (file) insertImage(file); });

  // ---------------------------------------------------------------- cropping a picture
  // The part of a picture kept is a window onto all of it (its `crop`): nothing of it is lost, it can be cropped again.
  // While cropping, the part kept and all of the picture are in the picture's own frame, from its box's top left corner
  // (so they stay right if the page moves it meanwhile).
  const lonePicture = () => { const chosen = selectedItems(); return chosen.length === 1 && chosen[0].kind === 'image' ? chosen[0] : null; };
  const inside = (of, point) => point.x >= of.left && point.x <= of.right && point.y >= of.top && point.y <= of.bottom;
  const fromCorner = (of, x, y) => ({ left: of.left - x, top: of.top - y, right: of.right - x, bottom: of.bottom - y, width: of.width, height: of.height });
  // Where the picture being cropped is now: { item (as shown), own (its box), angle, middle }.
  function cropPlace() {
    const item = cropping && byId(cropping.id);
    if (!item) return null;
    const current = shown(item), own = localBoundsOf(current);
    return { item: current, own, angle: rotationOf(current), middle: middleOf(own) };
  }
  // A point on the page, in the frame of the picture being cropped.
  function cropPoint(place, point) {
    const local = turnPoint(point.x, point.y, place.middle.x, place.middle.y, -place.angle);
    return { x: local.x - place.own.left, y: local.y - place.own.top };
  }
  const cropHandles = (of) => anchorPoints(of).map((point, i) => ({ name: HANDLES[i], ...point })).filter((point) => point.name);
  const cropHandleAt = (local) => cropHandles(cropping.box).find((one) => Math.abs(one.x - local.x) <= HANDLE_REACH + 2 && Math.abs(one.y - local.y) <= HANDLE_REACH + 2) || null;
  // Cropping the picture selected starts (a double click on it, Enter, the style panel's Crop).
  function startCrop() {
    const item = lonePicture();
    if (!item || cropping) return;
    closeEditor();
    const current = shown(item), own = localBoundsOf(current);
    cropping = { id: item.id, frame: fromCorner(pictureFrame(current), own.left, own.top), box: fromCorner(own, own.left, own.top) };
    hovered = null;
    hideTip();
    status.textContent = texts.cropHint;
    paintPanel();
    schedule();
  }
  function cancelCrop() {
    if (!cropping) return;
    cropping = null;
    surface.style.cursor = '';
    paintPanel();
    schedule();
  }
  // The crop done: the picture shows the part kept, where it was (one change to undo; none when nothing changed).
  function applyCrop() {
    if (!cropping) return;
    const place = cropPlace(), { frame: whole, box: kept } = cropping;
    cropping = null;
    surface.style.cursor = '';
    if (place) {
      const { item, own } = place;
      const next = cropped(item, fromCorner(whole, -own.left, -own.top), fromCorner(kept, -own.left, -own.top));
      if (JSON.stringify(cropOf(next)) !== JSON.stringify(cropOf(item)) || ['x', 'y', 'width', 'height'].some((name) => Math.abs(next[name] - item[name]) > 0.05)) {
        replaceCropped(next);
        return;
      }
    }
    paintPanel();
    schedule();
  }
  function replaceCropped(next) {
    remember();
    bake(new Set([next.id]));
    items = items.map((item) => (item.id === next.id ? settle(next) : item));
    changed();
  }
  // All of the picture again: while cropping, the part kept is all of it; else the picture selected shows all of it.
  function uncrop() {
    if (cropping) { cropping.box = { ...cropping.frame }; paintPanel(); schedule(); return; }
    const item = lonePicture();
    if (!item || !item.crop) return;
    const current = shown(item), whole = pictureFrame(current);
    replaceCropped(cropped(current, whole, whole));
  }

  // ---------------------------------------------------------------- editing the selection
  function deleteSelection() {
    if (!selected.size) return;
    cancelCrop();
    remember();
    items = items.filter((item) => !selected.has(item.id));
    selected.clear();
    changed();
  }
  function copySelection() {
    const chosen = selectedItems().map(shown);
    if (!chosen.length) return false;
    clipboard = chosen.map((item) => ({ ...item }));
    return true;
  }
  // Copies of objects (copied, or the selection: Ctrl+D), a little further down, selected.
  function pasteCopies(list) {
    if (!list || !list.length || !roomFor(list.length)) return;
    applyCrop();
    remember();
    let z = nextZ();
    const copies = list.map((item) => settle({ ...moved(item, PASTE_OFFSET, PASTE_OFFSET), id: newId(), z: z++ }));
    items = [...items, ...copies];
    selected = new Set(copies.map((item) => item.id));
    if (tool !== 'select') setTool('select');
    changed();
    if (clipboard === list) clipboard = copies.map((item) => ({ ...item }));
  }
  const duplicateSelection = () => { applyCrop(); pasteCopies(selectedItems().map(shown)); };
  // The selection one step up (`step` 1) or down (-1), past the next object that isn't selected.
  function restack(step) {
    if (!selected.size) return;
    applyCrop();
    const list = [...items];
    const indexes = list.map((item, i) => (selected.has(item.id) ? i : -1)).filter((i) => i >= 0);
    if (step > 0) indexes.reverse();
    let moves = 0;
    for (const i of indexes) {
      const j = i + step;
      if (j < 0 || j >= list.length || selected.has(list[j].id)) continue;
      [list[i], list[j]] = [list[j], list[i]];
      moves++;
    }
    if (!moves) return;
    remember();
    items = list;
    renumber();
    changed();
  }
  let lastNudge = 0;
  function nudge(dx, dy) {
    if (!selected.size) return;
    if (Date.now() - lastNudge > NUDGE_MILLISECONDS) remember();
    lastNudge = Date.now();
    bake(selected);
    items = items.map((item) => (selected.has(item.id) ? settle(moved(item, dx, dy)) : item));
    changed();
  }
  // The selection turned by `amount` degrees clockwise (the keys: , and .; the style panel's buttons), about its middle (presses
  // close together: about the same point, one change to undo). `step`: one object goes to the next angle of that many degrees.
  let lastTurn = null;
  function turnSelection(amount, step = 0) {
    if (!selected.size) return;
    applyCrop();
    const chosen = selectedItems().map(shown), lone = chosen.length === 1 && hasAngle(chosen[0]) ? chosen[0] : null;
    if (lone && step) {
      const angle = angleOf(lone), steps = angle / step;
      const next = amount > 0 ? (Math.floor(steps + 1e-6) + 1) * step : (Math.ceil(steps - 1e-6) - 1) * step;
      amount = next - angle;
    }
    const ids = [...selected].sort().join(' ');
    if (!lastTurn || Date.now() - lastTurn.at > NUDGE_MILLISECONDS || lastTurn.ids !== ids) {
      remember();
      lastTurn = { ids, pivot: lone && isEnds(lone) ? middleOfEnds(lone) : middleOf(union(chosen.map(boundsOf))) };
    }
    lastTurn.at = Date.now();
    bake(selected);
    items = items.map((item) => (selected.has(item.id) ? settle(rotated(item, lastTurn.pivot, amount)) : item));
    changed();
  }
  // The selection's boxed objects upright again, its lines and arrows level or upright (whichever is nearer), each about its
  // own middle.
  function straighten() {
    const turned = selectedItems().filter(crooked);
    if (!turned.length) return;
    applyCrop();
    remember();
    bake(new Set(turned.map((item) => item.id)));
    const level = (item) => (isEnds(item)
      ? rotated(item, middleOfEnds(item), Math.round(angleOf(item) / 90) * 90 - angleOf(item))
      : rotated(item, middleOf(localBoundsOf(item)), -rotationOf(item)));
    items = items.map((item) => (selected.has(item.id) && crooked(item) ? settle(level(item)) : item));
    changed();
  }
  function selectAll() {
    applyCrop();
    if (tool !== 'select') setTool('select');
    selected = new Set(items.map((item) => item.id));
    paintPanel();
    schedule();
  }
  // Tab on the drawing layer: the next object (Shift: the one before) selected, as a keyboard's way to reach each one.
  function selectNext(back) {
    if (!items.length) return false;
    applyCrop();
    const ids = items.map((item) => item.id);
    const current = selected.size === 1 ? ids.indexOf([...selected][0]) : -1;
    const next = current < 0 ? (back ? ids.length - 1 : 0) : current + (back ? -1 : 1);
    if (next < 0 || next >= ids.length) { selected.clear(); paintPanel(); schedule(); return false; }
    if (tool !== 'select') setTool('select');
    selected = new Set([ids[next]]);
    announce(items[next]);
    paintPanel();
    schedule();
    return true;
  }
  function announce(item) {
    if (texts && item) status.textContent = texts.tools[item.kind] || '';
  }
  async function clearPage() {
    if (!items.length) return;
    cancelCrop();
    closeEditor();
    remember();
    items = [];
    selected.clear();
    changed();
    showToast(texts.cleared, texts.undo, undo);
  }

  // ---------------------------------------------------------------- the toolbar and its style panel
  let toolbar = null, panel = null, grip = null, panelDrag = null;
  const toolButtons = new Map();
  let undoButton = null, redoButton = null;
  const rows = {};
  const isRtl = () => dock.dir === 'rtl';
  function buildDock() {
    toolbar = make('div', 'bar', 'draw-toolbar');
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', texts.toolbar);
    grip = button('grip ui-handle', 'draw-grip', texts.grip, 'grip');
    grip.tabIndex = -1;
    toolbar.append(grip);
    for (const entry of TOOLS) {
      const element = button('tool', 'draw-tool-' + entry.id, texts.tools[entry.id], entry.id, entry.key);
      if (entry.id !== 'image') element.setAttribute('aria-pressed', 'false');
      element.addEventListener('click', () => (entry.id === 'image' ? pickImage() : setTool(entry.id)));
      toolButtons.set(entry.id, element);
      toolbar.append(element);
      if (entry.group) toolbar.append(divider());
    }
    toolbar.append(divider());
    undoButton = button('tool', 'draw-undo', texts.undo, 'undo', 'Ctrl+Z');
    redoButton = button('tool', 'draw-redo', texts.redo, 'redo', 'Ctrl+Shift+Z');
    const clear = button('tool', 'draw-clear', texts.clear, 'clear');
    const hide = button('tool', 'draw-hide', texts.hide, 'hide');
    const done = button('tool done', 'draw-done', texts.done, 'done', 'Esc');
    done.append(document.createTextNode(texts.done));
    undoButton.addEventListener('click', undo);
    redoButton.addEventListener('click', redo);
    clear.addEventListener('click', clearPage);
    hide.addEventListener('click', hidePage);
    done.addEventListener('click', stopDrawing);
    toolbar.append(undoButton, redoButton, clear, hide, divider(), done);
    toolbar.addEventListener('keydown', onToolbarKey);
    for (const element of toolbar.querySelectorAll('button')) element.tabIndex = -1;
    panel = make('div', 'panel', 'draw-panel');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.properties);
    buildPanel();
    // (the style panel moved by a grip of its own, kept where it is put)
    const draggable = globalThis.__tabazingDraggable;
    if (draggable) {
      const panelGrip = draggable.grip('draw-panel-grip', { label: texts.move, tip: texts.moveTip });
      panel.prepend(panelGrip);
      panelDrag = draggable.makeDraggable(panel, { grip: panelGrip, kind: 'draw-panel' });
    }
    dock.replaceChildren(toolbar, panel);
    grip.addEventListener('pointerdown', onGripDown);
    grip.addEventListener('keydown', onGripKey);
    for (const element of [toolbar, panel]) {
      element.addEventListener('pointerover', (event) => { const target = event.target.closest('[data-tip]'); if (target) showTip(target); });
      element.addEventListener('pointerout', (event) => { const target = event.target.closest('[data-tip]'); if (target && !target.contains(event.relatedTarget)) hideTip(); });
      element.addEventListener('focusin', (event) => { const target = event.target.closest('[data-tip]'); if (target && focusVisible(target)) showTip(target); else hideTip(); });
      element.addEventListener('focusout', hideTip);
    }
  }
  const focusVisible = (element) => { try { return element.matches(':focus-visible'); } catch { return false; } };
  function divider() {
    const element = make('div', 'divider');
    element.setAttribute('role', 'separator');
    element.setAttribute('aria-orientation', 'vertical');
    return element;
  }
  // The toolbar is one stop for Tab: the arrow keys go from button to button in it (Home, End: the first, the last).
  function onToolbarKey(event) {
    const buttons = [...toolbar.querySelectorAll('button:not(.grip):not(:disabled)')];
    const at = buttons.indexOf(event.target);
    if (at < 0) return;
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    let next = -1;
    if (event.key === forward) next = (at + 1) % buttons.length;
    else if (event.key === backward) next = (at - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    focusToolbar(buttons[next]);
  }
  function focusToolbar(target) {
    for (const element of toolbar.querySelectorAll('button')) element.tabIndex = element === target ? 0 : -1;
    target.focus();
  }
  function rovingStop() {
    const current = toolbar.querySelector('button[tabindex="0"]');
    if (current && !current.disabled) return;
    const active = toolButtons.get(tool) || toolButtons.get('select');
    for (const element of toolbar.querySelectorAll('button')) element.tabIndex = element === active ? 0 : -1;
  }
  function row(name, label, testid) {
    const element = make('div', 'row', testid);
    const title = make('div', 'label');
    const text = make('span');
    text.textContent = label;
    text.id = 'draw-label-' + name;
    title.append(text);
    element.append(title);
    rows[name] = { element, title };
    return element;
  }
  // Choices in a radio group: the arrow keys go between them (and choose), Tab goes past them.
  function radioGroup(className, label, labelId) {
    const group = make('div', className);
    group.setAttribute('role', 'radiogroup');
    if (labelId) group.setAttribute('aria-labelledby', labelId); else group.setAttribute('aria-label', label);
    group.addEventListener('keydown', (event) => {
      const choices = [...group.querySelectorAll('[role="radio"]')];
      const at = choices.indexOf(event.target);
      if (at < 0) return;
      const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
      let next = -1;
      if (event.key === forward || event.key === 'ArrowDown') next = (at + 1) % choices.length;
      else if (event.key === backward || event.key === 'ArrowUp') next = (at - 1 + choices.length) % choices.length;
      if (next < 0) return;
      event.preventDefault();
      event.stopPropagation();
      choices[next].focus();
      choices[next].click();
    });
    return group;
  }
  function radio(className, testid, label, onChoose) {
    const element = button(className, testid, label);
    element.setAttribute('role', 'radio');
    element.setAttribute('aria-checked', 'false');
    element.addEventListener('click', onChoose);
    return element;
  }
  const checkRadios = (group, matches) => {
    let any = false;
    for (const element of group.querySelectorAll('[role="radio"]')) {
      const on = matches(element);
      element.setAttribute('aria-checked', String(on));
      element.tabIndex = on ? 0 : -1;
      any ||= on;
    }
    if (!any) { const first = group.querySelector('[role="radio"]'); if (first) first.tabIndex = 0; }
  };
  function colorRow(name, withNone) {
    const element = row(name, texts[name], 'draw-' + name + '-row');
    const group = radioGroup('swatches', '', 'draw-label-' + name);
    if (withNone) {
      const none = radio('swatch none', 'draw-fill-none', texts.noFill, () => setProperty('fill', ''));
      none.dataset.value = '';
      none.append(icon('none'));
      group.append(none);
    }
    for (const [colorName, value] of Object.entries(SWATCHES)) {
      const swatch = radio('swatch', 'draw-' + name + '-swatch', texts.colors[colorName], () => setProperty(name, value));
      swatch.dataset.value = value;
      swatch.style.setProperty('--swatch', value);
      group.append(swatch);
    }
    const custom = make('label', 'custom');
    custom.dataset.tip = texts.custom;
    const input = make('input', '', 'draw-' + name + '-custom');
    input.type = 'color';
    input.setAttribute('aria-label', texts.custom);
    input.addEventListener('input', () => setProperty(name, input.value.toLowerCase(), true));
    input.addEventListener('change', () => endBurst());
    custom.append(input);
    group.append(custom);
    element.append(group);
    rows[name].group = group;
    rows[name].custom = custom;
    rows[name].input = input;
    return element;
  }
  function segmentRow(name, label, choices, preview) {
    const element = row(name, label, 'draw-' + name + '-row');
    const group = radioGroup('segments', '', 'draw-label-' + name);
    for (const [value, choiceLabel] of choices) {
      const choice = radio('segment' + (name === 'pattern' ? ' square' : ''), 'draw-' + name + '-' + value, choiceLabel, () => setProperty(name, value));
      choice.dataset.value = value;
      choice.append(preview(value));
      group.append(choice);
    }
    element.append(group);
    rows[name].group = group;
    return element;
  }
  const previewSvg = (inner, viewBox = '0 0 32 14') => {
    template.innerHTML = `<svg viewBox="${viewBox}" aria-hidden="true">${inner}</svg>`; // (the constants here: never the page's text)
    return template.content.firstChild.cloneNode(true);
  };
  const dashPreview = (value) => previewSvg(`<path d="M3 7h26" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${value === 'dashed' ? '6 5' : value === 'dotted' ? '0 5' : ''}"/>`);
  const patternPreview = (value) => previewSvg({
    solid: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="currentColor"/>',
    hatch: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor"/><path d="M2 10l8-8M2 14.5L14.5 2M6 14.5l8.5-8.5" stroke="currentColor" stroke-width="1.3"/>',
    cross: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor"/><path d="M2 10l8-8M2 14.5L14.5 2M6 14.5l8.5-8.5M6 2l8.5 8.5M2 2l12.5 12.5M2 6l8.5 8.5" stroke="currentColor" stroke-width="1.1"/>',
    dots: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor"/><g fill="currentColor"><circle cx="5.2" cy="5.2" r="1.2"/><circle cx="10.8" cy="5.2" r="1.2"/><circle cx="5.2" cy="10.8" r="1.2"/><circle cx="10.8" cy="10.8" r="1.2"/><circle cx="8" cy="8" r="1.2"/></g>',
  }[value], '0 0 16 16');
  const penPreview = (value) => previewSvg(value === 'pencil'
    ? '<path d="M3 9c4-5 7 3 11-1s7-3 11 0 3-2 4-2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.85"/>'
    : '<path d="M3 9c4-5 7 3 11-1s7-3 11 0 3-2 4-2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>');
  const fontPreview = (value) => { const sample = make('span', 'sample'); sample.textContent = 'Aa'; sample.style.fontFamily = FONTS[value]; return sample; };
  function sliderRow(name, label, min, max, unit) {
    const element = row(name, label, 'draw-' + name + '-row');
    const value = make('span', 'value');
    rows[name].title.append(value);
    const line = make('div', 'slider');
    const input = make('input', '', 'draw-' + name);
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.setAttribute('aria-labelledby', 'draw-label-' + name);
    input.addEventListener('input', () => {
      const number = Number(input.value);
      value.textContent = number + unit;
      setProperty(name, name === 'opacity' ? number / 100 : number, true);
    });
    input.addEventListener('change', () => endBurst());
    line.append(input);
    element.append(line);
    Object.assign(rows[name], { input, value, line, unit });
    return element;
  }
  function buildPanel() {
    const size = sliderRow('size', texts.width, 1, 40, '');
    const presets = radioGroup('segments presets', texts.width);
    presets.style.background = 'transparent';
    presets.style.padding = '0';
    for (let i = 0; i < 3; i++) {
      const preset = radio('preset', 'draw-size-preset', '', () => { setProperty('size', Number(preset.dataset.value)); endBurst(); });
      preset.append(make('span', 'dot'));
      presets.append(preset);
    }
    rows.size.line.append(presets);
    rows.size.presets = presets;
    const actions = make('div', 'row', 'draw-arrange-row');
    const line = make('div', 'actions');
    const forward = button('tool', 'draw-forward', texts.forward, 'forward', ']');
    const backward = button('tool', 'draw-backward', texts.backward, 'backward', '[');
    const twin = button('tool', 'draw-duplicate', texts.duplicate, 'duplicate', 'Ctrl+D');
    const remove = button('tool danger', 'draw-delete', texts.remove, 'remove', 'Delete');
    forward.addEventListener('click', () => restack(1));
    backward.addEventListener('click', () => restack(-1));
    twin.addEventListener('click', duplicateSelection);
    remove.addEventListener('click', deleteSelection);
    line.append(forward, backward, twin, remove);
    actions.append(line);
    rows.arrange = { element: actions };
    const turning = row('rotation', texts.rotation, 'draw-rotation-row');
    const angle = make('span', 'value', 'draw-rotation-value');
    rows.rotation.title.append(angle);
    const turns = make('div', 'actions');
    const turnLeft = button('tool', 'draw-rotate-left', texts.rotateLeft, 'rotateLeft', ',');
    const turnRight = button('tool', 'draw-rotate-right', texts.rotateRight, 'rotateRight', '.');
    const upright = button('tool', 'draw-straighten', texts.straighten, 'straighten');
    turnLeft.addEventListener('click', () => turnSelection(-TURN_STEP, TURN_STEP));
    turnRight.addEventListener('click', () => turnSelection(TURN_STEP, TURN_STEP));
    upright.addEventListener('click', straighten);
    turns.append(turnLeft, turnRight, upright);
    turning.append(turns);
    Object.assign(rows.rotation, { value: angle, straighten: upright });
    const crop = row('crop', texts.crop, 'draw-crop-row');
    const idle = make('div', 'actions', 'draw-crop-idle');
    const startButton = button('tool wide', 'draw-crop', texts.crop, 'crop', 'Enter');
    startButton.append(document.createTextNode(texts.crop));
    const uncropButton = button('tool', 'draw-uncrop', texts.uncrop, 'uncrop');
    startButton.addEventListener('click', startCrop);
    uncropButton.addEventListener('click', uncrop);
    idle.append(startButton, uncropButton);
    const active = make('div', 'actions', 'draw-crop-active');
    const applyButton = button('tool wide accent', 'draw-crop-apply', texts.cropApply, 'apply', 'Enter');
    applyButton.append(document.createTextNode(texts.cropApply));
    const resetButton = button('tool', 'draw-crop-reset', texts.uncrop, 'uncrop');
    const cancelButton = button('tool', 'draw-crop-cancel', texts.cropCancel, 'cancel', 'Esc');
    applyButton.addEventListener('click', applyCrop);
    resetButton.addEventListener('click', uncrop);
    cancelButton.addEventListener('click', cancelCrop);
    active.append(applyButton, resetButton, cancelButton);
    crop.append(idle, active);
    Object.assign(rows.crop, { idle, active, uncrop: uncropButton });
    const hint = make('div', 'hint', 'draw-hint');
    hint.textContent = texts.snapping;
    rows.hint = { element: hint };
    const turnHint = make('div', 'hint', 'draw-rotate-hint');
    turnHint.textContent = texts.rotateHint;
    rows.rotateHint = { element: turnHint };
    const cropHint = make('div', 'hint', 'draw-crop-hint');
    cropHint.textContent = texts.cropHint;
    rows.cropHint = { element: cropHint };
    panel.append(
      colorRow('stroke', false), colorRow('fill', true),
      segmentRow('pattern', texts.pattern, Object.entries(texts.patterns), patternPreview),
      size,
      segmentRow('dash', texts.dash, Object.entries(texts.dashes), dashPreview),
      segmentRow('pen', texts.pen, Object.entries(texts.pens), penPreview),
      segmentRow('font', texts.font, Object.entries(texts.fonts), fontPreview),
      sliderRow('radius', texts.radius, 0, 60, ''),
      sliderRow('opacity', texts.opacity, 5, 100, '%'),
      turning, crop, actions, cropHint, hint, turnHint,
    );
  }
  // What the panel is about: the selection, else the tool's next object. { kinds, values (the first one's), properties }.
  function panelContext() {
    const chosen = selectedItems();
    if (chosen.length) {
      const properties = new Set(chosen.flatMap((item) => PROPERTIES[item.kind]));
      return { kinds: [...new Set(chosen.map((item) => item.kind))], values: chosen, properties, selection: true };
    }
    if (PROPERTIES[tool] && tool !== 'image') return { kinds: [tool], values: [{ kind: tool, ...styles[tool] }], properties: new Set(PROPERTIES[tool]), selection: false };
    return { kinds: [], values: [], properties: new Set(), selection: false };
  }
  const valueOf = (context, name) => {
    for (const item of context.values) {
      if (!PROPERTIES[item.kind].includes(name)) continue;
      if (name === 'size') return item.kind === 'text' ? item.fontSize : item.strokeWidth;
      if (name === 'stroke' || name === 'fill' || name === 'dash' || name === 'pattern' || name === 'pen' || name === 'font' || name === 'opacity' || name === 'radius') return item[name];
    }
    return undefined;
  };
  function paintPanel() {
    if (!panel) return;
    const context = panelContext();
    const show = (name, on) => { rows[name].element.hidden = !on; return on; };
    for (const name of ['stroke', 'fill', 'size', 'dash', 'pen', 'font', 'radius', 'opacity']) {
      if (!show(name, context.properties.has(name))) continue;
      const value = valueOf(context, name);
      const row = rows[name];
      if (name === 'stroke' || name === 'fill') {
        const known = Object.values(SWATCHES).includes(value) || (name === 'fill' && value === '');
        checkRadios(row.group, (element) => element.dataset.value === value);
        row.custom.classList.toggle('chosen', !known && !!value);
        if (value && row.input.value !== value) row.input.value = value;
      } else if (name === 'size') {
        const kind = context.kinds.length === 1 ? context.kinds[0] : context.values.find((item) => PROPERTIES[item.kind].includes('size')).kind;
        const range = sizesOf(kind);
        row.input.min = String(range.min);
        row.input.max = String(range.max);
        row.input.value = String(Math.round(value));
        row.value.textContent = String(Math.round(value));
        const presets = [...row.presets.children];
        presets.forEach((preset, i) => {
          const amount = range.presets[i];
          preset.dataset.value = String(amount);
          preset.setAttribute('aria-label', String(amount));
          const dot = preset.firstChild, side = Math.round(4 + (i * 5));
          dot.style.width = dot.style.height = side + 'px';
        });
        checkRadios(row.presets, (element) => Number(element.dataset.value) === Math.round(value));
      } else if (name === 'radius' || name === 'opacity') {
        const number = name === 'opacity' ? Math.round((value ?? 1) * 100) : Math.round(value || 0);
        row.input.value = String(number);
        row.value.textContent = number + row.unit;
      } else checkRadios(row.group, (element) => element.dataset.value === value);
    }
    show('pattern', context.properties.has('pattern') && !!valueOf(context, 'fill'));
    if (!rows.pattern.element.hidden) checkRadios(rows.pattern.group, (element) => element.dataset.value === (valueOf(context, 'pattern') || 'solid'));
    show('arrange', context.selection);
    show('hint', tool === 'select');
    if (show('rotation', context.selection)) {
      const lone = context.values.length === 1 ? context.values[0] : null;
      rows.rotation.value.textContent = lone && hasAngle(lone) ? degrees(angleOf(lone)) : '';
      rows.rotation.straighten.disabled = !context.values.some(crooked);
    }
    const picture = context.values.length === 1 && context.values[0].kind === 'image' ? context.values[0] : null;
    if (show('crop', !!cropping || !!picture)) {
      rows.crop.idle.hidden = !!cropping;
      rows.crop.active.hidden = !cropping;
      rows.crop.uncrop.disabled = !picture || !picture.crop;
    }
    show('rotateHint', tool === 'select' && !cropping);
    show('cropHint', !!cropping);
    if (cropping) for (const name of ['stroke', 'fill', 'pattern', 'size', 'dash', 'pen', 'font', 'radius', 'opacity', 'arrange', 'hint', 'rotation']) show(name, name === 'opacity' && context.properties.has('opacity'));
    panel.hidden = !context.properties.size && tool !== 'select';
  }
  // A style chosen: given to the selection (one change to undo, however long a slider is dragged), and to the next ones.
  let burst = false;
  const endBurst = () => { burst = false; };
  function setProperty(name, value, live = false) {
    const context = panelContext();
    for (const kind of context.selection ? context.kinds : [tool]) {
      if (!PROPERTIES[kind] || !PROPERTIES[kind].includes(name) || !styles[kind]) continue;
      if (name === 'size') styles[kind][kind === 'text' ? 'fontSize' : 'strokeWidth'] = value;
      else styles[kind][name] = value;
    }
    if (context.selection) {
      if (!burst) remember();
      burst = live;
      items = items.map((item) => {
        if (!selected.has(item.id) || !PROPERTIES[item.kind].includes(name)) return item;
        if (name === 'size' && item.kind === 'text') { const size = measure(item.text, value, item.font); return regrown({ ...item, fontSize: value }, size.width, size.height); }
        if (name === 'font') { const size = measure(item.text, item.fontSize, value); return regrown({ ...item, font: value }, size.width, size.height); }
        return { ...item, [name === 'size' ? 'strokeWidth' : name]: value };
      });
      changed();
    } else paintPanel();
    if (editing && !editing.item) {
      const textarea = editing.textarea;
      Object.assign(textarea.style, { color: styles.text.stroke, fontSize: styles.text.fontSize + 'px', fontFamily: FONTS[styles.text.font], opacity: String(styles.text.opacity) });
      textarea.dispatchEvent(new Event('input'));
    }
  }
  function setTool(id) {
    if (!toolButtons.has(id) || id === 'image') return;
    applyCrop();
    closeEditor();
    tool = id;
    for (const [name, element] of toolButtons) if (name !== 'image') element.setAttribute('aria-pressed', String(name === id));
    surface.className = 'surface ' + id;
    surface.style.cursor = '';
    if (id !== 'select') selected.clear();
    hovered = null;
    rovingStop();
    paintPanel();
    schedule();
  }
  function paintHistory() {
    if (!undoButton) return;
    undoButton.disabled = !undoStack.length;
    redoButton.disabled = !redoStack.length;
    rovingStop();
  }
  // The toolbar's place: dragged by its grip (or moved by the arrow keys on it), kept in the window.
  function placeToolbar(x, y) {
    toolbar.classList.add('placed');
    toolbar.style.left = clamp(x, 4, window.innerWidth - toolbar.offsetWidth - 4) + 'px';
    toolbar.style.top = clamp(y, 4, window.innerHeight - toolbar.offsetHeight - 4) + 'px';
  }
  function onGripDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const box = toolbar.getBoundingClientRect(), offset = { x: event.clientX - box.left, y: event.clientY - box.top };
    try { grip.setPointerCapture(event.pointerId); } catch {}
    grip.classList.add('dragging');
    hideTip();
    const move = (other) => placeToolbar(other.clientX - offset.x, other.clientY - offset.y);
    const up = () => {
      grip.classList.remove('dragging');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }
  function onGripKey(event) {
    const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!steps[event.key]) return;
    event.preventDefault();
    event.stopPropagation();
    const box = toolbar.getBoundingClientRect(), [x, y] = steps[event.key], step = event.shiftKey ? 50 : 10;
    placeToolbar(box.left + x * step, box.top + y * step);
  }
  // A button's name and its key, under it (over it near the window's bottom).
  function showTip(target) {
    if (!target.dataset.tip || (gesture && gesture.started)) return;
    tip.replaceChildren(document.createTextNode(target.dataset.tip));
    tip.classList.toggle('keyed', !!target.dataset.key);
    if (target.dataset.key) { const key = make('kbd', 'ui-key'); key.textContent = target.dataset.key; tip.append(key); }
    tip.hidden = false;
    const box = target.getBoundingClientRect(), own = tip.getBoundingClientRect();
    const below = box.bottom + 8 + own.height < window.innerHeight;
    tip.style.left = clamp(box.left + box.width / 2 - own.width / 2, 6, window.innerWidth - own.width - 6) + 'px';
    tip.style.top = (below ? box.bottom + 8 : box.top - own.height - 8) + 'px';
    tip.classList.add('shown');
  }
  function hideTip() {
    tip.classList.remove('shown');
    tip.hidden = true;
  }

  // ---------------------------------------------------------------- keys while drawing
  const TOOL_KEYS = Object.fromEntries(TOOLS.map((entry) => ['Key' + entry.key, entry.id]));
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  // What a key does while drawing; true when it did something (the page doesn't hear it then).
  function onKey(event) {
    if (!drawing || event.isComposing) return false;
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    const field = target && target.closest ? target.closest('textarea, input') : null;
    const control = !!(target && target.closest && target.closest('button, [role="radio"]'));
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    if (field && field.tagName === 'TEXTAREA') {
      if (key === 'Escape' || (key === 'Enter' && mod)) { event.preventDefault(); closeEditor(); return true; }
      return false;
    }
    if (field && field.type === 'range' && (ARROWS[key] || key === 'Home' || key === 'End' || key === 'PageUp' || key === 'PageDown')) return false;
    if (cropping && !mod && !event.altKey) {
      if (key === 'Escape') { event.preventDefault(); if (!gesture) cancelCrop(); return true; }
      if (key === 'Enter' && !control) { event.preventDefault(); if (!gesture) applyCrop(); return true; }
      if (ARROWS[key] && !control) {
        event.preventDefault();
        const place = cropPlace(), [x, y] = ARROWS[key], step = event.shiftKey ? BIG_STEP : STEP;
        if (place && !gesture) {
          const along = turnPoint(x * step, y * step, 0, 0, -place.angle);
          cropping.box = panCrop(cropping.box, cropping.frame, along.x, along.y);
          schedule();
        }
        return true;
      }
    }
    if (key === 'Escape') {
      event.preventDefault();
      if (gesture) return true;
      if (selected.size) { selected.clear(); paintPanel(); schedule(); return true; }
      stopDrawing();
      return true;
    }
    if (mod && !event.altKey) {
      const code = event.code;
      if (code === 'KeyZ') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return true; }
      if (code === 'KeyY') { event.preventDefault(); redo(); return true; }
      if (code === 'KeyD') { event.preventDefault(); duplicateSelection(); return true; }
      if (code === 'KeyA') { event.preventDefault(); selectAll(); return true; }
      if (code === 'KeyC' || code === 'KeyX') {
        if (!copySelection()) return false;
        event.preventDefault();
        if (code === 'KeyX') deleteSelection();
        return true;
      }
      return false; // (Ctrl+V: the paste event, which brings the clipboard's picture or text)
    }
    if (event.altKey || event.metaKey) return false;
    if ((key === 'Delete' || key === 'Backspace') && selected.size) { event.preventDefault(); deleteSelection(); return true; }
    if (ARROWS[key] && selected.size && !control) {
      event.preventDefault();
      const [x, y] = ARROWS[key], step = event.shiftKey ? BIG_STEP : STEP;
      nudge(x * step, y * step);
      return true;
    }
    if (key === ']' || key === '[') { event.preventDefault(); restack(key === ']' ? 1 : -1); return true; }
    if ((event.code === 'Comma' || event.code === 'Period') && selected.size && !field) {
      event.preventDefault();
      const sign = event.code === 'Period' ? 1 : -1;
      if (event.shiftKey) turnSelection(sign * FINE_TURN_STEP); else turnSelection(sign * TURN_STEP, TURN_STEP);
      return true;
    }
    if (key === 'Enter' && !control && !field && lonePicture()) { event.preventDefault(); startCrop(); return true; }
    if (key === 'Tab' && target === surface) {
      if (selectNext(event.shiftKey)) { event.preventDefault(); return true; }
      return false;
    }
    if (!event.shiftKey && TOOL_KEYS[event.code] && !field) {
      event.preventDefault();
      if (TOOL_KEYS[event.code] === 'image') pickImage(); else setTool(TOOL_KEYS[event.code]);
      return true;
    }
    return false;
  }
  // Keys pressed while the focus is on the page (not in the drawing): the drawing's, the page doesn't hear them.
  function onWindowKey(event) {
    if (!drawing || (event.composedPath && event.composedPath().includes(host))) return;
    if (onKey(event)) event.stopImmediatePropagation();
  }
  // A paste while drawing: a picture on the clipboard goes on the page; else the objects copied; else its text, as a text.
  function onPaste(event) {
    if (!drawing || editing) return;
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    if (target && target.closest && target.closest('textarea, input')) return;
    const data = event.clipboardData;
    const file = data && [...(data.files || [])].find((one) => /^image\//.test(one.type));
    event.preventDefault();
    event.stopImmediatePropagation();
    if (file) { insertImage(file); return; }
    if (clipboard) { pasteCopies(clipboard); return; }
    const text = data ? data.getData('text/plain').trim() : '';
    if (!text || !roomFor(1)) return;
    const box = host.getBoundingClientRect(), style = styles.text, size = measure(text.slice(0, TEXT_MAX), style.fontSize, style.font);
    remember();
    const item = finalItem({ id: newId(), kind: 'text', ...style, text: text.slice(0, TEXT_MAX), x: Math.round(window.innerWidth / 2 - box.left - size.width / 2), y: Math.round(window.innerHeight / 2 - box.top - size.height / 2), ...size });
    items = [...items, item];
    setTool('select');
    selected = new Set([item.id]);
    changed();
  }
  for (const type of ['keydown', 'keyup', 'keypress', 'copy', 'cut', 'paste', 'input', 'beforeinput']) {
    shadow.addEventListener(type, (event) => {
      if (type === 'keydown') onKey(event);
      if (type === 'paste') onPaste(event);
      event.stopPropagation();
    });
  }
  surface.addEventListener('pointerdown', onPointerDown);
  surface.addEventListener('pointermove', onPointerMove);
  surface.addEventListener('pointerup', onPointerUp);
  surface.addEventListener('pointercancel', onPointerCancel);
  surface.addEventListener('lostpointercapture', onPointerCancel);
  surface.addEventListener('pointerleave', () => { if (hovered && !gesture) { hovered = null; schedule(); } });
  surface.addEventListener('dblclick', (event) => {
    if (tool !== 'select') return;
    const point = pagePoint(event);
    if (cropping) {
      const place = cropPlace();
      if (place && inside(cropping.box, cropPoint(place, point))) applyCrop();
      return;
    }
    const target = topAt(shownItems(), point.x, point.y, 4);
    if (target && target.kind === 'text') openEditor(byId(target.id));
    if (target && target.kind === 'image') {
      selected = new Set([target.id]);
      startCrop();
    }
  });
  surface.addEventListener('contextmenu', (event) => event.preventDefault());
  surface.addEventListener('dragover', (event) => { if (event.dataTransfer && [...event.dataTransfer.types].includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } });
  surface.addEventListener('drop', (event) => {
    const file = event.dataTransfer && [...(event.dataTransfer.files || [])].find((one) => /^image\//.test(one.type));
    if (!file) return;
    event.preventDefault();
    insertImage(file, pagePoint(event));
  });

  // ---------------------------------------------------------------- drawing mode
  async function startDrawing() {
    await loading;
    if (!texts) return;
    if (hidden) {
      hidden = false;
      hideToast();
      if (!privateWindow) await ask({ action: 'hide', hidden: false }).catch(() => null);
    }
    if (!toolbar) buildDock();
    drawing = true;
    attach();
    surface.hidden = dock.hidden = overlay.hidden = false;
    surface.setAttribute('aria-label', texts.surface);
    setTool(tool);
    paintHistory();
    window.addEventListener('keydown', onWindowKey, true);
    window.addEventListener('paste', onPaste, true);
    focusToolbar(toolButtons.get(tool));
    if (privateWindow && !privateSaid) { privateSaid = true; showToast(texts.private); }
    watch();
    relayout();
  }
  function stopDrawing() {
    if (!drawing) return;
    applyCrop();
    closeEditor();
    drawing = false;
    gesture = null;
    draft = null;
    selected.clear();
    hovered = null;
    guides = { lines: [], points: [] };
    surface.hidden = dock.hidden = overlay.hidden = true;
    overlay.replaceChildren();
    hideTip();
    window.removeEventListener('keydown', onWindowKey, true);
    window.removeEventListener('paste', onPaste, true);
    if (saveTimer) save();
    if (!items.length) unwatch();
    schedule();
  }
  const toggle = async () => { await loading; if (drawing) stopDrawing(); else await startDrawing(); };
  // Hide drawings on this page: kept so until the page is drawn on again (Draw, or the toast's Show).
  async function hidePage() {
    if (!items.length) { showToast(texts.none); return; }
    stopDrawing();
    await save();
    if (!privateWindow) {
      const answer = await ask({ action: 'hide', hidden: true }).catch(() => null);
      if (!answer || answer.hidden !== true) return;
    }
    hidden = true;
    unwatch();
    schedule();
    showToast(texts.hidden, texts.show, () => startDrawing());
  }

  // ---------------------------------------------------------------- the toast
  let toastTimer = 0;
  function showToast(text, action, onAction) {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    if (action) {
      const element = button('ui-toast-action', 'draw-toast-action', '');
      element.textContent = action;
      element.addEventListener('click', () => { hideToast(); onAction(); });
      toast.append(element);
    }
    toast.hidden = false;
    attach();
    toastTimer = setTimeout(hideToast, TOAST_MILLISECONDS);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    toast.hidden = true;
    toast.replaceChildren();
  }

  // ---------------------------------------------------------------- watching the page (only while it has drawings)
  let resizes = null, mutations = null, mutationTimer = 0;
  const onMutation = (records) => {
    if (records.some((record) => record.target === root)) {
      attach();
      if (document.body && mutations) mutations.observe(document.body, { childList: true, subtree: true });
    }
    if (mutationTimer) return;
    mutationTimer = setTimeout(() => { mutationTimer = 0; textCacheRound++; darkCache = null; relayout(); }, MUTATION_MILLISECONDS);
  };
  const onVisibility = () => { if (document.visibilityState === 'visible') relayout(); else if (saveTimer) save(); };
  const onPageHide = () => { closeEditor(); if (saveTimer) save(); };
  function watch() {
    if (resizes || mutations || (!items.length && !drawing)) return;
    if (typeof ResizeObserver === 'function') {
      resizes = new ResizeObserver(relayout);
      resizes.observe(root);
      if (document.body) resizes.observe(document.body);
    }
    if (typeof MutationObserver === 'function') {
      mutations = new MutationObserver(onMutation);
      mutations.observe(root, { childList: true });
      if (document.body) mutations.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('resize', relayout, { passive: true });
    window.addEventListener('load', relayout);
    document.addEventListener('visibilitychange', onVisibility);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(relayout, () => {});
  }
  function unwatch() {
    if (resizes) resizes.disconnect();
    if (mutations) mutations.disconnect();
    resizes = mutations = null;
    clearTimeout(mutationTimer);
    mutationTimer = 0;
    window.removeEventListener('resize', relayout);
    window.removeEventListener('load', relayout);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  // ---------------------------------------------------------------- the page's drawings, as kept
  let loading = null;
  function loadState() {
    loading = ask({ action: 'state' }).then((answer) => {
      if (!answer || !Array.isArray(answer.items) || !answer.texts) return;
      const first = !texts;
      texts = answer.texts;
      dock.dir = answer.dir === 'rtl' ? 'rtl' : 'ltr';
      if (answer.lang) dock.lang = answer.lang;
      privateWindow = answer.private === true;
      if (!first && answer.key === pageKey && answer.rev === lastRevision && !!answer.hidden === hidden) return;
      clearTimeout(saveTimer);
      saveTimer = 0;
      closeEditor();
      cropping = null;
      pageKey = answer.key || '';
      lastRevision = answer.rev || '';
      hidden = answer.hidden === true;
      for (const [id, data] of Object.entries(answer.images || {})) if (typeof data === 'string') imageData.set(id, data);
      storedImages = new Set(Object.keys(answer.images || {}));
      items = answer.items;
      saved = new Map(items.map((item) => [item.id, item]));
      selected = new Set([...selected].filter((id) => saved.has(id)));
      undoStack = [];
      redoStack = [];
      deltas.clear();
      paintHistory();
      paintPanel();
      if (items.length && !hidden) watch(); else if (!drawing) unwatch();
      relayout();
    }).catch(() => {});
    return loading;
  }
  let refreshTimer = 0;
  const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(loadState, 150); };
  // Drawings kept elsewhere (another tab on the page, a restore): drawn again, unless being drawn here.
  function onStorage(changes, area) {
    if (area !== 'local' || !changes.drawings || drawing || saving || saveTimer || !pageKey) return;
    const entry = (changes.drawings.newValue || {})[pageKey];
    if ((entry ? entry.rev : '') !== lastRevision || !!(entry && entry.hidden) !== hidden) refreshSoon();
  }
  // What the background asks: draw again (the tab went to another page, or its drawings changed elsewhere), start drawing
  // or stop. The answer (true) says this copy is here and listening.
  function onMessage(message, sender, respond) {
    if (!message || message.type !== DRAW || !sender || sender.id !== chrome.runtime.id) return;
    respond(true);
    run(message.action);
  }
  function run(action) {
    if (action === 'refresh') { if (drawing) stopDrawing(); return loadState(); }
    if (action === 'toggle') return toggle();
    return null;
  }

  window.addEventListener('pagehide', onPageHide);
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);
  function stop() {
    stopDrawing();
    stopped = true;
    unwatch();
    clearTimeout(refreshTimer);
    clearTimeout(saveTimer);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    hideToast();
    window.removeEventListener('pagehide', onPageHide);
    try { chrome.storage.onChanged.removeListener(onStorage); chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    panelDrag?.destroy();
    host.remove();
    if (window.__tabazingDraw === api) delete window.__tabazingDraw;
  }
  const api = { alive, stop, run };
  window.__tabazingDraw = api;
  loadState();
})();
