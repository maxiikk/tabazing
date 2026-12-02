// The link preview's rules, which both sides use: the page's (link-preview.js, a content script: no modules there, so
// this is a classic script that leaves its functions on `globalThis.__tabazingLinkRules`) and the extension's (store.js
// imports it for the settings, peek.js and background.js for what a link is and how to show it). Pure functions only:
// nothing here touches the page, the DOM or chrome.*.
//
// Settings (in 'prefs', storage.local):
//   linkPreview          on (default) / off
//   linkPreviewTrigger   what opens a preview: TRIGGERS
//   linkPreviewHoverDelay  how long the pointer rests on a link with the 'hover' trigger (milliseconds): HOVER_DELAYS
//   linkPreviewSize      SIZES ('remember': the size and place last given to it, else medium)
//   linkPreviewPosition  POSITIONS: in the middle, beside the pointer, or docked to a side of the window
//   linkPreviewBackdrop  the page dimmed behind it (default) or not
//   linkPreviewTheme     THEMES: like the page (dark page, dark preview), light or dark
//   linkPreviewOffSites  hosts where it is off (a host also covers its subdomains)
//   linkPreviewNewTab    where "Open in a new tab" puts the tab: NEW_TAB_PLACES
//   linkPreviewPerSite   a size and place remembered for each previewed site, not one for all
(() => {
  const TRIGGERS = Object.freeze(['shift-click', 'alt-click', 'long-press', 'shift-hover', 'alt-hover', 'hover', 'drag', 'middle-click']);
  const HOVER_TRIGGERS = Object.freeze(['shift-hover', 'alt-hover', 'hover']);
  const HOVER_DELAYS = Object.freeze([300, 500, 800, 1200]);
  const SIZES = Object.freeze(['remember', 'small', 'medium', 'large']);
  const POSITIONS = Object.freeze(['center', 'cursor', 'right', 'left']);
  const THEMES = Object.freeze(['page', 'light', 'dark']);
  const NEW_TAB_PLACES = Object.freeze(['next', 'end']);
  const LIMITS = Object.freeze({
    LONG_PRESS_MILLISECONDS: 400, // a press held this long on a link (without moving) opens it
    MODIFIER_HOVER_MILLISECONDS: 150, // Shift / Alt held this long over a link (with nothing else pressed)
    WARM_MILLISECONDS: 80,        // the pointer this long on a link with a hover trigger: get ready to show it
    MOVE_TOLERANCE: 8,            // px a press may move and still be a press (or a click)
    DRAG_MINIMUM: 12,             // px a link must be dragged (and let go of nowhere) to open it
    DRAG_MAXIMUM: 320,            // ...and at most: further is a drag meant for something else
    OFF_SITES: 200,               // most sites it can be off on
    REMEMBERED_SITES: 100,        // most sites a size and place are remembered for
    MARGIN: 12,                   // px kept free around a docked or maximized preview
    MINIMUM_WIDTH: 320, MINIMUM_HEIGHT: 220,
    HEADER: 44,                   // px, the preview's header (what must stay on screen to move it back)
  });
  // Each size's share of the window: floating (width, height), docked (width).
  const SIZE_SHARES = Object.freeze({ small: [0.5, 0.6, 0.3], medium: [0.68, 0.8, 0.4], large: [0.86, 0.9, 0.5] });
  const MAXIMUM_WIDTH = { small: 820, medium: 1180, large: 1600 };

  const pick = (choices, value) => (choices.includes(value) ? value : choices[0]);
  const HOST = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*$/;

  /** A site as the settings keep it: its host, lower case, without "www.". '' for what isn't a web address or host. */
  function siteOf(text) {
    let value = String(text || '').trim().toLowerCase();
    if (!value) return '';
    try { if (/^[a-z][\w+.-]*:\/\//.test(value)) value = new URL(value).hostname; } catch { return ''; }
    value = value.replace(/^www\./, '').replace(/\.$/, '');
    return HOST.test(value) ? value : '';
  }
  /** The sites it is off on, checked: hosts, once each, at most OFF_SITES. */
  function cleanSites(list) {
    const out = [];
    for (const entry of Array.isArray(list) ? list : []) {
      const site = typeof entry === 'string' ? siteOf(entry) : '';
      if (site && !out.includes(site)) out.push(site);
      if (out.length >= LIMITS.OFF_SITES) break;
    }
    return out;
  }
  /** Is it off on this page (its site, or a site it is a subdomain of)? */
  function isOffSite(sites, url) {
    const site = siteOf(url);
    return !!site && (sites || []).some((entry) => site === entry || site.endsWith('.' + entry));
  }

  /** The settings, checked (what isn't valid gets its default). */
  function cleanSettings(raw) {
    raw = raw || {};
    return {
      linkPreview: raw.linkPreview !== false,
      linkPreviewTrigger: pick(TRIGGERS, raw.linkPreviewTrigger),
      linkPreviewHoverDelay: HOVER_DELAYS.includes(raw.linkPreviewHoverDelay) ? raw.linkPreviewHoverDelay : 500,
      linkPreviewSize: pick(SIZES, raw.linkPreviewSize),
      linkPreviewPosition: pick(POSITIONS, raw.linkPreviewPosition),
      linkPreviewBackdrop: raw.linkPreviewBackdrop !== false,
      linkPreviewTheme: pick(THEMES, raw.linkPreviewTheme),
      linkPreviewOffSites: cleanSites(raw.linkPreviewOffSites),
      linkPreviewNewTab: pick(NEW_TAB_PLACES, raw.linkPreviewNewTab),
      linkPreviewPerSite: raw.linkPreviewPerSite === true,
    };
  }

  // ------------------------------------------------------------------------------------------------------ links
  /** A web address worth previewing, absolute ('' if not): http(s) only, and not a jump within `documentUrl` itself. */
  function previewableUrl(text, documentUrl) {
    const value = String(text || '').trim();
    if (!value) return '';
    let url;
    try { url = new URL(value, documentUrl || undefined); } catch { return ''; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (documentUrl && url.hash) {
      try {
        const page = new URL(documentUrl);
        if (page.origin === url.origin && page.pathname === url.pathname && page.search === url.search) return '';
      } catch {}
    }
    return url.href;
  }
  const DATA_LINK_ATTRIBUTES = ['data-href', 'data-url', 'data-link'];
  const NOT_LINKS = new Set(['input', 'textarea', 'select', 'button', 'option', 'video', 'audio']);
  /**
   * The link an event happened on, from its composed path (so links inside open shadow roots count): { url, element }
   * or null. An <a> or <area> with an address (HTML or SVG), or an element that keeps its address in data-href,
   * data-url or data-link (cards, rows: a few levels up at most). Links that download, and what isn't http(s)
   * (javascript:, mailto:, tel:, data:, blob:…), or only jumps within the page, aren't.
   */
  function linkOf(path, documentUrl) {
    const nodes = Array.from(path || []);
    for (let i = 0; i < nodes.length && i < 16; i++) {
      const node = nodes[i];
      if (!node || node.nodeType !== 1) continue;
      const name = String(node.localName || '').toLowerCase();
      if (NOT_LINKS.has(name) || node.isContentEditable) return null;
      if (name === 'a' || name === 'area') {
        if (node.hasAttribute('download')) return null;
        const raw = node.getAttribute('href') != null ? node.getAttribute('href') : node.getAttributeNS && node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (raw == null) continue; // (a placeholder link: an element above may still be one)
        const url = previewableUrl(raw, node.baseURI || documentUrl);
        return url ? { url, element: node } : null;
      }
      if (i < 6) {
        for (const attribute of DATA_LINK_ATTRIBUTES) {
          const raw = node.getAttribute(attribute);
          if (!raw || !/^(https?:\/\/|\/)/i.test(raw.trim())) continue;
          const url = previewableUrl(raw, node.baseURI || documentUrl);
          if (url) return { url, element: node };
        }
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------------- triggers
  const isHoverTrigger = (trigger) => HOVER_TRIGGERS.includes(trigger);
  /** The key a hover trigger wants held: 'Shift', 'Alt' or '' (none). */
  const hoverKey = (trigger) => (trigger === 'shift-hover' ? 'Shift' : trigger === 'alt-hover' ? 'Alt' : '');
  /** Does this click (a click event's buttons and keys) open a preview with this trigger? Ctrl / ⌘ clicks never do. */
  function clickOpens(trigger, event) {
    if (!event || event.ctrlKey || event.metaKey) return false;
    if (trigger === 'shift-click') return event.button === 0 && event.shiftKey && !event.altKey;
    if (trigger === 'alt-click') return event.button === 0 && event.altKey && !event.shiftKey;
    if (trigger === 'middle-click') return event.button === 1 && !event.altKey && !event.shiftKey;
    return false;
  }
  /** A press that held still: did it move less than MOVE_TOLERANCE from (x, y)? */
  const heldStill = (start, x, y) => Math.hypot(x - start.x, y - start.y) < LIMITS.MOVE_TOLERANCE;
  /** A link dragged this far and let go of where nothing took it: does it open with the 'drag' trigger? */
  function dragOpens(start, end, dropEffect) {
    if (dropEffect && dropEffect !== 'none') return false;
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    return distance >= LIMITS.DRAG_MINIMUM && distance <= LIMITS.DRAG_MAXIMUM;
  }

  // ------------------------------------------------------------------------------------------------------ content
  const IMAGE = /\.(avif|apng|bmp|gif|ico|jfif|jpe?g|png|svg|webp)$/i;
  const VIDEO = /\.(m4v|mov|mp4|ogv|webm)$/i;
  const AUDIO = /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav)$/i;
  /** What a direct link to a file shows: 'image', 'video', 'audio', 'pdf', or '' (a page). */
  function mediaKind(text) {
    let path;
    try { path = decodeURIComponent(new URL(text).pathname); } catch { return ''; }
    if (IMAGE.test(path)) return 'image';
    if (VIDEO.test(path)) return 'video';
    if (AUDIO.test(path)) return 'audio';
    if (/\.pdf$/i.test(path)) return 'pdf';
    return '';
  }
  const seconds = (text) => {
    if (!text) return 0;
    if (/^\d+$/.test(text)) return Number(text);
    const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
    return match ? (Number(match[1] || 0) * 3600) + (Number(match[2] || 0) * 60) + Number(match[3] || 0) : 0;
  };
  /** A YouTube or Vimeo video's player, to show instead of its page ('' for any other link). */
  function embedUrl(text) {
    let url;
    try { url = new URL(text); } catch { return ''; }
    const host = url.hostname.replace(/^(www|m)\./, '');
    let id = '';
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
      else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1] || '';
    } else if (host === 'vimeo.com') {
      const match = /^\/(\d{4,12})(?:\/|$)/.exec(url.pathname);
      return match ? `https://player.vimeo.com/video/${match[1]}?autoplay=1` : '';
    }
    if (!/^[\w-]{11}$/.test(id)) return '';
    const start = seconds(url.searchParams.get('t') || url.searchParams.get('start') || '');
    return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0${start ? '&start=' + start : ''}`;
  }

  // ---------------------------------------------------------------------------------------------------- geometry
  // Rectangles are { x, y, width, height } in CSS pixels of the window's viewport ({ width, height }).
  const round = (rect) => ({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) });
  /** At least the minimum size and at most the window's (less a margin), and on screen enough to be moved back. */
  function clampRect(rect, viewport) {
    const width = Math.max(Math.min(LIMITS.MINIMUM_WIDTH, viewport.width), Math.min(rect.width, viewport.width));
    const height = Math.max(Math.min(LIMITS.MINIMUM_HEIGHT, viewport.height), Math.min(rect.height, viewport.height));
    const x = Math.min(Math.max(rect.x, 80 - width), viewport.width - 80);
    const y = Math.min(Math.max(rect.y, 0), viewport.height - LIMITS.HEADER);
    return round({ x, y, width, height });
  }
  /** Wholly in the window where it fits (moved, then made smaller). */
  function fitRect(rect, viewport) {
    const margin = LIMITS.MARGIN;
    const width = Math.min(Math.max(rect.width, Math.min(LIMITS.MINIMUM_WIDTH, viewport.width - margin * 2)), viewport.width - margin * 2);
    const height = Math.min(Math.max(rect.height, Math.min(LIMITS.MINIMUM_HEIGHT, viewport.height - margin * 2)), viewport.height - margin * 2);
    const x = Math.min(Math.max(rect.x, margin), viewport.width - margin - width);
    const y = Math.min(Math.max(rect.y, margin), viewport.height - margin - height);
    return round({ x, y, width, height });
  }
  /** The whole window, less a margin: maximized. */
  const maximizedRect = (viewport) => round({ x: LIMITS.MARGIN, y: LIMITS.MARGIN, width: viewport.width - LIMITS.MARGIN * 2, height: viewport.height - LIMITS.MARGIN * 2 });
  /**
   * Where a preview opens: `size` (SIZES; 'remember' with `remembered` takes that rect as it was), `position` (POSITIONS),
   * `point` the pointer (for 'cursor'; the middle of the window without one).
   */
  function placeRect({ size, position, viewport, point, remembered }) {
    if (size === 'remember' && remembered && remembered.width > 0 && remembered.height > 0) return fitRect(remembered, viewport);
    const shares = SIZE_SHARES[size] || SIZE_SHARES.medium;
    const margin = LIMITS.MARGIN;
    if (position === 'right' || position === 'left') {
      const width = Math.min(Math.max(viewport.width * shares[2], LIMITS.MINIMUM_WIDTH), viewport.width - margin * 2);
      return fitRect({ x: position === 'right' ? viewport.width - margin - width : margin, y: margin, width, height: viewport.height - margin * 2 }, viewport);
    }
    const width = Math.min(viewport.width * shares[0], MAXIMUM_WIDTH[size] || MAXIMUM_WIDTH.medium);
    const height = viewport.height * shares[1];
    if (position === 'cursor' && point) {
      const gap = 16;
      const right = point.x + gap, left = point.x - gap - width;
      const x = right + width <= viewport.width - margin ? right : left >= margin ? left : (viewport.width - width) / 2;
      return fitRect({ x, y: point.y - height / 3, width, height }, viewport);
    }
    return fitRect({ x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width, height }, viewport);
  }
  const EDGES = Object.freeze(['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right']);
  /** `start` resized by dragging `edge` (EDGES) by (dx, dy): the opposite edges stay put; never under the minimum size. */
  function resizeRect(start, edge, dx, dy, viewport) {
    let { x, y, width, height } = start;
    const minimumWidth = Math.min(LIMITS.MINIMUM_WIDTH, viewport.width), minimumHeight = Math.min(LIMITS.MINIMUM_HEIGHT, viewport.height);
    if (edge.includes('right')) width = Math.min(Math.max(start.width + dx, minimumWidth), viewport.width - start.x);
    if (edge.includes('left')) {
      const left = Math.min(Math.max(start.x + dx, 0), start.x + start.width - minimumWidth);
      width = start.x + start.width - left; x = left;
    }
    if (edge.includes('bottom')) height = Math.min(Math.max(start.height + dy, minimumHeight), viewport.height - start.y);
    if (edge.includes('top')) {
      const top = Math.min(Math.max(start.y + dy, 0), start.y + start.height - minimumHeight);
      height = start.y + start.height - top; y = top;
    }
    return round({ x, y, width, height });
  }
  /** `start` moved by (dx, dy), its header kept reachable. */
  const moveRect = (start, dx, dy, viewport) => clampRect({ ...start, x: start.x + dx, y: start.y + dy }, viewport);

  /** The rect remembered for this site (with per-site places) or for all. */
  function rememberedRect(places, site, perSite) {
    const value = places && (perSite ? places.sites && places.sites[site] : places.all);
    return value && [value.x, value.y, value.width, value.height].every(Number.isFinite) ? { x: value.x, y: value.y, width: value.width, height: value.height } : null;
  }
  /** `places` with `rect` remembered (for all, and for this site), keeping the REMEMBERED_SITES used last. */
  function rememberPlace(places, site, rect, now) {
    const sites = { ...((places && places.sites) || {}) };
    const kept = round(rect);
    if (site) sites[site] = { ...kept, t: now };
    const newest = Object.entries(sites).sort((first, second) => (second[1].t || 0) - (first[1].t || 0)).slice(0, LIMITS.REMEMBERED_SITES);
    return { all: kept, sites: Object.fromEntries(newest) };
  }

  /** Is this computed colour ('rgb(r, g, b)' / 'rgba(…)') dark? null when it is see-through, so says nothing. */
  function isDarkColor(color) {
    const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/i.exec(String(color || ''));
    if (!match) return null;
    const alpha = match[4] == null ? 1 : match[4].endsWith('%') ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    if (alpha < 0.5) return null;
    const channel = (value) => { const share = Number(value) / 255; return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * channel(match[1]) + 0.7152 * channel(match[2]) + 0.0722 * channel(match[3]) < 0.2;
  }

  // ---------------------------------------------------------------------------------------------------- shortcuts
  // The preview's keys, the same wherever the keyboard is (its header: peek.js; the page in it: link-preview.js passes
  // them on). Control is ⌘ on a Mac; letters go by the key's place (event.code), so they work in every keyboard layout.
  const SHORTCUTS = Object.freeze({
    close: 'Escape', back: 'Alt+ArrowLeft', forward: 'Alt+ArrowRight', reload: 'F5', tab: 'Control+Enter', background: 'Control+Shift+Enter',
    window: 'Shift+Enter', copy: 'Alt+C', backdrop: 'Alt+B', pin: 'Alt+P', maximize: 'Alt+M',
  });
  /** The preview's action these keys run ('close', 'back', … : SHORTCUTS' names), or ''. */
  function shortcutOf(event) {
    if (!event || event.isComposing) return '';
    const control = !!(event.ctrlKey || event.metaKey), alt = !!event.altKey, shift = !!event.shiftKey;
    const key = event.key, code = event.code || '';
    if (key === 'Escape' && !control && !alt && !shift) return 'close';
    if (alt && !control && !shift && key === 'ArrowLeft') return 'back';
    if (alt && !control && !shift && key === 'ArrowRight') return 'forward';
    if ((key === 'F5' && !alt) || (control && !alt && !shift && code === 'KeyR')) return 'reload';
    if (key === 'Enter' && !alt) return control ? (shift ? 'background' : 'tab') : shift ? 'window' : '';
    if (alt && !control && !shift) return { KeyC: 'copy', KeyB: 'backdrop', KeyP: 'pin', KeyM: 'maximize' }[code] || '';
    return '';
  }
  /** How a shortcut is written for people ('Alt+C', on a Mac '⌥C'; Control: Ctrl / ⌘). */
  function shortcutText(name, mac) {
    const combo = SHORTCUTS[name];
    if (!combo) return '';
    const names = mac ? { Control: '⌘', Alt: '⌥', Shift: '⇧', Enter: '↩', Escape: 'Esc', ArrowLeft: '←', ArrowRight: '→' }
      : { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Enter: 'Enter', Escape: 'Esc', ArrowLeft: '←', ArrowRight: '→' };
    return combo.split('+').map((part) => names[part] || part).join(mac ? '' : '+');
  }

  globalThis.__tabazingLinkRules = Object.freeze({
    TRIGGERS, HOVER_DELAYS, SIZES, POSITIONS, THEMES, NEW_TAB_PLACES, EDGES, LIMITS, SHORTCUTS,
    siteOf, cleanSites, isOffSite, cleanSettings, previewableUrl, linkOf,
    isHoverTrigger, hoverKey, clickOpens, heldStill, dragOpens,
    mediaKind, embedUrl,
    clampRect, fitRect, maximizedRect, placeRect, resizeRect, moveRect, rememberedRect, rememberPlace, isDarkColor,
    shortcutOf, shortcutText,
  });
})();
