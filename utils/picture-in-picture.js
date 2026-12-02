// Picture in picture: a tab's video popped out into a small window of its own, kept above every other window
// (the web's Picture-in-Picture API, Chrome only: Firefox gives pages and extensions none, so Windowful tabs
// offers it in Chrome alone). As the popular picture-in-picture extensions do: every frame of the tab is asked,
// the video playing with sound wins, else the one playing, else the biggest one in view; a site's
// disablePictureInPicture is taken off; and asking again closes the window.
//
// Chrome opens the window only within a click or key press. The switcher calls pictureInPicture() right in
// its click or key handler, the background in its right-click menu and shortcut listeners: Chrome passes
// that gesture on to the scripts chrome.scripting.executeScript runs then.

// What a request ends in: 'entered' / 'exited'; 'idle' (asked to leave, and nothing was in picture in
// picture); 'none' (no video); 'not-ready' (it hasn't loaded); 'blocked' (the site or the browser doesn't
// allow it); 'denied' (no click or key press to open it with); 'failed'.
export const PICTURE_IN_PICTURE_DONE = Object.freeze(['entered', 'exited', 'idle']);

// mode: 'toggle' (leave if a video of the tab is in picture in picture, else enter), 'enter' or 'exit'.
// options.frameId: that frame only (the one the player knows plays); else every frame is asked which has the
// best video. options.topFirst: the top frame is asked first, at once, and every frame only when it has no
// video (the background's listeners: their gesture may not outlast a first answer). options.srcUrl: the video
// right-clicked. options.auto: opened as the switcher leaves the tab (it closes when you come back); for
// 'exit', only such a window is closed.
// Its first executeScript call is made at once, inside the caller's gesture. Resolves to one of the results
// above; never rejects (a tab Chrome can't script in is 'blocked').
export function pictureInPicture(tabId, mode = 'toggle', options = {}) {
  const { frameId, srcUrl = '', auto = false, topFirst = false } = options;
  const run = (target, runMode) => chrome.scripting.executeScript({ target, world: 'MAIN', func: pagePictureInPicture, args: [runMode, { srcUrl, auto }] });
  const outcome = (results) => (Array.isArray(results) && results[0] && typeof results[0].result === 'string' ? results[0].result : 'failed');
  if (Number.isInteger(frameId) && frameId >= 0) return run({ tabId, frameIds: [frameId] }, mode).then(outcome, () => 'blocked');
  if (topFirst) {
    return run({ tabId, frameIds: [0] }, mode).then(outcome, () => 'blocked')
      .then((result) => (result === 'none' ? pictureInPicture(tabId, mode, { srcUrl, auto }) : result));
  }
  return run({ tabId, allFrames: true }, 'survey').then(async (results) => {
    const surveys = (Array.isArray(results) ? results : []).filter((entry) => entry && entry.result && typeof entry.result === 'object').map((entry) => ({ frameId: entry.frameId, ...entry.result }));
    const showing = surveys.filter((survey) => survey.inPicture);
    if (mode === 'exit' || (mode === 'toggle' && showing.length)) {
      if (!showing.length) return 'idle';
      const exits = await Promise.all(showing.map((survey) => run({ tabId, frameIds: [survey.frameId] }, 'exit').then(outcome, () => 'failed')));
      return exits.includes('exited') ? 'exited' : exits.includes('idle') ? 'idle' : 'failed';
    }
    const best = surveys.filter((survey) => survey.rank > 0)
      .sort((first, second) => (second.rank - first.rank) || (second.area - first.area) || ((first.frameId === 0) ? -1 : (second.frameId === 0) ? 1 : 0))[0];
    if (!best) return surveys.some((survey) => survey.videos > 0) ? 'not-ready' : 'none';
    if (!best.enabled) return 'blocked';
    return run({ tabId, frameIds: [best.frameId] }, 'enter').then(outcome, () => 'blocked');
  }, () => 'blocked');
}

// Runs inside the page (its main world), serialized by Chrome: nothing from this module is in reach.
// mode 'survey' -> { inPicture, rank, area, videos, enabled }: this frame's best video (rank 4 the video
// right-clicked, 3 playing with sound, 2 playing, 1 loaded and in view; 0 none) and the area of it in view.
// 'enter' / 'exit' / 'toggle' -> one of the results above (a promise of it).
export function pagePictureInPicture(mode, options) {
  const MARK = Symbol.for('tabazing.pictureInPicture'); // the video opened as the tab was left (media-hook.js reports it)
  const srcUrl = options && typeof options.srcUrl === 'string' ? options.srcUrl : '';
  const auto = !!(options && options.auto);
  const supported = 'pictureInPictureEnabled' in document && window.HTMLVideoElement && typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function';
  // In a shadow root, document.pictureInPictureElement is its host: the video itself is in the root.
  const showing = () => {
    let element = document.pictureInPictureElement || null;
    while (element && element.shadowRoot && element.shadowRoot.pictureInPictureElement) element = element.shadowRoot.pictureInPictureElement;
    return element;
  };
  // The page's videos, those in open shadow roots, and those media-hook.js heard play (closed shadow roots, out of the page)
  const videos = new Set();
  const collect = (root, depth) => {
    for (const video of root.querySelectorAll('video')) videos.add(video);
    if (depth < 6) for (const element of root.querySelectorAll('*')) if (element.shadowRoot) collect(element.shadowRoot, depth + 1);
  };
  try { collect(document, 0); } catch {}
  const hook = window[Symbol.for('tabazing.media')];
  if (hook && typeof hook.videos === 'function') { try { for (const video of hook.videos()) if (video instanceof HTMLVideoElement) videos.add(video); } catch {} }
  const areaInView = (video) => {
    const bounds = video.getBoundingClientRect();
    const width = Math.min(bounds.right, window.innerWidth) - Math.max(bounds.left, 0);
    const height = Math.min(bounds.bottom, window.innerHeight) - Math.max(bounds.top, 0);
    return width > 0 && height > 0 ? width * height : 0;
  };
  const rankOf = (video, area) => {
    if (srcUrl && (video.currentSrc === srcUrl || video.src === srcUrl)) return 4;
    const playing = !video.paused && !video.ended;
    if (playing) return !video.muted && video.volume > 0 ? 3 : 2;
    return video.readyState >= 1 && area > 0 ? 1 : 0;
  };
  let best = null;
  for (const video of videos) {
    const area = areaInView(video);
    const rank = rankOf(video, area);
    if (!best || rank > best.rank || (rank === best.rank && area > best.area)) best = { video, rank, area };
  }
  const inPicture = !!showing();
  if (mode === 'survey') return { inPicture, rank: best ? best.rank : 0, area: best ? best.area : 0, videos: videos.size, enabled: !!supported && document.pictureInPictureEnabled === true };

  const failure = (error) => {
    const name = error && error.name;
    return name === 'NotAllowedError' ? 'denied' : name === 'InvalidStateError' ? 'not-ready' : name === 'NotSupportedError' || name === 'SecurityError' ? 'blocked' : 'failed';
  };
  // (toggling the video right-clicked: another one in picture in picture gives way to it)
  const leaving = mode === 'exit' || (mode === 'toggle' && inPicture && !(best && best.rank === 4 && best.video !== showing()));
  if (leaving) {
    const element = showing();
    if (!element || (mode === 'exit' && auto && window[MARK] !== element)) return 'idle';
    try { return document.exitPictureInPicture().then(() => 'exited', failure); } catch (error) { return failure(error); }
  }
  if (!supported || document.pictureInPictureEnabled !== true) return 'blocked';
  if (!best || best.rank === 0) return videos.size ? 'not-ready' : 'none';
  const video = best.video;
  // A site that turns picture in picture off for its player: on again, as the browser's own menu would
  video.disablePictureInPicture = false;
  video.removeAttribute('disablepictureinpicture');
  if (auto) window[MARK] = video; else delete window[MARK];
  let request;
  try { request = video.requestPictureInPicture(); } catch (error) { if (auto) delete window[MARK]; return failure(error); }
  return Promise.resolve(request).then(() => 'entered', (error) => { if (window[MARK] === video) delete window[MARK]; return failure(error); });
}
