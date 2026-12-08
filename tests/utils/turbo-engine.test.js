import { describe, it, expect } from 'vitest';
import { runTurbo, TurboStopped } from '../../utils/turbo-engine.js';

const SIZE = 20000;
const source = Uint8Array.from({ length: SIZE }, (_, index) => (index * 7) % 251);

// A server that serves byte ranges of `source`, `chunk` bytes at a time; `drop(range)` may cut a part short once.
function server({ chunk = 1000, etag = '"one"', drop = () => false, status } = {}) {
  const asked = [];
  const fetch = async (url, { headers, signal }) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(headers.Range).map(Number);
    asked.push({ from, to, ifRange: headers['If-Range'] });
    if (status) return { status, headers: { get: () => '' } };
    if (headers['If-Range'] && headers['If-Range'] !== etag) return { status: 200, headers: { get: () => '' } };
    const cut = drop({ from, to });
    let position = from;
    return {
      status: 206,
      headers: { get: (name) => (name === 'content-range' ? `bytes ${from}-${to}/${SIZE}` : '') },
      body: {
        getReader: () => ({
          read: async () => {
            await Promise.resolve();
            if (signal.aborted || position > to || (cut && position - from >= cut)) return { done: true };
            const bytes = source.slice(position, Math.min(to + 1, position + chunk));
            position += bytes.length;
            return { done: false, value: bytes };
          },
          releaseLock() {},
        }),
      },
    };
  };
  return { fetch, asked };
}
function memoryFile() {
  const bytes = new Uint8Array(SIZE); // (made at its full size up front, as utils/turbo-file.js does)
  return { bytes, write: async (at, part) => { bytes.set(part, at); }, flush: async () => {} };
}
let clock = 0;
const options = (extra) => ({ connections: 2, maxConnections: 4, minSegment: 1000, sleep: async () => {}, now: () => (clock += 500), ...extra });

describe('turbo', () => {
  it('reads the parts side by side into their places, the file the same byte for byte', async () => {
    const { fetch, asked } = server();
    const file = memoryFile();
    const saves = [];
    const segments = await runTurbo({ url: 'https://files.test/a.bin', size: SIZE, etag: '"one"' }, options({ fetch, file, onSave: (parts) => saves.push(parts) }));
    expect(file.bytes).toEqual(source);
    expect(segments.every((segment) => segment.position === segment.end)).toBe(true);
    expect(asked.every((request) => request.ifRange === '"one"')).toBe(true);
    expect(segments.length).toBeGreaterThan(2); // (the connections that finished first took half of what others had left)
    expect(saves.length).toBeGreaterThan(0);
  });

  it('a file that takes the bytes it is given (as the worker’s does, their buffer moved to it) is still filled whole', async () => {
    const { fetch } = server();
    const file = memoryFile();
    const write = file.write;
    file.write = async (at, part) => { await write(at, part.slice()); structuredClone(part.buffer, { transfer: [part.buffer] }); };
    await runTurbo({ url: 'https://files.test/a.bin', size: SIZE, etag: '"one"' }, options({ fetch, file }));
    expect(file.bytes).toEqual(source);
  });

  it('a part that breaks is asked again from where it stopped', async () => {
    let dropped = false;
    const { fetch, asked } = server({ drop: ({ from }) => (from === 0 && !dropped ? ((dropped = true), 3000) : false) });
    const file = memoryFile();
    await runTurbo({ url: 'https://files.test/a.bin', size: SIZE, etag: '"one"' }, options({ fetch, file }));
    expect(file.bytes).toEqual(source);
    expect(asked.some((request) => request.from === 3000)).toBe(true);
  });

  it('goes on from saved parts, asking only for what is left', async () => {
    const { fetch, asked } = server();
    const file = memoryFile();
    file.bytes.set(source.subarray(0, 10000));
    const saved = [{ start: 0, end: 10000, position: 10000 }, { start: 10000, end: SIZE, position: 10000 }];
    await runTurbo({ url: 'https://files.test/a.bin', size: SIZE, etag: '"one"', segments: saved }, options({ fetch, file, connections: 1, maxConnections: 1 }));
    expect(file.bytes).toEqual(source);
    expect(Math.min(...asked.map((request) => request.from))).toBe(10000);
  });

  it('a file changed on the server, a part refused, or a stop end it', async () => {
    await expect(runTurbo({ url: 'https://files.test/a.bin', size: SIZE, etag: '"old"' }, options({ ...server(), file: memoryFile() }))).rejects.toMatchObject({ changed: true });
    await expect(runTurbo({ url: 'https://files.test/a.bin', size: SIZE }, options({ ...server({ status: 403 }), file: memoryFile() }))).rejects.toMatchObject({ status: 403 });
    const controller = new AbortController();
    controller.abort();
    await expect(runTurbo({ url: 'https://files.test/a.bin', size: SIZE }, options({ ...server(), file: memoryFile(), signal: controller.signal }))).rejects.toBeInstanceOf(TurboStopped);
  });
});
