import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { withOffscreen, OFFSCREEN_LINGER_MILLISECONDS } from '../../utils/offscreen.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('withOffscreen', () => {
  it('uses that overlap share one document, closed a moment after the last ends', async () => {
    let finishFirst;
    const first = withOffscreen(() => new Promise((resolve) => { finishFirst = resolve; }));
    const second = withOffscreen(async () => 'read');
    expect(await second).toBe('read');
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS * 2);
    expect(chrome.offscreen.closeDocument).not.toHaveBeenCalled();
    finishFirst('played');
    expect(await first).toBe('played');
    expect(chrome.offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(chrome.offscreen.createDocument).toHaveBeenCalledWith(expect.objectContaining({ url: 'markup/offscreen.html', reasons: ['DOM_PARSER', 'AUDIO_PLAYBACK', 'WORKERS', 'BLOBS'] }));
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS);
    expect(chrome.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });

  it('a use soon after keeps it open; one already open (Chrome says so) isn’t opened again', async () => {
    await withOffscreen(async () => {});
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS / 2);
    chrome.runtime.getContexts.mockResolvedValueOnce([{ contextType: 'OFFSCREEN_DOCUMENT' }]);
    await withOffscreen(async () => {});
    expect(chrome.offscreen.createDocument).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS / 2);
    expect(chrome.offscreen.closeDocument).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS);
    expect(chrome.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });

  it('“only a single offscreen document” (another opened it first) isn’t a failure; other errors are, and it still closes', async () => {
    chrome.offscreen.createDocument.mockRejectedValueOnce(new Error('Only a single offscreen document may be created.'));
    expect(await withOffscreen(async () => 'ok')).toBe('ok');
    chrome.offscreen.createDocument.mockRejectedValueOnce(new Error('broken'));
    await expect(withOffscreen(async () => 'never')).rejects.toThrow('broken');
    await vi.advanceTimersByTimeAsync(OFFSCREEN_LINGER_MILLISECONDS);
    expect(chrome.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });
});
