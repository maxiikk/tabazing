// The updater's background side (the rules are utils/updater.js): the looks for a newer version (GitHub's manifest for an
// unpacked copy, the store's own check for a store's), what is kept of them (KEY.UPDATE), the first switcher open since the
// browser started (KEY.UPDATE_OPENED), the daily alarm, the helper's answers (native messaging) and the reload into the
// new version. The switcher asks for all of it with MESSAGE.UPDATE (updateAction).
import { KEY, VERSION, UPDATE_ALARM } from './constants.js';
import { compareVersions, isVersion, parseChangelog } from './releases.js';
import {
  updateSources, cleanUpdateState, checkRemote, shouldNotify, snoozed, skipped, releasesBetween, isStoreInstall, waitingVersion,
  HELPER_NAME, HELPER_COMMANDS, helperAnswer, nativeErrorCode, DAILY_MINUTES, CHECK_TIMEOUT_MILLISECONDS,
} from './updater.js';

export const CHANGELOG_MAX_BYTES = 2 * 1024 * 1024;
export const STORE_WAIT_MILLISECONDS = 60 * 1000; // how long "Update now" waits for the store's download
export const HELPER_TIMEOUT_MILLISECONDS = 5 * 60 * 1000; // a pull (and the Firefox copy's build) on a slow line

export async function readUpdateState() {
  const stored = await chrome.storage.local.get(KEY.UPDATE).catch(() => ({}));
  return cleanUpdateState(stored[KEY.UPDATE]);
}
export async function writeUpdateState(change) {
  const next = cleanUpdateState(typeof change === 'function' ? change(await readUpdateState()) : { ...(await readUpdateState()), ...change });
  await chrome.storage.local.set({ [KEY.UPDATE]: next });
  return next;
}
export async function readSources() {
  const stored = await chrome.storage.local.get(KEY.UPDATE_SOURCE).catch(() => ({}));
  return updateSources(stored[KEY.UPDATE_SOURCE]);
}

let installTypeKnown = '';
/** How this copy was installed: chrome.management.getSelf()'s installType ('development' unpacked, 'normal' from a store...). */
export async function installType() {
  if (installTypeKnown) return installTypeKnown;
  try {
    const self = chrome.management && typeof chrome.management.getSelf === 'function' ? await chrome.management.getSelf() : null;
    installTypeKnown = (self && typeof self.installType === 'string' && self.installType) || 'normal';
  } catch { installTypeKnown = 'normal'; }
  return installTypeKnown;
}
export function forgetInstallType() { installTypeKnown = ''; }

/** The store's own look (runtime.requestUpdateCheck: Chrome answers { status, version }, older ones [status, details]). */
async function storeCheck(state, now) {
  if (!chrome.runtime || typeof chrome.runtime.requestUpdateCheck !== 'function') return { ...state, checked: now, error: 'unsupported' };
  try {
    const answer = await chrome.runtime.requestUpdateCheck();
    const status = Array.isArray(answer) ? answer[0] : answer && answer.status;
    const version = Array.isArray(answer) ? answer[1] && answer[1].version : answer && answer.version;
    if (status === 'update_available' && isVersion(version)) return { ...state, latest: version, checked: now, error: '' };
    if (status === 'no_update') return { ...state, latest: VERSION, checked: now, error: '' };
    return { ...state, checked: now, error: status === 'throttled' ? 'throttled' : 'http' };
  } catch { return { ...state, checked: now, error: 'offline' }; }
}

let checking = null;
/** One look for a newer version (the store's for a store's copy, GitHub's otherwise), kept: the state as it is now. */
export function checkForUpdate({ fetch = globalThis.fetch, now = Date.now() } = {}) {
  if (checking) return checking;
  checking = (async () => {
    const state = await readUpdateState();
    const next = isStoreInstall(await installType()) ? await storeCheck(state, now)
      : await checkRemote({ fetch, sources: await readSources(), state, now, online: typeof navigator === 'undefined' || navigator.onLine !== false });
    return writeUpdateState(next);
  })().finally(() => { checking = null; });
  return checking;
}

/**
 * The switcher opened: the first time since the browser started (and automatic looks on), a look, and whether to show the
 * notice (a newer version, not skipped, not snoozed). Every later open: nothing.
 */
export async function firstOpen({ fetch = globalThis.fetch, preferences = {}, now = Date.now() } = {}) {
  const session = await chrome.storage.session.get(KEY.UPDATE_OPENED).catch(() => ({}));
  if (session[KEY.UPDATE_OPENED]) return { notify: false, first: false };
  await chrome.storage.session.set({ [KEY.UPDATE_OPENED]: true }).catch(() => {});
  if (preferences.updateCheck === false) return { notify: false, first: true };
  const state = await checkForUpdate({ fetch, now });
  return { notify: shouldNotify(state, VERSION, now), first: true, state, version: waitingVersion(state, VERSION) };
}

/** The releases between the version installed and `latest`, from the newest changelog (What's new before updating). */
export async function remoteReleases(latest, { fetch = globalThis.fetch } = {}) {
  if (!isVersion(latest)) return { ok: false, releases: [] };
  const sources = await readSources();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MILLISECONDS);
  try {
    const response = await fetch(sources.changelog, { cache: 'no-cache', credentials: 'omit', signal: controller.signal });
    if (!response.ok) return { ok: false, releases: [] };
    const text = await response.text();
    if (text.length > CHANGELOG_MAX_BYTES) return { ok: false, releases: [] };
    const releases = releasesBetween(parseChangelog(text), VERSION, latest).map(({ version, date, sections }) => ({ version, date, sections }));
    return { ok: true, releases };
  } catch { return { ok: false, releases: [] }; } finally { clearTimeout(timer); }
}

/** Whether the helper may be asked (the optional nativeMessaging permission given). */
export async function helperAllowed() {
  try { return !!(await chrome.permissions.contains({ permissions: ['nativeMessaging'] })); } catch { return false; }
}
/**
 * One of the helper's commands (HELPER_COMMANDS: status, pull, version; nothing else is ever sent), answered as
 * utils/updater.js helperAnswer checks it, or { ok: false, error } when the browser couldn't reach it.
 */
export async function askHelper(command, { build = false, timeout = HELPER_TIMEOUT_MILLISECONDS } = {}) {
  if (!HELPER_COMMANDS.includes(command)) return { ok: false, error: 'unknown-command', detail: '' };
  if (!(await helperAllowed())) return { ok: false, error: 'not-allowed', detail: '' };
  // (Chrome binds an optional permission's API as the background starts: given just now, it is there after a reload)
  if (typeof chrome.runtime.sendNativeMessage !== 'function') return { ok: false, error: 'reload-needed', detail: 'sendNativeMessage' };
  const message = command === 'pull' ? { command, build: build === true } : { command };
  let timer = null;
  try {
    const answer = await Promise.race([
      chrome.runtime.sendNativeMessage(HELPER_NAME, message),
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timed out')), timeout); }),
    ]);
    return helperAnswer(answer);
  } catch (error) {
    const detail = String((error && error.message) || error || '').slice(0, 2000);
    return { ok: false, error: detail === 'timed out' ? 'failed' : nativeErrorCode(detail), detail };
  } finally { clearTimeout(timer); }
}

// The store's copy: a newer version downloaded (runtime.onUpdateAvailable), kept until the reload puts it in.
const storeWaiters = new Set();
export async function noteStoreUpdate(details) {
  const version = details && isVersion(details.version) ? details.version : '';
  if (version) await writeUpdateState({ storeReady: version, latest: version }).catch(() => {});
  for (const resolve of storeWaiters) resolve(version);
  storeWaiters.clear();
}
/** "Update now" in a store's copy: the store's newer version, downloaded (asked for if need be); then the reload. */
export async function storeUpdate({ wait = STORE_WAIT_MILLISECONDS } = {}) {
  const state = await readUpdateState();
  if (compareVersions(state.storeReady || '0', VERSION) > 0) return { ok: true, version: state.storeReady };
  const ready = new Promise((resolve) => { storeWaiters.add(resolve); setTimeout(() => { storeWaiters.delete(resolve); resolve(''); }, wait); });
  const checked = await checkForUpdate();
  if (checked.error) return { ok: false, error: checked.error };
  if (!(compareVersions(checked.latest || '0', VERSION) > 0)) return { ok: false, error: 'no-update' };
  const version = await ready;
  return version ? { ok: true, version } : { ok: false, error: 'store-slow' };
}

/** Into the new version: what it updates from is kept (the new one says "Updated to vX" as it starts), then the reload. */
export async function reloadInto({ to, route }) {
  await writeUpdateState({ applying: { from: VERSION, to: isVersion(to) ? to : '', route: String(route || ''), at: Date.now() } });
  setTimeout(() => chrome.runtime.reload(), 150); // (after the switcher heard the answer)
  return { ok: true };
}
/**
 * As the new version starts (runtime.onInstalled, 'update'): whether it came from the updater (say "Updated to vX"). What was
 * waiting is now in.
 */
export async function afterUpdate() {
  const state = await readUpdateState();
  const updated = !!state.applying && compareVersions(VERSION, state.applying.from) > 0;
  await writeUpdateState({ applying: null, storeReady: compareVersions(state.storeReady || '0', VERSION) > 0 ? state.storeReady : '' }).catch(() => {});
  return updated;
}

/** The daily look (Settings -> Version: "Check every day"): its alarm set or cleared. */
export async function scheduleDailyCheck(preferences) {
  if (!chrome.alarms) return;
  const wanted = preferences.updateCheck !== false && preferences.updateDaily === true;
  const alarm = await chrome.alarms.get(UPDATE_ALARM).catch(() => null);
  if (wanted && !alarm) await chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: DAILY_MINUTES }).catch(() => {});
  if (!wanted && alarm) await chrome.alarms.clear(UPDATE_ALARM).catch(() => {});
}

/** The version the toolbar icon's dot is for: newer, waiting, not skipped (a snooze only quiets the notice). */
export async function badgeVersion(preferences) {
  if (preferences.updateCheck === false) return '';
  const state = await readUpdateState();
  const version = waitingVersion(state, VERSION);
  return version && state.skipped !== version ? version : '';
}

/**
 * The switcher's MESSAGE.UPDATE: { action, ... }. `openWindow(show)` opens the switcher in its own window (the folder
 * update needs a page of its own: a frame in a web page can't choose a folder).
 */
export async function updateAction(message, { openWindow, preferences = {} } = {}) {
  switch (message.action) {
    case 'state': {
      const [type, state, helper] = await Promise.all([installType(), readUpdateState(), helperAllowed()]);
      return { ok: true, installType: type, store: isStoreInstall(type), version: VERSION, state, helperAllowed: helper, waiting: waitingVersion(state, VERSION) };
    }
    case 'check': {
      const state = await checkForUpdate();
      return { ok: true, state, waiting: waitingVersion(state, VERSION) };
    }
    case 'first-open': {
      const type = await installType();
      return { ok: true, installType: type, store: isStoreInstall(type), ...(await firstOpen({ preferences })) };
    }
    case 'missed': // the notice couldn't show (the switcher closed first): the next open looks again
      await chrome.storage.session.remove(KEY.UPDATE_OPENED).catch(() => {});
      return { ok: true };
    case 'skip': {
      const state = await writeUpdateState((current) => skipped(current, message.version));
      return { ok: true, state };
    }
    case 'snooze':
      return { ok: true, state: await writeUpdateState((current) => snoozed(current)) };
    case 'changelog':
      return remoteReleases(message.latest);
    case 'helper':
      if (isStoreInstall(await installType())) return { ok: false, error: 'forbidden' };
      return askHelper(message.command, { build: message.build === true });
    case 'store-update':
      return storeUpdate();
    case 'reload':
      return reloadInto({ to: message.to, route: message.route });
    case 'open-window':
      if (typeof openWindow !== 'function') return { ok: false };
      return { ok: !!(await openWindow(message.run === true ? 'update:run' : 'update')) };
    default:
      return { ok: false, error: 'unknown-action' };
  }
}
