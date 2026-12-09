// The folder update (Chrome, an unpacked copy without the helper): the folder Windowful tabs is loaded from, chosen once
// (File System Access: showDirectoryPicker in the switcher's own window, the handle kept in IndexedDB), written from
// GitHub's zip of the branch. Only the files that changed are written; those gone from the repository are removed where
// the repository has their folder (a file of your own elsewhere in it stays); .git, node_modules, dist, coverage, dot
// folders and what the repository's .gitignore leaves out are never touched. Each file is copied before it changes (OPFS,
// ROLLBACK_FOLDER): a failure half way puts every one back. The handles are passed in, so the tests give their own.
export const DATABASE = 'windowful-tabs-updater';
const STORE = 'folder';
const FOLDER_KEY = 'extension';
export const ROLLBACK_FOLDER = 'update-rollback';
export const SKIPPED_FOLDERS = Object.freeze(['.git', 'node_modules', 'dist', 'coverage']);
const CODE_FILE = /\.(?:js|mjs|json|html|css)$/i; // (a root file gone from the repository is removed only when it is one of these)

// ---- the folder chosen, kept in IndexedDB (a handle can't go in chrome.storage)
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function withStore(mode, work) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}
export const saveFolder = (handle) => withStore('readwrite', (store) => store.put(handle, FOLDER_KEY));
export const loadFolder = () => withStore('readonly', (store) => store.get(FOLDER_KEY)).then((handle) => handle || null, () => null);
export const forgetFolder = () => withStore('readwrite', (store) => store.delete(FOLDER_KEY));
/** Whether the folder may be written ('granted'), may be asked for ('prompt': only from a click), or not. */
export async function folderPermission(handle, { ask = false } = {}) {
  if (!handle) return 'none';
  try {
    const options = { mode: 'readwrite' };
    const now = await handle.queryPermission(options);
    if (now === 'granted' || !ask) return now;
    return await handle.requestPermission(options);
  } catch { return 'denied'; }
}

// ---- what is left alone
/** The repository's .gitignore as tests of a path ('a/b.js'): its plain patterns (a "!" one is left out: nothing is unignored). */
export function ignoreRules(text) {
  const toRegex = (glob) => glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#') && !line.startsWith('!')).map((line) => {
    const directory = line.endsWith('/');
    const pattern = line.replace(/\/$/, '');
    const anchored = pattern.includes('/');
    const test = new RegExp((anchored ? '^' : '(?:^|/)') + toRegex(pattern.replace(/^\//, '')) + (directory ? '/' : '(?:$|/)'));
    return (path) => test.test(path);
  });
}
/** Whether a path ('utils/a.js') is never written nor removed: in .git, node_modules, dist, coverage, a dot folder, or ignored. */
export function isProtected(path, rules = []) {
  const parts = path.split('/');
  if (parts.slice(0, -1).some((part) => part.startsWith('.') || SKIPPED_FOLDERS.includes(part))) return true;
  if (parts[parts.length - 1] === '.git') return true;
  return rules.some((rule) => rule(path));
}
/** The zip's files without the folder GitHub puts them in ('tabazing-master/utils/a.js' -> 'utils/a.js'). */
export function stripTop(files) {
  const names = [...files.keys()];
  const top = names.length && names.every((name) => name.includes('/')) ? names[0].split('/')[0] + '/' : '';
  if (!top || !names.every((name) => name.startsWith(top))) return new Map(files);
  return new Map([...files].map(([name, bytes]) => [name.slice(top.length), bytes]).filter(([name]) => name && !name.split('/').includes('..')));
}

// ---- reading and writing through the handles
async function directoryAt(root, parts, create = false) {
  let directory = root;
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create });
  return directory;
}
async function fileAt(root, path, create = false) {
  const parts = path.split('/');
  return (await directoryAt(root, parts.slice(0, -1), create)).getFileHandle(parts[parts.length - 1], { create });
}
const readBytes = async (handle) => new Uint8Array(await (await handle.getFile()).arrayBuffer());
async function writeBytes(handle, bytes) {
  const writable = await handle.createWritable();
  try { await writable.write(bytes); } catch (error) { await writable.abort().catch(() => {}); throw error; }
  await writable.close();
}
async function removeFile(root, path) {
  const parts = path.split('/');
  await (await directoryAt(root, parts.slice(0, -1))).removeEntry(parts[parts.length - 1]);
}
const sameBytes = (first, second) => first.length === second.length && first.every((byte, i) => byte === second[i]);
/** Every file in the folder that may be written (path -> its handle), the left-alone folders not even opened. */
export async function listFolder(root, rules = []) {
  const found = new Map();
  const walk = async (directory, prefix) => {
    for await (const [name, handle] of directory.entries()) {
      const path = prefix + name;
      if (handle.kind === 'directory') { if (!isProtected(path + '/x', rules)) await walk(handle, path + '/'); }
      else if (!isProtected(path, rules)) found.set(path, handle);
    }
  };
  await walk(root, '');
  return found;
}

/**
 * Whether `root` is this extension's folder: its manifest.json's name and version are the running copy's (`name`, `version`).
 * → { ok, error: '' | 'not-extension' | 'other-version', git: a .git in it (a checkout: the helper is the better way) }.
 */
export async function verifyFolder(root, { name, version }) {
  let manifest = null;
  try { manifest = JSON.parse(new TextDecoder().decode(await readBytes(await root.getFileHandle('manifest.json')))); } catch {}
  let git = false;
  try { await root.getDirectoryHandle('.git'); git = true; } catch { try { await root.getFileHandle('.git'); git = true; } catch {} }
  if (!manifest || manifest.name !== name) return { ok: false, error: 'not-extension', git };
  if (manifest.version !== version) return { ok: false, error: 'other-version', git, version: typeof manifest.version === 'string' ? manifest.version : '' };
  return { ok: true, error: '', git };
}

/**
 * What the update changes: { write: paths new or changed, remove: paths gone from the repository, same: how many are
 * already as they are there }. `files`: the repository's (stripTop's: path -> bytes, null for one too big to read: kept).
 */
export async function planUpdate(root, files) {
  const rules = ignoreRules(files.get('.gitignore') ? new TextDecoder().decode(files.get('.gitignore')) : '');
  const present = await listFolder(root, rules);
  const folders = new Set([...files.keys()].flatMap((path) => path.split('/').slice(0, -1).map((part, i, parts) => parts.slice(0, i + 1).join('/'))));
  const write = [], remove = [];
  let same = 0;
  for (const [path, bytes] of files) {
    if (!bytes || isProtected(path, rules)) continue;
    const handle = present.get(path);
    if (handle && sameBytes(await readBytes(handle), bytes)) same++;
    else write.push(path);
  }
  for (const path of present.keys()) {
    if (files.has(path)) continue;
    const parent = path.split('/').slice(0, -1).join('/');
    if (parent ? folders.has(parent) : CODE_FILE.test(path)) remove.push(path);
  }
  return { write, remove, same };
}

/**
 * Writes the plan, each file copied to `rollback` (an OPFS folder) before it changes; `onProgress(done, total)`. A failure
 * puts back what was done (written files restored, new ones removed, removed ones written again) and rejects with it
 * (`error.rolledBack`: whether that went well).
 */
export async function applyUpdate(root, files, plan, { rollback, onProgress = () => {} }) {
  const old = [];
  for await (const [name] of rollback.entries()) old.push(name);
  for (const name of old) await rollback.removeEntry(name, { recursive: true }).catch(() => {});
  const journal = []; // { path, existed, copy }
  const total = plan.write.length + plan.remove.length;
  let done = 0;
  const keepCopy = async (path) => {
    let existing = null;
    try { existing = await fileAt(root, path); } catch {}
    const entry = { path, existed: !!existing, copy: '' };
    if (existing) {
      entry.copy = encodeURIComponent(path);
      await writeBytes(await rollback.getFileHandle(entry.copy, { create: true }), await readBytes(existing));
    }
    journal.push(entry);
  };
  try {
    for (const path of plan.write) {
      await keepCopy(path);
      await writeBytes(await fileAt(root, path, true), files.get(path));
      onProgress(++done, total);
    }
    for (const path of plan.remove) {
      await keepCopy(path);
      await removeFile(root, path);
      onProgress(++done, total);
    }
  } catch (error) {
    let rolledBack = true;
    for (const entry of journal.reverse()) {
      try {
        if (entry.existed) await writeBytes(await fileAt(root, entry.path, true), await readBytes(await rollback.getFileHandle(entry.copy)));
        else await removeFile(root, entry.path).catch(() => {});
      } catch { rolledBack = false; }
    }
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.rolledBack = rolledBack;
    throw failure;
  }
  return { written: plan.write.length, removed: plan.remove.length };
}
/** The OPFS folder the copies go in (navigator.storage.getDirectory()). */
export async function rollbackFolder() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(ROLLBACK_FOLDER, { create: true });
}
/** The folder's manifest.json version after the update (the verify step). */
export async function folderVersion(root) {
  try { return JSON.parse(new TextDecoder().decode(await readBytes(await root.getFileHandle('manifest.json')))).version || ''; } catch { return ''; }
}
