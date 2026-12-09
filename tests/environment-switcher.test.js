// environment-switcher.js (Switch environment in the page, when the switcher isn't open over it), a classic script: its source
// runs in the jsdom window after utils/arrow-keys.js, utils/draggable.js and utils/page-tool-ui.js, as the background injects
// them, and is opened with the page's addresses (run(setup)).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const SOURCES = ['utils/arrow-keys.js', 'utils/draggable.js', 'utils/page-tool-ui.js'].map(read);
const SOURCE = read('environment-switcher.js');
const TEXTS = {
  title: 'Switch environment', close: 'Close', move: 'Move', moveTip: 'Drag to move', intro: 'Shop at its other addresses', here: 'You are here',
  newTab: 'Open in a new tab', keys: '1–9 open one', manage: 'Manage environments…', none: 'This site has no environments yet.',
};
const ITEMS = [
  { label: 'Local', url: 'http://localhost:3000/cart?id=7#top', here: false, newTabLabel: 'Open Local in a new tab' },
  { label: 'Staging', url: 'https://staging.shop.test/cart?id=7#top', here: true, newTabLabel: 'Open Staging in a new tab' },
  { label: 'Production', url: 'https://shop.test/cart?id=7#top', here: false, newTabLabel: 'Open Production in a new tab' },
];

let root;
const find = (testid) => root.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid) => [...root.querySelectorAll(`[data-testid="${testid}"]`)];
const focused = () => root.activeElement;
const api = () => window.__tabazingEnvironmentSwitcher;
const sent = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message);
const host = () => document.querySelector('[data-testid="environment-switcher-host"]');
const keyDown = (key, target = focused(), more = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
};

function run(setup = {}) {
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { const shadow = attach.call(this, options); if (this.dataset.testid === 'environment-switcher-host') root = shadow; return shadow; });
  try {
    if (!api()) { for (const source of SOURCES) new Function(source).call(globalThis); new Function(SOURCE)(); }
    api().run({ texts: TEXTS, items: ITEMS, dir: 'ltr', lang: 'en', ...setup });
  } finally { spy.mockRestore(); }
}

beforeEach(() => {
  chrome.runtime.sendMessage.mockImplementation(async () => ({ ok: true }));
  document.body.innerHTML = '<input data-testid="page-input">';
  document.querySelector('[data-testid="page-input"]').focus();
});
afterEach(() => {
  api()?.close(false);
  for (const name of ['__tabazingEnvironmentSwitcher', '__tabazingArrowKeys', '__tabazingDraggable', '__tabazingPageToolUi']) delete globalThis[name];
  vi.restoreAllMocks();
});

describe('Switch environment in the page', () => {
  it('lists the site’s addresses, the current one marked; the first other one focused; ↓ ↑ go through them', () => {
    run();
    expect(find('environment-switcher').getAttribute('role')).toBe('dialog');
    expect(find('environment-switcher-title').textContent).toBe('Switch environment');
    expect(findAll('environment-switcher-badge').map((badge) => badge.textContent)).toEqual(['Local', 'Staging', 'Production']);
    const rows = findAll('environment-switcher-go');
    expect(rows[1].getAttribute('aria-current')).toBe('page');
    expect(find('environment-switcher-here').textContent).toBe('You are here');
    expect(findAll('environment-switcher-new-tab').map((button) => button.getAttribute('aria-label'))).toEqual(ITEMS.map((item) => item.newTabLabel));
    expect(focused()).toBe(rows[0]);
    keyDown('ArrowDown');
    expect(focused()).toBe(rows[1]);
    keyDown('ArrowDown');
    expect(focused()).toBe(rows[2]);
    keyDown('ArrowUp');
    expect(focused()).toBe(rows[1]);
    expect(find('environment-switcher-grip').getAttribute('aria-label')).toBe('Move');
  });

  it('Enter (a click) opens one here and closes; the + button and Shift+digit in a new tab; the current one isn’t opened again', () => {
    run();
    const rows = findAll('environment-switcher-go');
    rows[1].click();
    expect(sent()).toEqual([]);
    rows[2].click();
    expect(sent()).toEqual([{ type: 'tabazing:page-tools', action: 'environment-open', url: ITEMS[2].url, newTab: false }]);
    expect(host()).toBeNull();
    run();
    findAll('environment-switcher-new-tab')[1].click();
    expect(sent().at(-1)).toEqual({ type: 'tabazing:page-tools', action: 'environment-open', url: ITEMS[1].url, newTab: true });
    run();
    keyDown('2', focused(), { code: 'Digit2' });
    expect(host()).not.toBeNull();
    keyDown('!', focused(), { code: 'Digit1' });
    expect(sent().at(-1)).toEqual({ type: 'tabazing:page-tools', action: 'environment-open', url: ITEMS[0].url, newTab: false });
  });

  it('Esc closes it, the focus back in the page; run again closes it too', () => {
    run();
    keyDown('Escape');
    expect(host()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-testid="page-input"]'));
    run();
    expect(api().open()).toBe(true);
    run();
    expect(api().open()).toBe(false);
  });

  it('Manage environments… asks for the switcher’s dialog; a site with none says so and offers only that', () => {
    run({ items: [] });
    expect(find('environment-switcher-none').textContent).toBe('This site has no environments yet.');
    expect(find('environment-switcher-list')).toBeNull();
    expect(focused()).toBe(find('environment-switcher-manage'));
    find('environment-switcher-manage').click();
    expect(sent()).toEqual([{ type: 'tabazing:page-tools', action: 'environments-manage' }]);
    expect(host()).toBeNull();
  });

  it('can be moved by its grip with the arrow keys', () => {
    run();
    const panel = find('environment-switcher');
    panel.getBoundingClientRect = () => ({ left: parseFloat(panel.style.left) || 0, top: parseFloat(panel.style.top) || 0, width: 440, height: 200 });
    const grip = find('environment-switcher-grip');
    grip.focus();
    keyDown('ArrowRight', grip);
    keyDown('ArrowDown', grip, { shiftKey: true });
    expect([panel.style.left, panel.style.top]).toEqual(['10px', '50px']);
  });
});
