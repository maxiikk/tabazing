// Turbo mode's file, as the page that runs turbo downloads (utils/turbo-host.js) uses it: the worker that holds it
// (utils/turbo-worker.js) asked and answered by promises. One worker for every file.

let worker = null;
let next = 0;
const waiting = new Map(); // id -> { resolve, reject }

function ask(command, fields = {}, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./turbo-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const pending = waiting.get(data.id);
      if (!pending) return;
      waiting.delete(data.id);
      if (data.ok) pending.resolve(data.value); else pending.reject(new Error(data.error));
    };
    worker.onerror = (event) => {
      for (const pending of waiting.values()) pending.reject(new Error(event.message || 'the file worker failed'));
      waiting.clear();
      worker = null;
    };
  }
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, command, ...fields }, transfer);
  });
}

/** The file named `name` in the extension's private storage, made `size` bytes long (where it isn't yet): { write, flush, close }. */
export async function openTurboFile(name, size) {
  await ask('open', { name, size });
  return {
    write: (at, bytes) => {
      const copy = bytes.slice(); // (its buffer goes to the worker: the caller's own stays as it was)
      return ask('write', { name, at, bytes: copy }, [copy.buffer]);
    },
    flush: () => ask('flush', { name }),
    close: () => ask('close', { name }),
  };
}
/** The file as a File (closed first: a file a worker holds can't be read). */
export async function readTurboFile(name) {
  await ask('close', { name });
  const root = await navigator.storage.getDirectory();
  return (await root.getFileHandle(name)).getFile();
}
/** The file gone. */
export const removeTurboFile = (name) => ask('remove', { name }).catch(() => {});
/** Whether this browser lets a worker write a file of the private storage in place. */
export const canTurbo = () => typeof navigator !== 'undefined' && !!navigator.storage && typeof navigator.storage.getDirectory === 'function' && typeof Worker === 'function';
