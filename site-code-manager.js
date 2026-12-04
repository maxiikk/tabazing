// The Site CSS & JS manager (markup/site-code-manager.html): every rule (utils/site-code.js), grouped by the site it is for,
// searched, turned on and off, put in order (dragged, or moved up and down: the order rules are put in pages), duplicated,
// exported to a file and imported from one (turned off: its code runs only once it is turned on here), deleted (with Undo),
// and opened in the editor on one of its pages (the background opens the page and the page tool there). Its #setup part
// allows scripts: the optional "userScripts" permission, asked for from a click here, and in Chrome its "Allow User Scripts"
// switch, on the extension's details page.
// Keys: ↑ / ↓ / Home / End go through the rules, Alt+↑ / Alt+↓ move one, Space turns it on or off, Enter edits it, Delete
// deletes it.
import { KEY, MESSAGE } from './utils/constants.js';
import { loadLang, localizePage } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { extensionDetailsUrl } from './utils/browser.js';
import { getSiteCode, setRuleEnabled, removeRule, restoreRule, duplicateRule, moveRule, exportRule, importRule, siteLabel, openableUrl, hasCss, hasJs } from './utils/site-code.js';

const TOAST_MILLISECONDS = 2600;
const UNDO_MILLISECONDS = 6000;
const SETUP_POLL_MILLISECONDS = 1500;
const ICONS = {
  grip: '<circle cx="6" cy="4" r="1"/><circle cx="10" cy="4" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="12" r="1"/><circle cx="10" cy="12" r="1"/>',
  edit: '<path d="M10.8 2.8l2.4 2.4-7.6 7.6-3 .6.6-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  up: '<path d="M4 9.8 8 5.8l4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  down: '<path d="M4 6.2l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5V3.8a1.3 1.3 0 0 0-1.3-1.3H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  export: '<path d="M8 10.5v-8M4.8 5.7 8 2.5l3.2 3.2M3 12.5v1h10v-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  remove: '<path d="M2.8 4.5h10.4M6.3 4.5V3h3.4v1.5M4.2 4.5l.6 8.4a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  error: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.9v3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11" r=".7" fill="currentColor"/>',
  site: '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2 8h12M8 2c1.8 1.8 2.6 3.8 2.6 6S9.8 12.2 8 14M8 2C6.2 3.8 5.4 5.8 5.4 8s.8 4.2 2.6 6" fill="none" stroke="currentColor" stroke-width="1.3"/>',
};

const byId = (id) => document.getElementById(id);
const list = byId('list'), search = byId('search'), empty = byId('empty'), emptyText = byId('empty-text'), count = byId('count');
const setup = byId('setup'), setupTitle = byId('setup-title'), setupText = byId('setup-text'), allowButton = byId('allow'), detailsButton = byId('details'), ready = byId('ready');
const toast = byId('toast'), toastText = byId('toast-text'), toastUndo = byId('toast-undo');
const importButton = byId('import'), importFile = byId('import-file');

function make(tag, className, testid, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.dataset.testid = testid;
  if (text != null) element.textContent = text;
  return element;
}
function svg(name, size = 15) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  element.setAttribute('viewBox', '0 0 16 16');
  element.setAttribute('width', String(size));
  element.setAttribute('height', String(size));
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = ICONS[name];
  return element;
}
function iconButton(testid, icon, label, action) {
  const button = make('button', 'tool small', testid);
  button.type = 'button';
  button.append(svg(icon, 14));
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', (event) => { event.stopPropagation(); action(); });
  return button;
}

const state = { rules: [], errors: {}, status: { permission: false, usable: false, needsSwitch: false, canRunNow: false }, focused: '', dragged: '' };
let toastTimer = 0, undoAction = null, pollTimer = 0;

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

const ask = (action, payload = {}) => chrome.runtime.sendMessage({ type: MESSAGE.SITE_CODE, action, ...payload }).catch(() => null);

// ---------------------------------------------------------------- the rules
async function load() {
  const [data, answer] = await Promise.all([getSiteCode().catch(() => ({ rules: [] })), ask('status')]);
  state.rules = data.rules;
  if (answer && answer.status) state.status = answer.status;
  if (answer && answer.errors) state.errors = answer.errors;
  render();
}
// Where a rule applies, on one line: its kind of address in the page's language, then the address itself, left to right.
function whereParts(rule, line) {
  if (rule.scope !== 'site') line.append(make('span', 'row-where-scope', 'site-code-manager-row-where-scope', `${translate('siteCodeScope', { scope: rule.scope })} · `));
  const target = make('bdi', 'row-where-target', 'site-code-manager-row-where-target', rule.target);
  target.dir = 'ltr';
  line.append(target);
}
function shownRules() {
  const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return state.rules;
  return state.rules.filter((rule) => {
    const text = [rule.name, rule.target, siteLabel(rule), rule.css, rule.js].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
// The rules in groups, a group per site, in the order its first rule comes (the rules in each in their order).
function groups(rules) {
  const map = new Map();
  for (const rule of rules) {
    const key = siteLabel(rule);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(rule);
  }
  return [...map.entries()].map(([key, items]) => ({ key, rules: items }));
}
const sameGroup = (rule) => state.rules.filter((other) => siteLabel(other) === siteLabel(rule));

function render() {
  const focusWasInside = list.contains(document.activeElement);
  const rules = shownRules();
  count.textContent = state.rules.length ? translate('siteCodeRuleCount', { count: state.rules.length }) : '';
  list.replaceChildren();
  for (const group of groups(rules)) {
    const section = make('section', 'group', 'site-code-manager-group');
    section.setAttribute('role', 'presentation');
    const head = make('h2', 'group-head', 'site-code-manager-group-head');
    head.append(svg('site', 14), make('span', 'group-name', 'site-code-manager-group-name', group.key || translate('siteCodeEverySite')));
    if (group.key) head.querySelector('.group-name').dir = 'ltr';
    section.append(head);
    for (const rule of group.rules) section.append(row(rule));
    list.append(section);
  }
  empty.hidden = rules.length > 0;
  emptyText.textContent = state.rules.length ? translate('siteCodeNoMatches') : translate('siteCodeManagerEmpty');
  renderSetup();
  const rows = [...list.querySelectorAll('.row')];
  if (!rows.length) return;
  const current = rows.find((element) => element.dataset.id === state.focused) || rows[0];
  for (const element of rows) element.tabIndex = element === current ? 0 : -1;
  if (focusWasInside) current.focus({ preventScroll: true });
}
function row(rule) {
  const item = make('div', 'row', 'site-code-manager-row');
  item.setAttribute('role', 'listitem');
  item.dataset.id = rule.id;
  item.classList.toggle('off', !rule.enabled);
  item.draggable = true;
  item.setAttribute('aria-label', rule.name);
  const grip = make('span', 'grip', 'site-code-manager-grip');
  grip.append(svg('grip', 14));
  grip.title = translate('siteCodeDragHint');
  const toggle = make('input', 'switch', 'site-code-manager-toggle');
  toggle.type = 'checkbox';
  toggle.checked = rule.enabled;
  toggle.tabIndex = -1;
  toggle.setAttribute('aria-label', translate('siteCodeToggleRule', { name: rule.name }));
  toggle.addEventListener('click', (event) => event.stopPropagation());
  toggle.addEventListener('change', () => toggleRule(rule.id, toggle.checked));
  const main = make('div', 'row-main', 'site-code-manager-row-main');
  const name = make('div', 'row-name', 'site-code-manager-row-name', rule.name);
  const where = make('div', 'row-where', 'site-code-manager-row-where');
  whereParts(rule, where);
  main.append(name, where);
  const badges = make('div', 'badges', 'site-code-manager-badges');
  if (hasCss(rule)) badges.append(make('span', 'badge css', 'site-code-manager-badge-css', translate('siteCodeCss')));
  if (hasJs(rule)) {
    const badge = make('span', 'badge js', 'site-code-manager-badge-js', translate('siteCodeJs'));
    if (rule.enabled && !state.status.usable) { badge.classList.add('inactive'); badge.title = translate('siteCodeScriptsInactive'); }
    badges.append(badge);
  }
  const error = state.errors[rule.id];
  if (error) badges.append(make('span', 'badge failed', 'site-code-manager-badge-failed', translate('siteCodeFailed')));
  const actions = make('div', 'actions', 'site-code-manager-actions');
  const group = sameGroup(rule);
  const place = group.findIndex((other) => other.id === rule.id);
  const editButton = iconButton('site-code-manager-edit', 'edit', translate('siteCodeEdit'), () => editRule(rule));
  editButton.disabled = !canOpen(rule);
  if (editButton.disabled) editButton.title = translate('siteCodeNothingToOpen');
  const upButton = iconButton('site-code-manager-up', 'up', translate('siteCodeMoveUp'), () => moveWithin(rule, -1));
  upButton.disabled = place <= 0;
  const downButton = iconButton('site-code-manager-down', 'down', translate('siteCodeMoveDown'), () => moveWithin(rule, 1));
  downButton.disabled = place >= group.length - 1;
  for (const button of [editButton, upButton, downButton]) button.tabIndex = -1;
  const more = [
    iconButton('site-code-manager-duplicate', 'copy', translate('siteCodeDuplicate'), () => duplicate(rule)),
    iconButton('site-code-manager-export', 'export', translate('siteCodeExport'), () => exportFile(rule)),
    iconButton('site-code-manager-delete', 'remove', translate('siteCodeDelete'), () => remove(rule.id)),
  ];
  for (const button of more) button.tabIndex = -1;
  more[2].classList.add('danger');
  actions.append(editButton, upButton, downButton, ...more);
  const line = make('div', 'row-line', 'site-code-manager-row-line');
  line.append(grip, toggle, main, badges, actions);
  item.append(line);
  if (error) {
    const failed = make('div', 'row-error', 'site-code-manager-row-error');
    failed.append(svg('error', 13), make('span', null, 'site-code-manager-row-error-text', error.line
      ? translate('siteCodeRuntimeErrorLine', { line: error.line, message: error.message })
      : translate('siteCodeRuntimeError', { message: error.message })));
    failed.dir = 'auto';
    item.append(failed);
  }
  item.addEventListener('focus', () => { state.focused = rule.id; for (const other of list.querySelectorAll('.row')) other.tabIndex = other === item ? 0 : -1; });
  item.addEventListener('dblclick', (event) => { if (!event.target.closest('button, input')) editRule(rule); });
  item.addEventListener('dragstart', (event) => {
    state.dragged = rule.id;
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', rule.name);
  });
  item.addEventListener('dragend', () => { state.dragged = ''; item.classList.remove('dragging'); clearDrop(); });
  item.addEventListener('dragover', (event) => {
    const dragged = state.rules.find((other) => other.id === state.dragged);
    if (!dragged || dragged.id === rule.id || siteLabel(dragged) !== siteLabel(rule)) return;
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
    const without = state.rules.filter((other) => other.id !== dragged);
    const index = without.findIndex((other) => other.id === rule.id) + (after ? 1 : 0);
    state.focused = dragged;
    moveRule(dragged, index).then(() => focusRow(dragged));
  });
  return item;
}
const clearDrop = () => { for (const element of list.querySelectorAll('.drop-before, .drop-after')) element.classList.remove('drop-before', 'drop-after'); };
const canOpen = (rule) => !!(rule.url || openableUrl(rule));
function focusRow(id) {
  state.focused = id;
  const element = list.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
  if (!element) return;
  for (const other of list.querySelectorAll('.row')) other.tabIndex = other === element ? 0 : -1;
  element.focus();
}

async function toggleRule(id, enabled) {
  state.focused = id;
  await setRuleEnabled(id, enabled);
}
async function moveWithin(rule, step) {
  const group = sameGroup(rule);
  const place = group.findIndex((other) => other.id === rule.id);
  const neighbour = group[place + step];
  if (!neighbour) return;
  state.focused = rule.id;
  const to = state.rules.findIndex((other) => other.id === neighbour.id);
  await moveRule(rule.id, to);
  focusRow(rule.id);
}
async function duplicate(rule) {
  const copy = await duplicateRule(rule.id, translate('siteCodeCopyName', { name: rule.name }));
  if (copy) { state.focused = copy.id; say(translate('siteCodeDuplicated', { name: copy.name })); }
}
async function remove(id) {
  const rows = [...list.querySelectorAll('.row')].map((element) => element.dataset.id);
  const at = rows.indexOf(id);
  state.focused = rows[at + 1] || rows[at - 1] || '';
  const removed = await removeRule(id);
  if (!removed) return;
  say(translate('siteCodeDeleted', { name: removed.rule.name }), async () => {
    const back = await restoreRule(removed.rule, removed.index);
    if (back) { state.focused = back.id; setTimeout(() => focusRow(back.id)); }
  });
}
async function editRule(rule) {
  if (!canOpen(rule)) { say(translate('siteCodeNothingToOpen')); return; }
  const answer = await ask('edit', { id: rule.id });
  if (!answer || !answer.ok) say(translate('siteCodeOpenFailed'));
}

// ---------------------------------------------------------------- files
function exportFile(rule) {
  const text = JSON.stringify(exportRule(rule), null, 2);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = make('a', null, 'site-code-manager-download-link');
  anchor.href = url;
  anchor.download = `${rule.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'site-code'}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files && importFile.files[0];
  importFile.value = '';
  if (!file) return;
  let parsed = null;
  try { parsed = JSON.parse(await file.text()); } catch {}
  const rule = parsed ? await importRule(parsed) : null;
  if (!rule) { say(translate('siteCodeImportFailed')); return; }
  state.focused = rule.id;
  search.value = '';
  say(translate('siteCodeImported', { name: rule.name }));
  setTimeout(() => focusRow(rule.id));
});

// ---------------------------------------------------------------- keys
list.addEventListener('keydown', (event) => {
  const item = event.target.closest && event.target.closest('.row');
  if (!item || event.target !== item) return;
  const rows = [...list.querySelectorAll('.row')];
  const index = rows.indexOf(item);
  const rule = state.rules.find((other) => other.id === item.dataset.id);
  if (!rule) return;
  const go = (to) => { event.preventDefault(); const target = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (target) focusRow(target.dataset.id); };
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.altKey) { event.preventDefault(); moveWithin(rule, event.key === 'ArrowUp' ? -1 : 1); }
  else if (event.key === 'ArrowDown') go(index + 1);
  else if (event.key === 'ArrowUp') go(index - 1);
  else if (event.key === 'Home') go(0);
  else if (event.key === 'End') go(rows.length - 1);
  else if (event.key === ' ') { event.preventDefault(); toggleRule(rule.id, !rule.enabled); }
  else if (event.key === 'Enter') { event.preventDefault(); editRule(rule); }
  else if (event.key === 'Delete') { event.preventDefault(); remove(rule.id); }
});
search.addEventListener('input', render);
search.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') { const first = list.querySelector('.row'); if (first) { event.preventDefault(); focusRow(first.dataset.id); } }
  if (event.key === 'Escape' && search.value) { event.preventDefault(); search.value = ''; render(); }
});

// ---------------------------------------------------------------- allowing scripts
// Shown while scripts can't run and a rule has some, or when the page was opened to allow them (#setup).
function renderSetup() {
  const { permission, usable } = state.status;
  const wanted = location.hash === '#setup' || state.rules.some(hasJs);
  setup.hidden = usable || !wanted;
  ready.hidden = !usable || !state.rules.some(hasJs);
  allowButton.hidden = permission;
  detailsButton.hidden = !permission;
  setupTitle.textContent = translate(permission ? 'siteCodeSwitchTitle' : 'siteCodeSetupTitle');
  setupText.textContent = translate(permission ? 'siteCodeSwitchText' : 'siteCodeSetupText');
  clearTimeout(pollTimer);
  if (!setup.hidden && document.visibilityState === 'visible') pollTimer = setTimeout(checkStatus, SETUP_POLL_MILLISECONDS);
}
async function checkStatus() {
  const answer = await ask('status');
  if (!answer || !answer.status) { renderSetup(); return; }
  const became = answer.status.usable && !state.status.usable;
  state.status = answer.status;
  if (answer.errors) state.errors = answer.errors;
  if (became) { await ask('sync'); say(translate('siteCodeReady')); render(); } else renderSetup();
}
allowButton.addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ permissions: ['userScripts'] }).catch(() => false);
  if (granted) await ask('sync');
  await checkStatus();
  if (!state.status.usable && state.status.permission) detailsButton.focus();
});
detailsButton.addEventListener('click', () => chrome.tabs.create({ url: extensionDetailsUrl() }).catch(() => say(translate('siteCodeOpenFailed'))));

// ---------------------------------------------------------------- the note
function say(message, undo) {
  clearTimeout(toastTimer);
  toastText.textContent = message;
  undoAction = undo || null;
  toastUndo.hidden = !undo;
  toast.classList.add('shown');
  toastTimer = setTimeout(hideToast, undo ? UNDO_MILLISECONDS : TOAST_MILLISECONDS);
}
function hideToast() {
  clearTimeout(toastTimer);
  toast.classList.remove('shown');
  undoAction = null;
  toastUndo.hidden = true;
}
toastUndo.addEventListener('click', () => { const action = undoAction; hideToast(); if (action) action(); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY.SITE_CODE]) load();
  else if (area === 'session' && changes[KEY.SITE_CODE_ERRORS]) load();
  else if (area === 'local' && changes.prefs && changes.prefs.newValue) { applyAccent(changes.prefs.newValue.accent); applyTheme(changes.prefs.newValue.theme); }
});
chrome.permissions.onAdded?.addListener(() => checkStatus());
chrome.permissions.onRemoved?.addListener(() => checkStatus());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkStatus(); });
window.addEventListener('hashchange', renderSetup);

await load();
if (location.hash === '#setup' && !setup.hidden) (state.status.permission ? detailsButton : allowButton).focus();
else if (list.querySelector('.row')) search.focus();
