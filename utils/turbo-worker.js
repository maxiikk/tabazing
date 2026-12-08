// Turbo mode's file (a worker: utils/turbo-file.js starts it). The file is made in the extension's private storage (the
// origin private file system) at the full size of the download before a byte comes (the "empty file made up front"), so
// that each connection writes its part in place, at its offset, without the file growing or being copied as it fills.
// Only a worker may hold a file's synchronous handle, which writes at any offset at once.

const handles = new Map(); // name -> its FileSystemSyncAccessHandle

async function open(name, size) {
  if (handles.has(name)) return handles.get(name).getSize();
  const root = await navigator.storage.getDirectory();
  const file = await root.getFileHandle(name, { create: true });
  const handle = await file.createSyncAccessHandle();
  if (handle.getSize() !== size) handle.truncate(size);
  handles.set(name, handle);
  return handle.getSize();
}
function close(name) {
  const handle = handles.get(name);
  if (!handle) return;
  try { handle.flush(); } catch {}
  handle.close();
  handles.delete(name);
}

self.onmessage = async ({ data }) => {
  const { id, command, name } = data || {};
  try {
    let value = null;
    if (command === 'open') value = await open(name, data.size);
    else if (command === 'write') {
      const handle = handles.get(name);
      if (!handle) throw new Error('not open');
      value = handle.write(data.bytes, { at: data.at });
    } else if (command === 'flush') handles.get(name)?.flush();
    else if (command === 'close') close(name);
    else if (command === 'remove') {
      close(name);
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(name).catch(() => {});
    }
    self.postMessage({ id, ok: true, value });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
