import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

// The link preview's page (markup/peek.html + peek.js), as the panel on a web page frames it: peek.js runs at import,
// against the page's own markup. The panel's side of the private channel and the background are fakes here.
const BODY = readFileSync(resolve(process.cwd(), 'markup/peek.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((done) => setTimeout(done, 0)); };
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message.type === MESSAGE.LINK_PREVIEW);
const TAB = 7;

let page, panel, held, listening = [];
// The page loaded (hidden, ahead), then the panel's 'connect': the token and its port, from the window above.
async function open(url = 'https://example.com/article', { claim = {}, state = { pinned: false, maximized: false, backdrop: true } } = {}) {
  chrome._clearListeners();
  forget();
  document.body.innerHTML = BODY;
  vi.resetModules();
  const originals = [window.addEventListener, document.addEventListener];
  for (const target of [window, document]) {
    const add = target.addEventListener;
    target.addEventListener = function (...values) { listening.push([target, values]); return add.apply(this, values); };
  }
  try { page = await import('../peek.js'); } finally { [window.addEventListener, document.addEventListener] = originals; }
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.action === 'claim') return claim === null ? null : { url, tabId: TAB, site: 'news.example', ...claim };
    return { ok: true };
  });
  panel = { postMessage: vi.fn(), onmessage: null };
  const event = new Event('message');
  Object.defineProperties(event, { data: { value: { 'tabazing-peek': 'connect', token: 'token-1', url, theme: 'light', state } }, source: { value: window.parent }, ports: { value: [panel] } });
  window.dispatchEvent(event);
  await flush();
}
const toPanel = () => panel.postMessage.mock.calls.map((call) => call[0]);
const fromPanel = (data) => panel.onmessage({ data });
const frame = () => byTestId('peek-frame');
// What the page in the frame tells this page, through the browser (which names the tab and the frame's address).
const pageSays = (message, sender = { tab: { id: TAB }, url: message.url }) => chrome.runtime.onMessage._emit({ type: MESSAGE.LINK_PREVIEW, nonce: page.peek.view.nonce, ...message }, sender);
const press = (key, init = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  held = { postMessage: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } };
  chrome.runtime.connect = vi.fn(() => held);
});
afterEach(() => {
  forget();
  vi.useRealTimers();
});
// What the copy of the page a test loaded listens to on the window and the document goes with it (the next is a new copy).
function forget() {
  for (const [target, [type, listener, options]] of listening) target.removeEventListener(type, listener, options);
  listening = [];
}

describe('connecting', () => {
  it('claims the link with the token, shows it framed (sandboxed), keeps a port to the background, says it is ready', async () => {
    await open();
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'claim', token: 'token-1' });
    expect(frame().src).toBe('https://example.com/article');
    const sandbox = frame().getAttribute('sandbox');
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).not.toContain('allow-top-navigation');
    expect(chrome.runtime.connect).toHaveBeenCalledWith({ name: 'tabazing-peek' });
    expect(held.postMessage).toHaveBeenCalledWith({ token: 'token-1' });
    expect(toPanel()).toContainEqual({ type: 'ready', title: 'example.com' });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(byTestId('peek-host').textContent).toBe('example.com');
    expect(byTestId('peek-path').textContent).toBe('/article');
    expect(byTestId('peek-lock').hidden).toBe(false);
    expect(byTestId('peek-back').disabled).toBe(true);
    expect(byTestId('peek-menu-off').hidden).toBe(false);
    expect(byTestId('peek-menu-off').textContent).toContain('news.example');
  });

  it('a token the background refuses: the panel is told to close', async () => {
    await open('https://example.com/', { claim: null });
    expect(toPanel()).toEqual([{ type: 'close' }]);
    expect(frame()).toBeNull();
  });

  it('a second connect (another window’s, or the page’s own) is ignored', async () => {
    await open();
    const other = { postMessage: vi.fn() };
    const event = new Event('message');
    Object.defineProperties(event, { data: { value: { 'tabazing-peek': 'connect', token: 'token-2' } }, source: { value: window.parent }, ports: { value: [other] } });
    window.dispatchEvent(event);
    await flush();
    expect(sent().filter((message) => message.action === 'claim')).toHaveLength(1);
  });

  it('on a page of no site (a file), "Turn off on this site" isn’t offered', async () => {
    await open('https://example.com/', { claim: { site: '' } });
    expect(byTestId('peek-menu-off').hidden).toBe(true);
  });
});

describe('the page in the frame', () => {
  it('says where it is, its title and icon: the header follows; others (another tab, a wrong nonce) aren’t heard', async () => {
    await open();
    pageSays({ action: 'page', url: 'https://example.com/article', title: 'An article', icon: 'https://example.com/icon.png' });
    expect(byTestId('peek-title').textContent).toBe('An article');
    expect(toPanel()).toContainEqual({ type: 'title', title: 'An article' });
    expect(document.title).toBe('An article');
    pageSays({ action: 'page', url: 'https://example.com/article', title: 'Other tab' }, { tab: { id: TAB + 1 }, url: 'https://example.com/article' });
    chrome.runtime.onMessage._emit({ type: MESSAGE.LINK_PREVIEW, nonce: 'wrong', action: 'page', title: 'Wrong nonce' }, { tab: { id: TAB }, url: 'https://example.com/article' });
    expect(byTestId('peek-title').textContent).toBe('An article');
  });

  it('a link clicked in it opens in the preview: back and forward go through its history', async () => {
    await open();
    pageSays({ action: 'page', url: 'https://example.com/article', title: 'An article' });
    pageSays({ action: 'navigate', url: 'https://example.com/next' });
    expect(frame().src).toBe('https://example.com/next');
    expect(byTestId('peek-back').disabled).toBe(false);
    byTestId('peek-back').click();
    expect(frame().src).toBe('https://example.com/article');
    expect(byTestId('peek-forward').disabled).toBe(false);
    press('ArrowRight', { altKey: true });
    expect(frame().src).toBe('https://example.com/next');
    pageSays({ action: 'navigate', url: 'javascript:alert(1)' });
    expect(frame().src).toBe('https://example.com/next');
  });

  it('a page that goes somewhere by itself gets its own place in the history', async () => {
    await open();
    pageSays({ action: 'page', url: 'https://example.com/redirected', title: 'Landed' });
    expect(byTestId('peek-back').disabled).toBe(true); // (the first report: where the link led)
    pageSays({ action: 'page', url: 'https://example.com/elsewhere', title: 'Elsewhere' });
    expect(byTestId('peek-back').disabled).toBe(false);
    expect(byTestId('peek-path').textContent).toBe('/elsewhere');
  });

  it('a page the browser refused to frame: "can’t be previewed", with Open in a new tab; a late report takes it back', async () => {
    await open('https://refuses.example/');
    vi.useFakeTimers();
    frame().dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(1600);
    const problem = byTestId('peek-problem');
    expect(problem.dataset.problem).toBe('blocked');
    expect(byTestId('peek-problem-host').textContent).toBe('refuses.example');
    expect(frame().hidden).toBe(true);
    byTestId('peek-problem-open').click();
    expect(toPanel()).toContainEqual({ type: 'expand' });
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'tab', url: 'https://refuses.example/' });
    pageSays({ action: 'page', url: 'https://refuses.example/', title: 'It came' });
    expect(byTestId('peek-problem')).toBeNull();
    expect(frame().hidden).toBe(false);
  });

  it('a page that asked who hosts it (link-preview.js runs in it) is never taken for refused', async () => {
    await open();
    vi.useFakeTimers();
    const post = vi.fn();
    Object.defineProperty(frame(), 'contentWindow', { value: { postMessage: post, length: 0 } });
    const ask = new Event('message');
    Object.defineProperties(ask, { data: { value: { 'tabazing-peek': 'ask' } }, source: { value: frame().contentWindow }, origin: { value: 'https://example.com' } });
    window.dispatchEvent(ask);
    expect(post).toHaveBeenCalledWith({ 'tabazing-peek': 'hello', nonce: page.peek.view.nonce }, 'https://example.com');
    frame().dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(byTestId('peek-problem')).toBeNull();
  });

  it('the keys pressed in it run the preview’s actions', async () => {
    await open();
    pageSays({ action: 'key', key: 'pin' });
    expect(toPanel()).toContainEqual({ type: 'pin' });
  });
});

describe('what a link shows', () => {
  it('a picture: the viewer, fitted', async () => {
    await open('https://cdn.example.com/photos/cat.jpg');
    expect(byTestId('peek-image').getAttribute('src')).toBe('https://cdn.example.com/photos/cat.jpg');
    expect(byTestId('peek-content').dataset.kind).toBe('image');
    expect(byTestId('peek-title').textContent).toBe('cat.jpg');
    expect(frame()).toBeNull();
  });

  it('a video and a song: the browser’s players', async () => {
    await open('https://cdn.example.com/clip.mp4');
    expect(byTestId('peek-video').controls).toBe(true);
    await open('https://cdn.example.com/song.mp3');
    expect(byTestId('peek-audio').controls).toBe(true);
    expect(byTestId('peek-player-name').textContent).toBe('song.mp3');
  });

  it('a file that can’t be shown says so', async () => {
    await open('https://cdn.example.com/broken.png');
    byTestId('peek-image').dispatchEvent(new Event('error'));
    expect(byTestId('peek-problem').dataset.problem).toBe('file');
  });

  it('YouTube: its player; a PDF: the browser’s viewer (unsandboxed: it won’t run otherwise)', async () => {
    await open('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(byTestId('peek-content').dataset.kind).toBe('embed');
    expect(frame().src).toContain('dQw4w9WgXcQ');
    expect(frame().src).not.toContain('watch?');
    await open('https://example.com/paper.pdf');
    expect(byTestId('peek-content').dataset.kind).toBe('pdf');
    expect(frame().hasAttribute('sandbox')).toBe(false);
  });
});

describe('the header', () => {
  it('pin, maximize, close go to the panel; the state it sends back shows', async () => {
    await open();
    byTestId('peek-pin').click();
    byTestId('peek-maximize').click();
    byTestId('peek-close').click();
    expect(toPanel()).toEqual(expect.arrayContaining([{ type: 'pin' }, { type: 'maximize' }, { type: 'close' }]));
    fromPanel({ type: 'state', state: { pinned: true, maximized: true, backdrop: false } });
    expect(byTestId('peek-pin').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('peek-maximize').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('peek-menu-backdrop').getAttribute('aria-checked')).toBe('false');
  });

  it('More: its menu opens, with the keys; background tab, window, copy, dim, turn off', async () => {
    await open();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    byTestId('peek-more').click();
    expect(byTestId('peek-menu').hidden).toBe(false);
    expect(byTestId('peek-more').getAttribute('aria-expanded')).toBe('true');
    expect(allByTestId('peek-menu-shortcut').every((kbd) => kbd.textContent)).toBe(true);
    byTestId('peek-menu-background').click();
    await flush();
    expect(sent()).toContainEqual({ type: MESSAGE.LINK_PREVIEW, action: 'background', url: 'https://example.com/article' });
    expect(byTestId('peek-notice').textContent).not.toBe('');
    expect(byTestId('peek-menu').hidden).toBe(true);
    byTestId('peek-menu-window').click();
    byTestId('peek-menu-copy').click();
    byTestId('peek-menu-backdrop').click();
    byTestId('peek-menu-off').click();
    await flush();
    expect(sent()).toEqual(expect.arrayContaining([
      { type: MESSAGE.LINK_PREVIEW, action: 'window', url: 'https://example.com/article' },
      { type: MESSAGE.LINK_PREVIEW, action: 'off' },
    ]));
    expect(writeText).toHaveBeenCalledWith('https://example.com/article');
    expect(toPanel()).toContainEqual({ type: 'backdrop' });
    delete navigator.clipboard;
  });

  it('Esc closes the menu first (back to More), then the preview', async () => {
    await open();
    byTestId('peek-more').click();
    press('Escape');
    expect(byTestId('peek-menu').hidden).toBe(true);
    expect(document.activeElement).toBe(byTestId('peek-more'));
    expect(toPanel()).not.toContainEqual({ type: 'close' });
    press('Escape');
    expect(toPanel()).toContainEqual({ type: 'close' });
  });

  it('dragged by its header: how far goes to the panel', async () => {
    await open();
    const header = byTestId('peek-header');
    const pointer = (type, screenX) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, screenX, screenY: 100 });
      Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } });
      byTestId('peek-names').dispatchEvent(event);
    };
    pointer('pointerdown', 100);
    pointer('pointermove', 140);
    pointer('pointerup', 160);
    expect(toPanel()).toEqual(expect.arrayContaining([
      { type: 'drag', phase: 'start' },
      { type: 'drag', phase: 'move', dx: 60, dy: 0 },
      { type: 'drag', phase: 'end', moved: true },
    ]));
    expect(header.classList.contains('dragging')).toBe(false);
  });

  it('the panel closing: what plays stops, the page is let go', async () => {
    await open('https://cdn.example.com/clip.mp4');
    fromPanel({ type: 'closing' });
    expect(byTestId('peek-video')).toBeNull();
    expect(page.peek.closing).toBe(true);
  });
});
