import { describe, it, expect, vi } from 'vitest';
import { pictureName, sendToEditor, takePicture, dataUrlPicture } from '../../../utils/photo-editor/handoff.js';

vi.mock('../../../utils/studio-handoff.js', () => ({ putFile: async (blob, parts) => `file:${parts.name}:${blob.size}` }));

describe('pictures sent to the photo editor', () => {
  it('are named from the name given, else from the URL', () => {
    expect(pictureName('https://example.com/photos/My%20Cat.JPG?size=2')).toEqual({ name: 'My Cat', extension: 'jpg' });
    expect(pictureName('https://example.com/a.png', 'holiday.webp')).toEqual({ name: 'holiday', extension: 'webp' });
    expect(pictureName('data:image/png;base64,AAAA')).toEqual({ name: 'image', extension: '' });
    expect(pictureName('https://example.com/')).toEqual({ name: 'image', extension: '' });
  });
  it('are read from data: URLs, unless too large', () => {
    const picture = dataUrlPicture('data:image/png;base64,iVBORw0KGgo=', 1000);
    expect(picture.ok).toBe(true);
    expect(picture.blob.type).toBe('image/png');
    expect(dataUrlPicture('data:text/plain,hi', 1000).ok).toBe(false);
    expect(dataUrlPicture(`data:image/png;base64,${'A'.repeat(2000)}`, 1000)).toEqual({ ok: false, tooLarge: true });
  });
  it('open the editor next to the tab at once, which then takes the picture once', async () => {
    const blob = new Blob(['picture'], { type: 'image/png' });
    const create = vi.spyOn(chrome.tabs, 'create');
    const tab = await sendToEditor(async () => ({ ok: true, blob }), { url: 'https://example.com/cat.png', from: { id: 7, windowId: 1, index: 2 } });
    const key = new URL(tab.url).searchParams.get('pending');
    expect(tab.url).toContain('markup/photo-editor.html?pending=');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ windowId: 1, index: 3, openerTabId: 7, active: true }));
    expect(await takePicture(key)).toEqual({ ok: true, file: 'file:cat:7' });
    expect(await takePicture(key)).toEqual({ ok: false, reason: 'gone' });
  });
  it('say why a picture couldn’t be fetched', async () => {
    const tooLarge = await sendToEditor(async () => ({ ok: false, tooLarge: true }));
    expect(await takePicture(new URL(tooLarge.url).searchParams.get('pending'))).toEqual({ ok: false, reason: 'too-large' });
    const failing = await sendToEditor(async () => { throw new Error('offline'); });
    expect(await takePicture(new URL(failing.url).searchParams.get('pending'))).toEqual({ ok: false, reason: 'unreadable' });
    expect(await takePicture(undefined)).toEqual({ ok: false, reason: 'gone' });
  });
});
