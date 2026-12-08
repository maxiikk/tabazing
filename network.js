// The network inspector page (markup/network.html): what one tab asks of the network, as the browser's own developer tools
// show it, live. It listens to chrome.webRequest itself, for that tab only and only while it is open (the background's
// listeners are not involved); the page's own Resource Timing adds the phases, protocols and sizes; with "Capture bodies"
// a hook in the page (networkHook, utils/network.js) adds what fetch, XMLHttpRequest and WebSockets sent and received.
// Nothing captured is stored: it lives in this page until it is closed, or exported as a HAR file.
import { VERSION, MESSAGE, KEY } from './utils/constants.js';
import { loadLang, localizePage, uiLang, isRtl } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { IS_FIREFOX, THROTTLING_AVAILABLE } from './utils/browser.js';
import { THROTTLE_PRESET_IDS, THROTTLE_PRESET_LABELS, THROTTLE_PROBLEM_LABELS } from './utils/throttle-settings.js';
import {
  NETWORK_COLUMNS, NETWORK_DEFAULT_COLUMNS, NETWORK_MAX_REQUESTS, NETWORK_TIME_FORMATS, NETWORK_SIZE_UNITS, NETWORK_OPEN_IN,
  getNetworkSettings, updateNetworkSettings, networkTabOf, isInspectableUrl,
} from './utils/network-open.js';
import {
  createRecord, cleanHeaders, headerValue, nameOf, mimeTypeOf, NETWORK_KINDS, kindOf, statusClass, reasonOf, parseStatusLine,
  sizeOf, durationOf, speedOf, formatSize, formatDuration, formatSpeed, FILTER_KEYS, FILTER_IS, parseFilter, matchesFilter,
  cookieNames, setCookieNames, sortRecords, toggleSort, waterfallRange, waterfallPosition, waterfallSegments, timingPhases,
  initiatorText, curlCommand, powerShellCommand, fetchCode, harLog, recordsFromHar, pairsText, parseCookies, responseCookies,
  queryParameters, payloadOf, errorKind, viewOf, prettyText, highlight, jsonPath, networkHook, networkHookTake,
  recordForHookEntry, pageTimings, recordForTiming, applyTiming, recordsText, responseBodyOf, replayOf, replayRequest, parseServerTiming,
} from './utils/network.js';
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

const ROW_HEIGHT = 28;
const OVERSCAN = 12;
const RENDER_WITHOUT_HEIGHT = 60;    // rows drawn when the list's height is unknown (before layout)
const HOOK_LIMIT = 2 * 1024 * 1024;  // characters of a body the hook keeps
const FETCH_LIMIT = 5 * 1024 * 1024; // bytes of a response fetched again
const TIMINGS_EVERY = 2000;
const HOOK_EVERY = 800;
const HOOK_PATIENCE = 10000;         // how long a hook entry waits for its request to show up
const COLUMN_WIDTHS = { name: 260, status: 96, method: 76, type: 96, initiator: 180, protocol: 80, remote: 150, size: 120, time: 84, speed: 104, priority: 84, cookies: 80, setCookies: 96, cache: 96, waterfall: 300 };
const NUMERIC = new Set(['size', 'time', 'speed', 'cookies', 'setCookies']);

const elements = Object.fromEntries(['app', 'tab', 'tab-icon', 'record', 'clear', 'reload', 'preserve', 'bodies', 'import', 'export', 'throttle', 'throttle-text', 'request-rules', 'settings', 'import-file',
  'filter', 'filter-help-button', 'filter-help', 'filter-help-list', 'kinds', 'errors-only', 'third-party', 'hide-data', 'hide-extensions', 'notice', 'main',
  'grid', 'viewport', 'header-row', 'spacer', 'rows', 'empty', 'empty-text', 'empty-reload', 'splitter', 'detail', 'detail-close', 'detail-title', 'replay',
  'copy', 'detail-tabs', 'detail-panel', 'summary', 'live', 'toast']
  .map((id) => [id.replace(/-(\w)/g, (match, letter) => letter.toUpperCase()), document.getElementById(id)]));

const state = {
  tabId: networkTabOf(location.href),
  tab: null,
  settings: await getNetworkSettings(),
  records: [],            // in the order they started
  current: new Map(),     // webRequest's requestId -> its record now (a redirect starts a new one)
  hops: new Map(),        // requestId -> how many times it was redirected
  recording: true,
  listening: false,
  pageUrl: '',
  pageStart: null,
  markers: { contentLoaded: null, loaded: null },
  timingsSince: 0,
  filterParts: [],
  kinds: new Set(),
  shown: [],              // the records the list shows, filtered and sorted
  selectedId: null,
  focusedIndex: -1,
  detailTab: 'headers',
  hookEntries: [],        // the hook's entries not matched to a request yet
  hookTimer: 0,
  timingsTimer: 0,
  dirty: false,
  frame: 0,
  socketCount: 0,
  headerSearch: '',
  rawHeaders: false,
  selectedHeaders: new Set(),
  responseSearch: '',
  messageSearch: '',
  pretty: true,
  wrap: false,
  copyFormat: 'lines',
  propertyFields: new Set(['url', 'status', 'type', 'initiator', 'transferred', 'duration', 'speed', 'error']),
  detailDirty: false,
};
state.timingsSince = Date.now();

const locale = () => uiLang() || 'en';
const size = (bytes) => formatSize(bytes, state.settings.sizeUnits, locale());
const duration = (milliseconds) => formatDuration(milliseconds, state.settings.timeFormat, locale());
const speed = (bytesPerSecond) => formatSpeed(bytesPerSecond, state.settings.sizeUnits, locale());

function makeElement(tag, className, text, testid) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null && text !== '') element.textContent = String(text);
  if (testid) element.dataset.testid = testid;
  return element;
}
function button(testid, label, className, action) {
  const element = makeElement('button', className, label, testid);
  element.type = 'button';
  if (action) element.addEventListener('click', action);
  return element;
}
const recordById = (id) => state.records.find((record) => record.id === id) || null;
const selectedRecord = () => (state.selectedId === null ? null : recordById(state.selectedId));

// ----------------------------------------------------------------------------------------- telling, copying, toasts

let toastTimer = 0;
function toast(text) {
  elements.toast.textContent = text;
  elements.toast.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove('shown'), 1800);
}
let lastAnnounced = 0;
function announce(text, urgent = false) {
  const now = Date.now();
  if (!urgent && now - lastAnnounced < 1500) return;
  lastAnnounced = now;
  elements.live.textContent = '';
  setTimeout(() => { elements.live.textContent = text; }, 30);
}
/** Put `text` on the clipboard and say so. */
async function copyText(text) {
  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(String(text)); copied = true; }
  } catch {}
  if (!copied) {
    const area = makeElement('textarea', 'copy-area', '', 'network-copy-area');
    area.value = String(text);
    document.body.append(area);
    area.select();
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
  }
  toast(copied ? translate('networkCopied') : translate('networkCopyFailed'));
  return copied;
}
/** `element` copies `text` (or what `text()` says when it is a function) when clicked, or with Enter. */
function copyOnClick(element, text) {
  element.classList.add('copyable');
  element.tabIndex = 0;
  element.title = translate('networkClickToCopy');
  const copy = (event) => { event.stopPropagation(); copyText(typeof text === 'function' ? text() : text); };
  element.addEventListener('click', copy);
  element.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); copy(event); } });
  return element;
}
function showNotice(text) {
  elements.notice.textContent = text || '';
  elements.notice.hidden = !text;
}

// ------------------------------------------------------------------------------------------------------- capturing

const CHROME_EXTRA = IS_FIREFOX ? [] : ['extraHeaders'];
const EVENTS = [
  ['onBeforeRequest', ['requestBody'], beforeRequest],
  ['onSendHeaders', ['requestHeaders', ...CHROME_EXTRA], sendHeaders],
  ['onHeadersReceived', ['responseHeaders', ...CHROME_EXTRA], headersReceived],
  ['onResponseStarted', ['responseHeaders', ...CHROME_EXTRA], responseStarted],
  ['onBeforeRedirect', ['responseHeaders', ...CHROME_EXTRA], beforeRedirect],
  ['onCompleted', ['responseHeaders', ...CHROME_EXTRA], completed],
  ['onErrorOccurred', [], errorOccurred],
];
/** Listen to the inspected tab's requests (only while recording, and only that tab's). */
function listen() {
  if (state.listening || !Number.isInteger(state.tabId) || !chrome.webRequest) return;
  const filter = { urls: ['<all_urls>'], tabId: state.tabId };
  for (const [name, options, handler] of EVENTS) {
    const event = chrome.webRequest[name];
    if (!event) continue;
    try { event.addListener(handler, filter, options.length ? options : undefined); } catch {
      try { event.addListener(handler, filter, options.filter((option) => option !== 'extraHeaders')); } catch {}
    }
  }
  state.listening = true;
}
function stopListening() {
  if (!state.listening || !chrome.webRequest) return;
  for (const [name, , handler] of EVENTS) { try { chrome.webRequest[name]?.removeListener(handler); } catch {} }
  state.listening = false;
}
const ours = (details) => state.recording && details && details.tabId === state.tabId;
const currentRecord = (details) => state.current.get(String(details.requestId)) || null;

function beforeRequest(details) {
  if (!ours(details)) return;
  const requestId = String(details.requestId);
  if (details.type === 'main_frame') navigated(details);
  let id = requestId;
  if (state.current.has(requestId)) {
    const hop = (state.hops.get(requestId) || 0) + 1;
    state.hops.set(requestId, hop);
    id = `${requestId}:${hop}`;
  }
  const record = createRecord(details, id);
  if (record.initiator === 'null') record.initiator = '';
  state.current.set(requestId, record);
  state.records.push(record);
  trim();
  changed();
}
// A new page in the tab: the list starts again (unless the log is preserved) and so do the markers.
function navigated(details) {
  if (!state.settings.preserveLog && !state.current.has(String(details.requestId))) clearRecords(false);
  state.pageUrl = details.url;
  state.pageStart = details.timeStamp;
  state.markers = { contentLoaded: null, loaded: null };
  state.timingsSince = details.timeStamp - 1000;
}
function trim() {
  const excess = state.records.length - state.settings.maxRequests;
  if (excess <= 0) return;
  const gone = state.records.splice(0, excess);
  for (const record of gone) if (state.current.get(record.requestId) === record) state.current.delete(record.requestId);
  if (gone.some((record) => record.id === state.selectedId)) closeDetail();
}
function sendHeaders(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  record.requestHeaders = cleanHeaders(details.requestHeaders);
  record.sendTime = details.timeStamp;
  changed(record);
}
function takeResponse(record, details) {
  if (details.statusCode) record.status = details.statusCode;
  if (details.statusLine) {
    const line = parseStatusLine(details.statusLine);
    if (line.text) record.statusText = line.text;
    if (line.protocol && !record.protocol) record.protocol = line.protocol;
  }
  if (Array.isArray(details.responseHeaders)) record.responseHeaders = cleanHeaders(details.responseHeaders);
  if (details.ip) record.ip = details.ip;
  if (details.fromCache) { record.fromCache = true; if (!record.cache) record.cache = 'disk'; }
  if (!record.timed && record.resourceSize === null) {
    const length = Number(headerValue(record.responseHeaders, 'content-length'));
    if (Number.isFinite(length) && length >= 0 && headerValue(record.responseHeaders, 'content-length') !== '') record.resourceSize = length;
  }
}
function headersReceived(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  takeResponse(record, details);
  if (record.responseTime === null) record.responseTime = details.timeStamp;
  changed(record);
}
function responseStarted(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  takeResponse(record, details);
  if (record.responseTime === null) record.responseTime = details.timeStamp;
  if (details.type === 'main_frame' && state.settings.bodies) injectHookSoon();
  changed(record);
}
function finish(record, details) {
  record.endTime = details.timeStamp;
  record.finished = true;
  if (record.sendTime === null) record.sendTime = record.startTime;
  if (Number.isFinite(details.responseSize) && details.responseSize > 0 && !record.timed) record.transferSize = details.responseSize; // Firefox says
}
function beforeRedirect(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  takeResponse(record, details);
  record.redirectUrl = details.redirectUrl || '';
  finish(record, details);
  changed(record);
}
function completed(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  takeResponse(record, details);
  finish(record, details);
  if (record.status >= 400) announceFailure(record);
  if (details.type === 'main_frame') setTimeout(collectTimings, 300);
  changed(record);
}
function errorOccurred(details) {
  const record = ours(details) && currentRecord(details);
  if (!record) return;
  record.error = String(details.error || 'net::ERR_FAILED');
  finish(record, details);
  announceFailure(record);
  changed(record);
}
function announceFailure(record) {
  const { name } = nameOf(record.url);
  announce(record.error ? translate('networkAnnounceFailed', { name, error: errorText(record.error) }) : translate('networkAnnounceStatus', { name, status: record.status }));
}
/** An error code in plain words, with the code after it. */
function errorText(error) {
  const kind = errorKind(error);
  return kind ? translate('networkErrorExplained', { kind, code: error }) : '';
}

// The page's Resource Timing: each request's phases, its protocol and sizes; the page's DOMContentLoaded and load.
async function collectTimings() {
  if (!Number.isInteger(state.tabId) || !state.recording || !chrome.scripting) return;
  const since = state.timingsSince;
  const results = await chrome.scripting.executeScript({ target: { tabId: state.tabId, allFrames: true }, func: pageTimings, args: [since] }).catch(() => null);
  let any = false;
  for (const item of results || []) {
    const result = item && item.result;
    if (!result || !Array.isArray(result.resources)) continue;
    const waiting = state.records.filter((record) => !record.timed && !record.imported);
    for (const entry of result.resources) {
      const record = recordForTiming(waiting, entry, result.origin);
      if (record) { applyTiming(record, entry); any = true; }
    }
    if (result.top && result.navigation) {
      const navigation = result.navigation;
      if (navigation.contentLoaded > 0) state.markers.contentLoaded = result.origin + navigation.contentLoaded;
      if (navigation.loaded > 0) state.markers.loaded = result.origin + navigation.loaded;
      const pageRecord = recordForTiming(waiting.filter((record) => record.resourceType === 'main_frame'), navigation, result.origin);
      if (pageRecord) applyTiming(pageRecord, navigation);
      any = true;
    }
  }
  if (any) changed();
}

// ---------------------------------------------------------------------------------------- the page's hook (bodies)

const hookTarget = () => ({ tabId: state.tabId, allFrames: true });
async function injectHook() {
  if (!state.settings.bodies || !Number.isInteger(state.tabId) || !chrome.scripting) return;
  await chrome.scripting.executeScript({ target: hookTarget(), world: 'MAIN', func: networkHook, args: [HOOK_LIMIT] }).catch(() => {});
}
// A new document: the hook goes in as soon as it can (a few tries, as the document commits).
function injectHookSoon() { for (const delay of [0, 60, 250, 700]) setTimeout(injectHook, delay); }
async function takeHook(stop = false) {
  if (!Number.isInteger(state.tabId) || !chrome.scripting) return;
  const results = await chrome.scripting.executeScript({ target: hookTarget(), world: 'MAIN', func: networkHookTake, args: [stop] }).catch(() => null);
  for (const item of results || []) if (item && Array.isArray(item.result)) state.hookEntries.push(...item.result);
  if (state.hookEntries.length) matchHookEntries();
}
function startHook() {
  injectHook();
  clearInterval(state.hookTimer);
  state.hookTimer = setInterval(() => takeHook(), HOOK_EVERY);
}
function stopHook() {
  clearInterval(state.hookTimer);
  state.hookTimer = 0;
  takeHook(true);
}
const socketRecord = (url) => [...state.records].reverse().find((record) => record.resourceType === 'websocket' && record.url === url) || null;
function newSocketRecord(entry) {
  const record = createRecord({ requestId: `socket-${++state.socketCount}`, url: entry.url, method: 'GET', type: 'websocket', timeStamp: entry.time });
  record.status = 101;
  state.records.push(record);
  return record;
}
/** Give each hook entry to its request: a body, a stack, a WebSocket's frames. Entries whose request isn't there yet wait a while. */
function matchHookEntries() {
  const waiting = [];
  let any = false;
  for (const entry of state.hookEntries) {
    if (entry.kind === 'socket') {
      const record = socketRecord(entry.url) || newSocketRecord(entry);
      if (!record.stack) record.stack = entry.stack || '';
      any = true;
    } else if (entry.kind === 'frame') {
      const record = socketRecord(entry.url) || newSocketRecord(entry);
      record.messages.push({ direction: entry.direction, time: entry.time, data: entry.data || '', binary: !!entry.binary, size: entry.size || 0 });
      if (entry.direction === 'close' && !record.finished) { record.finished = true; record.endTime = entry.time; }
      any = true;
    } else {
      const record = recordForHookEntry(state.records, entry);
      if (record) {
        record.responseBody = { text: String(entry.body || ''), encoding: entry.encoding || '', mimeType: entry.mimeType || '', truncated: !!entry.truncated };
        if (entry.stack) record.stack = entry.stack;
        if (!record.requestBody && entry.requestBody) record.requestBody = { text: entry.requestBody, form: null };
        any = true;
      } else if (Date.now() - entry.time < HOOK_PATIENCE) waiting.push(entry);
    }
  }
  state.hookEntries = waiting;
  if (any) { trim(); changed(); }
}

// ------------------------------------------------------------------------------------------------ the request list

const COLUMN_LABELS = { name: 'networkColumnName', status: 'networkColumnStatus', method: 'networkColumnMethod', type: 'networkColumnType', initiator: 'networkColumnInitiator', protocol: 'networkColumnProtocol', remote: 'networkColumnRemote', size: 'networkColumnSize', time: 'networkColumnTime', speed: 'networkColumnSpeed', priority: 'networkColumnPriority', cookies: 'networkColumnCookies', setCookies: 'networkColumnSetCookies', cache: 'networkColumnCache', waterfall: 'networkColumnWaterfall' };
const columnLabel = (column) => translate(COLUMN_LABELS[column]);
const columns = () => state.settings.columns;
const widthOf = (column) => state.settings.widths[column] ?? COLUMN_WIDTHS[column];
const rowId = (record) => 'row-' + record.id.replace(/[^\w-]/g, '_');

function applyTemplate() {
  const template = columns().map((column) => (column === 'waterfall' && !state.settings.widths.waterfall ? `minmax(${COLUMN_WIDTHS.waterfall}px, 1fr)` : `${widthOf(column)}px`)).join(' ');
  elements.grid.style.setProperty('--columns', template);
  elements.grid.style.setProperty('--columns-width', `${columns().reduce((total, column) => total + widthOf(column), 0)}px`);
  elements.grid.setAttribute('aria-colcount', String(columns().length));
}

function buildHeader() {
  applyTemplate();
  elements.headerRow.replaceChildren(...columns().map((column, index) => {
    const header = makeElement('div', 'column-header' + (NUMERIC.has(column) ? ' numeric' : ''), '', 'network-column-header');
    header.setAttribute('role', 'columnheader');
    header.setAttribute('aria-colindex', String(index + 1));
    header.dataset.column = column;
    const sortIndex = state.settings.sort.findIndex((key) => key.column === column);
    const key = state.settings.sort[sortIndex];
    header.setAttribute('aria-sort', sortIndex === 0 ? (key.descending ? 'descending' : 'ascending') : 'none');
    const sort = button('network-sort-button', '', 'sort-button', (event) => sortBy(column, event.shiftKey));
    sort.append(makeElement('span', 'column-label', columnLabel(column), 'network-column-label'));
    if (key) {
      const mark = makeElement('span', 'sort-mark', key.descending ? '\u25BE' : '\u25B4', 'network-sort-mark');
      mark.setAttribute('aria-hidden', 'true');
      if (state.settings.sort.length > 1) mark.append(makeElement('sup', '', String(sortIndex + 1), 'network-sort-order'));
      sort.append(mark);
    }
    sort.title = translate('networkSortTitle');
    sort.tabIndex = -1;
    sort.addEventListener('keydown', (event) => headerKey(event, column));
    header.draggable = true;
    header.addEventListener('dragstart', (event) => { event.dataTransfer.setData('text/plain', column); event.dataTransfer.effectAllowed = 'move'; header.classList.add('dragging'); });
    header.addEventListener('dragend', () => header.classList.remove('dragging'));
    header.addEventListener('dragover', (event) => { event.preventDefault(); header.classList.add('drop'); });
    header.addEventListener('dragleave', () => header.classList.remove('drop'));
    header.addEventListener('drop', (event) => { event.preventDefault(); header.classList.remove('drop'); moveColumn(event.dataTransfer.getData('text/plain'), column); });
    header.addEventListener('contextmenu', (event) => { event.preventDefault(); openColumnsMenu(header, event); });
    const handle = makeElement('div', 'resize-handle', '', 'network-column-resize');
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', (event) => startResize(event, column, header));
    handle.addEventListener('dblclick', () => setWidth(column, null));
    header.append(sort, handle);
    return header;
  }));
}
function sortBy(column, add) {
  state.settings.sort = toggleSort(state.settings.sort, column, add);
  saveSettings({ sort: state.settings.sort });
  buildHeader();
  changed();
  const key = state.settings.sort[0];
  announce(translate('networkSortedBy', { column: columnLabel(key.column), order: key.descending ? 'descending' : 'ascending' }), true);
}
// On a header: Enter / Space sorts (Shift: by it too), Alt+Left / Alt+Right make it narrower / wider, Left / Right go to the next header.
function headerKey(event, column) {
  const headers = [...elements.headerRow.querySelectorAll('[data-testid="network-sort-button"]')];
  const index = headers.indexOf(event.currentTarget);
  const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
  if (event.altKey && (event.key === forward || event.key === backward)) {
    event.preventDefault();
    setWidth(column, widthOf(column) + (event.key === forward ? 16 : -16));
    return;
  }
  if (event.key === forward || event.key === backward) {
    event.preventDefault();
    const next = headers[Math.min(headers.length - 1, Math.max(0, index + (event.key === forward ? 1 : -1)))];
    if (next) { next.tabIndex = 0; next.focus(); }
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    elements.grid.focus();
  } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    openColumnsMenu(event.currentTarget.parentElement);
  }
}
function setWidth(column, width) {
  const widths = { ...state.settings.widths };
  if (width === null) delete widths[column]; else widths[column] = Math.round(Math.min(1200, Math.max(40, width)));
  state.settings.widths = widths;
  applyTemplate();
  saveSettings({ widths });
}
function startResize(event, column, header) {
  event.preventDefault();
  event.stopPropagation();
  const startX = event.clientX, startWidth = header.getBoundingClientRect().width || widthOf(column);
  const direction = isRtl() ? -1 : 1;
  const move = (moveEvent) => {
    const widths = { ...state.settings.widths, [column]: Math.round(Math.min(1200, Math.max(40, startWidth + (moveEvent.clientX - startX) * direction))) };
    state.settings.widths = widths;
    applyTemplate();
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    saveSettings({ widths: state.settings.widths });
    scheduleRows();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
function moveColumn(column, before) {
  if (!column || column === before || !columns().includes(column)) return;
  const list = columns().filter((id) => id !== column);
  list.splice(list.indexOf(before), 0, column);
  setColumns(list);
}
function setColumns(list) {
  state.settings.columns = list.length ? list : [...NETWORK_DEFAULT_COLUMNS];
  saveSettings({ columns: state.settings.columns });
  buildHeader();
  changed();
}
function openColumnsMenu(anchor, event) {
  openMenu(anchor, [
    ...NETWORK_COLUMNS.map((column) => ({ id: 'column-' + column, label: columnLabel(column), checked: columns().includes(column),
      run: () => setColumns(columns().includes(column) ? columns().filter((id) => id !== column) : NETWORK_COLUMNS.filter((id) => id === column || columns().includes(id))) })),
    { separator: true },
    { id: 'columns-reset', label: translate('networkColumnsReset'), run: () => { state.settings.widths = {}; saveSettings({ widths: {} }); setColumns([...NETWORK_DEFAULT_COLUMNS]); } },
    { id: 'sort-reset', label: translate('networkSortReset'), run: () => { state.settings.sort = []; saveSettings({ sort: [] }); buildHeader(); changed(); } },
  ], event);
}

/** Something changed: the list (and the detail, if it shows `record`) is drawn again at the next frame. */
function changed(record) {
  state.dirty = true;
  if (!record || record.id === state.selectedId) state.detailDirty = true;
  schedule();
}
function schedule() {
  if (state.frame) return;
  const draw = () => { if (state.frame) render(); };
  state.frame = requestAnimationFrame(draw);
  setTimeout(draw, 250); // (no frames come while the page is hidden; this draws anyway, not that often)
}
const scheduleRows = () => schedule();

function filterOptions() {
  return {
    kinds: state.kinds, errorsOnly: elements.errorsOnly.checked, thirdPartyOnly: elements.thirdParty.checked,
    hideData: elements.hideData.checked, hideExtensions: elements.hideExtensions.checked, pageUrl: state.pageUrl,
  };
}
function refilter() {
  const options = filterOptions();
  const now = Date.now();
  const kept = state.records.filter((record) => matchesFilter(record, state.filterParts, options));
  state.shown = sortRecords(kept, state.settings.sort, now);
  if (state.selectedId !== null) {
    const index = state.shown.findIndex((record) => record.id === state.selectedId);
    state.focusedIndex = index >= 0 ? index : Math.min(state.focusedIndex, state.shown.length - 1);
  } else state.focusedIndex = Math.min(state.focusedIndex, state.shown.length - 1);
}
function render() {
  cancelAnimationFrame(state.frame);
  state.frame = 0;
  if (state.dirty) {
    state.dirty = false;
    refilter();
    renderSummary();
    renderEmpty();
  }
  renderRows();
  if (state.detailDirty) {
    state.detailDirty = false;
    refreshDetail();
  }
}

function visibleRange() {
  const total = state.shown.length;
  const headerHeight = elements.headerRow.offsetHeight || 0;
  const height = elements.viewport.clientHeight - headerHeight;
  const top = Math.max(0, elements.viewport.scrollTop);
  if (!(height > 0)) {
    const first = Math.max(0, Math.min(state.focusedIndex - 10, total - RENDER_WITHOUT_HEIGHT));
    return { first, last: Math.min(total, first + RENDER_WITHOUT_HEIGHT) };
  }
  const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN);
  return { first, last: Math.min(total, Math.ceil((top + height) / ROW_HEIGHT) + OVERSCAN) };
}
function renderRows() {
  const now = Date.now();
  elements.spacer.style.height = `${state.shown.length * ROW_HEIGHT}px`;
  elements.grid.setAttribute('aria-rowcount', String(state.shown.length + 1));
  const { first, last } = visibleRange();
  elements.rows.style.transform = `translateY(${first * ROW_HEIGHT}px)`;
  const range = waterfallRange(state.shown, now, [state.markers.contentLoaded, state.markers.loaded]);
  const rows = [];
  for (let index = first; index < last; index++) rows.push(renderRow(state.shown[index], index, range, now));
  elements.rows.replaceChildren(...rows);
  const focused = state.shown[state.focusedIndex];
  if (focused) elements.grid.setAttribute('aria-activedescendant', rowId(focused));
  else elements.grid.removeAttribute('aria-activedescendant');
}
function renderRow(record, index, range, now) {
  const status = statusClass(record);
  const row = makeElement('div', `row status-${status}`, '', 'network-row');
  row.id = rowId(record);
  row.dataset.id = record.id;
  row.setAttribute('role', 'row');
  row.setAttribute('aria-rowindex', String(index + 2));
  row.setAttribute('aria-selected', String(record.id === state.selectedId));
  if (index === state.focusedIndex) row.classList.add('focused');
  if (index % 2) row.classList.add('odd');
  columns().forEach((column, columnIndex) => {
    const cell = makeElement('div', `cell cell-${column}` + (NUMERIC.has(column) ? ' numeric' : ''), '', `network-cell-${column}`);
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-colindex', String(columnIndex + 1));
    fillCell(cell, column, record, range, now);
    row.append(cell);
  });
  row.addEventListener('click', () => { selectIndex(index, true); elements.grid.focus({ preventScroll: true }); });
  row.addEventListener('contextmenu', (event) => { event.preventDefault(); selectIndex(index, false); openCopyMenu(row, event); });
  return row;
}
function statusText(record) {
  if (record.error) return translate('networkStatusFailed');
  if (!record.status) return record.finished ? translate('networkStatusFailed') : translate('networkStatusPending');
  return `${record.status} ${record.statusText || reasonOf(record.status)}`.trim();
}
function cacheText(record) {
  const cache = record.cache || (record.fromCache ? 'disk' : '');
  return cache ? translate('networkCacheKind', { cache }) : '';
}
function fillCell(cell, column, record, range, now) {
  switch (column) {
    case 'name': {
      const { name, host } = nameOf(record.url);
      cell.append(makeElement('span', 'name-main', name, 'network-name'), makeElement('span', 'name-host', host, 'network-host'));
      cell.title = record.url;
      break;
    }
    case 'status': {
      const status = statusClass(record);
      const badge = makeElement('span', `status-badge status-${status}`, statusText(record), 'network-status');
      if (record.error) cell.title = errorText(record.error);
      cell.append(badge);
      break;
    }
    case 'method': cell.textContent = record.method; break;
    case 'type': cell.textContent = translate('networkKind', { kind: kindOf(record) }); cell.title = mimeTypeOf(record); break;
    case 'initiator': { const text = initiatorText(record); cell.textContent = text; cell.title = record.stack || text; break; }
    case 'protocol': cell.textContent = record.protocol; break;
    case 'remote': cell.textContent = record.ip; break;
    case 'size': {
      const cached = cacheText(record);
      if (cached && !(record.transferSize > 0)) cell.append(makeElement('span', 'muted', cached, 'network-size-cache'));
      else cell.append(makeElement('span', '', size(record.transferSize ?? record.resourceSize), 'network-size-transferred'));
      if (record.resourceSize !== null && record.transferSize !== null && record.resourceSize !== record.transferSize) cell.append(makeElement('span', 'muted second', size(record.resourceSize), 'network-size-resource'));
      cell.title = translate('networkSizeTitle', { transferred: size(record.transferSize), resource: size(record.resourceSize) });
      break;
    }
    case 'time': cell.textContent = duration(durationOf(record, now)); break;
    case 'speed': cell.textContent = speed(speedOf(record)); break;
    case 'priority': cell.textContent = record.priority; break;
    case 'cookies': cell.textContent = String(cookieNames(record).length || ''); break;
    case 'setCookies': cell.textContent = String(setCookieNames(record).length || ''); break;
    case 'cache': cell.textContent = cacheText(record); break;
    case 'waterfall': {
      const track = makeElement('div', 'track', '', 'network-waterfall');
      for (const segment of waterfallSegments(record, range, now)) {
        const bar = makeElement('span', `segment phase-${segment.phase}`, '', 'network-waterfall-segment');
        bar.style.insetInlineStart = `${segment.from * 100}%`;
        bar.style.inlineSize = `max(2px, ${(segment.to - segment.from) * 100}%)`;
        track.append(bar);
      }
      for (const [marker, time] of [['content-loaded', state.markers.contentLoaded], ['loaded', state.markers.loaded]]) {
        if (!time) continue;
        const line = makeElement('span', `marker marker-${marker}`, '', 'network-waterfall-marker');
        line.style.insetInlineStart = `${waterfallPosition(time, range) * 100}%`;
        track.append(line);
      }
      if (!record.finished) track.classList.add('running');
      cell.title = translate('networkWaterfallTitle', { start: duration(record.startTime - range.start), total: duration(durationOf(record, now)) });
      cell.append(track);
      break;
    }
  }
}

/** Focus the row at `index` of the list; `open`: show it in the detail pane too (it follows anyway when it is open). */
function selectIndex(index, open) {
  if (!state.shown.length) return;
  state.focusedIndex = Math.max(0, Math.min(state.shown.length - 1, index));
  const record = state.shown[state.focusedIndex];
  if (open || !elements.detail.hidden || state.selectedId !== null) {
    state.selectedId = record.id;
    if (open || !elements.detail.hidden) openDetail(record);
  }
  revealFocused();
  renderRows();
}
function revealFocused() {
  const height = elements.viewport.clientHeight - (elements.headerRow.offsetHeight || 0);
  if (!(height > 0)) return;
  const top = state.focusedIndex * ROW_HEIGHT;
  if (top < elements.viewport.scrollTop) elements.viewport.scrollTop = top;
  else if (top + ROW_HEIGHT > elements.viewport.scrollTop + height) elements.viewport.scrollTop = top + ROW_HEIGHT - height;
}
const pageRows = () => Math.max(1, Math.floor((elements.viewport.clientHeight - (elements.headerRow.offsetHeight || 0)) / ROW_HEIGHT) - 1) || 10;
elements.grid.addEventListener('keydown', (event) => {
  if (event.target !== elements.grid) return;
  const index = state.focusedIndex;
  const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: state.shown.length - 1, PageDown: index + pageRows(), PageUp: index - pageRows() };
  if (event.key in moves && !event.altKey) {
    event.preventDefault();
    selectIndex(index < 0 && event.key === 'ArrowDown' ? 0 : moves[event.key], false);
  } else if (event.key === 'Enter' && state.shown[index]) {
    event.preventDefault();
    selectIndex(index, true);
    elements.detailPanel.focus();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && state.shown[index]) {
    event.preventDefault();
    copyText(state.shown[index].url);
  } else if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && state.shown[index]) {
    event.preventDefault();
    const row = document.getElementById(rowId(state.shown[index]));
    openCopyMenu(row || elements.grid);
  }
});
elements.grid.addEventListener('focus', () => { if (state.focusedIndex < 0 && state.shown.length) { state.focusedIndex = 0; renderRows(); } });
elements.viewport.addEventListener('scroll', () => scheduleRows(), { passive: true });
window.addEventListener('resize', () => scheduleRows());
// Running requests' times and bars grow: drawn again every second while any runs.
setInterval(() => { if (state.records.some((record) => !record.finished && !record.imported)) scheduleRows(); }, 1000);

// ------------------------------------------------------------------------------------------------------------ menus

let openedMenu = null;
/**
 * A menu by `anchor` (or where the pointer `event` was): `items` [{ id, label, run, checked (a checkbox item), hint }] or
 * { separator: true }. Arrow keys move through it, Escape closes it and focus goes back where it was.
 */
function openMenu(anchor, items, event) {
  closeMenu();
  const returnTo = document.activeElement;
  const menu = makeElement('div', 'menu', '', 'network-menu');
  menu.setAttribute('role', 'menu');
  const buttons = [];
  for (const item of items) {
    if (item.separator) { const line = makeElement('div', 'menu-separator', '', 'network-menu-separator'); line.setAttribute('role', 'separator'); menu.append(line); continue; }
    const entry = button(`network-menu-${item.id}`, '', 'menu-item');
    entry.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (item.checked !== undefined) entry.setAttribute('aria-checked', String(!!item.checked));
    entry.tabIndex = -1;
    entry.append(makeElement('span', 'menu-check', item.checked ? '\u2713' : '', 'network-menu-check'), makeElement('span', 'menu-label', item.label, 'network-menu-label'));
    if (item.hint) entry.append(makeElement('span', 'menu-hint', item.hint, 'network-menu-hint'));
    if (item.disabled) entry.disabled = true;
    entry.addEventListener('click', () => { closeMenu(item.checked === undefined); item.run(); });
    buttons.push(entry);
    menu.append(entry);
  }
  menu.addEventListener('keydown', (keyEvent) => {
    const enabled = buttons.filter((entry) => !entry.disabled);
    const at = enabled.indexOf(document.activeElement);
    if (keyEvent.key === 'ArrowDown' || keyEvent.key === 'ArrowUp') {
      keyEvent.preventDefault();
      enabled[(at + (keyEvent.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]?.focus();
    } else if (keyEvent.key === 'Home' || keyEvent.key === 'End') {
      keyEvent.preventDefault();
      enabled[keyEvent.key === 'Home' ? 0 : enabled.length - 1]?.focus();
    } else if (keyEvent.key === 'Escape' || keyEvent.key === 'Tab') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      closeMenu(true);
    }
  });
  document.body.append(menu);
  const rectangle = anchor.getBoundingClientRect();
  const x = event && event.clientX ? event.clientX : isRtl() ? rectangle.right : rectangle.left;
  const y = event && event.clientY ? event.clientY : rectangle.bottom + 2;
  const width = menu.offsetWidth || 240, height = menu.offsetHeight || 0;
  menu.style.left = `${Math.max(4, Math.min(window.innerWidth - width - 4, isRtl() && !(event && event.clientX) ? x - width : x))}px`;
  menu.style.top = `${Math.max(4, height && y + height > window.innerHeight ? Math.max(4, window.innerHeight - height - 4) : y)}px`;
  openedMenu = { menu, returnTo };
  (buttons.find((entry) => !entry.disabled) || menu).focus();
  if (anchor.hasAttribute('aria-haspopup')) anchor.setAttribute('aria-expanded', 'true');
  openedMenu.anchor = anchor;
}
function closeMenu(restoreFocus = false) {
  if (!openedMenu) return false;
  const { menu, returnTo, anchor } = openedMenu;
  openedMenu = null;
  menu.remove();
  if (anchor && anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'false');
  if (restoreFocus && returnTo && returnTo.isConnected) returnTo.focus();
  return true;
}
document.addEventListener('pointerdown', (event) => { if (openedMenu && !openedMenu.menu.contains(event.target)) closeMenu(); }, true);

// ---------------------------------------------------------------------------------------------------------- filters

function buildKinds() {
  const chips = ['all', ...NETWORK_KINDS].map((kind) => {
    const chip = button('network-kind', kind === 'all' ? translate('networkKindAll') : translate('networkKind', { kind }), 'chip');
    chip.dataset.kind = kind;
    chip.addEventListener('click', (event) => toggleKind(kind, event.ctrlKey || event.metaKey));
    return chip;
  });
  elements.kinds.replaceChildren(...chips);
  markKinds();
  arrowKeys.rovingFocus(elements.kinds, { keyOf: (chip) => chip.dataset.kind });
}
// A chip alone shows only that kind; with Ctrl / Cmd, kinds add up (as in DevTools). All: every kind.
function toggleKind(kind, add) {
  if (kind === 'all') state.kinds.clear();
  else if (add) { if (state.kinds.has(kind)) state.kinds.delete(kind); else state.kinds.add(kind); }
  else if (state.kinds.size === 1 && state.kinds.has(kind)) state.kinds.clear();
  else { state.kinds.clear(); state.kinds.add(kind); }
  markKinds();
  changed();
}
function markKinds() {
  for (const chip of elements.kinds.children) chip.setAttribute('aria-pressed', String(chip.dataset.kind === 'all' ? !state.kinds.size : state.kinds.has(chip.dataset.kind)));
}
function buildFilterHelp() {
  const examples = { domain: '*.example.com', 'has-request-header': 'authorization', 'has-response-header': 'set-cookie', is: FILTER_IS.join(' | '), 'larger-than': '100k',
    'smaller-than': '2M', method: 'POST', 'mime-type': 'image/*', priority: 'High', protocol: 'h2', 'remote-address': '127.0.0.1', 'resource-type': 'fetch', scheme: 'https',
    'set-cookie-name': 'session', 'cookie-name': 'session', 'status-code': '404', url: 'api/' };
  elements.filterHelpList.replaceChildren(...FILTER_KEYS.map((key) => {
    const item = makeElement('li', '', '', 'network-filter-help-item');
    const example = makeElement('button', 'filter-example', `${key}:${examples[key].split(' | ')[0]}`, 'network-filter-example');
    example.type = 'button';
    example.addEventListener('click', () => {
      elements.filter.value = `${elements.filter.value.trim()} ${key}:${examples[key].split(' | ')[0]}`.trim();
      applyFilter();
      elements.filter.focus();
    });
    item.append(example, makeElement('span', 'muted', key === 'is' ? examples.is : translate('networkFilterKeyHelp', { key }), 'network-filter-help-detail'));
    return item;
  }), makeElement('li', '', translate('networkFilterNegateHelp'), 'network-filter-help-item'), makeElement('li', '', translate('networkFilterRegexHelp'), 'network-filter-help-item'));
}
function applyFilter() {
  state.filterParts = parseFilter(elements.filter.value);
  elements.filter.setAttribute('aria-invalid', String(state.filterParts.some((part) => part.invalid)));
  changed();
}
let filterTimer = 0;
elements.filter.addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(applyFilter, 120); });
elements.filter.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && elements.filter.value) { event.preventDefault(); event.stopPropagation(); elements.filter.value = ''; applyFilter(); }
  else if (event.key === 'ArrowDown' || event.key === 'Enter') { event.preventDefault(); applyFilter(); elements.grid.focus(); }
});
elements.filterHelpButton.addEventListener('click', () => {
  const open = elements.filterHelp.hidden;
  elements.filterHelp.hidden = !open;
  elements.filterHelpButton.setAttribute('aria-expanded', String(open));
});
for (const toggle of [elements.errorsOnly, elements.thirdParty, elements.hideData, elements.hideExtensions]) toggle.addEventListener('change', () => changed());

// ---------------------------------------------------------------------------------------------- summary and empty

function renderSummary() {
  const shown = state.shown;
  let transferred = 0, resources = 0, first = Infinity, last = -Infinity;
  for (const record of shown) {
    transferred += record.transferSize || 0;
    resources += record.resourceSize || 0;
    first = Math.min(first, record.startTime);
    if (record.endTime) last = Math.max(last, record.endTime);
  }
  const start = state.pageStart ?? (Number.isFinite(first) ? first : null);
  const parts = [
    ['requests', shown.length === state.records.length ? translate('networkSummaryRequests', { count: shown.length }) : translate('networkSummaryShown', { count: shown.length, total: state.records.length })],
    ['transferred', translate('networkSummaryTransferred', { size: size(transferred) })],
    ['resources', translate('networkSummaryResources', { size: size(resources) })],
  ];
  if (Number.isFinite(first) && Number.isFinite(last)) parts.push(['finish', translate('networkSummaryFinish', { time: duration(last - first) })]);
  if (start !== null && state.markers.contentLoaded) parts.push(['content-loaded', translate('networkSummaryContentLoaded', { time: duration(state.markers.contentLoaded - start) })]);
  if (start !== null && state.markers.loaded) parts.push(['loaded', translate('networkSummaryLoaded', { time: duration(state.markers.loaded - start) })]);
  elements.summary.replaceChildren(...parts.map(([kind, text]) => makeElement('span', `summary-item summary-${kind}`, text, `network-summary-${kind}`)));
}
function renderEmpty() {
  const empty = !state.shown.length;
  elements.empty.hidden = !empty;
  elements.grid.classList.toggle('is-empty', empty);
  if (!empty) return;
  elements.emptyText.textContent = state.records.length ? translate('networkEmptyFiltered') : state.recording ? translate('networkEmptyRecording') : translate('networkEmptyStopped');
  elements.emptyReload.hidden = !!state.records.length || !state.tab || !isInspectableUrl(state.tab.url);
}

// ---------------------------------------------------------------------------------------------------------- toolbar

function setRecording(on) {
  state.recording = on;
  elements.record.setAttribute('aria-pressed', String(on));
  elements.record.classList.toggle('on', on);
  if (on) { listen(); startTimings(); if (state.settings.bodies) startHook(); } else { stopListening(); stopTimings(); if (state.hookTimer) stopHook(); }
  announce(on ? translate('networkRecordingOn') : translate('networkRecordingOff'), true);
  changed();
}
function startTimings() { clearInterval(state.timingsTimer); state.timingsTimer = setInterval(collectTimings, TIMINGS_EVERY); }
function stopTimings() { clearInterval(state.timingsTimer); state.timingsTimer = 0; }
/** Empty the list (`announced`: say so). */
function clearRecords(announced = true) {
  state.records = [];
  state.current.clear();
  state.hops.clear();
  state.hookEntries = [];
  closeDetail();
  state.focusedIndex = -1;
  elements.viewport.scrollTop = 0;
  if (announced) { state.markers = { contentLoaded: null, loaded: null }; announce(translate('networkCleared'), true); }
  changed();
}
async function reloadTab(bypassCache = false) {
  if (!Number.isInteger(state.tabId)) return;
  if (!state.recording) setRecording(true);
  await chrome.tabs.reload(state.tabId, { bypassCache }).catch(() => showNotice(translate('networkTabGone')));
}
elements.record.addEventListener('click', () => setRecording(!state.recording));
elements.clear.addEventListener('click', () => clearRecords());
elements.reload.addEventListener('click', (event) => reloadTab(event.shiftKey));
elements.reload.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  openMenu(elements.reload, [
    { id: 'reload', label: translate('networkReload'), run: () => reloadTab(false) },
    { id: 'reload-bypass', label: translate('networkReloadBypass'), run: () => reloadTab(true) },
  ], event);
});
elements.emptyReload.addEventListener('click', () => reloadTab(false));
elements.preserve.checked = state.settings.preserveLog;
elements.preserve.addEventListener('change', () => { state.settings.preserveLog = elements.preserve.checked; saveSettings({ preserveLog: elements.preserve.checked }); });
elements.bodies.addEventListener('click', () => setBodies(!state.settings.bodies));
function setBodies(on) {
  state.settings.bodies = on;
  saveSettings({ bodies: on });
  markBodies();
  if (on && state.recording) { startHook(); toast(translate('networkBodiesOn')); } else if (!on) stopHook();
}
function markBodies() {
  elements.bodies.setAttribute('aria-pressed', String(state.settings.bodies));
  elements.bodies.classList.toggle('on', state.settings.bodies);
}

async function saveSettings(patch) {
  try { state.settings = { ...state.settings, ...await updateNetworkSettings({ ...state.settings, ...patch }) }; } catch {}
}

// ---------------------------------------------------------------------------------------------- the inspected tab

async function refreshTabs() {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const inspectable = tabs.filter((tab) => isInspectableUrl(tab.url) || tab.id === state.tabId);
  const options = inspectable.map((tab) => {
    const option = makeElement('option', '', tab.title || tab.url || String(tab.id), 'network-tab-option');
    option.value = String(tab.id);
    option.title = tab.url || '';
    return option;
  });
  if (!inspectable.some((tab) => tab.id === state.tabId)) {
    const gone = makeElement('option', '', translate('networkNoTab'), 'network-tab-option');
    gone.value = '';
    options.unshift(gone);
  }
  elements.tab.replaceChildren(...options);
  elements.tab.value = Number.isInteger(state.tabId) && inspectable.some((tab) => tab.id === state.tabId) ? String(state.tabId) : '';
  const tab = tabs.find((other) => other.id === state.tabId) || null;
  state.tab = tab;
  showTab(tab);
}
function showTab(tab) {
  if (tab && tab.favIconUrl && /^(?:https?|data):/.test(tab.favIconUrl)) { elements.tabIcon.src = tab.favIconUrl; elements.tabIcon.hidden = false; } else elements.tabIcon.hidden = true;
  document.title = translate('networkPageTitle', { title: tab ? tab.title || tab.url || '' : translate('networkNoTab') });
  if (!Number.isInteger(state.tabId)) showNotice(translate('networkChooseTab'));
  else if (!tab) showNotice(translate('networkTabGone'));
  else if (!isInspectableUrl(tab.url)) showNotice(translate('networkCannotInspect'));
  else showNotice('');
  if (tab && !state.pageUrl && isInspectableUrl(tab.url)) state.pageUrl = tab.url;
  renderEmpty();
}
/** Inspect another tab: the list starts again, and the address says which (so a reload stays on it). */
function inspect(tabId) {
  if (tabId === state.tabId) return;
  const wasRecording = state.recording;
  if (state.hookTimer) stopHook();
  stopListening();
  state.tabId = tabId;
  state.pageUrl = '';
  state.pageStart = null;
  state.markers = { contentLoaded: null, loaded: null };
  state.timingsSince = Date.now();
  clearRecords(false);
  history.replaceState(null, '', `${location.pathname}?tab=${tabId}`);
  if (wasRecording) { listen(); if (state.settings.bodies) startHook(); }
  refreshTabs();
  refreshThrottle();
}
elements.tab.addEventListener('change', () => { const id = Number(elements.tab.value); if (Number.isInteger(id) && elements.tab.value !== '') inspect(id); });
let tabsTimer = 0;
const refreshTabsSoon = () => { clearTimeout(tabsTimer); tabsTimer = setTimeout(refreshTabs, 200); };
chrome.tabs.onCreated?.addListener(refreshTabsSoon);
chrome.tabs.onRemoved?.addListener((tabId) => { if (tabId === state.tabId) { state.tab = null; showNotice(translate('networkTabGone')); } refreshTabsSoon(); });
chrome.tabs.onUpdated?.addListener((tabId, change) => {
  if (change.title || change.url || change.favIconUrl) refreshTabsSoon();
  if (tabId !== state.tabId) return;
  if (change.status === 'loading' && state.settings.bodies && state.recording) injectHookSoon();
  if (change.status === 'complete') { setTimeout(collectTimings, 200); setTimeout(collectTimings, 1500); }
});

// ------------------------------------------------------------------------------------------------ HAR in and out

const harOf = (records) => harLog(records, { page: { url: state.pageUrl, title: state.tab ? state.tab.title : '', startTime: state.pageStart, contentLoaded: state.markers.contentLoaded, loaded: state.markers.loaded }, version: VERSION });
function harFileName() {
  let host = 'network';
  try { host = new URL(state.pageUrl).hostname || host; } catch {}
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `${host}-${stamp}.har`;
}
function download(text, name, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = makeElement('a', '', '', 'network-download-link');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function exportHar(records) {
  if (!records.length) { toast(translate('networkNothingToExport')); return; }
  download(JSON.stringify(harOf(records), null, 2), harFileName());
  toast(translate('networkExported', { count: records.length }));
}
elements.export.addEventListener('click', () => openMenu(elements.export, [
  { id: 'export-all', label: translate('networkExportAll', { count: state.records.length }), run: () => exportHar(state.records) },
  { id: 'export-shown', label: translate('networkExportShown', { count: state.shown.length }), run: () => exportHar(state.shown) },
]));
elements.import.addEventListener('click', () => elements.importFile.click());
elements.importFile.addEventListener('change', async () => {
  const file = elements.importFile.files && elements.importFile.files[0];
  elements.importFile.value = '';
  if (file) await importHar(await file.text());
});
/** Show the requests of a HAR file (its text) instead of the tab's (recording stops, so they stay). */
async function importHar(text) {
  let records;
  try { records = recordsFromHar(text); } catch { toast(translate('networkNotHar')); announce(translate('networkNotHar'), true); return false; }
  if (state.recording) setRecording(false);
  clearRecords(false);
  state.records = records.slice(-state.settings.maxRequests);
  state.pageStart = null;
  state.markers = { contentLoaded: null, loaded: null };
  try {
    const page = JSON.parse(text).log.pages?.[0];
    const started = page ? Date.parse(page.startedDateTime) : NaN;
    if (Number.isFinite(started)) {
      state.pageStart = started;
      if (page.pageTimings?.onContentLoad > 0) state.markers.contentLoaded = started + page.pageTimings.onContentLoad;
      if (page.pageTimings?.onLoad > 0) state.markers.loaded = started + page.pageTimings.onLoad;
    }
  } catch {}
  toast(translate('networkImported', { count: records.length }));
  changed();
  return true;
}
document.addEventListener('dragover', (event) => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); });
document.addEventListener('drop', async (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  await importHar(await file.text());
});

// --------------------------------------------------------------------------------------------------------- settings

let settingsPanel = null;
function closeSettings() {
  if (!settingsPanel) return false;
  settingsPanel.remove();
  settingsPanel = null;
  elements.settings.setAttribute('aria-expanded', 'false');
  elements.settings.focus();
  return true;
}
function choice(testid, label, values, current, labelOf, change) {
  const row = makeElement('label', 'setting', '', `${testid}-label`);
  const select = makeElement('select', '', '', testid);
  for (const value of values) {
    const option = makeElement('option', '', labelOf(value), `${testid}-option`);
    option.value = String(value);
    select.append(option);
  }
  select.value = String(current);
  select.addEventListener('change', () => change(select.value));
  row.append(makeElement('span', 'setting-label', label, `${testid}-text`), select);
  return row;
}
function check(testid, label, checked, change) {
  const row = makeElement('label', 'setting switch', '', `${testid}-label`);
  const box = makeElement('input', '', '', testid);
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => change(box.checked));
  row.append(box, makeElement('span', 'setting-label', label, `${testid}-text`));
  return row;
}
function openSettings() {
  if (closeSettings()) return;
  const panel = makeElement('div', 'panel settings-panel', '', 'network-settings-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'settings-title');
  const title = makeElement('h2', 'panel-title', translate('networkSettings'), 'network-settings-title');
  title.id = 'settings-title';
  const close = button('network-settings-close', '\u00D7', 'tool small', () => closeSettings());
  close.setAttribute('aria-label', translate('networkClose'));
  const head = makeElement('div', 'panel-head', '', 'network-settings-head');
  head.append(title, close);
  const redraw = () => { buildHeader(); changed(); state.detailDirty = true; };
  const columnsList = makeElement('ul', 'column-list', '', 'network-settings-columns');
  const drawColumns = () => {
    const order = [...columns(), ...NETWORK_COLUMNS.filter((column) => !columns().includes(column))];
    columnsList.replaceChildren(...order.map((column) => {
      const item = makeElement('li', 'column-item', '', 'network-settings-column');
      const box = makeElement('input', '', '', 'network-settings-column-check');
      box.type = 'checkbox';
      box.checked = columns().includes(column);
      box.id = `column-${column}`;
      box.addEventListener('change', () => { setColumns(box.checked ? [...columns(), column] : columns().filter((id) => id !== column)); drawColumns(); });
      const label = makeElement('label', '', columnLabel(column), 'network-settings-column-name');
      label.htmlFor = box.id;
      const up = button('network-settings-column-up', '\u2191', 'tool small', () => { const list = [...columns()]; const at = list.indexOf(column); if (at > 0) { [list[at - 1], list[at]] = [list[at], list[at - 1]]; setColumns(list); drawColumns(); columnsList.querySelectorAll('[data-testid="network-settings-column-up"]')[Math.max(0, at - 1)]?.focus(); } });
      up.setAttribute('aria-label', translate('networkColumnUp', { column: columnLabel(column) }));
      const down = button('network-settings-column-down', '\u2193', 'tool small', () => { const list = [...columns()]; const at = list.indexOf(column); if (at >= 0 && at < list.length - 1) { [list[at + 1], list[at]] = [list[at], list[at + 1]]; setColumns(list); drawColumns(); columnsList.querySelectorAll('[data-testid="network-settings-column-down"]')[at + 1]?.focus(); } });
      down.setAttribute('aria-label', translate('networkColumnDown', { column: columnLabel(column) }));
      up.disabled = down.disabled = !box.checked;
      item.append(box, label, up, down);
      return item;
    }));
  };
  drawColumns();
  const reset = button('network-settings-columns-reset', translate('networkColumnsReset'), 'link', () => { state.settings.widths = {}; saveSettings({ widths: {} }); setColumns([...NETWORK_DEFAULT_COLUMNS]); drawColumns(); });
  panel.append(head,
    choice('network-settings-open-in', translate('networkOpenIn'), NETWORK_OPEN_IN, state.settings.openIn, (value) => translate('networkOpenInChoice', { where: value }), (value) => saveSettings({ openIn: value })),
    choice('network-settings-max', translate('networkMaxRequests'), NETWORK_MAX_REQUESTS, state.settings.maxRequests, (value) => value.toLocaleString(locale()), (value) => { state.settings.maxRequests = Number(value); saveSettings({ maxRequests: Number(value) }); trim(); changed(); }),
    choice('network-settings-time', translate('networkTimeFormat'), NETWORK_TIME_FORMATS, state.settings.timeFormat, (value) => translate('networkTimeFormatChoice', { format: value }), (value) => { state.settings.timeFormat = value; saveSettings({ timeFormat: value }); redraw(); }),
    choice('network-settings-units', translate('networkSizeUnits'), NETWORK_SIZE_UNITS, state.settings.sizeUnits, (value) => translate('networkSizeUnitsChoice', { units: value }), (value) => { state.settings.sizeUnits = value; saveSettings({ sizeUnits: value }); redraw(); }),
    check('network-settings-preserve', translate('networkPreserveLog'), state.settings.preserveLog, (on) => { elements.preserve.checked = on; state.settings.preserveLog = on; saveSettings({ preserveLog: on }); }),
    check('network-settings-bodies', translate('networkBodies'), state.settings.bodies, (on) => setBodies(on)),
    makeElement('p', 'muted small', translate('networkBodiesExplained'), 'network-settings-bodies-help'),
    makeElement('h3', 'panel-subtitle', translate('networkColumns'), 'network-settings-columns-title'),
    columnsList, reset);
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSettings(); } });
  document.body.append(panel);
  settingsPanel = panel;
  elements.settings.setAttribute('aria-expanded', 'true');
  panel.querySelector('select')?.focus();
}
elements.settings.addEventListener('click', () => openSettings());

// ------------------------------------------------------------------------------------------------------- the detail

const DETAIL_TABS = ['headers', 'payload', 'preview', 'response', 'initiator', 'timing', 'cookies', 'messages'];
const PROPERTY_FIELDS = ['url', 'method', 'status', 'type', 'mimeType', 'initiator', 'protocol', 'remote', 'transferred', 'resource', 'started', 'duration', 'speed', 'priority', 'cache', 'error', 'timing', 'redirect'];
const GENERAL_FIELDS = ['url', 'method', 'status', 'error', 'remote', 'protocol', 'redirect', 'initiator', 'type', 'mimeType', 'cache', 'started', 'duration', 'transferred', 'resource', 'speed', 'priority'];
const fieldLabel = (field) => translate('networkField', { field });
/** A property of `record` as text to read or copy ('' when unknown). */
function fieldValue(record, field) {
  switch (field) {
    case 'url': return record.url;
    case 'method': return record.method;
    case 'status': return record.status ? `${record.status} ${record.statusText || reasonOf(record.status)}`.trim() : '';
    case 'type': return translate('networkKind', { kind: kindOf(record) });
    case 'mimeType': return mimeTypeOf(record);
    case 'initiator': return initiatorText(record);
    case 'protocol': return record.protocol;
    case 'remote': return record.ip;
    case 'transferred': return record.transferSize === null ? '' : size(record.transferSize);
    case 'resource': return record.resourceSize === null ? '' : size(record.resourceSize);
    case 'started': return Number.isFinite(record.startTime) ? new Date(record.startTime).toISOString() : '';
    case 'duration': { const value = durationOf(record); return value === null ? '' : duration(value); }
    case 'speed': { const value = speedOf(record); return value === null ? '' : speed(value); }
    case 'priority': return record.priority;
    case 'cache': return cacheText(record);
    case 'error': return record.error ? errorText(record.error) : '';
    case 'timing': return timingPhases(record).map((item) => `${translate('networkPhase', { phase: item.phase })} ${duration(item.duration)}`).join(', ');
    case 'redirect': return record.redirectUrl;
    default: return '';
  }
}
const availableTabs = (record) => DETAIL_TABS.filter((tab) => {
  if (tab === 'payload') return !!(record.requestBody || queryParameters(record.url).length);
  if (tab === 'messages') return kindOf(record) === 'websocket';
  if (tab === 'cookies') return !!(headerValue(record.requestHeaders, 'cookie') || responseCookies(record).length);
  return true;
});

let detailFor = null; // the record the detail shows (to know when it is another)
function openDetail(record) {
  const other = detailFor !== record.id;
  detailFor = record.id;
  state.selectedId = record.id;
  if (other) { state.selectedHeaders.clear(); state.headerSearch = ''; state.responseSearch = ''; state.messageSearch = ''; }
  elements.detail.hidden = false;
  elements.splitter.hidden = false;
  elements.app.classList.add('with-detail');
  if (!availableTabs(record).includes(state.detailTab)) state.detailTab = 'headers';
  renderDetail(record);
  renderRows();
}
function closeDetail() {
  const wasOpen = !elements.detail.hidden;
  elements.detail.hidden = true;
  elements.splitter.hidden = true;
  elements.app.classList.remove('with-detail');
  state.selectedId = null;
  detailFor = null;
  if (wasOpen) renderRows();
  return wasOpen;
}
// The shown record changed (more of it arrived): its detail is drawn again, unless something in it is being typed in.
function refreshDetail() {
  const record = selectedRecord();
  if (elements.detail.hidden) return;
  if (!record) { closeDetail(); return; }
  const active = document.activeElement;
  if (active && elements.detail.contains(active) && /^(?:INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return;
  renderDetail(record);
}
function renderDetail(record) {
  const { name } = nameOf(record.url);
  elements.detailTitle.textContent = name || record.url;
  elements.detailTitle.title = record.url;
  elements.replay.hidden = record.imported || !/^https?:/i.test(record.url) || kindOf(record) === 'websocket';
  const tabs = availableTabs(record);
  elements.detailTabs.replaceChildren(...tabs.map((tab) => {
    const control = button('network-detail-tab', translate('networkDetailTab', { tab }), 'detail-tab', () => showDetailTab(tab));
    control.id = `detail-tab-${tab}`;
    control.dataset.tab = tab;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-controls', 'detail-panel');
    control.setAttribute('aria-selected', String(tab === state.detailTab));
    control.tabIndex = tab === state.detailTab ? 0 : -1;
    if (tab === 'messages' && record.messages.length) control.append(makeElement('span', 'tab-count', String(record.messages.length), 'network-detail-tab-count'));
    return control;
  }));
  elements.detailPanel.setAttribute('aria-labelledby', `detail-tab-${state.detailTab}`);
  const scroll = elements.detailPanel.scrollTop;
  elements.detailPanel.replaceChildren(...DETAIL_RENDERERS[state.detailTab](record));
  elements.detailPanel.scrollTop = scroll;
}
function showDetailTab(tab) {
  state.detailTab = tab;
  const record = selectedRecord();
  if (!record) return;
  elements.detailPanel.scrollTop = 0;
  renderDetail(record);
  elements.detailTabs.querySelector(`[data-tab="${tab}"]`)?.focus();
}
elements.detailTabs.addEventListener('keydown', (event) => {
  const tabs = [...elements.detailTabs.children];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  const forward = isRtl() ? 'ArrowLeft' : 'ArrowRight', backward = isRtl() ? 'ArrowRight' : 'ArrowLeft';
  const target = event.key === forward ? (index + 1) % tabs.length : event.key === backward ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
  if (target < 0) return;
  event.preventDefault();
  showDetailTab(tabs[target].dataset.tab);
});
elements.detailClose.addEventListener('click', () => { closeDetail(); elements.grid.focus(); });

function section(testid, title, children, actions = []) {
  const box = makeElement('section', 'detail-section', '', testid);
  const head = makeElement('div', 'section-head', '', `${testid}-head`);
  const toggle = button(`${testid}-toggle`, title, 'section-toggle');
  toggle.setAttribute('aria-expanded', 'true');
  const body = makeElement('div', 'section-body', '', `${testid}-body`);
  toggle.addEventListener('click', () => { const open = toggle.getAttribute('aria-expanded') !== 'true'; toggle.setAttribute('aria-expanded', String(open)); body.hidden = !open; });
  head.append(toggle, ...actions);
  body.append(...children);
  box.append(head, body);
  return box;
}
const note = (text, testid = 'network-note') => makeElement('p', 'note', text, testid);
function searchBox(testid, value, label, change) {
  const input = makeElement('input', 'search', '', testid);
  input.type = 'search';
  input.value = value;
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.spellcheck = false;
  input.addEventListener('input', () => change(input.value));
  return input;
}

// Headers: General, the response's and the request's, each name and value; tick some and copy them as lines, JSON or a table.
function headersTab(record) {
  const search = state.headerSearch.toLowerCase();
  const matches = (pair) => !search || pair.name.toLowerCase().includes(search) || String(pair.value).toLowerCase().includes(search);
  const general = GENERAL_FIELDS.map((field) => ({ name: fieldLabel(field), value: fieldValue(record, field), field })).filter((pair) => pair.value);
  const groups = [
    ['general', translate('networkGeneral'), general],
    ['response', translate('networkResponseHeaders', { count: record.responseHeaders.length }), record.responseHeaders],
    ['request', translate('networkRequestHeaders', { count: record.requestHeaders.length }), record.requestHeaders],
  ];
  const selectedPairs = () => groups.flatMap(([group, , pairs]) => pairs.filter((pair, index) => state.selectedHeaders.has(`${group}:${index}`)).map(({ name, value }) => ({ name, value })));
  const format = makeElement('select', 'compact', '', 'network-copy-format');
  format.setAttribute('aria-label', translate('networkCopyFormat'));
  for (const value of ['lines', 'json', 'table']) {
    const option = makeElement('option', '', translate('networkCopyFormatChoice', { format: value }), 'network-copy-format-option');
    option.value = value;
    format.append(option);
  }
  format.value = state.copyFormat || 'lines';
  format.addEventListener('change', () => { state.copyFormat = format.value; });
  const copySelected = button('network-copy-selected', translate('networkCopySelected', { count: state.selectedHeaders.size }), 'tool wide', () => {
    const pairs = selectedPairs();
    if (pairs.length) copyText(pairsText(pairs, format.value)); else toast(translate('networkNothingSelected'));
  });
  const raw = makeElement('label', 'switch', '', 'network-headers-raw-label');
  const rawBox = makeElement('input', '', '', 'network-headers-raw');
  rawBox.type = 'checkbox';
  rawBox.checked = state.rawHeaders;
  rawBox.addEventListener('change', () => { state.rawHeaders = rawBox.checked; renderDetail(record); });
  raw.append(rawBox, makeElement('span', '', translate('networkRaw'), 'network-headers-raw-text'));
  const bar = makeElement('div', 'detail-bar', '', 'network-headers-bar');
  bar.append(searchBox('network-headers-search', state.headerSearch, translate('networkFilterHeaders'), (value) => {
    state.headerSearch = value;
    for (const row of elements.detailPanel.querySelectorAll('[data-testid="network-header-pair"]')) {
      const text = value.toLowerCase();
      row.hidden = !!text && !row.dataset.search.includes(text);
    }
  }), raw, format, copySelected);
  const updateCount = () => { copySelected.textContent = translate('networkCopySelected', { count: state.selectedHeaders.size }); };
  const parts = [bar];
  for (const [group, title, pairs] of groups) {
    if (group !== 'general' && !pairs.length) { parts.push(section(`network-headers-${group}`, title, [note(record.imported || record.finished ? translate('networkNoHeaders') : translate('networkWaiting'))])); continue; }
    if (state.rawHeaders && group !== 'general') {
      const lines = [];
      if (group === 'response' && record.status) lines.push(`${(record.protocol || 'HTTP/1.1').toUpperCase()} ${record.status} ${record.statusText || reasonOf(record.status)}`.trim());
      if (group === 'request') lines.push(`${record.method} ${nameOf(record.url).path || '/'} ${(record.protocol || 'HTTP/1.1').toUpperCase()}`);
      lines.push(...pairs.map((pair) => `${pair.name}: ${pair.value}`));
      const pre = copyOnClick(makeElement('pre', 'raw code', lines.join('\n'), 'network-headers-raw-text-block'), lines.join('\n'));
      parts.push(section(`network-headers-${group}`, title, [pre]));
      continue;
    }
    const table = makeElement('div', 'pairs', '', `network-headers-${group}-list`);
    table.setAttribute('role', 'list');
    const boxes = [];
    pairs.forEach((pair, index) => {
      const key = `${group}:${index}`;
      const row = makeElement('div', 'pair', '', 'network-header-pair');
      row.setAttribute('role', 'listitem');
      row.dataset.search = `${pair.name}\n${pair.value}`.toLowerCase();
      row.hidden = !matches(pair);
      const box = makeElement('input', 'pair-check', '', 'network-header-check');
      box.type = 'checkbox';
      box.checked = state.selectedHeaders.has(key);
      box.setAttribute('aria-label', translate('networkSelectHeader', { name: pair.name }));
      box.addEventListener('change', () => { if (box.checked) state.selectedHeaders.add(key); else state.selectedHeaders.delete(key); updateCount(); syncAll(); });
      boxes.push(box);
      const nameCell = copyOnClick(makeElement('span', 'pair-name', pair.name, 'network-header-name'), pair.name);
      const valueCell = copyOnClick(makeElement('span', 'pair-value', pair.value, 'network-header-value'), pair.value);
      if (pair.field === 'status') valueCell.classList.add('status-badge', `status-${statusClass(record)}`);
      row.append(box, nameCell, valueCell);
      table.append(row);
    });
    const all = makeElement('input', 'pair-check', '', 'network-headers-select-all');
    all.type = 'checkbox';
    all.setAttribute('aria-label', translate('networkSelectAll', { section: title }));
    const syncAll = () => { const ticked = boxes.filter((box) => box.checked).length; all.checked = ticked === boxes.length && ticked > 0; all.indeterminate = ticked > 0 && ticked < boxes.length; };
    all.addEventListener('change', () => {
      boxes.forEach((box, index) => { box.checked = all.checked; const key = `${group}:${index}`; if (all.checked) state.selectedHeaders.add(key); else state.selectedHeaders.delete(key); });
      updateCount();
      syncAll();
    });
    syncAll();
    const copyGroup = button(`network-copy-${group}`, translate('networkCopy'), 'tool small wide', () => copyText(pairsText(pairs.map(({ name, value }) => ({ name, value })), format.value)));
    parts.push(section(`network-headers-${group}`, title, [table], [all, copyGroup]));
  }
  return parts;
}

// Payload: the query string's parameters and what the request sent (a form, JSON or text), parsed or as it was.
function payloadTab(record) {
  const parts = [];
  const query = queryParameters(record.url);
  if (query.length) {
    const raw = (() => { try { return new URL(record.url).search.slice(1); } catch { return ''; } })();
    parts.push(section('network-payload-query', translate('networkQueryString', { count: query.length }), [pairsList(query, 'network-query')],
      [button('network-copy-query', translate('networkCopy'), 'tool small wide', () => copyText(raw))]));
  }
  const payload = payloadOf(record);
  if (payload) {
    const body = payload.kind === 'form' ? pairsList(payload.params, 'network-form') : payload.kind === 'json' ? jsonTree(payload.json) : codeBlock(payload.text, 'text', 'network-payload-text');
    const source = codeBlock(payload.text, payload.kind === 'json' ? 'json' : 'text', 'network-payload-source');
    source.hidden = true;
    const toggle = button('network-payload-source-toggle', translate('networkViewSource'), 'tool small wide', () => {
      source.hidden = !source.hidden;
      body.hidden = !source.hidden;
      toggle.textContent = source.hidden ? translate('networkViewSource') : translate('networkViewParsed');
    });
    parts.push(section('network-payload-body', translate('networkRequestPayload'), [body, source],
      [toggle, button('network-copy-payload', translate('networkCopy'), 'tool small wide', () => copyText(payload.text))]));
  }
  if (!parts.length) parts.push(note(translate('networkNoPayload')));
  return parts;
}
function pairsList(pairs, testid) {
  const list = makeElement('div', 'pairs', '', testid);
  list.setAttribute('role', 'list');
  for (const { name, value } of pairs) {
    const row = makeElement('div', 'pair no-check', '', `${testid}-row`);
    row.setAttribute('role', 'listitem');
    row.append(copyOnClick(makeElement('span', 'pair-name', name, `${testid}-name`), name), copyOnClick(makeElement('span', 'pair-value', value, `${testid}-value`), value));
    list.append(row);
  }
  return list;
}

// A JSON value as a tree: objects and arrays open and close (their children are drawn when opened); each item copies its path or its value.
function jsonTree(value) {
  const tree = makeElement('ul', 'json-tree', '', 'network-json-tree');
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', translate('networkJsonTree'));
  tree.append(jsonNode(null, value, [], 0));
  return tree;
}
function jsonPreview(value) {
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (value && typeof value === 'object') { const keys = Object.keys(value); return `{${keys.slice(0, 4).join(', ')}${keys.length > 4 ? ', \u2026' : ''}}`; }
  return JSON.stringify(value);
}
function jsonNode(key, value, path, depth) {
  const item = makeElement('li', 'json-node', '', 'network-json-node');
  item.setAttribute('role', 'treeitem');
  const line = makeElement('div', 'json-line', '', 'network-json-line');
  const branch = value !== null && typeof value === 'object';
  const toggle = makeElement(branch ? 'button' : 'span', 'json-toggle', branch ? '\u25B8' : '', 'network-json-toggle');
  if (branch) { toggle.type = 'button'; toggle.setAttribute('aria-label', translate('networkJsonToggle')); }
  line.append(toggle);
  if (key !== null) line.append(makeElement('span', 'json-key tok-property', `${key}`, 'network-json-key'), makeElement('span', 'tok-punctuation', ': ', 'network-json-colon'));
  const kind = value === null ? 'keyword' : typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'keyword' : 'preview';
  line.append(makeElement('span', `json-value tok-${kind}`, jsonPreview(value), 'network-json-value'));
  const actions = makeElement('span', 'json-actions', '', 'network-json-actions');
  const copyPath = button('network-json-copy-path', translate('networkCopyPath'), 'link small', (event) => { event.stopPropagation(); copyText(jsonPath(path)); });
  const copyValue = button('network-json-copy-value', translate('networkCopyValue'), 'link small', (event) => { event.stopPropagation(); copyText(typeof value === 'string' ? value : JSON.stringify(value, null, 2)); });
  actions.append(copyPath, copyValue);
  line.append(actions);
  item.append(line);
  if (branch) {
    let children = null;
    const setOpen = (open) => {
      item.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? '\u25BE' : '\u25B8';
      if (open && !children) {
        children = makeElement('ul', 'json-children', '', 'network-json-children');
        children.setAttribute('role', 'group');
        const entries = Array.isArray(value) ? value.map((child, index) => [index, child]) : Object.entries(value);
        const shown = entries.slice(0, 1000);
        for (const [childKey, child] of shown) children.append(jsonNode(childKey, child, [...path, childKey], depth + 1));
        if (entries.length > shown.length) children.append(makeElement('li', 'muted', translate('networkMoreItems', { count: entries.length - shown.length }), 'network-json-more'));
        item.append(children);
      }
      if (children) children.hidden = !open;
    };
    toggle.addEventListener('click', () => setOpen(item.getAttribute('aria-expanded') !== 'true'));
    setOpen(depth < 2);
  }
  return item;
}

// ------------------------------------------------------------------------------------------------ the response viewers

const CODE_LINES_NUMBERED = 50000; // longer texts go without line numbers
/**
 * `text` as code: line numbers beside it, coloured as `view` (json, javascript, css, html, xml) or, while `search` has
 * something, with what it finds marked instead. Its dataset.matches says how many were found.
 */
function codeBlock(text, view, testid, search = '') {
  const block = makeElement('div', 'code-block', '', testid);
  block.classList.toggle('wrap', state.wrap);
  const lines = text.split('\n').length;
  if (lines <= CODE_LINES_NUMBERED) {
    const gutter = makeElement('pre', 'gutter', '', `${testid}-gutter`);
    gutter.setAttribute('aria-hidden', 'true');
    gutter.textContent = Array.from({ length: lines }, (unused, index) => index + 1).join('\n');
    block.append(gutter);
  }
  const code = makeElement('pre', 'code', '', `${testid}-code`);
  code.tabIndex = 0;
  let matches = 0;
  if (search) {
    const lower = text.toLowerCase(), needle = search.toLowerCase();
    let at = 0;
    for (let found = lower.indexOf(needle); found >= 0 && matches < 5000; found = lower.indexOf(needle, found + needle.length)) {
      if (found > at) code.append(document.createTextNode(text.slice(at, found)));
      code.append(makeElement('mark', 'match', text.slice(found, found + needle.length), 'network-code-match'));
      at = found + needle.length;
      matches++;
    }
    if (at < text.length) code.append(document.createTextNode(text.slice(at)));
  } else {
    for (const piece of highlight(text, view)) code.append(piece.kind ? makeElement('span', `tok-${piece.kind}`, piece.text, 'network-token') : document.createTextNode(piece.text));
  }
  block.dataset.matches = String(matches);
  block.append(code);
  return block;
}
function toggleBox(testid, label, checked, change) {
  const row = makeElement('label', 'switch', '', `${testid}-label`);
  const box = makeElement('input', '', '', testid);
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => change(box.checked));
  row.append(box, makeElement('span', '', label, `${testid}-text`));
  return row;
}
const bodyView = (record) => viewOf(mimeTypeOf(record) || (record.responseBody && record.responseBody.mimeType) || '', record.url);
const bodyMimeType = (record) => mimeTypeOf(record) || (record.responseBody && record.responseBody.mimeType) || '';
const binarySize = (body) => Math.floor((body.text.length * 3) / 4);
const canFetchAgain = (record) => !record.imported && record.method === 'GET' && /^https?:/i.test(record.url) && kindOf(record) !== 'websocket';
function bodyBytes(body) {
  const binary = atob(body.text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function dataUrlOf(body, mimeType) {
  if (body.encoding === 'base64') return `data:${mimeType || 'application/octet-stream'};base64,${body.text}`;
  return `data:${mimeType || 'image/svg+xml'};charset=utf-8,${encodeURIComponent(body.text)}`;
}
// No body: why, and what can be done (capture bodies from now on, or fetch this response again).
function noBody(record) {
  const parts = [note(record.finished || record.imported ? translate('networkNoBody') : translate('networkWaiting'), 'network-no-body')];
  const actions = makeElement('div', 'detail-bar', '', 'network-no-body-actions');
  if (!record.imported && !state.settings.bodies) actions.append(button('network-capture-bodies', translate('networkBodies'), 'tool wide', () => setBodies(true)));
  if (canFetchAgain(record) && record.finished) actions.append(button('network-fetch-again', translate('networkFetchAgain'), 'tool wide', () => fetchAgain(record)));
  if (actions.children.length) parts.push(actions);
  return parts;
}
const fetchedAgainNote = (record) => (record.refetched ? [note(translate('networkFetchedAgain'), 'network-fetched-again')] : []);

// Preview: JSON as a tree, images, fonts and media as themselves, HTML drawn (without its scripts), anything else as code.
function previewTab(record) {
  const body = record.responseBody;
  const view = bodyView(record);
  const mimeType = bodyMimeType(record);
  const parts = fetchedAgainNote(record);
  if (view === 'image' && (body || /^(?:https?|data):/i.test(record.url))) {
    const figure = makeElement('figure', 'preview-image', '', 'network-preview-figure');
    const image = makeElement('img', 'checkered', '', 'network-preview-image');
    image.alt = nameOf(record.url).name;
    image.src = body ? dataUrlOf(body, mimeType) : record.url;
    const caption = makeElement('figcaption', 'muted', '', 'network-preview-caption');
    image.addEventListener('load', () => { caption.textContent = translate('networkImageSize', { width: image.naturalWidth, height: image.naturalHeight }); });
    figure.append(image, caption);
    return [...parts, figure];
  }
  if (view === 'media' && /^https?:/i.test(record.url)) {
    const media = makeElement(/^audio\//.test(mimeType) ? 'audio' : 'video', 'preview-media', '', 'network-preview-media');
    media.controls = true;
    media.preload = 'metadata';
    media.src = record.url;
    return [...parts, media];
  }
  if (view === 'font' && ((body && body.encoding === 'base64') || /^https?:/i.test(record.url))) return [...parts, fontPreview(record, body)];
  if (!body) return noBody(record);
  if (body.encoding === 'base64') return [...parts, note(translate('networkBinaryBody', { size: size(binarySize(body)) }), 'network-binary-note')];
  if (view === 'json') { try { return [...parts, jsonTree(JSON.parse(body.text))]; } catch {} }
  if (view === 'html') {
    const frame = makeElement('iframe', 'preview-frame', '', 'network-preview-frame');
    frame.setAttribute('sandbox', '');
    frame.title = translate('networkPreviewFrame');
    frame.srcdoc = body.text;
    return [...parts, frame];
  }
  return [...parts, codeBlock(prettyText(body.text, view), view, 'network-preview-code')];
}
let fontCount = 0;
// A font: a sample in it, at three sizes (the font loads from the captured body, or from its address).
function fontPreview(record, body) {
  const box = makeElement('div', 'preview-font', '', 'network-preview-font');
  const samples = ['large', 'medium', 'small'].map((kind) => makeElement('p', `font-sample font-${kind}`, translate('networkFontSample'), 'network-font-sample'));
  box.append(...samples);
  if (typeof FontFace !== 'function') return box;
  const family = `inspected-font-${++fontCount}`;
  const source = body && body.encoding === 'base64' ? Promise.resolve(bodyBytes(body).buffer) : fetch(record.url).then((response) => response.arrayBuffer());
  source.then((buffer) => new FontFace(family, buffer).load())
    .then((face) => { document.fonts.add(face); for (const sample of samples) sample.style.fontFamily = `"${family}"`; })
    .catch(() => box.append(note(translate('networkFontFailed'), 'network-font-failed')));
  return box;
}

// Response: the body as text, pretty-printed and coloured, with line numbers and a search (Enter: the next match).
function responseTab(record) {
  const body = record.responseBody;
  if (!body) return noBody(record);
  const parts = fetchedAgainNote(record);
  if (body.truncated) parts.push(note(translate('networkTruncated'), 'network-truncated'));
  if (body.encoding === 'base64') {
    parts.push(note(translate('networkBinaryBody', { size: size(binarySize(body)) }), 'network-binary-note'),
      button('network-copy-base64', translate('networkCopyBase64'), 'tool wide', () => copyText(body.text)));
    return parts;
  }
  const view = bodyView(record);
  const text = () => (state.pretty ? prettyText(body.text, view) : body.text);
  let block = codeBlock(text(), view, 'network-response-code', state.responseSearch);
  let current = -1, searchTimer = 0;
  const count = makeElement('span', 'muted match-count', '', 'network-response-matches');
  count.setAttribute('aria-live', 'polite');
  const showCount = () => { count.textContent = state.responseSearch ? translate('networkMatches', { count: Number(block.dataset.matches) }) : ''; };
  const redraw = () => {
    clearTimeout(searchTimer);
    searchTimer = 0;
    current = -1;
    const fresh = codeBlock(text(), view, 'network-response-code', state.responseSearch);
    block.replaceWith(fresh);
    block = fresh;
    showCount();
  };
  const search = searchBox('network-response-search', state.responseSearch, translate('networkSearchResponse'), (value) => {
    state.responseSearch = value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(redraw, 150);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (searchTimer) redraw();
    const marks = block.querySelectorAll('[data-testid="network-code-match"]');
    if (!marks.length) return;
    marks[current]?.classList.remove('current');
    current = (current + (event.shiftKey ? -1 : 1) + marks.length) % marks.length;
    marks[current].classList.add('current');
    marks[current].scrollIntoView?.({ block: 'center' });
  });
  const pretty = toggleBox('network-response-pretty', translate('networkPretty'), state.pretty, (on) => { state.pretty = on; redraw(); });
  const wrap = toggleBox('network-response-wrap', translate('networkWrap'), state.wrap, (on) => { state.wrap = on; block.classList.toggle('wrap', on); });
  const copy = button('network-copy-response', translate('networkCopy'), 'tool small wide', () => copyText(body.text));
  const bar = makeElement('div', 'detail-bar', '', 'network-response-bar');
  bar.append(search, count, pretty, wrap, copy);
  showCount();
  return [bar, ...parts, block];
}

// Initiator: who asked (the page, the frame, the script's stack when the hook saw it) and the redirects it went through.
function initiatorTab(record) {
  const parts = [];
  const pairs = [
    { name: fieldLabel('initiator'), value: initiatorText(record) },
    { name: translate('networkInitiatorField', { field: 'document' }), value: record.documentUrl },
    { name: translate('networkInitiatorField', { field: 'origin' }), value: record.initiator },
    { name: translate('networkInitiatorField', { field: 'frame' }), value: record.frameId > 0 ? String(record.frameId) : '' },
  ].filter((pair) => pair.value);
  if (pairs.length) parts.push(section('network-initiator-source', translate('networkInitiatorSource'), [pairsList(pairs, 'network-initiator')]));
  const frames = record.stack ? record.stack.split('\n').map((line) => line.trim()).filter(Boolean) : [];
  if (frames.length) {
    const list = makeElement('ol', 'stack', '', 'network-stack');
    for (const frame of frames) list.append(copyOnClick(makeElement('li', 'stack-frame', frame, 'network-stack-frame'), frame));
    parts.push(section('network-initiator-stack', translate('networkStack'), [list],
      [button('network-copy-stack', translate('networkCopy'), 'tool small wide', () => copyText(frames.join('\n')))]));
  } else if (!record.imported) parts.push(note(state.settings.bodies ? translate('networkNoStack') : translate('networkStackNeedsBodies'), 'network-no-stack'));
  const chain = state.records.filter((other) => other.requestId === record.requestId && other.imported === record.imported).sort((a, b) => a.startTime - b.startTime);
  if (chain.length > 1) {
    const list = makeElement('ol', 'chain', '', 'network-redirect-chain');
    for (const hop of chain) {
      const item = makeElement('li', 'chain-hop', '', 'network-redirect-hop');
      const link = button('network-redirect-open', '', 'chain-link', () => {
        const index = state.shown.indexOf(hop);
        if (index >= 0) selectIndex(index, true); else openDetail(hop);
      });
      link.append(makeElement('span', `status-badge status-${statusClass(hop)}`, statusText(hop), 'network-redirect-status'), makeElement('span', 'chain-url', hop.url, 'network-redirect-url'));
      if (hop === record) link.setAttribute('aria-current', 'true');
      item.append(link);
      list.append(item);
    }
    parts.push(section('network-initiator-chain', translate('networkRedirectChain'), [list]));
  }
  if (!parts.length) parts.push(note(translate('networkNoInitiator'), 'network-no-initiator'));
  return parts;
}

// Timing: each phase as a bar where it falls in the request's time, its length beside it; the server's own timings.
function timingTab(record) {
  const now = Date.now();
  const phases = timingPhases(record, now);
  const sum = phases.reduce((all, item) => all + item.duration, 0) || 1;
  const parts = [];
  const firstStart = state.records.reduce((first, other) => Math.min(first, other.startTime), Infinity);
  const base = state.pageStart !== null && record.startTime >= state.pageStart ? state.pageStart : firstStart;
  if (Number.isFinite(base)) parts.push(note(translate('networkTimingStarted', { time: duration(Math.max(0, record.startTime - base)) }), 'network-timing-started'));
  const table = makeElement('table', 'timing-table', '', 'network-timing-table');
  const rows = makeElement('tbody', '', '', 'network-timing-body');
  let offset = 0;
  for (const { phase, duration: length } of phases) {
    const row = makeElement('tr', 'timing-row', '', 'network-timing-row');
    row.dataset.phase = phase;
    const label = makeElement('th', 'timing-label', translate('networkPhase', { phase }), 'network-timing-label');
    label.scope = 'row';
    const track = makeElement('td', 'timing-track', '', 'network-timing-track');
    const bar = makeElement('span', `segment phase-${phase}`, '', 'network-timing-bar');
    bar.style.insetInlineStart = `${(offset / sum) * 100}%`;
    bar.style.inlineSize = `max(2px, ${(length / sum) * 100}%)`;
    track.append(bar);
    row.append(label, track, makeElement('td', 'timing-value numeric', duration(length), 'network-timing-value'));
    rows.append(row);
    offset += length;
  }
  const foot = makeElement('tfoot', '', '', 'network-timing-foot');
  const totalRow = makeElement('tr', 'timing-total', '', 'network-timing-total');
  const totalLabel = makeElement('th', 'timing-label', translate('networkTimingTotal'), 'network-timing-total-label');
  totalLabel.scope = 'row';
  const total = durationOf(record, now);
  totalRow.append(totalLabel, makeElement('td', '', '', 'network-timing-total-track'), makeElement('td', 'timing-value numeric', total === null ? '' : duration(total), 'network-timing-total-value'));
  foot.append(totalRow);
  table.append(rows, foot);
  parts.push(table);
  if (!record.timing) parts.push(note(record.imported ? translate('networkTimingNone') : translate('networkTimingApproximate'), 'network-timing-approximate'));
  const metrics = parseServerTiming(headerValue(record.responseHeaders, 'server-timing'));
  if (metrics.length) {
    parts.push(section('network-server-timing', translate('networkServerTiming'), [pairsList(metrics.map((metric) => ({
      name: metric.description ? `${metric.name} (${metric.description})` : metric.name,
      value: metric.duration === null ? '' : duration(metric.duration),
    })), 'network-server-timing-list')]));
  }
  return parts;
}

// Cookies: those the request sent and those the response set, with their attributes.
const COOKIE_FIELDS = ['name', 'value', 'domain', 'path', 'expires', 'maxAge', 'secure', 'httpOnly', 'sameSite', 'partitioned', 'priority'];
function cookiesTab(record) {
  const parts = [];
  const header = headerValue(record.requestHeaders, 'cookie');
  const sent = parseCookies(header);
  if (sent.length) {
    parts.push(section('network-cookies-request', translate('networkRequestCookies', { count: sent.length }), [cookieTable(sent, ['name', 'value'], 'network-cookies-request-table')],
      [button('network-copy-request-cookies', translate('networkCopy'), 'tool small wide', () => copyText(header))]));
  }
  const set = responseCookies(record);
  if (set.length) {
    const fields = COOKIE_FIELDS.filter((field) => field === 'name' || field === 'value' || set.some((cookie) => cookie[field]));
    const lines = record.responseHeaders.filter((pair) => pair.name.toLowerCase() === 'set-cookie').map((pair) => pair.value).join('\n');
    parts.push(section('network-cookies-response', translate('networkResponseCookies', { count: set.length }), [cookieTable(set, fields, 'network-cookies-response-table')],
      [button('network-copy-response-cookies', translate('networkCopy'), 'tool small wide', () => copyText(lines))]));
  }
  if (!parts.length) parts.push(note(translate('networkNoCookies'), 'network-no-cookies'));
  return parts;
}
function cookieTable(cookies, fields, testid) {
  const table = makeElement('table', 'cookie-table', '', testid);
  const head = makeElement('thead', '', '', `${testid}-head`);
  const headRow = makeElement('tr', '', '', `${testid}-head-row`);
  for (const field of fields) {
    const heading = makeElement('th', '', translate('networkCookieField', { field }), 'network-cookie-heading');
    heading.scope = 'col';
    headRow.append(heading);
  }
  head.append(headRow);
  const rows = makeElement('tbody', '', '', `${testid}-body`);
  for (const cookie of cookies) {
    const row = makeElement('tr', '', '', 'network-cookie-row');
    for (const field of fields) {
      const value = cookie[field];
      const cell = makeElement('td', `cookie-${field}`, typeof value === 'boolean' ? (value ? '\u2713' : '') : String(value ?? ''), 'network-cookie-cell');
      cell.dataset.field = field;
      if (typeof value !== 'boolean' && value) copyOnClick(cell, String(value));
      row.append(cell);
    }
    rows.append(row);
  }
  table.append(head, rows);
  return table;
}

// Messages: a WebSocket's frames (the hook sees them), sent and received, filtered by their text; one opens below.
const MESSAGES_SHOWN = 2000;
const DIRECTION_MARKS = { send: '\u2191', receive: '\u2193', close: '\u00D7' };
function messagesTab(record) {
  if (!record.messages.length) return [note(state.settings.bodies ? translate('networkNoMessages') : translate('networkMessagesNeedBodies'), 'network-no-messages')];
  const viewer = makeElement('div', 'message-viewer', '', 'network-message-viewer');
  const showMessage = (message) => {
    let view = 'text', text = message.data;
    try { if (/^\s*[[{]/.test(text)) { text = JSON.stringify(JSON.parse(text), null, 2); view = 'json'; } } catch {}
    const head = makeElement('div', 'detail-bar', '', 'network-message-head');
    head.append(makeElement('span', 'muted', translate('networkDirection', { direction: message.direction }), 'network-message-direction'),
      button('network-copy-message', translate('networkCopy'), 'tool small wide', () => copyText(message.data)));
    viewer.replaceChildren(head, message.binary ? note(translate('networkBinaryFrame', { size: size(message.size) }), 'network-binary-frame') : codeBlock(text, view, 'network-message-code'));
  };
  const list = () => {
    const search = (state.messageSearch || '').toLowerCase();
    const messages = record.messages.filter((message) => !search || message.data.toLowerCase().includes(search)).slice(-MESSAGES_SHOWN);
    const table = makeElement('table', 'messages', '', 'network-messages');
    const head = makeElement('thead', '', '', 'network-messages-head');
    const headRow = makeElement('tr', '', '', 'network-messages-head-row');
    for (const field of ['direction', 'data', 'time', 'size']) {
      const heading = makeElement('th', `message-${field}`, translate('networkMessageField', { field }), 'network-messages-heading');
      heading.scope = 'col';
      headRow.append(heading);
    }
    head.append(headRow);
    const rows = makeElement('tbody', '', '', 'network-messages-body');
    for (const message of messages) {
      const row = makeElement('tr', `message direction-${message.direction}`, '', 'network-message-row');
      row.tabIndex = 0;
      const direction = makeElement('td', 'message-direction', '', 'network-message-direction-cell');
      const mark = makeElement('span', '', DIRECTION_MARKS[message.direction] || '', 'network-message-mark');
      mark.setAttribute('aria-hidden', 'true');
      direction.append(mark, makeElement('span', 'visually-hidden', translate('networkDirection', { direction: message.direction }), 'network-message-direction-text'));
      const data = message.binary ? translate('networkBinaryFrame', { size: size(message.size) }) : message.data.length > 300 ? message.data.slice(0, 300) + '\u2026' : message.data;
      row.append(direction, makeElement('td', 'message-data', data, 'network-message-data'),
        makeElement('td', 'message-time numeric', duration(Math.max(0, message.time - record.startTime)), 'network-message-time'),
        makeElement('td', 'message-size numeric', size(message.size), 'network-message-size'));
      const open = () => { for (const other of rows.children) other.classList.toggle('selected', other === row); showMessage(message); };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); (event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling)?.focus(); }
      });
      rows.append(row);
    }
    table.append(head, rows);
    return table;
  };
  let table = list();
  let searchTimer = 0;
  const bar = makeElement('div', 'detail-bar', '', 'network-messages-bar');
  bar.append(searchBox('network-messages-search', state.messageSearch || '', translate('networkFilterMessages'), (value) => {
    state.messageSearch = value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { const fresh = list(); table.replaceWith(fresh); table = fresh; }, 150);
  }), makeElement('span', 'muted', translate('networkMessageCount', { count: record.messages.length }), 'network-messages-count'));
  return [bar, table, viewer];
}

const DETAIL_RENDERERS = { headers: headersTab, payload: payloadTab, preview: previewTab, response: responseTab, initiator: initiatorTab, timing: timingTab, cookies: cookiesTab, messages: messagesTab };

// ---------------------------------------------------------------------------------------------------------- copying

const COPY_ITEMS = ['url', 'curlBash', 'curlCmd', 'powerShell', 'fetchBrowser', 'fetchNode', null, 'response', 'responseHeaders', 'requestHeaders', null, 'har', 'harShown', null, 'properties'];
const copyItemId = (what) => 'copy-' + what.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const menuRecord = () => selectedRecord() || state.shown[state.focusedIndex] || null;
/** The Copy menu of the shown (or focused) request: its address, as a command, its response or headers, as HAR, chosen properties. */
function openCopyMenu(anchor, event) {
  const record = menuRecord();
  if (!record) return;
  openMenu(anchor, COPY_ITEMS.map((what) => (what === null ? { separator: true } : {
    id: copyItemId(what),
    label: translate('networkCopyAs', { what }),
    disabled: (what === 'response' && !record.responseBody) || (what === 'responseHeaders' && !record.responseHeaders.length) || (what === 'requestHeaders' && !record.requestHeaders.length),
    run: () => copyAs(record, what),
  })).concat(/^(?:https?|wss?):\/\//i.test(record.url) ? [{ separator: true }, { id: 'block-request', label: translate('networkBlockRequest'), run: () => openRequestRules(record.url) }] : []), event);
}
function copyAs(record, what) {
  switch (what) {
    case 'url': return copyText(record.url);
    case 'curlBash': return copyText(curlCommand(record, 'bash'));
    case 'curlCmd': return copyText(curlCommand(record, 'cmd'));
    case 'powerShell': return copyText(powerShellCommand(record));
    case 'fetchBrowser': return copyText(fetchCode(record, 'browser'));
    case 'fetchNode': return copyText(fetchCode(record, 'node'));
    case 'response': return copyText(record.responseBody ? record.responseBody.text : '');
    case 'responseHeaders': return copyText(pairsText(record.responseHeaders, state.copyFormat));
    case 'requestHeaders': return copyText(pairsText(record.requestHeaders, state.copyFormat));
    case 'har': return copyText(JSON.stringify(harOf([record]), null, 2));
    case 'harShown': return copyText(JSON.stringify(harOf(state.shown), null, 2));
    case 'properties': return openProperties(record);
    default: return false;
  }
}
elements.copy.addEventListener('click', () => openCopyMenu(elements.copy));

let propertiesPanel = null;
function closeProperties() {
  if (!propertiesPanel) return false;
  propertiesPanel.remove();
  propertiesPanel = null;
  if (elements.copy.isConnected && !elements.detail.hidden) elements.copy.focus();
  return true;
}
const propertyPairs = (record) => PROPERTY_FIELDS.filter((field) => state.propertyFields.has(field)).map((field) => ({ name: fieldLabel(field), value: fieldValue(record, field) }));
/** Copy chosen properties: which (status, timing, speed, size, initiator, error…), in which format, of this request or of every one shown. */
function openProperties(record) {
  closeProperties();
  closeSettings();
  const panel = makeElement('div', 'panel properties-panel', '', 'network-properties-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'properties-title');
  const title = makeElement('h2', 'panel-title', translate('networkCopyProperties'), 'network-properties-title');
  title.id = 'properties-title';
  const close = button('network-properties-close', '\u00D7', 'tool small', () => closeProperties());
  close.setAttribute('aria-label', translate('networkClose'));
  const head = makeElement('div', 'panel-head', '', 'network-properties-head');
  head.append(title, close);
  const list = makeElement('ul', 'property-list', '', 'network-properties-list');
  for (const field of PROPERTY_FIELDS) {
    const item = makeElement('li', 'property-item', '', 'network-property');
    const box = makeElement('input', '', '', 'network-property-check');
    box.type = 'checkbox';
    box.id = `property-${field}`;
    box.dataset.field = field;
    box.checked = state.propertyFields.has(field);
    box.addEventListener('change', () => { if (box.checked) state.propertyFields.add(field); else state.propertyFields.delete(field); });
    const label = makeElement('label', 'property-name', fieldLabel(field), 'network-property-name');
    label.htmlFor = box.id;
    item.append(box, label, makeElement('span', 'property-value muted', fieldValue(record, field), 'network-property-value'));
    list.append(item);
  }
  const format = choice('network-properties-format', translate('networkCopyFormat'), ['lines', 'json', 'table'], state.copyFormat,
    (value) => translate('networkCopyFormatChoice', { format: value }), (value) => { state.copyFormat = value; });
  const actions = makeElement('div', 'panel-actions', '', 'network-properties-actions');
  actions.append(
    button('network-properties-copy', translate('networkCopy'), 'primary', () => {
      if (!state.propertyFields.size) { toast(translate('networkNothingSelected')); return; }
      copyText(pairsText(propertyPairs(record), state.copyFormat));
    }),
    button('network-properties-copy-shown', translate('networkCopyForShown', { count: state.shown.length }), 'tool wide', () => {
      if (!state.propertyFields.size) { toast(translate('networkNothingSelected')); return; }
      copyText(recordsText(state.shown.map(propertyPairs), state.copyFormat));
    }));
  panel.append(head, list, format, actions);
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeProperties(); } });
  document.body.append(panel);
  propertiesPanel = panel;
  panel.querySelector('input')?.focus();
}

// ------------------------------------------------------------------------------------------- fetch again, replay

/** Fetch a GET response again (with its cookies, from the cache when it can) to show its body; at most FETCH_LIMIT bytes. */
async function fetchAgain(record) {
  try {
    const response = await fetch(record.url, { credentials: 'include', cache: 'force-cache' });
    const chunks = [];
    let total = 0, truncated = false;
    const reader = response.body && response.body.getReader ? response.body.getReader() : null;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
        if (total > FETCH_LIMIT) { truncated = true; reader.cancel().catch(() => {}); break; }
      }
    } else {
      const all = new Uint8Array(await response.arrayBuffer());
      chunks.push(all);
      total = all.byteLength;
      truncated = total > FETCH_LIMIT;
    }
    const bytes = new Uint8Array(Math.min(total, FETCH_LIMIT));
    let at = 0;
    for (const chunk of chunks) {
      const part = chunk.subarray(0, bytes.length - at);
      bytes.set(part, at);
      at += part.length;
      if (at >= bytes.length) break;
    }
    record.responseBody = responseBodyOf(bytes, response.headers.get('content-type') || mimeTypeOf(record), truncated);
    record.refetched = true;
    changed(record);
    return true;
  } catch {
    toast(translate('networkFetchFailed'));
    return false;
  }
}
/** Send the shown request again from the inspected page (its cookies, its frame): the new one shows up in the list. */
async function replay() {
  const record = selectedRecord();
  if (!record || record.imported || !Number.isInteger(state.tabId)) return;
  if (!state.recording) setRecording(true);
  const target = { tabId: state.tabId, ...(record.frameId > 0 ? { frameIds: [record.frameId] } : {}) };
  const results = await chrome.scripting.executeScript({ target, world: 'MAIN', func: replayRequest, args: [replayOf(record)] }).catch(() => null);
  const result = results && results[0] && results[0].result;
  if (result && Number.isInteger(result.status)) toast(translate('networkReplayed', { status: result.status }));
  else toast(translate('networkReplayFailed'));
}
elements.replay.addEventListener('click', () => replay());

// -------------------------------------------------------------------------------------------- the detail's size

const STACK_BELOW = 900; // narrower than this (in pixels), the detail goes below the list
const stacked = () => elements.app.classList.contains('stacked');
function applyDetailSize() {
  if (state.settings.detailSize) elements.app.style.setProperty('--detail-size', `${state.settings.detailSize}px`);
  else elements.app.style.removeProperty('--detail-size');
  elements.splitter.setAttribute('aria-valuemin', '280');
  if (state.settings.detailSize) elements.splitter.setAttribute('aria-valuenow', String(state.settings.detailSize));
  else elements.splitter.removeAttribute('aria-valuenow');
}
function layout() {
  const narrow = (elements.main.clientWidth || window.innerWidth) < STACK_BELOW;
  elements.app.classList.toggle('stacked', narrow);
  elements.splitter.setAttribute('aria-orientation', narrow ? 'horizontal' : 'vertical');
}
function detailSizeNow() {
  const rectangle = elements.detail.getBoundingClientRect();
  return Math.round(stacked() ? rectangle.height : rectangle.width) || state.settings.detailSize || 480;
}
function setDetailSize(pixels, save = true) {
  const main = elements.main.getBoundingClientRect();
  const room = (stacked() ? main.height : main.width) || 2000;
  state.settings.detailSize = Math.round(Math.max(280, Math.min(Math.max(280, room - 200), pixels)));
  applyDetailSize();
  if (save) saveSettings({ detailSize: state.settings.detailSize });
  scheduleRows();
}
elements.splitter.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const main = elements.main.getBoundingClientRect();
  const move = (moveEvent) => setDetailSize(stacked() ? main.bottom - moveEvent.clientY : isRtl() ? moveEvent.clientX - main.left : main.right - moveEvent.clientX, false);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    elements.app.classList.remove('resizing');
    saveSettings({ detailSize: state.settings.detailSize });
  };
  elements.app.classList.add('resizing');
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});
elements.splitter.addEventListener('keydown', (event) => {
  const grow = stacked() ? 'ArrowUp' : isRtl() ? 'ArrowRight' : 'ArrowLeft';
  const shrink = stacked() ? 'ArrowDown' : isRtl() ? 'ArrowLeft' : 'ArrowRight';
  if (event.key !== grow && event.key !== shrink) return;
  event.preventDefault();
  setDetailSize(detailSizeNow() + (event.key === grow ? 32 : -32));
});
elements.splitter.addEventListener('dblclick', () => { state.settings.detailSize = 0; applyDetailSize(); saveSettings({ detailSize: 0 }); });
if (typeof ResizeObserver === 'function') new ResizeObserver(() => { layout(); scheduleRows(); }).observe(elements.main);
else window.addEventListener('resize', layout);

// ------------------------------------------------------------------------------------- Request rules and throttling

// The inspected tab made slow or offline (Chrome: its debugger, the permission asked for on first use; Firefox has none), and
// the Request rules page about it, with a rule to block a request ready in its editor ("Block requests like this…").
const requestRulesMessage = (message) => chrome.runtime.sendMessage({ type: MESSAGE.REQUEST_RULES, ...message });
async function openRequestRules(block = '') {
  const answer = await requestRulesMessage({ action: 'manager', ...(Number.isInteger(state.tabId) ? { tabId: state.tabId } : {}), ...(block ? { block } : {}) }).catch(() => null);
  if (!answer || !answer.ok) toast(translate('actionFailed'));
}
elements.requestRules.addEventListener('click', () => openRequestRules());
let throttledNow = null; // the inspected tab's throttle settings, or null
function markThrottle() {
  const on = !!throttledNow;
  elements.throttleText.textContent = on ? translate(THROTTLE_PRESET_LABELS[throttledNow.preset] || 'throttleCustom') : translate('throttleNone');
  elements.throttle.classList.toggle('on', on);
  elements.throttle.title = on ? translate('throttleOnTitle', { preset: elements.throttleText.textContent }) : translate('networkThrottleTitle');
}
async function refreshThrottle() {
  if (!THROTTLING_AVAILABLE) return;
  const answer = await requestRulesMessage({ action: 'throttled' }).catch(() => null);
  throttledNow = answer && answer.throttled && Number.isInteger(state.tabId) ? answer.throttled[state.tabId] || null : null;
  markThrottle();
}
// A preset chosen (null: none). The permission is asked for first, in the click (Chrome asks only once).
async function throttle(preset) {
  if (!Number.isInteger(state.tabId)) return;
  if (preset === null) {
    await requestRulesMessage({ action: 'unthrottle', tabId: state.tabId }).catch(() => null);
    toast(translate('throttleStopped'));
    return refreshThrottle();
  }
  const granted = await chrome.permissions.request({ permissions: ['debugger'] }).catch(() => false);
  if (!granted) return toast(translate('throttlePermission'));
  const answer = await requestRulesMessage({ action: 'throttle', tabId: state.tabId, settings: { ...(throttledNow || {}), preset } }).catch(() => null);
  const problem = answer && !answer.ok && THROTTLE_PROBLEM_LABELS[answer.reason];
  if (answer && answer.ok) toast(translate('throttleStarted', { preset: translate(THROTTLE_PRESET_LABELS[preset]) }));
  else toast(problem ? translate(problem, { message: answer.message || '' }) : translate('actionFailed'));
  refreshThrottle();
}
elements.throttle.hidden = !THROTTLING_AVAILABLE;
elements.throttle.addEventListener('click', () => openMenu(elements.throttle, [
  { id: 'throttle-none', label: translate('throttleNone'), checked: !throttledNow, run: () => throttle(null) },
  { separator: true },
  ...THROTTLE_PRESET_IDS.filter((preset) => preset !== 'custom').map((preset) => ({ id: `throttle-${preset}`, label: translate(THROTTLE_PRESET_LABELS[preset]), checked: !!throttledNow && throttledNow.preset === preset, run: () => throttle(preset) })),
  { separator: true },
  { id: 'throttle-more', label: translate('throttleMore'), run: () => openRequestRules() },
]));
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'session' && changes[KEY.THROTTLING]) refreshThrottle(); });

// ------------------------------------------------------------------------------------------------------------- keys

// Ctrl+F the filter (in the response: its search), Ctrl+E records or stops, Ctrl+L clears; Escape closes what is open, the last opened first.
document.addEventListener('keydown', (event) => {
  const control = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const key = event.key.toLowerCase();
  if (control && key === 'f') {
    event.preventDefault();
    const search = elements.detail.contains(document.activeElement) && elements.detailPanel.querySelector('input[type="search"]');
    const target = search || elements.filter;
    target.focus();
    target.select();
  } else if (control && key === 'e') {
    event.preventDefault();
    setRecording(!state.recording);
  } else if (control && key === 'l') {
    event.preventDefault();
    clearRecords();
  } else if (event.key === 'Escape' && !event.defaultPrevented) {
    if (closeMenu(true) || closeProperties() || closeSettings()) { event.preventDefault(); return; }
    if (!elements.filterHelp.hidden) {
      event.preventDefault();
      elements.filterHelp.hidden = true;
      elements.filterHelpButton.setAttribute('aria-expanded', 'false');
      return;
    }
    if (closeDetail()) { event.preventDefault(); elements.grid.focus(); }
  }
});

// The page goes: the inspected page's hook stops collecting.
window.addEventListener('pagehide', () => {
  stopListening();
  stopTimings();
  if (state.hookTimer) stopHook();
});

// ---------------------------------------------------------------------------------------------------------- start

buildKinds();
buildFilterHelp();
buildHeader();
markBodies();
applyDetailSize();
layout();
elements.record.setAttribute('aria-pressed', 'true');
elements.record.classList.add('on');
await refreshTabs();
refreshThrottle();
if (Number.isInteger(state.tabId)) {
  listen();
  startTimings();
  if (state.settings.bodies) startHook();
  collectTimings();
}
changed();

export {
  state, elements, render, changed, inspect, importHar, exportHar, fieldValue, openDetail, closeDetail, showDetailTab, openCopyMenu,
  copyAs, openProperties, fetchAgain, replay, setRecording, clearRecords, setBodies, collectTimings, takeHook, matchHookEntries, sortBy,
  openRequestRules, refreshThrottle, throttle,
};
