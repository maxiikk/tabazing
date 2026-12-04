// The page tools' own shortcuts on web pages (hotkey.js): Ctrl+Alt with a letter (⌃⌥ on a Mac: ⌘⌥ with a letter is the
// browser's, its developer tools), Shift with it for a tool's sibling (Scan beside QR code, Page colours beside Pick a
// colour, Hide sticky notes beside Sticky note). As aria-keyshortcuts writes them: 'Control+Alt+Q', 'Control+Alt+Shift+Q'.
// By the key's place (event.code), so the same in every keyboard layout. Left out of the defaults: T, L, D and Z (Linux's
// terminal, lock and desktop, ChromeOS's screen reader), and Shift+R (GNOME's screen recording).
// Settings -> Shortcuts changes them: prefs.pageToolKeys keeps only what you changed ({ tool: combo }, '' for none).

/** Every page tool, in the Page tools card's order (switcher.js PAGE_TOOLS). */
export const PAGE_TOOL_IDS = Object.freeze(['qr', 'scan', 'color', 'colors', 'inspect', 'measure', 'screenshot', 'hide', 'edit', 'outline', 'sticky-notes',
  'sticky-notes-hide', 'draw', 'responsive', 'live-reload', 'environments', 'layout', 'site-data', 'page-errors', 'broken-links', 'url-parameters', 'accessibility', 'form-filler', 'site-code', 'request-rules']);
// Keep in sync with TOOL_KEYS in hotkey.js (tests/hotkey.test.js checks).
export const PAGE_TOOL_KEY_DEFAULTS = Object.freeze({
  qr: 'Control+Alt+Q', scan: 'Control+Alt+Shift+Q', color: 'Control+Alt+C', colors: 'Control+Alt+Shift+C', inspect: 'Control+Alt+I',
  measure: 'Control+Alt+M', screenshot: 'Control+Alt+S', hide: 'Control+Alt+H', edit: 'Control+Alt+E', outline: 'Control+Alt+O', 'sticky-notes': 'Control+Alt+P',
  'sticky-notes-hide': 'Control+Alt+Shift+P', draw: 'Control+Alt+A',
  responsive: 'Control+Alt+R', 'live-reload': 'Control+Alt+W', environments: 'Control+Alt+N', layout: 'Control+Alt+G',
  'site-data': 'Control+Alt+K', 'page-errors': 'Control+Alt+J', 'broken-links': 'Control+Alt+B', 'url-parameters': 'Control+Alt+U',
  accessibility: 'Control+Alt+Y', 'form-filler': 'Control+Alt+F', 'site-code': 'Control+Alt+V', 'request-rules': 'Control+Alt+X',
});
export const isPageToolCombo = (value) => typeof value === 'string' && /^Control\+Alt\+(Shift\+)?[A-Z]$/.test(value);

/**
 * A key press as such a shortcut: real Ctrl (not ⌘) and Alt with a letter, Shift or not; else ''. On Windows a keyboard
 * layout with AltGr characters (Greek, German, Polish…) has Ctrl+Alt be AltGr, which the browser may report as that
 * (getModifierState('AltGraph')) instead: taken as Ctrl+Alt too, except on a Mac (`mac`), where it is Option.
 */
export function pageToolCombo(event, mac = false) {
  const altGraph = !mac && typeof event.getModifierState === 'function' && event.getModifierState('AltGraph');
  if (event.metaKey || !((event.ctrlKey && event.altKey) || altGraph) || !/^Key[A-Z]$/.test(event.code || '')) return '';
  return 'Control+Alt+' + (event.shiftKey ? 'Shift+' : '') + event.code.slice(3);
}

/** What you changed, as kept: known tools only, each a valid shortcut or '' (none). */
export function cleanPageToolKeys(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const id of PAGE_TOOL_IDS) if (id in raw && (raw[id] === '' || isPageToolCombo(raw[id]))) out[id] = raw[id];
  return out;
}

/**
 * Each tool's shortcut ('' for none) from what you changed (`own`) and the defaults. A shortcut is one tool's only: one you
 * gave wins over a default (that tool has none then).
 */
export function pageToolKeys(own) {
  const mine = cleanPageToolKeys(own), out = {}, taken = new Set();
  for (const id of PAGE_TOOL_IDS) {
    if (!(id in mine)) continue;
    out[id] = mine[id] && !taken.has(mine[id]) ? mine[id] : '';
    if (out[id]) taken.add(out[id]);
  }
  for (const id of PAGE_TOOL_IDS) {
    if (id in out) continue;
    out[id] = taken.has(PAGE_TOOL_KEY_DEFAULTS[id]) ? '' : PAGE_TOOL_KEY_DEFAULTS[id];
    if (out[id]) taken.add(out[id]);
  }
  return out;
}

/**
 * `own` with `tool` given `combo` ('' for none): a tool that had it loses it, and what is left like the defaults goes
 * (it follows them). The next prefs.pageToolKeys.
 */
export function withPageToolKey(own, tool, combo) {
  const now = { ...pageToolKeys(own), [tool]: combo };
  if (combo) for (const id of PAGE_TOOL_IDS) if (id !== tool && now[id] === combo) now[id] = '';
  return Object.fromEntries(PAGE_TOOL_IDS.filter((id) => now[id] !== PAGE_TOOL_KEY_DEFAULTS[id]).map((id) => [id, now[id]]));
}

/** As shown: 'Ctrl+Alt+Shift+Q', on a Mac '⌃⌥⇧Q'. */
export function pageToolKeyLabel(combo, mac) {
  if (!combo) return '';
  const parts = combo.split('+'), letter = parts.pop();
  return mac ? parts.map((part) => ({ Control: '⌃', Alt: '⌥', Shift: '⇧' })[part]).join('') + letter
    : [...parts.map((part) => (part === 'Control' ? 'Ctrl' : part)), letter].join('+');
}
