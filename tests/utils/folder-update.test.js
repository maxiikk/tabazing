// utils/folder-update.js: the folder is checked to be this copy's, GitHub's zip is written over it (what changed only,
// what went from the repository removed, .git and the ignored left alone), and a failure half way puts every file back.
// The handles are an in-memory folder that answers as the File System Access API does.
import { describe, it, expect } from 'vitest';
import { verifyFolder, stripTop, ignoreRules, isProtected, planUpdate, applyUpdate, folderVersion, folderPermission } from '../../utils/folder-update.js';

const bytes = (text) => new TextEncoder().encode(text);
const text = (data) => new TextDecoder().decode(data);
const notFound = (name) => Object.assign(new Error(`${name} not found`), { name: 'NotFoundError' });

// A folder: { 'a.js': 'text', 'utils/b.js': 'text' }. `failWrite`: a path whose write fails (once it is reached).
function makeFolder(files = {}, { failWrite = null, permission = 'granted' } = {}) {
  const directory = (name, path) => {
    const children = new Map();
    const handle = {
      kind: 'directory', name, children,
      async getDirectoryHandle(child, { create = false } = {}) {
        let found = children.get(child);
        if (!found && create) { found = directory(child, path + child + '/'); children.set(child, found); }
        if (!found || found.kind !== 'directory') throw notFound(child);
        return found;
      },
      async getFileHandle(child, { create = false } = {}) {
        let found = children.get(child);
        if (!found && create) { found = file(child, path + child, new Uint8Array()); children.set(child, found); }
        if (!found || found.kind !== 'file') throw notFound(child);
        return found;
      },
      async removeEntry(child) { if (!children.delete(child)) throw notFound(child); },
      async *entries() { for (const entry of [...children]) yield entry; },
      async queryPermission() { return permission; },
      async requestPermission() { return 'granted'; },
    };
    return handle;
  };
  const file = (name, path, data) => {
    const handle = {
      kind: 'file', name, data,
      async getFile() { return { arrayBuffer: async () => handle.data.slice().buffer }; },
      async createWritable() {
        let pending = null;
        return {
          async write(chunk) { if (path === failWrite) throw new Error(`disk full at ${path}`); pending = new Uint8Array(chunk); },
          async close() { handle.data = pending || new Uint8Array(); },
          async abort() {},
        };
      },
    };
    return handle;
  };
  const root = directory('tabazing', '');
  const put = (path, content) => {
    const parts = path.split('/');
    let at = root, prefix = '';
    for (const part of parts.slice(0, -1)) { prefix += part + '/'; if (!at.children.has(part)) at.children.set(part, directory(part, prefix)); at = at.children.get(part); }
    const name = parts[parts.length - 1];
    at.children.set(name, file(name, path, bytes(content)));
  };
  for (const [path, content] of Object.entries(files)) put(path, content);
  // Everything in it, as { path: text }.
  root.snapshot = () => {
    const out = {};
    const walk = (at, prefix) => { for (const [name, child] of at.children) child.kind === 'directory' ? walk(child, prefix + name + '/') : (out[prefix + name] = text(child.data)); };
    walk(root, '');
    return out;
  };
  return root;
}
const zipOf = (files) => new Map(Object.entries(files).map(([path, content]) => [path, content === null ? null : bytes(content)]));
const MANIFEST = (version) => JSON.stringify({ name: '__MSG_extensionName__', version });

describe('verifyFolder', () => {
  it('this copy’s folder: the same name and version in its manifest.json; a git checkout is said', async () => {
    expect(await verifyFolder(makeFolder({ 'manifest.json': MANIFEST('6.58.0') }), { name: '__MSG_extensionName__', version: '6.58.0' })).toEqual({ ok: true, error: '', git: false });
    expect(await verifyFolder(makeFolder({ 'manifest.json': MANIFEST('6.58.0'), '.git/HEAD': 'ref' }), { name: '__MSG_extensionName__', version: '6.58.0' })).toMatchObject({ ok: true, git: true });
  });

  it('another folder, or another version of it: refused', async () => {
    expect(await verifyFolder(makeFolder({ 'readme.txt': 'hi' }), { name: '__MSG_extensionName__', version: '6.58.0' })).toMatchObject({ ok: false, error: 'not-extension' });
    expect(await verifyFolder(makeFolder({ 'manifest.json': JSON.stringify({ name: 'Other', version: '6.58.0' }) }), { name: '__MSG_extensionName__', version: '6.58.0' })).toMatchObject({ ok: false, error: 'not-extension' });
    expect(await verifyFolder(makeFolder({ 'manifest.json': MANIFEST('6.40.0') }), { name: '__MSG_extensionName__', version: '6.58.0' })).toMatchObject({ ok: false, error: 'other-version', version: '6.40.0' });
  });
});

describe('what is left alone', () => {
  it('stripTop takes off the folder GitHub puts the files in, and drops what climbs out', () => {
    expect([...stripTop(zipOf({ 'tabazing-master/manifest.json': '{}', 'tabazing-master/utils/a.js': '', 'tabazing-master/../evil.js': '' })).keys()]).toEqual(['manifest.json', 'utils/a.js']);
    expect([...stripTop(zipOf({ 'manifest.json': '{}', 'utils/a.js': '' })).keys()]).toEqual(['manifest.json', 'utils/a.js']);
  });

  it('isProtected: .git, node_modules, dist, coverage, dot folders and the ignored', () => {
    const rules = ignoreRules('node_modules/\n# a comment\n*.log\n/build/\n!keep.log\n');
    for (const path of ['.git/config', '.git', 'node_modules/x/index.js', 'dist/firefox/manifest.json', 'coverage/index.html', '.vscode/settings.json', 'debug.log', 'utils/debug.log', 'build/out.js']) {
      expect(isProtected(path, rules), path).toBe(true);
    }
    for (const path of ['manifest.json', 'utils/zip.js', '.gitignore', 'tests/utils/build/a.js', 'distance.js']) expect(isProtected(path, rules), path).toBe(false);
  });
});

describe('planUpdate', () => {
  it('writes what is new or changed, counts what is the same, and removes only what went from the repository’s folders', async () => {
    const folder = makeFolder({
      'manifest.json': MANIFEST('6.58.0'), 'switcher.js': 'same', 'utils/old.js': 'gone upstream', 'utils/zip.js': 'old',
      'notes-of-mine/todo.txt': 'mine', 'my-notes.txt': 'mine', 'stale.js': 'gone upstream',
      '.git/HEAD': 'ref', 'node_modules/x/index.js': 'x', 'dist/firefox/manifest.json': '{}',
    });
    const zip = zipOf({ 'manifest.json': MANIFEST('6.59.0'), 'switcher.js': 'same', 'utils/zip.js': 'new', 'utils/updater.js': 'added', '.gitignore': 'node_modules/\ndist/\n', 'big.bin': null });
    const plan = await planUpdate(folder, zip);
    expect(plan.write.sort()).toEqual(['.gitignore', 'manifest.json', 'utils/updater.js', 'utils/zip.js']);
    expect(plan.remove.sort()).toEqual(['stale.js', 'utils/old.js']);
    expect(plan.same).toBe(1);
  });
});

describe('applyUpdate', () => {
  const start = () => makeFolder({ 'manifest.json': MANIFEST('6.58.0'), 'a.js': 'old a', 'utils/b.js': 'old b', 'utils/gone.js': 'gone', '.git/HEAD': 'ref' });
  const zip = zipOf({ 'manifest.json': MANIFEST('6.59.0'), 'a.js': 'new a', 'utils/b.js': 'new b', 'utils/c.js': 'new c' });

  it('writes the plan, says how far it is, and keeps copies of what it changed', async () => {
    const folder = start();
    const rollback = makeFolder({ 'left-from-before': 'x' });
    const plan = await planUpdate(folder, zip);
    const progress = [];
    expect(await applyUpdate(folder, zip, plan, { rollback, onProgress: (done, total) => progress.push(`${done}/${total}`) })).toEqual({ written: 4, removed: 1 });
    expect(folder.snapshot()).toEqual({ 'manifest.json': MANIFEST('6.59.0'), 'a.js': 'new a', 'utils/b.js': 'new b', 'utils/c.js': 'new c', '.git/HEAD': 'ref' });
    expect(progress).toEqual(['1/5', '2/5', '3/5', '4/5', '5/5']);
    expect(Object.keys(rollback.snapshot()).sort()).toEqual(['a.js', 'manifest.json', 'utils%2Fb.js', 'utils%2Fgone.js']); // (the last run's copies gone)
    expect(await folderVersion(folder)).toBe('6.59.0');
  });

  it('a failure half way puts every file back as it was (changed ones restored, new ones removed)', async () => {
    const before = start().snapshot();
    const folder = makeFolder(before, { failWrite: 'utils/c.js' });
    const plan = await planUpdate(folder, zip);
    plan.write.sort((first, second) => (first === 'utils/c.js') - (second === 'utils/c.js')); // (it fails last: the others are written first)
    const failure = await applyUpdate(folder, zip, plan, { rollback: makeFolder() }).catch((error) => error);
    expect(failure.message).toBe('disk full at utils/c.js');
    expect(failure.rolledBack).toBe(true);
    expect(folder.snapshot()).toEqual(before);
  });

  it('a removal that fails is put back too; a copy that can’t be read back says the rollback failed', async () => {
    const before = start().snapshot();
    const folder = makeFolder(before);
    const plan = await planUpdate(folder, zip);
    plan.remove.push('utils/never-there.js');
    const failure = await applyUpdate(folder, zip, plan, { rollback: makeFolder() }).catch((error) => error);
    expect(failure.rolledBack).toBe(true);
    expect(folder.snapshot()).toEqual(before);

    const broken = makeFolder(before, { failWrite: 'utils/c.js' });
    const rollback = makeFolder();
    const planned = await planUpdate(broken, zip);
    planned.write.sort((first, second) => (first === 'utils/c.js') - (second === 'utils/c.js'));
    const realGet = rollback.getFileHandle;
    rollback.getFileHandle = (name, options) => (options && options.create ? realGet.call(rollback, name, options) : Promise.reject(notFound(name)));
    expect((await applyUpdate(broken, zip, planned, { rollback }).catch((error) => error)).rolledBack).toBe(false);
  });
});

describe('folderPermission', () => {
  it('asks only when told to (from a click)', async () => {
    expect(await folderPermission(makeFolder({}, { permission: 'prompt' }))).toBe('prompt');
    expect(await folderPermission(makeFolder({}, { permission: 'prompt' }), { ask: true })).toBe('granted');
    expect(await folderPermission(null)).toBe('none');
  });
});
