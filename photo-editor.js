// The photo editor (markup/photo-editor.html): one picture at a time, in layers (pixels, texts and shapes that stay
// editable), with tools (move, select, crop, brush, eraser, fill, gradient, eyedropper, text, shapes, redact, clone), live
// adjustments and filters (on the GPU: utils/photo-editor/gl-adjust.js; else in a worker), whole-picture changes (turn,
// mirror, straighten, resize, canvas size), an undo history that minds the memory it holds, before / after, and export
// (utils/image-convert.js: PNG, JPEG, WebP, AVIF where the browser writes it, ICO, SVG). The work is kept on this computer
// as it goes (utils/photo-editor/autosave.js). Pictures come from a file, a drop, the clipboard, a link, Image tools
// (?file=, utils/studio-handoff.js), or a page's "Edit image" and the media downloader's Edit (?pending=: the background
// fetched it, utils/photo-editor/handoff.js). Nothing is sent anywhere.
import { localizePage, loadLang, uiLang } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { formatBytes, safeFileName } from './utils/media-files.js';
import { makeElement, lineIcon, formControls } from './utils/form-controls.js';
import { downloadBlob } from './utils/download-names.js';
import { getFile } from './utils/studio-handoff.js';
import { convertPicture, readPicture, dataUrlOf, ICON_SIZES } from './utils/image-convert.js';
import { writableFormats } from './utils/image-batch.js';
import { MESSAGE } from './utils/constants.js';
import { fitCrop, clampCrop, moveCrop, resizeCrop, snapToCentre, HANDLES } from './utils/studio-geometry.js';
import {
  ADJUSTMENT_RANGES, CHANNELS, neutralAdjustments, cleanAdjustments, isNeutral, curveLut, applyAdjustments, blurPixels, histogram, autoLevels,
} from './utils/photo-editor/adjustments.js';
import { FILTERS, filterAdjustments } from './utils/photo-editor/filters.js';
import {
  ASPECTS, ANCHORS, aspectRatio, straightenSize, resizedDimensions, fitView, zoomAt, steppedZoom, toPicture, quarterTurn, flip, cropTo, resizeTo,
  canvasTo, straighten, rectangleBetween, constrainedEnd, snappedAngle, fitsCanvas, multiply, translation,
} from './utils/photo-editor/geometry.js';
import {
  BLEND_MODES, SHAPES, TEXT_ALIGNS, FONTS, newLayerId, rasterLayer, textLayer, shapeLayer, isVector, textFont, lineHeight, textBounds, layerCorners, layerContains, compositeLayers,
  copyCanvas, rasterise, mergeDown, flatten, moveLayer, transformLayers, addedBytes,
} from './utils/photo-editor/layers.js';
import { createHistory, historyBudget } from './utils/photo-editor/history.js';
import { dabPoints, dabSpacing, floodMask, pixelate, hexToRgb, rgbToHex } from './utils/photo-editor/paint.js';
import { keptLayers, saveSession, loadSession, clearSession } from './utils/photo-editor/autosave.js';
import { isQuotaError } from './utils/storage-usage.js';
import { pictureName } from './utils/photo-editor/handoff.js';
import { dataUrlBlob } from './utils/favicons.js';
import { createGlAdjuster } from './utils/photo-editor/gl-adjust.js';
import './utils/arrow-keys.js';
import './utils/draggable.js'; // (a classic script: it sets globalThis.__tabazingDraggable)

const arrowKeys = globalThis.__tabazingArrowKeys;
await loadLang();
const preferences = await getPreferences().catch(() => ({}));
applyAccent(preferences.accent);
applyTheme(preferences.theme);
localizePage();

// The extension's theme (Settings -> Theme) as data attributes: data-theme its name, data-mode light or dark.
function applyTheme(theme) {
  const name = typeof theme === 'string' && theme ? theme : 'system';
  const light = ['light', 'paper'].includes(name) || (name === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = name;
  document.documentElement.dataset.mode = light ? 'light' : 'dark';
}
window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => applyTheme(document.documentElement.dataset.theme));

// ------------------------------------------------------------------------------------------------------- what it knows
const OPEN_BYTES_MAX = 64 * 1024 * 1024;
const OPEN_PIXELS_MAX = 50e6; // a picture larger is opened smaller (each layer of it holds 4 bytes a pixel, the history more)
const PREVIEW_SIDE_MAX = 1024; // the adjustments' preview on the CPU: at most this large
const THUMB_SIDE = 96;
const AUTOSAVE_DELAY_MILLISECONDS = 1500;
const ESTIMATE_DELAY_MILLISECONDS = 450;
const HANDLE_REACH = 9; // how near (screen pixels) a crop handle or the compare line takes the pointer
const TOOLS = ['move', 'select', 'crop', 'brush', 'eraser', 'clone', 'fill', 'gradient', 'eyedropper', 'text', 'shape', 'redact', 'hand', 'zoom'];
const TOOL_KEYS = { move: 'V', select: 'M', crop: 'C', brush: 'B', eraser: 'E', clone: 'S', fill: 'G', gradient: 'Shift+G', eyedropper: 'I', text: 'T', shape: 'U', redact: 'R', hand: 'H', zoom: 'Z' };
const TOOL_LABELS = {
  move: 'photoToolMove', select: 'photoToolSelect', crop: 'photoToolCrop', brush: 'photoToolBrush', eraser: 'photoToolEraser', clone: 'photoToolClone', fill: 'photoToolFill',
  gradient: 'photoToolGradient', eyedropper: 'photoToolEyedropper', text: 'photoToolText', shape: 'photoToolShape', redact: 'photoToolRedact', hand: 'photoToolHand', zoom: 'photoToolZoom',
};
// What each step in the history is called.
const STEP_LABELS = {
  open: 'photoStepOpen', brush: 'photoToolBrush', eraser: 'photoToolEraser', clone: 'photoToolClone', fill: 'photoToolFill', gradient: 'photoToolGradient', text: 'photoToolText',
  shape: 'photoToolShape', redact: 'photoToolRedact', move: 'photoStepMove', select: 'photoStepSelect', deselect: 'photoStepDeselect', crop: 'photoToolCrop', rotateLeft: 'studioRotateLeft',
  rotateRight: 'studioRotateRight', flipHorizontal: 'studioFlipHorizontal', flipVertical: 'studioFlipVertical', straighten: 'photoStraighten', resize: 'photoResize', canvas: 'photoCanvasSize',
  adjust: 'photoStepAdjust', filter: 'photoStepFilter', layerAdd: 'photoLayerAdd', layerDuplicate: 'photoLayerDuplicate', layerDelete: 'photoLayerDelete', layerOrder: 'photoStepOrder',
  layerMerge: 'photoLayerMerge', layerFlatten: 'photoLayerFlatten', layerRasterise: 'photoLayerRasterise', layerChange: 'photoStepLayer', paste: 'photoStepPaste', clear: 'photoStepClear',
  fillSelection: 'photoFillSelection',
};
const ADJUSTMENT_LABELS = {
  exposure: 'photoExposure', brightness: 'photoBrightness', contrast: 'photoContrast', highlights: 'photoHighlights', shadows: 'photoShadows', gamma: 'photoGamma',
  temperature: 'photoTemperature', tint: 'photoTint', saturation: 'photoSaturation', vibrance: 'photoVibrance', hue: 'photoHue', sharpen: 'photoSharpen', blur: 'photoBlur',
  noise: 'photoNoise', vignette: 'photoVignette', grayscale: 'photoGrayscale', sepia: 'photoSepia', threshold: 'photoThreshold', posterize: 'photoPosterize',
};
const ADJUSTMENT_GROUPS = [
  { label: 'photoGroupLight', names: ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'gamma'] },
  { label: 'photoGroupColour', names: ['temperature', 'tint', 'saturation', 'vibrance', 'hue'] },
  { label: 'photoGroupDetail', names: ['sharpen', 'blur', 'noise'] },
  { label: 'photoGroupEffects', names: ['vignette', 'grayscale', 'sepia', 'threshold', 'posterize'] },
];
// Why a picture sent from another page didn't come (utils/photo-editor/handoff.js).
const OPEN_PROBLEM_LABELS = { 'too-large': 'photoTooLarge', unreadable: 'photoUnreadable', gone: 'photoGone' };
const BLEND_LABELS = {
  'source-over': 'photoBlendNormal', multiply: 'photoBlendMultiply', screen: 'photoBlendScreen', overlay: 'photoBlendOverlay', darken: 'photoBlendDarken', lighten: 'photoBlendLighten',
  'color-dodge': 'photoBlendDodge', 'color-burn': 'photoBlendBurn', 'hard-light': 'photoBlendHardLight', 'soft-light': 'photoBlendSoftLight', difference: 'photoBlendDifference',
  exclusion: 'photoBlendExclusion', hue: 'photoHue', saturation: 'photoSaturation', color: 'photoBlendColour', luminosity: 'photoBlendLuminosity',
};
const CHANNEL_LABELS = { rgb: 'photoChannelRgb', r: 'photoChannelRed', g: 'photoChannelGreen', b: 'photoChannelBlue' };
const LEVEL_LABELS = { inBlack: 'photoLevelsInBlack', gamma: 'photoGamma', inWhite: 'photoLevelsInWhite', outBlack: 'photoLevelsOutBlack', outWhite: 'photoLevelsOutWhite' };
const SHAPE_LABELS = { rectangle: 'photoShapeRectangle', ellipse: 'photoShapeEllipse', line: 'photoShapeLine', arrow: 'photoShapeArrow' };
const ALIGN_LABELS = { left: 'photoAlignLeft', center: 'photoAlignCentre', right: 'photoAlignRight' };
const FONT_LABELS = { 0: 'photoFontSans', 1: 'photoFontSerif', 2: 'photoFontMono', 3: 'photoFontImpact', 4: 'photoFontComic', 5: 'photoFontScript' };
const REDACT_LABELS = { pixelate: 'photoRedactPixelate', blur: 'photoBlur', solid: 'photoRedactSolid' };
const ASPECT_LABELS = { free: 'studioAspectFree', original: 'photoAspectOriginal' };
const ANCHOR_LABELS = {
  nw: 'photoAnchorTopLeft', n: 'photoAnchorTop', ne: 'photoAnchorTopRight', w: 'photoAnchorLeft', centre: 'photoAnchorCentre', e: 'photoAnchorRight', sw: 'photoAnchorBottomLeft',
  s: 'photoAnchorBottom', se: 'photoAnchorBottomRight',
};
const GRADIENT_LABELS = { linear: 'photoGradientLinear', radial: 'photoGradientRadial' };
const UPPER_PANELS = ['adjust', 'filters', 'image', 'export'];
const LOWER_PANELS = ['layers', 'history'];
const PANEL_LABELS = { adjust: 'photoPanelAdjust', filters: 'photoPanelFilters', image: 'photoPanelImage', export: 'photoPanelExport', layers: 'photoPanelLayers', history: 'photoPanelHistory' };
const EXPORT_FORMATS = ['png', 'jpeg', 'webp', 'avif', 'ico', 'svg'];
const FORMAT_NAMES = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', ico: 'ICO', svg: 'SVG' };
const TYPES_OF_EXTENSIONS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon' };

const ICON_PATHS = {
  logo: 'M2.5 4.5h6M2.5 4.5v8h11v-4M13.6 1.6c-1.4.3-3.8 2.5-5 4.3l.9.9c1.8-1.2 4-3.6 4.1-5.2zM7.9 6.4c-1.2 0-1.9.9-1.9 1.9 0 .7-.4 1.3-1.1 1.6 1.9.4 4.1-.3 4.1-2.4',
  lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.6a2 2 0 0 1 4 0v1.9', open: 'M1.8 4.5v8h12.4V6H8L6.5 4.5z',
  move: 'M8 1.5v13M1.5 8h13M8 1.5 6.2 3.3M8 1.5l1.8 1.8M8 14.5l-1.8-1.8M8 14.5l1.8-1.8M1.5 8l1.8-1.8M1.5 8l1.8 1.8M14.5 8l-1.8-1.8M14.5 8l-1.8 1.8',
  select: 'M2.5 4.5v-2h2M6.5 2.5h3M11.5 2.5h2v2M13.5 6.5v3M13.5 11.5v2h-2M9.5 13.5h-3M4.5 13.5h-2v-2M2.5 9.5v-3',
  crop: 'M4.5 1.5v10h10M1.5 4.5h10v10',
  brush: 'M13.6 2.4c-1.6.4-4.6 3-6.3 5.2l1.1 1.1c2.2-1.7 4.8-4.7 5.2-6.3zM6.6 8.4c-1.6 0-2.6 1.2-2.6 2.6 0 1-.6 1.8-1.6 2.2 2.6.6 5.6-.4 5.6-3.2z',
  eraser: 'M9.5 2.5l4 4-7 7h-3l-2-2a1.4 1.4 0 0 1 0-2zM5.5 6.5l4 4M7.5 13.5h6',
  clone: 'M6 2.5h4v3.5l2.5 2v2.5h-9V8L6 6zM3.5 13.5h9',
  fill: 'M7 2.5l5.5 5.5-4.5 4.5a1.4 1.4 0 0 1-2 0L2.5 9a1.4 1.4 0 0 1 0-2zM2.6 8h9.8M14 10.5s1 1.5 1 2.2a1 1 0 0 1-2 0c0-.7 1-2.2 1-2.2',
  gradient: 'M2.5 2.5h11v11h-11zM2.5 13.5l11-11M2.5 9l6.5-6.5M7 13.5l6.5-6.5',
  eyedropper: 'M10.5 2.5l3 3-1.5 1.5-3-3zM9.8 5.2 3.5 11.5 3 13l1.5-.5 6.3-6.3',
  text: 'M3 3.5h10M8 3.5v10M6 13.5h4',
  shape: 'M2.5 6.5h6v7h-6zM10.5 2.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6',
  redact: 'M2.5 2.5h11v11h-11zM2.5 6.2h11M2.5 9.8h11M6.2 2.5v11M9.8 2.5v11',
  hand: 'M5.5 8V3.5a1 1 0 0 1 2 0V7M7.5 7V2.5a1 1 0 0 1 2 0V7M9.5 7V3.5a1 1 0 0 1 2 0V9c0 3-1.8 5-4.2 5-1.8 0-2.8-1-3.8-2.5l-1.3-2a1 1 0 0 1 1.6-1.2L5.5 10',
  zoom: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10.3 10.3l3.2 3.2M5 7h4M7 5v4',
  zoomOut: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10.3 10.3l3.2 3.2M5 7h4',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  undo: 'M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7', redo: 'M10.5 3l3 3-3 3M13.5 6h-7a4 4 0 0 0 0 8H9',
  compare: 'M8 1.5v13M2.5 3.5h11v9h-11zM8 3.5h5.5v9H8', rulers: 'M1.5 5.5h13v5h-13zM4 5.5v2M6.5 5.5v3M9 5.5v2M11.5 5.5v3',
  help: 'M8 1.8a6.2 6.2 0 1 1 0 12.4A6.2 6.2 0 0 1 8 1.8zM6.3 6.3a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4M8 11.3v.1',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7', save: 'M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10', copy: 'M5.5 5.5h8v8h-8zM2.5 10.5v-8h8',
  rotateLeft: 'M3 6.5a5.2 5.2 0 1 1 1 5.5M3 2.8v3.7h3.7', rotateRight: 'M13 6.5a5.2 5.2 0 1 0-1 5.5M13 2.8v3.7H9.3',
  flipHorizontal: 'M8 1.5v13M6 3.5 2 12h4zM10 3.5l4 8.5h-4z', flipVertical: 'M1.5 8h13M3.5 6 12 2v4zM3.5 10 12 14v-4z',
  straighten: 'M2 11.5 14 4.5M2.5 13.5h11', resize: 'M2.5 6V2.5H6M13.5 10v3.5H10M2.5 2.5l4.5 4.5M13.5 13.5 9 9', canvas: 'M4.5 4.5h7v7h-7zM1.5 1.5h13v13h-13z',
  eye: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4',
  eyeOff: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM2.5 2.5l11 11',
  add: 'M8 3v10M3 8h10', remove: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9', up: 'M8 13V3M4 7l4-4 4 4', down: 'M8 3v10M4 9l4 4 4-4',
  merge: 'M4 2.5v3l4 4 4-4v-3M8 9.5v4', duplicate: 'M5.5 5.5h8v8h-8zM2.5 10.5v-8h8', rasterise: 'M2.5 2.5h11v11h-11zM2.5 8h11M8 2.5v11', flatten: 'M8 2 14 5 8 8 2 5zM2 10.5l6 3 6-3',
  swap: 'M11 2.5l2 2-2 2M13 4.5H6M5 9.5l-2 2 2 2M3 11.5h7', reset: 'M3 6.5a5.2 5.2 0 1 1 1 5.5M3 2.8v3.7h3.7',
  adjust: 'M2.5 4.5h11M2.5 11.5h11M5.5 3v3M10.5 10v3',
  filters: 'M8 2a3.3 3.3 0 1 1 0 6.6A3.3 3.3 0 0 1 8 2zM5.3 7.3a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6zM10.7 7.3a3.3 3.3 0 1 1 0 6.6 3.3 3.3 0 0 1 0-6.6z',
  image: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5', export: 'M8 10V2.5M4.8 5.7 8 2.5l3.2 3.2M3 9.5v4h10v-4',
  layers: 'M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3', history: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v3h3M8 5v3.2l2.2 1.4',
  textLayer: 'M3 3.5h10M8 3.5v10M6 13.5h4', shapeLayer: 'M2.5 6.5h6v7h-6zM10.5 2.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6', auto: 'M8 1.5l1.6 4.9 4.9 1.6-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z',
};

const $ = (id) => document.getElementById(id);
const elements = {
  start: $('start'), editor: $('editor'), open: $('open'), choose: $('choose'), fileInput: $('file-input'), status: $('load-status'), urlForm: $('url-form'), url: $('url'),
  restore: $('restore'), restoreText: $('restore-text'), restoreYes: $('restore-yes'), restoreNo: $('restore-no'), fileName: $('file-name'), fileFacts: $('file-facts'),
  actions: $('actions'), tools: $('tools'), options: $('options'), viewport: $('viewport'), canvas: $('canvas'), rulerX: $('ruler-x'), rulerY: $('ruler-y'),
  rulerCorner: $('ruler-corner'), textInput: $('text-input'), compareLabel: $('compare-label'), statusPoint: $('status-point'), statusSize: $('status-size'),
  statusMemory: $('status-memory'), statusMessage: $('status-message'), upperTabs: $('upper-tabs'), upperBody: $('upper-body'), lowerTabs: $('lower-tabs'),
  lowerBody: $('lower-body'), shortcuts: $('shortcuts'), shortcutsClose: $('shortcuts-close'), shortcutsList: $('shortcuts-list'),
};

const state = {
  doc: null, // { width, height, layers (bottom first), activeId, selection: null | { shape, x, y, width, height } }
  name: 'image', opening: false, writable: new Set(['png', 'jpeg']),
  tool: 'brush', view: { zoom: 1, x: 0, y: 0 }, fitted: true,
  primary: '#000000', secondary: '#ffffff',
  brush: { size: 24, hardness: 80, opacity: 100 },
  eraser: { size: 32, hardness: 80, opacity: 100 },
  clone: { size: 40, hardness: 60, opacity: 100, source: null, offset: null },
  fill: { tolerance: 32, opacity: 100 },
  gradient: { kind: 'linear', transparent: false, opacity: 100 },
  text: { font: FONTS[0], size: 64, weight: 700, italic: false, align: 'left', strokeWidth: 0, shadow: false },
  shape: { shape: 'rectangle', strokeWidth: 6, filled: false },
  redact: { mode: 'pixelate', strength: 14 },
  select: { shape: 'rectangle' },
  crop: { aspect: 'free', portrait: false, box: null },
  adjustments: neutralAdjustments(), filter: 'original', filterStrength: 100,
  levelsChannel: 'rgb', curvesChannel: 'rgb', curvePoint: -1,
  straighten: 0,
  resize: { width: 0, height: 0, keep: true },
  canvasSize: { width: 0, height: 0, anchor: 'centre', filled: false },
  export: { format: 'png', quality: 90, scale: 100, sizes: [16, 32, 48, 256], name: '', estimate: null, estimating: false },
  rulers: false, compare: { split: false, at: 0.5, holding: false },
  upper: 'adjust', lower: 'layers',
  gesture: null, spaceHeld: false, pointer: null, screenPointer: null, lastPaint: null, draft: null, textEdit: null, message: '',
  saved: { state: 'idle', tooLarge: false },
};
const history = createHistory({ byteLimit: historyBudget() });
const syncs = [];
const { choice, toggle, numberField, selectField, note, row, caption } = formControls(syncs);
const icon = (name, size = 16) => lineIcon(ICON_PATHS[name], size);
const bytes = (count) => formatBytes(count, uiLang());
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const createCanvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
const context2d = (canvas, options) => canvas.getContext('2d', options);
const withShortcut = (label, key) => translate('photoWithShortcut', { label, key });
const toolName = (tool) => translate(TOOL_LABELS[tool]);
const number = (value, digits = 0) => new Intl.NumberFormat(uiLang(), { maximumFractionDigits: digits }).format(value);
const isTyping = (target) => target instanceof Element && !!target.closest('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]), textarea, select, [contenteditable="true"]');

// ------------------------------------------------------------------------------------------------------- the document
const activeLayer = () => (state.doc ? state.doc.layers.find((layer) => layer.id === state.doc.activeId) || state.doc.layers[state.doc.layers.length - 1] : null);
const activeIndex = () => (state.doc ? state.doc.layers.findIndex((layer) => layer.id === activeLayer().id) : -1);
const withLayer = (doc, id, change) => ({ ...doc, layers: doc.layers.map((layer) => (layer.id === id ? { ...layer, ...change } : layer)) });
const measureContext = context2d(createCanvas(1, 1));
const measure = (font, line) => { measureContext.font = font; return measureContext.measureText(line).width || line.length * 0.6 * parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] || 16); };

/** A new state of the picture, kept in the history under `step` (STEP_LABELS). */
function commit(step, next) {
  const bytesAdded = addedBytes(next.layers, history.current ? history.current.layers : []);
  history.push(step, next, bytesAdded);
  setDoc(next);
  scheduleAutosave();
}
/** The picture shown changed (without a step in the history: a preview, undo, a layer chosen). */
function setDoc(next, { keepView = true } = {}) {
  const resized = !state.doc || state.doc.width !== next.width || state.doc.height !== next.height;
  const repaint = !state.doc || state.doc.layers !== next.layers;
  state.doc = next;
  if (repaint) invalidate(); else queueRender();
  if (resized) {
    state.resize = { ...state.resize, width: next.width, height: next.height };
    state.canvasSize = { ...state.canvasSize, width: next.width, height: next.height };
    state.crop.box = null;
    if (!keepView || state.fitted) fit();
  }
  refresh();
}
function undo() {
  if (state.gesture) return;
  finishTextEdit();
  if (adjusting()) { dropAdjustments(); return; }
  if (!history.canUndo) return;
  const label = history.undoLabel();
  setDoc(history.undo());
  say(translate('photoUndone', { step: translate(STEP_LABELS[label] || 'photoStepOpen') }));
  scheduleAutosave();
}
function redo() {
  if (!history.canRedo || state.gesture) return;
  finishTextEdit();
  dropAdjustments();
  const label = history.redoLabel();
  setDoc(history.redo());
  say(translate('photoRedone', { step: translate(STEP_LABELS[label] || 'photoStepOpen') }));
  scheduleAutosave();
}
function jumpTo(index) {
  if (state.gesture) return;
  finishTextEdit();
  dropAdjustments();
  setDoc(history.jumpTo(index));
  scheduleAutosave();
}

/** The layer to paint on: the active one when it holds pixels (a text or shape: say so). */
function paintableLayer() {
  const layer = activeLayer();
  if (!layer) return null;
  if (isVector(layer)) { say(translate('photoNeedsPixels'), true); return null; }
  if (!layer.visible) { say(translate('photoLayerHidden'), true); return null; }
  return layer;
}
/** The selection as a path on a context (in picture pixels). */
function selectionPath(context, selection) {
  context.beginPath();
  if (selection.shape === 'ellipse') context.ellipse(selection.x + selection.width / 2, selection.y + selection.height / 2, Math.max(0.5, selection.width / 2), Math.max(0.5, selection.height / 2), 0, 0, Math.PI * 2);
  else context.rect(selection.x, selection.y, selection.width, selection.height);
}
const clipToSelection = (context) => { if (state.doc.selection) { selectionPath(context, state.doc.selection); context.clip(); } };
const insideSelection = (point, selection = state.doc && state.doc.selection) => {
  if (!selection) return true;
  if (selection.shape === 'ellipse') {
    const rx = selection.width / 2, ry = selection.height / 2;
    return rx > 0 && ry > 0 && ((point.x - selection.x - rx) / rx) ** 2 + ((point.y - selection.y - ry) / ry) ** 2 <= 1;
  }
  return point.x >= selection.x && point.y >= selection.y && point.x <= selection.x + selection.width && point.y <= selection.y + selection.height;
};

// ------------------------------------------------------------------------------------------------------- drawing it
// The picture as it looks (every layer, the previews in `live`), drawn once for each change; the stage draws it zoomed.
const composite = createCanvas(1, 1);
const compositeContext = context2d(composite, { willReadFrequently: false });
const live = new Map(); // layer id -> pixels shown instead (a stroke being painted, the adjustments' preview, a layer moved)
let compositeDirty = true, compositeVersion = 0, frameQueued = false, beforeCanvas = null, beforeKey = null;
const displayContext = context2d(elements.canvas);
let checker = null;

function invalidate() { compositeDirty = true; queueRender(); }
function queueRender() {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(render);
}
function renderComposite() {
  const { width, height } = state.doc;
  if (composite.width !== width || composite.height !== height) Object.assign(composite, { width, height });
  const layers = state.draft ? withDraft(state.doc.layers, state.draft) : state.doc.layers;
  compositeLayers(compositeContext, layers, { width, height, sources: live });
  compositeDirty = false;
  compositeVersion++;
}
// A layer being drawn or typed: in its place (a text edited), else above the active one.
function withDraft(layers, draft) {
  if (layers.some((layer) => layer.id === draft.id)) return layers.map((layer) => (layer.id === draft.id ? draft : layer));
  const index = layers.findIndex((layer) => layer.id === state.doc.activeId), list = [...layers];
  list.splice(index + 1, 0, draft);
  return list;
}

/** The picture to compare with: without the adjustments being tried, else as it was opened. */
function beforePicture() {
  const previewing = !isNeutral(state.adjustments);
  const source = previewing ? state.doc : history.first;
  if (!source) return null;
  const key = previewing ? state.doc : source;
  if (beforeKey !== key || !beforeCanvas) {
    beforeCanvas = createCanvas(source.width, source.height);
    compositeLayers(context2d(beforeCanvas), source.layers, { width: source.width, height: source.height });
    beforeKey = key;
  }
  return beforeCanvas;
}

function checkerPattern(context) {
  if (checker) return checker;
  const tile = createCanvas(16, 16), tileContext = context2d(tile);
  tileContext.fillStyle = '#ffffff'; tileContext.fillRect(0, 0, 16, 16);
  tileContext.fillStyle = '#d6d9de'; tileContext.fillRect(0, 0, 8, 8); tileContext.fillRect(8, 8, 8, 8);
  checker = context.createPattern(tile, 'repeat');
  return checker;
}
const RULER = 20;
function render() {
  frameQueued = false;
  const viewport = elements.viewport, ratio = window.devicePixelRatio || 1;
  const width = viewport.clientWidth, height = viewport.clientHeight;
  const canvas = elements.canvas;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) Object.assign(canvas, { width: Math.round(width * ratio), height: Math.round(height * ratio) });
  const context = displayContext;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!state.doc) return;
  if (compositeDirty) renderComposite();
  const { zoom, x, y } = state.view, doc = state.doc;
  const frame = { x, y, width: doc.width * zoom, height: doc.height * zoom };
  context.save();
  context.shadowColor = 'rgba(0, 0, 0, .45)';
  context.shadowBlur = 24;
  context.fillStyle = checkerPattern(context);
  context.fillRect(frame.x, frame.y, frame.width, frame.height);
  context.restore();
  context.save();
  context.imageSmoothingEnabled = zoom < 2;
  context.imageSmoothingQuality = 'high';
  const straightening = state.straighten !== 0 && state.upper === 'image';
  if (straightening) {
    context.translate(frame.x + frame.width / 2, frame.y + frame.height / 2);
    context.rotate(state.straighten * Math.PI / 180);
    context.drawImage(composite, -frame.width / 2, -frame.height / 2, frame.width, frame.height);
  } else {
    const comparing = state.compare.holding || state.compare.split;
    const before = comparing ? beforePicture() : null;
    if (before && state.compare.holding) context.drawImage(before, frame.x, frame.y, frame.width, frame.height);
    else if (before && state.compare.split) {
      const splitX = frame.x + frame.width * state.compare.at;
      context.save(); context.beginPath(); context.rect(frame.x, frame.y, splitX - frame.x, frame.height); context.clip();
      context.drawImage(before, frame.x, frame.y, frame.width, frame.height);
      context.restore();
      context.save(); context.beginPath(); context.rect(splitX, frame.y, frame.x + frame.width - splitX, frame.height); context.clip();
      context.drawImage(composite, frame.x, frame.y, frame.width, frame.height);
      context.restore();
    } else context.drawImage(composite, frame.x, frame.y, frame.width, frame.height);
  }
  context.restore();
  drawOverlays(context, frame);
  if (state.rulers) drawRulers();
}

const toScreen = (point) => ({ x: state.view.x + point.x * state.view.zoom, y: state.view.y + point.y * state.view.zoom });
let antsOffset = 0;
function drawOverlays(context, frame) {
  const doc = state.doc, zoom = state.view.zoom;
  context.save();
  context.lineWidth = 1;
  if (state.straighten !== 0 && state.upper === 'image') {
    const kept = straightenSize(doc.width, doc.height, state.straighten);
    const keptWidth = kept.width * zoom, keptHeight = kept.height * zoom;
    const left = frame.x + (frame.width - keptWidth) / 2, top = frame.y + (frame.height - keptHeight) / 2;
    shadeOutside(context, { x: left, y: top, width: keptWidth, height: keptHeight });
    grid(context, { x: left, y: top, width: keptWidth, height: keptHeight }, 6, 'rgba(255, 255, 255, .35)');
    context.strokeStyle = '#fff';
    context.strokeRect(left + 0.5, top + 0.5, keptWidth - 1, keptHeight - 1);
  }
  if (state.compare.split && !state.compare.holding && !(state.straighten && state.upper === 'image')) {
    const splitX = Math.round(frame.x + frame.width * state.compare.at) + 0.5;
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.beginPath(); context.moveTo(splitX, frame.y); context.lineTo(splitX, frame.y + frame.height); context.stroke();
    context.fillStyle = '#fff';
    context.beginPath(); context.arc(splitX, frame.y + frame.height / 2, 11, 0, Math.PI * 2); context.fill();
    context.strokeStyle = '#111';
    context.lineWidth = 1.6;
    context.beginPath();
    const middle = frame.y + frame.height / 2;
    context.moveTo(splitX - 3, middle - 4); context.lineTo(splitX - 7, middle); context.lineTo(splitX - 3, middle + 4);
    context.moveTo(splitX + 3, middle - 4); context.lineTo(splitX + 7, middle); context.lineTo(splitX + 3, middle + 4);
    context.stroke();
    context.lineWidth = 1;
  }
  const layer = activeLayer();
  if (layer && isVector(layer) && ['move', 'text', 'shape'].includes(state.tool) && !state.textEdit) {
    const corners = layerCorners(layer, measure).map((corner) => toScreen(corner));
    context.setLineDash([4, 3]);
    context.strokeStyle = 'rgba(0, 0, 0, .6)';
    polygon(context, corners); context.stroke();
    context.lineDashOffset = 3.5;
    context.strokeStyle = '#fff';
    polygon(context, corners); context.stroke();
    context.setLineDash([]);
    context.lineDashOffset = 0;
  }
  if (doc.selection && state.tool !== 'crop') {
    const corner = toScreen({ x: doc.selection.x, y: doc.selection.y });
    const area = { ...doc.selection, x: corner.x, y: corner.y, width: doc.selection.width * zoom, height: doc.selection.height * zoom };
    context.translate(0.5, 0.5);
    context.strokeStyle = '#000';
    selectionPath(context, area); context.stroke();
    context.setLineDash([5, 5]);
    context.lineDashOffset = -antsOffset;
    context.strokeStyle = '#fff';
    selectionPath(context, area); context.stroke();
    context.setLineDash([]);
    context.translate(-0.5, -0.5);
  }
  if (state.tool === 'crop' && state.crop.box) {
    const box = cropScreenBox();
    shadeOutside(context, box);
    grid(context, box, 3, 'rgba(255, 255, 255, .45)');
    context.strokeStyle = '#fff';
    context.lineWidth = 1.5;
    context.strokeRect(box.x, box.y, box.width, box.height);
    context.fillStyle = '#fff';
    context.strokeStyle = 'rgba(0, 0, 0, .55)';
    context.lineWidth = 1;
    for (const handle of HANDLES) {
      const point = handlePoint(box, handle);
      context.fillRect(point.x - 5, point.y - 5, 10, 10);
      context.strokeRect(point.x - 5.5, point.y - 5.5, 11, 11);
    }
  }
  if (state.gesture && state.gesture.overlay) state.gesture.overlay(context);
  const pointer = state.pointer;
  if (pointer && !state.gesture?.panning && ['brush', 'eraser', 'clone'].includes(state.tool) && !state.spaceHeld) {
    const centre = toScreen(pointer), radius = Math.max(1, state[state.tool].size / 2 * zoom);
    context.strokeStyle = 'rgba(0, 0, 0, .7)';
    context.beginPath(); context.arc(centre.x, centre.y, radius + 0.5, 0, Math.PI * 2); context.stroke();
    context.strokeStyle = 'rgba(255, 255, 255, .9)';
    context.beginPath(); context.arc(centre.x, centre.y, Math.max(0.5, radius - 0.5), 0, Math.PI * 2); context.stroke();
  }
  if (state.tool === 'clone' && state.clone.source) {
    const source = state.gesture && state.gesture.cloneAt ? state.gesture.cloneAt : state.clone.source;
    const centre = toScreen(source);
    context.strokeStyle = '#fff';
    context.lineWidth = 1.5;
    context.beginPath(); context.moveTo(centre.x - 8, centre.y); context.lineTo(centre.x + 8, centre.y); context.moveTo(centre.x, centre.y - 8); context.lineTo(centre.x, centre.y + 8); context.stroke();
    context.strokeStyle = 'rgba(0, 0, 0, .6)';
    context.lineWidth = 1;
    context.beginPath(); context.arc(centre.x, centre.y, 5, 0, Math.PI * 2); context.stroke();
  }
  context.restore();
}
function polygon(context, points) {
  context.beginPath();
  points.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
  context.closePath();
}
function shadeOutside(context, box) {
  context.save();
  context.fillStyle = 'rgba(0, 0, 0, .55)';
  context.beginPath();
  context.rect(0, 0, elements.viewport.clientWidth, elements.viewport.clientHeight);
  context.rect(box.x, box.y, box.width, box.height);
  context.fill('evenodd');
  context.restore();
}
function grid(context, box, parts, colour) {
  context.save();
  context.strokeStyle = colour;
  context.beginPath();
  for (let i = 1; i < parts; i++) {
    const across = Math.round(box.x + box.width * i / parts) + 0.5, down = Math.round(box.y + box.height * i / parts) + 0.5;
    context.moveTo(across, box.y); context.lineTo(across, box.y + box.height);
    context.moveTo(box.x, down); context.lineTo(box.x + box.width, down);
  }
  context.stroke();
  context.restore();
}
const cropScreenBox = () => {
  const box = state.crop.box, corner = toScreen({ x: box.left, y: box.top });
  return { x: corner.x, y: corner.y, width: box.width * state.view.zoom, height: box.height * state.view.zoom };
};
const handlePoint = (box, handle) => ({
  x: box.x + (handle.includes('w') ? 0 : handle.includes('e') ? box.width : box.width / 2),
  y: box.y + (handle.includes('n') ? 0 : handle.includes('s') ? box.height : box.height / 2),
});

function drawRulers() {
  const ratio = window.devicePixelRatio || 1, { zoom, x, y } = state.view;
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((each) => each * zoom >= 60) || 10000;
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--on-surface-variant').trim() || '#a2acbd', background = styles.getPropertyValue('--container').trim() || '#11161e';
  for (const [canvas, across] of [[elements.rulerX, true], [elements.rulerY, false]]) {
    const length = across ? elements.viewport.clientWidth : elements.viewport.clientHeight;
    const w = across ? length : RULER, h = across ? RULER : length;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) Object.assign(canvas, { width: Math.round(w * ratio), height: Math.round(h * ratio) });
    const context = context2d(canvas);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = background;
    context.fillRect(0, 0, w, h);
    context.strokeStyle = ink;
    context.fillStyle = ink;
    context.font = '10px system-ui, sans-serif';
    context.lineWidth = 1;
    const origin = across ? x : y;
    const first = Math.floor(-origin / zoom / step) * step, last = (length - origin) / zoom;
    context.beginPath();
    for (let value = first; value <= last; value += step / 5) {
      const at = Math.round(origin + value * zoom) + 0.5, major = Math.abs(value / step - Math.round(value / step)) < 1e-6;
      const tick = major ? RULER : RULER / 4;
      if (across) { context.moveTo(at, RULER - tick); context.lineTo(at, RULER); } else { context.moveTo(RULER - tick, at); context.lineTo(RULER, at); }
      if (major) {
        if (across) context.fillText(String(Math.round(value)), at + 3, 9);
        else { context.save(); context.translate(9, at + 3); context.rotate(-Math.PI / 2); context.textAlign = 'right'; context.fillText(String(Math.round(value)), 0, 0); context.restore(); }
      }
    }
    context.stroke();
    if (state.screenPointer) {
      const at = across ? state.screenPointer.x : state.screenPointer.y;
      context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7dd3fc';
      context.beginPath();
      if (across) { context.moveTo(at + 0.5, 0); context.lineTo(at + 0.5, RULER); } else { context.moveTo(0, at + 0.5); context.lineTo(RULER, at + 0.5); }
      context.stroke();
    }
  }
}

// The marching ants move while there is a selection (not when motion is reduced).
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
setInterval(() => {
  if (!state.doc || !state.doc.selection || reducedMotion.matches || document.hidden) return;
  antsOffset = (antsOffset + 1) % 10;
  queueRender();
}, 120);

// ------------------------------------------------------------------------------------------------------- the view
function viewportSize() { return { width: elements.viewport.clientWidth || 800, height: elements.viewport.clientHeight || 600 }; }
function fit() {
  if (!state.doc) return;
  const { width, height } = viewportSize();
  state.view = fitView(state.doc.width, state.doc.height, width, height, state.rulers ? 40 : 28);
  state.fitted = true;
  refreshZoom();
  queueRender();
}
function setZoom(zoom, point = null) {
  if (!state.doc) return;
  const { width, height } = viewportSize();
  state.view = zoomAt(state.view, zoom, point || { x: width / 2, y: height / 2 });
  state.fitted = false;
  refreshZoom();
  queueRender();
}
function panBy(dx, dy) {
  state.view = { ...state.view, x: state.view.x + dx, y: state.view.y + dy };
  state.fitted = false;
  queueRender();
}
function pictureAt(event) {
  const box = elements.viewport.getBoundingClientRect();
  return toPicture(state.view, event.clientX - box.left, event.clientY - box.top);
}
function screenAt(event) {
  const box = elements.viewport.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

// ------------------------------------------------------------------------------------------------------- controls
let sayTimer = 0;
/** A short message in the status bar (read out). */
function say(message, problem = false) {
  state.message = message;
  elements.statusMessage.textContent = message;
  elements.statusMessage.classList.toggle('problem', problem);
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { if (state.message === message) { state.message = ''; elements.statusMessage.textContent = ''; } }, 5000);
}
function startStatus(message, problem = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle('problem', problem);
}

/** A button with an icon: its name read out and shown as a tooltip, with its shortcut when it has one. */
function iconButton(testid, iconName, label, run, { key = '', className = 'tool', text = false } = {}) {
  const button = makeElement('button', className, '', testid);
  button.type = 'button';
  button.append(icon(iconName));
  if (text) button.append(makeElement('span', '', label, `${testid}-text`));
  else button.setAttribute('aria-label', label);
  button.title = key ? withShortcut(label, key) : label;
  if (key) button.setAttribute('aria-keyshortcuts', key.replace(/Ctrl/g, 'Control'));
  button.addEventListener('click', run);
  return button;
}
const textButton = (testid, label, run, className = 'tool wide small') => {
  const button = makeElement('button', className, label, testid);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
};

/**
 * A slider with its name and a number that can be typed: `set` follows it as it moves, `done` once let go (or typed).
 * A double click puts it back to `neutral`.
 */
function slider(testid, label, { min, max, step }, get, set, { done = () => {}, neutral = null, disabled = () => false, list = syncs } = {}) {
  const wrap = makeElement('div', 'slider', '', `${testid}-field`);
  const name = makeElement('label', 'slider-label', label, `${testid}-label`);
  const range = makeElement('input', '', '', testid);
  Object.assign(range, { type: 'range', min: String(min), max: String(max), step: String(step), id: `photo-${testid}` });
  name.htmlFor = range.id;
  const value = makeElement('input', 'slider-value', '', `${testid}-value`);
  Object.assign(value, { type: 'number', min: String(min), max: String(max), step: String(step), inputMode: 'decimal' });
  value.setAttribute('aria-label', label);
  range.addEventListener('input', () => set(Number(range.value)));
  range.addEventListener('change', () => done());
  value.addEventListener('change', () => {
    const typed = Number(value.value);
    if (value.value === '' || !Number.isFinite(typed)) { sync(); return; }
    set(clamp(typed, min, max));
    done();
  });
  if (neutral !== null) {
    range.addEventListener('dblclick', () => { set(neutral); done(); });
    range.title = translate('photoSliderReset');
  }
  const sync = () => {
    const current = get(), off = !!disabled();
    range.value = String(current);
    if (document.activeElement !== value) value.value = String(Math.round(current * 100) / 100);
    range.disabled = off;
    value.disabled = off;
    wrap.classList.toggle('disabled', off);
    wrap.classList.toggle('changed', neutral !== null && current !== neutral);
  };
  list.push(sync);
  wrap.append(name, value, range);
  return wrap;
}
function section(testid, title, ...children) {
  const element = makeElement('section', 'panel-section', '', testid);
  if (title) element.append(makeElement('h3', 'section-title', title, `${testid}-title`));
  element.append(...children.filter(Boolean));
  return element;
}
const buttonRow = (testid, ...buttons) => {
  const element = makeElement('div', 'button-row', '', testid);
  element.append(...buttons.filter(Boolean));
  arrowKeys.rovingFocus(element, { items: 'button' });
  return element;
};

// ------------------------------------------------------------------------------------------------------- the toolbar
function buildActions() {
  const zoomValue = makeElement('button', 'tool zoom-value', '', 'photo-zoom-value');
  zoomValue.type = 'button';
  zoomValue.title = withShortcut(translate('studioZoomFit'), 'Ctrl+0');
  zoomValue.addEventListener('click', fit);
  zoomValue.addEventListener('dblclick', () => setZoom(1));
  const undoButton = iconButton('photo-undo', 'undo', translate('undo'), undo, { key: 'Ctrl+Z' });
  const redoButton = iconButton('photo-redo', 'redo', translate('photoRedo'), redo, { key: 'Ctrl+Y' });
  const compareButton = iconButton('photo-compare', 'compare', translate('photoCompare'), () => { state.compare.split = !state.compare.split; refresh(); queueRender(); });
  const rulersButton = iconButton('photo-rulers', 'rulers', translate('photoRulers'), toggleRulers, { key: 'Ctrl+R' });
  const helpButton = iconButton('photo-help', 'help', translate('photoShortcuts'), openShortcuts, { key: '?' });
  const group = makeElement('div', 'action-group', '', 'photo-action-buttons');
  group.append(undoButton, redoButton, makeElement('span', 'divider', '', 'photo-divider'),
    iconButton('photo-zoom-out', 'zoomOut', translate('studioZoomOut'), () => setZoom(steppedZoom(state.view.zoom, -1)), { key: 'Ctrl+-' }),
    zoomValue,
    iconButton('photo-zoom-in', 'zoom', translate('photoZoomIn'), () => setZoom(steppedZoom(state.view.zoom, 1)), { key: 'Ctrl+=' }),
    iconButton('photo-zoom-fit', 'fit', translate('studioZoomFit'), fit, { key: 'Ctrl+0' }),
    makeElement('span', 'divider', '', 'photo-divider'), compareButton, rulersButton, helpButton);
  arrowKeys.rovingFocus(group, { items: 'button' });
  const at = makeElement('input', 'compare-at', '', 'photo-compare-at');
  Object.assign(at, { type: 'range', min: '0', max: '100', step: '1' });
  at.setAttribute('aria-label', translate('photoCompareAt'));
  at.addEventListener('input', () => { state.compare.at = Number(at.value) / 100; queueRender(); });
  elements.actions.append(group, at);
  syncs.push(() => {
    undoButton.disabled = !history.canUndo;
    redoButton.disabled = !history.canRedo;
    undoButton.title = history.canUndo ? withShortcut(translate('photoUndoStep', { step: translate(STEP_LABELS[history.undoLabel()] || 'photoStepOpen') }), 'Ctrl+Z') : withShortcut(translate('undo'), 'Ctrl+Z');
    redoButton.title = history.canRedo ? withShortcut(translate('photoRedoStep', { step: translate(STEP_LABELS[history.redoLabel()] || 'photoStepOpen') }), 'Ctrl+Y') : withShortcut(translate('photoRedo'), 'Ctrl+Y');
    zoomValue.textContent = `${number(state.view.zoom * 100)} %`;
    zoomValue.setAttribute('aria-label', translate('photoZoomLevel', { percent: Math.round(state.view.zoom * 100) }));
    compareButton.setAttribute('aria-pressed', String(state.compare.split));
    rulersButton.setAttribute('aria-pressed', String(state.rulers));
    at.hidden = !state.compare.split;
    at.value = String(Math.round(state.compare.at * 100));
  });
}
function refreshZoom() {
  const value = document.querySelector('[data-testid="photo-zoom-value"]');
  if (value) {
    value.textContent = `${number(state.view.zoom * 100)} %`;
    value.setAttribute('aria-label', translate('photoZoomLevel', { percent: Math.round(state.view.zoom * 100) }));
  }
  elements.statusSize.textContent = state.doc ? translate('photoStatusSize', { width: state.doc.width, height: state.doc.height, percent: Math.round(state.view.zoom * 100) }) : '';
}
function toggleRulers() {
  state.rulers = !state.rulers;
  elements.viewport.classList.toggle('with-rulers', state.rulers);
  for (const element of [elements.rulerX, elements.rulerY, elements.rulerCorner]) element.hidden = !state.rulers;
  refresh();
  queueRender();
}

// ------------------------------------------------------------------------------------------------------- the toolbox
function buildToolbox() {
  const list = makeElement('div', 'tool-list', '', 'photo-tool-list');
  for (const tool of TOOLS) {
    const button = iconButton('photo-tool', tool, toolName(tool), () => chooseTool(tool), { key: TOOL_KEYS[tool], className: 'tool-button' });
    button.dataset.tool = tool;
    list.append(button);
  }
  arrowKeys.rovingFocus(list, { items: 'button', orientation: 'vertical', current: (buttons) => buttons.find((button) => button.dataset.tool === state.tool) });
  const colours = makeElement('div', 'colours', '', 'photo-colours');
  const swatch = (testid, label, which) => {
    const wrap = makeElement('label', `swatch ${which}`, '', `${testid}-label`);
    wrap.title = label;
    const input = makeElement('input', '', '', testid);
    input.type = 'color';
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => { state[which] = input.value; colourChanged(); });
    wrap.append(input);
    syncs.push(() => { input.value = state[which]; wrap.style.setProperty('--swatch', state[which]); });
    return wrap;
  };
  colours.append(swatch('photo-primary', translate('photoPrimary'), 'primary'), swatch('photo-secondary', translate('photoSecondary'), 'secondary'),
    iconButton('photo-swap', 'swap', translate('photoSwapColours'), swapColours, { key: 'X', className: 'tool small' }),
    iconButton('photo-reset-colours', 'reset', translate('photoResetColours'), resetColours, { key: 'D', className: 'tool small' }));
  elements.tools.append(list, colours);
  syncs.push(() => {
    for (const button of list.children) button.setAttribute('aria-pressed', String(button.dataset.tool === state.tool));
  });
}
function swapColours() { [state.primary, state.secondary] = [state.secondary, state.primary]; colourChanged(); }
function resetColours() { state.primary = '#000000'; state.secondary = '#ffffff'; colourChanged(); }
/** The colours changed: a text or shape chosen takes them (its colour the first, its outline or fill the second). */
function colourChanged() {
  const layer = activeLayer();
  if (layer && layer.kind === 'text' && ['text', 'move'].includes(state.tool)) restyle('text', { color: state.primary, strokeColor: state.secondary });
  else if (layer && layer.kind === 'shape' && ['shape', 'move'].includes(state.tool)) restyle('shape', { stroke: state.primary, fill: layer.fill ? state.secondary : '' });
  refresh();
}
/** A text's or shape's look changed from the options: the layer being typed, else the active one (one step). */
function restyle(kind, change) {
  if (state.textEdit && kind === 'text') {
    state.textEdit.layer = { ...state.textEdit.layer, ...change };
    showTextEdit();
    return;
  }
  const layer = activeLayer();
  if (!layer || layer.kind !== kind) return;
  styleTimer.pending = { kind, layer: layer.id };
  setDoc(withLayer(state.doc, layer.id, change));
  clearTimeout(styleTimer.id);
  styleTimer.id = setTimeout(settleStyle, 400);
}
const styleTimer = { id: 0, pending: null };
function settleStyle() {
  clearTimeout(styleTimer.id);
  if (!styleTimer.pending || !state.doc) return;
  const { kind } = styleTimer.pending;
  styleTimer.pending = null;
  if (history.current !== state.doc) commit(kind, state.doc);
}

function chooseTool(tool) {
  if (!TOOLS.includes(tool) || !state.doc) return;
  if (state.tool === tool) return;
  finishTextEdit();
  settleStyle();
  state.tool = tool;
  if (tool === 'crop') startCrop();
  else state.crop.box = null;
  buildOptions();
  updateCursor();
  refresh();
  queueRender();
}
function updateCursor() {
  const cursors = { move: 'move', select: 'crosshair', crop: 'crosshair', brush: 'none', eraser: 'none', clone: 'none', fill: 'cell', gradient: 'crosshair', eyedropper: 'copy',
    text: 'text', shape: 'crosshair', redact: 'crosshair', hand: 'grab', zoom: 'zoom-in' };
  elements.viewport.style.cursor = state.gesture && state.gesture.panning ? 'grabbing' : state.spaceHeld ? 'grab' : cursors[state.tool] || 'default';
}

// ------------------------------------------------------------------------------------------------------- the options bar
const optionSyncs = [];
const options = formControls(optionSyncs);
const optionSlider = (testid, label, range, get, set, extra = {}) => slider(testid, label, range, get, set, { ...extra, list: optionSyncs });
function brushOptions(tool) {
  const settings = state[tool];
  return [
    optionSlider(`photo-${tool}-size`, translate('photoSize'), { min: 1, max: 500, step: 1 }, () => settings.size, (value) => { settings.size = value; queueRender(); }),
    optionSlider(`photo-${tool}-hardness`, translate('photoHardness'), { min: 0, max: 100, step: 1 }, () => settings.hardness, (value) => { settings.hardness = value; }),
    optionSlider(`photo-${tool}-opacity`, translate('photoOpacity'), { min: 1, max: 100, step: 1 }, () => settings.opacity, (value) => { settings.opacity = value; }),
  ];
}
function buildOptions() {
  optionSyncs.length = 0;
  const tool = state.tool;
  const parts = [makeElement('span', 'options-title', toolName(tool), 'photo-options-title')];
  const hint = (text) => makeElement('span', 'options-hint', text, 'photo-options-hint');
  if (tool === 'move') parts.push(hint(translate('photoMoveHint')));
  else if (tool === 'select') {
    parts.push(options.choice('photo-select-shape', translate('photoSelectShape'), () => ['rectangle', 'ellipse'].map((value) => ({ value, label: translate(SHAPE_LABELS[value]) })),
      () => state.select.shape, (value) => { state.select.shape = value; refresh(); }, 'small'),
    buttonRow('photo-select-actions',
      textButton('photo-select-all', withShortcut(translate('photoSelectAll'), 'Ctrl+A'), selectAll),
      textButton('photo-deselect', withShortcut(translate('photoDeselect'), 'Ctrl+D'), deselect),
      textButton('photo-crop-selection', translate('photoCropToSelection'), cropToSelection),
      textButton('photo-fill-selection', translate('photoFillSelection'), fillSelection),
      textButton('photo-clear-selection', withShortcut(translate('photoClearSelection'), 'Delete'), clearSelection)));
    optionSyncs.push(() => {
      const none = !state.doc || !state.doc.selection;
      for (const testid of ['photo-deselect', 'photo-crop-selection', 'photo-fill-selection', 'photo-clear-selection']) elements.options.querySelector(`[data-testid="${testid}"]`).disabled = none;
    });
  } else if (tool === 'crop') {
    const aspects = () => ASPECTS.map((value) => ({ value, label: ASPECT_LABELS[value] ? translate(ASPECT_LABELS[value]) : value }));
    const box = () => state.crop.box || { left: 0, top: 0, width: 0, height: 0 };
    const field = (testid, label, key, limit) => options.numberField(testid, label, { min: 0, max: 16384, step: 1 }, () => Math.round(box()[key]), (value) => setCropField(key, value, limit));
    parts.push(options.selectField('photo-crop-aspect', translate('photoAspect'), aspects, () => state.crop.aspect, (value) => { state.crop.aspect = value; resetCropBox(); }),
      options.toggle('photo-crop-portrait', translate('photoPortrait'), () => state.crop.portrait, (value) => { state.crop.portrait = value; resetCropBox(); }, () => ['free', 'original'].includes(state.crop.aspect)),
      field('photo-crop-x', 'X', 'left'), field('photo-crop-y', 'Y', 'top'), field('photo-crop-width', translate('studioWidth'), 'width'), field('photo-crop-height', translate('studioHeight'), 'height'),
      buttonRow('photo-crop-actions',
        textButton('photo-crop-apply', withShortcut(translate('photoApply'), 'Enter'), applyCrop, 'primary small'),
        textButton('photo-crop-cancel', withShortcut(translate('cancel'), 'Esc'), resetCropBox)));
  } else if (['brush', 'eraser', 'clone'].includes(tool)) {
    parts.push(...brushOptions(tool));
    if (tool === 'clone') parts.push(hint(translate('photoCloneHint')));
  } else if (tool === 'fill') {
    parts.push(optionSlider('photo-fill-tolerance', translate('photoTolerance'), { min: 0, max: 255, step: 1 }, () => state.fill.tolerance, (value) => { state.fill.tolerance = value; }),
      optionSlider('photo-fill-opacity', translate('photoOpacity'), { min: 1, max: 100, step: 1 }, () => state.fill.opacity, (value) => { state.fill.opacity = value; }));
  } else if (tool === 'gradient') {
    parts.push(options.choice('photo-gradient-kind', translate('photoGradientKind'), () => Object.keys(GRADIENT_LABELS).map((value) => ({ value, label: translate(GRADIENT_LABELS[value]) })),
      () => state.gradient.kind, (value) => { state.gradient.kind = value; refresh(); }, 'small'),
    options.toggle('photo-gradient-transparent', translate('photoGradientTransparent'), () => state.gradient.transparent, (value) => { state.gradient.transparent = value; }),
    optionSlider('photo-gradient-opacity', translate('photoOpacity'), { min: 1, max: 100, step: 1 }, () => state.gradient.opacity, (value) => { state.gradient.opacity = value; }));
  } else if (tool === 'eyedropper') parts.push(hint(translate('photoEyedropperHint')));
  else if (tool === 'text') parts.push(...textOptions());
  else if (tool === 'shape') {
    parts.push(options.choice('photo-shape-kind', translate('photoToolShape'), () => SHAPES.map((value) => ({ value, label: translate(SHAPE_LABELS[value]) })),
      () => state.shape.shape, (value) => { state.shape.shape = value; refresh(); }, 'small'),
    optionSlider('photo-shape-width', translate('photoLineWidth'), { min: 0, max: 100, step: 1 }, () => state.shape.strokeWidth, (value) => { state.shape.strokeWidth = value; restyle('shape', { strokeWidth: value }); }),
    options.toggle('photo-shape-filled', translate('photoShapeFilled'), () => state.shape.filled, (value) => { state.shape.filled = value; restyle('shape', { fill: value ? state.secondary : '' }); }),
    hint(translate('photoShapeHint')));
  } else if (tool === 'redact') {
    parts.push(options.choice('photo-redact-mode', translate('photoRedactMode'), () => Object.keys(REDACT_LABELS).map((value) => ({ value, label: translate(REDACT_LABELS[value]) })),
      () => state.redact.mode, (value) => { state.redact.mode = value; refresh(); }, 'small'),
    optionSlider('photo-redact-strength', translate('photoStrength'), { min: 2, max: 60, step: 1 }, () => state.redact.strength, (value) => { state.redact.strength = value; }, { disabled: () => state.redact.mode === 'solid' }),
    hint(translate('photoRedactHint')));
  } else if (tool === 'hand') parts.push(hint(translate('photoHandHint')));
  else if (tool === 'zoom') parts.push(hint(translate('photoZoomHint')));
  elements.options.replaceChildren(...parts);
  for (const sync of optionSyncs) sync();
}
function textOptions() {
  const current = () => (state.textEdit ? state.textEdit.layer : activeLayer() && activeLayer().kind === 'text' ? activeLayer() : null);
  const value = (key) => () => (current() ? current()[key] : state.text[key]);
  const change = (key) => (next) => { state.text[key] = next; restyle('text', { [key]: next }); };
  const fonts = () => FONTS.map((font, index) => ({ value: font, label: translate(FONT_LABELS[index]) }));
  const weights = () => [400, 700, 900].map((weight) => ({ value: String(weight), label: translate(weight === 400 ? 'photoWeightRegular' : weight === 700 ? 'photoWeightBold' : 'photoWeightHeavy') }));
  return [
    options.selectField('photo-text-font', translate('photoFont'), fonts, value('font'), change('font')),
    options.numberField('photo-text-size', translate('photoFontSize'), { min: 4, max: 1000, step: 1 }, value('size'), change('size')),
    options.selectField('photo-text-weight', translate('photoWeight'), weights, () => String(value('weight')()), (next) => change('weight')(Number(next))),
    options.toggle('photo-text-italic', translate('photoItalic'), value('italic'), change('italic')),
    options.choice('photo-text-align', translate('photoAlign'), () => TEXT_ALIGNS.map((align) => ({ value: align, label: translate(ALIGN_LABELS[align]) })), value('align'), change('align'), 'small'),
    options.numberField('photo-text-stroke', translate('photoOutline'), { min: 0, max: 50, step: 1 }, value('strokeWidth'), change('strokeWidth')),
    options.toggle('photo-text-shadow', translate('photoShadow'), value('shadow'), change('shadow')),
    makeElement('span', 'options-hint', translate('photoTextHint'), 'photo-options-hint'),
  ];
}

// ------------------------------------------------------------------------------------------------------- adjustments
// The adjustments being tried show on the active layer at once (on the GPU; else in a worker, on a copy at most 1024 px
// wide, stretched) and change it only when applied, as one step. Anything else done first applies them.
let glAdjuster = null, glTried = false, previewLayerId = null, previewVersion = 0, previewQueued = false;
function gpu() {
  if (!glTried) { glTried = true; try { glAdjuster = createGlAdjuster(); } catch { glAdjuster = null; } }
  if (glAdjuster && glAdjuster.lost()) glAdjuster = null;
  return glAdjuster;
}
let worker = null, workerFailed = false, jobId = 0;
const jobs = new Map();
/** Adjusted pixels ({ data, width, height }, handed over) in the worker, else here. */
function adjustPixels(image, adjustments, scale) {
  if (!workerFailed && typeof Worker === 'function') {
    try {
      if (!worker) {
        worker = new Worker(new URL('./utils/photo-editor/adjust-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = (event) => { const job = jobs.get(event.data.id); jobs.delete(event.data.id); if (job) job.resolve(event.data.image); };
        worker.onerror = () => { workerFailed = true; worker = null; for (const job of jobs.values()) job.reject(new Error('worker')); jobs.clear(); };
      }
      const id = ++jobId;
      return new Promise((resolve, reject) => {
        jobs.set(id, { resolve, reject });
        worker.postMessage({ id, image: { data: image.data, width: image.width, height: image.height }, adjustments, scale }, [image.data.buffer]);
      });
    } catch { workerFailed = true; }
  }
  return Promise.resolve(applyAdjustments(image, adjustments, { scale }));
}
const pixelsOf = (canvas) => context2d(canvas, { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
function canvasOfPixels(image) {
  const canvas = createCanvas(image.width, image.height);
  context2d(canvas).putImageData(new ImageData(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height), 0, 0);
  return canvas;
}
/** A canvas at most `side` wide or tall (halved step by step, smoothly). */
function smaller(canvas, side) {
  const scale = Math.min(1, side / Math.max(canvas.width, canvas.height));
  return scale >= 1 ? canvas : resampled(canvas, Math.max(1, Math.round(canvas.width * scale)), Math.max(1, Math.round(canvas.height * scale)));
}
/** A picture resized well: halved while it is more than twice too large, then drawn at the size (high-quality smoothing). */
function resampled(source, width, height) {
  let current = source;
  while (current.width / 2 >= width && current.height / 2 >= height) {
    const half = createCanvas(Math.max(width, Math.floor(current.width / 2)), Math.max(height, Math.floor(current.height / 2)));
    const context = context2d(half);
    context.imageSmoothingQuality = 'high';
    context.drawImage(current, 0, 0, half.width, half.height);
    current = half;
  }
  if (current.width === width && current.height === height) return current === source ? copyCanvas(source, createCanvas) : current;
  const canvas = createCanvas(width, height), context = context2d(canvas);
  context.imageSmoothingQuality = 'high';
  context.drawImage(current, 0, 0, width, height);
  return canvas;
}
/** `adjusted` over `base` only inside the selection (`scale`: the copies' size to the picture's). */
function masked(base, adjusted, target, scale = 1) {
  if (target.width !== base.width || target.height !== base.height) Object.assign(target, { width: base.width, height: base.height });
  const context = context2d(target);
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(base, 0, 0);
  context.save();
  context.scale(scale, scale);
  selectionPath(context, state.doc.selection);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clip();
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(adjusted, 0, 0, target.width, target.height);
  context.restore();
  return target;
}
const previewCanvas = createCanvas(1, 1);
const adjusting = () => !isNeutral(state.adjustments);
function previewAdjustments() {
  if (previewQueued) return;
  previewQueued = true;
  requestAnimationFrame(() => { previewQueued = false; runPreview(); });
}
async function runPreview() {
  const layer = activeLayer();
  if (previewLayerId && (!layer || previewLayerId !== layer.id)) { live.delete(previewLayerId); previewLayerId = null; }
  if (!layer || layer.kind !== 'raster' || !adjusting()) {
    if (previewLayerId) live.delete(previewLayerId);
    previewLayerId = null;
    invalidate();
    return;
  }
  const version = ++previewVersion, adjustments = state.adjustments, adjuster = gpu();
  let shown;
  if (adjuster && Math.max(layer.canvas.width, layer.canvas.height) <= adjuster.maxSide) {
    shown = adjuster.render(layer.canvas, adjustments, { scale: 1 });
    if (state.doc.selection) shown = masked(layer.canvas, shown, previewCanvas);
  } else {
    const small = smaller(layer.canvas, PREVIEW_SIDE_MAX), scale = small.width / layer.canvas.width;
    let result;
    try { result = await adjustPixels(pixelsOf(small), adjustments, scale); } catch { return; }
    if (version !== previewVersion || !state.doc) return;
    shown = canvasOfPixels(result);
    if (state.doc.selection) shown = masked(small === layer.canvas ? copyCanvas(small, createCanvas) : small, shown, previewCanvas, scale);
  }
  if (version !== previewVersion || adjustments !== state.adjustments) return;
  live.set(layer.id, shown);
  previewLayerId = layer.id;
  invalidate();
}
function setAdjustments(next, step = 'adjust') {
  state.adjustments = next;
  state.pendingStep = step;
  if (step === 'adjust') state.filter = 'original';
  previewAdjustments();
  refresh();
}
/** The adjustments tried put back (nothing changed). */
function dropAdjustments() {
  if (!adjusting() && state.filter === 'original') return;
  state.adjustments = neutralAdjustments();
  state.filter = 'original';
  previewVersion++;
  if (previewLayerId) live.delete(previewLayerId);
  previewLayerId = null;
  invalidate();
  refresh();
}
/** The adjustments tried applied to the active layer (one step in the history). */
async function applyPending() {
  const layer = activeLayer();
  if (!layer || layer.kind !== 'raster' || !adjusting() || state.applying) return;
  const adjustments = state.adjustments, step = state.pendingStep || 'adjust', doc = state.doc;
  state.applying = true;
  say(translate('photoApplying'));
  refresh();
  try {
    let adjusted;
    const adjuster = gpu();
    if (adjuster && Math.max(layer.canvas.width, layer.canvas.height) <= adjuster.maxSide) adjusted = copyCanvas(adjuster.render(layer.canvas, adjustments, { scale: 1 }), createCanvas);
    else {
      let result;
      try { result = await adjustPixels(pixelsOf(layer.canvas), adjustments, 1); } catch { result = applyAdjustments(pixelsOf(layer.canvas), adjustments, { scale: 1 }); }
      adjusted = canvasOfPixels(result);
    }
    if (state.doc !== doc) return;
    const canvas = doc.selection ? masked(layer.canvas, adjusted, createCanvas(1, 1)) : adjusted;
    state.adjustments = neutralAdjustments();
    state.filter = 'original';
    previewVersion++;
    live.delete(layer.id);
    previewLayerId = null;
    commit(step, withLayer(doc, layer.id, { canvas }));
    say(step === 'filter' ? translate('photoFilterApplied') : translate('photoAdjustApplied'));
  } finally {
    state.applying = false;
    refresh();
  }
}
/** Before another change: the adjustments being tried are applied first (else they would be lost). */
async function settleAdjustments() {
  finishTextEdit();
  settleStyle();
  settleNudge();
  const layer = activeLayer();
  if (adjusting() && layer && layer.kind === 'raster') await applyPending();
  else if (adjusting()) dropAdjustments();
}
/** A change made from a button or a key: the doc it makes (or null) becomes a step. */
async function change(step, make) {
  if (!state.doc || state.gesture) return;
  await settleAdjustments();
  const next = make(state.doc);
  if (next && next !== state.doc) commit(step, next);
}

// ------------------------------------------------------------------------------------------------------- the panels
function buildTabs(container, body, names, which) {
  const panels = {};
  for (const name of names) {
    const tab = makeElement('button', 'tab', '', `photo-tab-${name}`);
    Object.assign(tab, { type: 'button', id: `photo-tab-${name}` });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `photo-panel-${name}`);
    tab.append(icon(name, 14), makeElement('span', '', translate(PANEL_LABELS[name]), `photo-tab-${name}-text`));
    tab.addEventListener('click', () => showPanel(which, name));
    container.append(tab);
    const panel = makeElement('div', 'panel', '', `photo-panel-${name}`);
    panel.id = `photo-panel-${name}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    body.append(panel);
    panels[name] = panel;
  }
  arrowKeys.rovingFocus(container, { items: '[role="tab"]', select: true, current: (tabs) => tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') });
  syncs.push(() => {
    for (const tab of container.children) tab.setAttribute('aria-selected', String(tab.id === `photo-tab-${state[which]}`));
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== state[which];
  });
  return panels;
}
async function showPanel(which, name) {
  if (state[which] === name) return;
  const leaving = state[which];
  if (which === 'upper' && ['adjust', 'filters'].includes(leaving) && !['adjust', 'filters'].includes(name) && adjusting()) await applyPending();
  if (which === 'upper' && leaving === 'image' && state.straighten) state.straighten = 0;
  state[which] = name;
  if (name === 'filters') drawFilterThumbs();
  if (name === 'export') estimateSoon();
  refresh();
  queueRender();
}

// The histogram of the picture as it looks (a copy at most 256 px wide is counted).
const histogramCanvas = makeElement('canvas', 'histogram', '', 'photo-histogram');
let histogramKey = null, histogramCounts = null;
function drawHistogram() {
  if (!state.doc || state.upper !== 'adjust') return;
  const key = `${compositeVersion}`;
  if (histogramKey !== key) {
    if (compositeDirty) renderComposite();
    const small = smaller(composite, 256);
    histogramCounts = histogram(pixelsOf(small === composite ? copyCanvas(composite, createCanvas) : small).data);
    histogramKey = key;
  }
  const ratio = window.devicePixelRatio || 1, width = 256, height = 72;
  if (histogramCanvas.width !== width * ratio) Object.assign(histogramCanvas, { width: width * ratio, height: height * ratio });
  const context = context2d(histogramCanvas);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const counts = histogramCounts, peak = Math.max(1, ...['r', 'g', 'b'].map((channel) => percentileTop(counts[channel])));
  context.globalCompositeOperation = document.documentElement.dataset.mode === 'light' ? 'multiply' : 'lighter';
  for (const [channel, colour] of [['r', 'rgba(255, 70, 70, .75)'], ['g', 'rgba(70, 220, 90, .75)'], ['b', 'rgba(80, 130, 255, .75)']]) {
    context.fillStyle = colour;
    context.beginPath();
    context.moveTo(0, height);
    for (let i = 0; i < 256; i++) context.lineTo(i, height - Math.min(1, counts[channel][i] / peak) * height);
    context.lineTo(256, height);
    context.fill();
  }
  context.globalCompositeOperation = 'source-over';
}
// (the tallest bar but a few: one colour filling half the picture doesn't flatten the rest)
const percentileTop = (counts) => [...counts].sort((a, b) => b - a)[3] || 1;

function buildAdjustPanel(panel) {
  histogramCanvas.setAttribute('role', 'img');
  histogramCanvas.setAttribute('aria-label', translate('photoHistogram'));
  const value = (name) => () => state.adjustments[name];
  const set = (name) => (next) => setAdjustments({ ...state.adjustments, [name]: next });
  const noPixels = () => { const layer = activeLayer(); return !layer || layer.kind !== 'raster'; };
  const groups = ADJUSTMENT_GROUPS.map(({ label: title, names }, index) => {
    const details = makeElement('details', 'group', '', 'photo-adjust-group');
    details.open = index < 2;
    const summary = makeElement('summary', 'group-title', translate(title), 'photo-adjust-group-title');
    details.append(summary, ...names.map((name) => slider(`photo-adjust-${name}`, translate(ADJUSTMENT_LABELS[name]), ADJUSTMENT_RANGES[name], value(name), set(name),
      { neutral: ADJUSTMENT_RANGES[name].neutral, disabled: noPixels })));
    return details;
  });
  const invert = toggle('photo-adjust-invert', translate('photoInvert'), () => state.adjustments.invert, (next) => setAdjustments({ ...state.adjustments, invert: next }), noPixels);
  const channels = () => CHANNELS.map((channel) => ({ value: channel, label: translate(CHANNEL_LABELS[channel]) }));
  const levelsFields = Object.keys(LEVEL_LABELS).map((key) => numberField(`photo-levels-${key}`, translate(LEVEL_LABELS[key]),
    key === 'gamma' ? { min: 0.1, max: 10, step: 0.01 } : { min: 0, max: 255, step: 1 },
    () => state.adjustments.levels[state.levelsChannel][key],
    (next) => setAdjustments(cleanAdjustments({ ...state.adjustments, levels: { ...state.adjustments.levels, [state.levelsChannel]: { ...state.adjustments.levels[state.levelsChannel], [key]: next } } })), noPixels));
  const levels = makeElement('details', 'group', '', 'photo-levels');
  levels.append(makeElement('summary', 'group-title', translate('photoLevels'), 'photo-levels-title'),
    choice('photo-levels-channel', translate('photoChannel'), channels, () => state.levelsChannel, (next) => { state.levelsChannel = next; refresh(); }, 'small'),
    row('photo-levels-input', levelsFields[0], levelsFields[1], levelsFields[2]), row('photo-levels-output', levelsFields[3], levelsFields[4]),
    buttonRow('photo-levels-actions', iconButton('photo-auto-levels', 'auto', translate('photoAutoLevels'), autoLevelsNow, { className: 'tool wide small', text: true })));
  const curves = makeElement('details', 'group', '', 'photo-curves');
  curves.append(makeElement('summary', 'group-title', translate('photoCurves'), 'photo-curves-title'),
    choice('photo-curves-channel', translate('photoChannel'), channels, () => state.curvesChannel, (next) => { state.curvesChannel = next; state.curvePoint = -1; refresh(); }, 'small'),
    curvesEditor(), makeElement('p', 'hint', translate('photoCurvesHint'), 'photo-curves-hint'));
  const resetButton = textButton('photo-adjust-reset', translate('photoReset'), dropAdjustments);
  const applyButton = textButton('photo-adjust-apply', translate('photoApply'), applyPending, 'primary small');
  const footer = buttonRow('photo-adjust-actions', resetButton, applyButton);
  const pixelsNote = note('photo-adjust-note', () => (noPixels() ? translate('photoAdjustNeedsPixels') : ''));
  panel.append(section('photo-histogram-section', '', histogramCanvas), pixelsNote, ...groups, section('photo-invert-section', '', invert), levels, curves, footer);
  syncs.push(() => {
    resetButton.disabled = !adjusting();
    applyButton.disabled = !adjusting() || noPixels() || !!state.applying;
    drawHistogram();
  });
}
function autoLevelsNow() {
  const layer = activeLayer();
  if (!layer || layer.kind !== 'raster') return;
  const counts = histogram(pixelsOf(smaller(layer.canvas, 512)).data, 1);
  setAdjustments(cleanAdjustments({ ...state.adjustments, levels: { ...state.adjustments.levels, ...autoLevels(counts) } }));
  say(translate('photoAutoLevelsDone'));
}

// The curves: a point added with a click, dragged, taken off by dragging it out or with Delete; [ and ] go from point to
// point, the arrows move the one chosen.
function curvesEditor() {
  const size = 200;
  const canvas = makeElement('canvas', 'curves', '', 'photo-curves-canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', translate('photoCurvesLabel'));
  canvas.setAttribute('aria-roledescription', translate('photoCurves'));
  const points = () => state.adjustments.curves[state.curvesChannel];
  const setPoints = (next) => setAdjustments({ ...state.adjustments, curves: { ...state.adjustments.curves, [state.curvesChannel]: next } });
  const toCurve = (event) => {
    const box = canvas.getBoundingClientRect();
    return [clamp(Math.round((event.clientX - box.left) / box.width * 255), 0, 255), clamp(Math.round((1 - (event.clientY - box.top) / box.height) * 255), 0, 255)];
  };
  let dragging = -1;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const [x, y] = toCurve(event), list = points();
    let index = list.findIndex(([px, py]) => Math.abs(px - x) <= 8 && Math.abs(py - y) <= 12);
    if (index < 0) {
      if (list.some(([px]) => px === x)) return;
      const next = [...list, [x, y]].sort((a, b) => a[0] - b[0]);
      index = next.findIndex(([px]) => px === x);
      setPoints(next);
    }
    dragging = index;
    state.curvePoint = index;
    canvas.setPointerCapture(event.pointerId);
    canvas.focus();
    draw();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (dragging < 0) return;
    const [x, y] = toCurve(event), list = points().map((point) => [...point]);
    const low = dragging > 0 ? list[dragging - 1][0] + 1 : 0, high = dragging < list.length - 1 ? list[dragging + 1][0] - 1 : 255;
    const box = canvas.getBoundingClientRect(), outside = event.clientY < box.top - 24 || event.clientY > box.bottom + 24;
    if (outside && dragging > 0 && dragging < list.length - 1) {
      list.splice(dragging, 1);
      dragging = -1;
      state.curvePoint = -1;
      setPoints(list);
      return;
    }
    list[dragging] = [clamp(x, low, high), y];
    setPoints(list);
  });
  const release = () => { dragging = -1; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', (event) => {
    const list = points().map((point) => [...point]);
    let index = state.curvePoint;
    if (event.key === '[' || event.key === ']') {
      index = clamp((index < 0 ? 0 : index + (event.key === ']' ? 1 : -1)), 0, list.length - 1);
      state.curvePoint = index;
      draw();
      announceCurvePoint(list[index]);
    } else if (event.key === 'Insert' || event.key === '+') {
      const at = index < 0 || index >= list.length - 1 ? list.length - 2 : index;
      const x = Math.round((list[at][0] + list[at + 1][0]) / 2);
      if (x === list[at][0]) return;
      const lut = curveLut(list);
      list.splice(at + 1, 0, [x, lut[x]]);
      state.curvePoint = at + 1;
      setPoints(list);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && index > 0 && index < list.length - 1) {
      list.splice(index, 1);
      state.curvePoint = index - 1;
      setPoints(list);
    } else if (event.key.startsWith('Arrow') && index >= 0) {
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0, dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
      const low = index > 0 ? list[index - 1][0] + 1 : 0, high = index < list.length - 1 ? list[index + 1][0] - 1 : 255;
      list[index] = [clamp(list[index][0] + dx, low, high), clamp(list[index][1] + dy, 0, 255)];
      setPoints(list);
      announceCurvePoint(list[index]);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  function draw() {
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== size * ratio) Object.assign(canvas, { width: size * ratio, height: size * ratio });
    const context = context2d(canvas), styles = getComputedStyle(document.documentElement);
    const line = styles.getPropertyValue('--line').trim() || 'rgba(255, 255, 255, .15)', ink = styles.getPropertyValue('--on-surface').trim() || '#e6e9ef';
    const colour = { rgb: ink, r: '#ff5a5a', g: '#4fd16a', b: '#5b8cff' }[state.curvesChannel];
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    context.strokeStyle = line;
    context.lineWidth = 1;
    context.beginPath();
    for (let i = 1; i < 4; i++) { const at = Math.round(size * i / 4) + 0.5; context.moveTo(at, 0); context.lineTo(at, size); context.moveTo(0, at); context.lineTo(size, at); }
    context.moveTo(0, size); context.lineTo(size, 0);
    context.stroke();
    if (histogramCounts) {
      const counts = state.curvesChannel === 'rgb' ? histogramCounts.luma : histogramCounts[state.curvesChannel], peak = percentileTop(counts);
      context.fillStyle = line;
      context.beginPath();
      context.moveTo(0, size);
      for (let i = 0; i < 256; i++) context.lineTo(i / 255 * size, size - Math.min(1, counts[i] / peak) * size * 0.9);
      context.lineTo(size, size);
      context.fill();
    }
    const lut = curveLut(points());
    context.strokeStyle = colour;
    context.lineWidth = 2;
    context.beginPath();
    for (let i = 0; i < 256; i++) { const x = i / 255 * size, y = size - lut[i] / 255 * size; if (i) context.lineTo(x, y); else context.moveTo(x, y); }
    context.stroke();
    points().forEach(([x, y], index) => {
      context.fillStyle = index === state.curvePoint ? colour : 'transparent';
      context.strokeStyle = colour;
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(x / 255 * size, size - y / 255 * size, 4.5, 0, Math.PI * 2);
      context.fill();
      context.stroke();
    });
  }
  syncs.push(() => { if (state.upper === 'adjust') draw(); });
  return canvas;
}
function announceCurvePoint(point) {
  if (point) say(translate('photoCurvePoint', { input: point[0], output: point[1] }));
}

// The filters: looks made of adjustments, each shown on a small copy of the picture.
const filterThumbs = new Map();
let filterThumbsKey = null;
function buildFiltersPanel(panel) {
  const grid = makeElement('div', 'filters', '', 'photo-filters');
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-label', translate('photoPanelFilters'));
  const all = [{ id: 'original', label: 'photoFilterOriginal' }, ...FILTERS];
  for (const filter of all) {
    const button = makeElement('button', 'filter', '', 'photo-filter');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.dataset.filter = filter.id;
    const thumb = makeElement('canvas', 'filter-thumb', '', 'photo-filter-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    filterThumbs.set(filter.id, thumb);
    button.append(thumb, makeElement('span', 'filter-name', translate(filter.label), 'photo-filter-name'));
    button.addEventListener('click', () => chooseFilter(filter.id));
    grid.append(button);
  }
  arrowKeys.rovingFocus(grid, { items: 'button', orientation: 'grid', select: true, current: (buttons) => buttons.find((button) => button.dataset.filter === state.filter) });
  const strength = slider('photo-filter-strength', translate('photoStrength'), { min: 0, max: 100, step: 1 }, () => state.filterStrength,
    (value) => { state.filterStrength = value; if (state.filter !== 'original') setAdjustments(filterAdjustments(state.filter, value), 'filter'); }, { disabled: () => state.filter === 'original' });
  const applyButton = textButton('photo-filter-apply', translate('photoApply'), applyPending, 'primary small');
  const resetButton = textButton('photo-filter-reset', translate('photoReset'), dropAdjustments);
  panel.append(grid, strength, buttonRow('photo-filter-actions', resetButton, applyButton));
  syncs.push(() => {
    for (const button of grid.children) button.setAttribute('aria-checked', String(button.dataset.filter === state.filter));
    applyButton.disabled = !adjusting() || !!state.applying;
    resetButton.disabled = !adjusting();
    if (state.upper === 'filters') drawFilterThumbs();
  });
}
function chooseFilter(id) {
  const layer = activeLayer();
  if (!layer || layer.kind !== 'raster') { say(translate('photoAdjustNeedsPixels'), true); return; }
  if (id === 'original') { dropAdjustments(); return; }
  state.filter = id;
  setAdjustments(filterAdjustments(id, state.filterStrength), 'filter');
  state.filter = id;
  refresh();
}
function drawFilterThumbs() {
  const layer = activeLayer();
  if (!layer || !state.doc) return;
  const key = layer.kind === 'raster' ? layer.canvas : layer;
  if (filterThumbsKey === key) return;
  filterThumbsKey = key;
  const source = layer.kind === 'raster' ? layer.canvas : composite;
  const small = smaller(source, THUMB_SIDE * (window.devicePixelRatio > 1 ? 2 : 1));
  const pixels = pixelsOf(small === source ? copyCanvas(source, createCanvas) : small);
  const scale = small.width / source.width;
  for (const [id, thumb] of filterThumbs) {
    const result = id === 'original' ? pixels : applyAdjustments(pixels, filterAdjustments(id, 100), { scale });
    Object.assign(thumb, { width: result.width, height: result.height });
    context2d(thumb).putImageData(result instanceof ImageData ? result : new ImageData(result.data, result.width, result.height), 0, 0);
  }
}

// ------------------------------------------------------------------------------------------------------- the picture
/** A whole-picture change (turn, mirror, straighten, crop, canvas size) on every layer: one step. */
function wholeChange(step, makeChange, smoothing = true, after = null) {
  return change(step, (doc) => {
    const made = makeChange(doc);
    if (!made || !fitsCanvas(made.width, made.height)) { if (made) say(translate('photoTooBig'), true); return null; }
    let layers = transformLayers(doc.layers, made, createCanvas, smoothing);
    if (after) layers = after(layers, made);
    return { ...doc, width: made.width, height: made.height, layers, selection: null };
  });
}
const rotate = (clockwise) => wholeChange(clockwise ? 'rotateRight' : 'rotateLeft', (doc) => quarterTurn(doc.width, doc.height, clockwise), false);
const mirror = (horizontal) => wholeChange(horizontal ? 'flipHorizontal' : 'flipVertical', (doc) => flip(doc.width, doc.height, horizontal), false);
async function applyStraighten() {
  const degrees = state.straighten;
  if (!degrees) return;
  await wholeChange('straighten', (doc) => straighten(doc.width, doc.height, degrees));
  state.straighten = 0;
  refresh();
  queueRender();
}
function resizePicture() {
  const { width, height } = state.resize;
  return change('resize', (doc) => {
    if (width === doc.width && height === doc.height) return null;
    if (!fitsCanvas(width, height)) { say(translate('photoTooBig'), true); return null; }
    const { matrix } = resizeTo(doc.width, doc.height, width, height);
    const layers = doc.layers.map((layer) => (isVector(layer) ? { ...layer, matrix: multiply(matrix, layer.matrix) } : { ...layer, canvas: resampled(layer.canvas, width, height) }));
    return { ...doc, width, height, layers, selection: null };
  });
}
function resizeCanvas() {
  const { width, height, anchor, filled } = state.canvasSize, colour = state.secondary;
  return wholeChange('canvas', (doc) => (width === doc.width && height === doc.height ? null : canvasTo(doc.width, doc.height, width, height, anchor)), false, (layers) => {
    if (!filled || layers[0].kind !== 'raster') return layers;
    const canvas = createCanvas(width, height), context = context2d(canvas);
    context.fillStyle = colour;
    context.fillRect(0, 0, width, height);
    context.drawImage(layers[0].canvas, 0, 0);
    return [{ ...layers[0], canvas }, ...layers.slice(1)];
  });
}

function buildImagePanel(panel) {
  const turns = buttonRow('photo-turns',
    iconButton('photo-rotate-left', 'rotateLeft', translate('studioRotateLeft'), () => rotate(false), { key: 'Ctrl+Shift+[' }),
    iconButton('photo-rotate-right', 'rotateRight', translate('studioRotateRight'), () => rotate(true), { key: 'Ctrl+Shift+]' }),
    iconButton('photo-flip-horizontal', 'flipHorizontal', translate('studioFlipHorizontal'), () => mirror(true)),
    iconButton('photo-flip-vertical', 'flipVertical', translate('studioFlipVertical'), () => mirror(false)),
    iconButton('photo-crop-tool', 'crop', toolName('crop'), () => chooseTool('crop'), { key: 'C' }));
  const straightenSlider = slider('photo-straighten', translate('photoAngle'), { min: -45, max: 45, step: 0.1 }, () => state.straighten,
    (value) => { state.straighten = value; refresh(); queueRender(); }, { neutral: 0 });
  const straightenNote = note('photo-straighten-note', () => {
    if (!state.doc || !state.straighten) return translate('photoStraightenHint');
    const kept = straightenSize(state.doc.width, state.doc.height, state.straighten);
    return translate('photoStraightenKeeps', { width: kept.width, height: kept.height });
  });
  const straightenApply = textButton('photo-straighten-apply', translate('photoApply'), applyStraighten, 'primary small');
  const straightenReset = textButton('photo-straighten-reset', translate('photoReset'), () => { state.straighten = 0; refresh(); queueRender(); });

  const resizeField = (testid, label, key) => numberField(testid, label, { min: 1, max: 16384, step: 1 }, () => state.resize[key], (value) => {
    if (!state.doc) return;
    state.resize = { ...state.resize, ...resizedDimensions(state.doc.width, state.doc.height, { ...state.resize, [key]: value }, key, state.resize.keep) };
    refresh();
  });
  const resizePercent = numberField('photo-resize-percent', translate('photoPercent'), { min: 1, max: 1000, step: 1 }, () => (state.doc ? Math.round(state.resize.width / state.doc.width * 100) : 100), (value) => {
    if (!state.doc) return;
    state.resize = { ...state.resize, ...resizedDimensions(state.doc.width, state.doc.height, { width: state.doc.width * value / 100, height: state.doc.height * value / 100 }, 'width', true) };
    refresh();
  });
  const resizeApply = textButton('photo-resize-apply', translate('photoApply'), resizePicture, 'primary small');

  const canvasField = (testid, label, key) => numberField(testid, label, { min: 1, max: 16384, step: 1 }, () => state.canvasSize[key], (value) => { state.canvasSize = { ...state.canvasSize, [key]: Math.round(value) }; refresh(); });
  const anchors = makeElement('div', 'anchors', '', 'photo-anchors');
  anchors.dir = 'ltr';
  anchors.setAttribute('role', 'radiogroup');
  anchors.setAttribute('aria-label', translate('photoAnchor'));
  for (const anchor of ANCHORS) {
    const button = makeElement('button', 'anchor', '', 'photo-anchor');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.dataset.anchor = anchor;
    button.setAttribute('aria-label', translate(ANCHOR_LABELS[anchor]));
    button.title = translate(ANCHOR_LABELS[anchor]);
    button.addEventListener('click', () => { state.canvasSize.anchor = anchor; refresh(); });
    anchors.append(button);
  }
  arrowKeys.rovingFocus(anchors, { items: 'button', orientation: 'grid', select: true, rtl: false, current: (buttons) => buttons.find((button) => button.dataset.anchor === state.canvasSize.anchor) });
  const canvasApply = textButton('photo-canvas-apply', translate('photoApply'), resizeCanvas, 'primary small');

  panel.append(
    section('photo-turn-section', translate('photoTurn'), turns),
    section('photo-straighten-section', translate('photoStraighten'), straightenSlider, straightenNote, buttonRow('photo-straighten-actions', straightenReset, straightenApply)),
    section('photo-resize-section', translate('photoResize'),
      row('photo-resize-row', resizeField('photo-resize-width', translate('studioWidth'), 'width'), resizeField('photo-resize-height', translate('studioHeight'), 'height'), resizePercent),
      toggle('photo-resize-keep', translate('studioKeepRatio'), () => state.resize.keep, (value) => { state.resize.keep = value; refresh(); }),
      buttonRow('photo-resize-actions', resizeApply)),
    section('photo-canvas-section', translate('photoCanvasSize'),
      row('photo-canvas-row', canvasField('photo-canvas-width', translate('studioWidth'), 'width'), canvasField('photo-canvas-height', translate('studioHeight'), 'height')),
      caption('photo-anchor-caption', translate('photoAnchor')), anchors,
      toggle('photo-canvas-fill', translate('photoCanvasFill'), () => state.canvasSize.filled, (value) => { state.canvasSize.filled = value; refresh(); }),
      buttonRow('photo-canvas-actions', canvasApply)),
  );
  syncs.push(() => {
    for (const button of anchors.children) button.setAttribute('aria-checked', String(button.dataset.anchor === state.canvasSize.anchor));
    straightenApply.disabled = !state.straighten;
    straightenReset.disabled = !state.straighten;
    resizeApply.disabled = !state.doc || (state.resize.width === state.doc.width && state.resize.height === state.doc.height);
    canvasApply.disabled = !state.doc || (state.canvasSize.width === state.doc.width && state.canvasSize.height === state.doc.height);
  });
}

// ------------------------------------------------------------------------------------------------------- layers
let layerNumber = 1;
const insertAbove = (doc, layer, index = activeIndex()) => {
  const layers = [...doc.layers];
  layers.splice(index + 1, 0, layer);
  return { ...doc, layers, activeId: layer.id };
};
function addLayer() {
  return change('layerAdd', (doc) => insertAbove(doc, rasterLayer(createCanvas(doc.width, doc.height), translate('photoLayerName', { number: ++layerNumber }))));
}
function duplicateLayer() {
  return change('layerDuplicate', (doc) => {
    const layer = activeLayer();
    const copy = { ...layer, id: newLayerId(), name: translate('photoLayerCopy', { name: layer.name }) };
    if (layer.canvas) copy.canvas = copyCanvas(layer.canvas, createCanvas);
    if (layer.matrix) copy.matrix = [...layer.matrix];
    return insertAbove(doc, copy);
  });
}
function deleteLayer(id = state.doc && state.doc.activeId) {
  return change('layerDelete', (doc) => {
    if (doc.layers.length < 2) { say(translate('photoLastLayer'), true); return null; }
    const index = doc.layers.findIndex((layer) => layer.id === id);
    if (index < 0) return null;
    const layers = doc.layers.filter((layer) => layer.id !== id);
    return { ...doc, layers, activeId: doc.activeId === id ? layers[Math.max(0, index - 1)].id : doc.activeId };
  });
}
function orderLayer(direction) {
  return change('layerOrder', (doc) => {
    const index = activeIndex(), to = index + direction;
    if (to < 0 || to >= doc.layers.length) return null;
    return { ...doc, layers: moveLayer(doc.layers, index, to) };
  });
}
function mergeLayerDown() {
  return change('layerMerge', (doc) => {
    const index = activeIndex();
    if (index < 1) return null;
    return { ...doc, layers: mergeDown(doc.layers, index, createCanvas, doc.width, doc.height), activeId: doc.layers[index - 1].id };
  });
}
function rasteriseLayer() {
  return change('layerRasterise', (doc) => {
    const layer = activeLayer();
    if (!isVector(layer)) return null;
    return { ...doc, layers: doc.layers.map((each) => (each.id === layer.id ? rasterise(each, createCanvas, doc.width, doc.height) : each)) };
  });
}
function flattenLayers() {
  return change('layerFlatten', (doc) => {
    if (doc.layers.length < 2 && !isVector(doc.layers[0])) return null;
    const layers = flatten(doc.layers, createCanvas, doc.width, doc.height, translate('photoLayerBackground'));
    return { ...doc, layers, activeId: layers[0].id };
  });
}
function setLayer(id, values, step = 'layerChange') {
  return change(step, (doc) => withLayer(doc, id, values));
}
/** Another layer chosen (not a step in the history). */
async function chooseLayer(id) {
  if (!state.doc || state.doc.activeId === id) return;
  await settleAdjustments();
  setDoc({ ...state.doc, activeId: id });
  filterThumbsKey = null;
  buildOptions();
}

const thumbs = new WeakMap();
function layerThumb(layer) {
  if (thumbs.has(layer)) return thumbs.get(layer);
  const side = 36, ratio = window.devicePixelRatio || 1, doc = state.doc;
  const scale = Math.min(side / doc.width, side / doc.height);
  const canvas = makeElement('canvas', 'layer-thumb', '', 'photo-layer-thumb');
  Object.assign(canvas, { width: Math.max(1, Math.round(doc.width * scale * ratio)), height: Math.max(1, Math.round(doc.height * scale * ratio)) });
  canvas.setAttribute('aria-hidden', 'true');
  const context = context2d(canvas);
  context.scale(scale * ratio, scale * ratio);
  if (layer.kind === 'raster') { context.imageSmoothingQuality = 'high'; context.drawImage(layer.canvas, 0, 0); } else drawLayerThumb(context, layer);
  thumbs.set(layer, canvas);
  return canvas;
}
function drawLayerThumb(context, layer) {
  const list = [layer];
  compositeLayers(context, list.map((each) => ({ ...each, opacity: 1, visible: true, blend: 'source-over' })), { width: state.doc.width * 4, height: state.doc.height * 4 });
}

function buildLayersPanel(panel) {
  const list = makeElement('ul', 'layers', '', 'photo-layers');
  list.setAttribute('aria-label', translate('photoPanelLayers'));
  arrowKeys.arrowRows(list, { rows: 'li', roving: true, keyOf: (row) => row.dataset.id, current: (controls) => controls.find((control) => control.getAttribute('aria-current') === 'true') });
  const opacity = slider('photo-layer-opacity', translate('photoOpacity'), { min: 0, max: 100, step: 1 }, () => Math.round((activeLayer() ? activeLayer().opacity : 1) * 100), (value) => {
    const layer = activeLayer();
    if (layer) setDoc(withLayer(state.doc, layer.id, { opacity: value / 100 }));
  }, { done: () => { if (history.current !== state.doc) commit('layerChange', state.doc); } });
  const blend = selectField('photo-layer-blend', translate('photoBlend'), () => BLEND_MODES.map((mode) => ({ value: mode, label: translate(BLEND_LABELS[mode]) })),
    () => (activeLayer() ? activeLayer().blend : 'source-over'), (value) => setLayer(state.doc.activeId, { blend: value }));
  const actions = buttonRow('photo-layer-actions',
    iconButton('photo-layer-add', 'add', translate('photoLayerAdd'), addLayer, { key: 'Ctrl+Shift+N' }),
    iconButton('photo-layer-duplicate', 'duplicate', translate('photoLayerDuplicate'), duplicateLayer, { key: 'Ctrl+J' }),
    iconButton('photo-layer-up', 'up', translate('photoLayerUp'), () => orderLayer(1), { key: 'Ctrl+]' }),
    iconButton('photo-layer-down', 'down', translate('photoLayerDown'), () => orderLayer(-1), { key: 'Ctrl+[' }),
    iconButton('photo-layer-merge', 'merge', translate('photoLayerMerge'), mergeLayerDown, { key: 'Ctrl+E' }),
    iconButton('photo-layer-rasterise', 'rasterise', translate('photoLayerRasterise'), rasteriseLayer),
    iconButton('photo-layer-flatten', 'flatten', translate('photoLayerFlatten'), flattenLayers),
    iconButton('photo-layer-delete', 'remove', translate('photoLayerDelete'), () => deleteLayer()));
  panel.append(list, opacity, blend, actions);
  let drawn = null;
  syncs.push(() => {
    const doc = state.doc;
    if (!doc) return;
    const button = (testid) => actions.querySelector(`[data-testid="${testid}"]`);
    const index = activeIndex(), layer = activeLayer();
    button('photo-layer-up').disabled = index >= doc.layers.length - 1;
    button('photo-layer-down').disabled = index <= 0;
    button('photo-layer-merge').disabled = index <= 0;
    button('photo-layer-delete').disabled = doc.layers.length < 2;
    button('photo-layer-rasterise').disabled = !isVector(layer);
    if (drawn && drawn.layers === doc.layers && drawn.activeId === doc.activeId) return;
    drawn = { layers: doc.layers, activeId: doc.activeId };
    const focused = list.contains(document.activeElement) ? { id: document.activeElement.closest('li')?.dataset.id, testid: document.activeElement.dataset.testid } : null;
    list.replaceChildren(...[...doc.layers].reverse().map((each) => layerRow(each, each.id === doc.activeId)));
    if (focused) list.querySelector(`li[data-id="${focused.id}"] [data-testid="${focused.testid}"]`)?.focus();
    arrowKeys.refresh(list);
  });
}
function layerRow(layer, active) {
  const row = makeElement('li', `layer-row${active ? ' active' : ''}`, '', 'photo-layer-row');
  row.dataset.id = layer.id;
  const eye = iconButton('photo-layer-visible', layer.visible ? 'eye' : 'eyeOff', translate('photoLayerVisible', { name: layer.name }), () => setLayer(layer.id, { visible: !layer.visible }), { className: 'tool small eye' });
  eye.setAttribute('aria-pressed', String(layer.visible));
  const name = makeElement('button', 'layer-name', '', 'photo-layer-name');
  name.type = 'button';
  name.setAttribute('aria-current', String(active));
  if (isVector(layer)) name.append(icon(layer.kind === 'text' ? 'textLayer' : 'shapeLayer', 12));
  name.append(makeElement('span', 'layer-name-text', layer.name, 'photo-layer-name-text'));
  name.title = translate('photoLayerRenameHint');
  name.addEventListener('click', () => chooseLayer(layer.id));
  name.addEventListener('dblclick', () => renameLayer(row, layer));
  name.addEventListener('keydown', (event) => { if (event.key === 'F2') { event.preventDefault(); renameLayer(row, layer); } });
  row.append(eye, layerThumb(layer), name);
  return row;
}
function renameLayer(row, layer) {
  const input = makeElement('input', 'layer-rename', '', 'photo-layer-rename');
  Object.assign(input, { type: 'text', value: layer.name, spellcheck: false });
  input.setAttribute('aria-label', translate('photoLayerRename'));
  input.dir = 'auto';
  const name = row.querySelector('.layer-name');
  name.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const text = input.value.trim().slice(0, 80);
    if (keep && text && text !== layer.name) setLayer(layer.id, { name: text });
    else { input.replaceWith(name); name.focus(); }
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); finish(true); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

// ------------------------------------------------------------------------------------------------------- history
function buildHistoryPanel(panel) {
  const list = makeElement('ol', 'steps', '', 'photo-history');
  list.setAttribute('aria-label', translate('photoPanelHistory'));
  arrowKeys.rovingFocus(list, { items: 'button', orientation: 'vertical', current: (buttons) => buttons.find((button) => button.getAttribute('aria-current') === 'step') });
  const memory = note('photo-history-memory', () => translate('photoHistoryMemory', { used: bytes(history.bytes), budget: bytes(historyBudget()) }));
  panel.append(list, memory);
  let drawn = '';
  syncs.push(() => {
    const steps = history.list(), signature = `${steps.length}:${history.index}:${steps.map((step) => step.label).join(',')}`;
    if (signature === drawn) return;
    drawn = signature;
    const inside = list.contains(document.activeElement);
    list.replaceChildren(...steps.map((step, index) => {
      const item = makeElement('li', '', '', 'photo-history-item');
      const button = makeElement('button', `step${index > history.index ? ' undone' : ''}`, translate(STEP_LABELS[step.label] || 'photoStepOpen'), 'photo-history-step');
      button.type = 'button';
      if (index === history.index) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => jumpTo(index));
      item.append(button);
      return item;
    }));
    list.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest' });
    if (inside) list.querySelector('[aria-current="step"]')?.focus();
  });
}

// ------------------------------------------------------------------------------------------------------- export
const lossy = (format) => ['jpeg', 'webp', 'avif'].includes(format);
/** The picture as it looks, flattened, at the export's scale (`withPreview`: the adjustments being tried too). */
function flatPicture(withPreview = false) {
  const doc = state.doc, canvas = createCanvas(doc.width, doc.height);
  compositeLayers(context2d(canvas), doc.layers, { width: doc.width, height: doc.height, sources: withPreview ? live : new Map() });
  const scale = state.export.format === 'ico' ? 1 : state.export.scale / 100;
  if (scale === 1) return canvas;
  const width = Math.max(1, Math.round(doc.width * scale)), height = Math.max(1, Math.round(doc.height * scale));
  return resampled(canvas, width, height);
}
async function exportedFiles(withPreview = false) {
  const canvas = flatPicture(withPreview), format = state.export.format;
  if (!fitsCanvas(canvas.width, canvas.height)) throw Object.assign(new Error('too big'), { tooBig: true });
  const picture = { image: canvas, width: canvas.width, height: canvas.height, type: 'image/png', dataUrl: format === 'svg' ? canvas.toDataURL('image/png') : '', blob: null };
  return convertPicture(picture, exportName(), { target: format, quality: state.export.quality, sizes: format === 'ico' ? state.export.sizes : [] });
}
const exportName = () => safeFileName(state.export.name.trim() || state.name) || 'image';
let estimateTimer = 0, estimateVersion = 0, estimatedFor = null;
function estimateSoon() {
  clearTimeout(estimateTimer);
  state.export.estimating = true;
  estimateTimer = setTimeout(estimate, ESTIMATE_DELAY_MILLISECONDS);
}
async function estimate() {
  if (!state.doc || state.upper !== 'export') { state.export.estimating = false; return; }
  const version = ++estimateVersion;
  let result;
  try {
    const files = await exportedFiles(true);
    result = { bytes: files.reduce((sum, file) => sum + file.blob.size, 0), width: files[0].width, height: files[0].height, count: files.length };
  } catch (error) {
    result = { problem: error && error.unwritable ? translate('imagesCantWrite', { format: FORMAT_NAMES[state.export.format] }) : error && error.tooBig ? translate('photoTooBig') : translate('actionFailed') };
  }
  if (version !== estimateVersion) return;
  state.export.estimate = result;
  state.export.estimating = false;
  refresh();
}
async function savePicture() {
  if (!state.doc || state.saving) return;
  state.saving = true;
  refresh();
  try {
    await settleAdjustments();
    const files = await exportedFiles();
    for (const file of files) await downloadBlob(file.blob, file.name);
    say(translate('photoSaved', { name: files.map((file) => file.name).join(', ') }));
  } catch (error) {
    say(error && error.unwritable ? translate('imagesCantWrite', { format: FORMAT_NAMES[state.export.format] }) : error && error.tooBig ? translate('photoTooBig') : translate('actionFailed'), true);
  } finally {
    state.saving = false;
    refresh();
  }
}
async function copyPicture() {
  if (!state.doc) return;
  try {
    await settleAdjustments();
    const canvas = flatPicture();
    const blob = await new Promise((resolve, reject) => canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('encode'))), 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    say(translate('photoCopied'));
  } catch {
    say(translate('photoCopyFailed'), true);
  }
}
function buildExportPanel(panel) {
  const settings = state.export;
  const formats = () => EXPORT_FORMATS.map((format) => {
    const writable = state.writable.has(format) || ['ico', 'svg'].includes(format);
    return { value: format, label: FORMAT_NAMES[format], disabled: !writable, title: writable ? '' : translate('imagesCantWrite', { format: FORMAT_NAMES[format] }) };
  });
  const later = (apply) => (value) => { apply(value); estimateSoon(); refresh(); };
  const nameWrap = makeElement('label', 'field', '', 'photo-export-name-field');
  const name = makeElement('input', '', '', 'photo-export-name');
  Object.assign(name, { type: 'text', spellcheck: false, autocomplete: 'off' });
  name.dir = 'auto';
  name.addEventListener('input', () => { settings.name = name.value; });
  nameWrap.append(makeElement('span', '', translate('studioFileName'), 'photo-export-name-text'), name);
  const sizes = makeElement('div', 'icon-sizes', '', 'photo-export-sizes');
  sizes.setAttribute('role', 'group');
  sizes.setAttribute('aria-label', translate('photoIconSizes'));
  for (const side of ICON_SIZES) {
    sizes.append(toggle(`photo-export-size-${side}`, `${side}×${side}`, () => settings.sizes.includes(side), later((on) => {
      settings.sizes = on ? [...settings.sizes, side].sort((a, b) => a - b) : settings.sizes.filter((each) => each !== side);
      if (!settings.sizes.length) settings.sizes = [side];
    })));
  }
  const estimateNote = note('photo-export-estimate', () => {
    const made = settings.estimate;
    if (settings.estimating || !made) return translate('photoEstimating');
    if (made.problem) return made.problem;
    return translate('photoEstimate', { size: bytes(made.bytes), width: made.width, height: made.height });
  }, 'estimate');
  const saveButton = iconButton('photo-export-save', 'save', translate('photoDownload'), savePicture, { key: 'Ctrl+S', className: 'primary export-button', text: true });
  const copyButton = iconButton('photo-export-copy', 'copy', translate('photoCopy'), copyPicture, { key: 'Ctrl+Shift+C', className: 'tool wide', text: true });
  panel.append(
    section('photo-format-section', translate('studioFormat'),
      choice('photo-export-format', translate('studioFormat'), formats, () => settings.format, later((value) => { settings.format = value; }), 'wrap small'),
      slider('photo-export-quality', translate('studioQuality'), { min: 10, max: 100, step: 1 }, () => settings.quality, (value) => { settings.quality = value; }, { done: () => estimateSoon(), disabled: () => !lossy(settings.format) }),
      numberField('photo-export-scale', translate('photoScale'), { min: 1, max: 400, step: 1 }, () => settings.scale, later((value) => { settings.scale = Math.round(value); }), () => settings.format === 'ico'),
      sizes, note('photo-export-svg-note', () => (settings.format === 'svg' ? translate('photoSvgNote') : ''))),
    section('photo-save-section', translate('photoPanelExport'), nameWrap, estimateNote, buttonRow('photo-export-actions', saveButton, copyButton),
      makeElement('p', 'hint', translate('photoMetadataNote'), 'photo-metadata-note')),
  );
  syncs.push(() => {
    if (document.activeElement !== name) name.value = settings.name || state.name;
    sizes.hidden = settings.format !== 'ico';
    saveButton.disabled = !!state.saving || !state.doc;
    const key = state.doc && `${settings.format}|${settings.quality}|${settings.scale}|${settings.sizes.join()}`;
    if (state.upper === 'export' && state.doc && (estimatedFor?.doc !== state.doc || estimatedFor?.key !== key)) {
      estimatedFor = { doc: state.doc, key };
      estimateSoon();
    }
  });
}

// ------------------------------------------------------------------------------------------------------- selection
function selectAll() {
  return change('select', (doc) => ({ ...doc, selection: { shape: 'rectangle', x: 0, y: 0, width: doc.width, height: doc.height } }));
}
function deselect() { return change('deselect', (doc) => (doc.selection ? { ...doc, selection: null } : null)); }
function cropToSelection() {
  const selection = state.doc && state.doc.selection;
  if (!selection || selection.width < 1 || selection.height < 1) return null;
  return wholeChange('crop', () => cropTo(selection));
}
/** The selection painted on the active layer's pixels (one step). */
function paintSelection(step, paint) {
  return change(step, (doc) => {
    if (!doc.selection) return null;
    const layer = paintableLayer();
    if (!layer) return null;
    const canvas = copyCanvas(layer.canvas, createCanvas), context = context2d(canvas);
    selectionPath(context, doc.selection);
    paint(context);
    return withLayer(doc, layer.id, { canvas });
  });
}
const fillSelection = () => paintSelection('fillSelection', (context) => { context.fillStyle = state.primary; context.fill(); });
const clearSelection = () => paintSelection('clear', (context) => { context.globalCompositeOperation = 'destination-out'; context.fill(); });

// ------------------------------------------------------------------------------------------------------- crop
const cropRatio = () => (state.doc ? aspectRatio(state.crop.aspect, state.doc.width, state.doc.height, state.crop.portrait) : 0);
/** The crop box to start from: the selection's, else the largest of the aspect chosen. */
function startCrop() {
  const doc = state.doc;
  if (!doc) return;
  const selection = doc.selection, ratio = cropRatio();
  state.crop.box = selection && !ratio && selection.width >= 1 && selection.height >= 1
    ? clampCrop({ left: selection.x, top: selection.y, width: selection.width, height: selection.height }, doc.width, doc.height)
    : fitCrop(doc.width, doc.height, ratio);
}
function resetCropBox() {
  startCrop();
  refresh();
  queueRender();
}
/** A number typed in the crop's options (the other side follows the aspect). */
function setCropField(key, value) {
  const doc = state.doc;
  if (!doc || !state.crop.box) return;
  const ratio = cropRatio();
  let box = { ...state.crop.box, [key]: value };
  if (ratio && key === 'width') box.height = value / ratio;
  if (ratio && key === 'height') box.width = value * ratio;
  if (ratio && (box.width > doc.width || box.height > doc.height)) {
    const shrink = Math.min(doc.width / box.width, doc.height / box.height);
    box = { ...box, width: box.width * shrink, height: box.height * shrink };
  }
  state.crop.box = clampCrop(box, doc.width, doc.height);
  refresh();
  queueRender();
}
async function applyCrop() {
  const box = state.crop.box, doc = state.doc;
  if (!box || !doc) return;
  const rectangle = { x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) };
  if (rectangle.x === 0 && rectangle.y === 0 && rectangle.width === doc.width && rectangle.height === doc.height) return;
  await wholeChange('crop', () => cropTo(rectangle));
  if (state.tool === 'crop') startCrop();
  refresh();
  queueRender();
}

// ------------------------------------------------------------------------------------------------------- tools on the picture
// A gesture: what a press on the picture does until it is let go — { move(point, event), end(point, event), cancel(),
// overlay(context) (drawn over the picture), panning, coalesced (every pointer event of a stroke) }.
const viewport = elements.viewport;
const touches = new Map();
const PAN_TOOLS = new Set(['hand', 'zoom', 'eyedropper']);

function startTool(point, event) {
  switch (state.tool) {
    case 'move': return moveGesture(point);
    case 'select': return selectGesture(point, event);
    case 'crop': return cropGesture(point, event);
    case 'brush': case 'eraser': case 'clone':
      if (state.tool === 'brush' && event.altKey) return pickGesture(point, false);
      return paintGesture(point, event);
    case 'fill': fillAt(point); return null;
    case 'gradient': return gradientGesture(point);
    case 'eyedropper': return pickGesture(point, event.altKey);
    case 'text': textAt(point); return null;
    case 'shape': return shapeGesture(point);
    case 'redact': return redactGesture(point);
    case 'zoom': setZoom(steppedZoom(state.view.zoom, event.altKey ? -1 : 1), screenAt(event)); return null;
    default: return null;
  }
}
const vectorAt = (point, kinds = ['text', 'shape']) => [...state.doc.layers].reverse().find((layer) => layer.visible && kinds.includes(layer.kind) && layerContains(layer, point, measure));

function moveGesture(point) {
  const hit = vectorAt(point);
  if (hit && hit.id !== state.doc.activeId) { setDoc({ ...state.doc, activeId: hit.id }); buildOptions(); }
  const layer = activeLayer();
  if (!layer) return null;
  if (!layer.visible) { say(translate('photoLayerHidden'), true); return null; }
  const along = (at, event) => {
    let dx = at.x - point.x, dy = at.y - point.y;
    if (event.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    return { dx, dy };
  };
  if (isVector(layer)) {
    return {
      move(at, event) { const { dx, dy } = along(at, event); setDoc(withLayer(state.doc, layer.id, { matrix: multiply(translation(dx, dy), layer.matrix) })); },
      end() { if (history.current !== state.doc) commit('move', state.doc); },
      cancel() { setDoc(withLayer(state.doc, layer.id, { matrix: layer.matrix })); },
    };
  }
  // Pixels: shown moved while dragged (with a selection, only what is in it), one step once let go.
  const doc = state.doc, selection = doc.selection, working = createCanvas(doc.width, doc.height);
  let offset = { x: 0, y: 0 };
  const draw = () => {
    const context = context2d(working);
    context.clearRect(0, 0, working.width, working.height);
    if (selection) {
      context.drawImage(layer.canvas, 0, 0);
      context.save(); selectionPath(context, selection); context.clip(); context.clearRect(0, 0, working.width, working.height); context.restore();
      context.save(); context.translate(offset.x, offset.y); selectionPath(context, selection); context.clip(); context.drawImage(layer.canvas, 0, 0); context.restore();
    } else context.drawImage(layer.canvas, offset.x, offset.y);
    live.set(layer.id, working);
    invalidate();
  };
  return {
    move(at, event) { const { dx, dy } = along(at, event); offset = { x: Math.round(dx), y: Math.round(dy) }; draw(); },
    end() {
      live.delete(layer.id);
      if (!offset.x && !offset.y) { invalidate(); return; }
      const moved = selection ? { ...selection, x: selection.x + offset.x, y: selection.y + offset.y } : null;
      commit('move', { ...withLayer(state.doc, layer.id, { canvas: working }), selection: moved });
    },
    cancel() { live.delete(layer.id); invalidate(); },
  };
}

// The arrow keys move the active layer by a pixel (Shift: ten); a burst of them is one step.
const nudge = { timer: 0, layerId: null, original: null, x: 0, y: 0 };
function nudgeLayer(dx, dy) {
  const layer = activeLayer();
  if (!layer || !layer.visible) return;
  if (nudge.layerId !== layer.id) { settleNudge(); Object.assign(nudge, { layerId: layer.id, original: layer, x: 0, y: 0 }); }
  nudge.x += dx;
  nudge.y += dy;
  const original = nudge.original;
  if (isVector(original)) setDoc(withLayer(state.doc, layer.id, { matrix: multiply(translation(nudge.x, nudge.y), original.matrix) }));
  else {
    const canvas = createCanvas(state.doc.width, state.doc.height);
    context2d(canvas).drawImage(original.canvas, nudge.x, nudge.y);
    setDoc(withLayer(state.doc, layer.id, { canvas }));
  }
  clearTimeout(nudge.timer);
  nudge.timer = setTimeout(settleNudge, 500);
}
function settleNudge() {
  clearTimeout(nudge.timer);
  const pending = nudge.layerId !== null;
  Object.assign(nudge, { timer: 0, layerId: null, original: null, x: 0, y: 0 });
  if (pending && state.doc && history.current !== state.doc) commit('move', state.doc);
}

function selectGesture(point, event) {
  const doc = state.doc, original = doc.selection;
  if (original && insideSelection(point) && !event.shiftKey) {
    return {
      move(at) { setDoc({ ...state.doc, selection: { ...original, x: Math.round(original.x + at.x - point.x), y: Math.round(original.y + at.y - point.y) } }); },
      end() { if (history.current !== state.doc) commit('select', state.doc); },
      cancel() { setDoc({ ...state.doc, selection: original }); },
    };
  }
  const shape = state.select.shape;
  let moved = false;
  return {
    move(at, moveEvent) {
      if (!moved && Math.hypot(at.x - point.x, at.y - point.y) * state.view.zoom < 3) return;
      moved = true;
      const end = moveEvent.shiftKey ? constrainedEnd(point, at, 1) : at;
      const rectangle = rectangleBetween(point, end, doc.width, doc.height);
      setDoc({ ...state.doc, selection: rectangle.width && rectangle.height ? { shape, ...rectangle } : null });
    },
    end() {
      if (!moved) { if (original) commit('deselect', { ...state.doc, selection: null }); return; }
      if (history.current !== state.doc) commit(state.doc.selection ? 'select' : 'deselect', state.doc);
    },
    cancel() { setDoc({ ...state.doc, selection: original }); },
  };
}

const CROP_CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
function cropHandleAt(screen) {
  if (!state.crop.box) return null;
  const box = cropScreenBox();
  return HANDLES.find((handle) => { const at = handlePoint(box, handle); return Math.abs(at.x - screen.x) <= HANDLE_REACH && Math.abs(at.y - screen.y) <= HANDLE_REACH; }) || null;
}
const inCropBox = (point, box = state.crop.box) => !!box && point.x >= box.left && point.y >= box.top && point.x <= box.left + box.width && point.y <= box.top + box.height;
function cropGesture(point, event) {
  const doc = state.doc;
  if (!state.crop.box) startCrop();
  const box = state.crop.box, ratio = cropRatio(), handle = cropHandleAt(screenAt(event));
  const show = (next) => { state.crop.box = next; for (const sync of optionSyncs) sync(); queueRender(); };
  const cancel = () => show(box);
  if (handle) return { move(at) { show(resizeCrop(box, handle, at.x - point.x, at.y - point.y, doc.width, doc.height, ratio)); }, end() {}, cancel };
  if (inCropBox(point)) {
    const tolerance = 8 / state.view.zoom;
    return { move(at) { show(snapToCentre(moveCrop(box, at.x - point.x, at.y - point.y, doc.width, doc.height), doc.width, doc.height, tolerance).box); }, end() {}, cancel };
  }
  return {
    move(at) {
      const rectangle = rectangleBetween(point, constrainedEnd(point, at, ratio), doc.width, doc.height);
      if (rectangle.width >= 4 && rectangle.height >= 4) show(clampCrop({ left: rectangle.x, top: rectangle.y, width: rectangle.width, height: rectangle.height }, doc.width, doc.height));
    },
    end() {},
    cancel,
  };
}

// Brush, eraser and clone stamp: the stroke's coverage is drawn as soft dabs on a mask (pen pressure makes them smaller),
// then the colour (or the picture copied from elsewhere) through it onto a copy of the layer, only where it changed.
function paintGesture(point, event) {
  const tool = state.tool, settings = state[tool], doc = state.doc;
  if (tool === 'clone' && event.altKey) {
    state.clone.source = { x: point.x, y: point.y };
    state.clone.offset = null;
    say(translate('photoCloneSourceSet'));
    queueRender();
    return null;
  }
  if (tool === 'clone' && !state.clone.source) { say(translate('photoCloneNeedsSource'), true); return null; }
  const layer = paintableLayer();
  if (!layer) return null;
  const { width, height } = doc;
  const stroke = createCanvas(width, height), strokeContext = context2d(stroke);
  const tint = createCanvas(width, height), tintContext = context2d(tint);
  const working = copyCanvas(layer.canvas, createCanvas), workingContext = context2d(working);
  if (tool === 'clone' && !state.clone.offset) state.clone.offset = { x: state.clone.source.x - point.x, y: state.clone.source.y - point.y };
  const offset = tool === 'clone' ? state.clone.offset : null;
  const size = settings.size, hardness = settings.hardness / 100, spacing = dabSpacing(size, settings.hardness);
  const pressureOf = (pointerEvent) => (pointerEvent.pointerType === 'pen' && pointerEvent.pressure > 0 ? Math.max(0.1, pointerEvent.pressure) : 1);
  let last = point, travelled = 0;
  const dab = (at, pressure, area) => {
    const radius = Math.max(0.5, size / 2 * pressure);
    const gradient = strokeContext.createRadialGradient(at.x, at.y, radius * Math.min(0.999, hardness), at.x, at.y, radius);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 1)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    strokeContext.fillStyle = gradient;
    strokeContext.beginPath();
    strokeContext.arc(at.x, at.y, radius, 0, Math.PI * 2);
    strokeContext.fill();
    area.left = Math.min(area.left, at.x - radius - 1); area.top = Math.min(area.top, at.y - radius - 1);
    area.right = Math.max(area.right, at.x + radius + 1); area.bottom = Math.max(area.bottom, at.y + radius + 1);
  };
  const flush = (area) => {
    const left = clamp(Math.floor(area.left), 0, width), top = clamp(Math.floor(area.top), 0, height);
    const right = clamp(Math.ceil(area.right), 0, width), bottom = clamp(Math.ceil(area.bottom), 0, height);
    if (right <= left || bottom <= top) return;
    const box = [left, top, right - left, bottom - top];
    tintContext.save();
    tintContext.beginPath(); tintContext.rect(...box); tintContext.clip();
    tintContext.clearRect(...box);
    if (offset) tintContext.drawImage(layer.canvas, -offset.x, -offset.y);
    else { tintContext.fillStyle = tool === 'eraser' ? '#000' : state.primary; tintContext.fillRect(...box); }
    tintContext.globalCompositeOperation = 'destination-in';
    tintContext.drawImage(stroke, 0, 0);
    tintContext.restore();
    workingContext.save();
    workingContext.beginPath(); workingContext.rect(...box); workingContext.clip();
    workingContext.clearRect(...box);
    workingContext.drawImage(layer.canvas, 0, 0);
    if (doc.selection) clipToSelection(workingContext);
    workingContext.globalAlpha = settings.opacity / 100;
    workingContext.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    workingContext.drawImage(tint, 0, 0);
    workingContext.restore();
    live.set(layer.id, working);
    invalidate();
  };
  const along = (from, to, pressure) => {
    const area = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    const made = dabPoints(from, to, spacing, travelled);
    travelled = made.travelled;
    for (const at of made.points) dab(at, pressure, area);
    return area;
  };
  const first = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  if (event.shiftKey && state.lastPaint && state.lastPaint.layerId === layer.id) {
    const area = along(state.lastPaint, point, pressureOf(event));
    Object.assign(first, area);
  }
  dab(point, pressureOf(event), first);
  flush(first);
  const gesture = {
    coalesced: true,
    cloneAt: offset ? { x: point.x + offset.x, y: point.y + offset.y } : null,
    move(at, moveEvent) {
      flush(along(last, at, pressureOf(moveEvent)));
      last = at;
      if (offset) gesture.cloneAt = { x: at.x + offset.x, y: at.y + offset.y };
    },
    end() {
      live.delete(layer.id);
      state.lastPaint = { x: last.x, y: last.y, layerId: layer.id };
      commit(tool, withLayer(state.doc, layer.id, { canvas: working }));
    },
    cancel() { live.delete(layer.id); invalidate(); },
  };
  return gesture;
}

function fillAt(point) {
  return change('fill', (doc) => {
    const layer = paintableLayer();
    if (!layer || !insideSelection(point)) return null;
    const mask = floodMask(pixelsOf(layer.canvas).data, doc.width, doc.height, point.x, point.y, state.fill.tolerance);
    if (!mask) return null;
    const [red, green, blue] = hexToRgb(state.primary), paint = new ImageData(doc.width, doc.height);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      paint.data[i * 4] = red; paint.data[i * 4 + 1] = green; paint.data[i * 4 + 2] = blue; paint.data[i * 4 + 3] = 255;
    }
    const flood = createCanvas(doc.width, doc.height);
    context2d(flood).putImageData(paint, 0, 0);
    const canvas = copyCanvas(layer.canvas, createCanvas), context = context2d(canvas);
    if (doc.selection) clipToSelection(context);
    context.globalAlpha = state.fill.opacity / 100;
    context.drawImage(flood, 0, 0);
    return withLayer(doc, layer.id, { canvas });
  });
}

function gradientGesture(point) {
  const layer = paintableLayer();
  if (!layer) return null;
  const doc = state.doc, working = createCanvas(doc.width, doc.height), settings = state.gradient;
  let end = point;
  const draw = () => {
    const context = context2d(working);
    context.clearRect(0, 0, working.width, working.height);
    context.drawImage(layer.canvas, 0, 0);
    context.save();
    if (doc.selection) clipToSelection(context);
    const reach = Math.max(1, Math.hypot(end.x - point.x, end.y - point.y));
    const gradient = settings.kind === 'radial' ? context.createRadialGradient(point.x, point.y, 0, point.x, point.y, reach) : context.createLinearGradient(point.x, point.y, end.x, end.y);
    const [red, green, blue] = hexToRgb(state.primary);
    gradient.addColorStop(0, state.primary);
    gradient.addColorStop(1, settings.transparent ? `rgba(${red}, ${green}, ${blue}, 0)` : state.secondary);
    context.globalAlpha = settings.opacity / 100;
    context.fillStyle = gradient;
    context.fillRect(0, 0, working.width, working.height);
    context.restore();
    live.set(layer.id, working);
    invalidate();
  };
  return {
    move(at, event) { end = event.shiftKey ? snappedAngle(point, at) : at; draw(); },
    end() {
      live.delete(layer.id);
      if (Math.hypot(end.x - point.x, end.y - point.y) < 1) { invalidate(); return; }
      commit('gradient', withLayer(state.doc, layer.id, { canvas: working }));
    },
    cancel() { live.delete(layer.id); invalidate(); },
    overlay(context) { guideLine(context, toScreen(point), toScreen(end)); },
  };
}
function guideLine(context, from, to) {
  context.save();
  context.lineWidth = 3;
  context.strokeStyle = 'rgba(0, 0, 0, .55)';
  context.beginPath(); context.moveTo(from.x, from.y); context.lineTo(to.x, to.y); context.stroke();
  context.lineWidth = 1.5;
  context.strokeStyle = '#fff';
  context.stroke();
  for (const at of [from, to]) { context.beginPath(); context.arc(at.x, at.y, 4, 0, Math.PI * 2); context.fillStyle = '#fff'; context.fill(); context.stroke(); }
  context.restore();
}

/** The colour under a point of the picture as it looks taken as the first colour (`secondary`: the second). */
function pickColour(point, secondary) {
  if (compositeDirty) renderComposite();
  const x = Math.floor(point.x), y = Math.floor(point.y);
  if (x < 0 || y < 0 || x >= composite.width || y >= composite.height) return;
  const [red, green, blue] = compositeContext.getImageData(x, y, 1, 1).data;
  const colour = rgbToHex(red, green, blue);
  state[secondary ? 'secondary' : 'primary'] = colour;
  colourChanged();
  say(translate('photoPicked', { colour }));
}
function pickGesture(point, secondary) {
  pickColour(point, secondary);
  return { move(at) { pickColour(at, secondary); }, end() {}, cancel() {} };
}

function shapeGesture(point) {
  const settings = state.shape;
  const filled = settings.filled || settings.strokeWidth === 0;
  const draft = shapeLayer({
    shape: settings.shape, x1: point.x, y1: point.y, x2: point.x, y2: point.y, stroke: state.primary, strokeWidth: settings.strokeWidth,
    fill: filled ? (settings.filled ? state.secondary : state.primary) : '',
  }, translate(SHAPE_LABELS[settings.shape]));
  state.draft = draft;
  return {
    move(at, event) {
      let end = at;
      if (event.shiftKey) end = ['line', 'arrow'].includes(draft.shape) ? snappedAngle(point, at) : constrainedEnd(point, at, 1);
      state.draft = { ...draft, x2: end.x, y2: end.y };
      invalidate();
    },
    end() {
      const shape = state.draft;
      state.draft = null;
      if (!shape || Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) < 2) { invalidate(); return; }
      commit('shape', insertAbove(state.doc, shape));
    },
    cancel() { state.draft = null; invalidate(); },
  };
}

function redactGesture(point) {
  const layer = paintableLayer();
  if (!layer) return null;
  const doc = state.doc;
  let rectangle = null;
  return {
    move(at) { rectangle = rectangleBetween(point, at, doc.width, doc.height); queueRender(); },
    overlay(context) {
      if (!rectangle) return;
      const corner = toScreen(rectangle), zoom = state.view.zoom;
      context.save();
      context.fillStyle = 'rgba(255, 255, 255, .15)';
      context.fillRect(corner.x, corner.y, rectangle.width * zoom, rectangle.height * zoom);
      context.setLineDash([5, 4]);
      context.strokeStyle = '#fff';
      context.strokeRect(corner.x + 0.5, corner.y + 0.5, rectangle.width * zoom, rectangle.height * zoom);
      context.restore();
    },
    end() {
      if (!rectangle || rectangle.width < 2 || rectangle.height < 2) { queueRender(); return; }
      commit('redact', withLayer(state.doc, layer.id, { canvas: redacted(layer.canvas, rectangle) }));
    },
    cancel() { queueRender(); },
  };
}
/** An area made unreadable: in blocks, blurred, or covered in the first colour. */
function redacted(source, rectangle) {
  const canvas = copyCanvas(source, createCanvas), context = context2d(canvas, { willReadFrequently: true });
  const { mode, strength } = state.redact, { x, y, width, height } = rectangle;
  if (mode === 'solid') {
    context.fillStyle = state.primary;
    context.fillRect(x, y, width, height);
    return canvas;
  }
  const image = context.getImageData(x, y, width, height);
  if (mode === 'pixelate') pixelate(image.data, width, height, { x: 0, y: 0, width, height }, strength);
  else blurPixels(image.data, width, height, strength);
  context.putImageData(image, x, y);
  return canvas;
}

// ------------------------------------------------------------------------------------------------------- text
// A text is typed in a box over the picture (its letters drawn by the picture, the box showing only the caret); Ctrl+Enter,
// Escape or a click elsewhere finishes it.
function textAt(point) {
  const hit = vectorAt(point, ['text']);
  if (hit) { startTextEdit(hit, true); return; }
  const settings = state.text;
  startTextEdit(textLayer({
    font: settings.font, size: settings.size, weight: settings.weight, italic: settings.italic, align: settings.align, strokeWidth: settings.strokeWidth,
    shadow: settings.shadow, color: state.primary, strokeColor: state.secondary, x: Math.round(point.x), y: Math.round(point.y - settings.size * 0.6),
  }, translate('photoToolText')), false);
}
function startTextEdit(layer, existing) {
  finishTextEdit();
  if (existing) setDoc({ ...state.doc, activeId: layer.id });
  state.textEdit = { layer, existing, original: layer };
  const input = elements.textInput;
  input.value = layer.text;
  input.hidden = false;
  showTextEdit();
  buildOptions();
  input.focus({ preventScroll: true });
  input.select();
}
function showTextEdit() {
  const edit = state.textEdit;
  if (!edit) { elements.textInput.hidden = true; return; }
  state.draft = edit.layer;
  invalidate();
  placeTextInput();
}
/** The typing box over the text, as zoomed and turned as it shows. */
function placeTextInput() {
  const layer = state.textEdit.layer, input = elements.textInput;
  const box = textBounds({ ...layer, text: layer.text || ' ' }, measure), room = layer.size;
  const left = box.x - (layer.align === 'center' ? room / 2 : layer.align === 'right' ? room : 0);
  const { zoom, x, y } = state.view, matrix = layer.matrix;
  const screen = [matrix[0] * zoom, matrix[1] * zoom, matrix[2] * zoom, matrix[3] * zoom, matrix[4] * zoom + x, matrix[5] * zoom + y];
  Object.assign(input.style, {
    transform: `matrix(${screen.join(', ')}) translate(${left}px, ${box.y}px)`,
    width: `${box.width + room}px`,
    height: `${box.height}px`,
    font: textFont(layer),
    lineHeight: `${lineHeight(layer)}px`,
    textAlign: layer.align,
    caretColor: layer.color,
  });
}
function finishTextEdit() {
  const edit = state.textEdit;
  if (!edit) return;
  state.textEdit = null;
  state.draft = null;
  const input = elements.textInput, focused = document.activeElement === input;
  input.hidden = true;
  const text = edit.layer.text.replace(/\s+$/, '');
  const layer = { ...edit.layer, text, name: text.split('\n')[0].trim().slice(0, 40) || edit.layer.name };
  if (edit.existing && !text && state.doc.layers.length > 1) {
    const layers = state.doc.layers.filter((each) => each.id !== layer.id);
    commit('layerDelete', { ...state.doc, layers, activeId: layers[layers.length - 1].id });
  } else if (edit.existing && text && JSON.stringify(layer) !== JSON.stringify(edit.original)) commit('text', withLayer(state.doc, layer.id, layer));
  else if (!edit.existing && text) commit('text', insertAbove(state.doc, layer));
  else invalidate();
  if (focused) viewport.focus({ preventScroll: true });
  buildOptions();
  refresh();
}
elements.textInput.addEventListener('input', () => {
  if (!state.textEdit) return;
  state.textEdit.layer = { ...state.textEdit.layer, text: elements.textInput.value };
  showTextEdit();
});
elements.textInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
    event.preventDefault();
    event.stopPropagation();
    finishTextEdit();
  }
});
// Focus going to the options (the font, the size) or the colours keeps the text being typed; anywhere else finishes it.
const keepsTextEdit = (target) => target instanceof Element && (elements.options.contains(target) || !!elements.tools.querySelector('.colours')?.contains(target));
elements.textInput.addEventListener('blur', (event) => { if (!keepsTextEdit(event.relatedTarget)) finishTextEdit(); });
document.addEventListener('focusin', (event) => { if (state.textEdit && event.target !== elements.textInput && !keepsTextEdit(event.target)) finishTextEdit(); });

// ------------------------------------------------------------------------------------------------------- the pointer
function panGesture(event) {
  let last = screenAt(event);
  return { panning: true, move(_point, moveEvent) { const at = screenAt(moveEvent); panBy(at.x - last.x, at.y - last.y); last = at; }, end() {}, cancel() {} };
}
function pinchGesture() {
  const measureTouches = () => {
    const [a, b] = [...touches.values()];
    return { distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  let last = measureTouches();
  return {
    panning: true, pinch: true,
    move() {
      if (touches.size < 2) return;
      const now = measureTouches();
      setZoom(state.view.zoom * now.distance / last.distance, now.centre);
      panBy(now.centre.x - last.centre.x, now.centre.y - last.centre.y);
      last = now;
    },
    end() {}, cancel() {},
  };
}
function splitGesture() {
  return {
    move() {
      const screen = state.screenPointer, frameWidth = state.doc.width * state.view.zoom;
      state.compare.at = clamp((screen.x - state.view.x) / frameWidth, 0, 1);
      refresh();
      queueRender();
    },
    end() {}, cancel() {},
  };
}
const nearSplit = (screen) => {
  if (!state.compare.split || state.compare.holding) return false;
  const splitX = state.view.x + state.doc.width * state.view.zoom * state.compare.at;
  return Math.abs(screen.x - splitX) <= HANDLE_REACH && screen.y >= state.view.y && screen.y <= state.view.y + state.doc.height * state.view.zoom;
};

async function onPointerDown(event) {
  if (!state.doc || event.target === elements.textInput) return;
  viewport.focus({ preventScroll: true });
  if (event.pointerType === 'touch') {
    touches.set(event.pointerId, screenAt(event));
    if (touches.size === 2) {
      if (state.gesture && state.gesture.cancel) state.gesture.cancel();
      state.gesture = pinchGesture();
      return;
    }
  }
  if (state.gesture) return;
  if (state.textEdit) { finishTextEdit(); if (state.tool === 'text') return; }
  const screen = screenAt(event);
  state.screenPointer = screen;
  const panning = event.button === 1 || (event.button === 0 && (state.spaceHeld || state.tool === 'hand'));
  let gesture = null;
  if (panning) gesture = panGesture(event);
  else if (event.button !== 0) return;
  else if (nearSplit(screen)) gesture = splitGesture();
  else {
    const waiting = { pointerId: event.pointerId, waiting: true };
    state.gesture = waiting;
    viewport.setPointerCapture?.(event.pointerId);
    if (!PAN_TOOLS.has(state.tool)) await settleAdjustments();
    if (state.gesture !== waiting) return;
    state.gesture = null;
    gesture = startTool(pictureAt(event), event);
  }
  if (!gesture) { refresh(); return; }
  gesture.pointerId = event.pointerId;
  state.gesture = gesture;
  try { viewport.setPointerCapture(event.pointerId); } catch {}
  event.preventDefault?.();
  updateCursor();
  queueRender();
}
function onPointerMove(event) {
  if (!state.doc) return;
  if (touches.has(event.pointerId)) touches.set(event.pointerId, screenAt(event));
  state.screenPointer = screenAt(event);
  state.pointer = pictureAt(event);
  showPoint();
  const gesture = state.gesture;
  if (gesture && gesture.pinch) gesture.move();
  else if (gesture && gesture.pointerId === event.pointerId && !gesture.waiting) {
    const events = gesture.coalesced && event.getCoalescedEvents ? event.getCoalescedEvents() : [];
    for (const each of events.length ? events : [event]) gesture.move(pictureAt(each), each);
  } else if (!gesture) hoverCursor(event);
  queueRender();
}
function onPointerUp(event) {
  touches.delete(event.pointerId);
  const gesture = state.gesture;
  if (!gesture) return;
  if (gesture.pinch) { if (touches.size < 2) { state.gesture = null; updateCursor(); } return; }
  if (gesture.pointerId !== event.pointerId) return;
  state.gesture = null;
  if (!gesture.waiting) gesture.end(pictureAt(event), event);
  updateCursor();
  refresh();
  queueRender();
}
function cancelGesture() {
  const gesture = state.gesture;
  if (!gesture) return false;
  state.gesture = null;
  if (gesture.cancel) gesture.cancel();
  updateCursor();
  refresh();
  queueRender();
  return true;
}
function hoverCursor(event) {
  updateCursor();
  if (state.spaceHeld) return;
  const screen = screenAt(event);
  if (nearSplit(screen)) { viewport.style.cursor = 'ew-resize'; return; }
  if (state.tool === 'crop' && state.crop.box) {
    const handle = cropHandleAt(screen);
    viewport.style.cursor = handle ? CROP_CURSORS[handle] : inCropBox(pictureAt(event)) ? 'move' : 'crosshair';
  } else if (state.tool === 'zoom' && event.altKey) viewport.style.cursor = 'zoom-out';
}
function showPoint() {
  const point = state.pointer, doc = state.doc;
  const inside = point && doc && point.x >= 0 && point.y >= 0 && point.x < doc.width && point.y < doc.height;
  elements.statusPoint.textContent = inside ? translate('photoStatusPoint', { x: Math.floor(point.x), y: Math.floor(point.y) }) : '';
}
function onWheel(event) {
  if (!state.doc) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) {
    const delta = event.deltaY * (event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1);
    setZoom(state.view.zoom * Math.exp(-delta * 0.002), screenAt(event));
    return;
  }
  const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? viewportSize().height : 1;
  let dx = event.deltaX * scale, dy = event.deltaY * scale;
  if (event.shiftKey && !dx) { dx = dy; dy = 0; }
  panBy(-dx, -dy);
}
viewport.addEventListener('pointerdown', onPointerDown);
// (the press focuses the viewport itself: the browser's own focusing, after it, would take the focus from a text just started)
viewport.addEventListener('mousedown', (event) => { if (event.target !== elements.textInput) event.preventDefault(); });
viewport.addEventListener('pointermove', onPointerMove);
viewport.addEventListener('pointerup', onPointerUp);
viewport.addEventListener('pointercancel', (event) => { touches.delete(event.pointerId); if (state.gesture && (state.gesture.pinch || state.gesture.pointerId === event.pointerId)) cancelGesture(); });
viewport.addEventListener('pointerleave', () => {
  if (state.gesture) return;
  state.pointer = null;
  state.screenPointer = null;
  showPoint();
  queueRender();
});
viewport.addEventListener('wheel', onWheel, { passive: false });
viewport.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
viewport.addEventListener('dblclick', (event) => {
  if (!state.doc || !['move', 'text'].includes(state.tool)) return;
  const hit = vectorAt(pictureAt(event), ['text']);
  if (!hit) return;
  if (state.tool !== 'text') chooseTool('text');
  startTextEdit(state.doc.layers.find((layer) => layer.id === hit.id), true);
});

// ------------------------------------------------------------------------------------------------------- keys
const TOOL_OF_KEY = Object.fromEntries(Object.entries(TOOL_KEYS).filter(([, key]) => key.length === 1).map(([tool, key]) => [key.toLowerCase(), tool]));
const ownsSpace = (target) => target instanceof Element && !!target.closest('button, [role="radio"], [role="tab"], summary, a, input, select, textarea, [role="checkbox"]');
function onKeyDown(event) {
  if (!state.doc || elements.editor.hidden || (elements.shortcuts.open)) return;
  const control = event.ctrlKey || event.metaKey, key = event.key, lower = key.length === 1 ? key.toLowerCase() : key, code = event.code;
  if (key === 'Escape' && cancelGesture()) { event.preventDefault(); return; }
  if (control && lower === 's') { event.preventDefault(); savePicture(); return; }
  if (isTyping(event.target)) return;
  const run = (action) => { event.preventDefault(); action(); };
  if (control) {
    if (lower === 'z') return run(event.shiftKey ? redo : undo);
    if (lower === 'y') return run(redo);
    if (key === '0') return run(fit);
    if (key === '1') return run(() => setZoom(1));
    if (key === '=' || key === '+') return run(() => setZoom(steppedZoom(state.view.zoom, 1)));
    if (key === '-' || key === '_') return run(() => setZoom(steppedZoom(state.view.zoom, -1)));
    if (lower === 'a') return run(selectAll);
    if (lower === 'd') return run(deselect);
    if (lower === 'r') return run(toggleRulers);
    if (lower === 'o') return run(() => elements.fileInput.click());
    if (lower === 'j') return run(duplicateLayer);
    if (lower === 'e') return run(mergeLayerDown);
    if (lower === 'n' && event.shiftKey) return run(addLayer);
    if (lower === 'c' && event.shiftKey) return run(copyPicture);
    if (code === 'BracketRight') return run(() => (event.shiftKey ? rotate(true) : orderLayer(1)));
    if (code === 'BracketLeft') return run(() => (event.shiftKey ? rotate(false) : orderLayer(-1)));
    return;
  }
  if (event.altKey) return;
  if (key === ' ' && !ownsSpace(event.target)) {
    event.preventDefault();
    if (!state.spaceHeld) { state.spaceHeld = true; updateCursor(); queueRender(); }
    return;
  }
  if (key === '\\' || code === 'Backslash') {
    event.preventDefault();
    if (!state.compare.holding) { state.compare.holding = true; refresh(); queueRender(); }
    return;
  }
  if (key === '?') return run(openShortcuts);
  if (lower === 'g' && event.shiftKey) return run(() => chooseTool('gradient'));
  if (!event.shiftKey && TOOL_OF_KEY[lower]) return run(() => chooseTool(TOOL_OF_KEY[lower]));
  if (lower === 'x') return run(swapColours);
  if (lower === 'd') return run(resetColours);
  if ((key === '[' || key === ']') && ['brush', 'eraser', 'clone'].includes(state.tool)) {
    return run(() => {
      const settings = state[state.tool], step = Math.max(1, Math.round(settings.size * 0.1));
      settings.size = clamp(settings.size + (key === ']' ? step : -step), 1, 500);
      refresh();
      queueRender();
    });
  }
  if (key === 'Delete' || key === 'Backspace') {
    if (state.doc.selection) return run(clearSelection);
    if (isVector(activeLayer()) && state.tool === 'move') return run(() => deleteLayer());
    return;
  }
  if (key === 'Enter' && state.tool === 'crop' && (event.target === viewport || event.target === document.body)) return run(applyCrop);
  if (key === 'Escape') {
    if (state.tool === 'crop') return run(resetCropBox);
    if (state.doc.selection) return run(deselect);
    return;
  }
  if (key.startsWith('Arrow') && event.target === viewport) {
    const step = event.shiftKey ? 10 : 1;
    const dx = key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0, dy = key === 'ArrowDown' ? step : key === 'ArrowUp' ? -step : 0;
    if (state.tool === 'move') return run(() => nudgeLayer(dx, dy));
    return run(() => panBy(-dx * 4, -dy * 4));
  }
}
function onKeyUp(event) {
  if (event.key === ' ' && state.spaceHeld) { state.spaceHeld = false; updateCursor(); queueRender(); }
  if ((event.key === '\\' || event.code === 'Backslash') && state.compare.holding) { state.compare.holding = false; refresh(); queueRender(); }
}
document.addEventListener('keydown', onKeyDown);
document.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', () => {
  state.spaceHeld = false;
  state.compare.holding = false;
  updateCursor();
  refresh();
  queueRender();
});

// ------------------------------------------------------------------------------------------------------- shortcuts
const SHORTCUTS = [
  { label: 'photoOpen', keys: 'Ctrl+O' }, { label: 'photoPasteLayer', keys: 'Ctrl+V' }, { label: 'undo', keys: 'Ctrl+Z' }, { label: 'photoRedo', keys: 'Ctrl+Y · Ctrl+Shift+Z' },
  { label: 'photoDownload', keys: 'Ctrl+S' }, { label: 'photoCopy', keys: 'Ctrl+Shift+C' }, { label: 'studioZoomFit', keys: 'Ctrl+0' }, { label: 'photoZoomActual', keys: 'Ctrl+1' },
  { label: 'photoZoomIn', keys: 'Ctrl+= · Ctrl+Wheel' }, { label: 'studioZoomOut', keys: 'Ctrl+-' }, { label: 'photoPan', keys: 'Space' }, { label: 'photoCompareHold', keys: '\\' },
  { label: 'photoRulers', keys: 'Ctrl+R' }, { label: 'photoSelectAll', keys: 'Ctrl+A' }, { label: 'photoDeselect', keys: 'Ctrl+D · Esc' }, { label: 'photoClearSelection', keys: 'Delete' },
  { label: 'photoNudge', keys: '← ↑ → ↓' }, { label: 'photoBrushSize', keys: '[ ]' }, { label: 'photoStraightLine', keys: 'Shift' }, { label: 'photoCloneSource', keys: 'Alt' },
  { label: 'photoSwapColours', keys: 'X' }, { label: 'photoResetColours', keys: 'D' }, { label: 'photoShortcutCropApply', keys: 'Enter' }, { label: 'photoLayerAdd', keys: 'Ctrl+Shift+N' },
  { label: 'photoLayerDuplicate', keys: 'Ctrl+J' }, { label: 'photoLayerMerge', keys: 'Ctrl+E' }, { label: 'photoLayerUp', keys: 'Ctrl+]' }, { label: 'photoLayerDown', keys: 'Ctrl+[' },
  { label: 'studioRotateLeft', keys: 'Ctrl+Shift+[' }, { label: 'studioRotateRight', keys: 'Ctrl+Shift+]' }, { label: 'photoShortcuts', keys: '?' },
];
let shortcutsBuilt = false, shortcutsDrag = null;
function openShortcuts() {
  const dialog = elements.shortcuts;
  if (!shortcutsBuilt) {
    shortcutsBuilt = true;
    elements.shortcutsClose.prepend(icon('close'));
    elements.shortcutsClose.addEventListener('click', () => dialog.close());
    // Its box moves by its header or its grip (utils/draggable.js), where it was put kept.
    const draggable = globalThis.__tabazingDraggable;
    const gripStyle = Object.assign(document.createElement('style'), { textContent: draggable.STYLE });
    gripStyle.dataset.testid = 'photo-grip-style';
    document.head.append(gripStyle);
    const grip = draggable.grip('photo-shortcuts-grip', { label: translate('popupMove'), tip: translate('popupMoveTip') });
    const head = dialog.querySelector('[data-testid="photo-shortcuts-head"]');
    head.prepend(grip);
    shortcutsDrag = draggable.makeDraggable(dialog, { handle: head, grip, kind: 'photo-shortcuts' });
    const column = (title, rows) => {
      const group = makeElement('section', 'shortcuts-group', '', 'photo-shortcuts-group');
      const list = makeElement('dl', 'shortcuts-rows', '', 'photo-shortcuts-rows');
      for (const [label, keys] of rows) {
        const item = makeElement('div', 'shortcut', '', 'photo-shortcut');
        const term = makeElement('dt', '', label, 'photo-shortcut-name');
        const value = makeElement('dd', '', '', 'photo-shortcut-keys');
        value.dir = 'ltr';
        keys.split(' · ').forEach((combination, index) => {
          if (index) value.append(' ');
          value.append(makeElement('kbd', '', combination, 'photo-shortcut-key'));
        });
        item.append(term, value);
        list.append(item);
      }
      group.append(makeElement('h3', 'shortcuts-title', title, 'photo-shortcuts-group-title'), list);
      return group;
    };
    elements.shortcutsList.append(
      column(translate('studioTools'), TOOLS.map((tool) => [toolName(tool), TOOL_KEYS[tool]])),
      column(translate('photoShortcutsGeneral'), SHORTCUTS.map(({ label, keys }) => [translate(label), keys])),
    );
  }
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  shortcutsDrag.apply();
}

// ------------------------------------------------------------------------------------------------------- the status
/** Every control shows the state again. */
function refresh() {
  for (const sync of syncs) sync();
  for (const sync of optionSyncs) sync();
  refreshStatus();
}
function refreshStatus() {
  refreshZoom();
  const doc = state.doc;
  elements.statusMemory.textContent = doc ? translate('photoStatusMemory', { size: bytes(history.bytes) }) : '';
  elements.statusMemory.title = doc ? translate('photoHistoryMemory', { used: bytes(history.bytes), budget: bytes(historyBudget()) }) : '';
  elements.fileName.hidden = elements.fileFacts.hidden = !doc;
  elements.fileName.textContent = doc ? state.name : '';
  elements.fileName.title = elements.fileName.textContent;
  elements.fileFacts.textContent = doc ? translate('photoFacts', { width: doc.width, height: doc.height, count: doc.layers.length }) : '';
  document.title = doc ? translate('photoDocumentTitle', { name: state.name }) : translate('photoTitle');
  const comparing = !!doc && (state.compare.holding || state.compare.split);
  elements.compareLabel.hidden = !comparing;
  elements.compareLabel.textContent = state.compare.holding ? translate('photoBefore') : comparing ? translate('photoBeforeAfter') : '';
}

// ------------------------------------------------------------------------------------------------------- opening
/** A picture file decoded: { source (drawable), width, height } (SVG and icons through an <img>: blob: can't show here). */
async function decode(blob) {
  if (!/svg|icon/i.test(blob.type) && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {}
  }
  const picture = await readPicture(await dataUrlOf(blob));
  return { source: picture.image, width: picture.width, height: picture.height };
}
const extensionOf = (name) => (/\.([a-z0-9]{2,5})$/i.exec(name || '') || [])[1]?.toLowerCase() || '';
const withoutExtension = (name) => String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').trim() || 'image';

/** Opens a picture (a file, a drop, a link, another page's): the picture worked on, or (`asLayer`) a new layer of it. */
async function openBlob(blob, fileName = '', { asLayer = false, extension = '' } = {}) {
  if (!(blob instanceof Blob) || !blob.size) return failOpen(translate('photoUnreadable'));
  if (blob.size > OPEN_BYTES_MAX) return failOpen(translate('photoTooLarge'));
  if (state.opening) return false;
  state.opening = true;
  if (!state.doc) startStatus(translate('photoOpening'));
  try {
    const type = blob.type || TYPES_OF_EXTENSIONS[extension || extensionOf(fileName)] || '';
    const typed = type && type !== blob.type ? new Blob([blob], { type }) : blob;
    let decoded;
    try { decoded = await decode(typed); } catch { return failOpen(translate('photoUnreadable')); }
    let { width, height } = decoded;
    const scale = Math.min(1, Math.sqrt(OPEN_PIXELS_MAX / (width * height)), 16384 / Math.max(width, height));
    if (scale < 1) {
      width = Math.max(1, Math.floor(width * scale));
      height = Math.max(1, Math.floor(height * scale));
    }
    if (asLayer && state.doc) return await pasteLayer(decoded, width, height, withoutExtension(fileName));
    const canvas = createCanvas(width, height), context = context2d(canvas);
    context.imageSmoothingQuality = 'high';
    context.drawImage(decoded.source, 0, 0, width, height);
    decoded.source.close?.();
    const layer = rasterLayer(canvas, translate('photoLayerBackground'));
    startDocument(withoutExtension(fileName), { width, height, layers: [layer], activeId: layer.id, selection: null }, type);
    if (scale < 1) say(translate('photoScaledDown', { width, height }));
    return true;
  } finally {
    state.opening = false;
  }
}
/** A picture worked on from now on (`doc`), with a new history. */
function startDocument(name, doc, type = '') {
  finishTextEdit();
  cancelGesture();
  state.name = name;
  state.adjustments = neutralAdjustments();
  state.filter = 'original';
  state.straighten = 0;
  state.compare = { split: false, at: 0.5, holding: false };
  state.export = { ...state.export, name: '', estimate: null };
  const format = Object.entries(TYPES_OF_EXTENSIONS).find(([, each]) => each === type)?.[0];
  const formatOpened = format === 'jpg' ? 'jpeg' : format;
  if (EXPORT_FORMATS.includes(formatOpened) && (state.writable.has(formatOpened) || ['ico', 'svg'].includes(formatOpened))) state.export.format = formatOpened;
  live.clear();
  beforeCanvas = null;
  history.reset('open', doc, addedBytes(doc.layers));
  showEditor();
  state.doc = null;
  setDoc(doc, { keepView: false });
  fit();
  viewport.focus({ preventScroll: true });
  scheduleAutosave();
}
/** A picture pasted or dropped on the one open: a new layer, in the middle. */
async function pasteLayer(decoded, width, height, name) {
  await settleAdjustments();
  const doc = state.doc, canvas = createCanvas(doc.width, doc.height), context = context2d(canvas);
  context.imageSmoothingQuality = 'high';
  context.drawImage(decoded.source, Math.round((doc.width - width) / 2), Math.round((doc.height - height) / 2), width, height);
  decoded.source.close?.();
  const layer = rasterLayer(canvas, name);
  commit('paste', insertAbove(doc, layer));
  say(translate('photoPasted'));
  return true;
}
function failOpen(message) {
  if (state.doc) say(message, true); else startStatus(message, true);
  return false;
}
async function openUrl(address) {
  const url = String(address || '').trim();
  if (/^data:image\//i.test(url)) {
    const blob = dataUrlBlob(url);
    return blob ? openBlob(blob, 'image') : failOpen(translate('photoUnreadable'));
  }
  if (!/^https?:\/\//i.test(url)) return failOpen(translate('photoBadUrl'));
  if (!state.doc) startStatus(translate('photoOpening'));
  try {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) return failOpen(translate('photoUnreadable'));
    const length = Number(response.headers.get('content-length'));
    if (length > OPEN_BYTES_MAX) return failOpen(translate('photoTooLarge'));
    const parts = pictureName(response.url || url);
    return openBlob(await response.blob(), parts.extension ? `${parts.name}.${parts.extension}` : parts.name, { asLayer: !!state.doc });
  } catch {
    return failOpen(translate('photoUnreadable'));
  }
}
function showEditor() {
  if (!elements.editor.hidden) return;
  elements.start.hidden = true;
  elements.editor.hidden = false;
  elements.actions.hidden = false;
  buildUi();
}

// Where pictures come from: the button, a drop, the clipboard, a link.
elements.fileInput.addEventListener('change', () => {
  const [file] = elements.fileInput.files;
  elements.fileInput.value = '';
  if (file) openBlob(file, file.name, { asLayer: false });
});
elements.open.addEventListener('click', () => elements.fileInput.click());
elements.choose.addEventListener('click', () => elements.fileInput.click());
elements.urlForm.addEventListener('submit', (event) => {
  event.preventDefault();
  openUrl(elements.url.value);
});
const carriesPicture = (event) => [...(event.dataTransfer?.types || [])].some((type) => type === 'Files' || type === 'text/uri-list');
let dragDepth = 0;
document.addEventListener('dragenter', (event) => {
  if (!carriesPicture(event)) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
document.addEventListener('dragover', (event) => {
  if (!carriesPicture(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', (event) => {
  if (!carriesPicture(event)) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const file = [...(event.dataTransfer.files || [])].find((each) => /^image\//.test(each.type) || /\.(svg|ico)$/i.test(each.name));
  if (file) { openBlob(file, file.name, { asLayer: !!state.doc }); return; }
  const link = (event.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).find((line) => line && !line.startsWith('#'));
  if (link) openUrl(link);
});
document.addEventListener('paste', (event) => {
  if (isTyping(event.target)) return;
  const item = [...(event.clipboardData?.items || [])].find((each) => each.kind === 'file' && /^image\//.test(each.type));
  const file = item && item.getAsFile();
  if (file) {
    event.preventDefault();
    openBlob(file, file.name && file.name !== 'image.png' ? file.name : translate('photoPastedName'), { asLayer: !!state.doc });
    return;
  }
  const text = (event.clipboardData?.getData('text/plain') || '').trim();
  if (/^(https?:\/\/|data:image\/)\S+$/i.test(text)) { event.preventDefault(); openUrl(text); }
});

// ------------------------------------------------------------------------------------------------------- keeping the work
let autosaveTimer = 0, autosaving = null;
const encodedLayers = new WeakMap(); // canvas -> its PNG (a canvas never changes once in the history)
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosave, AUTOSAVE_DELAY_MILLISECONDS);
}
const encodePng = (canvas) => {
  if (!encodedLayers.has(canvas)) encodedLayers.set(canvas, new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), 'image/png')));
  return encodedLayers.get(canvas);
};
async function autosave() {
  clearTimeout(autosaveTimer);
  const doc = state.doc;
  if (!doc) return;
  if (autosaving) { await autosaving; if (state.doc !== doc) return; }
  autosaving = (async () => {
    try {
      const kept = await keptLayers(doc.layers, encodePng);
      const saved = await saveSession({ name: state.name, width: doc.width, height: doc.height, activeLayerId: doc.activeId, layers: kept.layers }, kept.bytes);
      if (!saved && !state.saved.tooLarge) say(translate('photoAutosaveTooLarge'), true);
      state.saved = { state: saved ? 'saved' : 'off', tooLarge: !saved };
    } catch (error) {
      // (what was kept before stays: a write refused changes nothing; said once until one works again)
      if (!state.saved.failed) say(translate(isQuotaError(error) ? 'storageFull' : 'photoAutosaveFailed'), true);
      state.saved = { ...state.saved, state: 'off', failed: true };
    }
  })();
  await autosaving;
  autosaving = null;
}
window.addEventListener('pagehide', () => { if (autosaveTimer && state.doc) autosave(); });

/** The work kept from last time, offered on the start page. */
async function offerRestore() {
  const session = await loadSession();
  if (!session || state.doc) return;
  const time = new Intl.DateTimeFormat(uiLang(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(session.savedAt || Date.now()));
  elements.restoreText.textContent = translate('photoRestoreText', { name: session.name || 'image', width: session.width, height: session.height, time });
  elements.restore.hidden = false;
  elements.restoreYes.onclick = () => restoreSession(session);
  elements.restoreNo.onclick = () => { elements.restore.hidden = true; clearSession(); elements.choose.focus(); };
}
async function restoreSession(session) {
  elements.restore.hidden = true;
  startStatus(translate('photoOpening'));
  try {
    const layers = [];
    for (const kept of session.layers) {
      if (kept.kind !== 'raster') { layers.push({ ...kept }); continue; }
      const decoded = await decode(kept.blob);
      const canvas = createCanvas(decoded.width, decoded.height);
      context2d(canvas).drawImage(decoded.source, 0, 0);
      decoded.source.close?.();
      const { blob, ...rest } = kept;
      layers.push({ ...rest, canvas });
      encodedLayers.set(canvas, Promise.resolve(blob));
    }
    const activeId = layers.some((layer) => layer.id === session.activeLayerId) ? session.activeLayerId : layers[layers.length - 1].id;
    startDocument(session.name || 'image', { width: session.width, height: session.height, layers, activeId, selection: null });
    startStatus('');
  } catch {
    failOpen(translate('photoUnreadable'));
  }
}

// ------------------------------------------------------------------------------------------------------- the page
let built = false;
function buildUi() {
  if (built) return;
  built = true;
  buildActions();
  buildToolbox();
  const upper = buildTabs(elements.upperTabs, elements.upperBody, UPPER_PANELS, 'upper');
  const lower = buildTabs(elements.lowerTabs, elements.lowerBody, LOWER_PANELS, 'lower');
  buildAdjustPanel(upper.adjust);
  buildFiltersPanel(upper.filters);
  buildImagePanel(upper.image);
  buildExportPanel(upper.export);
  buildLayersPanel(lower.layers);
  buildHistoryPanel(lower.history);
  buildOptions();
  updateCursor();
}

/** The picture another page sent: ?file=<key> (Image tools, kept in IndexedDB) or ?pending=<key> (the background's). */
async function openSent() {
  const query = new URLSearchParams(location.search);
  const fileKey = query.get('file'), pendingKey = query.get('pending');
  if (!fileKey && !pendingKey) return false;
  window.history.replaceState(null, '', location.pathname);
  startStatus(translate('photoOpening'));
  let file = null;
  if (fileKey) file = await getFile(fileKey);
  else {
    const answer = await chrome.runtime.sendMessage({ type: MESSAGE.PHOTO_EDITOR, action: 'take', key: pendingKey }).catch(() => null);
    if (!answer || !answer.ok) return failOpen(translate(OPEN_PROBLEM_LABELS[answer && answer.reason] || 'photoGone'));
    file = await getFile(answer.file);
  }
  if (!file) return failOpen(translate('photoGone'));
  return openBlob(file.blob, file.extension ? `${file.name}.${file.extension}` : file.name, { extension: file.extension });
}

document.querySelector('.logo').append(icon('logo', 20));
document.querySelector('.local').prepend(icon('lock', 14));
elements.open.prepend(icon('open'));
elements.open.title = withShortcut(translate('photoOpen'), 'Ctrl+O');
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(() => {
    if (!state.doc) return;
    if (state.fitted) fit(); else queueRender();
    if (state.textEdit) placeTextInput();
  }).observe(elements.viewport);
}
state.writable = new Set(await writableFormats().catch(() => ['png']));
const opened = await openSent().catch(() => failOpen(translate('photoUnreadable')));
if (!opened && !state.doc) await offerRestore();

export { state, history, openBlob, openUrl, commit, undo, redo, chooseTool, applyCrop, rotate, savePicture, refresh, autosave };
