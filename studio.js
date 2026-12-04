// The Media studio (markup/studio.html): one video or sound file edited and exported, all on this computer. A big preview
// (drawn from a hidden <video>, turned, flipped and cropped as the export will be), a timeline with the file's frames and
// its sound's waveform (utils/convert.js openMedia: decoded only where it shows, kept), the cut's start and end dragged
// there or typed, and the tools beside it: compress to a size, crop and resize, speed and direction, sound. The export
// (utils/studio-edit.js exportEdit → utils/convert.js editMedia) runs as a job in the download manager (download.js), which
// saves the file and tells this page how far it has got (utils/studio-handoff.js). The file comes from the download manager,
// the switcher's media downloader (through it), or is dropped or chosen here.
import { DOWNLOAD_PAGE } from './utils/constants.js';
import { localizePage, loadLang, uiLang, isRtl } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { formatBytes, safeFileName } from './utils/media-files.js';
import { formatTime, parseTime } from './utils/studio-time.js';
import { ASPECT_PRESETS, HANDLES, rotatedSize, fitCrop, clampCrop, moveCrop, resizeCrop, snapToCentre, isWholeFrame, lockedSide, evenCrop } from './utils/studio-geometry.js';
import { SIZE_PRESETS } from './utils/studio-size.js';
import { LOUDNESS_TARGETS } from './utils/loudness.js';
import {
  STUDIO_FORMATS, SPEEDS, QUALITIES, REVERSE_LIMIT, defaultEdit, outputKind, formatOf, compressTarget, cutOf, fastCutPossible, canReverse, exportEdit,
  exportEstimate, pictureOf,
} from './utils/studio-edit.js';
import { probeMedia, keyFrameBefore, encodableCodecs, openMedia } from './utils/convert.js';
import { getFile, putFile, studioChannel, exportJob } from './utils/studio-handoff.js';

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

const STRIP_HEIGHT = 56;           // the timeline's pictures, in CSS pixels
const RULER_HEIGHT = 18;
const WAVE_HEIGHT = 14;            // the sound under a video's pictures
const WAVEFORM_BUCKETS = 4000;
const THUMBNAILS_KEPT = 600;
const ZOOM_MAX = 256;
const SNAP_PIXELS = 8;
const SHUTTLE_RATES = [1, 2, 4, 8];
const CODEC_NAMES = { avc: 'H.264', hevc: 'H.265', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', aac: 'AAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3' };
const codecName = (codec) => CODEC_NAMES[codec] || (String(codec || '').startsWith('pcm') ? 'PCM' : String(codec || '').toUpperCase());
const TOOL_LABELS = { cut: 'studioToolCut', compress: 'studioToolCompress', crop: 'studioToolCrop', motion: 'studioToolMotion', sound: 'studioToolSound' };
const SIZE_LABELS = { discord: 'studioSizeDiscord', whatsapp: 'studioSizeWhatsapp', email: 'studioSizeEmail' };
const ASPECT_LABELS = { free: 'studioAspectFree', '9:16': 'studioAspectVertical', '1:1': 'studioAspectSquare', '4:5': 'studioAspectPortrait' };
const LOUDNESS_LABELS = { streaming: 'studioLoudnessStreaming', podcast: 'studioLoudnessPodcast', broadcast: 'studioLoudnessBroadcast', peak: 'studioLoudnessPeak' };
const QUALITY_LABELS = { 'very-low': 'studioQualityVeryLow', low: 'studioQualityLow', medium: 'studioQualityMedium', high: 'studioQualityHigh', 'very-high': 'studioQualityVeryHigh' };
const ICON_PATHS = {
  logo: 'M2.5 4h11v8h-11zM5 4v8M11 4v8M7.2 6.4v3.2L9.6 8z',
  open: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11zM8 7.5v3.5M6.3 9.3 8 7.5l1.7 1.8',
  lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.6a2 2 0 0 1 4 0v1.9',
  play: 'M5 3.2v9.6L12.8 8z', pause: 'M5.5 3.5v9M10.5 3.5v9',
  back: 'M11.5 3.5 6 8l5.5 4.5M4.5 3.5v9', forward: 'M4.5 3.5 10 8l-5.5 4.5M11.5 3.5v9',
  setIn: 'M5 2.5v11M5 4h5.5M5 12h5.5', setOut: 'M11 2.5v11M11 4H5.5M11 12H5.5',
  loop: 'M3 7V6a2 2 0 0 1 2-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14l-2-2 2-2',
  zoomIn: 'M7 2.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4zM10 10l3.5 3.5M5.2 7h3.6M7 5.2v3.6', zoomOut: 'M7 2.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4zM10 10l3.5 3.5M5.2 7h3.6',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  compress: 'M8 1.8v4.4M5.8 4 8 6.2 10.2 4M8 14.2V9.8M5.8 12 8 9.8l2.2 2.2M2.5 8h11',
  crop: 'M4.5 1.8v9.7h9.7M1.8 4.5h9.7v9.7',
  motion: 'M2 8h7M6.5 5 9.5 8l-3 3M11 4.5v7M13.5 4.5v7',
  sound: 'M2.5 6h2.5l3.5-3v10L5 10H2.5zM11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.6a6 6 0 0 1 0 8.8',
  export: 'M8 10.5v-8M4.8 5.7 8 2.5l3.2 3.2M3 12.5v1h10v-1',
  chevron: 'M6 4l4 4-4 4', reset: 'M3.2 8a4.8 4.8 0 1 0 1.5-3.5M3 2.5v3h3',
  rotateLeft: 'M3.5 6.5a5 5 0 1 1 1 5.2M3.5 2.8v3.7h3.7', rotateRight: 'M12.5 6.5a5 5 0 1 0-1 5.2M12.5 2.8v3.7H8.8',
  flipHorizontal: 'M8 2v12M6 4.5 2.5 11.5H6zM10 4.5l3.5 7H10z', flipVertical: 'M2 8h12M4.5 6 11.5 2.5V6zM4.5 10l7 3.5V10z',
  check: 'M3 8.5l3 3 7-7', warning: 'M8 2 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1', downloads: 'M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10',
};

const $ = (id) => document.getElementById(id);
const elements = {
  start: $('start'), drop: $('drop'), choose: $('choose'), open: $('open'), fileInput: $('file-input'), pick: $('pick'), status: $('load-status'), features: $('features'),
  editor: $('editor'), fileName: $('file-name'), fileFacts: $('file-facts'),
  stage: $('stage'), frame: $('frame'), preview: $('preview'), crop: $('crop'), stageNote: $('stage-note'), video: $('video'),
  play: $('play'), back: $('step-back'), forward: $('step-forward'), setIn: $('set-in'), setOut: $('set-out'), loop: $('loop'), clock: $('clock'),
  zoomIn: $('zoom-in'), zoomOut: $('zoom-out'), zoomFit: $('zoom-fit'),
  track: $('track'), strip: $('strip'), selection: $('selection'), shadeBefore: $('shade-before'), shadeAfter: $('shade-after'),
  handleIn: $('handle-in'), handleOut: $('handle-out'), playhead: $('playhead'), scroll: $('scroll'), scrollThumb: $('scroll-thumb'),
  startField: $('cut-start'), endField: $('cut-end'), length: $('cut-length'), cutChoice: $('cut-choice'), cutNote: $('cut-note'), cutReset: $('cut-reset'),
  tools: $('tools'),
};

const state = {
  file: null, name: '', key: '', source: null, reader: null, url: '',
  edit: defaultEdit(), view: { start: 0, span: 1 }, loop: true, keepRatio: true,
  open: new Set(['compress']), thumbnails: new Map(), thumbnailRun: 0, waveform: null, waveformRun: 0,
  keyFrame: null, keyFrameFor: -1, codecs: new Map(), job: null, shuttle: 0, shuttleTimer: 0, loading: 0,
};
const syncs = []; // what redraws each control from the edit (refresh runs them all)

const makeElement = (tag, className, text, testid) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  if (testid) element.dataset.testid = testid;
  return element;
};
function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
// An icon button: its name for screen readers and the tooltip.
function iconButton(testid, iconName, label, run) {
  const button = makeElement('button', 'tool', '', testid);
  button.type = 'button';
  button.append(icon(iconName));
  button.setAttribute('aria-label', label);
  button.title = label;
  if (run) button.addEventListener('click', run);
  return button;
}
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const bytes = (count) => formatBytes(count, uiLang());
const number = (value, digits = 2) => new Intl.NumberFormat(uiLang(), { maximumFractionDigits: digits }).format(value);
const frameStep = () => 1 / ((state.source && state.source.frameRate) || 30);
const duration = () => (state.source ? state.source.duration : 0);
const turned = () => rotatedSize(state.source.width, state.source.height, state.edit.rotate);

// ------------------------------------------------------------------------------------------------------- the toolbar
document.querySelector('.logo').append(icon('logo', 18));
elements.open.prepend(icon('open', 15));
document.querySelector('.local').prepend(icon('lock', 14));
elements.open.addEventListener('click', () => elements.fileInput.click());
elements.choose.addEventListener('click', () => elements.fileInput.click());
elements.fileInput.addEventListener('change', () => {
  const [file] = elements.fileInput.files;
  elements.fileInput.value = '';
  if (file) loadFile(file, nameOf(file.name), '');
});
const nameOf = (fileName) => String(fileName || '').replace(/\.[a-z0-9]{1,5}$/i, '') || 'media';

// A file dropped anywhere on the page.
document.addEventListener('dragover', (event) => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (event) => {
  document.body.classList.remove('dragging');
  const file = [...(event.dataTransfer?.files || [])][0];
  if (!file) return;
  event.preventDefault();
  loadFile(file, nameOf(file.name), '');
});

// The tools named on the start page.
for (const label of Object.values(TOOL_LABELS)) {
  elements.features.append(makeElement('li', 'feature', translate(label), 'studio-feature'));
}

// ------------------------------------------------------------------------------------------------------- the file
async function loadFile(blob, name, key) {
  const loading = ++state.loading;
  elements.status.textContent = translate('studioLoading', { name });
  elements.status.classList.remove('problem');
  let source;
  try {
    source = await probeMedia(blob);
  } catch {
    if (loading !== state.loading) return;
    elements.status.textContent = translate('studioUnreadable', { name });
    elements.status.classList.add('problem');
    if (!state.source) showStart();
    return;
  }
  if (loading !== state.loading) return;
  if (!(source.duration > 0)) source.duration = 0.001;
  stopShuttle();
  state.reader?.dispose();
  if (state.url) URL.revokeObjectURL(state.url);
  Object.assign(state, {
    file: blob, name, key, source, reader: openMedia(blob), url: URL.createObjectURL(blob), edit: { ...defaultEdit(), end: source.duration },
    view: { start: 0, span: source.duration }, thumbnails: new Map(), waveform: null, keyFrame: null, keyFrameFor: -1, job: null,
  });
  elements.status.textContent = '';
  elements.pick.hidden = true;
  document.title = translate('studioPageTitle', { name });
  elements.fileName.textContent = name;
  elements.fileName.title = name;
  elements.fileFacts.textContent = factsOf(source);
  elements.fileName.hidden = elements.fileFacts.hidden = false;
  elements.video.src = state.url;
  elements.video.muted = false;
  elements.stage.classList.toggle('sound-only', !source.hasVideo);
  elements.stageNote.hidden = !(source.hasVideo && source.decodable === false);
  elements.stageNote.textContent = elements.stageNote.hidden ? '' : translate('studioNoPicture');
  elements.start.hidden = true;
  elements.editor.hidden = false;
  buildTools();
  layout();
  refresh();
  loadWaveform();
  thumbnailsSoon();
  elements.play.focus({ preventScroll: true });
}
function showStart() {
  elements.start.hidden = false;
  elements.editor.hidden = true;
}
function factsOf(source) {
  const facts = [];
  // (the size isolated left to right: in a right-to-left page 1280×720 would read 720×1280)
  if (source.hasVideo) facts.push(`\u2066${source.width}×${source.height}\u2069`, codecName(source.videoCodec), translate('studioFrameRate', { rate: number(source.frameRate, 2) }));
  if (source.hasAudio) facts.push(codecName(source.audioCodec));
  facts.push(formatTime(source.duration), bytes(source.size));
  return facts.join(' · ');
}

// ------------------------------------------------------------------------------------------------------- playing
const video = elements.video;
let frameLoop = 0;
function play() {
  if (!state.source) return;
  const { start, end } = cutOf(state.edit, state.source);
  if (video.currentTime < start - 0.01 || video.currentTime >= end - 0.02) video.currentTime = start;
  video.playbackRate = clamp(state.edit.speed, 0.25, 4) * (state.shuttle > 0 ? state.shuttle : 1);
  video.play().catch(() => {});
}
function pause() {
  stopShuttle();
  video.pause();
}
const playing = () => !video.paused && !video.ended;
function togglePlay() { if (playing() || state.shuttleTimer) pause(); else play(); }
video.addEventListener('play', () => { syncPlayButton(); runFrameLoop(); });
video.addEventListener('pause', syncPlayButton);
video.addEventListener('seeked', () => { draw(); syncTime(); });
video.addEventListener('loadeddata', () => { layout(); draw(); });
video.addEventListener('timeupdate', () => { if (!playing()) syncTime(); });
function runFrameLoop() {
  cancelAnimationFrame(frameLoop);
  const tick = () => {
    if (!playing()) return;
    const { start, end } = cutOf(state.edit, state.source);
    if (video.currentTime >= end - 0.005) {
      if (state.loop && !state.shuttle) video.currentTime = start;
      else { video.pause(); video.currentTime = end; }
    }
    draw();
    syncTime();
    followPlayhead();
    frameLoop = requestAnimationFrame(tick);
  };
  frameLoop = requestAnimationFrame(tick);
}
function seek(time) {
  if (!state.source) return;
  video.currentTime = clamp(time, 0, duration());
  syncTime();
  followPlayhead();
}
function step(seconds) {
  pause();
  seek(video.currentTime + seconds);
}

// J / K / L: backwards and forwards ever faster, K stops.
function shuttle(direction) {
  const index = SHUTTLE_RATES.indexOf(Math.abs(state.shuttle));
  const same = Math.sign(state.shuttle) === direction;
  const rate = same ? SHUTTLE_RATES[Math.min(SHUTTLE_RATES.length - 1, index + 1)] : 1;
  stopShuttle();
  state.shuttle = direction * rate;
  if (direction > 0) { play(); return; }
  video.pause();
  state.shuttleTimer = setInterval(() => {
    const next = video.currentTime - 0.08 * rate * state.edit.speed;
    if (next <= 0) { stopShuttle(); seek(0); return; }
    seek(next);
  }, 80);
}
function stopShuttle() {
  clearInterval(state.shuttleTimer);
  state.shuttleTimer = 0;
  state.shuttle = 0;
}

// ------------------------------------------------------------------------------------------------------- the preview
const cropOpen = () => state.open.has('crop') && state.source && state.source.hasVideo;
// The part of the turned frame shown: all of it while cropping, else the crop.
function shownBox() {
  const frame = turned();
  const crop = state.edit.crop;
  if (cropOpen() || !crop || isWholeFrame(crop, frame.width, frame.height)) return { left: 0, top: 0, width: frame.width, height: frame.height };
  return crop;
}
function layout() {
  if (!state.source) return;
  const ratio = state.source.hasVideo ? shownBox().width / shownBox().height : 16 / 6;
  const room = elements.stage.getBoundingClientRect();
  const width = Math.max(1, room.width - 24), height = Math.max(1, room.height - 24);
  const cssWidth = Math.round(Math.min(width, height * ratio)), cssHeight = Math.round(cssWidth / ratio);
  elements.frame.style.width = `${cssWidth}px`;
  elements.frame.style.height = `${cssHeight}px`;
  const scale = window.devicePixelRatio || 1;
  const canvas = elements.preview;
  if (canvas.width !== Math.round(cssWidth * scale) || canvas.height !== Math.round(cssHeight * scale)) {
    canvas.width = Math.round(cssWidth * scale);
    canvas.height = Math.round(cssHeight * scale);
  }
  placeCrop();
  draw();
  drawStrip();
  thumbnailsSoon();
}
function draw() {
  const canvas = elements.preview, source = state.source;
  const context = canvas.getContext && canvas.getContext('2d');
  if (!context || !source) return;
  context.setTransform(1, 0, 0, 1, 0, 0);
  if (!source.hasVideo) { drawSound(context, canvas.width, canvas.height); return; }
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (video.readyState < 2 || !video.videoWidth) return;
  const frame = turned(), box = shownBox(), edit = state.edit;
  const scale = canvas.width / box.width;
  context.setTransform(scale, 0, 0, scale, -box.left * scale, -box.top * scale);
  context.translate(frame.width / 2, frame.height / 2);
  context.scale(edit.flipHorizontal ? -1 : 1, edit.flipVertical ? -1 : 1);
  context.rotate((edit.rotate * Math.PI) / 180);
  try { context.drawImage(video, -source.width / 2, -source.height / 2, source.width, source.height); } catch {}
  context.setTransform(1, 0, 0, 1, 0, 0);
}
// A sound file: its waveform, the cut lit, the playhead.
function drawSound(context, width, height) {
  const styles = getComputedStyle(document.documentElement);
  context.clearRect(0, 0, width, height);
  const peaks = state.waveform;
  const { start, end } = cutOf(state.edit, state.source);
  const total = duration();
  const middle = height / 2;
  const accent = styles.getPropertyValue('--wave').trim() || '#60a5fa';
  const dim = styles.getPropertyValue('--wave-dim').trim() || 'rgba(160,170,190,.35)';
  if (peaks) {
    for (let x = 0; x < width; x++) {
      const from = Math.floor((x / width) * peaks.length), to = Math.max(from + 1, Math.floor(((x + 1) / width) * peaks.length));
      let peak = 0;
      for (let i = from; i < to; i++) if (peaks[i] > peak) peak = peaks[i];
      const time = (x / width) * total;
      context.fillStyle = time >= start && time <= end ? accent : dim;
      const half = Math.max(1, peak * (height * 0.46));
      context.fillRect(x, middle - half, 1, half * 2);
    }
  } else {
    context.fillStyle = dim;
    context.fillRect(0, middle - 1, width, 2);
  }
  context.fillStyle = styles.getPropertyValue('--playhead').trim() || '#fff';
  context.fillRect(Math.round((video.currentTime / total) * width) - 1, 0, 2 * (window.devicePixelRatio || 1), height);
}
if (typeof ResizeObserver === 'function') new ResizeObserver(() => layout()).observe(elements.stage);
window.addEventListener('resize', () => layout());

// ------------------------------------------------------------------------------------------------------- the crop box
const cropBox = () => {
  const frame = turned();
  return state.edit.crop ? clampCrop(state.edit.crop, frame.width, frame.height) : { left: 0, top: 0, width: frame.width, height: frame.height };
};
const cropRatio = () => (ASPECT_PRESETS.find((preset) => preset.id === state.edit.aspect) || ASPECT_PRESETS[0]).ratio;
for (const handle of HANDLES) {
  const element = makeElement('span', `crop-handle ${handle}`, '', `studio-crop-handle-${handle}`);
  element.dataset.handle = handle;
  elements.crop.append(element);
}
for (const guide of ['third-x1', 'third-x2', 'third-y1', 'third-y2', 'centre-x', 'centre-y']) elements.crop.append(makeElement('span', `crop-guide ${guide}`, '', `studio-crop-guide-${guide}`));
function placeCrop() {
  const show = cropOpen();
  elements.crop.hidden = !show;
  if (!show) return;
  const frame = turned(), box = cropBox();
  const scale = elements.frame.getBoundingClientRect().width / frame.width || parseFloat(elements.frame.style.width) / frame.width || 1;
  Object.assign(elements.crop.style, { left: `${box.left * scale}px`, top: `${box.top * scale}px`, width: `${box.width * scale}px`, height: `${box.height * scale}px` });
  const shown = evenCrop(box, frame.width, frame.height);
  elements.crop.setAttribute('aria-valuetext', `${shown.width}×${shown.height}`);
}
function setCrop(box, snapped = { x: false, y: false }) {
  const frame = turned();
  state.edit.crop = isWholeFrame(box, frame.width, frame.height) && !cropRatio() ? null : box;
  elements.crop.classList.toggle('snapped-x', snapped.x);
  elements.crop.classList.toggle('snapped-y', snapped.y);
  refresh();
}
const pixelScale = () => turned().width / (elements.frame.getBoundingClientRect().width || 1);
elements.crop.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  elements.crop.focus({ preventScroll: true });
  const handle = event.target.dataset && event.target.dataset.handle;
  const startBox = cropBox(), startX = event.clientX, startY = event.clientY, scale = pixelScale();
  const frame = turned();
  elements.crop.setPointerCapture?.(event.pointerId);
  const move = (moved) => {
    const dx = (moved.clientX - startX) * scale, dy = (moved.clientY - startY) * scale;
    if (handle) { setCrop(resizeCrop(startBox, handle, dx, dy, frame.width, frame.height, cropRatio())); return; }
    const snapped = snapToCentre(moveCrop(startBox, dx, dy, frame.width, frame.height), frame.width, frame.height, moved.altKey ? 0 : SNAP_PIXELS * scale);
    setCrop(clampCrop(snapped.box, frame.width, frame.height), snapped);
  };
  const up = () => {
    elements.crop.removeEventListener('pointermove', move);
    elements.crop.removeEventListener('pointerup', up);
    elements.crop.removeEventListener('pointercancel', up);
    elements.crop.classList.remove('snapped-x', 'snapped-y');
  };
  elements.crop.addEventListener('pointermove', move);
  elements.crop.addEventListener('pointerup', up);
  elements.crop.addEventListener('pointercancel', up);
});
// Arrows move it (Shift: 10 pixels), Alt+arrows make it larger or smaller.
elements.crop.addEventListener('keydown', (event) => {
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (!arrows[event.key]) return;
  event.preventDefault();
  const [x, y] = arrows[event.key];
  const amount = event.shiftKey ? 10 : 1, frame = turned(), box = cropBox();
  if (event.altKey) setCrop(resizeCrop(box, x ? 'e' : 's', x * amount, y * amount, frame.width, frame.height, cropRatio()));
  else setCrop(moveCrop(box, x * amount, y * amount, frame.width, frame.height));
});

// ------------------------------------------------------------------------------------------------------- the timeline
const trackWidth = () => elements.track.getBoundingClientRect().width || 1;
const xOf = (time) => ((time - state.view.start) / state.view.span) * trackWidth();
const timeAt = (x) => clamp(state.view.start + (x / trackWidth()) * state.view.span, 0, duration());
function setView(start, span) {
  const total = duration();
  const smallest = Math.min(total, Math.max(total / ZOOM_MAX, frameStep() * 10));
  const width = clamp(span, smallest, total);
  state.view = { start: clamp(start, 0, Math.max(0, total - width)), span: width };
  placeTimeline();
  drawStrip();
  thumbnailsSoon();
}
function zoom(factor, around = video.currentTime) {
  const span = state.view.span / factor;
  setView(around - ((around - state.view.start) / state.view.span) * span, span);
}
// While playing, the view follows the playhead.
function followPlayhead() {
  const time = video.currentTime, view = state.view;
  if (time < view.start || time > view.start + view.span) setView(time - view.span * 0.1, view.span);
}
function placeTimeline() {
  if (!state.source) return;
  const { start, end } = cutOf(state.edit, state.source);
  const width = trackWidth();
  const inX = clamp(xOf(start), -2, width + 2), outX = clamp(xOf(end), -2, width + 2);
  elements.handleIn.style.left = `${inX}px`;
  elements.handleOut.style.left = `${outX}px`;
  elements.selection.style.left = `${inX}px`;
  elements.selection.style.width = `${Math.max(0, outX - inX)}px`;
  elements.shadeBefore.style.width = `${Math.max(0, inX)}px`;
  elements.shadeAfter.style.left = `${outX}px`;
  elements.shadeAfter.style.width = `${Math.max(0, width - outX)}px`;
  const total = duration(), zoomed = state.view.span < total - 1e-6;
  elements.scroll.hidden = !zoomed;
  if (zoomed) {
    elements.scrollThumb.style.left = `${(state.view.start / total) * 100}%`;
    elements.scrollThumb.style.width = `${Math.max(2, (state.view.span / total) * 100)}%`;
  }
  elements.zoomFit.disabled = elements.zoomOut.disabled = !zoomed;
  elements.zoomIn.disabled = state.view.span <= Math.max(total / ZOOM_MAX, frameStep() * 10) + 1e-6;
  slider(elements.handleIn, start, 0, end, translate('studioStart'));
  slider(elements.handleOut, end, start, total, translate('studioEnd'));
  placePlayhead();
}
function placePlayhead() {
  const time = video.currentTime || 0;
  const x = xOf(time);
  elements.playhead.hidden = x < -1 || x > trackWidth() + 1;
  elements.playhead.style.left = `${x}px`;
  slider(elements.playhead, time, 0, duration(), translate('studioPlayhead'));
}
function slider(element, value, min, max, label) {
  element.setAttribute('aria-label', label);
  element.setAttribute('aria-valuemin', String(Math.round(min * 1000) / 1000));
  element.setAttribute('aria-valuemax', String(Math.round(max * 1000) / 1000));
  element.setAttribute('aria-valuenow', String(Math.round(value * 1000) / 1000));
  element.setAttribute('aria-valuetext', formatTime(value, duration()));
}

// The strip: a ruler, the frames (or the waveform), the sound under them.
function drawStrip() {
  const canvas = elements.strip, source = state.source;
  const context = canvas.getContext && canvas.getContext('2d');
  if (!context || !source) return;
  const scale = window.devicePixelRatio || 1, width = trackWidth();
  const height = RULER_HEIGHT + STRIP_HEIGHT;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const styles = getComputedStyle(document.documentElement);
  const color = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  // The ruler.
  const perSecond = width / state.view.span;
  const steps = [0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const every = steps.find((each) => each * perSecond >= 84) || 7200;
  context.fillStyle = color('--on-surface-variant', '#888');
  context.font = `10.5px ${getComputedStyle(document.body).fontFamily}`;
  context.textBaseline = 'middle';
  for (let time = Math.ceil(state.view.start / every) * every; time <= state.view.start + state.view.span + 1e-9; time += every) {
    const x = Math.round(xOf(time)) + 0.5;
    context.fillRect(x - 0.5, RULER_HEIGHT - 5, 1, 5);
    const text = formatTime(time, duration());
    context.fillText(every < 1 ? text.slice(0, -2) : text.slice(0, -4), x + 4, RULER_HEIGHT / 2 - 1);
  }
  context.fillStyle = color('--strip', '#151b25');
  context.fillRect(0, RULER_HEIGHT, width, STRIP_HEIGHT);
  if (source.hasVideo && source.decodable !== false) {
    const tile = tileSize();
    const count = Math.ceil(width / tile.width);
    for (let i = 0; i < count; i++) {
      const thumbnail = nearestThumbnail(timeAt((i + 0.5) * tile.width), tile);
      if (thumbnail) context.drawImage(thumbnail, i * tile.width, RULER_HEIGHT, tile.width, STRIP_HEIGHT);
    }
    if (state.waveform && source.hasAudio) drawPeaks(context, width, RULER_HEIGHT + STRIP_HEIGHT - WAVE_HEIGHT, WAVE_HEIGHT, 'rgba(255,255,255,.75)', 'rgba(0,0,0,.45)');
  } else if (state.waveform) drawPeaks(context, width, RULER_HEIGHT, STRIP_HEIGHT, color('--wave', '#60a5fa'), null);
}
function drawPeaks(context, width, top, height, fill, backing) {
  const peaks = state.waveform, total = duration();
  if (backing) { context.fillStyle = backing; context.fillRect(0, top, width, height); }
  context.fillStyle = fill;
  const middle = top + height / 2;
  for (let x = 0; x < width; x++) {
    const from = Math.floor((timeAt(x) / total) * peaks.length), to = Math.max(from + 1, Math.floor((timeAt(x + 1) / total) * peaks.length));
    let peak = 0;
    for (let i = from; i < to && i < peaks.length; i++) if (peaks[i] > peak) peak = peaks[i];
    const half = Math.max(0.5, peak * height * 0.48);
    context.fillRect(x, middle - half, 1, half * 2);
  }
}

// The frames, decoded where the strip shows them, kept for later.
function tileSize() {
  const ratio = state.source.width / state.source.height || 16 / 9;
  return { width: Math.max(24, Math.round(STRIP_HEIGHT * ratio)), height: STRIP_HEIGHT };
}
const thumbnailQuantum = () => Math.max(duration() / 2000, frameStep());
function nearestThumbnail(time, tile) {
  const quantum = thumbnailQuantum(), key = Math.round(time / quantum);
  const reach = Math.min(64, Math.ceil(((tile.width / trackWidth()) * state.view.span) / quantum));
  for (let offset = 0; offset <= reach; offset++) {
    const found = state.thumbnails.get(key + offset) || state.thumbnails.get(key - offset);
    if (found) return found;
  }
  return null;
}
let thumbnailTimer = 0;
function thumbnailsSoon() {
  clearTimeout(thumbnailTimer);
  thumbnailTimer = setTimeout(loadThumbnails, 120);
}
async function loadThumbnails() {
  const source = state.source, reader = state.reader;
  if (!source || !source.hasVideo || source.decodable === false || !reader) return;
  const run = ++state.thumbnailRun;
  const tile = tileSize(), width = trackWidth(), quantum = thumbnailQuantum();
  const wanted = [];
  for (let i = 0; i < Math.ceil(width / tile.width); i++) {
    const key = Math.round(timeAt((i + 0.5) * tile.width) / quantum);
    if (!state.thumbnails.has(key) && !wanted.includes(key)) wanted.push(key);
  }
  if (!wanted.length) return;
  const scale = window.devicePixelRatio || 1;
  let index = 0;
  try {
    for await (const wrapped of reader.frames(wanted.map((key) => key * quantum), { width: Math.round(tile.width * scale), height: Math.round(tile.height * scale) })) {
      if (run !== state.thumbnailRun || reader !== state.reader) return;
      const key = wanted[index++];
      if (wrapped) {
        state.thumbnails.set(key, wrapped.canvas); // (a canvas of its own: the sink keeps no pool)
        if (state.thumbnails.size > THUMBNAILS_KEPT) state.thumbnails.delete(state.thumbnails.keys().next().value);
      }
      drawStripSoon();
    }
  } catch (error) { console.warn('[tabazing] studio thumbnails', error); }
}
let stripFrame = 0;
function drawStripSoon() {
  if (stripFrame) return;
  stripFrame = requestAnimationFrame(() => { stripFrame = 0; drawStrip(); });
}
async function loadWaveform() {
  const source = state.source, reader = state.reader;
  if (!source || !source.hasAudio || !reader) return;
  const run = ++state.waveformRun;
  let last = 0;
  try {
    const peaks = await reader.waveform(WAVEFORM_BUCKETS, {
      onProgress: (fraction, partial) => {
        if (run !== state.waveformRun) throw new DOMException('stale', 'AbortError');
        if (Date.now() - last > 250) { last = Date.now(); state.waveform = partial; drawStripSoon(); if (!source.hasVideo) draw(); }
      },
    });
    if (run !== state.waveformRun) return;
    state.waveform = peaks;
    drawStrip();
    if (!source.hasVideo) draw();
  } catch (error) { if (error && error.name !== 'AbortError') console.warn('[tabazing] studio waveform', error); }
}

// Dragging on the strip moves the playhead (scrubbing); the handles move the cut.
elements.track.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !state.source) return;
  const handle = event.target.closest('.cut-handle');
  const left = elements.track.getBoundingClientRect().left;
  event.preventDefault();
  (handle || elements.playhead).focus({ preventScroll: true });
  elements.track.setPointerCapture?.(event.pointerId);
  const wasPlaying = playing();
  if (!handle) video.pause();
  const move = (moved) => {
    const time = timeAt(moved.clientX - left);
    if (handle === elements.handleIn) setCut(time, null);
    else if (handle === elements.handleOut) setCut(null, time);
    else seek(time);
  };
  move(event);
  const up = () => {
    elements.track.removeEventListener('pointermove', move);
    elements.track.removeEventListener('pointerup', up);
    elements.track.removeEventListener('pointercancel', up);
    if (!handle && wasPlaying) play();
  };
  elements.track.addEventListener('pointermove', move);
  elements.track.addEventListener('pointerup', up);
  elements.track.addEventListener('pointercancel', up);
});
// Ctrl + wheel zooms at the pointer; the wheel moves a zoomed timeline along.
elements.track.addEventListener('wheel', (event) => {
  if (!state.source) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.25 : 0.8, timeAt(event.clientX - elements.track.getBoundingClientRect().left));
  } else if (state.view.span < duration()) {
    event.preventDefault();
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    setView(state.view.start + (delta / trackWidth()) * state.view.span, state.view.span);
  }
}, { passive: false });
elements.scroll.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  const box = elements.scroll.getBoundingClientRect();
  const onThumb = event.target === elements.scrollThumb;
  const grab = onThumb ? event.clientX - elements.scrollThumb.getBoundingClientRect().left : (state.view.span / duration()) * box.width / 2;
  elements.scroll.setPointerCapture?.(event.pointerId);
  const move = (moved) => setView(((moved.clientX - box.left - grab) / box.width) * duration(), state.view.span);
  move(event);
  const up = () => { elements.scroll.removeEventListener('pointermove', move); elements.scroll.removeEventListener('pointerup', up); };
  elements.scroll.addEventListener('pointermove', move);
  elements.scroll.addEventListener('pointerup', up);
});

// The handles and the playhead as sliders: ← / → a frame (Shift: a second), Home / End.
function sliderKeys(element, get, set) {
  element.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const amount = event.shiftKey ? 1 : frameStep();
    const moves = { ArrowLeft: -amount, ArrowDown: -amount, ArrowRight: amount, ArrowUp: amount, PageDown: -10, PageUp: 10 };
    let next = null;
    if (event.key in moves) next = get() + moves[event.key];
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = duration();
    if (next === null) return;
    event.preventDefault();
    set(clamp(next, 0, duration()));
  });
}
sliderKeys(elements.handleIn, () => cutOf(state.edit, state.source).start, (time) => { setCut(time, null); seek(time); });
sliderKeys(elements.handleOut, () => cutOf(state.edit, state.source).end, (time) => { setCut(null, time); seek(time); });
sliderKeys(elements.playhead, () => video.currentTime, (time) => { pause(); seek(time); });

/** The cut's start and end (null: as it is), kept in order and at least a frame long. */
function setCut(start, end) {
  const total = duration(), edit = state.edit;
  const current = cutOf(edit, state.source);
  let from = start === null ? current.start : clamp(start, 0, total);
  let to = end === null ? current.end : clamp(end, 0, total);
  if (start !== null && from > to - frameStep()) from = Math.max(0, to - frameStep());
  if (end !== null && to < from + frameStep()) to = Math.min(total, from + frameStep());
  edit.start = from;
  edit.end = to;
  refresh();
}

// ------------------------------------------------------------------------------------------------------- the controls
elements.play.addEventListener('click', togglePlay);
elements.back.addEventListener('click', () => step(-frameStep()));
elements.forward.addEventListener('click', () => step(frameStep()));
elements.setIn.addEventListener('click', () => setCut(video.currentTime, null));
elements.setOut.addEventListener('click', () => setCut(null, video.currentTime));
elements.loop.addEventListener('click', () => { state.loop = !state.loop; syncPlayButton(); });
elements.zoomIn.addEventListener('click', () => zoom(2));
elements.zoomOut.addEventListener('click', () => zoom(0.5));
elements.zoomFit.addEventListener('click', () => setView(0, duration()));
for (const [button, name] of [[elements.play, 'play'], [elements.back, 'back'], [elements.forward, 'forward'], [elements.setIn, 'setIn'], [elements.setOut, 'setOut'], [elements.loop, 'loop'], [elements.zoomOut, 'zoomOut'], [elements.zoomFit, 'fit'], [elements.zoomIn, 'zoomIn']]) {
  button.prepend(icon(name));
}
function syncPlayButton() {
  const label = translate(playing() ? 'studioPause' : 'studioPlay');
  elements.play.setAttribute('aria-label', label);
  elements.play.title = label;
  elements.play.querySelector('path').setAttribute('d', ICON_PATHS[playing() ? 'pause' : 'play']);
  elements.play.classList.toggle('on', playing());
  elements.loop.setAttribute('aria-pressed', String(state.loop));
}
function syncTime() {
  if (!state.source) return;
  const total = duration();
  elements.clock.textContent = `${formatTime(video.currentTime || 0, total)} / ${formatTime(total)}`;
  placePlayhead();
  if (!state.source.hasVideo) draw();
}

// The cut's fields: typed times, kept in step with the handles.
function timeField(field, get, set) {
  field.addEventListener('change', () => {
    const time = parseTime(field.value);
    const valid = time !== null && time >= 0 && time <= duration() + 1e-6;
    field.setAttribute('aria-invalid', String(!valid));
    field.title = valid ? '' : translate('studioTimeInvalid');
    if (valid) set(time);
    else return;
    field.value = formatTime(get(), duration());
  });
  field.addEventListener('keydown', (event) => { if (event.key === 'Enter') field.dispatchEvent(new Event('change')); });
  syncs.push(() => {
    if (document.activeElement === field) return;
    field.value = formatTime(get(), duration());
    field.setAttribute('aria-invalid', 'false');
    field.title = '';
  });
}
timeField(elements.startField, () => cutOf(state.edit, state.source).start, (time) => setCut(time, null));
timeField(elements.endField, () => cutOf(state.edit, state.source).end, (time) => setCut(null, time));
syncs.push(() => {
  const { start, end } = cutOf(state.edit, state.source);
  elements.length.textContent = formatTime(end - start, duration());
});
const cutChoice = choice('studio-cut-mode', translate('studioCutMode'), () => [
  { value: 'fast', label: translate('studioCutFast'), disabled: !fastCutPossible(state.edit, state.source) },
  { value: 'exact', label: translate('studioCutExact') },
], () => (fastCutPossible(state.edit, state.source) ? state.edit.cut : 'exact'), (value) => change(() => { state.edit.cut = value; }));
elements.cutChoice.append(cutChoice);
elements.cutReset.append(icon('reset', 14));
elements.cutReset.setAttribute('aria-label', translate('studioResetTool', { tool: translate(TOOL_LABELS.cut) }));
elements.cutReset.title = elements.cutReset.getAttribute('aria-label');
elements.cutReset.addEventListener('click', () => change(() => Object.assign(state.edit, { start: 0, end: duration(), cut: 'fast' })));
syncs.push(() => {
  const edit = state.edit, source = state.source, { start, end } = cutOf(edit, source);
  elements.cutReset.disabled = start === 0 && end >= duration() && edit.cut === 'fast';
  let text = '';
  if (!fastCutPossible(edit, source)) text = translate('studioCutForced');
  else if (edit.cut === 'exact') text = source.hasVideo ? translate('studioCutExactNote') : '';
  else if (source.hasVideo && start > 0) {
    keyFrameSoon(start);
    text = state.keyFrameFor === start && state.keyFrame !== null
      ? (start - state.keyFrame > 0.001 ? translate('studioCutFastAt', { time: formatTime(state.keyFrame, duration()), seconds: number(start - state.keyFrame, 2) }) : translate('studioCutFastExactly'))
      : translate('studioCutFastNote');
  } else if (source.hasVideo) text = translate('studioCutFastNote');
  elements.cutNote.textContent = text;
  elements.cutNote.hidden = !text;
});
let keyFrameTimer = 0;
function keyFrameSoon(start) {
  if (state.keyFrameFor === start) return;
  clearTimeout(keyFrameTimer);
  keyFrameTimer = setTimeout(async () => {
    const file = state.file;
    const time = await keyFrameBefore(file, start).catch(() => null);
    if (file !== state.file) return;
    state.keyFrame = time;
    state.keyFrameFor = start;
    refresh();
  }, 250);
}

// The keyboard everywhere (but in the fields and the controls with keys of their own).
document.addEventListener('keydown', (event) => {
  if (!state.source || elements.editor.hidden || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target instanceof Element ? event.target : document.body;
  if (target.closest('input, select, textarea, [contenteditable="true"]')) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const run = {
    ' ': () => { if (target.closest('button, a')) return false; togglePlay(); },
    k: () => pause(), j: () => shuttle(-1), l: () => shuttle(1),
    i: () => setCut(video.currentTime, null), o: () => setCut(null, video.currentTime),
    ArrowLeft: () => { if (target.closest('[role="radio"], .tool-head')) return false; step(-(event.shiftKey ? 1 : frameStep())); },
    ArrowRight: () => { if (target.closest('[role="radio"], .tool-head')) return false; step(event.shiftKey ? 1 : frameStep()); },
    Home: () => { if (target.closest('[role="radio"]')) return false; pause(); seek(cutOf(state.edit, state.source).start); },
    End: () => { if (target.closest('[role="radio"]')) return false; pause(); seek(cutOf(state.edit, state.source).end); },
    '+': () => zoom(2), '=': () => zoom(2), '-': () => zoom(0.5),
  }[key];
  if (run && run() !== false) event.preventDefault();
});

// ------------------------------------------------------------------------------------------------------- controls
/** Radio buttons in a row: ← / → (↑ / ↓) move and choose, as a radio group does. */
function choice(testid, label, options, get, set, className = '') {
  const group = makeElement('div', `segmented ${className}`.trim(), '', testid);
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  group.addEventListener('keydown', (event) => {
    const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    const delta = event.key === forward || event.key === 'ArrowDown' ? 1 : event.key === backward || event.key === 'ArrowUp' ? -1 : 0;
    const buttons = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
    if (!buttons.length) return;
    let next = null;
    if (delta) next = buttons[(buttons.indexOf(document.activeElement) + delta + buttons.length) % buttons.length];
    else if (event.key === 'Home') next = buttons[0];
    else if (event.key === 'End') next = buttons[buttons.length - 1];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.click();
  });
  const sync = () => {
    const list = options();
    const signature = list.map((option) => `${option.value}:${option.label}:${!!option.disabled}`).join('|');
    if (group.dataset.signature !== signature) {
      group.replaceChildren(...list.map((option) => {
        const button = makeElement('button', 'segment', option.label, `${testid}-option`);
        button.type = 'button';
        button.setAttribute('role', 'radio');
        button.dataset.value = String(option.value);
        button.disabled = !!option.disabled;
        if (option.title) button.title = option.title;
        button.addEventListener('click', () => set(option.value));
        return button;
      }));
      group.dataset.signature = signature;
    }
    const value = String(get());
    const buttons = [...group.children];
    const chosen = buttons.find((button) => button.dataset.value === value);
    for (const button of buttons) {
      button.setAttribute('aria-checked', String(button === chosen));
      button.tabIndex = button === chosen || (!chosen && button === buttons.find((each) => !each.disabled)) ? 0 : -1;
    }
  };
  syncs.push(sync);
  return group;
}
function toggle(testid, label, get, set, disabled = () => false) {
  const wrap = makeElement('label', 'check', '', `${testid}-label`);
  const input = makeElement('input', 'switch', '', testid);
  input.type = 'checkbox';
  input.addEventListener('change', () => set(input.checked));
  wrap.append(input, makeElement('span', '', label, `${testid}-text`));
  syncs.push(() => { input.checked = !!get(); input.disabled = !!disabled(); wrap.classList.toggle('disabled', input.disabled); });
  return wrap;
}
function numberField(testid, label, { min = 0, max = 1e6, step = 1 } = {}, get, set, disabled = () => false) {
  const wrap = makeElement('label', 'field small', '', `${testid}-field`);
  const input = makeElement('input', '', '', testid);
  Object.assign(input, { type: 'number', min: String(min), max: String(max), step: String(step), inputMode: 'decimal' });
  input.addEventListener('change', () => {
    const value = Number(input.value);
    const valid = input.value !== '' && Number.isFinite(value) && value >= min && value <= max;
    input.setAttribute('aria-invalid', String(!valid));
    if (valid) set(value);
  });
  wrap.append(makeElement('span', '', label, `${testid}-text`), input);
  syncs.push(() => {
    input.disabled = !!disabled();
    if (document.activeElement !== input) { input.value = String(Math.round(get() * 1000) / 1000); input.setAttribute('aria-invalid', 'false'); }
  });
  return wrap;
}
function selectField(testid, label, options, get, set, hidden = () => false) {
  const wrap = makeElement('label', 'field', '', `${testid}-field`);
  const select = makeElement('select', '', '', testid);
  select.addEventListener('change', () => set(select.value));
  wrap.append(makeElement('span', '', label, `${testid}-text`), select);
  syncs.push(() => {
    wrap.hidden = !!hidden();
    const list = options();
    const signature = list.map((option) => `${option.value}:${option.label}:${!!option.disabled}`).join('|');
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...list.map((option) => {
        const element = makeElement('option', '', option.label, `${testid}-option`);
        element.value = option.value;
        element.disabled = !!option.disabled;
        return element;
      }));
      select.dataset.signature = signature;
    }
    select.value = String(get());
    select.disabled = list.length < 2;
  });
  return wrap;
}
function note(testid, text, className = 'hint') {
  const element = makeElement('p', className, '', testid);
  syncs.push(() => {
    const value = text() || '';
    if (element.textContent !== value) element.textContent = value;
    element.hidden = !value;
  });
  return element;
}
const row = (testid, ...children) => {
  const element = makeElement('div', 'field-row', '', testid);
  element.append(...children.filter(Boolean));
  return element;
};
const caption = (testid, text) => makeElement('span', 'caption', text, testid);

/** A change to the edit, then everything drawn again. */
function change(mutate) {
  mutate();
  refresh();
}
function refresh() {
  if (!state.source) return;
  for (const sync of syncs) sync();
  for (const tool of TOOLS) tool.syncHead?.();
  video.muted = state.edit.mute;
  if (!playing()) video.playbackRate = clamp(state.edit.speed, 0.25, 4);
  placeTimeline();
  syncTime();
  syncPlayButton();
  layoutSoon();
}
let layoutFrame = 0, layoutShape = '';
function layoutSoon() {
  const box = state.source && state.source.hasVideo ? shownBox() : null;
  const shape = box ? `${cropOpen()}:${box.width}x${box.height}:${state.edit.rotate}` : 'sound';
  if (shape === layoutShape) { placeCrop(); draw(); return; }
  layoutShape = shape;
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(() => layout());
}

// ------------------------------------------------------------------------------------------------------- the tools
// Each tool: a section of the sidebar (open or closed, a dot when it changes the file, its own Reset). `when` it applies to
// the file; its name is in TOOL_LABELS; `build(body)` makes its controls (they register their syncs); `changed` / `reset` read and reset its part of the
// edit (utils/studio-edit.js defaultEdit). A new tool goes in this list.
const TOOLS = [
  {
    id: 'compress', icon: 'compress', when: () => true,
    changed: (edit) => !!edit.compress, reset: (edit) => Object.assign(edit, { compress: '', customMegabytes: 0 }),
    build: buildCompress,
  },
  {
    id: 'crop', icon: 'crop', when: (source) => source.hasVideo,
    changed: (edit) => !!edit.crop || edit.aspect !== 'free' || edit.size !== 'original',
    reset: (edit) => Object.assign(edit, { crop: null, aspect: 'free', size: 'original', customWidth: 0, customHeight: 0 }),
    build: buildCrop,
  },
  {
    id: 'motion', icon: 'motion', when: () => true,
    changed: (edit) => edit.speed !== 1 || edit.reverse || edit.mute || !!edit.rotate || edit.flipHorizontal || edit.flipVertical,
    reset: (edit) => Object.assign(edit, { speed: 1, reverse: false, mute: false, rotate: 0, flipHorizontal: false, flipVertical: false, crop: edit.rotate ? null : edit.crop }),
    build: buildMotion,
  },
  {
    id: 'sound', icon: 'sound', when: (source) => source.hasAudio,
    changed: (edit) => !!edit.loudness || edit.trimSilence || edit.removeSilence || edit.fadeIn > 0 || edit.fadeOut > 0,
    reset: (edit) => {
      const rest = defaultEdit();
      for (const name of ['loudness', 'limiter', 'trimSilence', 'removeSilence', 'silenceThreshold', 'silenceMinimum', 'fadeIn', 'fadeOut']) edit[name] = rest[name];
    },
    build: buildSound,
  },
];

function buildTools() {
  syncs.length = baseSyncs;
  const sections = TOOLS.filter((tool) => tool.when(state.source)).map(toolSection);
  for (const tool of TOOLS) if (!tool.when(state.source)) tool.syncHead = null;
  elements.tools.replaceChildren(...sections, exportPanel());
}
function toolSection(tool) {
  const title = translate(TOOL_LABELS[tool.id]);
  const section = makeElement('section', 'tool-section', '', `studio-tool-${tool.id}`);
  section.dataset.tool = tool.id;
  const head = makeElement('div', 'tool-title', '', `studio-tool-${tool.id}-title`);
  const toggleButton = makeElement('button', 'tool-head', '', `studio-tool-${tool.id}-toggle`);
  toggleButton.type = 'button';
  const bodyId = `studio-tool-${tool.id}-body`;
  toggleButton.setAttribute('aria-controls', bodyId);
  const dot = makeElement('span', 'changed-dot', '', `studio-tool-${tool.id}-changed`);
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', translate('studioChanged'));
  toggleButton.append(icon('chevron', 14), icon(tool.icon), makeElement('span', 'tool-name', title, `studio-tool-${tool.id}-name`), dot);
  toggleButton.firstChild.classList.add('chevron');
  const reset = iconButton(`studio-tool-${tool.id}-reset`, 'reset', translate('studioResetTool', { tool: title }), () => change(() => tool.reset(state.edit)));
  reset.classList.add('small');
  head.append(toggleButton, reset);
  const body = makeElement('div', 'tool-body', '', bodyId);
  body.id = bodyId;
  body.setAttribute('role', 'region');
  body.setAttribute('aria-label', title);
  tool.build(body);
  toggleButton.addEventListener('click', () => {
    if (state.open.has(tool.id)) state.open.delete(tool.id); else state.open.add(tool.id);
    refresh();
  });
  // ↑ / ↓ between the tools' heads.
  toggleButton.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const heads = [...elements.tools.querySelectorAll('.tool-head')];
    const index = heads.indexOf(toggleButton);
    const next = event.key === 'Home' ? heads[0] : event.key === 'End' ? heads[heads.length - 1] : heads[(index + (event.key === 'ArrowDown' ? 1 : -1) + heads.length) % heads.length];
    event.preventDefault();
    next.focus();
  });
  tool.syncHead = () => {
    const open = state.open.has(tool.id), changed = !!tool.changed(state.edit);
    toggleButton.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    section.classList.toggle('open', open);
    dot.hidden = !changed;
    section.classList.toggle('changed', changed);
    reset.disabled = !changed;
  };
  section.append(head, body);
  return section;
}

function buildCompress(body) {
  const options = () => [
    { value: '', label: translate('studioCompressOff') },
    ...SIZE_PRESETS.map((preset) => ({ value: preset.id, label: SIZE_LABELS[preset.id] ? translate(SIZE_LABELS[preset.id]) : translate('studioSizeMegabytes', { size: preset.megabytes }) })),
    { value: 'custom', label: translate('studioSizeCustom') },
  ];
  body.append(
    choice('studio-compress', translate(TOOL_LABELS.compress), options, () => state.edit.compress, (value) => change(() => {
      state.edit.compress = value;
      if (value === 'custom' && !(state.edit.customMegabytes > 0)) state.edit.customMegabytes = Math.max(1, Math.round(state.source.size / 2e6));
    }), 'wrap'),
    row('studio-compress-custom-row', numberField('studio-compress-custom', translate('studioCustomMegabytes'), { min: 0.1, max: 100000, step: 0.1 },
      () => state.edit.customMegabytes, (value) => change(() => { state.edit.customMegabytes = value; }), () => state.edit.compress !== 'custom')),
    note('studio-compress-plan', () => {
      const estimate = currentEstimate();
      if (!estimate || !estimate.plan) return '';
      const plan = estimate.plan, parts = [];
      if (plan.videoBitrate) parts.push(translate('studioBitrateVideo', { rate: bitrate(plan.videoBitrate) }));
      if (plan.audioBitrate) parts.push(translate('studioBitrateSound', { rate: bitrate(plan.audioBitrate) }));
      return parts.join(' · ');
    }),
    note('studio-compress-scaled', () => {
      const estimate = currentEstimate();
      return estimate && estimate.plan && estimate.plan.scaled ? translate('studioCompressScaled', { height: Math.min(estimate.width, estimate.height) }) : '';
    }),
    note('studio-compress-small', () => {
      const estimate = currentEstimate();
      return estimate && estimate.plan && estimate.plan.tooSmall ? translate('studioCompressTooSmall') : '';
    }, 'problem'),
    note('studio-compress-whatsapp', () => (state.edit.compress === 'whatsapp' && state.source.hasVideo ? translate('studioCompressWhatsapp') : '')),
    note('studio-compress-note', () => (compressTarget(state.edit) ? translate('studioCompressNote') : '')),
  );
  body.querySelector('[data-testid="studio-compress-custom-row"]').hidden = true;
  syncs.push(() => { body.querySelector('[data-testid="studio-compress-custom-row"]').hidden = state.edit.compress !== 'custom'; });
}
const bitrate = (bitsPerSecond) => (bitsPerSecond >= 1e6 ? translate('studioMegabits', { rate: number(bitsPerSecond / 1e6, 1) }) : translate('studioKilobits', { rate: number(Math.round(bitsPerSecond / 1e3), 0) }));

function buildCrop(body) {
  const aspects = () => ASPECT_PRESETS.map((preset) => ({ value: preset.id, label: ASPECT_LABELS[preset.id] ? translate(ASPECT_LABELS[preset.id]) : preset.id }));
  const setAspect = (id) => change(() => {
    state.edit.aspect = id;
    const ratio = cropRatio(), frame = turned();
    state.edit.crop = ratio ? fitCrop(frame.width, frame.height, ratio) : state.edit.crop;
  });
  const cropValue = (side) => () => Math.round(cropBox()[side]);
  const setCropSide = (side) => (value) => {
    const frame = turned(), box = { ...cropBox(), [side]: value };
    const ratio = cropRatio();
    if (ratio && side === 'width') box.height = value / ratio;
    if (ratio && side === 'height') box.width = value * ratio;
    setCrop(clampCrop(box, frame.width, frame.height));
  };
  const sizes = () => [
    { value: 'original', label: translate('studioSizeOriginal') },
    ...['1080', '720', '480'].map((height) => ({ value: height, label: `${height}p` })),
    { value: 'custom', label: translate('studioSizeCustom') },
  ];
  const croppedSize = () => { const box = state.edit.crop ? evenCrop(cropBox(), turned().width, turned().height) : turned(); return { width: box.width, height: box.height }; };
  const outputNow = () => pictureOf({ ...state.edit, compress: '' }, state.source) || { width: 0, height: 0 };
  const setCustom = (side) => (value) => change(() => {
    const ratio = croppedSize().width / croppedSize().height;
    if (side === 'width') { state.edit.customWidth = value; if (state.keepRatio) state.edit.customHeight = lockedSide('width', value, ratio); }
    else { state.edit.customHeight = value; if (state.keepRatio) state.edit.customWidth = lockedSide('height', value, ratio); }
  });
  const customRow = row('studio-size-custom-row',
    numberField('studio-size-width', translate('studioWidth'), { min: 16, max: 7680, step: 2 }, () => outputNow().width, setCustom('width')),
    numberField('studio-size-height', translate('studioHeight'), { min: 16, max: 7680, step: 2 }, () => outputNow().height, setCustom('height')),
    toggle('studio-size-ratio', translate('studioKeepRatio'), () => state.keepRatio, (value) => change(() => { state.keepRatio = value; })),
  );
  body.append(
    caption('studio-aspect-caption', translate('studioAspect')),
    choice('studio-aspect', translate('studioAspect'), aspects, () => state.edit.aspect, setAspect, 'wrap'),
    row('studio-crop-row',
      numberField('studio-crop-left', translate('studioCropLeft'), { min: 0, max: 16384 }, cropValue('left'), (value) => setCropSide('left')(value)),
      numberField('studio-crop-top', translate('studioCropTop'), { min: 0, max: 16384 }, cropValue('top'), (value) => setCropSide('top')(value)),
      numberField('studio-crop-width', translate('studioWidth'), { min: 16, max: 16384 }, cropValue('width'), (value) => setCropSide('width')(value)),
      numberField('studio-crop-height', translate('studioHeight'), { min: 16, max: 16384 }, cropValue('height'), (value) => setCropSide('height')(value)),
    ),
    makeElement('p', 'hint', translate('studioCropHelp'), 'studio-crop-help'),
    caption('studio-size-caption', translate('studioOutputSize')),
    choice('studio-size', translate('studioOutputSize'), sizes, () => state.edit.size, (value) => change(() => {
      state.edit.size = value;
      if (value === 'custom') { const now = croppedSize(); state.edit.customWidth = now.width; state.edit.customHeight = now.height; }
    }), 'wrap'),
    customRow,
    makeElement('p', 'hint', translate('studioEvenNote'), 'studio-even-note'),
  );
  syncs.push(() => { customRow.hidden = state.edit.size !== 'custom'; });
  elements.crop.setAttribute('aria-label', translate('studioCropArea'));
  elements.crop.setAttribute('aria-roledescription', translate('studioCropRole'));
}

function buildMotion(body) {
  const speeds = () => SPEEDS.map((speed) => ({ value: speed, label: `\u2066${number(speed)}×\u2069` }));
  const turn = (by) => change(() => {
    state.edit.rotate = (((state.edit.rotate + by) % 360) + 360) % 360;
    if (state.edit.crop) {
      const frame = turned();
      state.edit.crop = cropRatio() ? fitCrop(frame.width, frame.height, cropRatio()) : null;
    }
  });
  const pressed = (testid, iconName, label, get, set) => {
    const button = makeElement('button', 'tool wide', '', testid);
    button.type = 'button';
    button.append(icon(iconName), makeElement('span', '', label, `${testid}-text`));
    button.addEventListener('click', () => change(() => set(!get())));
    syncs.push(() => button.setAttribute('aria-pressed', String(!!get())));
    return button;
  };
  const turnButton = (testid, iconName, label, by) => {
    const button = makeElement('button', 'tool wide', '', testid);
    button.type = 'button';
    button.append(icon(iconName), makeElement('span', '', label, `${testid}-text`));
    button.addEventListener('click', () => turn(by));
    return button;
  };
  body.append(
    caption('studio-speed-caption', translate('studioSpeed')),
    choice('studio-speed', translate('studioSpeed'), speeds, () => state.edit.speed, (value) => change(() => { state.edit.speed = Number(value); }), 'wrap small'),
    note('studio-speed-note', () => (state.edit.speed !== 1 && state.source.hasAudio && !state.edit.mute ? translate('studioSpeedNote') : '')),
    toggle('studio-reverse', translate('studioReverse'), () => state.edit.reverse && canReverse(state.edit, state.source), (value) => change(() => { state.edit.reverse = value; }), () => !canReverse(state.edit, state.source)),
    note('studio-reverse-note', () => (!canReverse(state.edit, state.source) || state.edit.reverse
      ? translate('studioReverseLimit', { seconds: REVERSE_LIMIT.seconds, height: REVERSE_LIMIT.shortSide }) : '')),
  );
  if (state.source.hasAudio) body.append(toggle('studio-mute', translate('studioMute'), () => state.edit.mute, (value) => change(() => { state.edit.mute = value; })));
  if (state.source.hasVideo) {
    const turns = row('studio-turn-row',
      turnButton('studio-rotate-left', 'rotateLeft', translate('studioRotateLeft'), -90),
      turnButton('studio-rotate-right', 'rotateRight', translate('studioRotateRight'), 90),
      pressed('studio-flip-horizontal', 'flipHorizontal', translate('studioFlipHorizontal'), () => state.edit.flipHorizontal, (value) => { state.edit.flipHorizontal = value; }),
      pressed('studio-flip-vertical', 'flipVertical', translate('studioFlipVertical'), () => state.edit.flipVertical, (value) => { state.edit.flipVertical = value; }),
    );
    turns.classList.add('buttons');
    body.append(caption('studio-turn-caption', translate('studioRotate')), turns,
      note('studio-turn-note', () => (state.edit.rotate ? translate('studioRotated', { degrees: state.edit.rotate }) : '')));
  }
}

function buildSound(body) {
  const off = () => state.edit.mute;
  const loudness = () => [
    { value: '', label: translate('studioLoudnessOff') },
    ...LOUDNESS_TARGETS.map((target) => ({ value: target.id, label: translate(LOUDNESS_LABELS[target.id]) })),
  ];
  const audioOut = () => outputKind(formatOf(state.edit, state.source), state.source) === 'audio';
  body.append(
    note('studio-sound-muted', () => (off() ? translate('studioMutedNote') : ''), 'problem'),
    caption('studio-loudness-caption', translate('studioLoudness')),
    choice('studio-loudness', translate('studioLoudness'), loudness, () => state.edit.loudness, (value) => change(() => { state.edit.loudness = value; }), 'wrap'),
    note('studio-loudness-note', () => (state.edit.loudness ? translate('studioLoudnessNote') : '')),
    toggle('studio-limiter', translate('studioLimiter'), () => state.edit.limiter, (value) => change(() => { state.edit.limiter = value; }), () => off() || !state.edit.loudness),
    toggle('studio-trim-silence', translate('studioTrimSilence'), () => state.edit.trimSilence, (value) => change(() => { state.edit.trimSilence = value; }), off),
    toggle('studio-remove-silence', translate('studioRemoveSilence'), () => state.edit.removeSilence && audioOut(), (value) => change(() => { state.edit.removeSilence = value; }), () => off() || !audioOut()),
    note('studio-remove-silence-note', () => (!audioOut() ? translate('studioRemoveSilenceVideo') : '')),
    row('studio-silence-row',
      numberField('studio-silence-threshold', translate('studioThreshold'), { min: -90, max: -10, step: 1 }, () => state.edit.silenceThreshold, (value) => change(() => { state.edit.silenceThreshold = value; }), () => off() || !(state.edit.trimSilence || state.edit.removeSilence)),
      numberField('studio-silence-minimum', translate('studioMinimum'), { min: 0.1, max: 30, step: 0.1 }, () => state.edit.silenceMinimum, (value) => change(() => { state.edit.silenceMinimum = value; }), () => off() || !(state.edit.trimSilence || state.edit.removeSilence)),
    ),
    row('studio-fade-row',
      numberField('studio-fade-in', translate('studioFadeIn'), { min: 0, max: 60, step: 0.1 }, () => state.edit.fadeIn, (value) => change(() => { state.edit.fadeIn = value; }), off),
      numberField('studio-fade-out', translate('studioFadeOut'), { min: 0, max: 60, step: 0.1 }, () => state.edit.fadeOut, (value) => change(() => { state.edit.fadeOut = value; }), off),
    ),
  );
}

// ------------------------------------------------------------------------------------------------------- the export
let estimateCache = { key: '', value: null };
function currentEstimate() {
  const key = JSON.stringify(state.edit);
  if (estimateCache.key !== key) estimateCache = { key, value: state.source ? exportEstimate(state.edit, state.source) : null };
  return estimateCache.value;
}
// The codecs this browser writes into a format (asked once per format and size).
function codecsFor(format) {
  const picture = pictureOf(state.edit, state.source) || { width: 1280, height: 720 };
  const key = `${format}:${picture.width}x${picture.height}`;
  if (!state.codecs.has(key)) {
    state.codecs.set(key, null);
    encodableCodecs(format, picture).then((codecs) => { state.codecs.set(key, codecs); refresh(); }, () => state.codecs.set(key, { video: [], audio: [] }));
  }
  return state.codecs.get(key);
}
function summaryOf(estimate) {
  const source = state.source, parts = [];
  if (estimate.width) {
    const before = `${Math.min(source.width, source.height)}p`, after = `${Math.min(estimate.width, estimate.height)}p`;
    parts.push(before === after && estimate.width === turned().width && estimate.height === turned().height ? after : `${before} → ${after}`);
  } else parts.push(translate('studioSoundOnly'));
  parts.push(formatTime(estimate.duration, estimate.duration).replace(/\.\d+$/, ''));
  parts.push(translate('studioEstimate', { size: bytes(estimate.bytes) }));
  return parts.join(' · ');
}
function exportPanel() {
  const panel = makeElement('section', 'export-panel', '', 'studio-export');
  panel.setAttribute('aria-labelledby', 'studio-export-heading');
  const heading = makeElement('h2', 'export-heading', '', 'studio-export-heading');
  heading.id = 'studio-export-heading';
  heading.append(icon('export'), makeElement('span', '', translate('studioToolExport'), 'studio-export-heading-text'));
  const source = state.source;
  const formats = () => {
    const keep = { value: '', label: translate('studioFormatKeep', { format: source.extension.toUpperCase() }) };
    const list = [...(source.hasVideo ? STUDIO_FORMATS.video : []), ...STUDIO_FORMATS.audio].filter((format) => format !== source.extension);
    return [keep, ...list.map((format) => ({ value: format, label: format.toUpperCase() }))];
  };
  const target = () => compressTarget(state.edit);
  const fixedFormat = () => { const preset = target(); return !!(preset && preset.format && source.hasVideo && outputKind(state.edit.to, source) === 'video'); };
  const format = () => formatOf(state.edit, source);
  const videoOut = () => outputKind(format(), source) === 'video';
  const codecOptions = (kind) => () => {
    const codecs = codecsFor(format());
    return [{ value: '', label: translate('studioCodecAuto') }, ...((codecs && codecs[kind]) || []).map((codec) => ({ value: codec, label: codecName(codec) }))];
  };
  const name = makeElement('input', '', '', 'studio-export-name');
  Object.assign(name, { type: 'text', spellcheck: false, autocomplete: 'off' });
  const nameField = makeElement('label', 'field', '', 'studio-export-name-field');
  nameField.append(makeElement('span', '', translate('studioFileName'), 'studio-export-name-text'), name);
  name.value = state.name;
  const extension = makeElement('span', 'extension', '', 'studio-export-extension');
  const nameLine = makeElement('div', 'name-line', '', 'studio-export-name-line');
  nameLine.append(name, extension);
  nameField.append(nameLine);
  const summary = makeElement('p', 'summary', '', 'studio-export-summary');
  summary.setAttribute('aria-live', 'polite');
  const button = makeElement('button', 'primary export-button', '', 'studio-export-button');
  button.type = 'button';
  button.append(icon('export'), makeElement('span', '', translate('studioExport'), 'studio-export-button-text'));
  button.addEventListener('click', () => startExport(name.value));
  const progress = makeElement('div', 'export-progress', '', 'studio-export-progress');
  const bar = makeElement('div', 'bar', '', 'studio-export-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-label', translate('studioToolExport'));
  bar.append(makeElement('i', '', '', 'studio-export-fill'));
  const progressText = makeElement('span', 'progress-text', '', 'studio-export-progress-text');
  const cancel = makeElement('button', 'tool wide', translate('cancel'), 'studio-export-cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', cancelExport);
  progress.append(bar, makeElement('div', 'progress-line', '', 'studio-export-progress-line'));
  progress.lastChild.append(progressText, cancel);
  const result = makeElement('div', 'export-result', '', 'studio-export-result');
  result.setAttribute('role', 'status');
  const resultText = makeElement('span', '', '', 'studio-export-result-text');
  const show = makeElement('button', 'link', translate('studioShowDownloads'), 'studio-export-show');
  show.type = 'button';
  show.addEventListener('click', showDownloads);
  result.append(resultText, show);
  panel.append(
    heading,
    selectField('studio-format', translate('studioFormat'), () => (fixedFormat() ? [{ value: state.edit.to, label: format().toUpperCase() }] : formats()), () => state.edit.to,
      (value) => change(() => { state.edit.to = value; state.edit.videoCodec = ''; state.edit.audioCodec = ''; })),
    row('studio-codec-row',
      selectField('studio-video-codec', translate('studioVideoCodec'), codecOptions('video'), () => state.edit.videoCodec, (value) => change(() => { state.edit.videoCodec = value; }), () => !videoOut() || fixedFormat()),
      selectField('studio-audio-codec', translate('studioAudioCodec'), codecOptions('audio'), () => state.edit.audioCodec, (value) => change(() => { state.edit.audioCodec = value; }),
        () => !source.hasAudio || state.edit.mute || fixedFormat()),
    ),
    caption('studio-quality-caption', translate('studioQuality')),
    choice('studio-quality', translate('studioQuality'), () => QUALITIES.map((quality) => ({ value: quality, label: translate(QUALITY_LABELS[quality]) })),
      () => state.edit.quality, (value) => change(() => { state.edit.quality = value; }), 'wrap small'),
    note('studio-quality-note', () => (target() ? translate('studioQualityBySize') : '')),
    nameField,
    summary,
    note('studio-cannot-write', () => (cannotWrite() ? translate('studioCannotWrite', { format: format().toUpperCase() }) : ''), 'problem'),
    button, progress, result,
    makeElement('p', 'hint local-note', translate('studioLocalNote'), 'studio-local-note'),
  );
  syncs.push(() => {
    const estimate = currentEstimate();
    summary.textContent = estimate ? summaryOf(estimate) : '';
    extension.textContent = `.${format()}`;
    const quality = panel.querySelector('[data-testid="studio-quality"]');
    quality.hidden = panel.querySelector('[data-testid="studio-quality-caption"]').hidden = !!target();
    const job = state.job;
    const running = !!job && job.state === 'running';
    button.disabled = running || cannotWrite();
    progress.hidden = !running;
    if (running) {
      const percent = Math.round((job.fraction || 0) * 100);
      bar.firstChild.style.width = `${percent}%`;
      bar.setAttribute('aria-valuenow', String(percent));
      progressText.textContent = translate('studioExporting', { percent });
    }
    result.hidden = !job || running;
    result.classList.toggle('failed', !!job && job.state !== 'done');
    show.hidden = !job || job.state !== 'done';
    if (job && !running) {
      resultText.textContent = job.state === 'done'
        ? [translate('studioExported', { name: job.fileName, size: bytes(job.size) }), job.target && job.size > job.target ? translate('studioOverTarget', { size: bytes(job.target) }) : ''].filter(Boolean).join(' ')
        : job.state === 'cancelled' ? translate('studioExportCancelled') : translate('studioExportFailed', { error: job.error || '' });
    }
  });
  return panel;
}
// Whether this browser can't write the export: a format whose codecs it can't encode, when encoding is needed.
function cannotWrite() {
  const format = formatOf(state.edit, state.source), codecs = codecsFor(format);
  if (!codecs) return false;
  const done = exportEdit(state.edit, state.source);
  if (outputKind(format, state.source) === 'audio') return state.source.hasAudio && !done.mute && !codecs.audio.length && (done.soundChanges || done.exact || format !== state.source.extension);
  return (done.exact && !codecs.video.length) || (state.source.hasAudio && !done.mute && done.soundChanges && !codecs.audio.length);
}

async function startExport(typedName) {
  if (!state.source || (state.job && state.job.state === 'running')) return;
  const source = state.source;
  const edit = exportEdit(state.edit, source);
  const name = safeFileName(String(typedName || '').trim()) || state.name || 'media';
  state.job = { id: '', state: 'running', fraction: 0, fileName: `${name}.${edit.to}`, target: edit.target };
  refresh();
  try {
    if (!state.key) state.key = await putFile(state.file, { name: state.name, extension: source.extension });
    state.job.id = await exportJob({ key: state.key, name, extension: edit.to, kind: outputKind(edit.to, source), edit, source });
  } catch (error) {
    Object.assign(state.job, { state: 'failed', error: String((error && error.message) || error).slice(0, 120) });
  }
  refresh();
}
function cancelExport() {
  if (!state.job || state.job.state !== 'running') return;
  channel.postMessage({ type: 'cancel', job: state.job.id });
}
async function showDownloads() {
  const url = chrome.runtime.getURL(DOWNLOAD_PAGE);
  const [tab] = await chrome.tabs.query({ url }).catch(() => []);
  if (!tab) { await chrome.tabs.create({ url }); return; }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

// The download manager's word on the export; a file sent here to open.
const channel = studioChannel();
channel.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type === 'open' && message.key) {
    channel.postMessage({ type: 'opened', key: message.key });
    const own = await chrome.tabs.getCurrent().catch(() => null);
    if (own) { chrome.tabs.update(own.id, { active: true }).catch(() => {}); chrome.windows.update(own.windowId, { focused: true }).catch(() => {}); }
    openStored(message.key);
    return;
  }
  const job = state.job;
  if (!job || !job.id || message.job !== job.id) return;
  if (message.type === 'progress') job.fraction = message.fraction;
  else if (message.type === 'exported') Object.assign(job, { state: 'done', size: message.size, fraction: 1 });
  else if (message.type === 'failed') Object.assign(job, { state: 'failed', error: message.error });
  else if (message.type === 'cancelled') job.state = 'cancelled';
  refresh();
};
async function openStored(key) {
  const file = await getFile(key);
  if (!file) {
    elements.status.textContent = translate('studioFileMissing');
    elements.status.classList.add('problem');
    return;
  }
  loadFile(file.blob, file.name || 'media', key);
}

// ------------------------------------------------------------------------------------------------------- start
const baseSyncs = syncs.length;
const query = new URLSearchParams(location.search);
if (query.has('file') || query.has('pick')) history.replaceState(null, '', location.pathname);
if (query.get('pick')) {
  elements.pick.textContent = translate('studioPick', { name: query.get('pick') });
  elements.pick.hidden = false;
  elements.choose.focus();
} else if (query.get('file')) openStored(query.get('file'));
else elements.choose.focus();

export {
  state, loadFile, refresh, setCut, seek, setView, zoom, play, pause, shuttle, setCrop, cropBox, currentEstimate, startExport, cancelExport, TOOLS, channel,
};
