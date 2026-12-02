// utils/picture-in-picture.js: which video goes into picture in picture (run in the page's main world), and asking every
// frame of a tab for the best one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pictureInPicture, pagePictureInPicture } from '../../utils/picture-in-picture.js';

const MARK = Symbol.for('tabazing.pictureInPicture');
const HOOK = Symbol.for('tabazing.media');

// A video in the page: where it is on screen, whether it plays and with sound.
function addVideo({ bounds = [0, 0, 320, 180], paused = true, muted = false, readyState = 4, src = '', parent = document.body } = {}) {
  const video = document.createElement('video');
  const [left, top, width, height] = bounds;
  video.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height });
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
  Object.defineProperty(video, 'ended', { configurable: true, get: () => false });
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => readyState });
  Object.defineProperty(video, 'currentSrc', { configurable: true, get: () => src });
  video.muted = muted;
  video.requestPictureInPicture = vi.fn(async () => { showing = video; });
  parent.append(video);
  return video;
}
let showing = null;

beforeEach(() => {
  showing = null;
  document.body.replaceChildren();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true });
  Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => showing });
  document.exitPictureInPicture = vi.fn(async () => { showing = null; });
  HTMLVideoElement.prototype.requestPictureInPicture = vi.fn();
});
afterEach(() => {
  delete document.pictureInPictureEnabled;
  delete document.pictureInPictureElement;
  delete document.exitPictureInPicture;
  delete HTMLVideoElement.prototype.requestPictureInPicture;
  delete window[MARK];
  delete window[HOOK];
});

describe('pagePictureInPicture: the video', () => {
  it('prefers the video playing with sound, then a playing one, then the biggest loaded one in view', async () => {
    const big = addVideo({ bounds: [0, 0, 1000, 600] });
    const muted = addVideo({ paused: false, muted: true });
    const loud = addVideo({ paused: false, bounds: [0, 0, 100, 60] });
    expect(pagePictureInPicture('survey', {})).toEqual({ inPicture: false, rank: 3, area: 6000, videos: 3, enabled: true });
    expect(await pagePictureInPicture('enter', {})).toBe('entered');
    expect(loud.requestPictureInPicture).toHaveBeenCalled();
    loud.remove();
    expect(pagePictureInPicture('survey', {}).rank).toBe(2);
    muted.remove();
    showing = null;
    expect(await pagePictureInPicture('enter', {})).toBe('entered');
    expect(big.requestPictureInPicture).toHaveBeenCalled();
  });

  it('of two paused ones, the bigger part in view wins; one out of view or not loaded is not ready', async () => {
    const small = addVideo({ bounds: [0, 0, 200, 100] });
    const offscreen = addVideo({ bounds: [0, 2000, 1200, 700] });
    await pagePictureInPicture('enter', {});
    expect(small.requestPictureInPicture).toHaveBeenCalled();
    expect(offscreen.requestPictureInPicture).not.toHaveBeenCalled();
    document.body.replaceChildren();
    addVideo({ readyState: 0 });
    expect(await pagePictureInPicture('enter', {})).toBe('not-ready');
    document.body.replaceChildren();
    expect(await pagePictureInPicture('enter', {})).toBe('none');
  });

  it('finds a video in an open shadow root, and those the media hook heard play', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const inShadow = addVideo({ paused: false, parent: host.attachShadow({ mode: 'open' }) });
    expect(pagePictureInPicture('survey', {})).toMatchObject({ rank: 3, videos: 1 });
    const detached = addVideo({ paused: false, bounds: [0, 0, 900, 500] });
    detached.remove();
    window[HOOK] = { videos: () => [detached] };
    expect(pagePictureInPicture('survey', {}).videos).toBe(2);
    await pagePictureInPicture('enter', {});
    expect(detached.requestPictureInPicture).toHaveBeenCalled();
    expect(inShadow.requestPictureInPicture).not.toHaveBeenCalled();
  });

  it('takes a site’s disablePictureInPicture off', async () => {
    const video = addVideo({ paused: false });
    video.setAttribute('disablepictureinpicture', '');
    video.disablePictureInPicture = true;
    expect(await pagePictureInPicture('enter', {})).toBe('entered');
    expect(video.hasAttribute('disablepictureinpicture')).toBe(false);
    expect(video.disablePictureInPicture).toBe(false);
  });

  it('toggle: a second request closes it; the video right-clicked takes the place of another one', async () => {
    const first = addVideo({ paused: false, src: 'https://a.test/first.mp4' });
    const second = addVideo({ src: 'https://a.test/second.mp4' });
    expect(await pagePictureInPicture('toggle', {})).toBe('entered');
    expect(showing).toBe(first);
    expect(pagePictureInPicture('survey', {}).inPicture).toBe(true);
    expect(await pagePictureInPicture('toggle', { srcUrl: 'https://a.test/second.mp4' })).toBe('entered');
    expect(showing).toBe(second);
    expect(await pagePictureInPicture('toggle', { srcUrl: 'https://a.test/second.mp4' })).toBe('exited');
    expect(showing).toBe(null);
    expect(await pagePictureInPicture('exit', {})).toBe('idle');
  });

  it('auto: marks the video it opened; an auto exit closes only that one', async () => {
    const video = addVideo({ paused: false });
    expect(await pagePictureInPicture('enter', { auto: true })).toBe('entered');
    expect(window[MARK]).toBe(video);
    expect(await pagePictureInPicture('toggle', {})).toBe('exited');
    expect(await pagePictureInPicture('enter', {})).toBe('entered'); // opened by hand: not marked
    expect(window[MARK]).toBeUndefined();
    expect(await pagePictureInPicture('exit', { auto: true })).toBe('idle');
    expect(showing).toBe(video);
    expect(await pagePictureInPicture('exit', {})).toBe('exited');
  });

  it('says why it could not: blocked, no gesture, not ready, failed', async () => {
    const video = addVideo({ paused: false });
    const refuse = (name) => { video.requestPictureInPicture = vi.fn(async () => { throw Object.assign(new Error(name), { name }); }); };
    for (const [name, result] of [['NotAllowedError', 'denied'], ['InvalidStateError', 'not-ready'], ['NotSupportedError', 'blocked'], ['SecurityError', 'blocked'], ['AbortError', 'failed']]) {
      refuse(name);
      expect(await pagePictureInPicture('enter', { auto: true }), name).toBe(result);
      expect(window[MARK], name).toBeUndefined();
    }
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: false });
    expect(await pagePictureInPicture('enter', {})).toBe('blocked');
    expect(pagePictureInPicture('survey', {}).enabled).toBe(false);
  });
});

describe('pictureInPicture: the tab', () => {
  const call = (index) => chrome.scripting.executeScript.mock.calls[index][0];
  const survey = (frameId, result) => ({ frameId, result: { inPicture: false, rank: 0, area: 0, videos: 0, enabled: true, ...result } });

  it('with a frame: that frame only, started at once', async () => {
    chrome.scripting.executeScript.mockResolvedValue([{ result: 'entered' }]);
    const request = pictureInPicture(4, 'enter', { frameId: 2, auto: true });
    expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1); // (inside the click: before any await)
    expect(await request).toBe('entered');
    expect(call(0)).toEqual({ target: { tabId: 4, frameIds: [2] }, world: 'MAIN', func: pagePictureInPicture, args: ['enter', { srcUrl: '', auto: true }] });
  });

  it('without one: every frame is asked, and the best one enters (rank, then area, then the top frame)', async () => {
    chrome.scripting.executeScript
      .mockResolvedValueOnce([survey(0, { rank: 1, area: 9000, videos: 1 }), survey(3, { rank: 3, area: 100, videos: 1 }), survey(5, { rank: 3, area: 400, videos: 1 })])
      .mockResolvedValueOnce([{ frameId: 5, result: 'entered' }]);
    expect(await pictureInPicture(4)).toBe('entered');
    expect(call(0)).toMatchObject({ target: { tabId: 4, allFrames: true }, args: ['survey', { srcUrl: '', auto: false }] });
    expect(call(1)).toMatchObject({ target: { tabId: 4, frameIds: [5] }, args: ['enter', { srcUrl: '', auto: false }] });
  });

  it('toggle closes it in the frames where it is open; exit with nothing open is idle', async () => {
    chrome.scripting.executeScript
      .mockResolvedValueOnce([survey(0, { rank: 3, videos: 1 }), survey(7, { inPicture: true, videos: 1 })])
      .mockResolvedValueOnce([{ frameId: 7, result: 'exited' }]);
    expect(await pictureInPicture(4)).toBe('exited');
    expect(call(1)).toMatchObject({ target: { tabId: 4, frameIds: [7] }, args: ['exit', expect.any(Object)] });
    chrome.scripting.executeScript.mockResolvedValueOnce([survey(0, { rank: 3, videos: 1 })]);
    expect(await pictureInPicture(4, 'exit')).toBe('idle');
  });

  it('no video, a video not ready, a page that blocks it, a tab it can’t script in', async () => {
    chrome.scripting.executeScript.mockResolvedValueOnce([survey(0, {})]);
    expect(await pictureInPicture(4)).toBe('none');
    chrome.scripting.executeScript.mockResolvedValueOnce([survey(0, { videos: 2 })]);
    expect(await pictureInPicture(4)).toBe('not-ready');
    chrome.scripting.executeScript.mockResolvedValueOnce([survey(0, { rank: 2, videos: 1, enabled: false })]);
    expect(await pictureInPicture(4)).toBe('blocked');
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
    expect(await pictureInPicture(4)).toBe('blocked');
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('No frame'));
    expect(await pictureInPicture(4, 'enter', { frameId: 1 })).toBe('blocked');
    chrome.scripting.executeScript.mockResolvedValueOnce([]);
    expect(await pictureInPicture(4, 'enter', { frameId: 1 })).toBe('failed');
  });

  it('topFirst: the top frame at once; every frame only when it has no video', async () => {
    chrome.scripting.executeScript.mockResolvedValueOnce([{ frameId: 0, result: 'entered' }]);
    expect(await pictureInPicture(4, 'toggle', { topFirst: true })).toBe('entered');
    expect(call(0)).toMatchObject({ target: { tabId: 4, frameIds: [0] }, args: ['toggle', expect.any(Object)] });
    chrome.scripting.executeScript.mockClear();
    chrome.scripting.executeScript
      .mockResolvedValueOnce([{ frameId: 0, result: 'none' }])
      .mockResolvedValueOnce([survey(0, {}), survey(2, { rank: 3, videos: 1 })])
      .mockResolvedValueOnce([{ frameId: 2, result: 'entered' }]);
    expect(await pictureInPicture(4, 'toggle', { topFirst: true })).toBe('entered');
    expect(call(2)).toMatchObject({ target: { tabId: 4, frameIds: [2] } });
  });
});
