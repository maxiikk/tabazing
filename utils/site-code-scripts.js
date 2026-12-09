// Site CSS & JS in pages (the background's side, utils/site-code.js has the rules): keeps what the browser puts in pages the
// same as the rules, whenever they change, the permission does, or the extension starts or is updated. Doing it again changes
// nothing (it compares first), and it mends what is missing.
// - CSS: the rules' CSS goes to KEY.SITE_CSS (with the elements kept hidden, utils/hidden-elements.js), and site-css.js is registered (from document_start, in every frame) for the
//   sites some rule's CSS is for; none: it isn't registered, and no page gets it.
// - JS: a user script per rule that is on (userScripts.register), only while the optional "userScripts" permission is granted
//   and the browser lets it be used (Chrome: "Allow User Scripts"); otherwise the scripts are left alone, inert.
// Errors a rule's script throws come back here (runtime.onUserScriptMessage) and are kept, per rule, while the browser is open.
import { KEY, MESSAGE } from './constants.js';
import { USER_SCRIPTS_NEED_SWITCH } from './browser.js';
import { canHaveRules, cssEntries, cssPatterns, getSiteCode, hasCss, isRuleId, RELAY_SCRIPT, ruleMatches, SCRIPT_ID_PREFIX, userScriptsFor, wrapScript } from './site-code.js';
import { getHiddenElements, hiddenCssEntries, hiddenPatterns } from './hidden-elements.js';

export const CSS_SCRIPT_ID = 'site-code-css';
const CSS_FILE = 'site-css.js';
const ERRORS_MAX = 200;
const MESSAGE_MAX = 1000;
/** What the editor calls a rule not saved yet, when it runs its script now: its errors go to the editor, not kept. */
export const DRAFT_RULE_ID = 'draft';

/** Whether the "userScripts" permission is granted. */
export const userScriptsGranted = () => chrome.permissions.contains({ permissions: ['userScripts'] }).catch(() => false);
/** Whether the userScripts API can be used now: granted, and (Chrome) allowed. Reading it throws, or it is missing, when not. */
function userScriptsUsable() {
  try {
    const pending = chrome.userScripts.getScripts();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    return true;
  } catch { return false; }
}
/** Whether a user script can be run on an open page at once (Chrome 135+'s userScripts.execute; Firefox hasn't it). */
const canExecuteUserScripts = () => userScriptsUsable() && typeof chrome.userScripts.execute === 'function';
/** What scripts can do here: { permission, usable (granted and allowed), needsSwitch (Chrome's "Allow User Scripts"), canRunNow }. */
export async function siteCodeStatus() {
  const permission = await userScriptsGranted();
  const usable = permission && userScriptsUsable();
  return { permission, usable, needsSwitch: USER_SCRIPTS_NEED_SWITCH, canRunNow: usable && canExecuteUserScripts() };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function writeCss(entries) {
  const stored = (await chrome.storage.local.get(KEY.SITE_CSS))[KEY.SITE_CSS];
  if (sameJson(stored, entries)) return false;
  await chrome.storage.local.set({ [KEY.SITE_CSS]: entries });
  return true;
}
async function registerCss(patterns) {
  const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [CSS_SCRIPT_ID] }).catch(() => []);
  if (!patterns.length) {
    if (registered) await chrome.scripting.unregisterContentScripts({ ids: [CSS_SCRIPT_ID] }).catch(() => {});
    return false;
  }
  const script = { id: CSS_SCRIPT_ID, js: [CSS_FILE], matches: patterns, runAt: 'document_start', allFrames: true, persistAcrossSessions: true };
  if (registered && sameJson([...(registered.matches || [])].sort(), [...patterns].sort()) && registered.allFrames && registered.runAt === script.runAt) return false;
  if (registered) await chrome.scripting.unregisterContentScripts({ ids: [CSS_SCRIPT_ID] }).catch(() => {});
  await chrome.scripting.registerContentScripts([script]).catch(() => {});
  return true;
}
async function registerScripts(rules) {
  if (!(await userScriptsGranted()) || !userScriptsUsable()) return null;
  const wanted = userScriptsFor(rules);
  try {
    await chrome.userScripts.configureWorld({ messaging: true });
    const have = (await chrome.userScripts.getScripts()).filter((script) => script.id.startsWith(SCRIPT_ID_PREFIX));
    const shape = (list) => list.map((script) => ({ id: script.id, matches: script.matches, code: (script.js || []).map((source) => source.code), runAt: script.runAt || 'document_idle', world: script.world || 'USER_SCRIPT' }));
    if (sameJson(shape(have), shape(wanted))) return wanted.length;
    if (have.length) await chrome.userScripts.unregister({ ids: have.map((script) => script.id) });
    if (wanted.length) await chrome.userScripts.register(wanted);
    return wanted.length;
  } catch { return null; }
}
/** Put site-css.js in the open pages some rule's CSS (or an element kept hidden) applies to (those it isn't in yet: it is there from their next load). */
async function injectCss(rules, hidden = []) {
  const withCss = [...rules.filter((rule) => rule.enabled && hasCss(rule)), ...hidden.filter((rule) => rule.enabled)];
  if (!withCss.length) return;
  const open = await chrome.tabs.query({}).catch(() => []);
  await Promise.all(open.filter((tab) => !tab.discarded && canHaveRules(tab.url || '') && withCss.some((rule) => ruleMatches(rule, tab.url)))
    .map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: [CSS_FILE] }).catch(() => {})));
}

let chain = Promise.resolve();
/**
 * Make what pages get the same as the rules (one at a time: a call waits for the one before). `inject`: put the CSS in the open
 * pages it applies to as well (the rules changed, or the extension was updated). Resolves to { css (rules with CSS that are on),
 * scripts (rules whose scripts are registered; null: scripts can't be used now) }.
 */
export function syncSiteCode({ inject = false } = {}) {
  const run = chain.then(async () => {
    const { rules } = await getSiteCode();
    const { rules: hidden } = await getHiddenElements();
    const entries = cssEntries(rules);
    await writeCss([...entries, ...hiddenCssEntries(hidden)]);
    await registerCss([...new Set([...cssPatterns(rules), ...hiddenPatterns(hidden)])]);
    const scripts = await registerScripts(rules);
    if (inject) await injectCss(rules, hidden);
    return { css: entries.length, scripts };
  });
  chain = run.catch(() => {});
  return run;
}

/**
 * Run a rule's script (`js`: as it is in the editor) in a tab's page now, once (Chrome 135+). Resolves to { ok } or
 * { ok: false, reason: 'permission' | 'reload' (it runs from the next load) | 'failed' }.
 */
export async function runSiteCodeNow(tabId, rule, js = rule.js) {
  const status = await siteCodeStatus();
  if (!status.usable) return { ok: false, reason: 'permission' };
  if (!status.canRunNow) return { ok: false, reason: 'reload' };
  const target = { tabId, frameIds: [0] };
  try {
    await chrome.userScripts.configureWorld({ messaging: true });
    if (rule.world === 'MAIN') await chrome.userScripts.execute({ target, js: [{ code: RELAY_SCRIPT }], world: 'USER_SCRIPT', injectImmediately: true });
    await chrome.userScripts.execute({ target, js: [{ code: wrapScript(rule, { js, guard: false }) }], world: rule.world, injectImmediately: true });
    return { ok: true };
  } catch { return { ok: false, reason: 'failed' }; }
}

// ---- errors
const text = (value, max) => (typeof value === 'string' ? value : value == null ? '' : String(value)).slice(0, max);
const whole = (value) => (Number.isInteger(value) && value >= 0 && value < 1e7 ? value : 0);
/** The errors kept: { [rule id]: { message, line, column, url, time } } (the last of each rule). */
export async function siteCodeErrors() {
  const stored = (await chrome.storage.session.get(KEY.SITE_CODE_ERRORS).catch(() => ({})))[KEY.SITE_CODE_ERRORS];
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}
/** Forget a rule's error (it was saved again), or all of them. */
export async function clearSiteCodeError(id) {
  const errors = await siteCodeErrors();
  if (id === undefined) { await chrome.storage.session.remove(KEY.SITE_CODE_ERRORS).catch(() => {}); return; }
  if (!(id in errors)) return;
  delete errors[id];
  await chrome.storage.session.set({ [KEY.SITE_CODE_ERRORS]: errors }).catch(() => {});
}
/**
 * A rule's script reported an error (runtime.onUserScriptMessage: from a page, so untrusted): kept, and told to the editor in
 * that tab when it is open. Resolves to the error kept, or null (not one).
 */
export async function noteSiteCodeError(report, sender) {
  if (!report || report.type !== MESSAGE.SITE_CODE_ERROR || !isRuleId(report.rule)) return null;
  const draft = report.rule === DRAFT_RULE_ID;
  const { rules } = await getSiteCode();
  if (!draft && !rules.some((rule) => rule.id === report.rule)) return null;
  const url = sender && typeof sender.url === 'string' ? sender.url.slice(0, 2000) : '';
  const error = { rule: report.rule, message: text(report.message, MESSAGE_MAX) || 'Error', line: whole(report.line), column: whole(report.column), url, time: Date.now() };
  const tabId = sender && sender.tab && sender.tab.id;
  const tell = () => { if (Number.isInteger(tabId) && tabId >= 0) chrome.tabs.sendMessage(tabId, { type: MESSAGE.SITE_CODE, action: 'error', error }, { frameId: 0 }).catch(() => {}); };
  if (draft) { tell(); return error; }
  const errors = await siteCodeErrors();
  delete errors[error.rule];
  errors[error.rule] = error;
  const ids = Object.keys(errors);
  for (const id of ids.slice(0, Math.max(0, ids.length - ERRORS_MAX))) delete errors[id];
  await chrome.storage.session.set({ [KEY.SITE_CODE_ERRORS]: errors }).catch(() => {});
  tell();
  return error;
}
