import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SOURCE = readFileSync(resolve(process.cwd(), 'utils/page-tool-ui.js'), 'utf8');
// A fresh copy of the module (the setup's own is shared by every test and keeps the look it read first).
function freshUi() {
  const shared = globalThis.__tabazingPageToolUi;
  delete globalThis.__tabazingPageToolUi;
  try {
    new Function(SOURCE)();
    return globalThis.__tabazingPageToolUi;
  } finally {
    Object.defineProperty(globalThis, '__tabazingPageToolUi', { value: shared, configurable: true, writable: true });
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const hostIn = () => {
  const host = document.createElement('div');
  host.dataset.testid = 'tool-host';
  document.body.append(host);
  return host;
};

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('look', () => {
  it('gives the host the extension’s theme and accent, with ink that reads on it', async () => {
    await chrome.storage.local.set({ prefs: { theme: 'paper', accent: '#ff0000' } });
    const host = hostIn();
    freshUi().look(host);
    await settle();
    expect(host.dataset.scheme).toBe('light');
    expect(host.style.getPropertyValue('--accent-base')).toBe('#FF0000');
    expect(host.style.getPropertyValue('--on-accent-base')).toBe('#FFFFFF');
  });

  it('follows the system with the default accent when the theme is system and the accent no colour', async () => {
    await chrome.storage.local.set({ prefs: { theme: 'system', accent: 'red' } });
    const host = hostIn();
    freshUi().look(host);
    await settle();
    expect(host.dataset.scheme).toBeUndefined();
    expect(host.style.getPropertyValue('--accent-base')).toBe('#7DD3FC');
    expect(host.style.getPropertyValue('--on-accent-base')).toBe('#1B2A4A');
  });

  it('repaints every host when the settings change', async () => {
    const first = hostIn(), second = hostIn();
    const ui = freshUi();
    ui.look(first);
    ui.look(second);
    await settle();
    await chrome.storage.local.set({ prefs: { theme: 'midnight', accent: '#22c55e' } });
    for (const host of [first, second]) {
      expect(host.dataset.scheme).toBe('dark');
      expect(host.style.getPropertyValue('--accent-base')).toBe('#22C55E');
    }
    await chrome.storage.local.set({ prefs: { theme: 'light' } });
    expect(first.dataset.scheme).toBe('light');
    expect(first.style.getPropertyValue('--accent-base')).toBe('#7DD3FC');
  });
});

describe('adopt', () => {
  it('puts the shared sheet before the tool’s own', () => {
    const made = [];
    vi.stubGlobal('CSSStyleSheet', class { replaceSync(text) { this.text = text; made.push(this); } });
    const shadow = hostIn().attachShadow({ mode: 'open' });
    freshUi().adopt(shadow, '.own { color: red; }');
    expect(shadow.adoptedStyleSheets).toHaveLength(2);
    expect(shadow.adoptedStyleSheets[0].text).toContain('.ui-panel');
    expect(shadow.adoptedStyleSheets[1].text).toContain('.ui-grip'); // (the grips' styles, utils/draggable.js)
    expect(shadow.adoptedStyleSheets[1].text.endsWith('.own { color: red; }')).toBe(true);
  });

  it('shares one sheet between tools', () => {
    vi.stubGlobal('CSSStyleSheet', class { replaceSync(text) { this.text = text; } });
    const ui = freshUi();
    const first = ui.adopt(hostIn().attachShadow({ mode: 'open' }), 'a {}');
    const second = ui.adopt(hostIn().attachShadow({ mode: 'open' }), 'b {}');
    expect(first.adoptedStyleSheets[0]).toBe(second.adoptedStyleSheets[0]);
  });

  it('falls back to style elements, first in the root, where sheets can’t be made', () => {
    vi.stubGlobal('CSSStyleSheet', class { constructor() { throw new Error('no'); } });
    const shadow = hostIn().attachShadow({ mode: 'open' });
    const panel = document.createElement('div');
    shadow.append(panel);
    freshUi().adopt(shadow, '.own { color: red; }');
    const [shared, own, rest] = shadow.children;
    expect(shared.tagName).toBe('STYLE');
    expect(shared.textContent).toContain('.ui-panel');
    expect(own.textContent.endsWith('.own { color: red; }')).toBe(true);
    expect(rest).toBe(panel);
  });
});

describe('closeButton', () => {
  it('is a labelled icon button that closes', () => {
    const action = vi.fn();
    const button = freshUi().closeButton('tool-close', 'Close', action, 'extra');
    expect(button.dataset.testid).toBe('tool-close');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Close');
    expect(button.title).toBe('Close');
    expect(button.className).toBe('ui-icon-button ui-close extra');
    expect(button.querySelector('svg')).not.toBeNull();
    button.click();
    expect(action).toHaveBeenCalledOnce();
  });
});
