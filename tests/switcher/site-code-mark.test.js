// A tab card's Site CSS & JS mark: on the cards of pages that rules which are on put CSS or JS in (and Request rules limited
// to their site or tab), how many, what kinds, a warning tint when a rule's script failed; a click opens Site CSS & JS on
// that page (Request rules, when only those apply). It follows the rules and the scripts' errors as they change.
import { it, expect } from 'vitest';
import { waitFor } from '../helpers/switcher.js';
import { boot, byTestId, cardOf, tabByTitle, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';

const SHOP = 'https://shop.example/item?id=7';
const siteRule = (id, fields) => ({ id, name: id, enabled: true, scope: 'site', target: 'https://shop.example', css: '', js: '', ...fields });
const SITE_CODE = { rules: [siteRule('style', { css: 'body { color: red }' }), siteRule('script', { name: 'Cart helper', js: 'cart()' }), siteRule('off', { css: 'a {}', enabled: false }),
  siteRule('elsewhere', { target: 'https://news.example', css: 'b {}' })] };
const REQUEST_RULES = { paused: false, rules: [{ id: 'ads', filter: '||ads.example^', domains: ['shop.example'] }, { id: 'everywhere', filter: '||track.example^' }] };
const tabs = [{ title: 'Shop', url: SHOP }, { title: 'Other', url: 'https://other.example/' }];
const seeded = ({ local = {}, session = {} } = {}) => boot({ tabs, beforeImport: async () => {
  await chrome.storage.local.set({ [KEY.SITE_CODE]: structuredClone(SITE_CODE), ...local });
  await chrome.storage.session.set(session);
} });
const mark = (title) => byTestId('card-site-code', cardOf(title));
const count = (title) => byTestId('card-site-code-count', cardOf(title)).textContent;
const pageToolStarts = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message && message.type === MESSAGE.PAGE_TOOLS && message.action === 'start');

it('is on the cards of pages with rules that are on, with how many and of what kinds', async () => {
  const switcher = await seeded();
  expect(mark('Other')).toBe(null);
  expect(count('Shop')).toBe('2');
  const label = translate('cardSiteCode', { rules: switcher.listOf([translate('cardSiteCodeCss', { count: 1 }), translate('cardSiteCodeJs', { count: 1 })]) });
  expect(mark('Shop').getAttribute('aria-label')).toBe(label);
  expect(mark('Shop').title).toBe(label);
  expect(mark('Shop').classList.contains('failed')).toBe(false);
});

it('counts the Request rules limited to the page’s site in the same mark (not those for every site)', async () => {
  const switcher = await seeded({ local: { [KEY.REQUEST_RULES]: REQUEST_RULES } });
  expect(count('Shop')).toBe('3');
  expect(mark('Shop').getAttribute('aria-label')).toBe(translate('cardSiteCode', { rules: switcher.listOf([translate('cardSiteCodeCss', { count: 1 }),
    translate('cardSiteCodeJs', { count: 1 }), translate('cardSiteCodeRequests', { count: 1 })]) }));
  expect(mark('Other')).toBe(null);
});

it('counts the elements kept hidden on the page (its site’s and its own, those turned on), opening Site CSS & JS where they’re listed', async () => {
  const hidden = (id, fields) => ({ id, scope: 'site', target: 'https://other.example', selector: '#' + id, label: null, enabled: true, created: 1, ...fields });
  const rules = [hidden('banner'), hidden('popup', { scope: 'page', target: 'https://other.example/' }), hidden('off', { enabled: false }),
    hidden('elsewhere', { scope: 'page', target: 'https://other.example/elsewhere' })];
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.PAGE_TOOLS ? { ok: true } : undefined));
  const switcher = await seeded({ local: { [KEY.HIDDEN_ELEMENTS]: { rules } } });
  expect(count('Other')).toBe('2');
  expect(mark('Other').title).toBe(translate('cardSiteCode', { rules: switcher.listOf([translate('cardSiteCodeHidden', { count: 2 })]) }));
  expect(count('Shop')).toBe('2');
  await chrome.storage.local.set({ [KEY.HIDDEN_ELEMENTS]: { rules: rules.slice(0, 1) } });
  await waitFor(() => count('Other') === '1');
  mark('Other').click();
  await waitFor(() => closedMessage());
  expect(pageToolStarts()).toEqual([{ type: MESSAGE.PAGE_TOOLS, action: 'start', tool: 'site-code', tabId: tabByTitle(switcher, 'Other').id }]);
});

it('a rule whose script failed tints it and says so, with the line', async () => {
  await seeded({ session: { [KEY.SITE_CODE_ERRORS]: { script: { message: 'cart is not defined', line: 3, column: 1, url: SHOP, at: 1 } } } });
  expect(mark('Shop').classList.contains('failed')).toBe(true);
  expect(mark('Shop').title.split('\n')[1]).toBe(translate('cardSiteCodeFailedLine', { name: 'Cart helper', line: 3, message: 'cart is not defined' }));
});

it('follows the rules and the scripts’ errors as they change', async () => {
  const switcher = await seeded();
  await chrome.storage.local.set({ [KEY.SITE_CODE]: { rules: [...SITE_CODE.rules, siteRule('more', { css: 'p {}' })] } });
  await waitFor(() => count('Shop') === '3');
  await chrome.storage.local.set({ [KEY.REQUEST_RULES]: { paused: false, rules: [{ id: 'mine', filter: '||cdn.example^', tabId: tabByTitle(switcher, 'Other').id }] } });
  await waitFor(() => mark('Other') && count('Other') === '1');
  expect(mark('Other').title).toBe(translate('cardSiteCode', { rules: switcher.listOf([translate('cardSiteCodeRequests', { count: 1 })]) }));
  await chrome.storage.session.set({ [KEY.SITE_CODE_ERRORS]: { script: { message: 'Boom', line: 0, at: 2 } } });
  await waitFor(() => mark('Shop').classList.contains('failed'));
  expect(mark('Shop').title.split('\n')[1]).toBe(translate('cardSiteCodeFailed', { name: 'Cart helper', message: 'Boom' }));
  await chrome.storage.session.set({ [KEY.SITE_CODE_ERRORS]: {} });
  await waitFor(() => !mark('Shop').classList.contains('failed'));
  await chrome.storage.local.set({ [KEY.SITE_CODE]: { rules: [] } });
  await waitFor(() => mark('Shop') === null);
});

it('a click opens Site CSS & JS on that page and shows its tab', async () => {
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.PAGE_TOOLS ? { ok: true } : undefined));
  const switcher = await seeded();
  const shop = tabByTitle(switcher, 'Shop');
  mark('Shop').click();
  await waitFor(() => closedMessage());
  expect(pageToolStarts()).toEqual([{ type: MESSAGE.PAGE_TOOLS, action: 'start', tool: 'site-code', tabId: shop.id }]);
  expect(closedMessage().reason).toBe('switch');
});

const managers = (message) => (message && (message.type === MESSAGE.SITE_CODE || message.type === MESSAGE.REQUEST_RULES) ? { ok: true } : message && message.type === MESSAGE.PAGE_TOOLS ? { ok: false } : undefined);
const sentOf = (type) => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).find((message) => message && message.type === type);

it('a page that won’t have it opens the page of every rule', async () => {
  chrome.runtime.sendMessage.mockImplementation(async (message) => managers(message));
  await seeded();
  mark('Shop').click();
  await waitFor(() => sentOf(MESSAGE.SITE_CODE));
  expect(sentOf(MESSAGE.SITE_CODE).action).toBe('manager');
});

it('a page only Request rules apply to opens Request rules, about its tab', async () => {
  chrome.runtime.sendMessage.mockImplementation(async (message) => managers(message));
  const switcher = await seeded({ local: { [KEY.REQUEST_RULES]: { paused: false, rules: [{ id: 'other', filter: '||x.example^', domains: ['other.example'] }] } } });
  mark('Other').click();
  await waitFor(() => sentOf(MESSAGE.REQUEST_RULES));
  expect(sentOf(MESSAGE.REQUEST_RULES)).toEqual({ type: MESSAGE.REQUEST_RULES, action: 'manager', tabId: tabByTitle(switcher, 'Other').id });
  expect(pageToolStarts()).toEqual([]);
});
