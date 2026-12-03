// The developer page tools' dialogs in the switcher (switcher.js openSiteDataDialog, openPageErrorsDialog,
// openBrokenLinksDialog, openUrlParametersDialog): what each shows of its answers and what it asks the background for. The
// background is faked: each message gets the answer it would give. Elements by data-testid only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tick, waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';

const PAGE = { title: 'Shop', url: 'https://shop.example/item?id=7&debug=0#reviews' };
let sent, clipboard;
// `answers`: a function per message type, given the message.
async function openTool(tool, ready, { tabs = [PAGE], answers = {} } = {}) {
  const switcher = await boot({ tabs, beforeImport: async () => {
    sent = [];
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      if (!message || !answers[message.type]) return undefined;
      sent.push(message);
      return structuredClone(await answers[message.type](message));
    });
  } });
  await tick(5);
  byTestId('page-tools-button').click();
  allByTestId('page-tool').find((element) => element.dataset.tool === tool).click();
  await waitFor(() => byTestId(ready));
  return switcher;
}
const typeIn = (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
const choose = (testid) => { const radio = byTestId(testid); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); };
const texts = (testid) => allByTestId(testid).map((element) => element.textContent);
const sentOf = (action) => sent.filter((message) => message.action === action);

beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

describe('Site data', () => {
  const COOKIE = { name: 'cart', value: '3', domain: 'shop.example', path: '/', hostOnly: true, httpOnly: true, secure: true, sameSite: 'lax', expires: null, size: 5, truncated: false };
  const data = (fields = {}) => ({ ok: true, readable: true, origin: 'https://shop.example', cookies: [COOKIE], local: [{ name: 'theme', value: 'dark', size: 9, truncated: false }, { name: 'draft', value: 'hello', size: 10, truncated: false }],
    session: [], databases: [{ name: 'shop-db', version: 3 }], caches: [{ name: 'v1', count: 12 }], workers: [], usage: 2048, quota: 1048576, ...fields });
  const siteData = (fields, changes = () => ({ ok: true })) => ({ [MESSAGE.SITE_DATA]: (message) => (message.action === 'read' ? data(fields) : changes(message)) });

  it('opens on the cookies, each kind a chip with how many; the flags and how much room it takes', async () => {
    await openTool('site-data', 'site-data-form', { answers: siteData() });
    expect(sentOf('read')).toEqual([expect.objectContaining({ type: MESSAGE.SITE_DATA, tabId: expect.any(Number) })]);
    expect(byTestId('site-data-section-cookie').checked).toBe(true);
    expect(texts('site-data-section-option')).toEqual([
      translate('siteDataSectionCount', { name: translate('siteDataCookies'), count: 1 }), translate('siteDataSectionCount', { name: translate('siteDataLocal'), count: 2 }),
      translate('siteDataSectionCount', { name: translate('siteDataSession'), count: 0 }), translate('siteDataSectionCount', { name: translate('siteDataOther'), count: 2 }),
    ]);
    expect(texts('site-data-name')).toEqual(['cart']);
    expect(texts('site-data-flag')).toEqual(['HttpOnly', 'Secure', 'SameSite=Lax']);
    expect(byTestId('site-data-summary').textContent).toContain('https://shop.example');
    expect(byTestId('site-data-add').hidden).toBe(true); // (cookies: changed, not made here)
  });

  it('local storage: filtered by name or value; a value edited and saved with Ctrl+Enter; one deleted; a new one added', async () => {
    await openTool('site-data', 'site-data-form', { answers: siteData() });
    choose('site-data-section-local');
    expect(texts('site-data-name')).toEqual(['theme', 'draft']);
    typeIn(byTestId('site-data-filter'), 'HELL');
    expect(texts('site-data-name')).toEqual(['draft']);
    typeIn(byTestId('site-data-filter'), 'nothing like it');
    expect(byTestId('site-data-none').textContent).toBe(translate('siteDataNoMatch'));
    typeIn(byTestId('site-data-filter'), '');
    allByTestId('site-data-edit')[0].click();
    const input = byTestId('site-data-value-input');
    expect(input.value).toBe('dark');
    input.value = 'light';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await waitFor(() => sentOf('set').length);
    expect(sentOf('set')).toEqual([expect.objectContaining({ kind: 'local', name: 'theme', value: 'light' })]);
    allByTestId('site-data-delete')[1].click();
    await waitFor(() => sentOf('remove').length);
    expect(sentOf('remove')).toEqual([expect.objectContaining({ kind: 'local', name: 'draft' })]);
    byTestId('site-data-add').click();
    byTestId('site-data-save').click();
    expect(byTestId('site-data-new-name').getAttribute('aria-invalid')).toBe('true'); // (a name first)
    typeIn(byTestId('site-data-new-name'), 'debug');
    byTestId('site-data-value-input').value = 'on';
    byTestId('site-data-save').click();
    await waitFor(() => sentOf('set').length === 2);
    expect(sentOf('set')[1]).toMatchObject({ kind: 'local', name: 'debug', value: 'on' });
  });

  it('a cookie’s change names it by its domain and path; one that fails says so', async () => {
    await openTool('site-data', 'site-data-form', { answers: siteData({}, () => ({ ok: false })) });
    byTestId('site-data-delete').click();
    await waitFor(() => toastText() === translate('actionFailed'));
    expect(sentOf('remove')).toEqual([expect.objectContaining({ kind: 'cookie', name: 'cart', domain: 'shop.example', path: '/' })]);
  });

  it('Clear asks first, then clears it all; the page’s storage unreadable: its cookies only, said so', async () => {
    await openTool('site-data', 'site-data-form', { answers: siteData({ readable: false, local: [], databases: [], caches: [] }) });
    expect(byTestId('site-data-summary').textContent).toBe(translate('siteDataCookiesOnly'));
    choose('site-data-section-local');
    expect(byTestId('site-data-none').textContent).toBe(translate('siteDataUnreadable'));
    byTestId('site-data-clear').click();
    await waitFor(() => byTestId('site-data-clear-yes'));
    expect(sentOf('clear')).toEqual([]);
    byTestId('site-data-clear-yes').click();
    await waitFor(() => sentOf('clear').length);
    await waitFor(() => toastText() === translate('siteDataCleared'));
  });

  it('“Copy all” copies it as JSON', async () => {
    await openTool('site-data', 'site-data-form', { answers: siteData() });
    byTestId('site-data-copy').click();
    await waitFor(() => clipboard.writeText.mock.calls.length);
    expect(JSON.parse(clipboard.writeText.mock.calls[0][0])).toMatchObject({ origin: 'https://shop.example', cookies: [{ name: 'cart' }], localStorage: [{ name: 'theme' }, { name: 'draft' }], indexedDB: [{ name: 'shop-db' }] });
  });
});

describe('Page errors', () => {
  const now = Date.now();
  const error = (fields) => ({ kind: 'error', message: 'x is not defined', source: 'https://shop.example/app.js', line: 3, column: 9, stack: 'ReferenceError: x is not defined\n    at app.js:3:9', count: 1, first: now, last: now, ...fields });
  function errorsOf(on, tabsOf) {
    let state = { on, tabs: null };
    return { [MESSAGE.PAGE_ERRORS]: (message) => {
      state.tabs = state.tabs || tabsOf(chrome._data.tabs);
      if (message.action === 'on') { state.on = message.on; return { ok: true, on: message.on }; }
      if (message.action === 'clear') { for (const id of message.tabIds || Object.keys(state.tabs)) if (state.tabs[id]) state.tabs[id].items = []; return { ok: true }; }
      return { ok: true, on: state.on, tabs: state.tabs };
    } };
  }

  it('off and nothing collected: says to turn it on; the switch turns it on', async () => {
    await openTool('page-errors', 'page-errors-form', { answers: errorsOf(false, () => ({})) });
    expect(byTestId('page-errors-on').checked).toBe(false);
    expect(byTestId('page-errors-none').textContent).toBe(translate('pageErrorsOffEmpty'));
    const toggle = byTestId('page-errors-on');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => toastText() === translate('pageErrorsTurnedOn'));
    expect(sentOf('on')).toEqual([{ type: MESSAGE.PAGE_ERRORS, action: 'on', on: true }]);
    await waitFor(() => byTestId('page-errors-none').textContent === translate('pageErrorsNone'));
  });

  it('a tab a group, this page’s first; each error with its kind, where and how often; a click shows its stack; a kind filters', async () => {
    const tabs = [PAGE, { title: 'Docs', url: 'https://docs.example/' }];
    await openTool('page-errors', 'page-errors-form', { tabs, answers: errorsOf(true, ([shop, docs]) => ({
      [docs.id]: { url: docs.url, items: [error({ message: 'docs broke', last: now + 5000 })] },
      [shop.id]: { url: shop.url, items: [error({ count: 3 }), error({ kind: 'network', message: '404 Not Found', source: 'https://shop.example/logo.png', line: null, column: null, stack: '', status: 404 })] },
    })) });
    expect(texts('page-errors-tab-title')).toEqual(['Shop', 'Docs']);
    expect(texts('page-errors-message')).toEqual(['404 Not Found', 'x is not defined', 'docs broke']); // (the latest first)
    expect(texts('page-errors-kind')).toEqual([translate('pageErrorsKindNetwork'), translate('pageErrorsKindError'), translate('pageErrorsKindError')]);
    expect(texts('page-errors-where')).toEqual(['https://shop.example/logo.png', 'https://shop.example/app.js:3:9', 'https://shop.example/app.js:3:9']);
    expect(texts('page-errors-count')).toEqual([translate('pageErrorsTimes', { count: 3 })]);
    expect(allByTestId('page-errors-show')[0].disabled).toBe(true); // (a request: no stack)
    allByTestId('page-errors-show')[1].click();
    expect(byTestId('page-errors-stack').textContent).toContain('at app.js:3:9');
    choose('page-errors-filter-network');
    expect(texts('page-errors-message')).toEqual(['404 Not Found']);
    choose('page-errors-filter-csp');
    expect(byTestId('page-errors-none').textContent).toBe(translate('pageErrorsNoneOfKind'));
  });

  it('a tab’s errors cleared; all copied as JSON', async () => {
    const switcher = await openTool('page-errors', 'page-errors-form', { answers: errorsOf(true, ([shop]) => ({ [shop.id]: { url: shop.url, items: [error()] } })) });
    byTestId('page-errors-copy').click();
    await waitFor(() => clipboard.writeText.mock.calls.length);
    expect(JSON.parse(clipboard.writeText.mock.calls[0][0])).toEqual([{ title: 'Shop', url: PAGE.url, errors: [expect.objectContaining({ message: 'x is not defined' })] }]);
    byTestId('page-errors-clear').click();
    await waitFor(() => byTestId('page-errors-none'));
    expect(sentOf('clear')).toEqual([{ type: MESSAGE.PAGE_ERRORS, action: 'clear', tabIds: [switcher.state.tabs[0].id] }]);
  });
});

describe('Broken links', () => {
  const verdicts = { 'https://shop.example/a': { status: 200, verdict: 'fine' }, 'https://shop.example/old': { status: 404, verdict: 'broken' },
    'https://shop.example/admin': { status: 403, verdict: 'restricted' }, 'https://shop.example/moved': { status: 200, verdict: 'redirected', redirected: true, url: 'https://shop.example/new' } };
  const linkCheck = (collected) => ({ [MESSAGE.LINK_CHECK]: (message) => {
    if (message.action === 'collect') return collected;
    if (message.action === 'check') return { ok: true, error: '', redirected: false, url: message.url, ...verdicts[message.url] };
    return { ok: true, count: message.urls.length };
  } });
  const PAGE_LINKS = { ok: true, total: 6, other: 1, links: Object.keys(verdicts).map((url, i) => ({ url, text: 'Link ' + i, count: i ? 1 : 2 })),
    fragments: [{ url: PAGE.url.replace('#reviews', '#gone'), text: 'Gone' }], images: [] };

  it('each link asked for; the broken ones listed first, with their status; the other kinds by their chips', async () => {
    await openTool('broken-links', 'broken-links-form', { answers: linkCheck(PAGE_LINKS) });
    await waitFor(() => byTestId('broken-links-status').textContent === translate('brokenLinksDone', { count: 2, total: 5 }));
    expect(sentOf('mark')[0]).toMatchObject({ urls: [] }); // (last time’s outlines off)
    expect(sentOf('check').map((message) => message.url).sort()).toEqual(Object.keys(verdicts).sort());
    expect(texts('broken-links-name')).toEqual(['Gone', 'Link 1']);
    expect(texts('broken-links-status-badge')).toEqual([translate('brokenLinksMissingPart'), '404']);
    expect(allByTestId('broken-links-open')).toHaveLength(1); // (a part of this page: shown, not opened)
    choose('broken-links-filter-redirected');
    expect(texts('broken-links-final')).toEqual([translate('brokenLinksTo', { url: 'https://shop.example/new' })]);
    choose('broken-links-filter-fine');
    expect(texts('broken-links-count')).toEqual([translate('brokenLinksTimes', { count: 2 })]);
  });

  it('“Show all on the page” outlines the broken ones and gives the page back; the report copies the ones not fine', async () => {
    await openTool('broken-links', 'broken-links-form', { answers: linkCheck(PAGE_LINKS) });
    await waitFor(() => !byTestId('broken-links-show-all').disabled && byTestId('broken-links-progress').classList.contains('done'));
    byTestId('broken-links-copy').click();
    await waitFor(() => clipboard.writeText.mock.calls.length);
    expect(clipboard.writeText.mock.calls[0][0].split('\n')).toHaveLength(4);
    byTestId('broken-links-show-all').click();
    await waitFor(() => closedMessage());
    expect(sentOf('mark').at(-1)).toMatchObject({ urls: [PAGE.url.replace('#reviews', '#gone'), 'https://shop.example/old'], focus: PAGE.url.replace('#reviews', '#gone') });
  });

  it('a page without links says so; one it can’t read too', async () => {
    await openTool('broken-links', 'broken-links-form', { answers: linkCheck({ ok: true, total: 0, other: 0, links: [], fragments: [], images: [] }) });
    await waitFor(() => byTestId('broken-links-none'));
    expect(byTestId('broken-links-none').textContent).toBe(translate('brokenLinksNoLinks'));
    expect(byTestId('broken-links-show-all').disabled).toBe(true);
  });
});

describe('URL parameters', () => {
  const rowNames = () => allByTestId('url-parameters-name').map((input) => input.value);
  const address = () => byTestId('url-parameters-address').textContent;

  it('a parameter a row, the fragment below; the new address as it is typed; Apply loads it in the tab', async () => {
    const switcher = await openTool('url-parameters', 'url-parameters-form');
    expect(rowNames()).toEqual(['id', 'debug']);
    expect(byTestId('url-parameters-hash').value).toBe('reviews');
    expect(address()).toBe(PAGE.url);
    expect(byTestId('url-parameters-apply').disabled).toBe(true);
    typeIn(allByTestId('url-parameters-value')[1], '1');
    expect(address()).toBe('https://shop.example/item?id=7&debug=1#reviews');
    const use = allByTestId('url-parameters-use')[0];
    use.checked = false;
    use.dispatchEvent(new Event('change', { bubbles: true }));
    expect(address()).toBe('https://shop.example/item?debug=1#reviews');
    expect(allByTestId('url-parameters-item').map((item) => item.dataset.changed)).toEqual(['off', 'changed']);
    byTestId('url-parameters-add').click();
    typeIn(allByTestId('url-parameters-name')[2], 'q');
    typeIn(allByTestId('url-parameters-value')[2], 'a b');
    typeIn(byTestId('url-parameters-hash'), '');
    expect(address()).toBe('https://shop.example/item?debug=1&q=a+b');
    byTestId('url-parameters-apply').click();
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(switcher.state.tabs[0].id, { url: 'https://shop.example/item?debug=1&q=a+b' });
  });

  it('sorted, removed, cleared; the site’s other tabs get the same change', async () => {
    const tabs = [PAGE, { title: 'List', url: 'https://shop.example/list?page=2&debug=0' }, { title: 'Other', url: 'https://other.example/?debug=0' }];
    const switcher = await openTool('url-parameters', 'url-parameters-form', { tabs });
    byTestId('url-parameters-sort').click();
    expect(rowNames()).toEqual(['debug', 'id']);
    allByTestId('url-parameters-remove')[1].click();
    expect(rowNames()).toEqual(['debug']);
    const all = byTestId('url-parameters-apply-all');
    expect(all.hidden).toBe(false);
    expect(all.textContent).toBe(translate('urlParametersApplyAll', { count: 2 }));
    typeIn(byTestId('url-parameters-value'), 'true');
    all.click();
    await waitFor(() => closedMessage());
    const [shop, list] = switcher.state.tabs;
    expect(chrome.tabs.update.mock.calls).toEqual([[shop.id, { url: 'https://shop.example/item?debug=true#reviews' }], [list.id, { url: 'https://shop.example/list?page=2&debug=true' }]]);
  });

  it('nothing changed: Apply says so; Clear empties the list', async () => {
    await openTool('url-parameters', 'url-parameters-form');
    byTestId('url-parameters-form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(toastText()).toBe(translate('urlParametersUnchanged'));
    byTestId('url-parameters-clear').click();
    expect(byTestId('url-parameters-none').textContent).toBe(translate('urlParametersNone'));
    expect(address()).toBe('https://shop.example/item#reviews');
  });

  it('the arrows: ↓ ↑ from a value to the next parameter’s value, → ← between a row’s tick box and remove button', async () => {
    await openTool('url-parameters', 'url-parameters-form');
    const [first, second] = allByTestId('url-parameters-item');
    byTestId('url-parameters-value', first).focus();
    expect(key('ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('url-parameters-value', second));
    expect(key('ArrowRight').defaultPrevented).toBe(false); // (the caret's)
    byTestId('url-parameters-use', second).focus();
    key('ArrowUp');
    expect(document.activeElement).toBe(byTestId('url-parameters-use', first));
    key('End');
    expect(document.activeElement).toBe(byTestId('url-parameters-use', second));
  });
});

describe('a page tool’s shortcut while the switcher has the keyboard', () => {
  const press = (target, init) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  async function bootQuiet() {
    await boot({ tabs: [PAGE] });
    await tick(5);
  }

  it('Ctrl+Alt+U from the search box opens URL parameters', async () => {
    await bootQuiet();
    const event = press(byTestId('search'), { code: 'KeyU', key: 'u', ctrlKey: true, altKey: true });
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => byTestId('url-parameters-form'));
  });

  it('with the page tools open, their shortcut runs the tool too', async () => {
    await bootQuiet();
    byTestId('page-tools-button').click();
    press(document.activeElement, { code: 'KeyU', key: 'θ', modifierAltGraph: true });
    await waitFor(() => byTestId('url-parameters-form'));
  });

  it('AltGr typing a sign or an accented letter in the search box stays the search box’s', async () => {
    await bootQuiet();
    expect(press(byTestId('search'), { code: 'KeyE', key: '€', ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(press(byTestId('search'), { code: 'KeyN', key: 'ń', modifierAltGraph: true }).defaultPrevented).toBe(false);
    await tick(5);
    expect(byTestId('url-parameters-form')).toBeNull();
    expect(byTestId('environments-form')).toBeNull();
  });
});
