// The batch image tools (markup/images.html): many pictures at once converted (PNG, JPEG, WebP, AVIF where the browser writes
// it), resized, written again without their metadata (EXIF: the camera, where it was taken…) and renamed from a pattern,
// then saved one by one or in one ZIP. All on this computer: a few pictures at a time in workers (utils/image-worker.js),
// so a large batch keeps the page smooth. The pictures come from the media downloader ("Edit the ticked pictures", through the
// download manager: utils/studio-handoff.js putFiles), the Media studio, or are dropped or chosen here.
import { localizePage, loadLang, uiLang, isRtl } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { formatBytes, safeFileName } from './utils/media-files.js';
import { makeElement, lineIcon, formControls } from './utils/form-controls.js';
import { IMAGE_FORMATS, RESIZE_MODES, RENAME_TOKENS, formatOfType, outputFormat, resizedSize, renamed, writableFormats } from './utils/image-batch.js';
import { uniqueNames, zipBlobs } from './utils/zip.js';
import { downloadBlob } from './utils/download-names.js';
import { getFiles, openPhotoEditor } from './utils/studio-handoff.js';
import './utils/arrow-keys.js';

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

const IMAGES_MAX = 500;
const WORKERS = Math.max(1, Math.min(3, navigator.hardwareConcurrency || 2));
const PREVIEW_NAMES = 4;
const TYPES_OF_EXTENSIONS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' };
const FORMAT_NAMES = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF', gif: 'GIF', bmp: 'BMP' };
const RESIZE_LABELS = { none: 'imagesResizeNone', fit: 'imagesResizeFit', exact: 'imagesResizeExact', percent: 'imagesResizePercent' };
const OUTPUT_LABELS = { zip: 'imagesOutputZip', files: 'imagesOutputFiles' };
const ICON_PATHS = {
  logo: 'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5M10.5 5.5v.1',
  add: 'M8 3v10M3 8h10', lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.6a2 2 0 0 1 4 0v1.9', remove: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  format: 'M4 2.5h5.5l3 3v8H4zM9.5 2.5v3h3', resize: 'M2.5 6V2.5H6M13.5 10v3.5H10M2.5 2.5l4.5 4.5M13.5 13.5 9 9',
  metadata: 'M8 1.8 13 4v4c0 3-2.2 5.2-5 6.2C5.2 13.2 3 11 3 8V4zM5.8 8l1.6 1.6L10.4 6.6', rename: 'M2.5 11.5 10 4l2 2-7.5 7.5h-2zM9 5l2 2',
  save: 'M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10', studio: 'M2.5 4h11v8h-11zM5 4v8M11 4v8M7.2 6.4v3.2L9.6 8z',
  edit: 'M13.6 2.4c-1.6.4-4.6 3-6.3 5.2l1.1 1.1c2.2-1.7 4.8-4.7 5.2-6.3zM6.6 8.4c-1.6 0-2.6 1.2-2.6 2.6 0 1-.6 1.8-1.6 2.2 2.6.6 5.6-.4 5.6-3.2z',
};

const $ = (id) => document.getElementById(id);
const elements = {
  start: $('start'), editor: $('editor'), add: $('add'), choose: $('choose'), fileInput: $('file-input'), status: $('load-status'), count: $('count'),
  cards: $('cards'), tools: $('tools'),
};
const settings = { format: 'keep', quality: 85, resizeMode: 'none', width: 1920, height: 1080, percent: 50, upscale: false, strip: true, pattern: '{name}', output: 'zip' };
const state = {
  items: [],         // { id, blob, name, extension, type, site, date, url (its thumbnail's), width, height (upright; 0 until measured), result, error }
  writable: ['png'], // the formats this browser writes
  focusId: 0, refocus: false, nextId: 0, version: 0,
  task: { running: false, done: 0, total: 0, controller: null, message: '', problem: false },
};
const syncs = [];
const { choice, toggle, numberField, note, row, caption } = formControls(syncs);
const icon = (name, size = 16) => lineIcon(ICON_PATHS[name], size);
const bytes = (count) => formatBytes(count, uiLang());
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// ------------------------------------------------------------------------------------------------------- the workers
/** Up to `size` workers, each doing one picture at a time: run(message) → its answer. stop() ends them all and what waits. */
function createPool(size) {
  const workers = [], queue = [];
  let nextId = 0;
  const stopped = () => new DOMException('stopped', 'AbortError');
  function pump() {
    while (queue.length) {
      let worker = workers.find((each) => !each.task);
      if (!worker && workers.length < size) {
        worker = new Worker(new URL('./utils/image-worker.js', import.meta.url), { type: 'module' });
        workers.push(worker);
      }
      if (!worker) return;
      const task = queue.shift();
      worker.task = task;
      const settle = (answer, error) => {
        worker.task = null;
        if (error) task.reject(error); else task.resolve(answer);
        pump();
      };
      worker.onmessage = ({ data }) => settle(data, data.error ? new Error(data.error) : null);
      worker.onerror = (event) => { event.preventDefault?.(); settle(null, new Error(event.message || 'image')); };
      worker.postMessage({ ...task.message, id: ++nextId });
    }
  }
  return {
    run: (message) => new Promise((resolve, reject) => { queue.push({ message, resolve, reject }); pump(); }),
    stop() {
      for (const worker of workers) { worker.terminate(); worker.task?.reject(stopped()); }
      workers.length = 0;
      for (const task of queue.splice(0)) task.reject(stopped());
    },
  };
}
const measurer = createPool(2);

// ------------------------------------------------------------------------------------------------------- the pictures
const extensionOf = (fileName) => (/\.([a-z0-9]{1,5})$/i.exec(String(fileName || '')) || ['', ''])[1].toLowerCase();
const nameOf = (fileName) => String(fileName || '').replace(/\.[a-z0-9]{1,5}$/i, '') || 'image';
const typeOf = (blob, extension) => (blob.type && blob.type.startsWith('image/') ? blob.type : TYPES_OF_EXTENSIONS[extension] || '');
const extensionOfType = (type) => (IMAGE_FORMATS[formatOfType(type)] || { extension: type.replace(/^image\//, '').replace(/\W.*$/, '') }).extension;

/** Pictures in: [{ blob, name, extension, site, date }]. Each is measured in the background. */
function addImages(files) {
  let refused = 0;
  for (const file of files) {
    const type = typeOf(file.blob, file.extension);
    if (!type) { refused++; continue; }
    if (state.items.length >= IMAGES_MAX) { state.task.message = translate('imagesMax', { count: IMAGES_MAX }); state.task.problem = true; break; }
    const item = {
      id: ++state.nextId, blob: file.blob, name: file.name || 'image', extension: file.extension || extensionOfType(type), type, site: file.site || '', date: file.date || 0,
      url: URL.createObjectURL(file.blob), width: 0, height: 0, result: null, error: '',
    };
    state.items.push(item);
    measurer.run({ type: 'measure', blob: item.blob }).then(({ width, height }) => { Object.assign(item, { width, height }); refreshSoon(); },
      (error) => { if (error.name !== 'AbortError') { item.error = translate('imagesUnreadable'); refreshSoon(); } });
  }
  if (refused) {
    state.task.message = translate('imagesNotPictures', { count: refused });
    state.task.problem = true;
    elements.status.textContent = state.task.message;
    elements.status.classList.add('problem');
  }
  changed();
  show();
}
function removeImage(id) {
  const index = state.items.findIndex((item) => item.id === id);
  if (index < 0 || state.task.running) return;
  const [item] = state.items.splice(index, 1);
  URL.revokeObjectURL(item.url);
  const next = state.items[Math.min(index, state.items.length - 1)];
  Object.assign(state, { focusId: next ? next.id : 0, refocus: !!next });
  changed();
  if (!next) elements.add.focus();
  show();
}
/** Anything that changes what is saved: the pictures made before are made again. */
function changed() {
  state.version++;
  for (const item of state.items) item.result = null;
  refresh();
}
let refreshFrame = 0;
const refreshSoon = () => { if (!refreshFrame) refreshFrame = requestAnimationFrame(() => { refreshFrame = 0; refresh(); }); };
function changeSetting(mutate) {
  mutate();
  if (!state.task.running) state.task.message = '';
  changed();
}

/** What a picture becomes: { format, extension, width, height } (its size 0 until it is measured). */
function planOf(item) {
  const format = outputFormat(settings.format, item.type, state.writable);
  const size = item.width ? resizedSize(item.width, item.height, resizeOptions()) : { width: 0, height: 0 };
  return { format, extension: IMAGE_FORMATS[format].extension, ...size };
}
const resizeOptions = () => ({ mode: settings.resizeMode, width: settings.width, height: settings.height, percent: settings.percent, upscale: settings.upscale });
/** Every picture's new file name, different from each other's. */
function newNames() {
  const count = state.items.length;
  return uniqueNames(state.items.map((item, index) => {
    const plan = planOf(item);
    const base = renamed(settings.pattern, { name: item.name, index, count, date: item.date || Date.now(), width: plan.width || item.width, height: plan.height || item.height, site: item.site });
    return `${base}.${plan.extension}`;
  }));
}

// ------------------------------------------------------------------------------------------------------- saving
async function saveAll() {
  const task = state.task;
  if (task.running || !state.items.length) return;
  const items = state.items.filter((item) => !item.error);
  const names = newNames().filter((_, index) => !state.items[index].error);
  const controller = new AbortController(), maker = createPool(WORKERS);
  controller.signal.addEventListener('abort', () => maker.stop());
  Object.assign(task, { running: true, done: 0, total: items.length, controller, message: '', problem: false });
  refresh();
  const version = state.version, zip = settings.output === 'zip', made = [];
  let failed = 0;
  try {
    await Promise.all(items.map(async (item, index) => {
      const plan = planOf(item);
      try {
        const answer = await maker.run({
          type: 'make', blob: item.blob, width: item.width, height: item.height, format: plan.format, quality: settings.quality, resize: resizeOptions(), keep: !settings.strip,
        });
        if (version === state.version) item.result = { blob: answer.blob, width: answer.width, height: answer.height };
        if (zip) made[index] = { name: names[index], data: answer.blob };
        else await downloadBlob(answer.blob, names[index]);
      } catch (error) {
        if (controller.signal.aborted) throw error;
        failed++;
        item.error = translate('imagesFailed', { error: String(error.message || error).slice(0, 120) });
      }
      task.done++;
      refreshSoon();
    }));
    const saved = made.filter(Boolean);
    if (zip && saved.length) {
      const name = `${safeFileName(translate('imagesZipName', { date: new Date().toISOString().slice(0, 10) })) || 'images'}.zip`;
      const archive = await zipBlobs(saved);
      controller.signal.throwIfAborted();
      await downloadBlob(archive, name);
      task.message = translate('imagesSavedZip', { count: saved.length, name });
    } else {
      task.message = translate('imagesSaved', { count: items.length - failed });
    }
    task.problem = failed > 0;
    if (failed) task.message = translate('imagesSomeFailed', { count: failed });
  } catch (error) {
    task.problem = !controller.signal.aborted;
    task.message = controller.signal.aborted ? translate('studioTaskCancelled') : translate('studioTaskFailed', { error: String(error.message || error).slice(0, 160) });
  } finally {
    maker.stop();
    Object.assign(task, { running: false, controller: null });
    refresh();
  }
}

// ------------------------------------------------------------------------------------------------------- the cards
function factsOf(width, height, format, size) {
  return [width ? `\u2066${width}×${height}\u2069` : '', FORMAT_NAMES[format] || format.toUpperCase(), size ? `\u2066${bytes(size)}\u2069` : ''].filter(Boolean).join(' · ');
}
// Each picture's card is made once and brought up to date (its thumbnail isn't loaded again).
const cardsMade = new Map();
function card(item) {
  const element = makeElement('li', 'card', '', 'images-card');
  element.dataset.id = String(item.id);
  const thumb = makeElement('div', 'thumb', '', 'images-card-thumb');
  const image = makeElement('img', '', '', 'images-card-image');
  Object.assign(image, { src: item.url, alt: '', loading: 'lazy', decoding: 'async', draggable: false });
  thumb.append(image);
  const remove = makeElement('button', 'tool small remove', '', 'images-card-remove');
  remove.type = 'button';
  remove.tabIndex = -1;
  remove.append(icon('remove'));
  remove.setAttribute('aria-label', translate('imagesRemove', { name: item.name }));
  remove.title = translate('imagesRemove', { name: item.name });
  remove.addEventListener('click', () => removeImage(item.id));
  const edit = makeElement('button', 'tool small edit', '', 'images-card-edit');
  edit.type = 'button';
  edit.tabIndex = -1;
  edit.append(icon('edit'));
  edit.setAttribute('aria-label', translate('photoEditImage', { name: item.name }));
  edit.title = translate('photoWithShortcut', { label: translate('photoEditImage', { name: item.name }), key: 'E' });
  edit.addEventListener('click', () => editImage(item));
  const text = makeElement('div', 'card-text', '', 'images-card-text');
  const name = makeElement('span', 'card-name', '', 'images-card-name');
  const before = makeElement('span', 'card-facts before', '', 'images-card-before');
  const after = makeElement('span', 'card-facts after', '', 'images-card-after');
  const arrow = makeElement('span', 'arrow', '', 'images-card-arrow');
  const afterText = makeElement('span', '', '', 'images-card-after-text');
  after.append(arrow, afterText);
  const problem = makeElement('span', 'card-facts problem', '', 'images-card-error');
  text.append(name, before, after, problem);
  element.append(thumb, remove, edit, text);
  element.addEventListener('focusin', () => { state.focusId = item.id; });
  const update = (index, newName) => {
    const plan = planOf(item), result = item.result;
    element.tabIndex = item.id === state.focusId ? 0 : -1;
    element.setAttribute('aria-label', translate('imagesCardLabel', { index: index + 1, count: state.items.length, name: newName }));
    element.classList.toggle('failed', !!item.error);
    remove.disabled = state.task.running;
    name.textContent = name.title = newName;
    before.textContent = factsOf(item.width, item.height, formatOfType(item.type) || item.extension, item.blob.size);
    arrow.textContent = isRtl() ? '←' : '→';
    afterText.textContent = result ? factsOf(result.width, result.height, formatOfType(result.blob.type) || plan.format, result.blob.size) : factsOf(plan.width, plan.height, plan.format, 0);
    after.classList.toggle('smaller', !!result && result.blob.size <= item.blob.size);
    after.classList.toggle('larger', !!result && result.blob.size > item.blob.size);
    after.hidden = !!item.error;
    problem.textContent = item.error;
    problem.hidden = !item.error;
  };
  return { element, update };
}
/** A picture opened alone in the photo editor (photo-editor.js), in a tab of its own: the batch keeps it as it is. */
function editImage(item) {
  return openPhotoEditor(item.blob, { name: item.name, extension: item.extension });
}
/** The cards: ← → ↑ ↓ go from one to another (↑ ↓ a row), Home / End the first and last, Delete removes one, E edits it. */
function cardKeys(event) {
  const element = event.target.closest('.card[data-id]');
  if (!element || event.target !== element) return;
  const cards = [...elements.cards.children], index = cards.indexOf(element);
  const columns = Math.max(1, cards.filter((each) => each.offsetTop === cards[0].offsetTop).length);
  const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
  const moves = { [forward]: 1, [backward]: -1, ArrowDown: columns, ArrowUp: -columns, Home: -Infinity, End: Infinity };
  if (event.key in moves) {
    const to = clamp(index + moves[event.key], 0, cards.length - 1);
    cards[Number.isFinite(to) ? to : 0].focus();
  } else if (event.key === 'Delete' || event.key === 'Backspace') removeImage(Number(element.dataset.id));
  else if ((event.key === 'e' || event.key === 'E') && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const item = state.items.find((each) => each.id === Number(element.dataset.id));
    if (item) editImage(item);
  } else return;
  event.preventDefault();
}
elements.cards.addEventListener('keydown', cardKeys);
function drawCards() {
  if (!state.items.some((item) => item.id === state.focusId)) state.focusId = state.items[0]?.id || 0;
  const inside = elements.cards.contains(document.activeElement);
  const names = newNames();
  for (const id of cardsMade.keys()) if (!state.items.some((item) => item.id === id)) cardsMade.delete(id);
  const shown = state.items.map((item, index) => {
    if (!cardsMade.has(item.id)) cardsMade.set(item.id, card(item));
    const made = cardsMade.get(item.id);
    made.update(index, names[index]);
    return made.element;
  });
  if (shown.length !== elements.cards.children.length || shown.some((element, index) => elements.cards.children[index] !== element)) elements.cards.replaceChildren(...shown);
  if (inside || state.refocus) cardsMade.get(state.focusId)?.element.focus();
  state.refocus = false;
}

// ------------------------------------------------------------------------------------------------------- the settings
function panel(testid, iconName, title, ...children) {
  const section = makeElement('section', 'tool-section open panel', '', testid);
  const heading = makeElement('h2', 'panel-title', '', `${testid}-title`);
  heading.append(icon(iconName), makeElement('span', '', title, `${testid}-title-text`));
  const body = makeElement('div', 'tool-body', '', `${testid}-body`);
  body.append(...children);
  section.append(heading, body);
  return section;
}
function patternField() {
  const wrap = makeElement('label', 'field', '', 'images-pattern-field');
  const input = makeElement('input', '', '', 'images-pattern');
  Object.assign(input, { type: 'text', spellcheck: false, autocomplete: 'off', value: settings.pattern });
  input.dir = 'auto';
  input.addEventListener('input', () => { settings.pattern = input.value; if (!state.task.running) state.task.message = ''; refresh(); });
  wrap.append(makeElement('span', '', translate('imagesPattern'), 'images-pattern-text'), input);
  const tokens = makeElement('div', 'tokens', '', 'images-tokens');
  tokens.setAttribute('role', 'group');
  tokens.setAttribute('aria-label', translate('imagesTokens'));
  for (const token of RENAME_TOKENS) {
    const button = makeElement('button', 'token', token, 'images-token');
    button.type = 'button';
    button.dir = 'ltr';
    button.title = translate('imagesTokenAdd', { token });
    button.addEventListener('click', () => {
      const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + token + input.value.slice(end);
      input.focus();
      input.setSelectionRange(start + token.length, start + token.length);
      input.dispatchEvent(new Event('input'));
    });
    tokens.append(button);
  }
  arrowKeys.rovingFocus(tokens, { items: 'button' });
  const preview = makeElement('ol', 'rename-preview', '', 'images-rename-preview');
  preview.setAttribute('aria-label', translate('imagesRenamePreview'));
  syncs.push(() => {
    if (document.activeElement !== input) input.value = settings.pattern;
    const names = newNames();
    const shown = state.items.slice(0, PREVIEW_NAMES).map((item, index) => {
      const line = makeElement('li', '', '', 'images-rename-line');
      line.append(makeElement('span', 'old-name', `${item.name}.${item.extension}`, 'images-rename-old'), makeElement('span', 'arrow', isRtl() ? '←' : '→', 'images-rename-arrow'),
        makeElement('span', 'new-name', names[index], 'images-rename-new'));
      return line;
    });
    if (state.items.length > PREVIEW_NAMES) shown.push(makeElement('li', 'more', translate('imagesMore', { count: state.items.length - PREVIEW_NAMES }), 'images-rename-more'));
    preview.replaceChildren(...shown);
  });
  return [wrap, tokens, preview];
}
function progressPart() {
  const task = state.task;
  const progress = makeElement('div', 'export-progress', '', 'images-progress');
  const bar = makeElement('div', 'bar', '', 'images-progress-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-label', translate('imagesSaveTitle'));
  bar.append(makeElement('i', '', '', 'images-progress-fill'));
  const text = makeElement('span', 'progress-text', '', 'images-progress-text');
  const cancel = makeElement('button', 'tool wide small', translate('cancel'), 'images-cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => task.controller?.abort());
  const line = makeElement('div', 'progress-line', '', 'images-progress-line');
  line.append(text, cancel);
  progress.append(bar, line);
  const outcome = makeElement('p', 'hint', '', 'images-outcome');
  outcome.setAttribute('role', 'status');
  syncs.push(() => {
    const percent = task.total ? Math.round((task.done / task.total) * 100) : 0;
    progress.hidden = !task.running;
    bar.firstChild.style.width = `${percent}%`;
    bar.setAttribute('aria-valuenow', String(percent));
    text.textContent = translate('imagesWorking', { done: task.done, count: task.total });
    outcome.textContent = task.running ? '' : task.message;
    outcome.className = task.problem ? 'problem' : 'hint';
    outcome.hidden = task.running || !task.message;
  });
  return [progress, outcome];
}
function buildTools() {
  const formats = () => [
    { value: 'keep', label: translate('imagesFormatKeep') },
    ...Object.keys(IMAGE_FORMATS).map((format) => ({
      value: format, label: FORMAT_NAMES[format], disabled: !state.writable.includes(format),
      title: state.writable.includes(format) ? '' : translate('imagesCantWrite', { format: FORMAT_NAMES[format] }),
    })),
  ];
  const lossy = () => state.items.some((item) => IMAGE_FORMATS[planOf(item).format].lossy);
  const modes = () => RESIZE_MODES.map((mode) => ({ value: mode, label: translate(RESIZE_LABELS[mode]) }));
  const outputs = () => Object.keys(OUTPUT_LABELS).map((output) => ({ value: output, label: translate(OUTPUT_LABELS[output]) }));
  const sizeRow = row('images-size-row',
    numberField('images-width', translate('studioWidth'), { min: 0, max: 16384, step: 1 }, () => settings.width, (value) => changeSetting(() => { settings.width = Math.round(value); })),
    numberField('images-height', translate('studioHeight'), { min: 0, max: 16384, step: 1 }, () => settings.height, (value) => changeSetting(() => { settings.height = Math.round(value); })),
  );
  const percentRow = row('images-percent-row',
    numberField('images-percent', translate('imagesPercent'), { min: 1, max: 400, step: 1 }, () => settings.percent, (value) => changeSetting(() => { settings.percent = value; })));
  const saveButton = makeElement('button', 'primary export-button', '', 'images-save');
  saveButton.type = 'button';
  saveButton.addEventListener('click', saveAll);
  elements.tools.append(
    panel('images-format-panel', 'format', translate('imagesFormat'),
      choice('images-format', translate('imagesFormat'), formats, () => settings.format, (value) => changeSetting(() => { settings.format = value; }), 'wrap small'),
      note('images-format-note', () => (state.writable.includes('avif') ? '' : translate('imagesCantWrite', { format: 'AVIF' }))),
      row('images-quality-row', numberField('images-quality', translate('studioQuality'), { min: 10, max: 100, step: 1 }, () => settings.quality,
        (value) => changeSetting(() => { settings.quality = Math.round(value); }), () => !lossy()))),
    panel('images-resize-panel', 'resize', translate('imagesResize'),
      choice('images-resize', translate('imagesResize'), modes, () => settings.resizeMode, (value) => changeSetting(() => { settings.resizeMode = value; }), 'wrap small'),
      sizeRow, percentRow,
      note('images-resize-note', () => ({ fit: translate('imagesResizeFitNote'), exact: translate('imagesResizeExactNote') })[settings.resizeMode] || ''),
      toggle('images-upscale', translate('imagesUpscale'), () => settings.upscale, (value) => changeSetting(() => { settings.upscale = value; }), () => settings.resizeMode === 'none')),
    panel('images-metadata-panel', 'metadata', translate('imagesMetadata'),
      toggle('images-strip', translate('imagesStrip'), () => settings.strip, (value) => changeSetting(() => { settings.strip = value; })),
      note('images-strip-note', () => translate(settings.strip ? 'imagesStripNote' : 'imagesKeepNote'))),
    panel('images-rename-panel', 'rename', translate('imagesRename'), ...patternField()),
    panel('images-save-panel', 'save', translate('imagesSaveTitle'),
      caption('images-output-caption', translate('imagesOutput')),
      choice('images-output', translate('imagesOutput'), outputs, () => settings.output, (value) => { settings.output = value; refresh(); }, 'wrap small'),
      saveButton, ...progressPart(),
      makeElement('p', 'hint local-note', translate('imagesLocalNote'), 'images-local-note')),
  );
  syncs.push(() => {
    sizeRow.hidden = !['fit', 'exact'].includes(settings.resizeMode);
    percentRow.hidden = settings.resizeMode !== 'percent';
    const count = state.items.filter((item) => !item.error).length;
    saveButton.textContent = settings.output === 'zip' ? translate('imagesSaveZip', { count }) : translate('imagesSave', { count });
    saveButton.disabled = state.task.running || !count;
  });
}

// ------------------------------------------------------------------------------------------------------- the page
function refresh() {
  for (const sync of syncs) sync();
  drawCards();
  const total = state.items.reduce((sum, item) => sum + item.blob.size, 0);
  elements.count.textContent = translate('imagesCount', { count: state.items.length, size: `\u2066${bytes(total)}\u2069` });
  elements.count.hidden = !state.items.length;
}
function show() {
  const any = state.items.length > 0;
  elements.start.hidden = any;
  elements.editor.hidden = !any;
  if (any && !elements.tools.childElementCount) { buildTools(); refresh(); }
}
function addFiles(files) {
  addImages(files.map((file) => ({ blob: file, name: nameOf(file.name), extension: extensionOf(file.name), date: file.lastModified || 0 })));
}

document.querySelector('.logo').append(icon('logo', 18));
document.querySelector('.local').prepend(icon('lock', 14));
elements.add.prepend(icon('add', 15));
document.querySelector('[data-testid="images-studio-link"]').prepend(icon('studio', 15));
document.querySelector('[data-testid="images-photo-editor-link"]').prepend(icon('edit', 15));
elements.add.addEventListener('click', () => elements.fileInput.click());
elements.choose.addEventListener('click', () => elements.fileInput.click());
elements.fileInput.addEventListener('change', () => {
  const files = [...elements.fileInput.files];
  elements.fileInput.value = '';
  addFiles(files);
});
document.addEventListener('dragover', (event) => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (event) => {
  document.body.classList.remove('dragging');
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length) return;
  event.preventDefault();
  addFiles(files);
});
addEventListener('pagehide', () => { measurer.stop(); state.task.controller?.abort(); });

state.writable = await writableFormats();
const key = new URLSearchParams(location.search).get('files');
if (key) {
  const files = await getFiles(key);
  if (files.length) addImages(files);
  else { elements.status.textContent = translate('imagesGone'); elements.status.classList.add('problem'); }
}
show();

export { state, settings, addImages, removeImage, saveAll, newNames, planOf, refresh, changeSetting };
