// The one look of the page tools (Page tools, Sticky notes, Draw, Accessibility check, Form filler, Site CSS & JS, the
// highlighter, the snippet picker, Live reload, the JSON viewer): the switcher's colours, corners, shadows, type, focus ring
// and motion as custom properties, light or dark (the extension's theme, else the system's) in the extension's accent, and
// the parts every tool has: a panel with its header and close button, buttons, fields, switches, segments, list rows, an
// empty state, a toast, key chips and tooltips (ui-* classes). Each tool's closed shadow root takes this sheet first and
// its own after it, which keeps only what is the tool's.
// A classic script: the background injects it before each tool's script; they read globalThis.__tabazingPageToolUi, tests
// import it for that.
(() => {
  if (globalThis.__tabazingPageToolUi) return;
  const DEFAULT_ACCENT = '#7DD3FC';
  const DARK_INK = '#1B2A4A';
  const LIGHT_THEMES = new Set(['light', 'paper']); // Settings -> Theme: the others are dark, 'system' follows the system
  const SVG = 'http://www.w3.org/2000/svg';
  const CLOSE_ICON = '<path d="M4 4l8 8M12 4l-8 8"/>';

  const DARK = `
    --surface: #151b25; --raised: #1e2532; --sunken: #11161e; --text: #f2f4f8; --muted: #a2acbd; --line: #242c39; --outline: #3a4557;
    --hover: rgba(255, 255, 255, .07); --pressed: rgba(255, 255, 255, .12);
    --accent: var(--accent-base); --accent-text: var(--on-accent-base); --accent-soft: color-mix(in srgb, var(--accent-base) 16%, transparent);
    --focus: color-mix(in srgb, var(--accent-base) 50%, transparent);
    --danger: #f87171; --danger-soft: rgba(248, 113, 113, .15); --warning: #fbbf24; --warning-soft: rgba(251, 191, 36, .14);
    --success: #4ade80; --success-soft: rgba(74, 222, 128, .14);
    --inverse-surface: #eceff4; --inverse-text: #11161e; --inverse-accent: color-mix(in srgb, var(--accent-base) 52%, #000);
    --shadow: 0 0 0 1px rgba(255, 255, 255, .02), 0 4px 10px rgba(0, 0, 0, .35), 0 14px 36px rgba(0, 0, 0, .55);
    --shadow-small: 0 1px 2px rgba(0, 0, 0, .3), 0 4px 12px rgba(0, 0, 0, .35);
    --scrim: rgba(0, 0, 0, .5);
    color-scheme: dark;`;

  const STYLE = `
    :host { all: initial; --accent-base: ${DEFAULT_ACCENT}; --on-accent-base: ${DARK_INK};
      --font: system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      --mono: ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace;
      --radius-small: 6px; --radius-control: 8px; --radius-card: 12px; --radius: 16px;
      --ease: cubic-bezier(.2, 0, 0, 1); --ease-out: cubic-bezier(.05, .7, .1, 1); --duration-short: .15s; --duration: .22s;
      --surface: #ffffff; --raised: #eef0f4; --sunken: #f6f7f9; --text: #0b0e14; --muted: #4d5768; --line: #e1e5ec; --outline: #c3c9d4;
      --hover: rgba(15, 20, 30, .06); --pressed: rgba(15, 20, 30, .1);
      --accent: color-mix(in srgb, var(--accent-base) 52%, #000); --accent-text: #ffffff; --accent-soft: color-mix(in srgb, var(--accent-base) 22%, transparent);
      --focus: color-mix(in srgb, var(--accent) 45%, transparent);
      --danger: #c62828; --danger-soft: rgba(220, 38, 38, .1); --warning: #b45309; --warning-soft: rgba(245, 158, 11, .14);
      --success: #15803d; --success-soft: rgba(22, 163, 74, .12);
      --inverse-surface: #1a202b; --inverse-text: #f2f4f8; --inverse-accent: var(--accent-base);
      --shadow: 0 0 0 1px rgba(15, 20, 30, .02), 0 4px 10px rgba(15, 20, 30, .06), 0 14px 32px rgba(15, 20, 30, .14);
      --shadow-small: 0 1px 2px rgba(15, 20, 30, .08), 0 4px 12px rgba(15, 20, 30, .1);
      --scrim: rgba(15, 23, 42, .4);
      color-scheme: light; }
    @media (prefers-color-scheme: dark) { :host(:not([data-scheme="light"])) {${DARK} } }
    :host([data-scheme="dark"]) {${DARK} }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    :focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }

    .ui-panel { background: var(--surface); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow);
      font: 13px/1.45 var(--font); -webkit-font-smoothing: antialiased; animation: ui-enter var(--duration) var(--ease-out); }
    .ui-panel:focus { outline: none; }
    .ui-bar { background: var(--surface); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius-card); box-shadow: var(--shadow);
      font: 13px/1.45 var(--font); -webkit-font-smoothing: antialiased; }
    .ui-header { display: flex; align-items: center; gap: 10px; padding-block: 12px 10px; padding-inline: 14px 10px; flex: none; }
    .ui-logo { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex: none; color: var(--accent-text);
      background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 78%, #fff), var(--accent)); box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 32%, transparent); }
    .ui-logo svg { width: 18px; height: 18px; stroke-width: 1.4; }
    .ui-title { margin: 0; flex: 1; min-width: 0; font-size: 15px; font-weight: 650; letter-spacing: -.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ui-subtitle { color: var(--muted); font-size: 12px; font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ui-handle { display: grid; place-items: center; color: var(--muted); cursor: grab; touch-action: none; border-radius: var(--radius-control); }
    .ui-handle:hover { color: var(--text); background: var(--hover); }
    .ui-handle:active { cursor: grabbing; }

    .ui-icon-button { all: unset; box-sizing: border-box; width: 30px; height: 30px; border-radius: var(--radius-control); display: grid; place-items: center; flex: none;
      color: var(--muted); cursor: pointer; transition: background-color var(--duration-short) var(--ease), color var(--duration-short) var(--ease); }
    .ui-icon-button:hover { background: var(--hover); color: var(--text); }
    .ui-icon-button:active { background: var(--pressed); }
    .ui-icon-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
    .ui-icon-button:disabled { opacity: .4; cursor: default; background: transparent; }
    .ui-icon-button svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .ui-icon-button.ui-danger:hover, .ui-close:hover { background: var(--danger-soft); color: var(--danger); }
    .ui-close svg { stroke-width: 2; }

    .ui-button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 32px; padding: 0 13px; flex: none;
      border-radius: var(--radius-control); border: 1px solid var(--outline); background: transparent; color: var(--text); font: 600 13px/1 var(--font); cursor: pointer; white-space: nowrap;
      transition: background-color var(--duration-short) var(--ease), border-color var(--duration-short) var(--ease), filter var(--duration-short) var(--ease); }
    .ui-button:hover { background: var(--hover); }
    .ui-button:active { background: var(--pressed); }
    .ui-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
    .ui-button:disabled { opacity: .45; cursor: default; background: transparent; filter: none; }
    .ui-button svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    .ui-button.ui-primary { background: var(--accent); border-color: transparent; color: var(--accent-text);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, .18), 0 1px 2px rgba(0, 0, 0, .12); }
    .ui-button.ui-primary:hover { background: var(--accent); filter: brightness(1.07); }
    .ui-button.ui-primary:active { filter: brightness(.96); }
    .ui-button.ui-primary:disabled { background: var(--accent); filter: none; }
    .ui-button.ui-danger { color: var(--danger); }
    .ui-button.ui-danger:hover { background: var(--danger-soft); }
    .ui-button.ui-primary.ui-danger { background: var(--danger); color: #fff; }
    .ui-button.ui-small { height: 28px; padding: 0 10px; font-size: 12px; }
    .ui-button.ui-big { height: 36px; padding: 0 16px; font-size: 14px; }
    .ui-button[aria-pressed="true"] { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
    .ui-link { all: unset; color: var(--accent); font-weight: 600; cursor: pointer; border-radius: 4px; }
    .ui-link:hover { text-decoration: underline; }

    .ui-input, .ui-select { box-sizing: border-box; height: 32px; min-width: 0; margin: 0; padding: 0 10px; border-radius: var(--radius-control); border: 1px solid var(--line);
      background: var(--raised); color: var(--text); font: 13px var(--font); transition: border-color var(--duration-short) var(--ease), box-shadow var(--duration-short) var(--ease); }
    textarea.ui-input { height: auto; padding: 8px 10px; line-height: 1.45; }
    .ui-select { cursor: pointer; }
    .ui-input::placeholder { color: var(--muted); opacity: .8; }
    .ui-input:hover, .ui-select:hover { border-color: var(--outline); }
    .ui-input:focus, .ui-select:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus); }
    .ui-input[aria-invalid="true"] { border-color: var(--danger); box-shadow: 0 0 0 3px var(--danger-soft); }

    .ui-switch { appearance: none; -webkit-appearance: none; position: relative; flex: none; width: 32px; height: 18px; margin: 0; border-radius: 999px; background: var(--outline);
      cursor: pointer; transition: background-color var(--duration-short) var(--ease); }
    .ui-switch::after { content: ""; position: absolute; top: 2px; inset-inline-start: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff;
      box-shadow: 0 1px 3px rgba(0, 0, 0, .3); transition: inset-inline-start var(--duration-short) var(--ease); }
    .ui-switch:checked, .ui-switch[aria-checked="true"] { background: var(--accent); }
    .ui-switch:checked::after, .ui-switch[aria-checked="true"]::after { inset-inline-start: 16px; }

    .ui-segmented { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--raised); }
    .ui-segment { all: unset; box-sizing: border-box; flex: 1; display: grid; place-items: center; height: 28px; padding: 0 8px; border-radius: 7px; color: var(--muted); cursor: pointer;
      transition: background-color var(--duration-short) var(--ease), color var(--duration-short) var(--ease); }
    .ui-segment:hover { color: var(--text); background: var(--hover); }
    .ui-segment:focus-visible { outline: 3px solid var(--focus); outline-offset: 1px; }
    .ui-segment[aria-checked="true"], .ui-segment[aria-pressed="true"], .ui-segment[aria-selected="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow-small); }

    .ui-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    .ui-row { border-radius: 10px; transition: background-color var(--duration-short) var(--ease); }
    .ui-row:hover { background: var(--hover); }
    .ui-row[aria-selected="true"] { background: var(--accent-soft); }
    .ui-row:focus-visible { outline: 3px solid var(--focus); outline-offset: -1px; }

    .ui-empty { display: flex; flex-direction: column; align-items: center; gap: 5px; margin: 6px 14px 14px; padding: 22px 16px; border-radius: var(--radius-card);
      border: 1px dashed var(--outline); color: var(--muted); font-size: 12px; text-align: center; }
    .ui-empty svg, .ui-empty svg.icon { width: 28px; height: 28px; margin-block-end: 2px; color: var(--accent); fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
    .ui-empty strong { color: var(--text); font-size: 13px; font-weight: 650; }

    .ui-toast { position: fixed; z-index: 4; inset-block-end: 24px; left: 50%; translate: -50% 0; display: flex; align-items: center; gap: 12px; max-width: min(560px, calc(100vw - 32px));
      padding-block: 10px; padding-inline: 16px; border-radius: var(--radius-card); background: var(--inverse-surface); color: var(--inverse-text); font: 500 13px/1.45 var(--font);
      box-shadow: var(--shadow); color-scheme: normal; animation: ui-rise var(--duration) var(--ease-out); }
    .ui-toast:has(.ui-toast-action) { padding-inline-end: 8px; }
    .ui-toast-action { all: unset; flex: none; padding: 5px 10px; border-radius: var(--radius-control); color: var(--inverse-accent); font-weight: 700; font-size: 12px; cursor: pointer; }
    .ui-toast-action:hover { background: color-mix(in srgb, var(--inverse-accent) 16%, transparent); }
    .ui-toast-action:focus-visible { outline: 2px solid var(--inverse-accent); outline-offset: 1px; }

    .ui-key { display: inline-block; min-width: 18px; padding: 1px 6px; border-radius: 5px; border: 1px solid var(--line); border-block-end-width: 2px; background: var(--raised);
      color: var(--text); font: 500 11px/1.4 var(--mono); text-align: center; white-space: nowrap; }
    .ui-tooltip { position: fixed; z-index: 2147483647; display: flex; align-items: center; gap: 8px; padding-block: 5px; padding-inline: 10px 6px; border-radius: var(--radius-control);
      background: var(--inverse-surface); color: var(--inverse-text); font: 12px/1.3 var(--font); white-space: nowrap; pointer-events: none; box-shadow: var(--shadow-small); }
    .ui-tooltip .ui-key { background: color-mix(in srgb, var(--inverse-text) 12%, transparent); border-color: color-mix(in srgb, var(--inverse-text) 18%, transparent); color: inherit; }

    @keyframes ui-enter { from { opacity: 0; transform: translateY(-6px) scale(.985); } }
    @keyframes ui-rise { from { opacity: 0; transform: translateY(8px); } }
    @media (prefers-reduced-motion: reduce) {
      .ui-panel, .ui-toast, .ui-icon-button, .ui-button, .ui-input, .ui-select, .ui-switch, .ui-switch::after, .ui-segment, .ui-row { animation: none !important; transition: none !important; }
    }
  `;

  // ---------------------------------------------------------------- the look: the extension's theme and accent
  const isAccent = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const luminance = (hex) => {
    const [red, green, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  // Dark ink on the accent or white, whichever reads better (utils/accent.js's isLightAccent).
  const inkOn = (accent) => {
    const relative = luminance(accent);
    return (relative + 0.05) / (0.022 + 0.05) >= 1.05 / (relative + 0.05) ? DARK_INK : '#FFFFFF';
  };
  /** What the extension's settings ({ theme, accent }) make of the page tools: { scheme: 'light' | 'dark' | '', accent, ink }. */
  const lookOf = (preferences) => {
    const theme = preferences && typeof preferences.theme === 'string' ? preferences.theme : 'system';
    const accent = preferences && isAccent(preferences.accent) ? preferences.accent.toUpperCase() : DEFAULT_ACCENT;
    const scheme = theme === 'system' ? '' : LIGHT_THEMES.has(theme) ? 'light' : 'dark';
    return { scheme, accent, ink: inkOn(accent) };
  };

  let current = lookOf(null);
  const hosts = new Set();
  const paint = (host) => {
    if (current.scheme) host.dataset.scheme = current.scheme;
    else delete host.dataset.scheme;
    host.style.setProperty('--accent-base', current.accent);
    host.style.setProperty('--on-accent-base', current.ink);
  };
  let reading = null;
  const read = () => {
    if (reading) return reading;
    reading = Promise.resolve().then(() => chrome.storage.local.get('prefs')).then((stored) => {
      current = lookOf(stored && stored.prefs);
      hosts.forEach(paint);
    }).catch(() => {});
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes.prefs) return;
        current = lookOf(changes.prefs.newValue);
        hosts.forEach(paint);
      });
    } catch { /* the extension went away: the look stays */ }
    return reading;
  };
  /** Gives a page tool's host the extension's theme and accent (now, and whenever they change). */
  const look = (host) => {
    hosts.add(host);
    paint(host);
    read();
    return host;
  };

  // ---------------------------------------------------------------- the sheets
  let sharedSheet = null;
  /** Puts this sheet and then the tool's own (ownStyle) in its shadow root, with the grips' (utils/draggable.js) when it is there. */
  const adopt = (shadow, ownStyle = '') => {
    const draggable = globalThis.__tabazingDraggable;
    ownStyle = (draggable ? draggable.STYLE : '') + ownStyle;
    try {
      // (not an inline style: a page whose CSP allows none still takes it)
      if (!sharedSheet) {
        sharedSheet = new CSSStyleSheet();
        sharedSheet.replaceSync(STYLE);
      }
      const own = new CSSStyleSheet();
      own.replaceSync(ownStyle);
      shadow.adoptedStyleSheets = [sharedSheet, own];
    } catch {
      const shared = document.createElement('style');
      shared.textContent = STYLE;
      const own = document.createElement('style');
      own.textContent = ownStyle;
      shadow.prepend(shared, own);
    }
    return shadow;
  };

  // ---------------------------------------------------------------- the parts
  const make = (tag, className, testid, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (testid) element.dataset.testid = testid;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
  };
  /** An icon (16 x 16 drawing of the extension's own: markup, never the page's text). */
  const icon = (markup, className = 'icon') => {
    const element = document.createElementNS(SVG, 'svg');
    element.setAttribute('class', className);
    element.setAttribute('viewBox', '0 0 16 16');
    element.setAttribute('aria-hidden', 'true');
    element.innerHTML = markup;
    return element;
  };
  /** A button with only an icon: label names it (aria-label and tooltip). */
  const iconButton = (testid, markup, label, action, className = '') => {
    const button = make('button', ('ui-icon-button ' + className).trim(), testid);
    button.type = 'button';
    button.append(icon(markup));
    if (label) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    if (action) button.addEventListener('click', action);
    return button;
  };
  /** The close button every panel has at the end of its header. */
  const closeButton = (testid, label, action, className = '') => iconButton(testid, CLOSE_ICON, label, action, ('ui-close ' + className).trim());
  globalThis.__tabazingPageToolUi = Object.freeze({ look, adopt, closeButton });
})();
