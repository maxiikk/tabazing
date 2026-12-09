// The download manager: every download of the browser (chrome.downloads), in one list with the media downloader's own jobs
// above it (download.js, the same page). A list or a grid, found, filtered, sorted and grouped (utils/download-manager.js),
// drawn only where it shows (thousands of rows stay smooth) and kept live: the browser's events, and the running ones asked
// again twice a second for their progress. Each download can be paused, resumed, cancelled, tried again, opened, shown in
// its folder, deleted, taken off the list, copied, or downloaded again; several at once (Shift / Ctrl, the bar above the
// list), from its buttons, its menu (right-click, ⋯, Shift+F10) or the keyboard. Settings (the page's dialog, or the
// switcher's Settings -> Downloads) are the shared prefs; the rules that route new downloads into folders are edited here
// and applied by the background (utils/download-watch.js), and so are the automatic download rules (utils/auto-rules-runner.js).
import { MESSAGE, KEY, downloadJobKey } from './utils/constants.js';
import { localizePage, loadLang, uiLang, isRtl } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences, updatePreferences, getFavicons } from './utils/store.js';
import { IS_FIREFOX } from './utils/browser.js';
import { faviconHost } from './utils/favicons.js';
import {
  FILE_TYPES, STATE_FILTERS, TYPE_FILTERS, DATE_RANGES, SORTS, GROUPS, DOWNLOAD_COLUMNS, DOWNLOAD_DENSITIES, DOWNLOAD_SETTINGS, RULE_CONDITIONS,
  CONFLICT_ACTIONS, RULE_TOKENS, RULES_MAX, ENDED_STATES, describeDownload, fractionOf, filterDownloads, sortDownloads, groupDownloads, createSpeedTracker,
  summarize, cleanRules, regexOf, routeDownload, downloadPreferences, extensionOf, startOfDay,
} from './utils/download-manager.js';
import { keptFile, openInStudio, openStudioPage } from './utils/studio-handoff.js';
import { formatSize, statusLine, SETTING_LABELS, SETTING_NOTE_LABELS, SECTION_LABELS, choiceText, galleryProgressText } from './utils/download-texts.js';
import { AUTO_COLLECT, AUTO_WHEN, AUTO_RULE_LIMITS, isValidRegex, cleanHost } from './utils/auto-rules.js';
import { cleanPlan, timeOfDay, localMinute } from './utils/download-schedule.js';
import { formatDuration } from './utils/media-files.js';
import './utils/arrow-keys.js';
import './utils/draggable.js'; // (a classic script: it sets globalThis.__tabazingDraggable)

const arrowKeys = globalThis.__tabazingArrowKeys;

await loadLang();
localizePage();

const POLL_MILLISECONDS = 500;
const UNDO_MILLISECONDS = 6000;
const TOAST_MILLISECONDS = 6000;
const OVERSCAN_PIXELS = 480;
const HEADER_HEIGHT = 40;
const ROW_HEIGHTS = { comfortable: 64, compact: 44 };
const CARD_WIDTH = 188, CARD_HEIGHT = 236, CARD_GAP = 12;
const NARROW_WIDTH = 640; // below this the list shows no columns, only the name and status
const COLUMN_WIDTHS = { site: 'minmax(120px, 180px)', size: '92px', date: '128px', type: '96px' };
const LIGHT_THEMES = ['light', 'paper'];
const SEARCH_LIMIT = 10000;
const RETRYABLE = /^(https?|ftp):/i;
const FALLBACK_FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="#8d98ab" stroke-width="1.2"><circle cx="8" cy="8" r="6.4"/><path d="M1.6 8h12.8M8 1.6c1.9 1.8 2.9 4 2.9 6.4S9.9 12.6 8 14.4C6.1 12.6 5.1 10.4 5.1 8S6.1 3.4 8 1.6z"/></svg>');

// --------------------------------------------------------------------------------------------------------- the pieces
const byId = (id) => document.getElementById(id);
const elements = {
  manager: byId('manager'), media: byId('media'), rows: byId('rows'), columnHead: byId('column-head'), empty: byId('manager-empty'), emptyText: byId('manager-empty-text'),
  emptyClear: byId('manager-empty-clear'), search: byId('search'), state: byId('filter-state'), type: byId('filter-type'), date: byId('filter-date'), dateRange: byId('date-range'),
  dateFrom: byId('date-from'), dateTo: byId('date-to'), site: byId('filter-site'), clearFilters: byId('clear-filters'), sort: byId('sort'), direction: byId('direction'), group: byId('group'),
  viewList: byId('view-list'), viewGrid: byId('view-grid'), display: byId('display-button'), bulk: byId('bulk'), bulkCount: byId('bulk-count'), bulkButtons: byId('bulk-buttons'),
  bulkClear: byId('bulk-clear'), clearFinished: byId('clear-finished'), rules: byId('rules-button'), autoRules: byId('auto-rules-button'), settings: byId('settings-button'), live: byId('live'), toasts: byId('toasts'),
  statActive: byId('stat-active'), statActiveDetail: byId('stat-active-detail'), statActiveBar: byId('stat-active-bar'), statToday: byId('stat-today'),
  statTodayDetail: byId('stat-today-detail'), statDisk: byId('stat-disk'), statDiskDetail: byId('stat-disk-detail'),
};

const state = {
  items: new Map(), // id -> the browser's DownloadItem, kept up to date
  records: new Map(), // id -> describeDownload(item) (dropped when its item changes)
  sources: {}, // download id -> the media downloader's job it was saved from (KEY.DOWNLOAD_SOURCES)
  preferences: downloadPreferences({}), theme: 'system',
  filters: { query: '', state: 'all', type: 'all', site: '', range: 'any', from: 0, to: 0 },
  selected: new Set(), anchor: null, focused: null, // the chosen ones, where Shift's range starts, the one the keyboard is on
  hidden: new Set(), // taken off the list, until Undo has had its time
  order: [], lines: [], offsets: [], height: 0, columns: 1, layoutKey: '', sites: '',
  mediaPercent: -1, loaded: false,
};
const speeds = createSpeedTracker();
const fileIcons = new Map(); // id -> the browser's icon for its file ('' none)
const nodes = new Map(); // a line's key -> its element, while drawn
let favicons = {};
let dirty = true;

const makeElement = (tag, className, text, testid) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  if (testid) element.dataset.testid = testid;
  return element;
};
const ICON_PATHS = {
  pause: 'M5.5 3.5v9M10.5 3.5v9', resume: 'M5 3.2v9.6L12.8 8z', cancel: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6', retry: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.6v3h-3',
  open: 'M9 2.5h4.5V7M13.5 2.5l-6 6M12 9.5v4H2.5V4h4', show: 'M2 4.5h4.5L8 6h6v6.5H2z', delete: 'M3 4.5h10M6.4 4.5V3h3.2v1.5M4.5 4.5l.6 9h5.8l.6-9',
  remove: 'M2.5 4h11M2.5 8h6M2.5 12h4.5M10.5 10l3 3M13.5 10l-3 3', copyLink: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.9.9M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.9-.9',
  copyName: 'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7', source: 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM1.8 8h12.4M8 1.8c1.8 1.7 2.7 3.8 2.7 6.2S9.8 12.5 8 14.2C6.2 12.5 5.3 10.4 5.3 8S6.2 3.5 8 1.8z',
  stop: 'M4 4h8v8H4z', again: 'M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.2h10', keep: 'M8 1.8 13 3.6v4c0 3-2.2 5.4-5 6.6-2.8-1.2-5-3.6-5-6.6v-4zM5.6 8l1.7 1.7 3.2-3.4',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01', close: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6', up: 'M8 12.5v-9M4.5 7 8 3.5 11.5 7', down: 'M8 3.5v9M4.5 9 8 12.5 11.5 9',
  studio: 'M2.5 4.5h11v7h-11zM5 2.5v2M8 2.5v2M11 2.5v2M5 11.5v2M8 11.5v2M11 11.5v2M7 6.6v2.8L9.4 8z',
  plus: 'M8 3v10M3 8h10', check: 'M3 8.5l3 3 7-7', warning: 'M8 2 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1',
};
function svgIcon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', name === 'more' ? '2.6' : '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
// A button: its text, or only an icon (its name then for screen readers and the tooltip, with its shortcut).
function makeButton(testid, label, { icon = '', className = 'button', hint = '', iconOnly = false, run = null } = {}) {
  const button = makeElement('button', className + (iconOnly ? ' icon' : ''), '', testid);
  button.type = 'button';
  if (icon) button.append(svgIcon(icon));
  if (iconOnly) button.setAttribute('aria-label', label);
  else button.append(makeElement('span', '', label, testid + '-label'));
  button.title = hint ? `${label} (${hint})` : label;
  if (hint) button.setAttribute('aria-keyshortcuts', hint.replace(/^Ctrl\+/, 'Control+'));
  if (run) button.addEventListener('click', run);
  return button;
}
const size = (count, perSecond = false) => formatSize(count, uiLang(), perSecond);

// --------------------------------------------------------------------------------------------------------- the look
const lightQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
function applyLook() {
  const light = LIGHT_THEMES.includes(state.theme) || (state.theme === 'system' && !!lightQuery && lightQuery.matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const { downloadView, downloadDensity } = state.preferences;
  elements.manager.dataset.view = downloadView;
  elements.manager.dataset.density = downloadDensity;
  for (const button of [elements.viewList, elements.viewGrid]) button.setAttribute('aria-checked', String(button.dataset.view === downloadView));
}
if (lightQuery) lightQuery.addEventListener('change', applyLook);
async function readPreferences() {
  const stored = await getPreferences().catch(() => ({}));
  applyAccent(stored.accent);
  state.theme = stored.theme || 'system';
  const before = state.preferences;
  state.preferences = downloadPreferences(stored);
  applyLook();
  syncControls();
  if (JSON.stringify(before) !== JSON.stringify(state.preferences)) { nodes.forEach((node) => node.remove()); nodes.clear(); invalidate(); }
}
function savePreferences(patch) {
  state.preferences = { ...state.preferences, ...patch };
  applyLook();
  syncControls();
  nodes.forEach((node) => node.remove());
  nodes.clear();
  invalidate();
  updatePreferences(patch).catch(() => {});
}

// --------------------------------------------------------------------------------------------------------- the toolbar
function fillSelect(select, choices, text) {
  select.replaceChildren(...choices.map((value) => {
    const option = makeElement('option', '', text(value), select.dataset.testid + '-option');
    option.value = String(value);
    return option;
  }));
}
fillSelect(elements.state, STATE_FILTERS, (value) => translate('managerState', { state: value }));
fillSelect(elements.type, TYPE_FILTERS, (value) => translate('managerType', { type: value }));
fillSelect(elements.date, DATE_RANGES, (value) => translate('managerDate', { range: value }));
fillSelect(elements.sort, SORTS, (value) => choiceText('downloadSort', value));
fillSelect(elements.group, GROUPS, (value) => choiceText('downloadGroup', value));
elements.viewList.setAttribute('aria-label', translate('managerChoice', { choice: 'list' }));
elements.viewList.title = translate('managerChoice', { choice: 'list' });
elements.viewGrid.setAttribute('aria-label', translate('managerChoice', { choice: 'grid' }));
elements.viewGrid.title = translate('managerChoice', { choice: 'grid' });

// The toolbar shows the settings in use and the filters chosen.
function syncControls() {
  const { downloadSort, downloadSortDirection, downloadGroup } = state.preferences;
  elements.sort.value = downloadSort;
  elements.group.value = downloadGroup;
  const label = translate('managerChoice', { choice: downloadSortDirection });
  elements.direction.title = label;
  elements.direction.setAttribute('aria-label', label);
  elements.direction.dataset.direction = downloadSortDirection;
  const { filters } = state;
  elements.state.value = filters.state;
  elements.type.value = filters.type;
  elements.date.value = filters.range;
  elements.dateRange.hidden = filters.range !== 'custom';
  const filtered = !!(filters.query.trim() || filters.state !== 'all' || filters.type !== 'all' || filters.site || filters.range !== 'any');
  elements.clearFilters.hidden = !filtered;
  for (const select of [elements.state, elements.type, elements.date, elements.site]) select.classList.toggle('on', select.value !== select.options[0]?.value);
}
// The sites of the list, those with the most downloads first.
function syncSites(records) {
  const counts = new Map();
  for (const record of records) if (record.site) counts.set(record.site, (counts.get(record.site) || 0) + 1);
  const sites = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 200).map(([site]) => site);
  if (state.filters.site && !sites.includes(state.filters.site)) sites.unshift(state.filters.site);
  const signature = sites.join('\n');
  if (signature === state.sites) return;
  state.sites = signature;
  fillSelect(elements.site, ['', ...sites], (site) => site || translate('managerAllSites'));
  elements.site.value = state.filters.site;
}
function setFilters(patch) {
  Object.assign(state.filters, patch);
  syncControls();
  invalidate();
}
let searchTimer = 0;
elements.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => setFilters({ query: elements.search.value }), 120);
});
elements.search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && elements.search.value) { event.preventDefault(); event.stopPropagation(); elements.search.value = ''; setFilters({ query: '' }); }
  else if (event.key === 'ArrowDown' && state.order.length) { event.preventDefault(); focusRecord(state.focused ?? state.order[0].id); }
});
elements.state.addEventListener('change', () => setFilters({ state: elements.state.value }));
elements.type.addEventListener('change', () => setFilters({ type: elements.type.value }));
elements.site.addEventListener('change', () => setFilters({ site: elements.site.value }));
elements.date.addEventListener('change', () => {
  setFilters({ range: elements.date.value });
  if (elements.date.value === 'custom') elements.dateFrom.focus();
});
const dayOf = (value) => (value ? new Date(`${value}T00:00`).getTime() || 0 : 0);
elements.dateFrom.addEventListener('change', () => setFilters({ from: dayOf(elements.dateFrom.value) }));
elements.dateTo.addEventListener('change', () => setFilters({ to: dayOf(elements.dateTo.value) }));
function clearFilters() {
  elements.search.value = '';
  elements.dateFrom.value = elements.dateTo.value = '';
  setFilters({ query: '', state: 'all', type: 'all', site: '', range: 'any', from: 0, to: 0 });
  elements.site.value = '';
}
elements.clearFilters.addEventListener('click', () => { clearFilters(); elements.search.focus(); });
elements.emptyClear.addEventListener('click', () => { clearFilters(); elements.search.focus(); });
elements.sort.addEventListener('change', () => savePreferences({ downloadSort: elements.sort.value }));
elements.group.addEventListener('change', () => savePreferences({ downloadGroup: elements.group.value }));
elements.direction.addEventListener('click', () => savePreferences({ downloadSortDirection: state.preferences.downloadSortDirection === 'descending' ? 'ascending' : 'descending' }));
for (const button of [elements.viewList, elements.viewGrid]) button.addEventListener('click', () => savePreferences({ downloadView: button.dataset.view }));
arrowKeys.rovingFocus(elements.viewList.parentElement, { orientation: 'both', wrap: true, select: true, current: (buttons) => buttons.find((button) => button.getAttribute('aria-checked') === 'true') });
arrowKeys.rovingFocus(elements.bulk, { items: 'button', keyOf: (button) => button.dataset.testid });
arrowKeys.rovingFocus(elements.columnHead, { items: 'button', keyOf: (button) => button.dataset.field });
// The look of the list: its density, its columns, the pictures' previews.
elements.display.addEventListener('click', () => {
  const { downloadDensity, downloadColumns, downloadPreviews } = state.preferences;
  openMenu([
    { heading: translate('downloadSettingDensity') },
    ...DOWNLOAD_DENSITIES.map((density) => ({ label: choiceText('downloadDensity', density), radio: true, checked: downloadDensity === density, run: () => savePreferences({ downloadDensity: density }) })),
    null, { heading: translate('downloadSettingColumns') },
    ...DOWNLOAD_COLUMNS.map((column) => ({
      label: choiceText('downloadColumns', column), checked: downloadColumns.includes(column), keepOpen: true,
      run: () => savePreferences({ downloadColumns: DOWNLOAD_COLUMNS.filter((each) => (each === column ? !state.preferences.downloadColumns.includes(each) : state.preferences.downloadColumns.includes(each))) }),
    })),
    null, { label: translate('downloadSettingPreviews'), checked: downloadPreviews, keepOpen: true, run: () => savePreferences({ downloadPreviews: !state.preferences.downloadPreviews }) },
  ], { anchor: elements.display, label: translate('managerDisplay') });
});

// -------------------------------------------------------------------------------------------------- the downloads
// A private window's downloads show only in a private window, the others' only outside one (as the browser keeps them apart).
const ownProfile = (item) => !!(item && item.incognito) === !!(chrome.extension && chrome.extension.inIncognitoContext);
async function loadDownloads() {
  const [items, stored] = await Promise.all([
    chrome.downloads.search({ orderBy: ['-startTime'], limit: SEARCH_LIMIT }).catch(() => []),
    chrome.storage.local.get(KEY.DOWNLOAD_SOURCES).catch(() => ({})),
  ]);
  state.sources = stored[KEY.DOWNLOAD_SOURCES] && typeof stored[KEY.DOWNLOAD_SOURCES] === 'object' ? stored[KEY.DOWNLOAD_SOURCES] : {};
  for (const item of items) if (ownProfile(item)) state.items.set(item.id, item);
  state.loaded = true;
  syncPolling();
  invalidate();
}
const jobOf = (id) => (state.sources[id] && state.sources[id].job) || null;
function recordOf(id) {
  let record = state.records.get(id);
  if (!record && state.items.has(id)) {
    record = describeDownload(state.items.get(id), jobOf(id));
    state.records.set(id, record);
  }
  return record;
}
function changed(id) {
  state.records.delete(id);
  invalidate();
}
chrome.downloads.onCreated.addListener((item) => {
  if (!ownProfile(item)) return;
  state.items.set(item.id, item);
  syncPolling();
  changed(item.id);
});
chrome.downloads.onErased.addListener((id) => {
  state.items.delete(id);
  state.selected.delete(id);
  state.hidden.delete(id);
  speeds.forget(id);
  fileIcons.delete(id);
  changed(id);
});
chrome.downloads.onChanged.addListener(async (delta) => {
  let item = state.items.get(delta.id);
  if (!item) {
    [item] = await chrome.downloads.search({ id: delta.id }).catch(() => []);
    if (!item || !ownProfile(item)) return;
    state.items.set(item.id, item);
  } else {
    for (const [key, value] of Object.entries(delta)) if (key !== 'id' && value && typeof value === 'object' && 'current' in value) item[key] = value.current;
  }
  if (delta.paused || delta.state) speeds.forget(delta.id);
  if (delta.state && delta.state.current !== 'in_progress') finished(item);
  if (delta.exists || delta.state) fileIcons.delete(delta.id);
  syncPolling();
  changed(delta.id);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.PREFERENCES]) readPreferences();
  if (area === 'local' && changes[KEY.DOWNLOAD_SOURCES]) {
    const value = changes[KEY.DOWNLOAD_SOURCES].newValue;
    state.sources = value && typeof value === 'object' ? value : {};
    state.records.clear();
    invalidate();
  }
});

// A download that finished or failed: said to screen readers, and in a note on this page when Settings ask for one.
function finished(item) {
  const record = describeDownload(item, jobOf(item.id));
  if (record.state === 'cancelled') return;
  const done = record.state === 'done';
  const text = translate(done ? 'pageToastDownloaded' : 'pageToastDownloadFailed', { name: record.name });
  announce(text);
  if (state.preferences.downloadToast && document.visibilityState !== 'hidden') {
    toast(text, done && ACTIONS.open.when(record) ? { action: translate('managerOpen'), run: () => act('open', [recordOf(item.id)]) } : {});
  }
}

// The running ones' progress: the browser says nothing of it by itself, so it is asked while any runs.
let pollTimer = 0;
function syncPolling() {
  const running = [...state.items.values()].some((item) => item.state === 'in_progress');
  if (running && !pollTimer) pollTimer = setInterval(poll, POLL_MILLISECONDS);
  else if (!running && pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
}
async function poll() {
  const fresh = await chrome.downloads.search({ state: 'in_progress' }).catch(() => []);
  const now = Date.now();
  for (const item of fresh.filter(ownProfile)) {
    const known = state.items.get(item.id);
    if (known) Object.assign(known, item); else state.items.set(item.id, item);
    if (item.paused) speeds.forget(item.id); else speeds.sample(item.id, item.bytesReceived || 0, now);
    state.records.delete(item.id);
  }
  syncPolling();
  invalidate();
}

// --------------------------------------------------------------------------------------------------------- actions
// What can be done with a download: `when` it can, its name, icon and shortcut. ACTION_LABELS: the names' keys.
const ACTION_LABELS = {
  pause: 'downloadPause', resume: 'downloadResume', cancel: 'cancel', keep: 'managerKeep', retry: 'downloadRetry', open: 'managerOpen', show: 'downloadShowFile',
  again: 'managerAgain', copyLink: 'copyLink', copyName: 'managerCopyName', source: 'managerSourcePage', remove: 'downloadRemove', delete: 'managerDeleteFile',
  studio: 'studioEditIn',
};
const ACTION_HINTS = { pause: 'Space', resume: 'Space', open: 'Enter', copyLink: 'Ctrl+C', remove: 'Delete', delete: 'Shift+Delete' };
const linkOf = (record) => (record.item.finalUrl && !/^blob:/i.test(record.item.finalUrl) ? record.item.finalUrl : record.item.url) || '';
const sourceOf = (record) => [record.item.referrer, record.job && record.job.referer].find((url) => /^https?:/i.test(url || '')) || '';
const againable = (record) => RETRYABLE.test(record.item.url || '') || (!!record.job && !record.job.zip);
const ACTIONS = {
  pause: { when: (record) => record.state === 'running' },
  resume: { when: (record) => record.state === 'paused' && record.item.canResume !== false },
  cancel: { when: (record) => ['running', 'paused', 'dangerous'].includes(record.state) },
  keep: { when: (record) => record.state === 'dangerous' && typeof chrome.downloads.acceptDanger === 'function' },
  retry: { when: (record) => ['failed', 'cancelled'].includes(record.state) && (record.item.canResume || againable(record)) },
  open: { when: (record) => record.state === 'done' },
  show: { when: (record) => ['done', 'running', 'paused'].includes(record.state) },
  again: { when: (record) => ['done', 'missing'].includes(record.state) && againable(record) },
  copyLink: { when: (record) => /^(https?|ftp|data):/i.test(linkOf(record)) },
  copyName: { when: () => true },
  source: { when: (record) => !!sourceOf(record) },
  studio: { when: (record) => record.state === 'done' && ['video', 'audio'].includes(record.type) },
  remove: { when: (record) => ENDED_STATES.includes(record.state) },
  delete: { when: (record) => record.state === 'done' },
};
// The buttons a row shows (the rest are in its menu).
const ROW_ACTIONS = { running: ['pause', 'cancel'], paused: ['resume', 'cancel'], dangerous: ['keep', 'cancel'], done: ['open', 'show'], missing: ['again', 'remove'], failed: ['retry', 'remove'], cancelled: ['retry', 'remove'] };
const MENU_ACTIONS = [['pause', 'resume', 'keep', 'cancel', 'retry'], ['open', 'show', 'studio', 'source'], ['again', 'copyLink', 'copyName'], ['remove', 'delete']];
const BULK_ACTIONS = ['pause', 'resume', 'cancel', 'retry', 'again', 'copyLink', 'remove', 'delete'];
const actionLabel = (action) => translate(ACTION_LABELS[action]);

async function act(action, records) {
  const list = records.filter((record) => record && ACTIONS[action].when(record));
  if (!list.length) return;
  const each = (call) => Promise.all(list.map((record) => call(record).catch(() => false)));
  try {
    if (action === 'pause') await each((record) => chrome.downloads.pause(record.id));
    else if (action === 'resume') await each((record) => chrome.downloads.resume(record.id));
    else if (action === 'cancel') await each((record) => chrome.downloads.cancel(record.id));
    else if (action === 'keep') await chrome.downloads.acceptDanger(list[0].id);
    else if (action === 'retry' || action === 'again') {
      const answers = await each((record) => tryAgain(record, action));
      if (answers.some((ok) => !ok)) toast(translate('actionFailed'));
    } else if (action === 'open') await Promise.all(list.slice(0, 10).map((record) => chrome.downloads.open(record.id)));
    else if (action === 'show') chrome.downloads.show(list[0].id);
    else if (action === 'copyLink') await copy(list.map(linkOf).join('\n'));
    else if (action === 'copyName') await copy(list.map((record) => record.name).join('\n'));
    else if (action === 'source') await chrome.tabs.create({ url: sourceOf(list[0]) });
    else if (action === 'studio') await editInStudio(list[0]);
    else if (action === 'remove') removeFromList(list);
    else if (action === 'delete') await deleteFiles(list);
  } catch { toast(translate('actionFailed')); }
}
// A failed one tried again (resumed where it can be), or one downloaded again: the background does it with the same address
// and page (and its rules); a file the media downloader made (from a blob: it has no address) is its job run again here.
async function tryAgain(record, action) {
  if (record.job && !record.job.zip && !RETRYABLE.test(record.item.url || '')) {
    const id = `again${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    await chrome.storage.session.set({ [downloadJobKey(id)]: { ...record.job, id, created: Date.now() } });
    if (action === 'retry') await chrome.downloads.erase({ id: record.id }).catch(() => {});
    return true;
  }
  const answer = await chrome.runtime.sendMessage({ type: MESSAGE.DOWNLOADS, action, id: record.id }).catch(() => null);
  return !!(answer && answer.ok);
}
// The file in the Media studio: the one made here a moment ago is still at hand; any other the studio asks for (a page can't
// read the disk), its name shown.
async function editInStudio(record) {
  const file = keptFile(record.id);
  if (file) await openInStudio(file.blob, file);
  else await openStudioPage(`?pick=${encodeURIComponent(record.name)}`);
}
async function copy(text) {
  await navigator.clipboard.writeText(text);
  toast(translate('managerCopied'));
}
// Taken off the list at once, for good once Undo has had its time (or when the page closes). The files stay.
const batches = new Set();
function later(list, action, message) {
  const batch = { ids: list.map((record) => record.id), action };
  if (action === 'remove') batch.ids.forEach((id) => { state.hidden.add(id); state.selected.delete(id); });
  batch.timer = setTimeout(() => settle(batch), UNDO_MILLISECONDS);
  batches.add(batch);
  invalidate();
  toast(message, {
    action: translate('undo'),
    run: () => {
      if (!batches.delete(batch)) return;
      clearTimeout(batch.timer);
      batch.ids.forEach((id) => state.hidden.delete(id));
      invalidate();
    },
  });
}
function settle(batch) {
  if (!batches.delete(batch)) return;
  clearTimeout(batch.timer);
  for (const id of batch.ids) {
    if (batch.action === 'remove') chrome.downloads.erase({ id }).catch(() => { state.hidden.delete(id); invalidate(); });
    else chrome.downloads.removeFile(id).catch(() => toast(translate('actionFailed')));
  }
}
window.addEventListener('pagehide', () => [...batches].forEach(settle));
function removeFromList(list) {
  later(list, 'remove', translate('managerRemoved', { count: list.length }));
}
// Deleted from the disk: after asking (Settings: "Ask before deleting files"), else with a moment to undo it.
async function deleteFiles(list) {
  if (!state.preferences.downloadConfirmDelete) return later(list, 'delete', translate('managerDeleted', { count: list.length }));
  const sure = await confirmDialog({
    title: translate('managerDeleteFile'), text: translate('managerConfirmDelete', { count: list.length, name: list[0].name }), confirm: translate('managerDeleteFile'),
  });
  if (!sure) return;
  const results = await Promise.all(list.map((record) => chrome.downloads.removeFile(record.id).then(() => true, () => false)));
  toast(results.every(Boolean) ? translate('managerDeleted', { count: list.length }) : translate('actionFailed'));
}
elements.clearFinished.addEventListener('click', () => {
  const ended = [...state.items.keys()].map(recordOf).filter((record) => record && ENDED_STATES.includes(record.state) && !state.hidden.has(record.id));
  if (ended.length) removeFromList(ended);
});

// ------------------------------------------------------------------------------------------------- choosing them
const selectedRecords = () => state.order.filter((record) => state.selected.has(record.id));
// The ones an action is for: those chosen, when `record` is one of them; else `record` alone.
const targetsOf = (record) => (record && !state.selected.has(record.id) ? [record] : selectedRecords().length ? selectedRecords() : record ? [record] : []);
function choose(id, { range = false, toggle = false } = {}) {
  if (range && state.anchor !== null) {
    const from = state.order.findIndex((record) => record.id === state.anchor), to = state.order.findIndex((record) => record.id === id);
    if (from >= 0 && to >= 0) {
      if (!toggle) state.selected.clear();
      state.order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((record) => state.selected.add(record.id));
    }
  } else if (toggle) {
    if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    state.anchor = id;
  } else {
    state.selected = new Set([id]);
    state.anchor = id;
  }
  state.focused = id;
  scheduleRender();
}
function clearSelection() {
  state.selected.clear();
  scheduleRender();
}
elements.bulkClear.addEventListener('click', () => { clearSelection(); focusRecord(state.focused); });

// ------------------------------------------------------------------------------------------------------- drawing
let frame = 0;
const nextFrame = (callback) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : setTimeout(callback, 16));
function scheduleRender() { if (!frame) frame = nextFrame(() => { frame = 0; render(); }); }
function invalidate() { dirty = true; scheduleRender(); }
window.addEventListener('scroll', scheduleRender, { passive: true });
window.addEventListener('resize', () => { state.layoutKey = ''; invalidate(); });

const visibleColumns = () => (elements.rows.clientWidth && elements.rows.clientWidth < NARROW_WIDTH ? [] : state.preferences.downloadColumns);
// The records found, sorted, grouped, and laid out as lines (a group's heading, a row, or a row of cards).
function compute() {
  const now = Date.now();
  const all = [];
  for (const id of state.items.keys()) if (!state.hidden.has(id)) all.push(recordOf(id));
  syncSites(all);
  const { downloadSort: sort, downloadSortDirection: direction, downloadGroup, downloadView, downloadDensity } = state.preferences;
  const shown = sortDownloads(filterDownloads(all, state.filters, now), sort, direction, uiLang());
  const groups = groupDownloads(shown, downloadGroup, { now, sort, direction, lang: uiLang() });
  state.all = all;
  state.order = groups.flatMap((group) => group.records);
  const known = new Set(state.order.map((record) => record.id));
  for (const id of state.selected) if (!known.has(id)) state.selected.delete(id);
  if (state.focused !== null && !known.has(state.focused)) state.focused = null;
  const grid = downloadView === 'grid';
  const width = elements.rows.clientWidth;
  state.columns = grid ? Math.max(1, Math.floor((width + CARD_GAP) / (CARD_WIDTH + CARD_GAP))) : 1;
  const rowHeight = grid ? CARD_HEIGHT : ROW_HEIGHTS[downloadDensity];
  const lines = [], offsets = [];
  let top = 0;
  const push = (line) => { lines.push(line); offsets.push(top); top += line.height; };
  for (const group of groups) {
    if (group.by !== 'none' && group.records.length) push({ kind: 'header', key: `header:${group.key}`, group, height: HEADER_HEIGHT });
    for (let i = 0; i < group.records.length; i += state.columns) {
      const records = group.records.slice(i, i + state.columns);
      push({ kind: grid ? 'cards' : 'row', key: grid ? `cards:${records.map((record) => record.id).join(',')}` : `row:${records[0].id}`, records, height: rowHeight });
    }
  }
  state.lines = lines;
  state.offsets = offsets;
  state.height = top;
  elements.manager.style.setProperty('--grid-columns', String(state.columns));
  const columns = visibleColumns();
  const template = ['var(--thumb-size)', 'minmax(0, 1fr)', ...columns.map((column) => COLUMN_WIDTHS[column]), 'var(--actions-width)'].join(' ');
  elements.manager.style.setProperty('--row-columns', template);
  const layoutKey = `${downloadView}|${columns.join()}|${state.columns}`;
  if (layoutKey !== state.layoutKey) { state.layoutKey = layoutKey; drawColumnHead(columns); }
}

function render() {
  if (dirty) { dirty = false; compute(); }
  const summary = summarize(state.all || [], { speedOf: (id) => speeds.speed(id) });
  drawStats(summary);
  drawBulk();
  drawEmpty();
  elements.rows.style.height = `${state.height}px`;
  // The lines in sight (and a little more above and below).
  const box = elements.rows.getBoundingClientRect();
  const from = Math.max(0, -box.top - OVERSCAN_PIXELS), to = -box.top + (window.innerHeight || 800) + OVERSCAN_PIXELS;
  let first = 0, last = state.lines.length - 1;
  while (first < last) { const middle = (first + last + 1) >> 1; if (state.offsets[middle] <= from) first = middle; else last = middle - 1; }
  const wanted = [];
  for (let i = first; i < state.lines.length && state.offsets[i] < to; i++) wanted.push(i);
  // ...and the line of the one the keyboard is on, so the focus stays when it scrolls away.
  const focusedLine = state.focused === null ? -1 : state.lines.findIndex((line) => line.records && line.records.some((record) => record.id === state.focused));
  if (focusedLine >= 0 && !wanted.includes(focusedLine)) wanted.push(focusedLine);
  wanted.sort((a, b) => a - b);
  const keep = new Set();
  const position = new Map(state.order.map((record, index) => [record.id, index + 1]));
  for (const index of wanted) {
    const line = state.lines[index];
    let node = nodes.get(line.key);
    if (!node) { node = makeLine(line); nodes.set(line.key, node); }
    node.style.transform = `translateY(${state.offsets[index]}px)`;
    node.style.height = `${line.height}px`;
    if (line.kind === 'header') drawHeader(node, line);
    else for (const record of line.records) drawRecord(node.kind === 'cards' ? node.cards.get(record.id) : node, record, position.get(record.id));
    keep.add(line.key);
  }
  const hadFocus = elements.rows.contains(document.activeElement) ? document.activeElement : null;
  for (const [key, node] of nodes) if (!keep.has(key)) { node.remove(); nodes.delete(key); }
  let cursor = elements.rows.firstChild;
  for (const index of wanted) {
    const node = nodes.get(state.lines[index].key);
    if (node === cursor) cursor = cursor.nextSibling; else elements.rows.insertBefore(node, cursor);
  }
  if (hadFocus && hadFocus.isConnected && document.activeElement !== hadFocus) hadFocus.focus({ preventScroll: true });
  if (hadFocus && !hadFocus.isConnected && state.focused !== null) focusRecord(state.focused, { scroll: false });
  // One stop for Tab: the row the keyboard is on (the list itself while it isn't drawn; none while it is empty).
  const roving = state.focused ?? (state.order[0] && state.order[0].id);
  const rovingNode = roving === undefined ? null : elements.rows.querySelector(`[data-download-id="${roving}"]`);
  elements.rows.tabIndex = rovingNode || !state.order.length ? -1 : 0;
  for (const option of elements.rows.querySelectorAll('[role="option"]')) option.tabIndex = option === rovingNode ? 0 : -1;
  if (state.mediaPercent < 0) {
    document.title = summary.active && summary.fraction >= 0 ? translate('downloadPageProgress', { percent: Math.round(summary.fraction * 100) }) : translate('downloadPageTitle');
  }
}

function drawStats(summary) {
  const number = (count) => new Intl.NumberFormat(uiLang()).format(count);
  elements.statActive.textContent = number(summary.active);
  const percent = summary.fraction >= 0 ? Math.round(summary.fraction * 100) : 0;
  elements.statActiveDetail.textContent = !summary.active ? translate('managerIdle')
    : [summary.speed > 0 ? size(summary.speed, true) : '', summary.total ? translate('managerOverall', { percent, total: size(summary.total) }) : ''].filter(Boolean).join(' · ');
  elements.statActiveBar.hidden = !summary.active;
  elements.statActiveBar.setAttribute('aria-valuenow', String(percent));
  elements.statActiveBar.classList.toggle('busy', !!summary.active && summary.fraction < 0);
  elements.statActiveBar.firstElementChild.style.width = `${percent}%`;
  elements.statToday.textContent = number(summary.todayCount);
  elements.statTodayDetail.textContent = size(summary.todayBytes);
  elements.statDisk.textContent = size(summary.diskBytes);
  elements.statDiskDetail.textContent = translate('managerFiles', { count: summary.diskCount });
}
function drawEmpty() {
  const nothing = state.loaded && !state.order.length;
  elements.empty.hidden = !nothing;
  if (!nothing) return;
  const filtered = !elements.clearFilters.hidden;
  elements.emptyText.textContent = translate(filtered ? 'managerNoMatch' : 'managerEmpty');
  elements.emptyClear.hidden = !filtered;
}
function drawBulk() {
  const chosen = selectedRecords();
  elements.bulk.hidden = chosen.length < 2;
  if (elements.bulk.hidden) return;
  elements.bulkCount.textContent = translate('managerSelected', { count: chosen.length });
  const actions = BULK_ACTIONS.filter((action) => chosen.some((record) => ACTIONS[action].when(record)));
  if (elements.bulkButtons.dataset.actions === actions.join()) return;
  elements.bulkButtons.dataset.actions = actions.join();
  elements.bulkButtons.replaceChildren(...actions.map((action) => makeButton(`manager-bulk-${action}`, actionLabel(action), {
    icon: action, className: action === 'delete' ? 'button danger' : 'button quiet', hint: ACTION_HINTS[action], run: () => act(action, selectedRecords()),
  })));
}
// The list's column heads: each sorts by it (again: the other way round).
function drawColumnHead(columns) {
  elements.columnHead.hidden = state.preferences.downloadView !== 'list';
  const head = (field, testid) => {
    const button = makeElement('button', 'column ' + field, translate('managerField', { field }), testid);
    button.type = 'button';
    button.dataset.field = field;
    button.title = translate('managerSortBy', { field: translate('managerField', { field }) });
    button.addEventListener('click', () => {
      const { downloadSort, downloadSortDirection } = state.preferences;
      if (downloadSort === field) savePreferences({ downloadSortDirection: downloadSortDirection === 'descending' ? 'ascending' : 'descending' });
      else savePreferences({ downloadSort: field, downloadSortDirection: field === 'name' || field === 'site' || field === 'type' ? 'ascending' : 'descending' });
    });
    return button;
  };
  elements.columnHead.replaceChildren(makeElement('span', 'column', '', 'manager-column-thumb'), head('name', 'manager-column-name'),
    ...columns.map((column) => head(column, `manager-column-${column}`)), makeElement('span', 'column', '', 'manager-column-actions'));
  syncColumnHead();
}
function syncColumnHead() {
  const { downloadSort, downloadSortDirection } = state.preferences;
  for (const button of elements.columnHead.querySelectorAll('button')) {
    const on = button.dataset.field === downloadSort;
    button.setAttribute('aria-pressed', String(on));
    button.dataset.direction = on ? downloadSortDirection : '';
  }
}

// A group's heading: what it is, how many, how big together.
const monthFormat = () => new Intl.DateTimeFormat(uiLang(), { month: 'long', year: 'numeric' });
function groupLabel(group) {
  if (group.by === 'date') {
    if (/^\d{4}-\d{2}$/.test(group.value)) return monthFormat().format(new Date(`${group.value}-01T00:00`));
    return translate('managerWhen', { when: group.value });
  }
  if (group.by === 'type') return translate('managerType', { type: group.value });
  return group.value || translate('managerNoSite');
}
function makeLine(line) {
  if (line.kind === 'header') {
    const header = makeElement('div', 'group-header', '', 'manager-group-header');
    header.setAttribute('role', 'presentation');
    header.append(makeElement('span', 'group-name', '', 'manager-group-name'), makeElement('span', 'group-count', '', 'manager-group-count'));
    return header;
  }
  if (line.kind === 'row') return makeRecord('row');
  const wrapper = makeElement('div', 'cards', '', 'manager-cards');
  wrapper.setAttribute('role', 'presentation');
  wrapper.kind = 'cards';
  wrapper.cards = new Map(line.records.map((record) => {
    const card = makeRecord('card');
    wrapper.append(card);
    return [record.id, card];
  }));
  return wrapper;
}
function drawHeader(node, line) {
  const { group } = line;
  const name = groupLabel(group);
  const detail = `${translate('managerFiles', { count: group.records.length })} · ${size(group.records.reduce((sum, record) => sum + record.size, 0))}`;
  if (node.firstChild.textContent !== name) node.firstChild.textContent = name;
  if (node.lastChild.textContent !== detail) node.lastChild.textContent = detail;
}
function makeRecord(kind) {
  const node = makeElement('div', kind, '', kind === 'card' ? 'manager-card' : 'manager-row');
  node.setAttribute('role', 'option');
  node.tabIndex = -1;
  const thumb = makeElement('span', 'thumb', '', 'manager-row-icon');
  const main = makeElement('div', 'main', '', 'manager-row-main');
  const title = makeElement('div', 'title', '', 'manager-row-title');
  const name = makeElement('span', 'name', '', 'manager-row-name');
  const badge = makeElement('span', 'badge', '', 'manager-row-badge');
  badge.hidden = true;
  title.append(name, badge);
  const status = makeElement('span', 'status', '', 'manager-row-status');
  const bar = makeElement('div', 'bar', '', 'manager-row-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.append(makeElement('i', '', '', 'manager-row-fill'));
  main.append(title, status, bar);
  const actions = makeElement('div', 'actions', '', 'manager-row-actions');
  node.append(thumb, main);
  node.parts = { thumb, name, badge, status, bar, actions, cells: new Map() };
  if (kind === 'row') {
    for (const column of DOWNLOAD_COLUMNS) {
      const cell = makeElement('span', 'cell ' + column, '', `manager-row-${column}`);
      node.parts.cells.set(column, cell);
    }
  }
  node.append(actions);
  node.kind = kind;
  return node;
}
const dateFormat = (time) => {
  const today = time >= startOfDay(Date.now());
  return new Intl.DateTimeFormat(uiLang(), today ? { timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(time));
};
const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };
function drawRecord(node, record, position) {
  if (!node) return;
  const { parts } = node;
  const id = record.id;
  if (node.dataset.downloadId !== String(id)) {
    node.dataset.downloadId = String(id);
    node.id = `download-${id}`;
    parts.name.id = `download-${id}-name`;
    parts.status.id = `download-${id}-status`;
    node.setAttribute('aria-labelledby', `${parts.name.id} ${parts.status.id}`);
    parts.bar.setAttribute('aria-labelledby', parts.name.id);
    node.signature = '';
  }
  node.setAttribute('aria-posinset', String(position));
  node.setAttribute('aria-setsize', String(state.order.length));
  node.setAttribute('aria-selected', String(state.selected.has(id)));
  node.dataset.state = record.state;
  node.dataset.type = record.type;
  const speed = speeds.speed(id);
  const signature = [record.state, record.received, record.total, record.size, Math.round(speed / 1024), record.name, record.site, record.ended, visibleColumns().join(), state.preferences.downloadPreviews].join('|');
  if (node.signature === signature) return;
  node.signature = signature;
  setText(parts.name, record.name);
  parts.name.title = record.name;
  setText(parts.status, statusLine(record, speed, uiLang()));
  const fraction = fractionOf(record);
  const percent = fraction < 0 ? 0 : Math.round(fraction * 100);
  parts.bar.hidden = !['running', 'paused', 'dangerous'].includes(record.state);
  parts.bar.setAttribute('aria-valuenow', String(percent));
  parts.bar.setAttribute('aria-valuetext', parts.status.textContent);
  parts.bar.classList.toggle('busy', record.state === 'running' && fraction < 0);
  parts.bar.firstChild.style.width = `${percent}%`;
  parts.badge.hidden = !record.job;
  if (record.job) { setText(parts.badge, translate('managerMediaBadge')); parts.badge.title = translate('downloadsTitle'); }
  drawThumb(node, record);
  if (node.kind === 'row') {
    const columns = visibleColumns();
    const cells = columns.map((column) => parts.cells.get(column));
    if (node.columns !== columns.join()) {
      node.columns = columns.join();
      for (const cell of parts.cells.values()) cell.remove();
      parts.actions.before(...cells);
    }
    drawSite(parts.cells.get('site'), record);
    setText(parts.cells.get('size'), record.size || record.total ? size(record.size || record.total) : '–');
    setText(parts.cells.get('date'), record.started ? dateFormat(record.started) : '');
    parts.cells.get('date').title = record.started ? new Date(record.started).toLocaleString(uiLang()) : '';
    setText(parts.cells.get('type'), translate('managerKind', { type: record.type }));
  } else {
    if (!parts.site) { parts.site = makeElement('span', 'cell site', '', 'manager-card-site'); parts.status.after(parts.site); }
    drawSite(parts.site, record);
  }
  const wanted = [...ROW_ACTIONS[record.state].filter((action) => ACTIONS[action].when(record)), 'more'];
  if (parts.actions.dataset.actions !== wanted.join()) {
    const focused = parts.actions.contains(document.activeElement) ? document.activeElement.dataset.action : '';
    parts.actions.dataset.actions = wanted.join();
    parts.actions.replaceChildren(...wanted.map((action) => {
      const label = action === 'more' ? translate('managerMore') : actionLabel(action);
      const button = makeButton(`manager-row-${action}`, label, { icon: action, className: 'button ghost', iconOnly: true, hint: action === 'more' ? 'Shift+F10' : ACTION_HINTS[action] });
      button.dataset.action = action;
      button.tabIndex = -1;
      button.setAttribute('aria-describedby', parts.name.id);
      return button;
    }));
    const again = focused && (parts.actions.querySelector(`[data-action="${focused}"]`) || parts.actions.querySelector('button'));
    if (again) again.focus({ preventScroll: true }); else if (focused) node.focus({ preventScroll: true });
  }
  node.draggable = record.state === 'done' && typeof chrome.downloads.drag === 'function';
}
function drawSite(cell, record) {
  const text = record.site || '';
  if (cell.dataset.site === text) return;
  cell.dataset.site = text;
  cell.replaceChildren();
  if (!text) { cell.textContent = '–'; return; }
  const icon = makeElement('img', 'favicon', '', 'manager-row-favicon');
  icon.alt = '';
  icon.width = icon.height = 16;
  icon.src = faviconOf(record);
  cell.append(icon, makeElement('span', 'site-name', text, 'manager-row-site-name'));
  cell.title = text;
}
function faviconOf(record) {
  const page = [record.item.referrer, record.item.finalUrl, record.item.url, record.job && record.job.referer].find((url) => /^https?:/i.test(url || '')) || '';
  if (!page) return FALLBACK_FAVICON;
  return IS_FIREFOX ? favicons[faviconHost(page)] || FALLBACK_FAVICON : chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(page) + '&size=32';
}
// Its picture: a picture's own (Settings: previews), else the browser's icon for its file, else one for its type.
function drawThumb(node, record) {
  const { thumb } = node.parts;
  const url = linkOf(record);
  const preview = state.preferences.downloadPreviews && record.type === 'image' && record.state === 'done' && /^https?:/i.test(url) ? url : '';
  const icon = !preview && record.state === 'done' ? fileIcons.get(record.id) : '';
  if (icon === undefined) requestFileIcon(record.id);
  const key = preview ? `preview:${url}` : icon ? `icon:${record.id}` : `type:${record.type}:${extensionOf(record.name)}`;
  if (thumb.dataset.key === key) return;
  thumb.dataset.key = key;
  thumb.classList.toggle('preview', !!preview);
  const typed = () => {
    const file = makeElement('span', 'file-icon', (extensionOf(record.name) || '').slice(0, 4).toUpperCase(), 'manager-row-type-icon');
    file.dataset.type = record.type;
    return file;
  };
  if (!preview && !icon) { thumb.replaceChildren(typed()); return; }
  const image = makeElement('img', '', '', preview ? 'manager-row-preview' : 'manager-row-file-icon');
  image.alt = '';
  image.decoding = 'async';
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => { thumb.dataset.key = ''; thumb.replaceChildren(typed()); }, { once: true });
  image.src = preview || icon;
  thumb.replaceChildren(image);
}
async function requestFileIcon(id) {
  fileIcons.set(id, '');
  if (typeof chrome.downloads.getFileIcon !== 'function') return;
  const icon = await chrome.downloads.getFileIcon(id, { size: 32 }).catch(() => '');
  if (!icon) return;
  fileIcons.set(id, icon);
  const record = state.records.get(id);
  if (record) changed(id);
}

// --------------------------------------------------------------------------------------- the mouse and the keyboard
const nodeOf = (target) => (target instanceof Element ? target.closest('[data-download-id]') : null);
const recordOfNode = (node) => (node ? recordOf(Number(node.dataset.downloadId)) : null);
elements.rows.addEventListener('click', (event) => {
  const node = nodeOf(event.target);
  if (!node) return;
  const record = recordOfNode(node);
  const button = event.target.closest('button[data-action]');
  if (button) {
    if (button.dataset.action === 'more') return openRecordMenu(record, { anchor: button });
    return act(button.dataset.action, targetsOf(record));
  }
  choose(record.id, { range: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  node.focus({ preventScroll: true });
});
elements.rows.addEventListener('dblclick', (event) => {
  const record = recordOfNode(nodeOf(event.target));
  if (record && !event.target.closest('button') && ACTIONS.open.when(record)) act('open', [record]);
});
elements.rows.addEventListener('contextmenu', (event) => {
  const node = nodeOf(event.target);
  if (!node) return;
  event.preventDefault();
  const record = recordOfNode(node);
  if (!state.selected.has(record.id)) choose(record.id);
  openRecordMenu(record, { at: { x: event.clientX, y: event.clientY } });
});
elements.rows.addEventListener('dragstart', (event) => {
  const record = recordOfNode(nodeOf(event.target));
  if (!record || typeof chrome.downloads.drag !== 'function') return;
  event.preventDefault();
  chrome.downloads.drag(record.id);
});
elements.rows.addEventListener('focus', () => {
  const first = state.focused ?? (state.order[0] && state.order[0].id);
  if (first !== undefined && first !== null) focusRecord(first);
});
elements.rows.addEventListener('focusin', (event) => {
  const node = nodeOf(event.target);
  if (node && event.target === node) state.focused = Number(node.dataset.downloadId);
});

// The keyboard on the list: ↑ ↓ (← → in the grid), Home, End, Page Up / Down move (Shift: choosing as it goes; Ctrl: only
// the focus), Ctrl+Space chooses or not, Ctrl+A all; Space pauses or resumes, Enter opens, Delete takes off the list,
// Shift+Delete deletes the file, Ctrl+C copies the links, Shift+F10 or the menu key opens the menu; → goes to a row's buttons.
elements.rows.addEventListener('keydown', (event) => {
  const node = nodeOf(event.target);
  const onButton = event.target instanceof Element && event.target.matches('button');
  if (onButton) return buttonKey(event, node);
  const record = node ? recordOfNode(node) : null;
  const index = record ? state.order.findIndex((each) => each.id === record.id) : -1;
  const grid = state.preferences.downloadView === 'grid';
  const control = event.ctrlKey || event.metaKey;
  const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
  const pageRows = Math.max(1, Math.floor((window.innerHeight || 800) / (grid ? CARD_HEIGHT : ROW_HEIGHTS[state.preferences.downloadDensity])) - 1) * state.columns;
  const steps = { ArrowDown: state.columns, ArrowUp: -state.columns, PageDown: pageRows, PageUp: -pageRows };
  if (grid) { steps[forward] = 1; steps[back] = -1; }
  let to = -1;
  if (event.key in steps) to = Math.max(0, Math.min(state.order.length - 1, index + steps[event.key]));
  else if (event.key === 'Home') to = 0;
  else if (event.key === 'End') to = state.order.length - 1;
  if (to >= 0 && state.order.length) {
    event.preventDefault();
    const target = state.order[to].id;
    if (event.shiftKey) choose(target, { range: true, toggle: control });
    else if (control) state.focused = target;
    else choose(target);
    return focusRecord(target);
  }
  if (!record) return;
  const targets = targetsOf(record);
  if (!grid && event.key === forward && !control) {
    const first = node.querySelector('.actions button');
    if (first) { event.preventDefault(); first.focus(); }
  } else if (event.key === ' ' && control) { event.preventDefault(); choose(record.id, { toggle: true }); }
  else if (event.key === ' ') {
    event.preventDefault();
    if (targets.some((each) => ACTIONS.pause.when(each))) act('pause', targets); else act('resume', targets);
  } else if (event.key === 'Enter') { event.preventDefault(); act('open', targets); }
  else if (event.key === 'Delete') { event.preventDefault(); act(event.shiftKey ? 'delete' : 'remove', targets); }
  else if (control && event.key.toLowerCase() === 'a') { event.preventDefault(); state.selected = new Set(state.order.map((each) => each.id)); scheduleRender(); }
  else if (control && event.key.toLowerCase() === 'c') { event.preventDefault(); act('copyLink', targets); }
  else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); openRecordMenu(record, { anchor: node }); }
  else if (event.key === 'Escape' && state.selected.size) { event.preventDefault(); clearSelection(); }
});
// Within a row's buttons: ← → between them; ← from the first, or Esc, back to the row.
function buttonKey(event, node) {
  const buttons = [...node.querySelectorAll('.actions button')];
  const at = buttons.indexOf(event.target);
  const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', back = isRtl() ? 'ArrowRight' : 'ArrowLeft';
  if (event.key === forward && at < buttons.length - 1) { event.preventDefault(); buttons[at + 1].focus(); }
  else if (event.key === back) { event.preventDefault(); (at > 0 ? buttons[at - 1] : node).focus(); }
  else if (event.key === 'Escape') { event.preventDefault(); node.focus(); }
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); node.focus(); node.dispatchEvent(new KeyboardEvent('keydown', { key: event.key, bubbles: true })); }
}
// The focus on one download: scrolled into sight and drawn first when it isn't.
function focusRecord(id, { scroll = true } = {}) {
  if (id === null || id === undefined) return;
  state.focused = id;
  const line = state.lines.findIndex((each) => each.records && each.records.some((record) => record.id === id));
  if (line < 0) return;
  if (scroll) {
    const box = elements.rows.getBoundingClientRect();
    const top = box.top + state.offsets[line], bottom = top + state.lines[line].height, room = window.innerHeight || 800;
    const toolbar = 80; // (the sticky toolbar covers the top)
    if (top < toolbar) window.scrollBy(0, top - toolbar);
    else if (bottom > room) window.scrollBy(0, bottom - room);
  }
  render();
  const node = elements.rows.querySelector(`[data-download-id="${id}"]`);
  if (node) node.focus({ preventScroll: true });
}

// Everywhere on the page: Ctrl+F or / searches; Esc closes what is open.
document.addEventListener('keydown', (event) => {
  const typing = event.target instanceof Element && event.target.matches('input, select, textarea');
  if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') || (event.key === '/' && !typing && !document.querySelector('.dialog-back'))) {
    event.preventDefault();
    elements.search.focus();
    elements.search.select();
  }
});

// ---------------------------------------------------------------------------------------------------------- menus
// A menu at what opened it (`anchor`) or at a point (`at`): `items` { label, run, icon?, hint?, danger?, disabled?, checked?
// (a tick: radio or on/off), keepOpen? }, { heading }, or null (a line). ↑ ↓ Home End move, Enter / Space choose, Esc / Tab
// close; the focus goes back where it was.
let openedMenu = null;
function openMenu(items, { anchor = null, at = null, label = '' } = {}) {
  closeMenu();
  const back = document.activeElement;
  const menu = makeElement('div', 'menu', '', 'manager-menu');
  menu.setAttribute('role', 'menu');
  if (label) menu.setAttribute('aria-label', label);
  const draw = () => menu.replaceChildren(...items.map((item) => {
    if (!item) { const line = makeElement('div', 'menu-line', '', 'manager-menu-line'); line.setAttribute('role', 'separator'); return line; }
    if (item.heading) { const heading = makeElement('div', 'menu-heading', item.heading, 'manager-menu-heading'); heading.setAttribute('role', 'presentation'); return heading; }
    const button = makeElement('button', 'menu-item' + (item.danger ? ' danger' : ''), '', item.testid || 'manager-menu-item');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('role', item.checked === undefined ? 'menuitem' : item.radio ? 'menuitemradio' : 'menuitemcheckbox');
    if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
    if (item.disabled) button.setAttribute('aria-disabled', 'true');
    const mark = makeElement('span', 'menu-icon', '', 'manager-menu-icon');
    if (item.icon) mark.append(svgIcon(item.icon));
    else if (item.checked) mark.append(svgIcon('check'));
    button.append(mark, makeElement('span', 'menu-label', item.label, 'manager-menu-label'));
    if (item.hint) { button.append(makeElement('kbd', 'menu-hint', item.hint, 'manager-menu-hint')); button.setAttribute('aria-keyshortcuts', item.hint.replace(/^Ctrl\+/, 'Control+')); }
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (item.disabled) return;
      if (item.keepOpen) {
        item.run();
        item.checked = !item.checked;
        const at = [...menu.querySelectorAll('.menu-item')].indexOf(button);
        draw();
        menu.querySelectorAll('.menu-item')[at].focus();
        return;
      }
      closeMenu();
      item.run();
    });
    return button;
  }));
  draw();
  const outside = (event) => { if (!menu.contains(event.target)) closeMenu(false); };
  menu.addEventListener('keydown', (event) => {
    const buttons = [...menu.querySelectorAll('.menu-item')];
    const index = buttons.indexOf(document.activeElement);
    const to = event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
    if (to >= 0) { event.preventDefault(); buttons[to].focus(); }
    else if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); closeMenu(); }
  });
  document.body.append(menu);
  const width = menu.offsetWidth, height = menu.offsetHeight, room = { width: window.innerWidth || 1024, height: window.innerHeight || 800 };
  const box = anchor ? anchor.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const left = isRtl() && anchor ? box.left : anchor ? box.right - width : box.left;
  menu.style.left = `${Math.max(8, Math.min(room.width - width - 8, left))}px`;
  const below = box.bottom + 4;
  menu.style.top = `${below + height > room.height - 8 && box.top - height - 4 > 8 ? box.top - height - 4 : Math.max(8, Math.min(below, room.height - height - 8))}px`;
  openedMenu = { menu, back, outside, anchor };
  if (anchor) anchor.setAttribute('aria-expanded', 'true');
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
  const first = menu.querySelector('.menu-item:not([aria-disabled="true"])');
  if (first) first.focus();
}
function closeMenu(restore = true) {
  if (!openedMenu) return;
  const { menu, back, outside, anchor } = openedMenu;
  openedMenu = null;
  document.removeEventListener('mousedown', outside, true);
  if (anchor) anchor.setAttribute('aria-expanded', 'false');
  menu.remove();
  if (restore && back && back.isConnected) back.focus({ preventScroll: true });
}
// A download's menu: everything that can be done with it (with those chosen, when it is one of them).
function openRecordMenu(record, place) {
  const targets = targetsOf(record);
  const items = [];
  for (const group of MENU_ACTIONS) {
    const shown = group.filter((action) => targets.some((each) => ACTIONS[action].when(each)));
    if (!shown.length) continue;
    if (items.length) items.push(null);
    for (const action of shown) items.push({ label: actionLabel(action), icon: action, hint: ACTION_HINTS[action], danger: action === 'delete', testid: `manager-menu-${action}`, run: () => act(action, targets) });
  }
  openMenu(items, { ...place, label: targets.length > 1 ? translate('managerSelected', { count: targets.length }) : record.name });
}

// --------------------------------------------------------------------------------------------- notes and dialogs
function announce(text) {
  elements.live.textContent = '';
  setTimeout(() => { elements.live.textContent = text; }, 50);
}
// A note at the bottom (its button: Undo, Open...), gone after a while; it waits while the pointer or the focus is on it.
function toast(text, { action = '', run = null } = {}) {
  const note = makeElement('div', 'toast', '', 'manager-toast');
  note.setAttribute('role', 'status');
  note.append(makeElement('span', 'toast-text', text, 'manager-toast-text'));
  let timer = 0;
  const close = () => { clearTimeout(timer); note.classList.add('leaving'); setTimeout(() => note.remove(), 200); };
  const wait = () => { clearTimeout(timer); timer = setTimeout(close, TOAST_MILLISECONDS); };
  if (action) note.append(makeButton('manager-toast-action', action, { className: 'button text', run: () => { run(); close(); } }));
  note.append(makeButton('manager-toast-close', translate('managerDismiss'), { icon: 'close', className: 'button ghost', iconOnly: true, run: close }));
  note.addEventListener('mouseenter', () => clearTimeout(timer));
  note.addEventListener('focusin', () => clearTimeout(timer));
  note.addEventListener('mouseleave', wait);
  note.addEventListener('focusout', wait);
  while (elements.toasts.children.length >= 3) elements.toasts.firstChild.remove();
  elements.toasts.append(note);
  wait();
}
// A dialog over the page: Tab stays in it, Esc or × closes it, the focus goes back to what opened it. Its box moves by its
// header or its grip (utils/draggable.js), each kind of dialog where it was put.
function openDialog({ title, testid, build, wide = false, onClose = null }) {
  closeMenu(false);
  const draggable = globalThis.__tabazingDraggable;
  if (!document.querySelector('[data-testid="manager-grip-style"]')) {
    const gripStyle = Object.assign(document.createElement('style'), { textContent: draggable.STYLE });
    gripStyle.dataset.testid = 'manager-grip-style';
    document.head.append(gripStyle);
  }
  const back = makeElement('div', 'dialog-back', '', `${testid}-backdrop`);
  const panel = makeElement('div', 'dialog' + (wide ? ' wide' : ''), '', testid);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  const heading = makeElement('h2', 'dialog-title', title, `${testid}-title`);
  heading.id = `${testid}-heading`;
  panel.setAttribute('aria-labelledby', heading.id);
  const opener = document.activeElement;
  let drag = null;
  const close = () => {
    if (!back.isConnected) return;
    back.remove();
    if (drag) drag.destroy();
    elements.manager.inert = false;
    if (onClose) onClose();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  };
  const head = makeElement('div', 'dialog-head', '', `${testid}-head`);
  const grip = draggable.grip(`${testid}-grip`, { label: translate('popupMove'), tip: translate('popupMoveTip') });
  head.append(grip, heading, makeButton(`${testid}-close`, translate('managerClose'), { icon: 'close', className: 'button ghost', iconOnly: true, hint: 'Esc', run: close }));
  const body = makeElement('div', 'dialog-body', '', `${testid}-body`);
  panel.append(head, body);
  build(body, close, panel);
  back.append(panel);
  back.addEventListener('mousedown', (event) => { if (event.target === back) close(); });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...panel.querySelectorAll('button, input, select, textarea, [tabindex="0"]')].filter((element) => !element.disabled && !element.closest('[hidden]'));
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  document.body.append(back);
  drag = draggable.makeDraggable(panel, { handle: head, grip, kind: testid.slice(0, 40) });
  elements.manager.inert = true;
  (panel.querySelector('[autofocus]') || panel.querySelector('.dialog-body button, .dialog-body input, .dialog-body select') || panel.querySelector('button')).focus();
  return close;
}
function confirmDialog({ title, text, confirm }) {
  return new Promise((resolve) => {
    let answer = false;
    openDialog({
      title, testid: 'manager-confirm', onClose: () => resolve(answer),
      build: (body, close) => {
        body.append(makeElement('p', 'dialog-text', text, 'manager-confirm-text'));
        const buttons = makeElement('div', 'dialog-buttons', '', 'manager-confirm-buttons');
        const no = makeButton('manager-confirm-cancel', translate('cancel'), { className: 'button', run: close });
        no.autofocus = true;
        buttons.append(no, makeButton('manager-confirm-ok', confirm, { className: 'button danger', run: () => { answer = true; close(); } }));
        body.append(buttons);
      },
    });
  });
}

// ------------------------------------------------------------------------------------------------------- Settings
// The manager's settings (the same as the switcher's Settings -> Downloads), saved as they change.
elements.settings.addEventListener('click', () => openDialog({
  title: translate('managerSettingsTitle'), testid: 'manager-settings', wide: true,
  build: (body) => {
    for (const { section, settings } of DOWNLOAD_SETTINGS) {
      const box = makeElement('section', 'settings-section', '', `manager-settings-${section}`);
      const heading = makeElement('h3', '', translate(SECTION_LABELS[section]), `manager-settings-${section}-title`);
      heading.id = `manager-settings-${section}-heading`;
      box.setAttribute('aria-labelledby', heading.id);
      box.append(heading);
      for (const setting of settings) if (!(setting.chromeOnly && IS_FIREFOX)) box.append(settingControl(setting));
      body.append(box);
    }
  },
}));
function settingControl({ key, kind, choices, permissions }) {
  const label = translate(SETTING_LABELS[key]);
  const testid = `manager-setting-${key}`;
  const row = makeElement('div', 'setting ' + kind, '', `${testid}-row`);
  const current = state.preferences[key];
  // A choice that needs an optional permission (a system notification) asks for it as it is chosen; refused, it isn't.
  const allowed = async (chosen) => {
    const needed = [...new Set(chosen.map((choice) => permissions && permissions[choice]).filter(Boolean))];
    if (!needed.length) return true;
    return chrome.permissions.request({ permissions: needed }).catch(() => false);
  };
  if (kind === 'switch') {
    const box = makeElement('input', '', '', testid);
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = !!current;
    box.addEventListener('change', () => savePreferences({ [key]: box.checked }));
    const text = makeElement('label', 'switch', '', `${testid}-label`);
    text.append(box, makeElement('span', '', label, `${testid}-text`));
    row.append(text);
  } else if (kind === 'time') {
    const field = makeElement('input', 'input', '', testid);
    field.type = 'time';
    field.id = testid;
    field.value = String(current);
    field.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(field.value)) savePreferences({ [key]: field.value }); });
    const text = makeElement('label', '', label, `${testid}-label`);
    text.htmlFor = field.id;
    row.append(text, field);
  } else if (kind === 'one') {
    const select = makeElement('select', 'select', '', testid);
    select.id = testid;
    fillSelect(select, choices, (value) => choiceText(key, value));
    select.value = String(current);
    select.addEventListener('change', async () => {
      const value = typeof choices[0] === 'number' ? Number(select.value) : select.value;
      if (!(await allowed([value]))) { select.value = String(state.preferences[key]); return; }
      savePreferences({ [key]: value });
    });
    const text = makeElement('label', '', label, `${testid}-label`);
    text.htmlFor = select.id;
    row.append(text, select);
  } else {
    const group = makeElement('fieldset', 'choices', '', testid);
    group.append(makeElement('legend', '', label, `${testid}-label`));
    for (const choice of choices) {
      const box = makeElement('input', '', '', `${testid}-${choice}`);
      box.type = 'checkbox';
      box.checked = current.includes(choice);
      box.addEventListener('change', async () => {
        if (box.checked && !(await allowed([choice]))) { box.checked = false; return; }
        const chosen = [...group.querySelectorAll('input')].map((input, index) => (input.checked ? choices[index] : null)).filter(Boolean);
        savePreferences({ [key]: chosen });
      });
      const text = makeElement('label', 'check', '', `${testid}-${choice}-label`);
      text.append(box, makeElement('span', '', choiceText(key, choice), `${testid}-${choice}-text`));
      group.append(text);
    }
    row.append(group);
  }
  if (SETTING_NOTE_LABELS[key]) row.append(makeElement('p', 'setting-note', translate(SETTING_NOTE_LABELS[key]), `${testid}-note`));
  return row;
}

// ---------------------------------------------------------------------------------------------------------- Rules
// Where new downloads go and what they are called: the first rule that takes one wins (utils/download-watch.js applies them
// as the browser asks for a name; Firefox never asks, so it has none).
let rules = [];
async function readRules() {
  const stored = await chrome.storage.local.get(KEY.DOWNLOAD_RULES).catch(() => ({}));
  rules = cleanRules(stored[KEY.DOWNLOAD_RULES]);
}
let rulesTimer = 0;
function saveRules() {
  clearTimeout(rulesTimer);
  rulesTimer = setTimeout(() => chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: { rules: cleanRules(rules) } }).catch(() => toast(translate('actionFailed'))), 250);
}
elements.rules.addEventListener('click', async () => {
  await readRules();
  openDialog({
    title: translate('managerRules'), testid: 'manager-rules', wide: true,
    onClose: () => { if (rulesTimer) { clearTimeout(rulesTimer); rulesTimer = 0; chrome.storage.local.set({ [KEY.DOWNLOAD_RULES]: { rules: cleanRules(rules) } }).catch(() => {}); } },
    build: (body) => {
      if (IS_FIREFOX || !chrome.downloads.onDeterminingFilename) {
        body.append(makeElement('p', 'dialog-text', translate('managerRulesFirefox'), 'manager-rules-unsupported'));
        return;
      }
      body.append(makeElement('p', 'dialog-text', translate('managerRulesIntro'), 'manager-rules-intro'));
      const list = makeElement('ol', 'rules', '', 'manager-rules-list');
      const tokens = makeElement('p', 'tokens', '', 'manager-rules-tokens');
      tokens.append(makeElement('span', '', translate('managerRuleTokens'), 'manager-rules-tokens-label'), ...RULE_TOKENS.map((token) => makeElement('code', '', `{${token}}`, 'manager-rules-token')));
      const add = makeButton('manager-rule-add', translate('managerRuleAdd'), { icon: 'plus', className: 'button', run: () => {
        if (rules.length >= RULES_MAX) return;
        rules.push({ id: `rule${Date.now().toString(36)}`, enabled: true, when: 'type', value: 'image', folder: '{type}', rename: '', conflict: 'uniquify' });
        saveRules();
        drawRules(list, test);
        list.lastElementChild?.querySelector('select')?.focus();
      } });
      const test = ruleTester();
      body.append(list, add, tokens, test.box);
      drawRules(list, test);
    },
  });
});
function drawRules(list, test) {
  list.replaceChildren(...rules.map((rule, index) => ruleEditor(rule, index, list, test)));
  if (!rules.length) list.append(makeElement('li', 'rules-empty', translate('managerRulesEmpty'), 'manager-rules-empty'));
  test.run();
}
function ruleEditor(rule, index, list, test) {
  const item = makeElement('li', 'rule', '', 'manager-rule');
  const changed = (redraw = false) => { saveRules(); if (redraw) drawRules(list, test); else test.run(); };
  const field = (labelText, control, testid) => {
    const label = makeElement('label', 'rule-field', '', `${testid}-label`);
    label.append(makeElement('span', '', labelText, `${testid}-text`), control);
    return label;
  };
  const enabled = makeElement('input', '', '', 'manager-rule-enabled');
  enabled.type = 'checkbox';
  enabled.setAttribute('role', 'switch');
  enabled.checked = rule.enabled;
  enabled.setAttribute('aria-label', translate('managerRuleEnabled'));
  enabled.title = translate('managerRuleEnabled');
  enabled.addEventListener('change', () => { rule.enabled = enabled.checked; item.classList.toggle('off', !rule.enabled); changed(); });
  item.classList.toggle('off', !rule.enabled);
  const when = makeElement('select', 'select', '', 'manager-rule-condition');
  fillSelect(when, RULE_CONDITIONS, (value) => translate('managerRuleCondition', { condition: value }));
  when.value = rule.when;
  when.addEventListener('change', () => { rule.when = when.value; rule.value = rule.when === 'type' ? 'image' : ''; changed(true); });
  let value;
  if (rule.when === 'type') {
    value = makeElement('select', 'select', '', 'manager-rule-value');
    fillSelect(value, FILE_TYPES, (type) => translate('managerType', { type }));
    value.value = rule.value;
    value.addEventListener('change', () => { rule.value = value.value; changed(); });
  } else {
    value = makeElement('input', 'input', '', 'manager-rule-value');
    value.value = rule.value;
    value.placeholder = translate('managerRuleValueHint', { condition: rule.when });
    value.spellcheck = false;
    const check = () => {
      const invalid = rule.when !== 'site' && !!rule.value && !regexOf(rule.value);
      value.setAttribute('aria-invalid', String(invalid));
      value.title = invalid ? translate('managerRuleInvalid') : '';
    };
    value.addEventListener('input', () => { rule.value = value.value; check(); changed(); });
    check();
  }
  const folder = makeElement('input', 'input', '', 'manager-rule-folder');
  folder.value = rule.folder;
  folder.placeholder = '{type}/{site}';
  folder.spellcheck = false;
  folder.addEventListener('input', () => { rule.folder = folder.value; changed(); });
  const rename = makeElement('input', 'input', '', 'manager-rule-rename');
  rename.value = rule.rename;
  rename.placeholder = '{date} {name}';
  rename.spellcheck = false;
  rename.addEventListener('input', () => { rule.rename = rename.value; changed(); });
  const conflict = makeElement('select', 'select', '', 'manager-rule-conflict');
  fillSelect(conflict, CONFLICT_ACTIONS, (action) => translate('managerConflict', { action }));
  conflict.value = rule.conflict;
  conflict.addEventListener('change', () => { rule.conflict = conflict.value; changed(); });
  const move = (step) => () => {
    const to = index + step;
    if (to < 0 || to >= rules.length) return;
    [rules[index], rules[to]] = [rules[to], rules[index]];
    changed(true);
    list.children[to]?.querySelector(`[data-testid="manager-rule-${step < 0 ? 'up' : 'down'}"]`)?.focus();
  };
  const tools = makeElement('div', 'rule-tools', '', 'manager-rule-tools');
  const up = makeButton('manager-rule-up', translate('managerRuleUp'), { icon: 'up', className: 'button ghost', iconOnly: true, run: move(-1) });
  const down = makeButton('manager-rule-down', translate('managerRuleDown'), { icon: 'down', className: 'button ghost', iconOnly: true, run: move(1) });
  up.disabled = index === 0;
  down.disabled = index === rules.length - 1;
  tools.append(enabled, up, down, makeButton('manager-rule-delete', translate('managerRuleDelete'), { icon: 'delete', className: 'button ghost', iconOnly: true, run: () => {
    rules.splice(index, 1);
    changed(true);
    (list.querySelector('[data-testid="manager-rule-delete"]') || document.querySelector('[data-testid="manager-rule-add"]')).focus();
  } }));
  const condition = makeElement('div', 'rule-line', '', 'manager-rule-when');
  condition.append(field(translate('managerRuleIf'), when, 'manager-rule-condition'), field(translate('managerRuleValue'), value, 'manager-rule-value'));
  const result = makeElement('div', 'rule-line', '', 'manager-rule-then');
  result.append(field(translate('managerRuleFolder'), folder, 'manager-rule-folder'), field(translate('managerRuleRename'), rename, 'manager-rule-rename'),
    field(translate('managerRuleConflict'), conflict, 'manager-rule-conflict'));
  item.append(tools, condition, result);
  return item;
}
// "Try a link": where a download from it would go with the rules as they are.
function ruleTester() {
  const box = makeElement('section', 'rule-test', '', 'manager-rule-test');
  const heading = makeElement('h3', '', translate('managerRuleTest'), 'manager-rule-test-title');
  heading.id = 'manager-rule-test-heading';
  box.setAttribute('aria-labelledby', heading.id);
  const url = makeElement('input', 'input', '', 'manager-rule-test-url');
  url.type = 'url';
  url.placeholder = 'https://example.com/files/report.pdf';
  url.setAttribute('aria-labelledby', heading.id);
  url.spellcheck = false;
  const output = makeElement('output', 'rule-result', '', 'manager-rule-test-result');
  output.setAttribute('aria-live', 'polite');
  const run = () => {
    const address = url.value.trim();
    if (!address) { output.textContent = ''; return; }
    const route = routeDownload(cleanRules(rules), { url: address, finalUrl: address, filename: '', referrer: '', mime: '' });
    output.textContent = route ? translate('managerRuleResult', { path: route.filename }) : translate('managerRuleNone');
    output.classList.toggle('none', !route);
  };
  url.addEventListener('input', run);
  box.append(heading, url, output);
  return { box, run };
}

// ---------------------------------------------------------------------------------------------------- Auto rules
// Per site, what to download by itself (utils/auto-rules.js; the background runs them: utils/auto-rules-runner.js). Each rule
// on or off, what it downloaded and when last, changed, tried on its open page (nothing downloaded), run now, what it
// downloaded forgotten (so it may download it again), or deleted. The media downloader's "Always download files like these
// on this site…" leaves a draft (KEY.AUTO_RULE_DRAFT) that opens here in the editor.
const askAutoRules = (message) => chrome.runtime.sendMessage({ type: MESSAGE.AUTO_RULES, ...message }).catch(() => null);
const KILOBYTE = 1024;
let autoRulesView = null; // the open dialog's { draw, edit }
elements.autoRules.addEventListener('click', () => openAutoRules());
function openAutoRules(draft = null) {
  if (autoRulesView) { if (draft) autoRulesView.edit(draft); return; }
  openDialog({
    title: translate('managerAutoRules'), testid: 'manager-auto-rules', wide: true,
    onClose: () => { autoRulesView = null; },
    build: (body) => {
      body.append(makeElement('p', 'dialog-text', translate('managerAutoRulesIntro'), 'manager-auto-rules-intro'));
      const list = makeElement('ol', 'rules auto-rules', '', 'manager-auto-rules-list');
      const add = makeButton('manager-auto-rule-add', translate('managerRuleAdd'), { icon: 'plus', className: 'button', run: () => edit({ collect: ['images'], when: 'new' }) });
      const editor = makeElement('form', 'auto-rule-editor', '', 'manager-auto-rule-editor');
      editor.hidden = true;
      const result = makeElement('section', 'rule-test', '', 'manager-auto-rule-test');
      result.hidden = true;
      result.setAttribute('aria-live', 'polite');
      let listed = { rules: [], stats: {}, private: false };
      const draw = async () => {
        const answer = await askAutoRules({ action: 'list' });
        if (!list.isConnected) return;
        listed = answer && answer.ok ? answer : listed;
        const focused = list.contains(document.activeElement) ? { key: document.activeElement.closest('li')?.dataset.key, testid: document.activeElement.dataset.testid } : null;
        list.replaceChildren(...listed.rules.map((rule) => autoRuleRow(rule, listed.stats[rule.id] || { count: 0, last: 0 }, { draw, edit, test: (each) => testAutoRule(each, result) })));
        if (!listed.rules.length) list.append(makeElement('li', 'rules-empty', translate('managerAutoRulesEmpty'), 'manager-auto-rules-empty'));
        add.disabled = listed.rules.length >= AUTO_RULE_LIMITS.RULES;
        if (focused) {
          const row = [...list.children].find((item) => item.dataset.key === focused.key);
          (row?.querySelector(`[data-testid="${focused.testid}"]`) || list.querySelector('button, input') || add).focus();
        }
      };
      const edit = (rule) => {
        autoRuleEditor(editor, rule, { privateAllowed: listed.private, saved: draw, test: (each) => testAutoRule(each, result) });
        editor.hidden = false;
        editor.querySelector('[data-testid="manager-auto-rule-name"]').focus();
        editor.scrollIntoView({ block: 'nearest' });
      };
      autoRulesView = { draw, edit };
      arrowKeys.arrowRows(list, { rows: ':scope > li[data-key]', keyOf: (row) => row.dataset.key });
      body.append(list, add, editor, result);
      draw().then(() => { if (draft) edit(draft); });
    },
  });
}
// A rule in the list: on / off, its name, where and what, what it downloaded, and its buttons.
function autoRuleRow(rule, stats, { draw, edit, test }) {
  const item = makeElement('li', 'rule auto-rule', '', 'manager-auto-rule');
  item.dataset.key = rule.id;
  item.classList.toggle('off', !rule.enabled || rule.paused);
  const enabled = makeElement('input', '', '', 'manager-auto-rule-enabled');
  enabled.type = 'checkbox';
  enabled.setAttribute('role', 'switch');
  enabled.checked = rule.enabled && !rule.paused;
  enabled.setAttribute('aria-label', translate('managerRuleEnabled'));
  enabled.title = translate('managerRuleEnabled');
  enabled.addEventListener('change', async () => {
    const answer = await askAutoRules({ action: 'toggle', id: rule.id, enabled: enabled.checked });
    if (!answer || !answer.ok) toast(translate('actionFailed'));
    draw();
  });
  const name = makeElement('span', 'auto-rule-name', rule.name, 'manager-auto-rule-name');
  const paused = makeElement('span', 'badge', translate('managerAutoRulePaused'), 'manager-auto-rule-paused');
  paused.hidden = !rule.paused;
  const kinds = listText(rule.collect.map((kind) => translate('managerAutoCollect', { kind })));
  const where = makeElement('span', 'auto-rule-where', `${rule.host}${rule.path || ''} · ${kinds} · ${translate('managerAutoRuleWhen', { when: rule.when })}`, 'manager-auto-rule-where');
  const done = [translate('managerAutoRuleCount', { count: stats.count })];
  if (stats.last) done.push(translate('managerAutoRuleLast', { when: momentText(stats.last) }));
  const statsText = makeElement('span', 'auto-rule-stats', done.join(' · '), 'manager-auto-rule-stats');
  const tools = makeElement('div', 'auto-rule-tools', '', 'manager-auto-rule-tools');
  const ask = (action, then) => async () => {
    const answer = await askAutoRules({ action, id: rule.id });
    if (!answer || !answer.ok) {
      toast(action === 'run' ? translate('autoRuleRunFailed') : translate('actionFailed'));
      return;
    }
    then(answer);
    draw();
  };
  const remove = makeButton('manager-auto-rule-delete', translate('managerRuleDelete'), { icon: 'delete', className: 'button ghost danger', iconOnly: true });
  // (deleting asks once more on the button itself: a second click deletes, leaving it puts it back)
  remove.addEventListener('click', () => {
    if (remove.dataset.sure !== 'true') {
      remove.dataset.sure = 'true';
      remove.classList.remove('icon');
      remove.replaceChildren(makeElement('span', '', translate('managerAutoRuleDeleteSure'), 'manager-auto-rule-delete-sure'));
      return;
    }
    ask('remove', () => announce(translate('managerAutoRuleDeleted', { name: rule.name })))();
  });
  remove.addEventListener('blur', () => {
    if (remove.dataset.sure !== 'true') return;
    delete remove.dataset.sure;
    remove.classList.add('icon');
    remove.replaceChildren(svgIcon('delete'));
  });
  tools.append(
    enabled,
    makeButton('manager-auto-rule-edit', translate('managerAutoRuleEdit'), { icon: 'source', className: 'button ghost', iconOnly: true, run: () => edit(rule) }),
    makeButton('manager-auto-rule-try', translate('managerAutoRuleTest'), { icon: 'check', className: 'button ghost', iconOnly: true, run: () => test(rule) }),
    makeButton('manager-auto-rule-run', translate('managerAutoRuleRun'), { icon: 'again', className: 'button ghost', iconOnly: true,
      run: ask('run', (answer) => toast(translate('autoRuleRanCount', { name: rule.name, count: answer.started || 0 }))) }),
    makeButton('manager-auto-rule-forget', translate('managerAutoRuleForget'), { icon: 'remove', className: 'button ghost', iconOnly: true,
      run: ask('forget', () => announce(translate('managerAutoRuleForgotten', { name: rule.name }))) }),
    remove,
  );
  const title = makeElement('div', 'auto-rule-title', '', 'manager-auto-rule-title');
  title.append(name, paused);
  item.append(tools, title, where, statsText);
  return item;
}
// The editor (a new rule, a draft, or one to change): saved through the background, which checks it again.
function autoRuleEditor(form, rule, { privateAllowed, saved, test }) {
  const conditions = rule.conditions || {};
  const field = (labelText, control, testid) => {
    const label = makeElement('label', 'rule-field', '', `${testid}-label`);
    label.append(makeElement('span', '', labelText, `${testid}-text`), control);
    return label;
  };
  const input = (testid, value, { type = 'text', placeholder = '', min = '' } = {}) => {
    const element = makeElement('input', 'input', '', testid);
    element.type = type;
    element.value = value === undefined || value === null ? '' : String(value);
    element.spellcheck = false;
    if (placeholder) element.placeholder = placeholder;
    if (min !== '') element.min = String(min);
    return element;
  };
  const check = (testid, text, checked) => {
    const box = makeElement('input', '', '', testid);
    box.type = 'checkbox';
    box.checked = checked;
    const label = makeElement('label', 'check', '', `${testid}-label`);
    label.append(box, makeElement('span', '', text, `${testid}-text`));
    return { box, label };
  };
  const numberOf = (element, scale = 1) => (Number(element.value) > 0 ? Math.round(Number(element.value) * scale) : 0);
  const kilobytes = (bytes) => (bytes ? Math.round(bytes / KILOBYTE) : '');
  form.noValidate = true;
  const heading = makeElement('h3', '', translate(rule.id ? 'managerAutoRuleEditTitle' : 'managerAutoRuleNewTitle'), 'manager-auto-rule-editor-title');
  const name = input('manager-auto-rule-name', rule.name || '');
  const host = input('manager-auto-rule-host', rule.host || '', { placeholder: '*.example.com' });
  const path = input('manager-auto-rule-path', rule.path || '', { placeholder: '/photos/*' });
  const collect = makeElement('fieldset', 'choices', '', 'manager-auto-rule-collect');
  collect.append(makeElement('legend', '', translate('managerAutoRuleCollect'), 'manager-auto-rule-collect-label'));
  const chosen = Array.isArray(rule.collect) && rule.collect.length ? rule.collect : ['images'];
  const kindBoxes = AUTO_COLLECT.map((kind) => {
    const { box, label } = check(`manager-auto-rule-collect-${kind}`, translate('managerAutoCollect', { kind }), chosen.includes(kind));
    box.value = kind;
    collect.append(label);
    return box;
  });
  const linkPattern = input('manager-auto-rule-links', rule.linkPattern || '', { placeholder: '*/download/*' });
  const linkField = field(translate('managerAutoRuleLinks'), linkPattern, 'manager-auto-rule-links');
  const showLinks = () => { linkField.hidden = !kindBoxes[AUTO_COLLECT.indexOf('links')].checked; };
  collect.addEventListener('change', showLinks);
  showLinks();
  const minWidth = input('manager-auto-rule-min-width', conditions.minWidth || '', { type: 'number', min: 0, placeholder: '1500' });
  const minHeight = input('manager-auto-rule-min-height', conditions.minHeight || '', { type: 'number', min: 0 });
  const minSize = input('manager-auto-rule-min-size', kilobytes(conditions.minSize), { type: 'number', min: 0 });
  const maxSize = input('manager-auto-rule-max-size', kilobytes(conditions.maxSize), { type: 'number', min: 0 });
  const extensions = input('manager-auto-rule-extensions', (conditions.extensions || []).join(', '), { placeholder: 'jpg, png' });
  const contains = input('manager-auto-rule-contains', conditions.urlContains || '');
  const regex = input('manager-auto-rule-regex', conditions.urlRegex || '');
  const checkRegex = () => {
    const invalid = !isValidRegex(regex.value.trim());
    regex.setAttribute('aria-invalid', String(invalid));
    regex.title = invalid ? translate('managerRuleInvalid') : '';
    return !invalid;
  };
  regex.addEventListener('input', checkRegex);
  checkRegex();
  const when = makeElement('select', 'select', '', 'manager-auto-rule-when');
  fillSelect(when, AUTO_WHEN, (value) => translate('managerAutoRuleWhen', { when: value }));
  when.value = AUTO_WHEN.includes(rule.when) ? rule.when : 'new';
  const folder = input('manager-auto-rule-folder', rule.folder || '', { placeholder: '{site}/{rule}' });
  const perMinute = input('manager-auto-rule-per-minute', rule.perMinute || AUTO_RULE_LIMITS.PER_MINUTE, { type: 'number', min: 1 });
  perMinute.max = String(AUTO_RULE_LIMITS.MAX_PER_MINUTE);
  const privateWindows = check('manager-auto-rule-private', translate('managerAutoRulePrivate'), rule.privateWindows === true);
  privateWindows.label.hidden = !privateAllowed;
  const tokens = makeElement('p', 'tokens', '', 'manager-auto-rule-tokens');
  tokens.append(makeElement('span', '', translate('managerRuleTokens'), 'manager-auto-rule-tokens-label'), ...['site', 'rule', 'kind'].map((token) => makeElement('code', '', `{${token}}`, 'manager-auto-rule-token')));
  const problem = makeElement('p', 'plan-problem', '', 'manager-auto-rule-problem');
  problem.setAttribute('role', 'alert');
  const line = (testid, ...fields) => {
    const row = makeElement('div', 'rule-line', '', testid);
    row.append(...fields);
    return row;
  };
  const read = () => ({
    ...rule, name: name.value.trim(), host: cleanHost(host.value), path: path.value.trim(), collect: kindBoxes.filter((box) => box.checked).map((box) => box.value),
    linkPattern: linkPattern.value.trim(), when: when.value, folder: folder.value.trim(), perMinute: numberOf(perMinute), privateWindows: privateAllowed && privateWindows.box.checked,
    conditions: {
      minWidth: numberOf(minWidth), minHeight: numberOf(minHeight), minSize: numberOf(minSize, KILOBYTE), maxSize: numberOf(maxSize, KILOBYTE),
      extensions: extensions.value, urlContains: contains.value.trim(), urlRegex: regex.value.trim(),
    },
  });
  const valid = () => {
    let error = '';
    if (!cleanHost(host.value)) error = 'host';
    else if (!kindBoxes.some((box) => box.checked)) error = 'collect';
    else if (!checkRegex()) error = 'regex';
    host.setAttribute('aria-invalid', String(error === 'host'));
    problem.textContent = error ? translate('managerAutoRuleError', { error }) : '';
    return !error;
  };
  const buttons = makeElement('div', 'dialog-buttons', '', 'manager-auto-rule-buttons');
  buttons.append(
    makeButton('manager-auto-rule-cancel', translate('cancel'), { className: 'button', run: () => { form.hidden = true; form.replaceChildren(); document.querySelector('[data-testid="manager-auto-rule-add"]')?.focus(); } }),
    makeButton('manager-auto-rule-test-button', translate('managerAutoRuleTest'), { className: 'button', run: () => { if (valid()) test(read()); } }),
  );
  const save = makeButton('manager-auto-rule-save', translate('managerAutoRuleSave'), { className: 'button text' });
  save.type = 'submit';
  buttons.append(save);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!valid()) { form.querySelector('[aria-invalid="true"]')?.focus(); return; }
    const answer = await askAutoRules({ action: 'save', rule: read() });
    if (!answer || !answer.ok) { problem.textContent = translate('managerAutoRuleError', { error: answer && answer.error === 'full' ? 'full' : 'host' }); return; }
    form.hidden = true;
    form.replaceChildren();
    announce(translate('managerAutoRuleSaved'));
    await saved();
    const row = [...document.querySelectorAll('[data-testid="manager-auto-rules-list"] li')].find((item) => item.dataset.key === answer.id);
    row?.querySelector('[data-testid="manager-auto-rule-edit"]')?.focus();
  };
  form.replaceChildren(
    heading,
    line('manager-auto-rule-where-line', field(translate('managerAutoRuleName'), name, 'manager-auto-rule-name'), field(translate('managerAutoRuleHost'), host, 'manager-auto-rule-host'),
      field(translate('managerAutoRulePath'), path, 'manager-auto-rule-path')),
    collect, linkField,
    line('manager-auto-rule-size-line', field(translate('managerAutoRuleMinWidth'), minWidth, 'manager-auto-rule-min-width'), field(translate('managerAutoRuleMinHeight'), minHeight, 'manager-auto-rule-min-height'),
      field(translate('managerAutoRuleMinSize'), minSize, 'manager-auto-rule-min-size'), field(translate('managerAutoRuleMaxSize'), maxSize, 'manager-auto-rule-max-size')),
    line('manager-auto-rule-address-line', field(translate('managerAutoRuleExtensions'), extensions, 'manager-auto-rule-extensions'), field(translate('managerAutoRuleContains'), contains, 'manager-auto-rule-contains'),
      field(translate('managerAutoRuleRegex'), regex, 'manager-auto-rule-regex')),
    line('manager-auto-rule-when-line', field(translate('managerAutoRuleWhenLabel'), when, 'manager-auto-rule-when'), field(translate('managerAutoRuleFolder'), folder, 'manager-auto-rule-folder'),
      field(translate('managerAutoRulePerMinute'), perMinute, 'manager-auto-rule-per-minute')),
    tokens, privateWindows.label, problem, buttons,
  );
}
// "Try": what the rule would download in its site's open page now (nothing is downloaded).
async function testAutoRule(rule, box) {
  const heading = makeElement('h3', '', translate('managerAutoRuleTest'), 'manager-auto-rule-test-title');
  box.hidden = false;
  box.replaceChildren(heading, makeElement('p', 'rule-result none', translate('managerAutoRuleTesting'), 'manager-auto-rule-test-result'));
  const answer = await askAutoRules({ action: 'test', rule });
  const output = makeElement('p', 'rule-result', '', 'manager-auto-rule-test-result');
  if (!answer || !answer.ok) {
    output.textContent = translate('managerAutoRuleTestFailed', { error: answer && ['no-tab', 'page'].includes(answer.error) ? answer.error : 'other' });
    output.classList.add('none');
    box.replaceChildren(heading, output);
    return;
  }
  output.textContent = translate('managerAutoRuleTestResult', { count: answer.count, total: answer.total, title: answer.page.title || answer.page.url });
  output.classList.toggle('none', !answer.count);
  const found = makeElement('ul', 'auto-rule-found', '', 'manager-auto-rule-found');
  found.replaceChildren(...answer.items.slice(0, 20).map((item) => {
    const row = makeElement('li', '', nameOfUrl(item.url), 'manager-auto-rule-found-item');
    row.title = item.url;
    if (item.width && item.height) row.append(makeElement('span', 'auto-rule-found-size', ` ${item.width}×${item.height}`, 'manager-auto-rule-found-dimensions'));
    return row;
  }));
  box.replaceChildren(heading, output, found);
}
// The media downloader's draft: opened in the editor once, then forgotten.
async function openAutoRuleDraft(draft) {
  if (!draft || !draft.rule || Date.now() - (draft.at || 0) > 10 * 60 * 1000) return;
  await chrome.storage.session.remove(KEY.AUTO_RULE_DRAFT).catch(() => {});
  openAutoRules(draft.rule);
}
let autoRulesReading = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes[KEY.AUTO_RULE_DRAFT] && changes[KEY.AUTO_RULE_DRAFT].newValue) openAutoRuleDraft(changes[KEY.AUTO_RULE_DRAFT].newValue);
  if (area === 'local' && autoRulesView && (changes[KEY.AUTO_RULES] || changes[KEY.AUTO_RULES_SEEN])) {
    clearTimeout(autoRulesReading);
    autoRulesReading = setTimeout(() => autoRulesView && autoRulesView.draw(), 200);
  }
});

// ----------------------------------------------------------------------------- planned, in turbo, resuming by themselves
// The plan (KEY.DOWNLOAD_PLAN: utils/download-planner.js), the turbo downloads (KEY.TURBO_JOBS: utils/turbo.js) and the
// downloads auto-resume will take up again (KEY.DOWNLOAD_RETRIES: utils/download-resume.js), drawn as they change, their
// times counting down; their buttons ask the background (MESSAGE.DOWNLOADS). ↑ ↓ go through them, ← → through a row's buttons.
const queue = { plan: [], turbo: [], recordings: [], galleries: [], retries: {}, nodes: new Map(), timer: 0 };
const queueElements = { section: byId('queue'), list: byId('queue-list'), summary: byId('queue-summary'), add: byId('add-download'), resumeAll: byId('resume-all'), retryFailed: byId('retry-failed') };
const askBackground = (message) => chrome.runtime.sendMessage({ type: MESSAGE.DOWNLOADS, ...message }).catch(() => null);
const WEB_ADDRESS = /^(https?|ftp):\/\/\S+$/i;
const TURBO_LOOK = { running: 'running', saving: 'running', paused: 'paused', waiting: 'paused', failed: 'failed' };

async function readQueue() {
  const stored = await chrome.storage.local.get([KEY.DOWNLOAD_PLAN, KEY.TURBO_JOBS, KEY.DOWNLOAD_RETRIES, KEY.RECORDINGS]).catch(() => ({}));
  queue.plan = cleanPlan(stored[KEY.DOWNLOAD_PLAN]);
  queue.recordings = Array.isArray(stored[KEY.RECORDINGS]) ? stored[KEY.RECORDINGS].filter((job) => job && typeof job.id === 'string') : [];
  queue.turbo = Array.isArray(stored[KEY.TURBO_JOBS]) ? stored[KEY.TURBO_JOBS].filter((job) => job && typeof job.id === 'string') : [];
  const retries = stored[KEY.DOWNLOAD_RETRIES];
  queue.retries = retries && typeof retries === 'object' ? retries : {};
  drawQueue();
}
// The Download gallery… crawls (KEY.GALLERY_JOBS, in the session: utils/gallery-crawl.js), asked of the background.
async function readGalleries() {
  const answer = await chrome.runtime.sendMessage({ type: MESSAGE.GALLERY, action: 'list' }).catch(() => null);
  queue.galleries = answer && Array.isArray(answer.jobs) ? answer.jobs : [];
  drawQueue();
}
let queueReading = 0, galleriesReading = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes[KEY.GALLERY_JOBS]) { clearTimeout(galleriesReading); galleriesReading = setTimeout(readGalleries, 250); }
  if (area === 'local' && changes[KEY.PREFERENCES]) setTimeout(drawQueue, 0); // (the summary says the limit and the quiet hours: after readPreferences)
  if (area !== 'local' || !(changes[KEY.DOWNLOAD_PLAN] || changes[KEY.TURBO_JOBS] || changes[KEY.DOWNLOAD_RETRIES] || changes[KEY.RECORDINGS])) return;
  clearTimeout(queueReading);
  queueReading = setTimeout(readQueue, 100);
});

// "in 5 minutes", "tomorrow at 08:30"...: as the page's language says them.
function whenText(time) {
  const seconds = Math.round((time - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(uiLang(), { numeric: 'auto' });
  const distance = Math.abs(seconds);
  if (distance < 60) return format.format(Math.max(seconds, 1), 'second');
  if (distance < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (distance < 86400) return format.format(Math.round(seconds / 3600), 'hour');
  return format.format(Math.round(seconds / 86400), 'day');
}
const momentText = (time) => new Intl.DateTimeFormat(uiLang(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time));
const dayName = (day) => new Intl.DateTimeFormat(uiLang(), { weekday: 'short' }).format(new Date(2024, 0, 7 + day)); // (7 January 2024: a Sunday)
const listText = (items) => (typeof Intl.ListFormat === 'function' ? new Intl.ListFormat(uiLang(), { type: 'conjunction', style: 'short' }).format(items) : items.join(', '));
const nameOfUrl = (url) => { try { return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || new URL(url).host); } catch { return url; } };

// Each line: what it is (its key), its name, a badge, the words under it, the bar, and its buttons (drawn again only as
// what they can do changes, so the focus stays on one while the time counts down).
function queueLines() {
  const lines = [...recordingLines(), ...galleryLines()];
  for (const job of queue.turbo) {
    const progress = job.size ? translate('downloadProgress', { loaded: size(job.done || 0), total: size(job.size) }) : size(job.done || 0);
    let status;
    if (job.state === 'running') {
      const parts = [progress];
      if (job.speed > 0) parts.push(size(job.speed, true));
      if (job.speed > 0 && job.size) parts.push(translate('downloadTimeLeft', { time: formatDuration(Math.max(0, (job.size - (job.done || 0)) / job.speed)) }));
      if (job.connections) parts.push(translate('managerTurboConnections', { count: job.connections }));
      status = parts.join(' · ');
    } else if (job.state === 'waiting') status = translate('managerTurboWaiting', { when: whenText(job.retryAt || Date.now()) });
    else if (job.state === 'paused') status = `${translate('downloadPaused')} · ${progress}`;
    else if (job.state === 'saving') status = translate('managerTurboSaving');
    else status = translate('managerTurboFailed');
    const actions = job.state === 'running' || job.state === 'waiting' ? ['turbo-pause', 'turbo-cancel'] : job.state === 'saving' ? [] : ['turbo-resume', 'turbo-cancel'];
    lines.push({ key: `turbo:${job.id}`, kind: 'turbo', id: job.id, look: TURBO_LOOK[job.state] || 'running', name: job.name || nameOfUrl(job.url), turbo: true, status, actions, job });
  }
  const limit = state.preferences.downloadRetryLimit || 5;
  for (const [id, entry] of Object.entries(queue.retries)) {
    const item = state.items.get(Number(id));
    if (!item || item.state !== 'interrupted' || !entry.at) continue;
    lines.push({
      key: `retry:${id}`, kind: 'retry', id: Number(id), look: 'paused', name: recordOf(Number(id))?.name || nameOfUrl(item.url),
      status: translate('managerRetryStatus', { when: whenText(entry.at), attempt: entry.attempts || 1, limit }), actions: ['retry-now'],
    });
  }
  for (const entry of [...queue.plan].sort((first, second) => (first.queued === second.queued ? first.nextRun - second.nextRun : first.queued ? -1 : 1))) {
    const status = !entry.enabled ? 'paused' : entry.queued ? 'queued' : entry.repeat;
    const days = listText(entry.days.map(dayName));
    let text = translate('managerPlanStatus', { status, time: entry.nextRun ? momentText(entry.nextRun) : '', clock: entry.time, days });
    if (entry.enabled && !entry.queued && entry.nextRun) text += ` · ${whenText(entry.nextRun)}`;
    if (entry.lastError) text += ` · ${translate('managerPlanFailed')}`;
    lines.push({
      key: `plan:${entry.id}`, kind: 'plan', id: entry.id, look: entry.lastError ? 'failed' : entry.enabled ? 'planned' : 'paused', name: entry.filename || nameOfUrl(entry.url),
      turbo: entry.turbo, status: text, actions: ['plan-start', entry.enabled ? 'plan-pause' : 'plan-resume', 'plan-edit', 'plan-remove'], entry,
    });
  }
  return lines;
}
// The live recordings (KEY.RECORDINGS: utils/recordings.js): how long, how large, how many parts and at what bit rate so far.
const RECORD_LOOK = { recording: 'running', finishing: 'running', saving: 'running', failed: 'failed' };
function recordingLines() {
  return queue.recordings.map((job) => {
    let status;
    if (job.state === 'recording') {
      const parts = [translate('recordProgress', { time: formatDuration((job.elapsed || 0) / 1000), size: size(job.bytes || 0), segments: job.segments || 0 })];
      if (job.bitrate > 0) parts.push(translate('recordBitrate', { kilobits: Math.round(job.bitrate / 1000) }));
      if (job.gaps > 0) parts.push(translate('recordGaps', { count: job.gaps }));
      status = parts.join(' · ');
    } else if (job.state === 'finishing') status = translate('recordFinishing');
    else if (job.state === 'saving') status = translate('managerTurboSaving');
    else status = translate('recordFailedStatus', { error: ['interrupted', 'save', 'drm'].includes(job.error) ? job.error : job.drm && job.drm.length ? 'drm' : 'other' });
    const actions = job.state === 'recording' ? ['record-stop', 'record-cancel'] : job.state === 'failed' ? ['record-remove'] : [];
    return { key: `record:${job.id}`, kind: 'record', id: job.id, look: RECORD_LOOK[job.state] || 'running', name: job.title || nameOfUrl(job.url), live: true, status, actions };
  });
}
// The gallery crawls: what each found so far (or in the end); a running one can be stopped, an ended one taken off.
const GALLERY_LOOK = { running: 'running', done: 'done', cancelled: 'paused', error: 'failed', interrupted: 'failed' };
function galleryLines() {
  return queue.galleries.map((job) => {
    let name = job.title || job.pattern || job.start;
    try { if (!job.title && job.mode === 'pages') name = new URL(job.start).host + new URL(job.start).pathname; } catch {}
    return {
      key: `gallery:${job.id}`, kind: 'gallery', id: job.id, look: GALLERY_LOOK[job.status] || 'running', name: translate('managerGalleryName', { name }),
      status: galleryProgressText(job), actions: job.status === 'running' ? ['gallery-cancel'] : ['gallery-remove'],
    };
  });
}
const QUEUE_ACTION_LABELS = {
  'record-stop': 'recordStop', 'record-cancel': 'cancel', 'record-remove': 'recordRemove', 'gallery-cancel': 'galleryStop', 'gallery-remove': 'recordRemove',
  'turbo-pause': 'downloadPause', 'turbo-resume': 'downloadResume', 'turbo-cancel': 'cancel', 'retry-now': 'managerResumeNow', 'plan-start': 'managerStartNow',
  'plan-pause': 'downloadPause', 'plan-resume': 'downloadResume', 'plan-edit': 'managerPlanEdit', 'plan-remove': 'managerPlanRemove',
};
const QUEUE_ACTION_ICONS = {
  'record-stop': 'stop', 'record-cancel': 'cancel', 'record-remove': 'delete', 'gallery-cancel': 'stop', 'gallery-remove': 'remove',
  'turbo-pause': 'pause', 'turbo-resume': 'resume', 'turbo-cancel': 'cancel', 'retry-now': 'resume', 'plan-start': 'again', 'plan-pause': 'pause', 'plan-resume': 'resume',
  'plan-edit': 'source', 'plan-remove': 'delete',
};
async function queueAction(line, action) {
  let answer;
  if (action === 'plan-edit') { openPlanDialog(line.entry); return; }
  if (action === 'gallery-cancel' || action === 'gallery-remove') {
    answer = await chrome.runtime.sendMessage({ type: MESSAGE.GALLERY, action: action === 'gallery-cancel' ? 'cancel' : 'remove', id: line.id }).catch(() => null);
    if (answer && answer.ok) readGalleries();
  } else if (action === 'retry-now') answer = await askBackground({ action: 'retry', id: line.id });
  else if (action === 'plan-pause' || action === 'plan-resume') answer = await askBackground({ action: 'plan-pause', id: line.id, paused: action === 'plan-pause' });
  else answer = await askBackground({ action, id: line.id });
  if (!answer || !answer.ok) toast(translate('actionFailed'));
  else if (action === 'record-stop') announce(translate('recordStopping', { name: line.name }));
  else if (action === 'plan-remove' || action === 'turbo-cancel') announce(translate('managerRemovedFromPlan', { name: line.name }));
}
function queueNode(line) {
  const node = makeElement('li', 'job', '', `manager-queue-${line.kind}`);
  node.dataset.key = line.key;
  const text = makeElement('div', 'text', '', 'manager-queue-text');
  const title = makeElement('span', 'title', '', 'manager-queue-title');
  const name = makeElement('span', 'name', '', 'manager-queue-name');
  const badge = makeElement('span', 'badge', translate('managerTurboBadge'), 'manager-queue-turbo-badge');
  const live = makeElement('span', 'badge live', translate('downloadsBadgeLive'), 'manager-queue-live-badge');
  title.append(name, badge, live);
  const status = makeElement('span', 'status', '', 'manager-queue-status');
  text.append(title, status);
  const buttons = makeElement('div', 'buttons', '', 'manager-queue-buttons');
  const bar = makeElement('div', 'bar segments', '', 'manager-queue-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  node.append(text, buttons, bar);
  return { node, name, badge, live, status, buttons, bar, actions: '' };
}
// A turbo download's bar: each of its parts where it lies in the file, filled as far as it has come.
function drawSegments(bar, job) {
  const total = job && job.size;
  bar.hidden = !total;
  if (!total) return;
  const segments = Array.isArray(job.segments) ? job.segments : [];
  const fills = segments.map((segment) => {
    const fill = bar.ownerDocument.createElement('i');
    fill.dataset.testid = 'manager-queue-segment';
    fill.style.insetInlineStart = `${(segment.start / total) * 100}%`;
    fill.style.width = `${(Math.max(0, segment.position - segment.start) / total) * 100}%`;
    return fill;
  });
  if (!fills.length) {
    const fill = bar.ownerDocument.createElement('i');
    fill.dataset.testid = 'manager-queue-segment';
    fill.style.width = `${((job.done || 0) / total) * 100}%`;
    fills.push(fill);
  }
  bar.replaceChildren(...fills);
  const percent = Math.round(((job.done || 0) / total) * 100);
  bar.setAttribute('aria-valuenow', String(percent));
  bar.setAttribute('aria-label', translate('managerTurboParts', { count: segments.length || 1, percent }));
}
function drawQueue() {
  const lines = queueLines();
  queueElements.section.hidden = !lines.length;
  const limit = state.preferences.downloadQueueLimit || 0;
  const summary = [translate('managerQueueLimit', { count: limit })];
  if (state.preferences.downloadWindow) summary.push(translate('managerQueueWindow', { from: state.preferences.downloadWindowFrom, to: state.preferences.downloadWindowTo }));
  setText(queueElements.summary, summary.join(' · '));
  const kept = new Set(lines.map((line) => line.key));
  for (const [key, parts] of queue.nodes) if (!kept.has(key)) { parts.node.remove(); queue.nodes.delete(key); }
  lines.forEach((line, index) => {
    let parts = queue.nodes.get(line.key);
    if (!parts) { parts = queueNode(line); queue.nodes.set(line.key, parts); }
    parts.node.dataset.state = line.look;
    setText(parts.name, line.name);
    parts.name.title = line.name;
    parts.badge.hidden = !line.turbo;
    parts.live.hidden = !line.live;
    setText(parts.status, line.status);
    if (line.kind === 'turbo') drawSegments(parts.bar, line.job); else parts.bar.hidden = true;
    const signature = line.actions.join(' ');
    if (parts.actions !== signature) {
      const focused = parts.buttons.contains(document.activeElement) ? document.activeElement.dataset.testid : '';
      parts.buttons.replaceChildren(...line.actions.map((action) => makeButton(`manager-queue-${action}`, translate(QUEUE_ACTION_LABELS[action]), {
        icon: QUEUE_ACTION_ICONS[action], className: 'button ghost' + (action.endsWith('remove') || action.endsWith('cancel') ? ' danger' : ''), iconOnly: true,
        run: () => queueAction(queue.lines.find((each) => each.key === line.key) || line, action),
      })));
      parts.actions = signature;
      if (focused) (parts.buttons.querySelector(`[data-testid="${focused}"]`) || parts.buttons.querySelector('button') || queueElements.list).focus();
    }
    if (queueElements.list.children[index] !== parts.node) queueElements.list.insertBefore(parts.node, queueElements.list.children[index] || null);
  });
  queue.lines = lines;
  clearInterval(queue.timer);
  queue.timer = lines.length ? setInterval(drawQueue, 1000) : 0; // (the countdowns)
}
arrowKeys.arrowRows(queueElements.list, { rows: ':scope > li', keyOf: (row) => row.dataset.key });

// "Add download" and a planned one's "Change": the address, the name, turbo, and when it starts (now, when the queue has
// room, at a date and time, every day or on some days of the week at a time, only while the computer is idle).
const PLAN_STARTS = ['now', 'queue', 'at', 'daily', 'weekly'];
function openPlanDialog(entry = null) {
  const editing = !!entry;
  openDialog({
    title: translate(editing ? 'managerPlanEditTitle' : 'managerAddTitle'), testid: 'manager-plan',
    build: (body, close) => {
      const form = makeElement('form', 'plan-form', '', 'manager-plan-form');
      form.noValidate = true;
      const field = (labelText, control, testid) => {
        const label = makeElement('label', 'rule-field', '', `${testid}-label`);
        label.append(makeElement('span', '', labelText, `${testid}-text`), control);
        return label;
      };
      const input = (testid, type, value = '') => {
        const element = makeElement('input', 'input', '', testid);
        element.type = type;
        element.value = value;
        element.spellcheck = false;
        return element;
      };
      const url = input('manager-plan-url', 'url', entry ? entry.url : '');
      url.placeholder = 'https://example.com/file.zip';
      url.autofocus = true;
      const filename = input('manager-plan-name', 'text', entry ? entry.filename : '');
      filename.placeholder = translate('managerAddNameHint');
      const check = (testid, text, checked) => {
        const box = makeElement('input', '', '', testid);
        box.type = 'checkbox';
        box.checked = checked;
        const label = makeElement('label', 'check', '', `${testid}-label`);
        label.append(box, makeElement('span', '', text, `${testid}-text`));
        return { box, label };
      };
      const turbo = check('manager-plan-turbo', translate('managerAddTurbo'), entry ? entry.turbo : state.preferences.downloadTurbo === true);
      const idle = check('manager-plan-idle', translate('managerAddIdle'), entry ? entry.idle : false);
      const starts = makeElement('select', 'select', '', 'manager-plan-start');
      const choices = editing ? PLAN_STARTS.filter((choice) => choice !== 'now') : PLAN_STARTS;
      fillSelect(starts, choices, (choice) => translate('managerAddStart', { start: choice }));
      starts.value = !entry ? 'now' : entry.repeat !== 'once' ? entry.repeat : entry.at ? 'at' : 'queue';
      const soon = new Date(Date.now() + 60 * 60 * 1000);
      const at = input('manager-plan-at', 'datetime-local', localMinute(entry && entry.at ? entry.at : soon.setMinutes(0, 0, 0)));
      const time = input('manager-plan-time', 'time', entry && entry.time ? entry.time : timeOfDay(soon.getTime()));
      const days = makeElement('fieldset', 'choices', '', 'manager-plan-days');
      days.append(makeElement('legend', '', translate('managerAddDays'), 'manager-plan-days-label'));
      const chosenDays = entry && entry.days.length ? entry.days : [new Date().getDay()];
      const dayBoxes = [1, 2, 3, 4, 5, 6, 0].map((day) => {
        const { box, label } = check(`manager-plan-day-${day}`, dayName(day), chosenDays.includes(day));
        box.value = String(day);
        days.append(label);
        return box;
      });
      const atField = field(translate('managerAddAt'), at, 'manager-plan-at');
      const timeField = field(translate('managerAddTime'), time, 'manager-plan-time');
      const sync = () => {
        atField.hidden = starts.value !== 'at';
        timeField.hidden = !['daily', 'weekly'].includes(starts.value);
        days.hidden = starts.value !== 'weekly';
        idle.label.hidden = starts.value === 'now';
      };
      starts.addEventListener('change', sync);
      sync();
      const problem = makeElement('p', 'plan-problem', '', 'manager-plan-problem');
      problem.setAttribute('role', 'alert');
      const buttons = makeElement('div', 'dialog-buttons', '', 'manager-plan-buttons');
      const save = makeButton('manager-plan-save', translate(editing ? 'managerPlanSave' : 'managerAddSave'), { className: 'button text' });
      save.type = 'submit';
      buttons.append(makeButton('manager-plan-cancel', translate('cancel'), { className: 'button', run: close }), save);
      const lines = makeElement('div', 'rule-line', '', 'manager-plan-when');
      lines.append(field(translate('managerAddWhen'), starts, 'manager-plan-start'), atField, timeField);
      form.append(field(translate('managerAddUrl'), url, 'manager-plan-url'), field(translate('managerAddName'), filename, 'manager-plan-name'), turbo.label, lines, days, idle.label,
        makeElement('p', 'setting-note', translate('managerAddNote'), 'manager-plan-note'), problem, buttons);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const address = url.value.trim();
        const fail = (text, element) => { problem.textContent = text; if (element) { element.setAttribute('aria-invalid', 'true'); element.focus(); } };
        url.setAttribute('aria-invalid', 'false');
        if (!WEB_ADDRESS.test(address)) return fail(translate('managerAddBadUrl'), url);
        const start = starts.value;
        const download = { url: address, filename: filename.value.trim(), turbo: turbo.box.checked };
        let answer;
        if (start === 'now') answer = await askBackground({ action: 'add', download });
        else {
          const moment = start === 'at' ? new Date(at.value).getTime() : 0;
          if (start === 'at' && !(moment > Date.now())) return fail(translate('managerAddPast'), at);
          const weekDays = dayBoxes.filter((box) => box.checked).map((box) => Number(box.value));
          if (start === 'weekly' && !weekDays.length) return fail(translate('managerAddNoDays'), dayBoxes[0]);
          const planned = { ...download, idle: idle.box.checked, repeat: ['daily', 'weekly'].includes(start) ? start : 'once', at: moment, time: time.value, days: start === 'weekly' ? weekDays : [] };
          answer = await askBackground(editing ? { action: 'plan-update', id: entry.id, entry: planned } : { action: 'plan-add', entry: planned });
        }
        if (!answer || !answer.ok) return fail(translate('actionFailed'));
        close();
        const name = download.filename || nameOfUrl(address);
        announce(start === 'now' ? translate('managerAddStarted', { name }) : translate('managerAddPlanned', { name }));
      });
      body.append(form);
    },
  });
}
queueElements.add.addEventListener('click', () => openPlanDialog());
// "Resume all" runs here, not in the background: Chrome resumes a download it has given up retrying only from a click.
queueElements.resumeAll.addEventListener('click', async () => {
  let count = 0;
  for (const item of await chrome.downloads.search({}).catch(() => [])) {
    const stopped = (item.state === 'in_progress' && item.paused) || (item.state === 'interrupted' && item.error !== 'USER_CANCELED');
    if (!stopped || !item.canResume) continue;
    try { await chrome.downloads.resume(item.id); count++; } catch {}
  }
  toast(translate('managerResumedCount', { count }));
});
queueElements.retryFailed.addEventListener('click', async () => {
  const answer = await askBackground({ action: 'retry-failed' });
  toast(answer && answer.ok ? translate('managerRetriedCount', { count: answer.count }) : translate('actionFailed'));
});

// ----------------------------------------------------------------------------------------- the media downloader's part
// download.js says how many jobs it has and how far the running ones are: its part shows while it has any.
const showMedia = (count) => { elements.media.hidden = !count; };
document.addEventListener('download-jobs', (event) => {
  showMedia(event.detail.count);
  state.mediaPercent = event.detail.percent;
  scheduleRender();
});
showMedia(document.getElementById('list').children.length);

// ---------------------------------------------------------------------------------------------------------- start
if (IS_FIREFOX) favicons = await getFavicons().catch(() => ({}));
await readPreferences();
await loadDownloads();
render();
await readQueue();
readGalleries();
openAutoRuleDraft((await chrome.storage.session.get(KEY.AUTO_RULE_DRAFT).catch(() => ({})))[KEY.AUTO_RULE_DRAFT]);
