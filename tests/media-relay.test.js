// media-relay.js: passes media-hook.js's reports (a DOM event with a JSON string) to the background.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, LIMITS } from '../utils/constants.js';

const SOURCE = readFileSync(resolve(process.cwd(), 'media-relay.js'), 'utf8');
const load = () => new Function(SOURCE)();
const EXTENSION_ID = chrome.runtime.id;
const report = (detail) => document.dispatchEvent(new CustomEvent('tabazing:media', { detail }));
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]);
const PLAYING = JSON.stringify({ v: 2, media: true, playing: true, kind: 'video', title: 'A', artist: '', canPrevious: false, canNext: false, muted: false });

function unload() {
  const relay = window.__tabazingMedia;
  if (relay) { document.removeEventListener('tabazing:media', relay.onMedia, true); document.removeEventListener('tabazing:media-sync', relay.onSync, true); document.removeEventListener('tabazing:found', relay.onFound, true); document.removeEventListener('tabazing:media-page', relay.onPage, true); document.removeEventListener('tabazing:picture-in-picture-config-request', relay.onConfigRequest, true); chrome.storage.onChanged.removeListener(relay.onStorage); }
  delete window.__tabazingMedia;
}
beforeEach(() => load());
afterEach(() => { unload(); chrome.runtime.id = EXTENSION_ID; });

describe('media-relay.js', () => {
  it('repeats MESSAGE.MEDIA and the size limit verbatim (it cannot import them)', () => {
    expect(SOURCE).toContain(`'${MESSAGE.MEDIA}'`);
    expect(SOURCE).toContain(`const MAX_STATE_LENGTH = ${LIMITS.MEDIA_STATE_MAX};`);
    expect(SOURCE).toContain(`'${MESSAGE.MEDIA_FOUND}'`);
    expect(SOURCE).toContain(`const PAGE_MESSAGE = '${MESSAGE.MEDIA_PAGE}';`);
    expect(SOURCE).toContain(`const MAX_REPORT_LENGTH = ${LIMITS.MEDIA_REPORT_MAX};`);
  });

  it('passes on what the page\'s own player asked for or showed, as is, dropping what isn\'t text or is too long', () => {
    const page = (detail) => document.dispatchEvent(new CustomEvent('tabazing:media-page', { detail }));
    page('{"v":6,"drm":["com.widevine.alpha"]}');
    page({ drm: [] });
    page('x'.repeat(LIMITS.MEDIA_REPORT_MAX + 1));
    expect(sent()).toEqual([{ type: MESSAGE.MEDIA_PAGE, report: '{"v":6,"drm":["com.widevine.alpha"]}' }]);
  });

  it('passes the deep search\'s reports on as is, dropping what isn\'t text or is too long', () => {
    const found = (detail) => document.dispatchEvent(new CustomEvent('tabazing:found', { detail }));
    found('{"urls":["https://a.test/v.mp4"]}');
    found({ urls: [] });
    found('x'.repeat(LIMITS.MEDIA_REPORT_MAX + 1));
    expect(sent()).toEqual([{ type: MESSAGE.MEDIA_FOUND, report: '{"urls":["https://a.test/v.mp4"]}' }]);
  });

  it('sends each report\'s text, as is, to the background', () => {
    report(PLAYING);
    report(JSON.stringify({ v: 2, media: false }));
    expect(sent()).toEqual([{ type: MESSAGE.MEDIA, state: PLAYING }, { type: MESSAGE.MEDIA, state: '{"v":2,"media":false}' }]);
  });

  it('the same text twice in a row is sent once', () => {
    report(PLAYING);
    report(PLAYING);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('after a sync (the background forgot what it knew), the same text is sent again', () => {
    report(PLAYING);
    document.dispatchEvent(new CustomEvent('tabazing:media-sync'));
    report(PLAYING);
    report(PLAYING);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('drops what isn\'t a string, an empty one, and one over the limit', () => {
    report({ media: true });
    report(null);
    report('');
    report('x'.repeat(LIMITS.MEDIA_STATE_MAX + 1));
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    const atLimit = (length) => JSON.stringify({ v: 2, pad: 'x'.repeat(length - '{"v":2,"pad":""}'.length) }); // valid JSON, n characters
    expect(atLimit(LIMITS.MEDIA_STATE_MAX)).toHaveLength(LIMITS.MEDIA_STATE_MAX);
    report(atLimit(LIMITS.MEDIA_STATE_MAX + 1));
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    report(atLimit(LIMITS.MEDIA_STATE_MAX));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('a failed send (the worker restarting) is swallowed', async () => {
    chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist.'));
    report(PLAYING);
    await Promise.resolve();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('an orphaned copy (extension reloaded) sends nothing and unhooks itself', () => {
    const remove = vi.spyOn(document, 'removeEventListener');
    chrome.runtime.id = undefined;
    report(PLAYING);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('tabazing:media', window.__tabazingMedia.onMedia, true);
  });

  describe('idempotence', () => {
    it('a second copy is a no-op while the first is alive', () => {
      const first = window.__tabazingMedia;
      load();
      expect(window.__tabazingMedia).toBe(first);
      report(PLAYING);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('replaces an orphaned copy and removes its listener', () => {
      const old = window.__tabazingMedia;
      chrome.runtime.id = undefined;
      const remove = vi.spyOn(document, 'removeEventListener');
      load();
      expect(window.__tabazingMedia).not.toBe(old);
      expect(remove).toHaveBeenCalledWith('tabazing:media', old.onMedia, true);
      expect(remove).toHaveBeenCalledWith('tabazing:media-sync', old.onSync, true);
      expect(remove).toHaveBeenCalledWith('tabazing:found', old.onFound, true);
      chrome.runtime.id = EXTENSION_ID;
      report(PLAYING);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });
  });
});

describe('media-relay.js and media-hook.js versions', () => {
  it('drops reports from hooks older than version 2 (left in pages open from before an update), and broken JSON', () => {
    report(JSON.stringify({ media: true, playing: true, kind: 'video', title: 'old rules', artist: '', canPrevious: false, canNext: false, muted: false }));
    report(JSON.stringify({ v: 1, media: false }));
    report('{not json');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    report(PLAYING);
    expect(sent()).toEqual([{ type: MESSAGE.MEDIA, state: PLAYING }]);
  });

  it('asks the page\'s hook for everything again when it starts (after an install, update or reload)', () => {
    unload();
    const asked = vi.fn();
    document.addEventListener('tabazing:media-sync', asked);
    load();
    document.removeEventListener('tabazing:media-sync', asked);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe('media-relay.js and the picture in picture settings', () => {
  const answers = [];
  const onAnswer = (event) => answers.push(JSON.parse(event.detail));
  const ask = () => document.dispatchEvent(new CustomEvent('tabazing:picture-in-picture-config-request'));
  beforeEach(() => { answers.length = 0; document.addEventListener('tabazing:picture-in-picture-config', onAnswer); });
  afterEach(() => document.removeEventListener('tabazing:picture-in-picture-config', onAnswer));

  it('answers the hook with the settings (skip buttons on, automatic picture in picture off by default), then follows them', async () => {
    ask();
    await vi.waitFor(() => expect(answers).toEqual([{ skipButtons: true, everywhere: false }]));
    await chrome.storage.local.set({ prefs: { pictureInPictureSkipButtons: false, pictureInPictureEverywhere: true } });
    expect(answers.at(-1)).toEqual({ skipButtons: false, everywhere: true });
    await chrome.storage.local.set({ prefs: { pictureInPictureSkipButtons: false, pictureInPictureEverywhere: true, theme: 'dark' } });
    expect(answers).toHaveLength(2); // unchanged for the hook: nothing said
    ask();
    expect(answers.at(-1)).toEqual({ skipButtons: false, everywhere: true }); // known: said at once
  });

  it('reads the stored settings, and says nothing before the hook asks', async () => {
    await chrome.storage.local.set({ prefs: { pictureInPictureEverywhere: true } });
    expect(answers).toEqual([]);
    ask();
    await vi.waitFor(() => expect(answers).toEqual([{ skipButtons: true, everywhere: true }]));
  });
});