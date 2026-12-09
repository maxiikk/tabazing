// The Request rules page (markup/request-rules.html): every rule (utils/request-rules.js) in its order (its priority: the first
// that applies wins), searched, turned on and off, all of them paused at once, put in order (dragged, or moved up and down),
// duplicated, exported to a file and imported from one (turned off), deleted (with Undo) and edited in a dialog that checks a
// rule (here, then with the browser) before it is saved. "Test a URL" says which rule would apply to a request. Opened for a
// tab (?tab=<id>, the page tool and the network inspector), it also throttles that tab (Chrome: the optional "debugger"
// permission, asked for from the click) and lists the tab's recent requests, each one a click from a rule that blocks it;
// ?block=<address> opens the dialog with a rule that blocks that address.
// Keys: ↑ / ↓ / Home / End go through the rules, Alt+↑ / Alt+↓ move one, Space turns it on or off, Enter edits it, Delete
// deletes it; Esc closes the dialog.
import { KEY, MESSAGE, LIMITS } from './utils/constants.js';
import { loadLang, localizePage, uiLang } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { THROTTLING_AVAILABLE } from './utils/browser.js';
import {
  getRequestRules, saveRequestRule, setRequestRuleEnabled, setRequestRulesPaused, removeRequestRule, restoreRequestRule,
  duplicateRequestRule, moveRequestRule, exportRequestRules, importRequestRules, ruleProblems, dnrPlan, conditionOf,
  REQUEST_TYPES, REQUEST_TYPE_IDS, REQUEST_METHODS, HEADER_TARGETS, HEADER_OPERATIONS, MOCK_TYPES,
} from './utils/request-rules.js';
import { requestOutcome, conditionMatches, hostOf } from './utils/request-rules-match.js';
import { THROTTLE_PRESETS, THROTTLE_PRESET_IDS, THROTTLE_PRESET_LABELS, THROTTLE_PROBLEM_LABELS, CPU_RATES, cleanThrottle } from './utils/throttle-settings.js';
import './utils/arrow-keys.js';
import './utils/draggable.js'; // (a classic script: it sets globalThis.__tabazingDraggable)

const arrowKeys = globalThis.__tabazingArrowKeys;
const TOAST_MILLISECONDS = 2600;
const UNDO_MILLISECONDS = 6000;
const RECENT_MAX = 200;
const ICONS = {
  grip: '<circle cx="6" cy="4" r="1"/><circle cx="10" cy="4" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="12" r="1"/><circle cx="10" cy="12" r="1"/>',
  edit: '<path d="M10.8 2.8l2.4 2.4-7.6 7.6-3 .6.6-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  up: '<path d="M4 9.8 8 5.8l4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  down: '<path d="M4 6.2l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5V3.8a1.3 1.3 0 0 0-1.3-1.3H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  export: '<path d="M8 10.5v-8M4.8 5.7 8 2.5l3.2 3.2M3 12.5v1h10v-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  remove: '<path d="M2.8 4.5h10.4M6.3 4.5V3h3.4v1.5M4.2 4.5l.6 8.4a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  error: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.9v3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11" r=".7" fill="currentColor"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  block: '<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.1 11.9l7.8-7.8" stroke="currentColor" stroke-width="1.5"/>',
  tab: '<rect x="2" y="3.5" width="12" height="9.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2 6.5h12" stroke="currentColor" stroke-width="1.3"/>',
};
const ACTION_ICONS = {
  block: ICONS.block,
  redirect: '<path d="M2.5 11.5V8a3 3 0 0 1 3-3h7M10 2.5 12.5 5 10 7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  mock: '<path d="M5.5 3C4 3 4 4 4 5.3s-.7 2.2-1.5 2.7C3.3 8.5 4 9.4 4 10.7S4 13 5.5 13M10.5 3C12 3 12 4 12 5.3s.7 2.2 1.5 2.7c-.8.5-1.5 1.4-1.5 2.7S12 13 10.5 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  headers: '<path d="M3 4h10M3 8h7M3 12h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  allow: '<path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
};

// Every label this page shows by a value (each key written out, so the dictionaries test sees it used).
const ACTION_LABELS = { block: 'requestRulesActionBlock', redirect: 'requestRulesActionRedirect', mock: 'requestRulesActionMock', headers: 'requestRulesActionHeaders', allow: 'requestRulesActionAllow' };
const ACTION_HINT_LABELS = { block: 'requestRulesHintBlock', redirect: 'requestRulesHintRedirect', mock: 'requestRulesHintMock', headers: 'requestRulesHintHeaders', allow: 'requestRulesHintAllow' };
const MATCH_LABELS = { filter: 'requestRulesMatchFilter', regex: 'requestRulesMatchRegex' };
const TYPE_LABELS = { script: 'requestRulesTypeScript', stylesheet: 'requestRulesTypeStylesheet', image: 'requestRulesTypeImage', xhr: 'requestRulesTypeXhr', font: 'requestRulesTypeFont', media: 'requestRulesTypeMedia', document: 'requestRulesTypeDocument', frame: 'requestRulesTypeFrame', websocket: 'requestRulesTypeWebsocket', other: 'requestRulesTypeOther' };
const TARGET_LABELS = { request: 'requestRulesHeaderRequest', response: 'requestRulesHeaderResponse' };
const OPERATION_LABELS = { set: 'requestRulesHeaderSet', append: 'requestRulesHeaderAppend', remove: 'requestRulesHeaderRemove' };
const PRESET_LABELS = { cors: 'requestRulesPresetCors', csp: 'requestRulesPresetCsp', agent: 'requestRulesPresetAgent', cookie: 'requestRulesPresetCookie', authorization: 'requestRulesPresetAuthorization' };
const PROBLEM_LABELS = {
  'filter:empty': 'requestRulesProblemFilterEmpty', 'filter:ascii': 'requestRulesProblemAscii', 'filter:anchor': 'requestRulesProblemAnchor',
  'filter:regex': 'requestRulesProblemRegex', 'filter:browser-regex': 'requestRulesProblemBrowserRegex', 'filter:memory': 'requestRulesProblemMemory',
  'redirect:empty': 'requestRulesProblemRedirectEmpty', 'redirect:groups': 'requestRulesProblemGroups', 'redirect:url': 'requestRulesProblemUrl',
  'redirect:loop': 'requestRulesProblemLoop', 'mock:big': 'requestRulesProblemBig', 'headers:none': 'requestRulesProblemNoHeaders',
  'headers:name': 'requestRulesProblemHeaderName', 'headers:value': 'requestRulesProblemHeaderValue', 'headers:append': 'requestRulesProblemAppend',
  'domains:domain': 'requestRulesProblemDomain',
};
const PROBLEM_FIELDS = { filter: 'filter-problem', redirect: 'redirect-problem', mock: 'mock-problem', headers: 'headers-problem', domains: 'domains-problem' };
// The headers the dialog's presets add (CORS testing, a page without its Content Security Policy, another browser, a sign-in).
const HEADER_PRESETS = {
  cors: [
    { target: 'response', operation: 'set', header: 'Access-Control-Allow-Origin', value: '*' },
    { target: 'response', operation: 'set', header: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
    { target: 'response', operation: 'set', header: 'Access-Control-Allow-Headers', value: '*' },
    { target: 'response', operation: 'set', header: 'Access-Control-Expose-Headers', value: '*' },
  ],
  csp: [
    { target: 'response', operation: 'remove', header: 'Content-Security-Policy', value: '' },
    { target: 'response', operation: 'remove', header: 'Content-Security-Policy-Report-Only', value: '' },
  ],
  agent: [{ target: 'request', operation: 'set', header: 'User-Agent', value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' }],
  cookie: [{ target: 'request', operation: 'set', header: 'Cookie', value: 'name=value' }],
  authorization: [{ target: 'request', operation: 'set', header: 'Authorization', value: 'Bearer ' }],
};
const HEADER_NAMES = ['Access-Control-Allow-Origin', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers', 'Access-Control-Allow-Credentials', 'Access-Control-Expose-Headers', 'Authorization', 'Cache-Control', 'Content-Security-Policy', 'Content-Type', 'Cookie', 'Origin', 'Referer', 'Set-Cookie', 'User-Agent', 'X-Frame-Options'];
// What a page's performance entries call each kind of request (initiatorType), as the rules' kinds.
const INITIATOR_TYPES = { script: 'script', link: 'stylesheet', img: 'image', image: 'image', fetch: 'xhr', xmlhttprequest: 'xhr', beacon: 'other', video: 'media', audio: 'media', track: 'media', iframe: 'frame', frame: 'frame', navigation: 'document' };

const byId = (id) => document.getElementById(id);
const elements = {
  list: byId('list'), search: byId('search'), empty: byId('empty'), emptyText: byId('empty-text'), count: byId('count'),
  pause: byId('pause'), paused: byId('paused'), resume: byId('resume'), importButton: byId('import'), importFile: byId('import-file'),
  exportButton: byId('export'), newButton: byId('new'), clearHits: byId('clear-hits'), siteOnlyLabel: byId('site-only-label'),
  siteOnly: byId('site-only'), siteOnlyText: byId('site-only-text'),
  toast: byId('toast'), toastText: byId('toast-text'), toastUndo: byId('toast-undo'),
  tabPanel: byId('tab-panel'), tabIcon: byId('tab-icon'), tabTitle: byId('tab-title'), tabUrl: byId('tab-url'),
  throttleCard: byId('throttle-card'), throttleState: byId('throttle-state'), throttleUnavailable: byId('throttle-unavailable'),
  throttleForm: byId('throttle-form'), throttlePresets: byId('throttle-presets'), throttleCustom: byId('throttle-custom'),
  throttleLatency: byId('throttle-latency'), throttleDownload: byId('throttle-download'), throttleUpload: byId('throttle-upload'),
  throttleCache: byId('throttle-cache'), throttleCpu: byId('throttle-cpu'), throttleStart: byId('throttle-start'), throttleStop: byId('throttle-stop'),
  recentRefresh: byId('recent-refresh'), recentFilter: byId('recent-filter'), recentList: byId('recent-list'), recentEmpty: byId('recent-empty'),
  throttledPanel: byId('throttled-panel'), throttledList: byId('throttled-list'),
  testUrl: byId('test-url'), testFrom: byId('test-from'), testType: byId('test-type'), testMethod: byId('test-method'), testResult: byId('test-result'),
  editor: byId('editor'), editorForm: byId('editor-form'), editorTitle: byId('editor-title'), editorClose: byId('editor-close'), editorCancel: byId('editor-cancel'),
  ruleName: byId('rule-name'), ruleActions: byId('rule-actions'), actionHint: byId('action-hint'), matchKinds: byId('match-kinds'),
  filterLabel: byId('filter-label'), filterHelpButton: byId('filter-help-button'), filterHelp: byId('filter-help'), ruleFilter: byId('rule-filter'),
  ruleTypes: byId('rule-types'), ruleMethods: byId('rule-methods'), ruleDomains: byId('rule-domains'), ruleScope: byId('rule-scope'),
  redirectBox: byId('redirect-box'), ruleRedirect: byId('rule-redirect'), localhostExample: byId('localhost-example'),
  mockBox: byId('mock-box'), ruleMockType: byId('rule-mock-type'), mockTypes: byId('mock-types'), ruleMockBody: byId('rule-mock-body'),
  headersBox: byId('headers-box'), headerPresets: byId('header-presets'), headerRows: byId('header-rows'), addHeader: byId('add-header'), headerNames: byId('header-names'),
  allowNote: byId('allow-note'), browserProblem: byId('browser-problem'), ruleEnabled: byId('rule-enabled'),
};

function make(tag, className, testid, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.dataset.testid = testid;
  if (text != null) element.textContent = text;
  return element;
}
function svg(markup, size = 15) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  element.setAttribute('viewBox', '0 0 16 16');
  element.setAttribute('width', String(size));
  element.setAttribute('height', String(size));
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = markup;
  return element;
}
function iconButton(testid, icon, label, action) {
  const button = make('button', 'tool small', testid);
  button.type = 'button';
  button.append(svg(ICONS[icon], 14));
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', (event) => { event.stopPropagation(); action(); });
  return button;
}
const ltr = (className, testid, text) => { const element = make('bdi', className, testid, text); element.dir = 'ltr'; return element; };
const listOf = (items) => { try { return new Intl.ListFormat(uiLang(), { type: 'conjunction' }).format(items); } catch { return items.join(', '); } };

const parameters = new URLSearchParams(location.search);
const state = {
  data: { paused: false, rules: [] }, errors: {}, hits: {}, throttled: {}, available: THROTTLING_AVAILABLE, permission: false,
  tab: null, recent: [], focused: '', dragged: '', throttleDraft: cleanThrottle({ preset: 'slow-3g' }), throttleTouched: false,
};
let toastTimer = 0, undoAction = null;

await loadLang();
const preferences = await getPreferences().catch(() => ({}));
applyAccent(preferences.accent);
applyTheme(preferences.theme);
localizePage();

// The rule dialog's box moves by its header or its grip (utils/draggable.js); where it was put is kept.
const gripStyle = Object.assign(document.createElement('style'), { textContent: globalThis.__tabazingDraggable.STYLE });
gripStyle.dataset.testid = 'request-rules-grip-style';
document.head.append(gripStyle);
const editorGrip = globalThis.__tabazingDraggable.grip('request-rules-editor-grip', { label: translate('popupMove'), tip: translate('popupMoveTip') });
elements.editorTitle.before(editorGrip);
const editorDrag = globalThis.__tabazingDraggable.makeDraggable(elements.editor, { handle: elements.editor.querySelector('.editor-head'), grip: editorGrip, kind: 'request-rules-editor' });

// The extension's theme (Settings -> Theme) as data attributes: data-theme its name, data-mode light or dark.
function applyTheme(theme) {
  const name = typeof theme === 'string' && theme ? theme : 'system';
  const light = ['light', 'paper'].includes(name) || (name === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = name;
  document.documentElement.dataset.mode = light ? 'light' : 'dark';
}
window.matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => applyTheme(document.documentElement.dataset.theme));

const ask = (action, payload = {}) => chrome.runtime.sendMessage({ type: MESSAGE.REQUEST_RULES, action, ...payload }).catch(() => null);

// ---------------------------------------------------------------- the rules
async function load() {
  state.data = await getRequestRules().catch(() => ({ paused: false, rules: [] }));
  render();
}
async function loadStatus() {
  const answer = await ask('status');
  if (answer) {
    state.errors = answer.errors || {};
    state.hits = answer.hits || {};
    state.throttled = answer.throttled || {};
    state.available = answer.available !== false && THROTTLING_AVAILABLE;
    state.permission = !!answer.permission;
  }
  render();
}
const tabHost = () => (state.tab ? hostOf(state.tab.url) : '');
// Whether a rule has to do with the tab the page was opened for: it is that tab's, it names its site, or applies to one of its requests.
function concernsTab(rule) {
  const host = tabHost();
  if (!host) return true;
  if (rule.tabId === state.tab.id) return true;
  if (rule.domains.some((domain) => host === domain || host.endsWith('.' + domain))) return true;
  if (rule.filter.toLowerCase().includes(host)) return true;
  const condition = conditionOf({ ...rule, tabId: null });
  return state.recent.some((request) => conditionMatches(condition, dnrRequest(request)));
}
function shownRules() {
  const words = elements.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return state.data.rules.filter((rule) => {
    if (state.tab && elements.siteOnly.checked && !concernsTab(rule)) return false;
    if (!words.length) return true;
    const text = [rule.name, rule.filter, rule.redirect, rule.domains.join(' '), translate(ACTION_LABELS[rule.action]), rule.headers.map((header) => `${header.header} ${header.value}`).join(' ')].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function render() {
  const focusWasInside = elements.list.contains(document.activeElement);
  const rules = shownRules();
  const { paused } = state.data;
  elements.count.textContent = state.data.rules.length ? translate('requestRulesCount', { count: state.data.rules.length }) : '';
  elements.pause.checked = paused;
  elements.paused.hidden = !paused;
  document.body.classList.toggle('all-paused', paused);
  elements.exportButton.disabled = !state.data.rules.length;
  elements.clearHits.hidden = !Object.keys(state.hits).length;
  elements.list.replaceChildren(...rules.map(row));
  elements.empty.hidden = rules.length > 0;
  elements.emptyText.textContent = !state.data.rules.length ? translate('requestRulesEmpty')
    : state.tab && elements.siteOnly.checked && !elements.search.value.trim() ? translate('requestRulesNoneForSite', { host: tabHost() })
      : translate('requestRulesNoMatches');
  renderThrottle();
  renderThrottled();
  renderRecent();
  renderTest();
  const rows = [...elements.list.querySelectorAll('.row')];
  if (!rows.length) return;
  const current = rows.find((element) => element.dataset.id === state.focused) || rows[0];
  for (const element of rows) element.tabIndex = element === current ? 0 : -1;
  if (focusWasInside) current.focus({ preventScroll: true });
}
// What a rule does, on one line after its name: its filter (left to right), and where it sends requests, its body's type, or its headers.
function whereParts(rule, line) {
  if (rule.match === 'regex') line.append(make('span', 'row-where-kind', 'request-rules-row-where-kind', translate('requestRulesRegexShort')));
  line.append(ltr('row-where-target', 'request-rules-row-filter', rule.filter));
  if (rule.action === 'redirect') line.append(make('span', 'row-where-arrow', 'request-rules-row-arrow', '→'), ltr('row-where-target', 'request-rules-row-redirect', rule.redirect));
  else if (rule.action === 'mock') line.append(make('span', 'row-where-arrow', 'request-rules-row-arrow', '→'), ltr('row-where-target', 'request-rules-row-mock', rule.mockType));
  else if (rule.action === 'headers') line.append(make('span', 'row-where-arrow', 'request-rules-row-arrow', '·'), ltr('row-where-target', 'request-rules-row-headers', rule.headers.map((header) => `${header.operation === 'remove' ? '−' : header.operation === 'append' ? '+' : ''}${header.header}`).join(', ')));
  const extras = [...rule.types.map((type) => translate(TYPE_LABELS[type])), ...rule.methods.map((method) => method.toUpperCase())];
  if (rule.domains.length) extras.push(translate('requestRulesFromDomains', { domains: rule.domains.join(', ') }));
  if (extras.length) line.append(make('span', 'row-where-extra', 'request-rules-row-extra', listOf(extras)));
}
function row(rule) {
  const item = make('div', 'row', 'request-rules-row');
  item.setAttribute('role', 'listitem');
  item.dataset.id = rule.id;
  item.dataset.action = rule.action;
  item.classList.toggle('off', !rule.enabled);
  item.draggable = true;
  item.setAttribute('aria-label', `${rule.name}, ${translate(ACTION_LABELS[rule.action])}`);
  const grip = make('span', 'grip', 'request-rules-grip');
  grip.append(svg(ICONS.grip, 14));
  grip.title = translate('requestRulesDragHint');
  const toggle = make('input', 'switch', 'request-rules-toggle');
  toggle.type = 'checkbox';
  toggle.checked = rule.enabled;
  toggle.tabIndex = -1;
  toggle.setAttribute('aria-label', translate('requestRulesToggle', { name: rule.name }));
  toggle.addEventListener('click', (event) => event.stopPropagation());
  toggle.addEventListener('change', () => toggleRule(rule.id, toggle.checked));
  const action = make('span', `action-icon ${rule.action}`, 'request-rules-row-action');
  action.append(svg(ACTION_ICONS[rule.action], 15));
  action.title = translate(ACTION_LABELS[rule.action]);
  const main = make('div', 'row-main', 'request-rules-row-main');
  const name = make('div', 'row-name', 'request-rules-row-name', rule.name);
  const where = make('div', 'row-where', 'request-rules-row-where');
  whereParts(rule, where);
  main.append(name, where);
  const badges = make('div', 'badges', 'request-rules-badges');
  badges.append(make('span', `badge action ${rule.action}`, 'request-rules-badge-action', translate(ACTION_LABELS[rule.action])));
  if (Number.isInteger(rule.tabId)) {
    const badge = make('span', 'badge tab', 'request-rules-badge-tab');
    badge.append(svg(ICONS.tab, 11), document.createTextNode(translate(state.tab && rule.tabId === state.tab.id ? 'requestRulesBadgeThisTab' : 'requestRulesBadgeOtherTab')));
    badges.append(badge);
  }
  const hits = state.hits[rule.id];
  if (hits && hits.count) {
    const badge = make('span', 'badge hits', 'request-rules-badge-hits', translate('requestRulesHits', { count: hits.count }));
    badge.title = translate('requestRulesHitsLast', { time: new Date(hits.last).toLocaleTimeString(uiLang()) });
    badges.append(badge);
  }
  const error = state.errors[rule.id];
  if (error) badges.append(make('span', 'badge failed', 'request-rules-badge-failed', translate('requestRulesFailed')));
  const actions = make('div', 'actions', 'request-rules-actions');
  const place = state.data.rules.findIndex((other) => other.id === rule.id);
  const upButton = iconButton('request-rules-up', 'up', translate('requestRulesMoveUp'), () => move(rule, -1));
  upButton.disabled = place <= 0;
  const downButton = iconButton('request-rules-down', 'down', translate('requestRulesMoveDown'), () => move(rule, 1));
  downButton.disabled = place >= state.data.rules.length - 1;
  const buttons = [
    iconButton('request-rules-edit', 'edit', translate('requestRulesEdit'), () => openEditor(rule)),
    upButton, downButton,
    iconButton('request-rules-duplicate', 'copy', translate('requestRulesDuplicate'), () => duplicate(rule)),
    iconButton('request-rules-export-rule', 'export', translate('requestRulesExportRule'), () => exportFile([rule], rule.name)),
    iconButton('request-rules-delete', 'remove', translate('requestRulesDelete'), () => remove(rule.id)),
  ];
  for (const button of buttons) button.tabIndex = -1;
  buttons[5].classList.add('danger');
  actions.append(...buttons);
  const line = make('div', 'row-line', 'request-rules-row-line');
  line.append(grip, toggle, action, main, badges, actions);
  item.append(line);
  if (error) {
    const failed = make('div', 'row-error', 'request-rules-row-error');
    failed.append(svg(ICONS.error, 13), make('span', null, 'request-rules-row-error-text', translate('requestRulesBrowserError', { message: error })));
    failed.dir = 'auto';
    item.append(failed);
  }
  item.addEventListener('focus', () => { state.focused = rule.id; for (const other of elements.list.querySelectorAll('.row')) other.tabIndex = other === item ? 0 : -1; });
  item.addEventListener('dblclick', (event) => { if (!event.target.closest('button, input')) openEditor(rule); });
  item.addEventListener('dragstart', (event) => {
    state.dragged = rule.id;
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', rule.name);
  });
  item.addEventListener('dragend', () => { state.dragged = ''; item.classList.remove('dragging'); clearDrop(); });
  item.addEventListener('dragover', (event) => {
    if (!state.dragged || state.dragged === rule.id) return;
    event.preventDefault();
    const box = item.getBoundingClientRect();
    clearDrop();
    item.classList.add(event.clientY < box.top + box.height / 2 ? 'drop-before' : 'drop-after');
  });
  item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
  item.addEventListener('drop', (event) => {
    event.preventDefault();
    const after = item.classList.contains('drop-after');
    clearDrop();
    const dragged = state.dragged;
    if (!dragged || dragged === rule.id) return;
    const without = state.data.rules.filter((other) => other.id !== dragged);
    const index = without.findIndex((other) => other.id === rule.id) + (after ? 1 : 0);
    state.focused = dragged;
    moveRequestRule(dragged, index).then(() => focusRow(dragged));
  });
  return item;
}
const clearDrop = () => { for (const element of elements.list.querySelectorAll('.drop-before, .drop-after')) element.classList.remove('drop-before', 'drop-after'); };
function focusRow(id) {
  state.focused = id;
  const element = elements.list.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
  if (!element) return;
  for (const other of elements.list.querySelectorAll('.row')) other.tabIndex = other === element ? 0 : -1;
  element.focus();
}

async function toggleRule(id, enabled) {
  state.focused = id;
  await setRequestRuleEnabled(id, enabled);
}
async function move(rule, step) {
  const place = state.data.rules.findIndex((other) => other.id === rule.id);
  if (place < 0 || !state.data.rules[place + step]) return;
  state.focused = rule.id;
  await moveRequestRule(rule.id, place + step);
  focusRow(rule.id);
}
async function duplicate(rule) {
  const copy = await duplicateRequestRule(rule.id, translate('requestRulesCopyName', { name: rule.name }));
  if (copy) { state.focused = copy.id; say(translate('requestRulesDuplicated', { name: copy.name })); }
  else say(translate('requestRulesFull', { max: LIMITS.REQUEST_RULES_MAX }));
}
async function remove(id) {
  const rows = [...elements.list.querySelectorAll('.row')].map((element) => element.dataset.id);
  const at = rows.indexOf(id);
  state.focused = rows[at + 1] || rows[at - 1] || '';
  const removed = await removeRequestRule(id);
  if (!removed) return;
  say(translate('requestRulesDeleted', { name: removed.rule.name }), async () => {
    const back = await restoreRequestRule(removed.rule, removed.index);
    if (back) { state.focused = back.id; setTimeout(() => focusRow(back.id)); }
  });
}

elements.pause.addEventListener('change', async () => {
  await setRequestRulesPaused(elements.pause.checked);
  say(translate(elements.pause.checked ? 'requestRulesPausedToast' : 'requestRulesResumedToast'));
});
elements.resume.addEventListener('click', async () => {
  await setRequestRulesPaused(false);
  say(translate('requestRulesResumedToast'));
  elements.pause.focus();
});
elements.clearHits.addEventListener('click', async () => {
  await ask('clear-hits');
  state.hits = {};
  render();
  say(translate('requestRulesHitsCleared'));
});
elements.siteOnly.addEventListener('change', render);

// ---------------------------------------------------------------- files
function exportFile(rules, name) {
  const text = JSON.stringify(exportRequestRules(rules), null, 2);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = make('a', null, 'request-rules-download-link');
  anchor.href = url;
  anchor.download = `${String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'request-rules'}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
elements.exportButton.addEventListener('click', () => { if (state.data.rules.length) exportFile(state.data.rules, 'request-rules'); });
elements.importButton.addEventListener('click', () => elements.importFile.click());
elements.importFile.addEventListener('change', async () => {
  const file = elements.importFile.files && elements.importFile.files[0];
  elements.importFile.value = '';
  if (!file) return;
  let parsed = null;
  try { parsed = JSON.parse(await file.text()); } catch {}
  const added = parsed ? await importRequestRules(parsed) : [];
  if (!added.length) { say(translate('requestRulesImportFailed')); return; }
  elements.search.value = '';
  elements.siteOnly.checked = false;
  state.focused = added[0].id;
  say(translate('requestRulesImported', { count: added.length }));
  setTimeout(() => focusRow(added[0].id));
});

// ---------------------------------------------------------------- keys
elements.list.addEventListener('keydown', (event) => {
  const item = event.target.closest && event.target.closest('.row');
  if (!item || event.target !== item) return;
  const rows = [...elements.list.querySelectorAll('.row')];
  const index = rows.indexOf(item);
  const rule = state.data.rules.find((other) => other.id === item.dataset.id);
  if (!rule) return;
  const go = (to) => { event.preventDefault(); const target = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (target) focusRow(target.dataset.id); };
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.altKey) { event.preventDefault(); move(rule, event.key === 'ArrowUp' ? -1 : 1); }
  else if (event.key === 'ArrowDown') go(index + 1);
  else if (event.key === 'ArrowUp') go(index - 1);
  else if (event.key === 'Home') go(0);
  else if (event.key === 'End') go(rows.length - 1);
  else if (event.key === ' ') { event.preventDefault(); toggleRule(rule.id, !rule.enabled); }
  else if (event.key === 'Enter') { event.preventDefault(); openEditor(rule); }
  else if (event.key === 'Delete') { event.preventDefault(); remove(rule.id); }
});
elements.search.addEventListener('input', render);
elements.search.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') { const first = elements.list.querySelector('.row'); if (first) { event.preventDefault(); focusRow(first.dataset.id); } }
  if (event.key === 'Escape' && elements.search.value) { event.preventDefault(); elements.search.value = ''; render(); }
});

// A group of buttons of which one is chosen (role radio), gone through with the arrow keys, as one stop for Tab.
function segmented(container, testid, options, onChange) {
  let value = options[0] && options[0].value;
  const buttons = options.map((option) => {
    const button = make('button', 'segment', `${testid}-${option.value}`);
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.dataset.value = option.value;
    if (option.icon) button.append(svg(option.icon, 14));
    button.append(make('span', null, `${testid}-text`, option.label));
    if (option.title) button.title = option.title;
    button.addEventListener('click', () => { control.set(option.value); onChange(option.value); });
    return button;
  });
  container.replaceChildren(...buttons);
  const control = {
    get value() { return value; },
    set(next) {
      value = next;
      for (const button of buttons) button.setAttribute('aria-checked', String(button.dataset.value === next));
      arrowKeys.refresh(container);
    },
  };
  control.set(value);
  arrowKeys.rovingFocus(container, { orientation: 'both', wrap: true, select: true, current: (all) => all.find((button) => button.getAttribute('aria-checked') === 'true') });
  return control;
}
// Buttons that are each on or off (aria-pressed), gone through with ← →, as one stop for Tab.
function chips(container, testid, options) {
  const buttons = options.map((option) => {
    const button = make('button', 'chip', testid, option.label);
    button.type = 'button';
    button.dataset.value = option.value;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
    return button;
  });
  container.replaceChildren(...buttons);
  arrowKeys.rovingFocus(container, { keyOf: (button) => button.dataset.value });
  return {
    get value() { return buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.dataset.value); },
    set(values) { for (const button of buttons) button.setAttribute('aria-pressed', String(values.includes(button.dataset.value))); },
  };
}

// ---------------------------------------------------------------- the dialog
let editing = null, returnFocus = null;
const actionControl = segmented(elements.ruleActions, 'request-rules-action', Object.keys(ACTION_LABELS).map((value) => ({ value, label: translate(ACTION_LABELS[value]), icon: ACTION_ICONS[value] })), () => showAction());
const matchControl = segmented(elements.matchKinds, 'request-rules-match', Object.keys(MATCH_LABELS).map((value) => ({ value, label: translate(MATCH_LABELS[value]) })), () => showMatch());
const typeControl = chips(elements.ruleTypes, 'request-rules-type', REQUEST_TYPE_IDS.map((value) => ({ value, label: translate(TYPE_LABELS[value]) })));
const methodControl = chips(elements.ruleMethods, 'request-rules-method', REQUEST_METHODS.map((value) => ({ value, label: value.toUpperCase() })));
let scopeControl = null;
elements.mockTypes.replaceChildren(...MOCK_TYPES.map((type) => { const option = make('option', null, 'request-rules-mock-type-option'); option.value = type; return option; }));
elements.headerNames.replaceChildren(...HEADER_NAMES.map((name) => { const option = make('option', null, 'request-rules-header-name-option'); option.value = name; return option; }));
elements.headerPresets.replaceChildren(make('span', 'presets-label', 'request-rules-presets-label', translate('requestRulesPresets')), ...Object.keys(PRESET_LABELS).map((preset) => {
  const button = make('button', 'chip preset', 'request-rules-header-preset', translate(PRESET_LABELS[preset]));
  button.type = 'button';
  button.dataset.preset = preset;
  button.addEventListener('click', () => addPreset(preset));
  return button;
}));
arrowKeys.rovingFocus(elements.headerPresets, { items: 'button' });

function showAction() {
  const action = actionControl.value;
  elements.actionHint.textContent = translate(ACTION_HINT_LABELS[action]);
  elements.redirectBox.hidden = action !== 'redirect';
  elements.mockBox.hidden = action !== 'mock';
  elements.headersBox.hidden = action !== 'headers';
  elements.allowNote.hidden = action !== 'allow';
  elements.editor.dataset.action = action;
  if (action === 'headers' && !elements.headerRows.children.length) addHeaderRow({ target: 'response', operation: 'set', header: '', value: '' }, false);
}
function showMatch() {
  const regex = matchControl.value === 'regex';
  elements.filterLabel.textContent = translate(regex ? 'requestRulesRegexLabel' : 'requestRulesFilterLabel');
  elements.ruleFilter.placeholder = regex ? '^https://cdn\\.example\\.com/app\\.(\\w+)\\.js$' : '||ads.example.com^';
  const items = regex
    ? [['^…$', translate('requestRulesHelpRegex')], ['(…)', translate('requestRulesHelpGroups')], ['\\.', translate('requestRulesHelpEscape')], ['RE2', translate('requestRulesHelpRe2')]]
    : [['*', translate('requestRulesHelpStar')], ['|', translate('requestRulesHelpPipe')], ['||', translate('requestRulesHelpDoublePipe')], ['^', translate('requestRulesHelpCaret')], ['||example.com/api/*', translate('requestRulesHelpExample')]];
  const help = make('dl', 'help-list', 'request-rules-filter-help-list');
  for (const [code, text] of items) help.append(ltr('help-code', 'request-rules-help-code', code), make('dd', null, 'request-rules-help-text', text));
  elements.filterHelp.replaceChildren(help);
  elements.redirectBox.querySelector('#redirect-hint').textContent = translate(regex ? 'requestRulesRedirectHintRegex' : 'requestRulesRedirectHint');
}
elements.filterHelpButton.addEventListener('click', () => {
  elements.filterHelp.hidden = !elements.filterHelp.hidden;
  elements.filterHelpButton.setAttribute('aria-expanded', String(!elements.filterHelp.hidden));
});

function addHeaderRow(header, focus = true) {
  const line = make('div', 'header-row', 'request-rules-header-row');
  const select = (testid, values, labels, current) => {
    const element = make('select', 'header-select', testid);
    for (const value of values) { const option = make('option', null, `${testid}-option`, translate(labels[value])); option.value = value; element.append(option); }
    element.value = current;
    return element;
  };
  const target = select('request-rules-header-target', HEADER_TARGETS, TARGET_LABELS, header.target);
  target.setAttribute('aria-label', translate('requestRulesHeaderTarget'));
  const operation = select('request-rules-header-operation', HEADER_OPERATIONS, OPERATION_LABELS, header.operation);
  operation.setAttribute('aria-label', translate('requestRulesHeaderOperation'));
  const name = make('input', 'code header-name', 'request-rules-header-name');
  Object.assign(name, { type: 'text', value: header.header, spellcheck: false, autocomplete: 'off', dir: 'ltr', placeholder: 'Access-Control-Allow-Origin' });
  name.setAttribute('list', 'header-names');
  name.setAttribute('aria-label', translate('requestRulesHeaderName'));
  const value = make('input', 'code header-value', 'request-rules-header-value');
  Object.assign(value, { type: 'text', value: header.value, spellcheck: false, autocomplete: 'off', dir: 'ltr', placeholder: translate('requestRulesHeaderValue') });
  value.setAttribute('aria-label', translate('requestRulesHeaderValue'));
  const showValue = () => { value.disabled = operation.value === 'remove'; line.classList.toggle('removes', value.disabled); };
  operation.addEventListener('change', showValue);
  showValue();
  const removeButton = iconButton('request-rules-header-remove', 'close', translate('requestRulesHeaderDelete'), () => {
    const next = line.nextElementSibling || line.previousElementSibling;
    line.remove();
    (next ? next.querySelector('input') : elements.addHeader).focus();
  });
  line.append(target, operation, name, value, removeButton);
  elements.headerRows.append(line);
  if (focus) name.focus();
}
function readHeaders() {
  return [...elements.headerRows.querySelectorAll('.header-row')].map((line) => ({
    target: line.querySelector('[data-testid="request-rules-header-target"]').value,
    operation: line.querySelector('[data-testid="request-rules-header-operation"]').value,
    header: line.querySelector('[data-testid="request-rules-header-name"]').value.trim(),
    value: line.querySelector('[data-testid="request-rules-header-value"]').value,
  })).filter((header) => header.header || header.value);
}
function addPreset(preset) {
  const have = readHeaders();
  for (const line of [...elements.headerRows.querySelectorAll('.header-row')]) if (!line.querySelector('[data-testid="request-rules-header-name"]').value.trim()) line.remove();
  for (const header of HEADER_PRESETS[preset]) {
    if (!have.some((other) => other.target === header.target && other.header.toLowerCase() === header.header.toLowerCase())) addHeaderRow(header, false);
  }
  const last = elements.headerRows.lastElementChild;
  if (last) last.querySelector(preset === 'cookie' || preset === 'authorization' ? '[data-testid="request-rules-header-value"]' : 'input').focus();
}
elements.addHeader.addEventListener('click', () => addHeaderRow({ target: 'response', operation: 'set', header: '', value: '' }));
elements.localhostExample.addEventListener('click', () => {
  matchControl.set('filter');
  showMatch();
  elements.ruleFilter.value = '||cdn.example.com/app.*.js';
  elements.ruleRedirect.value = 'http://localhost:5173/app.js';
  typeControl.set(['script']);
  if (!elements.ruleName.value.trim()) elements.ruleName.value = translate('requestRulesLocalhostName');
  elements.ruleFilter.focus();
  elements.ruleFilter.select();
});

function scopeOptions(rule) {
  const options = [{ value: 'everywhere', label: translate('requestRulesScopeEverywhere') }];
  const tabId = Number.isInteger(rule.tabId) ? rule.tabId : state.tab ? state.tab.id : null;
  if (Number.isInteger(tabId)) options.push({ value: String(tabId), label: translate(state.tab && tabId === state.tab.id ? 'requestRulesScopeThisTab' : 'requestRulesScopeItsTab') });
  return options;
}
/** Open the dialog for a rule (a draft without an id: a new one). */
function openEditor(rule) {
  editing = rule && rule.id ? rule : null;
  const draft = { action: 'block', match: 'filter', filter: '', types: [], methods: [], domains: [], tabId: null, redirect: '', mockType: 'application/json', mockBody: '', headers: [], enabled: true, name: '', ...(rule || {}) };
  returnFocus = document.activeElement;
  elements.editorTitle.textContent = translate(editing ? 'requestRulesEditTitle' : 'requestRulesNewTitle');
  elements.ruleName.value = draft.name;
  elements.ruleFilter.value = draft.filter;
  elements.ruleDomains.value = draft.domains.join(', ');
  elements.ruleRedirect.value = draft.redirect;
  elements.ruleMockType.value = draft.mockType;
  elements.ruleMockBody.value = draft.mockBody;
  elements.ruleEnabled.checked = draft.enabled !== false;
  actionControl.set(draft.action);
  matchControl.set(draft.match);
  typeControl.set(draft.types);
  methodControl.set(draft.methods);
  scopeControl = segmented(elements.ruleScope, 'request-rules-scope', scopeOptions(draft), () => {});
  scopeControl.set(Number.isInteger(draft.tabId) ? String(draft.tabId) : 'everywhere');
  elements.headerRows.replaceChildren();
  for (const header of draft.headers) addHeaderRow(header, false);
  elements.filterHelp.hidden = true;
  elements.filterHelpButton.setAttribute('aria-expanded', 'false');
  showProblems([]);
  showMatch();
  showAction();
  if (typeof elements.editor.showModal === 'function') elements.editor.showModal(); else elements.editor.setAttribute('open', '');
  editorDrag.apply();
  (draft.filter ? elements.ruleName : elements.ruleFilter).focus();
}
function closeEditor() {
  if (typeof elements.editor.close === 'function' && elements.editor.open) elements.editor.close(); else elements.editor.removeAttribute('open');
  editing = null;
  if (returnFocus && returnFocus.isConnected) returnFocus.focus();
}
function readRule() {
  const scope = scopeControl ? scopeControl.value : 'everywhere';
  return {
    ...(editing ? { id: editing.id } : {}),
    name: elements.ruleName.value.trim(),
    enabled: elements.ruleEnabled.checked,
    action: actionControl.value, match: matchControl.value, filter: elements.ruleFilter.value.trim(),
    types: typeControl.value, methods: methodControl.value, domains: elements.ruleDomains.value,
    tabId: scope === 'everywhere' ? null : Number(scope),
    redirect: elements.ruleRedirect.value.trim(), mockType: elements.ruleMockType.value.trim() || 'application/json', mockBody: elements.ruleMockBody.value,
    headers: readHeaders(),
  };
}
// Says next to each field what is wrong with it (in words), and what the browser said; focuses the first.
function showProblems(problems, message = '') {
  for (const id of Object.values(PROBLEM_FIELDS)) { const element = byId(id); element.hidden = true; element.textContent = ''; }
  elements.browserProblem.hidden = true;
  for (const input of elements.editor.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  let first = null;
  for (const { field, problem } of problems) {
    if (field === 'browser') {
      elements.browserProblem.textContent = translate('requestRulesBrowserRefused', { message: message || '?' });
      elements.browserProblem.hidden = false;
      first = first || elements.ruleFilter;
      continue;
    }
    const label = PROBLEM_LABELS[`${field}:${problem}`];
    const element = byId(PROBLEM_FIELDS[field]);
    if (!label || !element || !element.hidden) continue;
    element.textContent = translate(label);
    element.hidden = false;
    const input = { filter: elements.ruleFilter, redirect: elements.ruleRedirect, mock: elements.ruleMockBody, domains: elements.ruleDomains, headers: elements.headerRows.querySelector('input') || elements.addHeader }[field];
    if (input && input.tagName === 'INPUT') input.setAttribute('aria-invalid', 'true');
    first = first || input;
  }
  if (first) first.focus();
}
let saving = false;
elements.editorForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving) return;
  const rule = readRule();
  const local = ruleProblems(rule);
  if (local.length) { showProblems(local); return; }
  saving = true;
  try {
    const answer = await ask('validate', { rule });
    if (answer && answer.problems && answer.problems.length) { showProblems(answer.problems, answer.message); return; }
    const saved = await saveRequestRule(rule);
    if (!saved) { say(translate('requestRulesFull', { max: LIMITS.REQUEST_RULES_MAX })); return; }
    state.focused = saved.id;
    closeEditor();
    say(translate(rule.id ? 'requestRulesSaved' : 'requestRulesAdded', { name: saved.name }));
    setTimeout(() => focusRow(saved.id));
  } finally { saving = false; }
});
for (const input of [elements.ruleFilter, elements.ruleRedirect, elements.ruleMockBody, elements.ruleDomains]) input.addEventListener('input', () => {
  input.removeAttribute('aria-invalid');
  const problem = input.getAttribute('aria-describedby') && byId(input.getAttribute('aria-describedby').split(' ')[0]);
  if (problem) problem.hidden = true;
});
elements.editorCancel.addEventListener('click', closeEditor);
elements.editorClose.addEventListener('click', closeEditor);
elements.editor.addEventListener('cancel', (event) => { event.preventDefault(); closeEditor(); });
elements.editor.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeEditor(); } });
elements.newButton.addEventListener('click', () => openEditor(null));

/** A new rule that blocks one address (its host and path, with any query: `^` a separator or the end), of the kind given, in
 * the tab the page is for. */
function blockDraft(url, type = '') {
  let address;
  try { address = new URL(url); } catch { return null; }
  const file = decodeURIComponent(address.pathname.split('/').filter(Boolean).pop() || '') || address.hostname;
  return {
    name: translate('requestRulesBlockName', { file: file.slice(0, 60) }), action: 'block', match: 'filter',
    filter: `||${address.host}${address.pathname}^`,
    types: REQUEST_TYPE_IDS.includes(type) ? [type] : [], tabId: state.tab ? state.tab.id : null,
  };
}

// ---------------------------------------------------------------- Test a URL
for (const [select, values, label] of [[elements.testType, REQUEST_TYPE_IDS, (value) => translate(TYPE_LABELS[value])], [elements.testMethod, REQUEST_METHODS, (value) => value.toUpperCase()]]) {
  select.replaceChildren(...values.map((value) => { const option = make('option', null, `${select.dataset.testid}-option`, label(value)); option.value = value; return option; }));
}
elements.testType.value = 'script';
// A request as the browser's rules see it.
function dnrRequest(request) {
  return { url: request.url, type: REQUEST_TYPES[request.type] ? REQUEST_TYPES[request.type][0] : 'other', method: request.method || 'get', initiator: request.initiator || '', tabId: request.tabId };
}
const registeredEntries = () => { const plan = dnrPlan(state.data); return [...plan.dynamic, ...plan.session].filter((entry) => !state.errors[entry.rule.id]); };
function outcomeOf(request) {
  return requestOutcome(registeredEntries(), dnrRequest(request));
}
function renderTest() {
  const result = elements.testResult;
  const url = elements.testUrl.value.trim();
  result.replaceChildren();
  result.className = 'test-result';
  if (!url) { result.append(make('span', 'test-hint', 'request-rules-test-hint', translate('requestRulesTestHint'))); return; }
  try { new URL(url); } catch { result.classList.add('warning'); result.append(make('span', null, 'request-rules-test-invalid', translate('requestRulesTestInvalid'))); return; }
  if (state.data.paused) { result.classList.add('warning'); result.append(make('span', null, 'request-rules-test-paused', translate('requestRulesTestPaused'))); return; }
  const from = elements.testFrom.value.trim() || (state.tab ? state.tab.url : '');
  const { winner, target, headers } = outcomeOf({ url, type: elements.testType.value, method: elements.testMethod.value, initiator: from, tabId: state.tab ? state.tab.id : undefined });
  const line = (testid, text, action) => {
    const element = make('div', `test-line ${action || ''}`, testid);
    if (action) element.append(svg(ACTION_ICONS[action], 14));
    element.append(make('span', null, `${testid}-text`, text));
    result.append(element);
    return element;
  };
  if (!winner && !headers.length) { result.classList.add('none'); line('request-rules-test-none', translate('requestRulesTestNone')); return; }
  if (winner) {
    const { rule } = winner;
    if (rule.action === 'block') line('request-rules-test-outcome', translate('requestRulesTestBlocked', { name: rule.name }), 'block');
    else if (rule.action === 'allow') line('request-rules-test-outcome', translate('requestRulesTestAllowed', { name: rule.name }), 'allow');
    else if (rule.action === 'mock') line('request-rules-test-outcome', translate('requestRulesTestMocked', { name: rule.name, type: rule.mockType }), 'mock');
    else line('request-rules-test-outcome', translate('requestRulesTestRedirected', { name: rule.name }), 'redirect').append(ltr('test-target', 'request-rules-test-target', target));
    result.classList.add(rule.action);
  }
  if (headers.length) line('request-rules-test-headers', translate('requestRulesTestHeaders', { count: headers.length, names: listOf(headers.map((entry) => entry.rule.name)) }), 'headers');
}
for (const input of [elements.testUrl, elements.testFrom]) input.addEventListener('input', renderTest);
for (const select of [elements.testType, elements.testMethod]) select.addEventListener('change', renderTest);

// ---------------------------------------------------------------- the tab: throttling and its recent requests
const throttledNow = () => (state.tab ? state.throttled[state.tab.id] || null : null);
const presetName = (settings) => translate(THROTTLE_PRESET_LABELS[settings.preset] || 'throttleCustom');
const presetControl = segmented(elements.throttlePresets, 'request-rules-throttle-preset', THROTTLE_PRESET_IDS.map((value) => {
  const preset = THROTTLE_PRESETS[value];
  return { value, label: translate(THROTTLE_PRESET_LABELS[value]), title: preset && !preset.offline ? translate('throttlePresetDetail', { latency: preset.latency, download: preset.download, upload: preset.upload }) : '' };
}), (value) => { state.throttleTouched = true; state.throttleDraft = cleanThrottle({ ...readThrottle(), preset: value }); fillThrottle(); });
elements.throttleCpu.replaceChildren(...CPU_RATES.map((rate) => {
  const option = make('option', null, 'request-rules-throttle-cpu-option', rate === 1 ? translate('throttleCpuNone') : translate('throttleCpuRate', { rate }));
  option.value = String(rate);
  return option;
}));
function readThrottle() {
  return {
    preset: presetControl.value, latency: elements.throttleLatency.value, download: elements.throttleDownload.value, upload: elements.throttleUpload.value,
    cache: elements.throttleCache.checked, cpu: Number(elements.throttleCpu.value),
  };
}
function fillThrottle() {
  const settings = state.throttleDraft;
  presetControl.set(settings.preset);
  elements.throttleCustom.hidden = settings.preset !== 'custom';
  elements.throttleLatency.value = String(settings.latency);
  elements.throttleDownload.value = String(settings.download);
  elements.throttleUpload.value = String(settings.upload);
  elements.throttleCache.checked = settings.cache;
  elements.throttleCpu.value = String(settings.cpu);
}
for (const input of [elements.throttleLatency, elements.throttleDownload, elements.throttleUpload, elements.throttleCache, elements.throttleCpu]) input.addEventListener('change', () => { state.throttleTouched = true; });
function renderThrottle() {
  if (!state.tab) return;
  const now = throttledNow();
  elements.throttleUnavailable.hidden = state.available;
  elements.throttleForm.hidden = !state.available;
  if (!state.available) { elements.throttleUnavailable.textContent = translate('throttleFirefox'); return; }
  if (now && !state.throttleTouched) { state.throttleDraft = cleanThrottle(now); fillThrottle(); }
  elements.throttleCard.classList.toggle('on', !!now);
  elements.throttleState.hidden = !now;
  elements.throttleState.textContent = now ? translate('throttleOnTitle', { preset: presetName(now) }) : '';
  elements.throttleStart.textContent = translate(now ? 'throttleApply' : 'throttleStart');
  elements.throttleStop.hidden = !now;
}
elements.throttleStart.addEventListener('click', async () => {
  if (!state.tab) return;
  // Asked for straight from the click (the browser wants that); answered at once once given.
  const granted = await chrome.permissions.request({ permissions: ['debugger'] }).catch(() => false);
  if (!granted) { say(translate('throttlePermission')); return; }
  const settings = cleanThrottle(readThrottle());
  const answer = await ask('throttle', { tabId: state.tab.id, settings });
  const problem = answer && !answer.ok && THROTTLE_PROBLEM_LABELS[answer.reason];
  if (answer && answer.ok) {
    state.throttleTouched = false;
    state.throttled = { ...state.throttled, [state.tab.id]: { ...answer.settings, since: Date.now() } };
    say(translate('throttleStarted', { preset: presetName(answer.settings) }));
  } else say(problem ? translate(problem, { message: answer.message || '' }) : translate('actionFailed'));
  render();
});
async function stopThrottling(tabId) {
  await ask('unthrottle', { tabId });
  const { [tabId]: gone, ...rest } = state.throttled;
  state.throttled = rest;
  say(translate('throttleStopped'));
  render();
}
elements.throttleStop.addEventListener('click', async () => {
  if (!state.tab) return;
  await stopThrottling(state.tab.id);
  elements.throttleStart.focus();
});
// Throttled tabs other than this page's, each with a button that stops it.
async function renderThrottled() {
  const ids = Object.keys(state.throttled).map(Number).filter((id) => !state.tab || id !== state.tab.id);
  elements.throttledPanel.hidden = !ids.length || !state.available;
  if (elements.throttledPanel.hidden) { elements.throttledList.replaceChildren(); return; }
  const tabs = await Promise.all(ids.map((id) => chrome.tabs.get(id).catch(() => null)));
  elements.throttledList.replaceChildren(...ids.map((id, index) => {
    const tab = tabs[index];
    const item = make('li', 'throttled-item', 'request-rules-throttled-item');
    const title = make('span', 'throttled-title', 'request-rules-throttled-title', (tab && (tab.title || tab.url)) || translate('requestRulesClosedTab'));
    title.dir = 'auto';
    const preset = make('span', 'badge throttle', 'request-rules-throttled-preset', presetName(state.throttled[id]));
    const stop = make('button', 'tool wide', 'request-rules-throttled-stop', translate('throttleStop'));
    stop.type = 'button';
    stop.addEventListener('click', () => stopThrottling(id));
    item.append(title, preset, stop);
    return item;
  }));
}

// The tab's requests the page itself knows of (its performance entries), newest first.
function pageRequests() {
  const entries = performance.getEntriesByType('resource').map((entry) => [entry.name, entry.initiatorType]);
  return [location.href, entries];
}
async function loadRecent() {
  if (!state.tab) return;
  const results = await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, func: pageRequests }).catch(() => null);
  const result = results && results[0] && results[0].result;
  const seen = new Set(), recent = [];
  if (result) {
    const [page, entries] = result;
    for (const [url, initiator] of entries.slice().reverse()) {
      if (seen.has(url) || !/^(https?|wss?):/i.test(url) || recent.length >= RECENT_MAX) continue;
      seen.add(url);
      const font = /\.(woff2?|ttf|otf|eot)(\?|$)/i.test(url);
      recent.push({ url, type: font ? 'font' : initiator === 'css' ? 'image' : INITIATOR_TYPES[initiator] || 'other', initiator: page, tabId: state.tab.id });
    }
  }
  state.recent = recent;
  elements.recentEmpty.textContent = translate(result ? 'requestRulesRecentNone' : 'requestRulesRecentUnavailable');
  render();
}
function renderRecent() {
  if (!state.tab) return;
  const words = elements.recentFilter.value.trim().toLowerCase();
  const shown = state.recent.filter((request) => !words || request.url.toLowerCase().includes(words));
  elements.recentEmpty.hidden = shown.length > 0;
  if (!shown.length && state.recent.length) elements.recentEmpty.textContent = translate('requestRulesNoMatches');
  const focused = document.activeElement && elements.recentList.contains(document.activeElement) ? document.activeElement.closest('li')?.dataset.url : '';
  elements.recentList.replaceChildren(...shown.map((request, index) => {
    const item = make('li', 'recent-item', 'request-rules-recent-item');
    item.dataset.url = request.url;
    const kind = make('span', 'recent-kind', 'request-rules-recent-kind', translate(TYPE_LABELS[request.type]));
    let address;
    try { address = new URL(request.url); } catch { address = null; }
    const url = make('span', 'recent-url', 'request-rules-recent-url');
    url.dir = 'ltr';
    url.title = request.url;
    url.append(make('span', 'recent-host', 'request-rules-recent-host', address ? address.host : ''), make('span', 'recent-path', 'request-rules-recent-path', address ? address.pathname + address.search : request.url));
    const { winner } = outcomeOf(request);
    item.append(kind, url);
    if (winner) {
      const badge = make('span', `badge action ${winner.rule.action}`, 'request-rules-recent-rule', winner.rule.name);
      badge.title = translate(ACTION_LABELS[winner.rule.action]);
      item.append(badge);
    }
    const block = make('button', 'tool small block-button', 'request-rules-recent-block');
    block.type = 'button';
    block.append(svg(ICONS.block, 13), make('span', null, 'request-rules-recent-block-text', translate('requestRulesBlockRequest')));
    block.setAttribute('aria-label', `${translate('requestRulesBlockRequest')} ${request.url}`);
    block.tabIndex = (focused ? request.url === focused : index === 0) ? 0 : -1;
    block.addEventListener('click', () => openEditor(blockDraft(request.url, request.type)));
    item.append(block);
    return item;
  }));
  if (focused) elements.recentList.querySelector(`li[data-url="${CSS.escape(focused)}"] button`)?.focus();
}
elements.recentList.addEventListener('keydown', (event) => {
  const buttons = [...elements.recentList.querySelectorAll('button')];
  const at = buttons.indexOf(document.activeElement);
  if (at < 0) return;
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  const target = buttons[Math.max(0, Math.min(buttons.length - 1, to))];
  for (const button of buttons) button.tabIndex = button === target ? 0 : -1;
  target.focus();
});
elements.recentFilter.addEventListener('input', renderRecent);
elements.recentFilter.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') { const first = elements.recentList.querySelector('button'); if (first) { event.preventDefault(); first.focus(); } }
  if (event.key === 'Escape' && elements.recentFilter.value) { event.preventDefault(); elements.recentFilter.value = ''; renderRecent(); }
});
elements.recentRefresh.addEventListener('click', loadRecent);

async function openTab() {
  const tabId = Number(parameters.get('tab'));
  const tab = Number.isInteger(tabId) && tabId >= 0 ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab || !/^https?:/i.test(tab.url || '')) return;
  state.tab = tab;
  elements.tabPanel.hidden = false;
  elements.tabTitle.textContent = tab.title || hostOf(tab.url);
  elements.tabTitle.dir = 'auto';
  elements.tabUrl.textContent = tab.url;
  if (tab.favIconUrl && /^(https?|data):/i.test(tab.favIconUrl)) { elements.tabIcon.src = tab.favIconUrl; elements.tabIcon.hidden = false; }
  elements.siteOnlyLabel.hidden = false;
  elements.siteOnlyText.textContent = translate('requestRulesSiteOnly', { host: hostOf(tab.url) });
  elements.siteOnly.checked = true;
  elements.testFrom.placeholder = new URL(tab.url).origin;
  await loadRecent();
}

// ---------------------------------------------------------------- the note
function say(message, undo) {
  clearTimeout(toastTimer);
  elements.toastText.textContent = message;
  undoAction = undo || null;
  elements.toastUndo.hidden = !undo;
  elements.toast.classList.add('shown');
  toastTimer = setTimeout(hideToast, undo ? UNDO_MILLISECONDS : TOAST_MILLISECONDS);
}
function hideToast() {
  clearTimeout(toastTimer);
  elements.toast.classList.remove('shown');
  undoAction = null;
  elements.toastUndo.hidden = true;
}
elements.toastUndo.addEventListener('click', () => { const action = undoAction; hideToast(); if (action) action(); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.REQUEST_RULES]) load();
  else if (area === 'session' && changes[KEY.REQUEST_RULE_HITS]) { state.hits = changes[KEY.REQUEST_RULE_HITS].newValue || {}; if (!state.dragged) render(); }
  else if (area === 'session' && changes[KEY.REQUEST_RULE_ERRORS]) { state.errors = changes[KEY.REQUEST_RULE_ERRORS].newValue || {}; render(); }
  else if (area === 'session' && changes[KEY.THROTTLING]) { state.throttled = changes[KEY.THROTTLING].newValue || {}; render(); }
  else if (area === 'local' && changes.prefs && changes.prefs.newValue) { applyAccent(changes.prefs.newValue.accent); applyTheme(changes.prefs.newValue.theme); }
});
chrome.permissions.onAdded?.addListener(loadStatus);
chrome.permissions.onRemoved?.addListener(loadStatus);

fillThrottle();
state.data = await getRequestRules().catch(() => ({ paused: false, rules: [] }));
await openTab();
if (state.tab && !state.data.rules.some(concernsTab)) elements.siteOnly.checked = false;
await loadStatus();
const blocked = parameters.get('block');
const draft = blocked ? blockDraft(blocked, '') : null;
if (draft) openEditor(draft);
else if (elements.list.querySelector('.row')) elements.search.focus();
else elements.newButton.focus();
