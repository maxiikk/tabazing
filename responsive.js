// Responsive views (markup/responsive.html), a page tool: one page shown at several screen sizes side by side, each in a frame
// as wide and as tall as that screen (the page's own layout rules apply to it as on that screen), drawn smaller to fit. Its
// address comes as ?url=; another can be typed. Each view can be turned sideways, reloaded or removed; screen sizes are added
// from a list or typed. Which show is kept (utils/responsive-devices.js). Pages that refuse to be framed are let while this
// page is open (a port to the background: utils/responsive-tabs.js).
import { RESPONSIVE_PORT } from './utils/constants.js';
import { loadLang, localizePage } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { DEVICES, VIEWS_MAX, ZOOMS, cleanViews, viewSize, sizeText, scaleFor, pageAddress, getViews, saveViews } from './utils/responsive-devices.js';
import './utils/arrow-keys.js';

const arrowKeys = globalThis.__tabazingArrowKeys;
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads';
const ALLOW = 'clipboard-write; fullscreen';
const VIEW_HEADER = 44; // px: a view's header and the gaps around it, taken off the stage's height when the views fit it

const byId = (id) => document.getElementById(id);
const stage = byId('stage'), address = byId('address'), zoomSelect = byId('zoom'), addSelect = byId('add'), custom = byId('custom'), notice = byId('notice');
const make = (tag, className, testid, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.dataset.testid = testid;
  if (text != null) element.textContent = text;
  return element;
};
const ICONS = {
  rotate: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="6" width="8" height="8" rx="1.2" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M7.5 2.5a5.5 5.5 0 0 1 6 5.5M13.5 8l-1.6-1.4M13.5 8l1.2-1.7" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round"/></svg>',
  reload: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13.2 8.2A5.2 5.2 0 1 1 11.6 4.4M13.2 2.4v3.2H10" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  open: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  remove: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};
function iconButton(testid, icon, label, action) {
  const button = make('button', 'tool small', testid);
  button.type = 'button';
  button.innerHTML = ICONS[icon];
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', action);
  return button;
}

const view = { url: '', views: [], zoom: 'fit' };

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

// The port that lets the frames load pages that refuse to be framed. It drops when the background's worker is stopped:
// connected again, the worker keeps the rules it had.
function holdPort() {
  const port = chrome.runtime.connect({ name: RESPONSIVE_PORT });
  port.onMessage.addListener((message) => { if (message && message.ok === false) say(translate('responsiveFramingOff')); });
  port.onDisconnect.addListener(() => setTimeout(holdPort, 200));
}
function say(text) { notice.textContent = text; notice.hidden = !text; }

// ---------------------------------------------------------------------------------------------------- the toolbar
function fillToolbar() {
  for (const zoom of ZOOMS) {
    const option = make('option', '', 'responsive-zoom-option', zoom === 'fit' ? translate('responsiveZoomFit') : translate('responsiveZoomPercent', { percent: Number(zoom) }));
    option.value = zoom;
    zoomSelect.append(option);
  }
  zoomSelect.value = view.zoom;
  zoomSelect.addEventListener('change', () => { view.zoom = zoomSelect.value; layout(); });
  fillAddList();
  addSelect.addEventListener('change', () => {
    const chosen = addSelect.value;
    addSelect.value = '';
    if (chosen === 'custom') { custom.hidden = false; byId('custom-width').focus(); return; }
    if (chosen) addView({ device: chosen, rotated: false });
  });
  custom.addEventListener('submit', (event) => {
    event.preventDefault();
    const width = Number(byId('custom-width').value), height = Number(byId('custom-height').value);
    if (!width || !height) return;
    addView({ device: 'custom', rotated: false, width, height });
    custom.hidden = true;
  });
  byId('address-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const url = pageAddress(address.value);
    address.setAttribute('aria-invalid', url ? 'false' : 'true');
    if (url) show(url);
  });
  byId('reload-all').addEventListener('click', () => { for (const frame of stage.querySelectorAll('iframe')) loadFrame(frame); });
}
function fillAddList() {
  addSelect.replaceChildren();
  const first = make('option', '', 'responsive-add-option', translate('responsiveAdd'));
  first.value = '';
  addSelect.append(first);
  for (const device of DEVICES) {
    const option = make('option', '', 'responsive-add-option', translate('responsiveDevice', { name: translate(device.label), size: sizeText(device) }));
    option.value = device.id;
    addSelect.append(option);
  }
  const option = make('option', '', 'responsive-add-option', translate('responsiveCustom'));
  option.value = 'custom';
  addSelect.append(option);
  addSelect.disabled = view.views.length >= VIEWS_MAX;
}

// ------------------------------------------------------------------------------------------------------ the views
function show(url) {
  view.url = url;
  say('');
  address.value = url;
  history.replaceState(null, '', '?url=' + encodeURIComponent(url));
  let host = url;
  try { host = new URL(url).host; } catch {}
  document.title = translate('responsivePageTitle', { site: host });
  for (const frame of stage.querySelectorAll('iframe')) loadFrame(frame);
}
const loadFrame = (frame) => { frame.src = 'about:blank'; requestAnimationFrame(() => { frame.src = view.url; }); };

function labelOf(item) {
  const device = DEVICES.find((each) => each.id === item.device);
  return device ? translate(device.label) : translate('responsiveCustomName');
}
function drawViews() {
  stage.replaceChildren(...view.views.map((item, index) => drawView(item, index)));
  if (!view.views.length) stage.append(make('p', 'empty', 'responsive-empty', translate('responsiveEmpty')));
  fillAddList();
  layout();
}
function drawView(item, index) {
  const size = viewSize(item);
  const card = make('section', 'view', 'responsive-view');
  card.setAttribute('aria-label', translate('responsiveDevice', { name: labelOf(item), size: sizeText(size) }));
  const head = make('header', 'view-head', 'responsive-view-head');
  const names = make('span', 'view-names', 'responsive-view-names');
  names.append(make('span', 'view-name', 'responsive-view-name', labelOf(item)), make('span', 'view-size', 'responsive-view-size', sizeText(size)));
  const actions = make('span', 'view-actions', 'responsive-view-actions');
  const rotate = iconButton('responsive-view-rotate', 'rotate', translate('responsiveRotate'), () => { item.rotated = !item.rotated; keep(); drawViews(); });
  rotate.setAttribute('aria-pressed', String(item.rotated));
  actions.append(rotate,
    iconButton('responsive-view-reload', 'reload', translate('responsiveReload'), () => loadFrame(card.querySelector('iframe'))),
    iconButton('responsive-view-open', 'open', translate('responsiveOpenTab'), () => chrome.tabs.create({ url: view.url }).catch(() => {})),
    iconButton('responsive-view-remove', 'remove', translate('responsiveRemove'), () => { view.views.splice(index, 1); keep(); drawViews(); }));
  head.append(names, actions);
  actions.setAttribute('role', 'toolbar');
  actions.setAttribute('aria-label', card.getAttribute('aria-label'));
  arrowKeys.rovingFocus(actions, { keyOf: (button) => button.dataset.testid });
  const box = make('div', 'view-box', 'responsive-view-box');
  const frame = make('iframe', 'view-frame', 'responsive-view-frame');
  frame.setAttribute('sandbox', SANDBOX);
  frame.setAttribute('allow', ALLOW);
  frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  frame.title = translate('responsiveDevice', { name: labelOf(item), size: sizeText(size) });
  frame.width = size.width;
  frame.height = size.height;
  if (view.url) frame.src = view.url;
  box.append(frame);
  card.append(head, box);
  card.dataset.width = size.width;
  card.dataset.height = size.height;
  return card;
}
// Each view drawn at the zoom chosen: its frame keeps the screen's size (what the page lays itself out for), scaled down.
function layout() {
  const scale = scaleFor(view.views, view.zoom, stage.clientHeight, VIEW_HEADER);
  for (const card of stage.querySelectorAll('.view')) {
    const width = Number(card.dataset.width), height = Number(card.dataset.height);
    const box = card.querySelector('.view-box'), frame = card.querySelector('iframe');
    box.style.inlineSize = Math.round(width * scale) + 'px';
    box.style.blockSize = Math.round(height * scale) + 'px';
    frame.style.transform = `scale(${scale})`;
  }
}
function addView(item) {
  if (view.views.length >= VIEWS_MAX) return;
  view.views.push(...cleanViews([item]));
  keep();
  drawViews();
  stage.lastElementChild?.scrollIntoView({ inline: 'end', behavior: 'smooth' });
}
const keep = () => saveViews(view.views);

view.views = await getViews();
fillToolbar();
drawViews();
holdPort();
const asked = pageAddress(new URLSearchParams(location.search).get('url'));
if (asked) show(asked); else { address.focus(); say(translate('responsiveNoAddress')); }
new ResizeObserver(() => layout()).observe(stage);

