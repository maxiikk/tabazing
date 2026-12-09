// The updater's rules, the same for the background (utils/update-check.js) and the switcher (Settings -> Version, the
// notice, the progress dialog): where a newer version is read from, which one is newer, when to say so, and how this copy
// updates. Pure: no chrome.* here.
//
// How it updates goes by how it was installed (the installType of management.getSelf(), which the background asks):
// - from a store ('normal', and 'admin' / 'sideload' / 'other'): the store's own update (runtime.requestUpdateCheck and a
//   reload). The GitHub updater never shows there: a store's copy changes only through the store.
// - unpacked ('development'): the helper (native-host/: `git pull --ff-only` in the folder it was installed for), else (Chrome)
//   the folder written from GitHub's zip through the File System Access API (utils/folder-update.js), else the steps by hand.
import { compareVersions, isVersion } from './releases.js';

export const REPOSITORY = 'maxiikk/tabazing';
export const BRANCH = 'master';
// Where a newer version is read from: its manifest (the version), its changelog (What's new before updating), and the
// branch as a zip (the folder update).
export const DEFAULT_SOURCES = Object.freeze({
  manifest: `https://raw.githubusercontent.com/${REPOSITORY}/${BRANCH}/manifest.json`,
  changelog: `https://raw.githubusercontent.com/${REPOSITORY}/${BRANCH}/CHANGELOG.md`,
  archive: `https://codeload.github.com/${REPOSITORY}/zip/refs/heads/${BRANCH}`,
});
/**
 * The sources, or the tests' own (KEY.UPDATE_SOURCE: a base address on this computer, never anywhere else): its
 * /manifest.json, /CHANGELOG.md and /archive.zip.
 */
export function updateSources(override) {
  if (!isLocalBase(override)) return DEFAULT_SOURCES;
  const base = override.replace(/\/+$/, '');
  return Object.freeze({ manifest: base + '/manifest.json', changelog: base + '/CHANGELOG.md', archive: base + '/archive.zip' });
}
export function isLocalBase(value) {
  if (typeof value !== 'string' || value.length > 200) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !url.search && !url.hash && !url.username;
  } catch { return false; }
}

export const SNOOZE_MILLISECONDS = 24 * 60 * 60 * 1000; // "Remind me later": a day
export const DAILY_MINUTES = 24 * 60; // the daily check's alarm (Settings -> Version)
export const CHECK_TIMEOUT_MILLISECONDS = 15000;
export const MANIFEST_MAX_BYTES = 256 * 1024;

/** What is kept of the checks (storage.local KEY.UPDATE), each field checked. */
export function cleanUpdateState(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const time = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
  const text = (x, most = 200) => (typeof x === 'string' ? x.slice(0, most) : '');
  const version = (x) => (isVersion(x) ? x : '');
  const applying = value.applying && typeof value.applying === 'object' && isVersion(value.applying.from)
    ? { from: value.applying.from, to: version(value.applying.to), route: text(value.applying.route, 20), at: time(value.applying.at) } : null;
  return {
    etag: text(value.etag), latest: version(value.latest), checked: time(value.checked), error: text(value.error, 40),
    skipped: version(value.skipped), snoozedUntil: time(value.snoozedUntil), storeReady: version(value.storeReady), applying,
  };
}

/** Whether `latest` is newer than the version installed. */
export const isNewer = (latest, installed) => isVersion(latest) && isVersion(installed) && compareVersions(latest, installed) > 0;
/** The version an update is waiting for (a store's, downloaded; GitHub's, newer), or ''. */
export const waitingVersion = (state, installed) => (isNewer(state.storeReady, installed) ? state.storeReady : isNewer(state.latest, installed) ? state.latest : '');
/** Whether to say so by itself (the notice, the toolbar's dot): a newer version, not skipped, not snoozed. */
export function shouldNotify(state, installed, now = Date.now()) {
  const version = waitingVersion(state, installed);
  return !!version && state.skipped !== version && !(state.snoozedUntil > now);
}
export const snoozed = (state, now = Date.now()) => ({ ...state, snoozedUntil: now + SNOOZE_MILLISECONDS });
export const skipped = (state, version) => ({ ...state, skipped: isVersion(version) ? version : state.skipped, snoozedUntil: 0 });

/**
 * One look at the newest version: `fetch` the manifest (If-None-Match: the ETag of the last answer, so an unchanged one is a
 * small 304), within `timeout`. Resolves to the state to keep: `latest` (kept from before on a 304), `etag`, `checked`, and
 * `error` ('' or 'offline', 'http', 'invalid'). Never throws.
 */
export async function checkRemote({ fetch, sources, state, now = Date.now(), online = true, timeout = CHECK_TIMEOUT_MILLISECONDS }) {
  const base = cleanUpdateState(state);
  if (!online) return { ...base, error: 'offline' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const headers = base.etag && base.latest ? { 'If-None-Match': base.etag } : {};
    const response = await fetch(sources.manifest, { headers, cache: 'no-store', credentials: 'omit', signal: controller.signal });
    if (response.status === 304) return { ...base, checked: now, error: '' };
    if (!response.ok) return { ...base, checked: now, error: 'http' };
    const text = await response.text();
    const manifest = text.length <= MANIFEST_MAX_BYTES ? parseJson(text) : null;
    if (!manifest || !isVersion(manifest.version)) return { ...base, checked: now, error: 'invalid' };
    return { ...base, latest: manifest.version, etag: (response.headers.get('etag') || '').slice(0, 200), checked: now, error: '' };
  } catch {
    return { ...base, checked: now, error: 'offline' };
  } finally { clearTimeout(timer); }
}
const parseJson = (text) => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? value : null; } catch { return null; } };

/** The releases (parseChangelog's) after the installed version, up to the latest: newest first. */
export const releasesBetween = (releases, installed, latest) => releases
  .filter((release) => compareVersions(release.version, installed) > 0 && compareVersions(release.version, latest) <= 0)
  .sort((first, second) => compareVersions(second.version, first.version));

/** Whether this copy is a store's: only an unpacked one ('development') updates from GitHub. */
export const isStoreInstall = (installType) => installType !== 'development';
/**
 * How an update runs: 'store', 'helper' (installed and allowed), 'folder' (Chrome, a folder chosen) or 'manual'.
 * `helper`: whether the helper answered; `folder`: whether a folder is chosen; `firefox`: no folder writing there.
 */
export function installRoute({ installType, firefox = false, helper = false, folder = false }) {
  if (isStoreInstall(installType)) return 'store';
  if (helper) return 'helper';
  if (folder && !firefox) return 'folder';
  return 'manual';
}
/** The steps the progress dialog shows for a route, in order. */
export const ROUTE_STEPS = Object.freeze({
  store: Object.freeze(['check', 'backup', 'download', 'reload']),
  helper: Object.freeze(['check', 'backup', 'pull', 'verify', 'reload']),
  folder: Object.freeze(['check', 'backup', 'download', 'write', 'verify', 'reload']),
  manual: Object.freeze(['check', 'backup', 'manual']),
});

// ---- the helper (native-host/): a native messaging host that only knows these commands, for the folder it was
// installed for (never one a message names).
export const HELPER_NAME = 'com.maxiikk.windowful_tabs';
export const HELPER_COMMANDS = Object.freeze(['status', 'pull', 'version']);
/** What the helper (or the browser about it) answered, as one of these codes; the dialog says each in plain words. */
export const HELPER_ERRORS = Object.freeze(['not-installed', 'not-allowed', 'forbidden', 'not-git-repo', 'local-changes', 'diverged', 'offline', 'git-missing', 'auth', 'unknown-command', 'build-failed', 'failed']);
/** The browser's error about the helper (runtime.lastError's message, which names no code) as one of HELPER_ERRORS. */
export function nativeErrorCode(message) {
  const text = String(message || '').toLowerCase();
  if (/not found|no such native application|not registered|cannot find|manifest/.test(text)) return 'not-installed';
  if (/forbidden|access to the specified native messaging host is forbidden|not allowed/.test(text)) return 'forbidden';
  if (/permission|is not a function|undefined/.test(text)) return 'not-allowed';
  return 'failed';
}
/** A helper's answer, checked: { ok, error (a HELPER_ERRORS code), ... }. */
export function helperAnswer(answer) {
  if (!answer || typeof answer !== 'object') return { ok: false, error: 'failed', detail: '' };
  const detail = typeof answer.detail === 'string' ? answer.detail.slice(0, 2000) : '';
  if (answer.ok !== true) return { ok: false, error: HELPER_ERRORS.includes(answer.error) ? answer.error : 'failed', detail };
  return {
    ok: true, detail,
    version: isVersion(answer.version) ? answer.version : '',
    before: typeof answer.before === 'string' ? answer.before.slice(0, 64) : '',
    after: typeof answer.after === 'string' ? answer.after.slice(0, 64) : '',
    branch: typeof answer.branch === 'string' ? answer.branch.slice(0, 200) : '',
    repository: typeof answer.repository === 'string' ? answer.repository.slice(0, 1000) : '',
    changed: Array.isArray(answer.changed) ? answer.changed.filter((name) => typeof name === 'string').slice(0, 2000) : [],
    helper: typeof answer.helper === 'string' ? answer.helper.slice(0, 20) : '',
  };
}

/** The install command shown in Settings for this extension (its id, the folder it was loaded from). */
export function helperInstallCommand({ id, platform }) {
  const safeId = /^[\w.@-]{1,200}$/.test(id || '') ? id : '';
  if (platform === 'win') return `powershell -NoProfile -ExecutionPolicy Bypass -File native-host\\install.ps1 -ExtensionId ${safeId}`;
  return `sh native-host/install.sh ${safeId}`;
}
/** ...and its uninstall command. */
export const helperUninstallCommand = (platform) => (platform === 'win' ? 'powershell -NoProfile -ExecutionPolicy Bypass -File native-host\\uninstall.ps1' : 'sh native-host/uninstall.sh');
