// The photo editor's work kept on this computer (IndexedDB) as it goes, so a refresh or a closed tab loses nothing: the
// picture's layers (pixels as PNG files, texts and shapes as they are), its size and name. One session at a time; one too
// big to keep (SESSION_BYTES_MAX) isn't kept.
const DATABASE = 'photo-editor';
const STORE = 'session';
const KEY = 'current';
export const SESSION_BYTES_MAX = 150 * 1024 * 1024;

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
  } finally {
    database.close();
  }
}

/**
 * The layers as they are kept: pixels as files (`encode(canvas)` → a PNG blob, which the page can remember for canvases
 * it already made one of), the rest as it is → { layers, bytes }.
 */
export async function keptLayers(layers, encode) {
  let bytes = 0;
  const kept = [];
  for (const layer of layers) {
    const { canvas, ...rest } = layer;
    if (layer.kind === 'raster') {
      const blob = await encode(canvas);
      bytes += blob.size;
      kept.push({ ...rest, blob });
    } else kept.push({ ...rest, matrix: [...layer.matrix] });
  }
  return { layers: kept, bytes };
}

/** Keeps the session ({ name, width, height, activeLayerId, layers: keptLayers' }) → false when too big to. */
export async function saveSession(session, bytes) {
  if (bytes > SESSION_BYTES_MAX) { await clearSession(); return false; }
  await withStore('readwrite', (store) => store.put({ ...session, savedAt: Date.now() }, KEY));
  return true;
}

/** The session kept, or null. */
export async function loadSession() {
  const session = await withStore('readonly', (store) => store.get(KEY)).catch(() => null);
  if (!session || !Array.isArray(session.layers) || !session.layers.length || !(session.width > 0) || !(session.height > 0)) return null;
  return session;
}

export const clearSession = () => withStore('readwrite', (store) => store.delete(KEY)).catch(() => {});

/** How much the kept session takes, in bytes (its layers' files and the rest as JSON); 0 when there is none (Settings -> Storage). */
export async function sessionBytes() {
  if (typeof indexedDB === 'undefined') return 0;
  const session = await withStore('readonly', (store) => store.get(KEY)).catch(() => null);
  if (!session || !Array.isArray(session.layers)) return 0;
  let bytes = 0;
  for (const layer of session.layers) {
    const { blob, ...rest } = layer || {};
    bytes += (blob && blob.size) || 0;
    bytes += JSON.stringify(rest).length;
  }
  return bytes;
}
