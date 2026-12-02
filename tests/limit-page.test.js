import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';

// The "Time’s up" page: limit.js runs at import (top-level await), against markup/limit.html's own markup, with the
// address background.js gives it. Its questions go to the background (MESSAGE.USAGE), answered here.
// Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/limit.html'), 'utf8')
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const MINUTE = 60e3;

let answers;
async function open(search, state) {
  answers = { 'limit-state': { ok: true, spent: 0, minutes: 0, moreLeft: 0, focusStart: 0, focusEnd: 0, ...state }, 'limit-more': { ok: true }, 'limit-ignore': { ok: true }, 'focus-end': { ok: true } };
  chrome.runtime.sendMessage = vi.fn(async (message) => (message.type === MESSAGE.USAGE ? answers[message.action] : undefined));
  window.history.replaceState(null, '', '/markup/limit.html?' + new URLSearchParams(search));
  document.body.innerHTML = BODY;
  chrome._clearListeners();
  vi.resetModules();
  await import('../limit.js');
  await flush();
}
const asked = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message);

beforeEach(() => { document.title = ''; vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(new Date(2026, 4, 12, 10, 0)); });
afterEach(() => { vi.useRealTimers(); });

describe('a daily limit reached', () => {
  it('says so: the site, the time spent against the limit, a full ring; Y-bit; the accent', async () => {
    await open({ reason: 'limit', site: 'news.example', url: 'https://news.example/today' }, { spent: 61 * MINUTE, minutes: 60, moreLeft: 1 });
    expect(document.title).toBe('Time’s up: news.example');
    expect(byTestId('limit-heading').textContent).toBe('Time’s up');
    expect(byTestId('limit-site').textContent).toBe('news.example');
    expect(byTestId('limit-big').textContent).toBe('1h 1m');
    expect(byTestId('limit-small').textContent).toBe('of 1h');
    expect(byTestId('limit-text').textContent).toBe('You’ve spent 1h 1m on news.example today: your daily limit is reached.');
    expect(byTestId('limit-ring-arc').getAttribute('stroke-dasharray')).toBe('100 100');
    expect(byTestId('limit-main').dataset.reason).toBe('limit');
    expect(byTestId('ybit').tagName).toBe('svg');
    expect(document.documentElement.style.getPropertyValue('--accent')).not.toBe('');
    expect(asked()).toEqual([{ type: MESSAGE.USAGE, action: 'limit-state', site: 'news.example' }]);
    expect(byTestId('limit-end-focus').hidden).toBe(true);
  });

  it('5 more minutes, while Settings allows more today; then only ignoring it', async () => {
    await open({ reason: 'limit', site: 'news.example' }, { spent: 30 * MINUTE, minutes: 30, moreLeft: 1 });
    expect(byTestId('limit-more').hidden).toBe(false);
    expect(byTestId('limit-more').textContent).toBe('5 more minutes');
    byTestId('limit-more').click();
    await flush();
    expect(asked().at(-1)).toEqual({ type: MESSAGE.USAGE, action: 'limit-more', site: 'news.example' });
    expect(byTestId('limit-more').disabled).toBe(true); // (the background takes the tab back)

    await open({ reason: 'limit', site: 'news.example' }, { spent: 35 * MINUTE, minutes: 30, moreLeft: 0 });
    expect(byTestId('limit-more').hidden).toBe(true);
    byTestId('limit-ignore').click();
    await flush();
    expect(asked().at(-1)).toEqual({ type: MESSAGE.USAGE, action: 'limit-ignore', site: 'news.example' });
  });

  it('refused (taken meanwhile in another tab): asks again how it stands', async () => {
    await open({ reason: 'limit', site: 'news.example' }, { spent: 30 * MINUTE, minutes: 30, moreLeft: 1 });
    answers['limit-more'] = { ok: false };
    answers['limit-state'] = { ...answers['limit-state'], moreLeft: 0 };
    byTestId('limit-more').click();
    await flush();
    expect(byTestId('limit-more').hidden).toBe(true);
    expect(byTestId('limit-more').disabled).toBe(false);
  });

  it('closes its tab', async () => {
    await open({ reason: 'limit', site: 'news.example' }, { spent: MINUTE, minutes: 1 });
    const tab = { id: 7 };
    chrome.tabs.getCurrent = vi.fn(async () => tab);
    chrome.tabs.remove = vi.fn(async () => {});
    byTestId('limit-close').click();
    await flush();
    expect(chrome.tabs.remove).toHaveBeenCalledWith(7);
    delete chrome.tabs.getCurrent;
  });
});

describe('focus mode', () => {
  it('counts down the focus time left, the ring filling as it goes', async () => {
    const now = Date.now();
    await open({ reason: 'focus', site: 'news.example' }, { focusStart: now - 15 * MINUTE, focusEnd: now + 10 * MINUTE });
    expect(document.title).toBe('Focusing: news.example');
    expect(byTestId('limit-heading').textContent).toBe('Stay focused');
    expect(byTestId('limit-text').textContent).toBe('news.example is on your focus list. It opens again when the focus time is over.');
    expect(byTestId('limit-big').textContent).toBe('10:00');
    expect(byTestId('limit-small').textContent).toBe('left');
    expect(byTestId('limit-ring-arc').getAttribute('stroke-dasharray')).toBe('60 100');
    expect([byTestId('limit-more').hidden, byTestId('limit-ignore').hidden]).toEqual([true, true]);
    vi.advanceTimersByTime(61e3);
    expect(byTestId('limit-big').textContent).toBe('8:59');
    vi.advanceTimersByTime(10 * MINUTE);
    expect(byTestId('limit-big').textContent).toBe('0:00');
  });

  it('“End focus” asks first: keep focusing goes back; ending tells the background', async () => {
    const now = Date.now();
    await open({ reason: 'focus', site: 'news.example' }, { focusStart: now, focusEnd: now + 25 * MINUTE });
    expect(byTestId('limit-confirm').hidden).toBe(true);
    byTestId('limit-end-focus').click();
    expect(byTestId('limit-confirm').hidden).toBe(false);
    expect(byTestId('limit-actions').hidden).toBe(true);
    expect(document.activeElement).toBe(byTestId('limit-confirm-keep'));
    byTestId('limit-confirm-keep').click();
    expect(byTestId('limit-confirm').hidden).toBe(true);
    expect(document.activeElement).toBe(byTestId('limit-end-focus'));
    byTestId('limit-end-focus').click();
    byTestId('limit-confirm').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(byTestId('limit-confirm').hidden).toBe(true);
    byTestId('limit-end-focus').click();
    byTestId('limit-confirm-end').click();
    await flush();
    expect(asked().at(-1)).toEqual({ type: MESSAGE.USAGE, action: 'focus-end', site: 'news.example' });
  });

  it('a focus already over: no “End focus”', async () => {
    await open({ reason: 'focus', site: 'news.example' }, {});
    expect(byTestId('limit-end-focus').hidden).toBe(true);
    expect(byTestId('limit-big').textContent).toBe('0:00');
  });
});
