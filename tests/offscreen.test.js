import { describe, it, expect, vi } from 'vitest';
import { MESSAGE } from '../utils/constants.js';

describe('the offscreen document (offscreen.js)', () => {
  it('reads HTML and plays the chime for the background only, answering the chime once it has played', async () => {
    await import('../offscreen.js');
    const sender = { id: chrome.runtime.id };
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.WATCH_PARSE, html: '<title>Kettle</title><p id="price">70 €</p>', selector: '#price' }, sender, respond);
    expect(respond).toHaveBeenCalledWith({ text: '70 €', title: 'Kettle' });
    respond.mockClear();
    const [async] = chrome.runtime.onMessage._emit({ type: MESSAGE.OFFSCREEN_CHIME }, sender, respond);
    expect(async).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    respond.mockClear();
    chrome.runtime.onMessage._emit({ type: MESSAGE.OFFSCREEN_CHIME }, { id: 'someone-else' }, respond);
    await Promise.resolve();
    expect(respond).not.toHaveBeenCalled();
  });
});
