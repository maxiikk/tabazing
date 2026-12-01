// utils/convert.js: the options convertMedia refuses (what converts to what: canConvert, in media-files.test.js).
// The conversions themselves need WebCodecs, which jsdom doesn't have: tests/e2e/convert.e2e.js runs them in Chrome.
import { describe, it, expect } from 'vitest';
import { convertMedia } from '../../utils/convert.js';

describe('convertMedia', () => {
  it('rejects a format it doesn’t know', async () => {
    await expect(convertMedia(new Blob(['x']), { to: 'avi' })).rejects.toThrow(new TypeError('Unknown format: avi'));
  });

  it('rejects with the reason of a signal already aborted, before reading the file', async () => {
    const controller = new AbortController();
    const reason = new Error('stopped');
    controller.abort(reason);
    await expect(convertMedia(new Blob(['x']), { to: 'mp4', signal: controller.signal })).rejects.toBe(reason);
  });
});
