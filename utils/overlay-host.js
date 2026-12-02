// The overlay host: the code that puts the switcher over a page, in an iframe. background.js injects it into
// web pages with chrome.scripting.executeScript({ func: overlayHost }), so both functions must stay self-contained: no imports, no outside variables, everything through arguments
// (executeScript sends only the function's source text).
//
// Runs *inside the web page* (content-script isolated world). Page scripts
// can't see these variables, but they CAN see and restyle the iframe element,
// so: the iframe URL carries nothing sensitive - the one-time launch token is handed
// to the frame with postMessage, addressed to the extension's own origin (if
// the page swaps the frame for something else, the token isn't delivered);
// and the switcher refuses clicks while it's hidden or covered.
// Re-running it replaces the previous overlay cleanly.
// Runs inside the page (isolated world, shared with hotkey.js). One overlay host per page:
//   'standby': prepare an invisible, inert switcher frame ahead of time, so opening only has to show it: its
//              page, code, language and styles are loaded, and with its standby token it has read and drawn the
//              tabs (switcher.js prepare), which it says with PREPARED;
//   'launch':  show the switcher with launch `token`. A prepared frame is put on screen in this very call (the
//              background has told it of the launch itself, straight: MESSAGE.LAUNCH, so it is showing its cards,
//              or about to); any other as soon as it has loaded, taken the token and shown itself (READY), and so
//              is a prepared one while the page's screenshot is being taken (`wait`: the frame is not see-through,
//              and must not be in the picture). Closing hides it at once and loads a fresh prepared frame for
//              next time.
//   'released': the background saw Alt let go in one of the page's frames (told to the switcher as the page's own).
// A prepared frame is kept drawn, at no opacity: the browser has laid it out and painted it before any key is pressed
// (showing it is then only putting it on screen), and leaves it out of the page's picture until then, so it costs
// the page nothing to scroll or draw. What is in it stays unseen until the switcher shows itself (switcher.js reveal).
// A page hidden for STANDBY_DROP_MILLISECONDS drops its prepared frame (memory); the background prepares one again
// when the tab is shown. A frame that isn't prepared stays invisible and click-through until the switcher reports
// it has drawn (READY), so a page that blocks it is never left covered by an empty frame.
export function overlayHost(sourceUrl, extensionOrigin, FRAME, mode, token, hold, dropMilliseconds, label = 'Windowful tabs', wait = false) {
  const VERSION = 3; // of the handle kept on the page: one left by an older Windowful tabs (before an update) is replaced
  let host = window.__tabazingOverlay;
  if (host && (host.version !== VERSION || !host.frame.isConnected)) { host.cleanup(); host = null; } // an older host, or removed by the page
  if (mode === 'released') { if (host) host.altLetGo(token); return; }
  if (mode === 'standby') { if (!host) host = create(); host.setStandby(token); return; }
  if (host && host.closed === token) return; // this launch is over: its frame was told of it straight, and has closed since
  if (!host || host.active) { if (host) host.cleanup(); host = create(); }
  host.launch(token, hold, wait);

  function create() {
    // One element. (What dims the page is drawn by the switcher itself, inside the frame: a visual effect on the
    // iframe would make Chrome report the frame as "not visible", which disables the switcher's clickjacking guard.)
    const frame = document.createElement('iframe');
    frame.dataset.testid = 'overlay-frame';
    frame.setAttribute('allowtransparency', 'true');
    frame.setAttribute('allow', 'clipboard-write'); // "Copy links" (the page's own policy can still refuse; the switcher falls back)
    frame.setAttribute('aria-label', label); // what screen readers call the switcher (in the user's language)
    frame.style.cssText = [
      'all:initial', 'display:block', 'position:fixed', 'inset:0', 'width:100vw', 'height:100vh',
      'border:0', 'margin:0', 'padding:0', 'z-index:2147483647', 'opacity:0', 'pointer-events:none',
      'background:transparent', 'color-scheme:normal',
    ].join(';');

    let session = null; // { token, hold, wait, previousFocus, sent, shown, released } while open
    let dropTimer = null;
    let standbyToken = null; // lets each freshly loaded frame read and draw the tabs ahead (still invisible)
    const hostHandle = { version: VERSION, frame, ready: false, prepared: false, active: false, closed: null, launch, cleanup, setStandby, altLetGo, focusBefore: () => (session ? session.previousFocus : null) }; // focusBefore: what had the focus before it opened (snippets.js inserts there)

    const post = (message) => { try { frame.contentWindow.postMessage(message, extensionOrigin); } catch {} };
    const sendPrepare = () => { if (standbyToken && hostHandle.ready) post({ tabazing: FRAME.PREPARE, token: standbyToken }); };
    function setStandby(token) { if (typeof token !== 'string' || token === standbyToken) return; standbyToken = token; sendPrepare(); }
    const sendLaunch = () => { if (session && hostHandle.ready && !session.sent) { session.sent = true; post({ tabazing: FRAME.LAUNCH, token: session.token }); } };
    // Alt+Q / Alt+W work like Alt+Tab: letting go of Alt switches to the selected tab. Until the switcher
    // has the focus that key-up reaches this page, so it is passed on (the switcher keeps one that comes early).
    const tellReleased = () => { if (session && session.hold && session.shown && session.released) post({ tabazing: FRAME.RELEASED }); };
    // Shown: on the top layer, taking clicks. Not shown: still drawn (so Chrome keeps it painted, ready), but at no
    // opacity, which it leaves out of the page's picture altogether, and click-through. (In Firefox, where that is
    // not known to hold, a frame that isn't shown is not drawn at all, as before.)
    const keepDrawn = !String(extensionOrigin).startsWith('moz-extension:');
    const setShown = (on) => {
      try { if (on && !frame.matches(':popover-open')) frame.showPopover(); else if (!on && frame.matches(':popover-open')) frame.hidePopover(); } catch {} // the top layer
      frame.style.visibility = on ? 'visible' : keepDrawn ? '' : 'hidden';
      frame.style.opacity = on ? '1' : '0'; // at once both ways: no fade (it only made opening look slower)
      frame.style.pointerEvents = on ? 'auto' : 'none';
    };
    const dormant = () => { frame.inert = true; frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true'); };
    const freshFrame = () => { hostHandle.ready = false; hostHandle.prepared = false; frame.src = sourceUrl + '?standby=' + Date.now(); };

    function launch(token, hold, wait) {
      clearTimeout(dropTimer);
      const hotkey = window.__tabazingHotkey;
      session = {
        token, hold: !!hold, wait: !!wait, previousFocus: document.activeElement, sent: false, shown: false,
        released: !!hold && !!hotkey && typeof hotkey.altState === 'function' && hotkey.altState() === 'up', // a quick tap already over
      };
      hostHandle.active = true;
      frame.inert = false;
      frame.tabIndex = 0;
      frame.removeAttribute('aria-hidden');
      // Alt+Q / Alt+W with a frame still loading: the page keeps the keyboard until the switcher shows (reveal), so Alt let
      // go meanwhile reaches this page's key-up (passed on then), not a frame that can't hear it yet and would wait for it.
      if (!session.hold || hostHandle.prepared) frame.focus();
      if (hostHandle.prepared && !session.wait) reveal(); // drawn ahead: on screen now
      sendLaunch();
    }
    // On screen, with the keyboard: a prepared frame at its launch, any other once the switcher shows itself (READY).
    function reveal() {
      if (!session || session.shown) return;
      session.shown = true; setShown(true); frame.focus(); tellReleased();
      watchShown();
    }
    // Is the frame really what the page shows: on top of everything, whole, untouched by the page's styles? The page's
    // scripts can restyle or cover it, but can't reach this code. Told to the frame ten times a second while open, with
    // the launch token (which the page never sees); a browser that can tell the frame itself (Chrome) goes by that instead.
    function fullyShown() {
      if (!frame.isConnected || document.visibilityState !== 'visible') return false;
      const frameStyle = getComputedStyle(frame);
      const is = (value, plain) => !value || value === plain; // (a value the browser doesn't give: its default)
      if (frameStyle.visibility !== 'visible' || frameStyle.display === 'none' || !is(frameStyle.transform, 'none') || !is(frameStyle.clipPath, 'none')) return false;
      for (const element of [frame, document.documentElement, document.body]) {
        if (!element) continue;
        const style = getComputedStyle(element);
        if (parseFloat(style.opacity || '1') < 1 || !is(style.filter, 'none') || !is(style.mixBlendMode, 'normal')) return false;
      }
      const width = innerWidth, height = innerHeight, bounds = frame.getBoundingClientRect();
      if (bounds.left > 1 || bounds.top > 1 || bounds.right < width - 1 || bounds.bottom < height - 1) return false;
      return [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].every(([x, y]) => document.elementFromPoint(width * x, height * y) === frame);
    }
    let shownTimer = null;
    function watchShown() {
      clearInterval(shownTimer);
      const shownNow = () => { try { return fullyShown(); } catch { return false; } }; // (unknown: not shown)
      const tell = () => { if (session && session.shown) post({ tabazing: FRAME.VISIBLE, token: session.token, visible: shownNow() }); else clearInterval(shownTimer); };
      tell();
      shownTimer = setInterval(tell, 100);
    }
    // The background saw Alt let go in one of the page's frames (the focus was in an embedded one): as the page's own key-up.
    function altLetGo(forToken) {
      if (!session || session.token !== forToken || !session.hold) return;
      session.released = true;
      tellReleased();
    }
    // Closed (or the tab was hidden): hide at once, give the page its focus back, prepare a fresh frame.
    function finishSession() {
      clearInterval(shownTimer);
      const previousFocus = session && session.previousFocus;
      session = null;
      hostHandle.active = false;
      setShown(false);
      dormant();
      try { if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll: true }); } catch {}
      freshFrame();
    }
    const onMessage = (event) => {
      if (event.source !== frame.contentWindow || !event.data || typeof event.data.tabazing !== 'string') return;
      const messageType = event.data.tabazing;
      if (messageType === FRAME.STANDBY) { hostHandle.ready = true; sendPrepare(); sendLaunch(); }
      else if (messageType === FRAME.PREPARED) { hostHandle.prepared = true; if (session && !session.wait) reveal(); }
      else if (messageType === FRAME.READY) reveal();
      else if (messageType === FRAME.CLOSE) {
        // (Closed before this page ran its launch: that launch, when it comes, is not shown.)
        if (!session && typeof event.data.token === 'string') hostHandle.closed = event.data.token;
        finishSession();
      }
    };
    const onKeyUp = (event) => { if (event.isTrusted && event.key === 'Alt' && session && session.hold) { session.released = true; tellReleased(); } };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (hostHandle.active) finishSession();
        clearTimeout(dropTimer);
        dropTimer = setTimeout(() => { if (document.hidden && !hostHandle.active) cleanup(); }, dropMilliseconds);
      } else clearTimeout(dropTimer);
    };
    function cleanup() {
      clearTimeout(dropTimer);
      clearInterval(shownTimer);
      window.removeEventListener('message', onMessage, true);
      window.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('visibilitychange', onVisibilityChange, true);
      frame.remove();
      if (window.__tabazingOverlay === hostHandle) delete window.__tabazingOverlay;
      if (session) { try { if (session.previousFocus && session.previousFocus.focus) session.previousFocus.focus({ preventScroll: true }); } catch {} }
      session = null;
      hostHandle.active = false;
    }

    window.addEventListener('message', onMessage, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('visibilitychange', onVisibilityChange, true);
    setShown(false);
    dormant();
    freshFrame();
    frame.popover = 'manual';
    document.documentElement.append(frame);
    window.__tabazingOverlay = hostHandle;
    return hostHandle;
  }
}
export function removeOverlay() {
  if (window.__tabazingOverlay) window.__tabazingOverlay.cleanup();
}
