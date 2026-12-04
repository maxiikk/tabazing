// Throttling a tab (Request rules): its network made slow, or offline, as the browser's developer tools do, its cache turned
// off and its processor slowed, through Chrome's debugger API (the optional "debugger" permission, asked for on first use; Firefox
// has none: THROTTLING_AVAILABLE). While a tab is throttled Chrome shows its "… started debugging this browser" bar; closing
// the bar, the tab, or turning throttling off detaches the debugger, and the tab is itself again. The tabs throttled now are kept
// in storage.session (KEY.THROTTLING: { [tabId]: settings and `since` }), which the switcher's cards show.
import { KEY } from './constants.js';
import { THROTTLING_AVAILABLE } from './browser.js';
import { cleanThrottle, throttleCommands } from './throttle-settings.js';

const DEBUGGER_VERSION = '1.3';

/** Whether tabs can be throttled here now: Chrome, with the "debugger" permission given. */
export async function canThrottle() {
  if (!THROTTLING_AVAILABLE || !chrome.permissions) return false;
  return chrome.permissions.contains({ permissions: ['debugger'] }).catch(() => false);
}
/** The tabs throttled now: { [tabId]: settings and since }. */
export async function throttledTabs() {
  const stored = (await chrome.storage.session.get(KEY.THROTTLING).catch(() => ({})))[KEY.THROTTLING];
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}
async function writeThrottled(change) {
  const tabs = await throttledTabs();
  change(tabs);
  await chrome.storage.session.set({ [KEY.THROTTLING]: tabs });
}
const messageOf = (error) => String((error && error.message) || error || '').slice(0, 300);

/**
 * Throttle a tab (or change how), with the debugger attached to it (once). Resolves to { ok, settings } or { ok: false, reason:
 * 'unavailable' (Firefox) | 'permission' (not given) | 'attach' (another debugger has the tab, or it can't be debugged:
 * the browser's own pages) | 'command', message }.
 */
export async function throttleTab(tabId, raw, now = Date.now()) {
  if (!THROTTLING_AVAILABLE) return { ok: false, reason: 'unavailable' };
  if (!(await canThrottle()) || !chrome.debugger) return { ok: false, reason: 'permission' };
  const settings = cleanThrottle(raw);
  const target = { tabId };
  const before = (await throttledTabs())[tabId];
  if (!before) {
    try { await chrome.debugger.attach(target, DEBUGGER_VERSION); } catch (error) {
      if (!/already attached/i.test(messageOf(error))) return { ok: false, reason: 'attach', message: messageOf(error) };
    }
  }
  try {
    for (const [method, params] of throttleCommands(settings)) await chrome.debugger.sendCommand(target, method, params);
  } catch (error) {
    if (!before) await chrome.debugger.detach(target).catch(() => {});
    return { ok: false, reason: 'command', message: messageOf(error) };
  }
  await writeThrottled((tabs) => { tabs[tabId] = { ...settings, since: before && before.since > 0 ? before.since : now }; });
  return { ok: true, settings };
}
/** Stop throttling a tab: the debugger detached (Chrome's bar goes) and the tab forgotten. Resolves to whether it was throttled. */
export async function unthrottleTab(tabId) {
  const was = !!(await throttledTabs())[tabId];
  if (THROTTLING_AVAILABLE && chrome.debugger) await chrome.debugger.detach({ tabId }).catch(() => {});
  await forgetThrottled(tabId);
  return was;
}
/** Forget a tab that is no longer throttled (it closed, or the debugger was detached: the bar's Cancel). */
export async function forgetThrottled(tabId) {
  if (!(tabId in (await throttledTabs()))) return;
  await writeThrottled((tabs) => { delete tabs[tabId]; });
}
