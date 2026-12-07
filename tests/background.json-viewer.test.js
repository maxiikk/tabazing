// background.js, the JSON viewer: hotkey.js says its top frame shows a JSON document, and only then (unless Settings turned the
// viewer off) do the viewer's rules and page go in; json-viewer.js asks for its texts, with their plural forms for the page.
import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, KEY } from '../utils/constants.js';
import { environment, flush, freshWorker, seed, send, fromPage } from './helpers/background.js';

freshWorker();
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(20); };
const ask = async (message, sender) => { const { respond } = send({ type: MESSAGE.JSON_VIEWER, ...message }, sender); await settle(); return respond.mock.calls[0] && respond.mock.calls[0][0]; };
const injected = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details).filter((details) => details.files && details.files.includes('json-viewer.js'));

it('a page that found JSON gets the rules and the viewer in its top frame; a frame, an own page or another sender gets nothing', async () => {
  const { tab } = seed('https://api.example/items');
  expect(await ask({ action: 'found' }, fromPage(tab))).toEqual({ shown: true });
  expect(injected()).toEqual([{ target: { tabId: tab.id, frameIds: [0] }, files: ['utils/json-viewer.js', 'utils/page-tool-ui.js', 'json-viewer.js'] }]);
  await ask({ action: 'found' }, { ...fromPage(tab), frameId: 3 });
  await ask({ action: 'found' }, { id: 'another-extension', url: tab.url, tab, frameId: 0 });
  const { tab: own } = seed(environment.background.SWITCHER_URL);
  await ask({ action: 'found' }, fromPage(own));
  expect(injected()).toHaveLength(1);
});

it('Settings can turn the viewer off', async () => {
  await chrome.storage.local.set({ [KEY.PREFERENCES]: { jsonViewer: false } });
  await settle();
  const { tab } = seed('https://api.example/items');
  expect(await ask({ action: 'found' }, fromPage(tab))).toEqual({ shown: false });
  expect(injected()).toEqual([]);
});

it('gives every text json-viewer.js shows, the plural ones as a form per category of the language', async () => {
  const { tab } = seed('https://api.example/items');
  const answer = await ask({ action: 'texts' }, fromPage(tab));
  const used = new Set([...readFileSync(resolve(process.cwd(), 'json-viewer.js'), 'utf8').matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name));
  expect(Object.keys(answer.texts).sort()).toEqual([...used].sort());
  expect(answer.texts.matchCount).toBe('{current} of {total}');
  expect(answer.texts.errorAt).toBe('Unexpected “{found}” at line {line}, column {column}');
  expect(answer.plurals).toEqual({
    keys: { one: '{count} key', other: '{count} keys' },
    items: { one: '{count} item', other: '{count} items' },
    more: { one: 'Show {count} more item', other: 'Show {count} more items' },
  });
  expect(answer).toMatchObject({ dir: 'ltr', lang: 'en', accent: expect.stringMatching(/^#[0-9A-F]{6}$/i) });
});

it('plural forms follow the language: Arabic has six, Russian three for whole numbers (its few written as its other)', async () => {
  await chrome.storage.local.set({ [KEY.PREFERENCES]: { lang: 'ar' } });
  const { tab } = seed('https://api.example/items');
  const arabic = await ask({ action: 'texts' }, fromPage(tab));
  expect(Object.keys(arabic.plurals.items).sort()).toEqual(['few', 'many', 'one', 'other', 'two', 'zero']);
  expect(arabic).toMatchObject({ dir: 'rtl', lang: 'ar' });
  await chrome.storage.local.set({ [KEY.PREFERENCES]: { lang: 'ru' } });
  const { plurals } = await ask({ action: 'texts' }, fromPage(tab));
  expect(plurals.items).toEqual({ one: '{count} элемент', few: '{count} элемента', many: '{count} элементов' }); // (`other` is for fractions only)
  await chrome.storage.local.set({ [KEY.PREFERENCES]: { lang: 'en' } });
  await ask({ action: 'texts' }, fromPage(tab));
});
