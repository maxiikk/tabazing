// Page highlights (classic content script, no imports): draws the page's highlights on it; the toolbar over text being
// selected (nine colours and one of one's own, a note, copy, copy with a link to the very place; Translate, Ask an
// assistant, Search, Read aloud; More: save as a snippet, copy as a Markdown quote, search the site, its words counted;
// and a line saying what the selection is: an amount in other units or your currency, a time, a code decoded, a colour,
// a sum, an address); a highlight's popover (its colour, its note, copy, delete with Undo); and the panel beside the page
// with its highlights and its note. Never declared in the manifest: the background injects it into a page's top frame
// only when the page has highlights or one is being made, right after highlightAnchoring() (utils/highlights.js) has set
// window.__tabazingAnchoring and selectionInsights() (utils/selection-insights.js) window.__tabazingInsights.
//
// The page is untrusted: everything shown here is in a closed shadow root (the page can't reach in or restyle it), the
// page's text goes in as text, never as markup, and every change is asked of the background, which keeps the highlights
// of the page its tab shows (it knows the address; this never says which). Painted with the CSS Custom Highlight API,
// which leaves the page's elements alone; where there is none, the text is wrapped in <windowful-highlight> elements. Both
// are styled by the background's insertCSS (HIGHLIGHT_PAGE_CSS), which no Content-Security-Policy of the page blocks.
//
// Idempotent: a live copy makes later copies no-ops; one orphaned by an extension reload is taken down and replaced.
(() => {
  const HIGHLIGHT = 'tabazing:highlight'; // keep in sync with MESSAGE.HIGHLIGHT in utils/constants.js
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const existing = window.__tabazingHighlighter;
  if (existing && existing.alive()) return;
  if (existing) existing.stop();
  const anchoring = window.__tabazingAnchoring;
  if (!anchoring) return;
  const insights = window.__tabazingInsights || null;

  const COLORS = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'cyan', 'green', 'grey']; // keep in sync with HIGHLIGHT_COLORS in utils/highlights.js
  const SWATCHES = { yellow: '#ffd60a', orange: '#ff9f0a', red: '#ff453a', pink: '#ff4f9a', purple: '#a66bff', blue: '#409cff', cyan: '#32c8e0', green: '#34c759', grey: '#98989d' };
  const CUSTOM = /^#[0-9a-f]{6}$/; // a colour of one's own
  const PICKER_START = '#ff7a00'; // (what the colour picker first shows, before one was chosen)
  const CUSTOMS_SHOWN = 8; // the colours of one's own used lately, offered in the picker
  const swatchOf = (color) => SWATCHES[color] || (CUSTOM.test(color) ? color : SWATCHES.yellow);
  const highlightName = (color) => 'windowful-' + (CUSTOM.test(color) ? 'custom-' + color.slice(1) : color);
  const PAINTS = typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  const MARK = 'windowful-highlight';
  const TOAST_MILLISECONDS = 6000;
  const NOTE_SAVE_MILLISECONDS = 700;
  const ICONS = {
    note: '<path d="M3 2.5h10v7l-4 4H3z"/><path d="M9 13.5v-4h4M5.5 5.5h5M5.5 7.5h3"/>',
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>',
    link: '<path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.8.8M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.8-.8"/>',
    trash: '<path d="M2.8 4.2h10.4M6.2 4.2V2.8h3.6v1.4M4.2 4.2l.7 9h6.2l.7-9M6.7 6.6v4.4M9.3 6.6v4.4"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    marker: '<path d="M10.2 2.3l3.5 3.5-6.4 6.4H3.8V8.7z"/><path d="M8.4 4.1l3.5 3.5M2.5 14h7"/>',
    list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01"/>',
    translate: '<path d="M2.5 3.5h6.2M5.6 2v1.5M7.4 3.5c-.6 2.6-2.4 4.6-4.9 5.6M4.3 6c.8 1.4 2 2.5 3.6 3.1"/><path d="M8.6 14l2.6-6.4L13.8 14M9.6 12h3.2"/>',
    sparkle: '<path d="M7.5 2.2l1.4 3.6 3.6 1.4-3.6 1.4-1.4 3.6-1.4-3.6-3.6-1.4 3.6-1.4z"/><path d="M12.6 10.4l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
    search: '<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2l3.4 3.4"/>',
    speaker: '<path d="M2.5 6.2h2.3L8 3.5v9L4.8 9.8H2.5z"/><path d="M10.4 5.6a3.2 3.2 0 0 1 0 4.8M12.2 3.8a5.8 5.8 0 0 1 0 8.4"/>',
    more: '<path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.6"/>',
    pause: '<path d="M5.5 3.5v9M10.5 3.5v9" stroke-width="2"/>',
    play: '<path d="M5 3.2l7.6 4.8L5 12.8z"/>',
    stop: '<rect x="4" y="4" width="8" height="8" rx="1.5"/>',
    snippet: '<path d="M5.5 4.5L2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5M9 3l-2 10"/>',
    markdown: '<rect x="1.8" y="3.5" width="12.4" height="9" rx="1.5"/><path d="M4.2 10V6l1.8 2 1.8-2v4M10.8 6v4M9.3 8.6l1.5 1.5 1.5-1.5"/>',
    globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.4 2.3 5.5S9.6 11.9 8 13.5C6.4 11.9 5.7 10.1 5.7 8S6.4 4.1 8 2.5z"/>',
    open: '<path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>',
    details: '<path d="M4 6l4 4 4-4"/>',
    arrow: '<path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5"/>',
  };
  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .layer { font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: #f3f4f8; -webkit-font-smoothing: antialiased; }
    svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; flex: none; }
    button { font: inherit; color: inherit; margin: 0; }
    button:focus-visible, textarea:focus-visible, .pad:focus-visible, .hue:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 1px; }
    .bar, .pop { position: fixed; z-index: 1; background: rgba(27, 29, 37, 0.97); border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 12px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3), 0 2px 6px rgba(0, 0, 0, 0.22); animation: rise 0.14s ease-out; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 1px; padding: 4px; max-width: calc(100vw - 16px); }
    .bar, .pop, .reader { color-scheme: dark; }
    @keyframes rise { from { opacity: 0; transform: translateY(4px) scale(0.98); } }
    @keyframes slide { from { opacity: 0; transform: translateX(var(--from, 16px)); } }
    @keyframes wave { 0%, 100% { height: 4px; } 50% { height: 14px; } }
    @keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
    @media (prefers-reduced-motion: reduce) { .bar, .pop, .panel, .toast, .reader, .wave span, .waiting { animation: none !important; } }
    .swatch { width: 24px; height: 28px; border: 0; border-radius: 8px; background: transparent; display: grid; place-items: center; cursor: pointer; padding: 0; }
    .swatch::before { content: ''; width: 16px; height: 16px; border-radius: 50%; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18); transition: transform 0.12s; }
    .swatch:hover::before, .swatch:focus-visible::before { transform: scale(1.18); }
    .swatch[aria-pressed="true"]::before { box-shadow: 0 0 0 2px rgba(27, 29, 37, 1), 0 0 0 4px var(--swatch); }
    .picker::before { background: conic-gradient(#ff453a, #ffd60a, #34c759, #32c8e0, #409cff, #a66bff, #ff4f9a, #ff453a); }
    .picker[aria-expanded="true"] { background: rgba(255, 255, 255, 0.14); }
    .sheet { flex-basis: 100%; min-width: 0; display: grid; gap: 8px; padding: 6px 4px 4px; }
    .bar .sheet { margin-top: 3px; border-top: 1px solid rgba(255, 255, 255, 0.09); padding-top: 9px; }
    .pad { position: relative; height: 112px; border-radius: 8px; cursor: crosshair; touch-action: none;
      background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue, #f00)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08); }
    .thumb { position: absolute; width: 14px; height: 14px; translate: -50% -50%; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.4); pointer-events: none; }
    .hue { -webkit-appearance: none; appearance: none; width: 100%; height: 12px; margin: 0; border-radius: 6px; cursor: pointer; direction: ltr;
      background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
    .hue::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.4); }
    .hue::-moz-range-thumb { width: 16px; height: 16px; border: 0; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 1px 3px rgba(0, 0, 0, 0.4); }
    .custom-line { display: flex; align-items: center; gap: 6px; }
    .preview { flex: none; width: 28px; height: 28px; border-radius: 8px; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2); }
    .hex { flex: 1; min-width: 0; font: 12.5px/1.2 ui-monospace, "SF Mono", Consolas, monospace; color: inherit; padding: 6px 8px; margin: 0;
      border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.06); }
    .hex:focus { outline: none; border-color: #8ab4ff; box-shadow: 0 0 0 3px rgba(138, 180, 255, 0.25); }
    .hex[aria-invalid="true"] { border-color: #ff8f8f; box-shadow: 0 0 0 3px rgba(255, 143, 143, 0.22); }
    .custom-line .text-button { flex: none; white-space: nowrap; }
    .icon { height: 28px; min-width: 30px; border: 0; border-radius: 8px; background: transparent; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 7px; cursor: pointer; }
    .icon:hover, .swatch:hover { background: rgba(255, 255, 255, 0.1); }
    .icon.danger:hover { background: rgba(255, 92, 92, 0.18); color: #ff8f8f; }
    .divider { width: 1px; height: 18px; background: rgba(255, 255, 255, 0.16); margin: 0 4px; flex: none; }
    .pop { display: flex; flex-direction: column; gap: 4px; padding: 6px; width: 292px; max-width: calc(100vw - 16px); }
    .row { display: flex; align-items: center; gap: 1px; flex-wrap: wrap; }
    .spacer { flex: 1; }
    .note-text { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 168px; overflow: auto; margin: 0 2px 2px; padding: 7px 9px; border-radius: 8px; background: rgba(255, 255, 255, 0.07); font-size: 12.5px; color: #e4e7ee; cursor: text; border: 0; text-align: start; width: calc(100% - 4px); }
    textarea { font: inherit; color: inherit; width: 100%; min-height: 76px; max-height: 220px; resize: vertical; padding: 8px 10px; border-radius: 9px; margin: 0; display: block; }
    .pop textarea { border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.06); }
    .pop textarea::placeholder { color: rgba(243, 244, 248, 0.5); }
    textarea:focus { outline: none; border-color: #8ab4ff; box-shadow: 0 0 0 3px rgba(138, 180, 255, 0.25); }
    .actions { display: flex; justify-content: flex-end; gap: 6px; }
    .text-button { font-weight: 600; font-size: 12px; padding: 6px 12px; border-radius: 8px; border: 0; cursor: pointer; background: rgba(255, 255, 255, 0.1); }
    .text-button:hover { background: rgba(255, 255, 255, 0.16); }
    .text-button.primary { background: #8ab4ff; color: #0b1a33; }
    .text-button.primary:hover { background: #a5c5ff; }
    .toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 14px; max-width: calc(100vw - 32px);
      padding: 10px 10px 10px 16px; border-radius: 12px; background: rgba(27, 29, 37, 0.97); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3); animation: rise 0.16s ease-out; }
    .toast .text-button { color: #8ab4ff; background: transparent; }
    .toast .text-button:hover { background: rgba(138, 180, 255, 0.14); }
    .layer:has(.reader) .toast { bottom: 80px; }
    button:disabled { opacity: 0.4; cursor: default; pointer-events: none; }
    .layer[dir="rtl"] .flip svg { transform: scaleX(-1); }
    .muted { color: rgba(243, 244, 248, 0.58); }
    .field { font: inherit; font-size: 12.5px; color: inherit; margin: 0; padding: 6px 9px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.06); min-width: 0; }
    .field::placeholder { color: rgba(243, 244, 248, 0.45); }
    .field:focus { outline: none; border-color: #8ab4ff; box-shadow: 0 0 0 3px rgba(138, 180, 255, 0.25); }
    .waiting { color: rgba(243, 244, 248, 0.6); background-image: linear-gradient(90deg, transparent 0, rgba(255, 255, 255, 0.07) 50%, transparent 100%); background-size: 200% 100%; animation: shimmer 1.4s linear infinite; }
    /* the line saying what the selection is */
    .insights { flex-basis: 100%; contain: inline-size; display: grid; gap: 1px; margin-top: 3px; padding-top: 3px; border-top: 1px solid rgba(255, 255, 255, 0.09); }
    .insight { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 28px; padding-inline: 6px 0; }
    .kind { flex: none; font-size: 10px; font-weight: 750; letter-spacing: 0.06em; text-transform: uppercase; color: #9cc0ff; background: rgba(138, 180, 255, 0.13); padding: 2px 6px; border-radius: 6px; }
    .value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; border-radius: 4px; }
    .value.code { font: 500 12px/1.4 ui-monospace, "SF Mono", Consolas, monospace; }
    .caption { flex: 0 1 auto; min-width: 0; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: rgba(243, 244, 248, 0.58); }
    .caption b { font-weight: 600; color: rgba(243, 244, 248, 0.78); margin-inline-end: 4px; }
    .caption.late b { color: #ff9f8f; }
    .chip-swatch { flex: none; width: 14px; height: 14px; border-radius: 4px; background: var(--swatch); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25); }
    .icon.mini { height: 26px; min-width: 26px; padding: 0 5px; }
    .icon.mini svg { width: 14px; height: 14px; }
    .icon[aria-expanded="true"] { background: rgba(255, 255, 255, 0.14); }
    .detail { margin: 0; max-height: 240px; overflow: auto; padding: 8px 10px; border-radius: 8px; background: rgba(0, 0, 0, 0.28); font: 11.5px/1.5 ui-monospace, "SF Mono", Consolas, monospace;
      white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; direction: ltr; text-align: left; }
    .bar .detail.sheet { display: block; padding: 8px 10px; }
    /* Translate */
    .languages { display: flex; align-items: center; gap: 8px; }
    .from { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; color: rgba(243, 244, 248, 0.7); }
    .languages svg { color: rgba(243, 244, 248, 0.5); }
    .languages select { flex: 1; max-width: 60%; cursor: pointer; }
    .result { min-height: 36px; max-height: 220px; overflow: auto; padding: 8px 10px; border-radius: 8px; background: rgba(255, 255, 255, 0.07); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; font-size: 13.5px; line-height: 1.5; }
    .result.failed { color: #ffb4a8; }
    .progress { height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.1); overflow: hidden; }
    .progress span { display: block; height: 100%; width: 0; background: #8ab4ff; border-radius: inherit; transition: width 0.2s; }
    .actions.between { justify-content: space-between; }
    /* Ask */
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { font-size: 12px; font-weight: 600; padding: 5px 11px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.05); cursor: pointer; }
    .chip:hover { background: rgba(255, 255, 255, 0.13); border-color: rgba(255, 255, 255, 0.24); }
    .ask-line { display: flex; gap: 6px; }
    .ask-line .field { flex: 1; }
    .icon.send { background: #8ab4ff; color: #0b1a33; min-width: 32px; height: auto; }
    .icon.send:hover { background: #a5c5ff; }
    .fine { margin: 0; font-size: 11.5px; color: rgba(243, 244, 248, 0.55); }
    /* More */
    .menu { display: grid; gap: 1px; }
    .menu-item { display: flex; align-items: center; gap: 10px; width: 100%; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; cursor: pointer; text-align: start; }
    .menu-item:hover { background: rgba(255, 255, 255, 0.1); }
    .menu-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stats { margin: 2px 0 0; padding: 7px 10px 0; border-top: 1px solid rgba(255, 255, 255, 0.09); font-size: 11.5px; color: rgba(243, 244, 248, 0.55); font-variant-numeric: tabular-nums; }
    /* Read aloud */
    .reader { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 2px; max-width: calc(100vw - 32px);
      padding-block: 5px; padding-inline: 14px 5px; border-radius: 999px; background: rgba(27, 29, 37, 0.97); border: 1px solid rgba(255, 255, 255, 0.09);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3), 0 2px 6px rgba(0, 0, 0, 0.22); animation: rise 0.16s ease-out; }
    .reader .icon { border-radius: 999px; }
    .wave { display: inline-flex; align-items: center; gap: 2px; height: 14px; width: 13px; margin-inline-end: 8px; }
    .wave span { width: 3px; height: 4px; border-radius: 2px; background: #8ab4ff; animation: wave 1s ease-in-out infinite; }
    .wave span:nth-child(2) { animation-delay: -0.33s; }
    .wave span:nth-child(3) { animation-delay: -0.66s; }
    .reader.paused .wave span { animation-play-state: paused; }
    .reader-label { font-size: 12.5px; font-weight: 600; margin-inline-end: 8px; white-space: nowrap; }
    .speed { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; min-width: 44px; }
    .panel { --line: rgba(17, 22, 36, 0.09); --soft: rgba(17, 22, 36, 0.05); --muted: #636b7e; --from: 16px;
      position: fixed; top: 12px; bottom: 12px; inset-inline-end: 12px; width: 340px; max-width: calc(100vw - 24px); display: flex; flex-direction: column;
      background: #ffffff; color: #1b2030; border-radius: 16px; box-shadow: 0 20px 56px rgba(15, 20, 35, 0.3), 0 0 0 1px rgba(15, 20, 35, 0.07); overflow: hidden; animation: slide 0.2s ease-out; }
    .panel:dir(rtl) { --from: -16px; }
    @media (prefers-color-scheme: dark) {
      .panel { --line: rgba(255, 255, 255, 0.09); --soft: rgba(255, 255, 255, 0.06); --muted: #9aa3b6; background: #1b1e26; color: #eef0f5; box-shadow: 0 20px 56px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08); }
    }
    .panel-head { display: flex; align-items: center; gap: 10px; padding: 12px 10px 12px 16px; padding-inline: 16px 10px; border-bottom: 1px solid var(--line); }
    .panel-head .mark { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: linear-gradient(135deg, #ffe066, #ffb347); color: #3d2b00; flex: none; }
    .panel h2 { font-size: 15px; font-weight: 650; margin: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .badge { min-width: 22px; padding: 1px 8px; border-radius: 999px; background: var(--soft); font-size: 12px; font-weight: 650; text-align: center; color: var(--muted); }
    .panel .icon:hover { background: var(--soft); }
    .panel-body { flex: 1; overflow: auto; padding: 12px 10px 16px; overscroll-behavior: contain; }
    .label { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 6px 6px 6px; }
    .panel textarea { border: 1px solid var(--line); background: var(--soft); min-height: 64px; }
    .panel textarea::placeholder { color: var(--muted); }
    .note-box { padding: 0 6px 10px; }
    .item { display: grid; grid-template-columns: 4px 1fr auto; gap: 10px; width: 100%; text-align: start; padding: 9px 8px 9px 6px; border-radius: 10px; align-items: stretch; }
    .item + .item { margin-top: 2px; }
    .item.goes { cursor: pointer; border: 0; background: transparent; }
    .item.goes:hover { background: var(--soft); }
    .swatch-bar { border-radius: 3px; background: var(--swatch); min-height: 18px; }
    .quote { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; font-size: 13px; line-height: 1.45; }
    .item-note { display: block; margin-top: 4px; font-size: 12px; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
    .orphan { opacity: 0.75; }
    .orphan .swatch-bar { background: repeating-linear-gradient(180deg, var(--swatch) 0 4px, transparent 4px 7px); }
    .orphan .icon { align-self: start; color: var(--muted); }
    .hint { font-size: 12px; color: var(--muted); margin: 2px 6px 8px; }
    .empty { text-align: center; color: var(--muted); padding: 28px 18px; font-size: 13px; }
    .empty svg { width: 28px; height: 28px; display: block; margin: 0 auto 10px; opacity: 0.6; }
    .panel-foot { border-top: 1px solid var(--line); padding: 10px 12px; display: flex; }
    .panel-foot .text-button { flex: 1; background: var(--soft); display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 8px 12px; }
    .panel-foot .text-button:hover { background: var(--line); }
  `;

  // ---------------------------------------------------------------- state
  let texts = { colors: {} };
  let items = []; // this page's highlights, as kept: { id, color, exact, prefix, suffix, start, end, note, t }
  let pageNote = '';
  let toolbarOn = true; // Settings: the toolbar shows on every selection (off: only the right-click menu and Alt+Shift+H)
  let lastColor = COLORS[0];
  let customs = []; // the colours of one's own used lately, newest first (the first is offered beside the others)
  const usedCustom = (color) => { if (CUSTOM.test(color)) customs = [color, ...customs.filter((x) => x !== color)].slice(0, CUSTOMS_SHOWN); };
  let watchUntil = 0;
  let focusWanted = null; // a highlight to go to once it is found (from the switcher)
  let insightsOn = true; // Settings: the line saying what the selection is
  let translateTo = 'en'; // Translate's language (Settings, or the one chosen in it last)
  let languages = ['en']; // the languages Translate offers
  const placed = new Map(); // id -> { range, marks, start, end }: the ones found on the page

  const ask = (message) => (alive() ? chrome.runtime.sendMessage({ type: HIGHLIGHT, ...message }) : Promise.reject(new Error('gone')));
  const itemOf = (id) => items.find((x) => x.id === id) || null;
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');

  // ---------------------------------------------------------------- painting
  const MARKERS = new Set(['noted', 'focus', 'reading', 'spoken']); // (not colours: drawn over them)
  const registry = (() => {
    if (!PAINTS) return null;
    try {
      const made = Object.fromEntries([...COLORS, ...MARKERS].map((name) => [name, new Highlight()]));
      made.noted.priority = 1;
      made.focus.priority = 2;
      made.reading.priority = 3;
      made.spoken.priority = 4;
      for (const [name, highlight] of Object.entries(made)) CSS.highlights.set(highlightName(name), highlight);
      return made;
    } catch { return null; } // (a browser that has the API but won't take ours from here: the elements, then)
  })();
  // A colour's highlight: one of one's own gets its own as it is first used.
  function brush(color) {
    if (!registry[color]) { registry[color] = new Highlight(); CSS.highlights.set(highlightName(color), registry[color]); }
    return registry[color];
  }
  // A colour of one's own is styled by the background (scripting.insertCSS, like the others), asked once for each.
  const styled = new Set();
  let unstyled = null;
  function styleColor(color) {
    if (!CUSTOM.test(color) || styled.has(color)) return;
    styled.add(color);
    if (!unstyled) {
      unstyled = [];
      queueMicrotask(() => {
        const colors = unstyled;
        unstyled = null;
        ask({ action: 'colors', colors }).catch(() => colors.forEach((x) => styled.delete(x)));
      });
    }
    unstyled.push(color);
  }
  function paint(item, at, page) {
    const range = anchoring.toRange(page, at.start, at.end);
    if (!range) return false;
    const entry = { range, marks: [], start: at.start, end: at.end };
    styleColor(item.color);
    if (registry) {
      brush(item.color).add(range);
      if (item.note) registry.noted.add(range);
    } else {
      for (const { node, from, to } of anchoring.pieces(page, at.start, at.end)) {
        if (to < node.data.length) node.splitText(to);
        const piece = from > 0 ? node.splitText(from) : node;
        const mark = document.createElement(MARK);
        mark.dataset.id = item.id;
        mark.dataset.color = item.color;
        if (item.note) mark.dataset.note = '';
        piece.parentNode.insertBefore(mark, piece);
        mark.appendChild(piece);
        entry.marks.push(mark);
      }
      if (!entry.marks.length) return false;
      entry.range = document.createRange();
      entry.range.setStartBefore(entry.marks[0]);
      entry.range.setEndAfter(entry.marks[entry.marks.length - 1]);
    }
    placed.set(item.id, entry);
    return true;
  }
  function unpaint(id) {
    const entry = placed.get(id);
    if (!entry) return;
    placed.delete(id);
    if (registry) for (const highlight of Object.values(registry)) highlight.delete(entry.range);
    for (const mark of entry.marks) if (mark.parentNode) mark.replaceWith(...mark.childNodes);
  }
  function repaint(item) {
    const entry = placed.get(item.id);
    if (!entry) return;
    styleColor(item.color);
    if (registry) {
      for (const [name, highlight] of Object.entries(registry)) if (!MARKERS.has(name)) highlight.delete(entry.range);
      brush(item.color).add(entry.range);
      if (item.note) registry.noted.add(entry.range); else registry.noted.delete(entry.range);
    } else {
      for (const mark of entry.marks) {
        mark.dataset.color = item.color;
        if (item.note) mark.dataset.note = ''; else delete mark.dataset.note;
      }
    }
  }
  // Find and draw the ones not drawn yet (all of them in one reading of the page's text; again after each one wrapped).
  function anchorAll() {
    let page = anchoring.pageText();
    let found = false;
    for (const item of items) {
      if (placed.has(item.id)) continue;
      const at = anchoring.anchor(item, page);
      if (at && paint(item, at, page)) {
        found = true;
        if (!registry) page = anchoring.pageText();
      }
    }
    if (found && focusWanted && placed.has(focusWanted)) { const id = focusWanted; focusWanted = null; reveal(id); }
    return found;
  }
  const pending = () => items.filter((x) => !placed.has(x.id));

  // A page that brings its text in late (or changes it): what isn't found yet is looked for again in what it adds, for a while.
  let observer = null, watchTimer = 0, watchEnd = 0;
  function watch() {
    if (observer || !pending().length || Date.now() >= watchUntil || !document.body || typeof MutationObserver !== 'function') return;
    observer = new MutationObserver(() => {
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        if (anchorAll()) renderPanel();
        if (!pending().length || Date.now() >= watchUntil) stopWatching();
      }, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    watchEnd = setTimeout(stopWatching, Math.max(0, watchUntil - Date.now()));
  }
  function stopWatching() {
    if (observer) observer.disconnect();
    observer = null;
    clearTimeout(watchTimer);
    clearTimeout(watchEnd);
    renderPanel();
  }

  // The page's highlights as kept now (the background's answer): draws the new ones, takes off the ones gone, recolours.
  function sync(next) {
    const ids = new Set(next.map((x) => x.id));
    for (const id of [...placed.keys()]) if (!ids.has(id)) unpaint(id);
    const before = new Map(items.map((x) => [x.id, x]));
    items = next;
    for (const item of items) {
      const old = before.get(item.id);
      if (old && (old.color !== item.color || old.note !== item.note)) repaint(item);
    }
    anchorAll();
    watch();
    if (popover && !itemOf(popover.id)) closePopover();
    renderPanel();
  }
  let loading = null;
  function loadState() {
    loading = ask({ action: 'state' }).then((answer) => {
      if (!answer || !Array.isArray(answer.items)) return;
      texts = answer.texts || texts;
      toolbarOn = answer.toolbar !== false;
      insightsOn = answer.insights !== false;
      if (Array.isArray(answer.languages) && answer.languages.length) languages = answer.languages.filter((x) => typeof x === 'string');
      if (typeof answer.translateTo === 'string') translateTo = answer.translateTo;
      layer.dir = answer.dir === 'rtl' ? 'rtl' : 'ltr';
      if (answer.lang) layer.lang = answer.lang;
      if (!panel || !panel.note.matches(':focus')) pageNote = typeof answer.note === 'string' ? answer.note : '';
      if (typeof answer.focus === 'string') focusWanted = answer.focus;
      if (Array.isArray(answer.customs)) customs = answer.customs.filter((x) => typeof x === 'string' && CUSTOM.test(x)).slice(0, CUSTOMS_SHOWN);
      if (!watchUntil) watchUntil = Date.now() + (Number.isFinite(answer.watch) ? answer.watch : 10000);
      sync(answer.items);
      if (focusWanted && placed.has(focusWanted)) { const id = focusWanted; focusWanted = null; reveal(id); }
    }).catch(() => {});
    return loading;
  }
  let refreshTimer = 0;
  const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(loadState, 150); };

  // ---------------------------------------------------------------- the shadow root
  const host = document.createElement('windowful-highlighter');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const layer = document.createElement('div');
  layer.className = 'layer';
  root.append(style, layer);
  const shown = () => { if (!host.isConnected) document.documentElement.append(host); };
  const make = (tag, className, text, testid) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    if (testid) element.dataset.testid = testid;
    return element;
  };
  const template = document.createElement('template');
  const icon = (name) => {
    template.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + ICONS[name] + '</svg>'; // (the constants above: never the page's text)
    return template.content.firstChild.cloneNode(true);
  };
  function iconButton(name, label, testid, action, className = 'icon') {
    const button = make('button', className, null, testid);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(icon(name));
    button.addEventListener('click', (event) => { event.stopPropagation(); action(event); });
    return button;
  }
  function textButton(label, testid, action, className = 'text-button') {
    const button = make('button', className, label, testid);
    button.type = 'button';
    button.addEventListener('click', (event) => { event.stopPropagation(); action(event); });
    return button;
  }
  function swatch(color, testid, action, pressed) {
    const button = make('button', 'swatch', null, testid);
    button.type = 'button';
    button.dataset.color = color;
    button.style.setProperty('--swatch', swatchOf(color));
    const label = CUSTOM.test(color) ? texts.customColor || color : texts.colors[color] || color;
    button.title = label;
    button.setAttribute('aria-label', label);
    if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
    button.addEventListener('click', (event) => { event.stopPropagation(); action(color); });
    return button;
  }
  // The colours offered: the nine, and one of one's own (`own`, else the one used last) when there is one.
  const choices = (own) => [...COLORS, ...[CUSTOM.test(own) ? own : customs[0]].filter(Boolean)];

  // ---------------------------------------------------------------- a colour of one's own
  const clamp = (number) => Math.min(1, Math.max(0, number));
  function hexOf(hue, saturation, value) {
    const channel = (offset) => {
      const position = (offset + hue / 60) % 6;
      return value - value * saturation * Math.max(0, Math.min(position, 4 - position, 1));
    };
    return '#' + [channel(5), channel(3), channel(1)].map((part) => Math.round(part * 255).toString(16).padStart(2, '0')).join('');
  }
  function shadeOf(hex) {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
    const most = Math.max(red, green, blue), spread = most - Math.min(red, green, blue);
    const sixth = !spread ? 0 : most === red ? ((green - blue) / spread + 6) % 6 : most === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
    return { hue: sixth * 60, saturation: most ? spread / most : 0, value: most, grey: !spread };
  }
  // '#abc', 'abc', '#aabbcc' or 'AABBCC' as '#aabbcc'; null when it is none of them.
  function readHex(text) {
    const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(text).trim());
    if (!match) return null;
    return '#' + (match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1]).toLowerCase();
  }
  // The picker, drawn in the page itself (the browser's own window would close with the toolbar when the page is clicked to
  // close it, the colour lost): a field of shades, a hue, its code, the ones used lately; `apply` gets '#rrggbb'.
  function colorPanel(start, apply) {
    let chosen = CUSTOM.test(start) ? start : PICKER_START;
    let { hue, saturation, value } = shadeOf(chosen);
    const panel = make('div', 'custom', null, 'highlight-color-panel');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.pickColor || '');
    const pad = make('div', 'pad', null, 'highlight-color-pad');
    pad.tabIndex = 0;
    pad.dataset.autofocus = 'keyboard';
    pad.setAttribute('role', 'slider');
    pad.setAttribute('aria-label', texts.colorShade || '');
    const thumb = make('span', 'thumb', null, 'highlight-color-pad-thumb');
    pad.append(thumb);
    const hueInput = make('input', 'hue', null, 'highlight-color-hue');
    hueInput.type = 'range';
    hueInput.min = '0';
    hueInput.max = '359';
    hueInput.setAttribute('aria-label', texts.colorHue || '');
    const preview = make('span', 'preview', null, 'highlight-color-preview');
    const field = make('input', 'hex', null, 'highlight-color-hex');
    field.type = 'text';
    field.spellcheck = false;
    field.autocomplete = 'off';
    field.dir = 'ltr';
    field.setAttribute('aria-label', texts.colorHex || '');
    // (its code all selected when it is focused, so what is typed replaces it; the click that focused it leaves it so)
    let focusing = false;
    field.addEventListener('mousedown', () => { focusing = root.activeElement !== field; });
    field.addEventListener('focus', () => field.select());
    field.addEventListener('mouseup', (event) => { if (focusing) event.preventDefault(); focusing = false; });
    const use = make('button', 'text-button primary', texts.useColor || '', 'highlight-color-apply');
    use.type = 'button';
    function draw({ typing = false } = {}) {
      pad.style.setProperty('--hue', `hsl(${Math.round(hue)} 100% 50%)`);
      thumb.style.left = saturation * 100 + '%';
      thumb.style.top = (1 - value) * 100 + '%';
      pad.setAttribute('aria-valuetext', chosen);
      hueInput.value = String(Math.round(hue));
      preview.style.setProperty('--swatch', chosen);
      if (!typing) field.value = chosen;
      field.removeAttribute('aria-invalid');
    }
    const shade = () => { chosen = hexOf(hue, saturation, value); draw(); };
    function done() {
      const typed = readHex(field.value);
      if (!typed) { field.setAttribute('aria-invalid', 'true'); field.focus(); return; }
      apply(typed);
    }
    let dragging = false;
    const fromPointer = (event) => {
      const box = pad.getBoundingClientRect();
      if (!box.width || !box.height) return;
      saturation = clamp((event.clientX - box.left) / box.width);
      value = 1 - clamp((event.clientY - box.top) / box.height);
      shade();
    };
    pad.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      pad.focus();
      if (pad.setPointerCapture) try { pad.setPointerCapture(event.pointerId); } catch {}
      dragging = true;
      fromPointer(event);
    });
    pad.addEventListener('pointermove', (event) => { if (dragging) fromPointer(event); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(type, () => { dragging = false; });
    pad.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 0.1 : 0.02;
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (event.key === 'Enter') { event.preventDefault(); apply(chosen); return; }
      if (!moves[event.key]) return;
      event.preventDefault();
      saturation = clamp(saturation + moves[event.key][0]);
      value = clamp(value + moves[event.key][1]);
      shade();
    });
    hueInput.addEventListener('input', () => { hue = Number(hueInput.value) || 0; shade(); });
    field.addEventListener('input', () => {
      const typed = readHex(field.value);
      if (!typed) return;
      const read = shadeOf(typed);
      chosen = typed;
      ({ saturation, value } = read);
      if (!read.grey) hue = read.hue; // (a grey has no hue: the one shown stays)
      draw({ typing: true });
    });
    field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); done(); } });
    use.addEventListener('click', (event) => { event.stopPropagation(); done(); });
    const line = make('div', 'custom-line', null, 'highlight-color-line');
    line.append(preview, field, use);
    panel.append(pad, hueInput, line);
    if (customs.length) {
      const recent = make('div', 'row recent', null, 'highlight-color-recent');
      recent.setAttribute('role', 'group');
      recent.setAttribute('aria-label', texts.colorRecent || '');
      for (const color of customs) {
        const button = swatch(color, 'highlight-color-recent-swatch', apply);
        button.title = color;
        button.setAttribute('aria-label', color);
        recent.append(button);
      }
      panel.append(recent);
    }
    draw();
    return panel;
  }
  // One panel at a time under a holder's buttons (the colour picker, Translate, Ask, More, an insight's details): the button
  // that opened it says so, the holder keeps its width (the panel wraps under the buttons, as wide as they are), Escape
  // closes it and gives its button the focus back. `place()` puts the holder by its text again as it grows or shrinks.
  function sheets(holder, place) {
    let open = null; // { button, panel, closed }
    function close({ focus = true } = {}) {
      if (!open) return;
      const { button, panel, closed } = open;
      open = null;
      panel.remove();
      holder.style.removeProperty('width');
      button.setAttribute('aria-expanded', 'false');
      if (closed) closed();
      place();
      if (focus && button.isConnected) button.focus();
    }
    // `build()`: the panel, or { panel, closed } when something must stop as it goes. Its [data-autofocus] element takes
    // the focus: 'always', or 'keyboard' (only when it was opened with the keyboard).
    function toggle(button, build, event) {
      const again = open && open.button === button;
      close({ focus: false });
      if (again) { button.focus(); return; }
      if (holder.offsetWidth) holder.style.width = holder.offsetWidth + 'px';
      const made = build();
      const panel = made.panel || made;
      panel.classList.add('sheet');
      panel.addEventListener('keydown', (keyEvent) => {
        if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); keyEvent.stopPropagation(); close(); }
        else if (/^(Arrow|Home$|End$)/.test(keyEvent.key)) keyEvent.stopPropagation(); // (its own: not the holder's ← →)
      });
      const row = button.parentElement.closest('.row'); // (in a row of the holder's: under it, else under the buttons)
      holder.insertBefore(panel, row && row.parentElement === holder ? row.nextSibling : null);
      open = { button, panel, closed: made.closed };
      button.setAttribute('aria-expanded', 'true');
      place();
      const first = panel.matches('[data-autofocus]') ? panel : panel.querySelector('[data-autofocus]');
      if (first && (first.dataset.autofocus === 'always' || !(event && event.detail))) first.focus();
    }
    return { toggle, close };
  }
  // The button that opens the picker in a holder's `sheet` (the toolbar, a highlight's popover), from `start()`.
  function picker(testid, start, action, sheet) {
    const button = make('button', 'swatch picker', null, testid);
    button.type = 'button';
    button.title = texts.pickColor || '';
    button.setAttribute('aria-label', texts.pickColor || '');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      sheet.toggle(button, () => colorPanel(start(), action), event);
    });
    return button;
  }
  // ←/→ (the other way round right to left; ↑/↓ for a `vertical` one), Home and End move along a group's buttons; one of
  // them is in the Tab order.
  function rove(group, { vertical = false } = {}) {
    const buttons = () => [...group.querySelectorAll(':scope > button:not(:disabled)')];
    buttons().forEach((button, i) => { button.tabIndex = i ? -1 : 0; });
    group.addEventListener('keydown', (event) => {
      const list = buttons();
      const at = list.indexOf(root.activeElement);
      if (at < 0) return;
      const rtl = layer.dir === 'rtl';
      const forward = vertical ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight', back = vertical ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
      const to = event.key === forward ? (at + 1) % list.length : event.key === back ? (at - 1 + list.length) % list.length : event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 : -1;
      if (to < 0) return;
      event.preventDefault();
      event.stopPropagation();
      list[at].tabIndex = -1;
      list[to].tabIndex = 0;
      list[to].focus();
    });
  }
  // Beside a place on screen: above it, else below it, inside the window.
  function putBy(element, rect) {
    const width = element.offsetWidth || 0, height = element.offsetHeight || 0, gap = 10;
    let top = rect.top - height - gap;
    if (top < 8) top = rect.bottom + gap;
    top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
    element.style.top = top + 'px';
    element.style.left = left + 'px';
  }
  const rectOf = (range) => {
    const lines = range && range.getClientRects ? [...range.getClientRects()] : [];
    if (!lines.length) return range && range.getBoundingClientRect ? range.getBoundingClientRect() : { top: 0, bottom: 0, left: 0, width: 0 };
    const first = lines[0], last = lines[lines.length - 1];
    return first.bottom < 0 && last.bottom > 0 ? last : first; // (a long one: its first line, or its last while the first is scrolled off the top)
  };

  // ---------------------------------------------------------------- the selection's toolbar
  let toolbar = null; // { element, range, text, lang, sheet }
  function selectionRange() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.toString().trim()) return null;
    const active = document.activeElement;
    if (active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.nodeName) || active.isContentEditable)) return null; // (the page's fields are theirs)
    const range = selection.getRangeAt(0);
    const start = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    if (start && start.closest && start.closest('[contenteditable]:not([contenteditable="false"])')) return null;
    return range;
  }
  function showToolbar(range, { focus = false } = {}) {
    hideToolbar();
    closePopover();
    shown();
    const element = make('div', 'bar', null, 'highlight-toolbar');
    element.setAttribute('role', 'toolbar');
    element.setAttribute('aria-label', texts.toolbar || '');
    const selection = window.getSelection();
    const text = (selection && !selection.isCollapsed ? selection.toString() : range.toString()).trim();
    const sheet = sheets(element, () => { if (toolbar && toolbar.element === element) putBy(element, rectOf(toolbar.range)); });
    toolbar = { element, range: range.cloneRange(), text, lang: languageAt(range), sheet };
    for (const color of choices()) element.append(swatch(color, 'highlight-toolbar-color', (chosen) => create(chosen)));
    element.append(picker('highlight-toolbar-pick', () => customs[0], (chosen) => create(chosen), sheet));
    element.append(make('span', 'divider'));
    element.append(iconButton('note', texts.addNote, 'highlight-toolbar-note', () => create(lastColor, { withNote: true })));
    element.append(iconButton('copy', texts.copy, 'highlight-toolbar-copy', () => copyQuote(toolbar && toolbar.range, false)));
    element.append(iconButton('link', texts.copyLink, 'highlight-toolbar-link', () => copyQuote(toolbar && toolbar.range, true)));
    element.append(make('span', 'divider'));
    const opens = (button, popup) => { button.setAttribute('aria-haspopup', popup); button.setAttribute('aria-expanded', 'false'); return button; };
    const translateButton = opens(iconButton('translate', texts.translate, 'highlight-toolbar-translate', (event) => translateSelection(translateButton, event)), 'dialog');
    const askButton = opens(iconButton('sparkle', texts.ask, 'highlight-toolbar-ask', (event) => sheet.toggle(askButton, () => askPanel(text), event)), 'dialog');
    element.append(translateButton, askButton, iconButton('search', texts.search, 'highlight-toolbar-search', () => { hideToolbar(); ask({ action: 'search', text }).catch(() => {}); }));
    if (canSpeak()) element.append(iconButton('speaker', texts.speak, 'highlight-toolbar-speak', () => readAloud(toolbar.range, toolbar.lang)));
    element.append(make('span', 'divider'));
    const moreButton = opens(iconButton('more', texts.more, 'highlight-toolbar-more', (event) => sheet.toggle(moreButton, morePanel, event)), 'menu');
    element.append(moreButton);
    if (insightsOn && insights) { const line = insightLine(text, toolbar.lang); if (line) element.append(line); }
    // (keeps the page's selection; its fields and the text to select in it take the mouse)
    element.addEventListener('mousedown', (event) => { if (!event.target.closest('input, select, textarea, .result, .detail')) event.preventDefault(); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideToolbar(); } });
    rove(element);
    layer.append(element);
    putBy(element, rectOf(range));
    if (focus) element.querySelector('button').focus();
  }
  function hideToolbar() {
    if (!toolbar) return;
    const { element, sheet } = toolbar;
    toolbar = null;
    sheet.close({ focus: false });
    element.remove();
  }
  // The language of the selected text: its element's (lang), else the page's, else the browser's.
  function languageAt(range) {
    const node = range.commonAncestorContainer;
    const element = node && (node.nodeType === 1 ? node : node.parentElement);
    const tagged = element && element.closest ? element.closest('[lang]') : null;
    for (const candidate of [tagged && tagged.getAttribute('lang'), document.documentElement.lang, navigator.language]) {
      if (!candidate || !candidate.trim()) continue;
      try { const [canonical] = Intl.getCanonicalLocales(candidate.trim()); if (canonical) return canonical; } catch {}
    }
    return 'en';
  }

  // ---------------------------------------------------------------- what the selection is
  const CODE_KINDS = new Set(['jwt', 'base64', 'url', 'html', 'json', 'color', 'link']);
  function insightLine(text, lang) {
    let found = [];
    try { found = insights.find(text, { lang }).slice(0, 2); } catch {}
    if (!found.length) return null;
    const line = make('div', 'insights', null, 'highlight-insights');
    line.setAttribute('role', 'group');
    line.setAttribute('aria-label', texts.insights || '');
    for (const insight of found) line.append(insightRow(insight, lang));
    return line;
  }
  function insightRow(insight, lang) {
    const row = make('div', 'insight', null, 'highlight-insight');
    row.dataset.kind = insight.kind;
    row.append(make('span', 'kind', (texts.kinds && texts.kinds[insight.kind]) || insight.kind, 'highlight-insight-kind'));
    if (insight.kind === 'color') {
      const chip = make('span', 'chip-swatch', null, 'highlight-insight-swatch');
      chip.style.setProperty('--swatch', insight.swatch);
      row.append(chip);
    }
    const value = make('span', 'value' + (CODE_KINDS.has(insight.kind) ? ' code' : ''), insight.value || '', 'highlight-insight-value');
    value.title = insight.value || '';
    if (CODE_KINDS.has(insight.kind)) value.dir = 'ltr';
    const caption = make('span', 'caption', insight.caption || '', 'highlight-insight-caption');
    let copied = insight.copy || insight.value || '';
    const copy = iconButton('copy', texts.copy, 'highlight-insight-copy', async () => {
      hideToolbar();
      toast((await copyText(copied)) ? texts.copied : texts.copyFailed);
    }, 'icon mini');
    if (insight.kind === 'jwt' && Number.isFinite(insight.expires)) {
      const late = insight.expires <= Date.now();
      caption.classList.toggle('late', late);
      caption.append(make('b', null, late ? texts.expired : texts.expires), insights.relative(insight.expires, lang));
    }
    if (insight.kind === 'currency') { // (in your currency: the background has the day's rates)
      caption.textContent = insights.money(insight.amount, insight.currency, lang);
      value.textContent = texts.converting || '…';
      value.classList.add('waiting');
      copy.disabled = true;
      ask({ action: 'rate', amount: insight.amount, currency: insight.currency }).catch(() => null).then((answer) => {
        value.classList.remove('waiting');
        if (!answer || answer.failed || !Number.isFinite(answer.value)) { value.textContent = texts.rateFailed || ''; return; }
        copied = insights.money(answer.value, answer.to, lang);
        value.textContent = '≈ ' + copied;
        value.title = answer.note || '';
        copy.disabled = false;
      });
    }
    row.append(value, caption, copy);
    if (insight.detail) {
      const details = iconButton('details', texts.details, 'highlight-insight-details', (event) => toolbar.sheet.toggle(details, () => {
        const detail = make('pre', 'detail', insight.detail, 'highlight-insight-detail');
        detail.tabIndex = 0;
        detail.dataset.autofocus = 'keyboard';
        return detail;
      }, event), 'icon mini');
      details.setAttribute('aria-expanded', 'false');
      row.append(details);
    }
    if (insight.kind === 'link') row.append(iconButton('open', texts.open, 'highlight-insight-open', () => { hideToolbar(); ask({ action: 'open', url: insight.url }).catch(() => {}); }, 'icon mini'));
    return row;
  }

  // ---------------------------------------------------------------- Translate
  // On the device with the browser's Translator (the language models it downloads once), else Google Translate in a tab.
  const translators = new Map(); // 'from>to' -> a Translator's promise
  let detector = null;
  const namesIn = new Map();
  function languageName(code) {
    const lang = layer.lang || 'en';
    if (!namesIn.has(lang)) { try { namesIn.set(lang, new Intl.DisplayNames([lang], { type: 'language' })); } catch { namesIn.set(lang, null); } }
    try { return (namesIn.get(lang) && namesIn.get(lang).of(code)) || code; } catch { return code; }
  }
  // A language as Translator names it: 'en', 'pt', 'zh', 'zh-Hant'.
  function translatorCode(lang) {
    const lower = String(lang || '').toLowerCase();
    if (/^zh-(hant|tw|hk|mo)/.test(lower)) return 'zh-Hant';
    return { iw: 'he', nb: 'no', nn: 'no' }[lower.split('-')[0]] || lower.split('-')[0];
  }
  async function sourceLanguage(text, fallback) {
    if (typeof LanguageDetector !== 'undefined') {
      try {
        if ((await LanguageDetector.availability()) === 'available') {
          detector = detector || LanguageDetector.create();
          const [best] = await (await detector).detect(text.slice(0, 1000));
          if (best && best.detectedLanguage && best.detectedLanguage !== 'und' && best.confidence >= 0.5) return translatorCode(best.detectedLanguage);
        }
      } catch { detector = null; }
    }
    return translatorCode(fallback);
  }
  function translateSelection(button, event) {
    const { text } = toolbar;
    if (typeof Translator === 'undefined') { hideToolbar(); ask({ action: 'translate', text }).catch(() => {}); return; }
    toolbar.sheet.toggle(button, () => translatePanel(text, toolbar.lang), event);
  }
  function translatePanel(text, pageLang) {
    const panel = make('div', 'translate', null, 'highlight-translate');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.translate || '');
    const head = make('div', 'languages');
    const from = make('span', 'from', '…', 'highlight-translate-from');
    from.title = texts.translateFrom || '';
    const arrow = make('span', 'flip');
    arrow.append(icon('arrow'));
    const select = make('select', 'field', null, 'highlight-translate-to');
    select.setAttribute('aria-label', texts.translateTo || '');
    select.dataset.autofocus = 'keyboard';
    const names = languages.map((code) => [code, languageName(code)]).sort((first, second) => first[1].localeCompare(second[1], layer.lang || undefined));
    for (const [code, name] of names) {
      const option = make('option', null, name, 'highlight-translate-language');
      option.value = code;
      select.append(option);
    }
    select.value = languages.includes(translateTo) ? translateTo : languages[0];
    head.append(from, arrow, select);
    const result = make('div', 'result', null, 'highlight-translate-result');
    result.setAttribute('aria-live', 'polite');
    const progress = make('div', 'progress', null, 'highlight-translate-progress');
    const fill = make('span');
    progress.append(fill);
    progress.hidden = true;
    let translated = '';
    const copy = textButton(texts.copy, 'highlight-translate-copy', async () => {
      hideToolbar();
      toast((await copyText(translated)) ? texts.copied : texts.copyFailed);
    });
    const web = textButton(texts.translateWeb, 'highlight-translate-web', () => {
      const to = select.value;
      hideToolbar();
      ask({ action: 'translate', text, to }).catch(() => {});
    });
    const actions = make('div', 'actions between');
    actions.append(web, copy);
    panel.append(head, result, progress, actions);
    let session = 0;
    const say = (message, { waiting = false, failed = false } = {}) => {
      result.textContent = message || '';
      result.classList.toggle('waiting', waiting);
      result.classList.toggle('failed', failed);
    };
    async function run() {
      const mine = ++session;
      const to = select.value;
      translated = '';
      copy.disabled = true;
      progress.hidden = true;
      say(texts.translating, { waiting: true });
      const source = await sourceLanguage(text, pageLang);
      if (mine !== session) return;
      from.textContent = languageName(source);
      if (source === to) { say(texts.translateSame); return; }
      const key = source + '>' + to;
      try {
        if (!translators.has(key)) {
          const availability = await Translator.availability({ sourceLanguage: source, targetLanguage: to });
          if (mine !== session) return;
          if (availability === 'unavailable') { say(texts.translateUnavailable, { failed: true }); return; }
          if (availability !== 'available') { say(texts.translatePreparing, { waiting: true }); progress.hidden = false; }
          const made = Translator.create({
            sourceLanguage: source, targetLanguage: to,
            monitor(monitor) { monitor.addEventListener('downloadprogress', (event) => { fill.style.width = Math.round((event.loaded || 0) * 100) + '%'; }); },
          });
          translators.set(key, made);
          made.catch(() => translators.delete(key));
        }
        const translator = await translators.get(key);
        if (mine !== session) return;
        progress.hidden = true;
        say(texts.translating, { waiting: true });
        const out = await translator.translate(text.slice(0, 4000));
        if (mine !== session) return;
        translated = out;
        say(out);
        copy.disabled = !out;
      } catch {
        if (mine === session) { progress.hidden = true; say(texts.translateFailed, { failed: true }); }
      }
    }
    select.addEventListener('change', () => {
      translateTo = select.value;
      ask({ action: 'translateTo', to: select.value }).catch(() => {});
      run();
    });
    run();
    return { panel, closed: () => { session++; } };
  }

  // ---------------------------------------------------------------- Ask an assistant
  function askPanel(text) {
    const panel = make('div', 'ask', null, 'highlight-ask');
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', texts.ask || '');
    const send = (kind) => {
      const question = input.value.trim();
      if (kind === 'question' && !question) { input.focus(); return; }
      hideToolbar();
      ask({ action: 'ask', kind, text, question }).catch(() => {});
    };
    const chips = make('div', 'chips', null, 'highlight-ask-kinds');
    chips.setAttribute('role', 'group');
    for (const kind of ['explain', 'summarize', 'check']) {
      const chip = textButton((texts.askKinds && texts.askKinds[kind]) || kind, 'highlight-ask-kind', () => send(kind), 'chip');
      chip.dataset.kind = kind;
      chips.append(chip);
    }
    rove(chips);
    const line = make('div', 'ask-line');
    const input = make('input', 'field', null, 'highlight-ask-input');
    input.type = 'text';
    input.maxLength = 500;
    input.placeholder = texts.askPlaceholder || '';
    input.setAttribute('aria-label', texts.askPlaceholder || '');
    input.setAttribute('enterkeyhint', 'send');
    input.dataset.autofocus = 'always';
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); send('question'); } });
    line.append(input, iconButton('arrow', texts.askSend, 'highlight-ask-send', () => send('question'), 'icon send flip'));
    panel.append(chips, line, make('p', 'fine', texts.askNote, 'highlight-ask-note'));
    return panel;
  }

  // ---------------------------------------------------------------- More
  function morePanel() {
    const { text, range, lang } = toolbar;
    const panel = make('div', 'more', null, 'highlight-more');
    const menu = make('div', 'menu', null, 'highlight-more-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', texts.more || '');
    const item = (name, label, testid, action) => {
      const button = make('button', 'menu-item', null, testid);
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.append(icon(name), make('span', null, label));
      button.addEventListener('click', (event) => { event.stopPropagation(); action(); });
      return button;
    };
    menu.append(
      item('snippet', texts.snippet, 'highlight-more-snippet', () => saveSnippet(text)),
      item('markdown', texts.markdown, 'highlight-more-markdown', () => copyMarkdown(range, text)),
      item('globe', texts.searchSite, 'highlight-more-site', () => { hideToolbar(); ask({ action: 'search', text, site: true }).catch(() => {}); }),
    );
    menu.firstChild.dataset.autofocus = 'keyboard';
    rove(menu, { vertical: true });
    const stats = make('p', 'stats', '\u00a0', 'highlight-more-stats');
    ask({ action: 'stats', ...countOf(text, lang) }).then((answer) => { if (answer && answer.text) stats.textContent = answer.text; }).catch(() => {});
    panel.append(menu, stats);
    return panel;
  }
  // Its words (as its language splits them: Chinese and Japanese too) and characters.
  function countOf(text, lang) {
    let words = 0;
    if (typeof Intl.Segmenter === 'function') {
      try { for (const piece of new Intl.Segmenter(lang, { granularity: 'word' }).segment(text)) if (piece.isWordLike) words++; } catch { words = 0; }
    }
    if (!words) words = (text.match(/\S+/g) || []).length;
    return { words, characters: [...text].length };
  }
  async function saveSnippet(text) {
    hideToolbar();
    const answer = await ask({ action: 'snippet', text }).catch(() => null);
    if (answer && answer.id) toast(texts.snippetSaved, () => ask({ action: 'snippets', id: answer.id }).catch(() => {}), { label: texts.snippetEdit, testid: 'highlight-toast-edit' });
    else toast(answer && answer.full ? texts.snippetsFull : texts.failed);
  }
  // A Markdown quote, with a link to the very place: "> the text\n>\n> — [the page](the link)".
  async function copyMarkdown(range, text) {
    const quote = anchoring.describe(range);
    hideToolbar();
    const title = (document.title.trim() || location.hostname).replace(/[\\[\]]/g, '\\$&');
    const link = (quote ? anchoring.link(location.href, quote) : location.href).replace(/[()]/g, (bracket) => (bracket === '(' ? '%28' : '%29'));
    const body = text.split(/\r?\n/).map((line) => ('> ' + line).trimEnd()).join('\n');
    toast((await copyText(`${body}\n>\n> — [${title}](${link})`)) ? texts.markdownCopied : texts.copyFailed);
  }

  // ---------------------------------------------------------------- Read aloud
  // The browser's speech, a sentence at a time (a voice on the device first: it says which word it is at), the sentence
  // and the word shown on the page as they are read; a pill at the bottom pauses, changes the speed, stops.
  const RATES = [1, 1.25, 1.5, 2, 0.75];
  const CHUNK_MAX = 220; // characters spoken at once at most (a long sentence: in parts, at a space)
  const canSpeak = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance === 'function';
  const stillMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let reader = null; // { spoken, parts, chunks, lang, voice, index, rate, paused, restart, token, element, pause, speed }
  // The text to read, and where each piece of it is on the page ({ at, node, from, length }); a line break between blocks.
  function readingOf(range) {
    const page = anchoring.pageText();
    const quote = anchoring.describe(range, page);
    if (!quote) return null;
    const blocks = new Map();
    const blockOf = (node) => {
      for (let element = node.parentElement; element && element !== document.body; element = element.parentElement) {
        if (!blocks.has(element)) blocks.set(element, getComputedStyle(element).display);
        if (!/^(inline|contents|ruby)/.test(blocks.get(element))) return element;
      }
      return document.body;
    };
    let spoken = '', previous = null;
    const parts = [];
    for (const { node, from, to } of anchoring.pieces(page, quote.start, quote.end)) {
      const block = blockOf(node);
      if (previous && block !== previous) spoken += '\n';
      previous = block;
      parts.push({ at: spoken.length, node, from, length: to - from });
      spoken += node.data.slice(from, to);
    }
    return parts.length ? { spoken, parts } : null;
  }
  // Sentences (each block's), long ones cut at a space; each [start, end) without the spaces around it.
  function chunksOf(spoken, lang) {
    const chunks = [];
    const add = (start, end) => {
      while (start < end && /\s/.test(spoken[start])) start++;
      while (end > start && /\s/.test(spoken[end - 1])) end--;
      while (end - start > CHUNK_MAX) {
        const cut = spoken.lastIndexOf(' ', start + CHUNK_MAX);
        const at = cut > start + CHUNK_MAX / 2 ? cut : start + CHUNK_MAX;
        chunks.push([start, at]);
        start = at;
        while (start < end && /\s/.test(spoken[start])) start++;
      }
      if (end > start) chunks.push([start, end]);
    };
    let segmenter = null;
    try { segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(lang, { granularity: 'sentence' }) : null; } catch {}
    for (const line of spoken.matchAll(/[^\n]+/g)) {
      if (!segmenter) { for (const sentence of line[0].matchAll(/[^.!?]+(?:[.!?]+|$)/g)) add(line.index + sentence.index, line.index + sentence.index + sentence[0].length); continue; }
      for (const { index, segment } of segmenter.segment(line[0])) add(line.index + index, line.index + index + segment.length);
    }
    return chunks;
  }
  // The page's range of [start, end) of the text read (null when the page has changed it since).
  function rangeOf(reading, start, end) {
    const { parts } = reading;
    const point = (offset, isEnd) => {
      let low = 0, high = parts.length - 1;
      while (low < high) { const middle = (low + high + 1) >> 1; if (parts[middle].at <= offset) low = middle; else high = middle - 1; }
      const part = parts[low], within = offset - part.at;
      if (within < part.length || (isEnd && within === part.length)) return [part.node, part.from + Math.max(0, within)];
      const next = parts[low + 1];
      return isEnd || !next ? [part.node, part.from + part.length] : [next.node, next.from]; // (in the line break between two)
    };
    try {
      const range = document.createRange();
      range.setStart(...point(start, false));
      range.setEnd(...point(end, true));
      return range;
    } catch { return null; }
  }
  function voiceFor(lang) {
    const voices = speechSynthesis.getVoices();
    const wanted = lang.toLowerCase(), base = wanted.split('-')[0];
    const same = voices.filter((voice) => voice.lang && voice.lang.toLowerCase().replace('_', '-').split('-')[0] === base);
    const exact = (voice) => voice.lang.toLowerCase().replace('_', '-') === wanted;
    return same.find((voice) => voice.localService && exact(voice)) || same.find((voice) => voice.localService) || same.find(exact) || same[0] || null;
  }
  const voicesReady = () => new Promise((resolve) => {
    if (speechSynthesis.getVoices().length) { resolve(); return; }
    const done = () => { speechSynthesis.removeEventListener('voiceschanged', done); resolve(); };
    speechSynthesis.addEventListener('voiceschanged', done);
    setTimeout(done, 300);
  });
  async function readAloud(range, lang) {
    hideToolbar();
    stopReading();
    const reading = readingOf(range);
    if (!reading) return;
    const chunks = chunksOf(reading.spoken, lang);
    if (!chunks.length) return;
    const selection = window.getSelection();
    if (selection) selection.removeAllRanges(); // (so what is read shows)
    shown();
    const current = { ...reading, chunks, lang, voice: null, index: 0, rate: 1, paused: false, restart: false, token: null };
    reader = current;
    readerPill(current);
    await voicesReady();
    if (reader !== current) return;
    current.voice = voiceFor(lang);
    speakFrom(0);
  }
  function speakFrom(index) {
    const current = reader;
    if (!current) return;
    const chunk = current.chunks[index];
    if (!chunk) { stopReading(); return; }
    current.index = index;
    const token = {};
    current.token = token;
    try { speechSynthesis.cancel(); } catch {}
    const [start, end] = chunk;
    const sentence = rangeOf(current, start, end);
    if (registry) {
      registry.spoken.clear();
      registry.reading.clear();
      if (sentence) registry.reading.add(sentence);
    }
    if (sentence) keepInView(sentence);
    const live = () => reader === current && current.token === token;
    const utterance = new SpeechSynthesisUtterance(current.spoken.slice(start, end));
    utterance.lang = current.lang;
    if (current.voice) utterance.voice = current.voice;
    utterance.rate = current.rate;
    utterance.addEventListener('boundary', (event) => {
      if (!live() || event.name !== 'word' || !registry) return;
      const at = start + event.charIndex;
      const length = event.charLength || ((/^\S+/.exec(current.spoken.slice(at, end)) || [''])[0].length);
      const word = length ? rangeOf(current, at, at + length) : null;
      registry.spoken.clear();
      if (word) registry.spoken.add(word);
    });
    utterance.addEventListener('end', () => { if (live()) speakFrom(index + 1); });
    utterance.addEventListener('error', (event) => { if (live() && event.error !== 'interrupted' && event.error !== 'canceled') stopReading(); });
    speechSynthesis.speak(utterance);
    if (speechSynthesis.paused) speechSynthesis.resume(); // (a pause before is the browser's, not this one's)
  }
  function keepInView(range) {
    const box = range.getBoundingClientRect();
    if (!box || (box.top >= 0 && box.bottom <= window.innerHeight) || (!box.width && !box.height)) return;
    const element = range.startContainer.parentElement;
    if (element && element.scrollIntoView) element.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' });
  }
  const speedLabel = (rate) => new Intl.NumberFormat(layer.lang || undefined, { maximumFractionDigits: 2 }).format(rate) + '×';
  function readerPill(current) {
    const element = make('div', 'reader', null, 'highlight-reader');
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', texts.reading || '');
    const wave = make('span', 'wave');
    wave.setAttribute('aria-hidden', 'true');
    wave.append(make('span'), make('span'), make('span'));
    const pause = iconButton('pause', texts.pause, 'highlight-reader-pause', () => togglePause());
    const speed = textButton(speedLabel(current.rate), 'highlight-reader-speed', () => nextSpeed(), 'icon speed');
    speed.title = texts.speed || '';
    element.append(wave, make('span', 'reader-label', texts.reading), pause, speed, iconButton('stop', texts.stop, 'highlight-reader-stop', () => stopReading()));
    element.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stopReading(); } });
    rove(element);
    Object.assign(current, { element, pause, speed });
    layer.append(element);
  }
  function togglePause() {
    const current = reader;
    if (!current) return;
    current.paused = !current.paused;
    if (current.paused) speechSynthesis.pause();
    else if (current.restart) speakFrom(current.index);
    else speechSynthesis.resume();
    current.restart = false;
    const label = current.paused ? texts.resume : texts.pause;
    current.pause.replaceChildren(icon(current.paused ? 'play' : 'pause'));
    current.pause.title = label || '';
    current.pause.setAttribute('aria-label', label || '');
    current.element.classList.toggle('paused', current.paused);
  }
  function nextSpeed() {
    const current = reader;
    if (!current) return;
    current.rate = RATES[(RATES.indexOf(current.rate) + 1) % RATES.length];
    current.speed.textContent = speedLabel(current.rate);
    if (current.paused) current.restart = true; // (from its sentence, at the new speed, when it goes on)
    else speakFrom(current.index);
  }
  function stopReading() {
    const current = reader;
    if (!current) return;
    reader = null;
    try { speechSynthesis.cancel(); } catch {}
    if (registry) { registry.reading.clear(); registry.spoken.clear(); }
    if (current.element) current.element.remove();
  }

  // A highlight of what is selected (or of `range`), in `color`; `withNote`: its note is written at once.
  async function create(color, { withNote = false, range = (toolbar && toolbar.range) || selectionRange() } = {}) {
    if (!range) return;
    await loading;
    const page = anchoring.pageText();
    const quote = anchoring.describe(range, page);
    hideToolbar();
    if (!quote) return;
    lastColor = color;
    usedCustom(color);
    const item = { id: newId(), color, ...quote, note: '', t: Date.now() };
    items.push(item);
    paint(item, quote, page);
    const selection = window.getSelection();
    if (selection) selection.removeAllRanges();
    if (withNote) openPopover(item.id, { editing: true });
    renderPanel();
    const answer = await ask({ action: 'add', item, title: document.title }).catch(() => null);
    if (answer && answer.item) {
      Object.assign(item, answer.item);
      return;
    }
    unpaint(item.id);
    items = items.filter((x) => x !== item);
    if (popover && popover.id === item.id) closePopover();
    renderPanel();
    toast(answer && answer.full ? texts.full : texts.failed);
  }

  // ---------------------------------------------------------------- copying
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    (document.body || document.documentElement).append(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    area.remove();
    return copied;
  }
  // The text (of a selection, or of a highlight: { exact, prefix, suffix }), with a link that opens the page scrolled to it.
  async function copyQuote(source, withLink) {
    let quote = source;
    if (source && typeof source.cloneRange === 'function') quote = anchoring.describe(source);
    hideToolbar();
    if (!quote) return;
    const text = withLink ? quote.exact + '\n\n' + anchoring.link(location.href, quote) : quote.exact;
    toast((await copyText(text)) ? (withLink ? texts.linkCopied : texts.copied) : texts.copyFailed);
  }

  // ---------------------------------------------------------------- a highlight's popover
  let popover = null; // { element, id }
  function openPopover(id, { editing = false, focus = false } = {}) {
    closePopover();
    hideToolbar();
    const item = itemOf(id);
    const entry = placed.get(id);
    if (!item || !entry) return;
    shown();
    const element = make('div', 'pop', null, 'highlight-popover');
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-label', texts.toolbar || '');
    popover = { element, id };
    const colors = make('div', 'row', null, 'highlight-popover-colors');
    colors.setAttribute('role', 'group');
    const sheet = sheets(element, () => { if (placed.has(id)) putBy(element, rectOf(placed.get(id).range)); });
    for (const color of choices(item.color)) colors.append(swatch(color, 'highlight-popover-color', (chosen) => recolor(id, chosen), item.color === color));
    colors.append(picker('highlight-popover-pick', () => (CUSTOM.test(item.color) ? item.color : customs[0]), (chosen) => recolor(id, chosen), sheet));
    rove(colors);
    const tools = make('div', 'row');
    tools.append(
      iconButton('note', item.note ? texts.editNote : texts.addNote, 'highlight-popover-note', () => openPopover(id, { editing: true })),
      iconButton('copy', texts.copy, 'highlight-popover-copy', () => { closePopover(); copyQuote(item, false); }),
      iconButton('link', texts.copyLink, 'highlight-popover-link', () => { closePopover(); copyQuote(item, true); }),
      iconButton('trash', texts.remove, 'highlight-popover-delete', () => remove([id]), 'icon danger'),
    );
    rove(tools);
    element.append(colors, tools);
    if (editing) {
      const box = make('textarea', null, null, 'highlight-popover-note-box');
      box.value = item.note;
      box.placeholder = texts.notePlaceholder || '';
      box.setAttribute('aria-label', texts.notePlaceholder || '');
      box.maxLength = 1000;
      const save = () => { saveNote(id, box.value); closePopover(); };
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); save(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePopover(); }
      });
      const actions = make('div', 'actions');
      const cancel = make('button', 'text-button', texts.cancel, 'highlight-popover-cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', (event) => { event.stopPropagation(); closePopover(); });
      const saveButton = make('button', 'text-button primary', texts.save, 'highlight-popover-save');
      saveButton.type = 'button';
      saveButton.addEventListener('click', (event) => { event.stopPropagation(); save(); });
      actions.append(cancel, saveButton);
      element.append(box, actions);
    } else if (item.note) {
      const note = make('button', 'note-text', item.note, 'highlight-popover-note-text');
      note.type = 'button';
      note.addEventListener('click', (event) => { event.stopPropagation(); openPopover(id, { editing: true }); });
      element.append(note);
    }
    element.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePopover(); } });
    element.addEventListener('mousedown', (event) => event.stopPropagation());
    layer.append(element);
    putBy(element, rectOf(entry.range));
    if (editing) element.querySelector('textarea').focus();
    else if (focus) element.querySelector('[aria-pressed="true"]').focus();
  }
  function closePopover() {
    if (!popover) return;
    const { element } = popover;
    popover = null;
    element.remove();
  }
  function recolor(id, color) {
    const item = itemOf(id);
    if (!item) return;
    lastColor = color;
    usedCustom(color);
    if (item.color !== color) {
      item.color = color;
      repaint(item);
      ask({ action: 'update', id, color }).catch(() => {});
    }
    openPopover(id, { focus: true });
    renderPanel();
  }
  function saveNote(id, text) {
    const item = itemOf(id);
    const note = String(text).trim().slice(0, 1000);
    if (!item || item.note === note) return;
    item.note = note;
    repaint(item);
    renderPanel();
    ask({ action: 'update', id, note }).catch(() => {});
  }
  // Delete (a toast offers Undo, which puts them back as they were).
  async function remove(ids) {
    closePopover();
    const gone = items.filter((x) => ids.includes(x.id));
    if (!gone.length) return;
    ids.forEach(unpaint);
    items = items.filter((x) => !ids.includes(x.id));
    renderPanel();
    const answer = await ask({ action: 'remove', ids }).catch(() => null);
    const removed = answer && Array.isArray(answer.removed) && answer.removed.length ? answer.removed : gone;
    toast(texts.removed, () => {
      items.push(...removed.filter((x) => !itemOf(x.id)));
      anchorAll();
      renderPanel();
      ask({ action: 'restore', items: removed, title: document.title }).catch(() => {});
    });
  }

  // ---------------------------------------------------------------- going to one
  function reveal(id) {
    const entry = placed.get(id);
    if (!entry) return false;
    const start = entry.marks[0] || entry.range.startContainer;
    const element = start.nodeType === 1 ? start : start.parentElement;
    if (element && element.scrollIntoView) element.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' });
    if (registry) {
      registry.focus.clear();
      registry.focus.add(entry.range);
      setTimeout(() => registry.focus.delete(entry.range), 1800);
    } else {
      entry.marks.forEach((mark) => { mark.dataset.focus = ''; });
      setTimeout(() => entry.marks.forEach((mark) => delete mark.dataset.focus), 1800);
    }
    return true;
  }

  // ---------------------------------------------------------------- the panel
  let panel = null; // { element, count, note, list }
  function togglePanel(open = !panel) {
    if (!open) {
      if (panel) { saveNoteNow(); panel.element.remove(); panel = null; }
      return;
    }
    if (panel) return;
    shown();
    const element = make('aside', 'panel', null, 'highlights-panel');
    element.setAttribute('role', 'complementary');
    element.setAttribute('aria-label', texts.panel || '');
    const head = make('div', 'panel-head');
    const mark = make('span', 'mark');
    mark.append(icon('marker'));
    const title = make('h2', null, texts.panel);
    const count = make('span', 'badge', null, 'highlights-panel-count');
    head.append(mark, title, count, iconButton('close', texts.close, 'highlights-panel-close', () => togglePanel(false)));
    const body = make('div', 'panel-body');
    const noteBox = make('div', 'note-box');
    const label = make('label', 'label', texts.pageNote);
    const note = make('textarea', null, null, 'highlights-panel-note');
    note.id = 'windowful-page-note';
    label.htmlFor = note.id;
    note.placeholder = texts.pageNotePlaceholder || '';
    note.maxLength = 1000;
    note.value = pageNote;
    note.addEventListener('input', () => { clearTimeout(noteTimer); noteTimer = setTimeout(saveNoteNow, NOTE_SAVE_MILLISECONDS); });
    note.addEventListener('blur', saveNoteNow);
    noteBox.append(label, note);
    const list = make('div', null, null, 'highlights-panel-list');
    body.append(noteBox, list);
    const foot = make('div', 'panel-foot');
    const all = make('button', 'text-button', null, 'highlights-panel-all');
    all.type = 'button';
    all.append(icon('list'), make('span', null, texts.all));
    all.addEventListener('click', (event) => { event.stopPropagation(); ask({ action: 'all' }).catch(() => {}); });
    foot.append(all);
    element.append(head, body, foot);
    element.addEventListener('keydown', (event) => { if (event.key === 'Escape' && event.target !== note) { event.preventDefault(); event.stopPropagation(); togglePanel(false); } });
    element.addEventListener('mousedown', (event) => event.stopPropagation());
    layer.append(element);
    panel = { element, count, note, list };
    renderPanel();
    element.querySelector('.panel-head button').focus();
  }
  let noteTimer = 0;
  function saveNoteNow() {
    clearTimeout(noteTimer);
    if (!panel) return;
    const text = panel.note.value.trim();
    if (text === pageNote) return;
    pageNote = text;
    ask({ action: 'note', text }).catch(() => {});
  }
  function renderPanel() {
    if (!panel) return;
    panel.count.textContent = String(items.length);
    if (panel.note !== root.activeElement) panel.note.value = pageNote;
    const found = items.filter((x) => placed.has(x.id)).sort((first, second) => placed.get(first.id).start - placed.get(second.id).start);
    const lost = observer ? [] : pending(); // (still being looked for: not lost yet)
    const rows = [];
    if (!items.length) {
      const empty = make('div', 'empty', null, 'highlights-panel-empty');
      empty.append(icon('marker'), make('div', null, texts.empty));
      rows.push(empty);
    }
    if (found.length) rows.push(make('span', 'label', texts.onPage));
    for (const item of found) {
      const row = make('button', 'item goes', null, 'highlights-panel-item');
      row.type = 'button';
      row.style.setProperty('--swatch', swatchOf(item.color));
      row.dataset.id = item.id;
      const text = make('span');
      text.append(make('span', 'quote', item.exact));
      if (item.note) text.append(make('span', 'item-note', item.note));
      row.append(make('span', 'swatch-bar'), text, make('span'));
      row.addEventListener('click', (event) => { event.stopPropagation(); reveal(item.id); });
      rows.push(row);
    }
    if (lost.length) {
      rows.push(make('span', 'label', texts.orphaned), make('p', 'hint', texts.orphanedHint));
      for (const item of lost) {
        const row = make('div', 'item orphan', null, 'highlights-panel-orphan');
        row.style.setProperty('--swatch', swatchOf(item.color));
        const text = make('span');
        text.append(make('span', 'quote', item.exact));
        if (item.note) text.append(make('span', 'item-note', item.note));
        row.append(make('span', 'swatch-bar'), text, iconButton('trash', texts.remove, 'highlights-panel-orphan-delete', () => remove([item.id]), 'icon danger'));
        rows.push(row);
      }
    }
    panel.list.replaceChildren(...rows);
  }

  // ---------------------------------------------------------------- the toast
  // A message at the bottom, with one action (Undo, unless `label` says otherwise).
  let toastNow = null;
  function toast(text, action, { label = texts.undo, testid = 'highlight-toast-undo' } = {}) {
    if (toastNow) { toastNow.element.remove(); clearTimeout(toastNow.timer); }
    if (!text) return;
    shown();
    const element = make('div', 'toast', null, 'highlight-toast');
    element.setAttribute('role', 'status');
    element.append(make('span', null, text));
    if (action) element.append(textButton(label, testid, () => { element.remove(); action(); }));
    layer.append(element);
    toastNow = { element, timer: setTimeout(() => element.remove(), TOAST_MILLISECONDS) };
  }

  // ---------------------------------------------------------------- the page's events
  const ours = (event) => event.composedPath && event.composedPath().includes(host);
  function onPointerUp(event) {
    if (event.button !== 0 || ours(event)) return;
    setTimeout(() => {
      const range = selectionRange();
      if (range && toolbarOn) showToolbar(range);
    }, 0);
  }
  function onKeyUp(event) {
    if (ours(event) || !(event.shiftKey || event.key === 'Shift' || ((event.ctrlKey || event.metaKey) && /^a$/i.test(event.key)))) return;
    const range = selectionRange();
    if (range && toolbarOn) showToolbar(range);
  }
  function onPointerDown(event) {
    if (ours(event)) return;
    hideToolbar();
    closePopover();
  }
  // The highlight under a point: the innermost (the shortest) of those there.
  function hit(event) {
    if (!registry) {
      const mark = event.target && event.target.closest ? event.target.closest(MARK) : null;
      return mark && placed.has(mark.dataset.id) ? mark.dataset.id : null;
    }
    let best = null;
    for (const [id, entry] of placed) {
      for (const rect of entry.range.getClientRects()) {
        if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom && (!best || entry.end - entry.start < best.length)) best = { id, length: entry.end - entry.start };
      }
    }
    return best && best.id;
  }
  function onClick(event) {
    if (event.button !== 0 || ours(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    if (event.target && event.target.closest && event.target.closest('a[href], button, input, textarea, select, label, summary, [contenteditable]:not([contenteditable="false"])')) return;
    const id = hit(event);
    if (id) openPopover(id, { focus: true });
  }
  function onKeyDown(event) {
    if (event.key !== 'Escape' || ours(event)) return;
    if (popover) closePopover();
    else if (toolbar) hideToolbar();
    else if (reader) stopReading();
  }
  let moving = 0;
  function onScroll() {
    if (moving || (!toolbar && !popover)) return;
    moving = requestAnimationFrame(() => {
      moving = 0;
      if (toolbar) putBy(toolbar.element, rectOf(toolbar.range));
      if (popover && placed.has(popover.id)) putBy(popover.element, rectOf(placed.get(popover.id).range));
    });
  }
  function onStorage(changes, area) {
    if (area === 'local' && (changes.highlights || changes.notes || changes.prefs)) refreshSoon();
  }
  // What the background asks: draw again (the tab went to another page), go to a highlight, the panel, highlight the selection.
  // The answer (true) says this copy is here and listening.
  function onMessage(message, sender, respond) {
    if (!message || message.type !== HIGHLIGHT || !sender || sender.id !== chrome.runtime.id) return;
    respond(true);
    run(message.action, message);
  }
  async function run(action, message = {}) {
    if (action === 'refresh') { watchUntil = 0; return loadState(); }
    await loading;
    if (action === 'focus' && typeof message.id === 'string') { if (!reveal(message.id)) focusWanted = message.id; }
    else if (action === 'panel') togglePanel();
    else if (action === 'highlight' || action === 'note') create(lastColor, { withNote: action === 'note', range: selectionRange() });
    else if (action === 'toolbar') { const range = selectionRange(); if (range && toolbarOn) showToolbar(range, { focus: message.focus === true }); }
  }

  document.addEventListener('mouseup', onPointerUp, true);
  document.addEventListener('mousedown', onPointerDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('click', onClick);
  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  window.addEventListener('pagehide', stopReading);
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);

  function stop() {
    stopReading();
    window.removeEventListener('pagehide', stopReading);
    document.removeEventListener('mouseup', onPointerUp, true);
    document.removeEventListener('mousedown', onPointerDown, true);
    document.removeEventListener('keyup', onKeyUp, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('click', onClick);
    window.removeEventListener('scroll', onScroll, { capture: true });
    window.removeEventListener('resize', onScroll);
    try { chrome.storage.onChanged.removeListener(onStorage); chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    if (observer) observer.disconnect();
    for (const id of [...placed.keys()]) unpaint(id);
    if (registry) for (const name of Object.keys(registry)) if (CSS.highlights.get(highlightName(name)) === registry[name]) CSS.highlights.delete(highlightName(name));
    host.remove();
    if (window.__tabazingHighlighter === api) delete window.__tabazingHighlighter;
  }
  const api = { alive, stop, run };
  window.__tabazingHighlighter = api;
  loadState();
})();
