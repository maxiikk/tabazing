// background.js, the Form filler: the fake data, the fields' rules and the panel go into a page's top frame only when the
// tool runs, told what to do (open, fill, clear, put back a set) with the texts in the extension's language; the saved sets
// are kept here, each page changing its own site's only, and nothing is kept from a private window.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';
import { addFormSet, getFormSets } from '../utils/form-sets.js';
import { environment, flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const FILES = ['utils/vendor/faker.js', 'utils/form-data.js', 'utils/form-fields.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'form-filler.js'];
const calls = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details);
const runs = () => calls().filter((details) => details.func === environment.background.runFormFiller);
const injections = () => calls().filter((details) => details.files);
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(20); };
const askPage = async (message, sender) => { const { respond } = send({ type: MESSAGE.FORM_FILLER, ...message }, sender); await settle(); return respond.mock.calls[0] && respond.mock.calls[0][0]; };
async function askSwitcher(message) {
  const { result, respond } = send({ type: MESSAGE.PAGE_TOOLS, ...message }, fromSwitcherPage());
  expect(result).toBe(true);
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}
const FIELDS = [{ name: 'email', type: 'email', value: 'ada@example.org' }, { name: 'password', type: 'password', value: 'S3cret!' }];

describe('the page tool', () => {
  it('puts the data, the fields’ rules and the panel in the top frame when they aren’t there, with the page’s sets', async () => {
    const { tab } = seed('https://shop.example/checkout');
    const set = await addFormSet(tab.url, { name: 'Valid checkout', fields: FIELDS });
    await addFormSet('https://elsewhere.example/', { name: 'Elsewhere', fields: FIELDS });
    const say = vi.fn();
    await environment.background.pageTool(structuredClone(tab), 'form-filler', say);
    expect(injections()).toEqual([{ target: { tabId: tab.id, frameIds: [0] }, files: FILES }]);
    expect(runs()).toHaveLength(2);
    const [setup] = runs()[0].args;
    expect(setup).toMatchObject({ command: 'toggle', invalid: false, setId: '', private: false, dir: 'ltr', options: { fillOnOpen: true, locale: 'auto', seed: '' } });
    expect(setup.sets.map((item) => item.id)).toEqual([set.id]);
    expect(setup.texts.title).toBe('Form filler');
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page'); // (the fake page never answers that it opened)
  });

  it('only tells it what to do when it is there already: fill, with invalid values, or put back a set', async () => {
    const { tab } = seed('https://shop.example/');
    const say = vi.fn();
    chrome.scripting.executeScript.mockResolvedValue([{ result: true }]);
    const { formFillerCommand, pageTool } = environment.background;
    await pageTool(structuredClone(tab), 'form-filler', say, formFillerCommand({ command: 'fill', invalid: true }));
    await pageTool(structuredClone(tab), 'form-filler', say, formFillerCommand({ command: 'set', setId: 'abc123' }));
    expect(injections()).toEqual([]);
    expect(runs().map(({ args: [setup] }) => [setup.command, setup.invalid, setup.setId])).toEqual([['fill', true, ''], ['set', false, 'abc123']]);
    expect(say).not.toHaveBeenCalled();
  });

  it('takes only the commands it knows', () => {
    const { formFillerCommand } = environment.background;
    expect(formFillerCommand({})).toEqual({ command: 'toggle', invalid: false, setId: '' });
    expect(formFillerCommand({ command: 'erase', invalid: true })).toEqual({ command: 'toggle', invalid: false, setId: '' });
    expect(formFillerCommand({ command: 'clear', invalid: true, setId: 'abc' })).toEqual({ command: 'clear', invalid: false, setId: '' });
    expect(formFillerCommand({ command: 'set', setId: 'Not an id!' })).toEqual({ command: 'set', invalid: false, setId: '' });
  });

  it('runs in the page: a live copy does what it is asked, false when there is none or it is orphaned', () => {
    const { runFormFiller } = environment.background;
    const run = vi.fn();
    window.__tabazingFormFiller = { alive: () => true, run };
    try {
      expect(runFormFiller({ command: 'fill' })).toBe(true);
      expect(run).toHaveBeenCalledWith({ command: 'fill' });
      window.__tabazingFormFiller.alive = () => false;
      expect(runFormFiller({})).toBe(false);
    } finally { delete window.__tabazingFormFiller; }
    expect(runFormFiller({})).toBe(false);
  });

  it('a page that takes no scripts, the browser’s own pages and the switcher’s say it can’t run there', async () => {
    const say = vi.fn();
    const { tab } = seed('https://store.example/');
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await environment.background.pageTool(structuredClone(tab), 'form-filler', say);
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page');
    chrome.scripting.executeScript.mockReset();
    for (const url of ['chrome://settings/', environment.background.SWITCHER_URL]) {
      const { tab: other } = seed(url);
      say.mockClear();
      await environment.background.pageTool(structuredClone(other), 'form-filler', say);
      expect(say, url).toHaveBeenCalledWith('Page tools can’t run on this page');
    }
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('starts from the switcher (a palette command) once it has gone, with what to do', async () => {
    const { tab } = seed('https://shop.example/');
    expect(await askSwitcher({ action: 'start', tool: 'form-filler', tabId: tab.id, command: 'fill', invalid: true })).toEqual({ ok: true });
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(environment.background.PAGE_TOOLS_DELAY_MILLISECONDS + 50);
    await flush(20);
    expect(runs()[0].args[0]).toMatchObject({ command: 'fill', invalid: true });
    const { tab: settings } = seed('chrome://settings/');
    expect(await askSwitcher({ action: 'start', tool: 'form-filler', tabId: settings.id })).toEqual({ ok: false });
  });
});

describe('the saved sets', () => {
  it('a page saves, edits, duplicates, deletes and puts back its own site’s sets, answered with its sets', async () => {
    const { tab } = seed('https://shop.example/checkout');
    const saved = await askPage({ action: 'save', name: 'Valid checkout', digit: 2, passwords: false, fields: FIELDS }, fromPage(tab));
    expect(saved.sets).toHaveLength(1);
    expect(saved.sets[0]).toMatchObject({ id: saved.saved, name: 'Valid checkout', digit: 2, path: '/checkout' });
    expect(saved.sets[0].fields.map((field) => field.name)).toEqual(['email']); // (no passwords unless asked to)
    const id = saved.saved;
    expect((await askPage({ action: 'update', id, name: 'Edge cases', path: '*', digit: 3 }, fromPage(tab))).sets[0]).toMatchObject({ name: 'Edge cases', path: '*', digit: 3 });
    const copied = await askPage({ action: 'duplicate', id }, fromPage(tab));
    expect(copied.sets.map((set) => set.name)).toEqual(['Edge cases', 'Edge cases (copy)']);
    const removed = await askPage({ action: 'remove', id }, fromPage(tab));
    expect(removed.removed).toMatchObject({ id, name: 'Edge cases' });
    expect(removed.sets.map((set) => set.name)).toEqual(['Edge cases (copy)']);
    const restored = await askPage({ action: 'restore', set: removed.removed }, fromPage(tab));
    expect(restored.sets.map((set) => set.name).sort()).toEqual(['Edge cases', 'Edge cases (copy)']);
    expect(await askPage({ action: 'options', options: { seed: 'release', fillOnOpen: false } }, fromPage(tab))).toMatchObject({ options: { seed: 'release', fillOnOpen: false, locale: 'auto' } });
    expect((await getFormSets()).options.seed).toBe('release');
  });

  it('keeps passwords when asked to', async () => {
    const { tab } = seed('https://shop.example/login');
    const saved = await askPage({ action: 'save', name: 'Admin', passwords: true, fields: FIELDS }, fromPage(tab));
    expect(saved.sets[0]).toMatchObject({ passwords: true, fields: [{ name: 'email' }, { name: 'password', value: 'S3cret!' }] });
  });

  it('a page can’t change another site’s sets, or keep any in a private window', async () => {
    const other = await addFormSet('https://other.example/', { name: 'Theirs', fields: FIELDS });
    const { tab } = seed('https://shop.example/');
    for (const action of ['update', 'duplicate', 'remove']) expect(await askPage({ action, id: other.id, name: 'Mine' }, fromPage(tab))).toEqual({ sets: [] });
    expect(await askPage({ action: 'restore', set: { ...other, id: 'stolen1' } }, fromPage(tab))).toEqual({ sets: [] });
    expect((await getFormSets()).sets.map((set) => set.name)).toEqual(['Theirs']);
    const { tab: secret } = seed('https://shop.example/', { incognito: true });
    expect(await askPage({ action: 'save', name: 'Secret', fields: FIELDS }, fromPage({ ...structuredClone(secret), incognito: true }))).toEqual({ sets: [], private: true });
    expect((await getFormSets()).sets).toHaveLength(1);
  });

  it('answers only a page’s own top frame, not other frames, extensions or pages it can’t run in', () => {
    const { tab } = seed('https://shop.example/');
    expect(send({ type: MESSAGE.FORM_FILLER, action: 'options' }, { ...fromPage(tab), frameId: 2 }).result).toBeUndefined();
    expect(send({ type: MESSAGE.FORM_FILLER, action: 'options' }, { ...fromPage(tab), id: 'another-extension' }).result).toBeUndefined();
    const { tab: settings } = seed('chrome://settings/');
    expect(send({ type: MESSAGE.FORM_FILLER, action: 'options' }, fromPage(settings)).result).toBeUndefined();
    expect(send({ type: MESSAGE.FORM_FILLER, action: 'options' }, fromPage(tab)).result).toBe(true);
  });
});

describe('the texts', () => {
  it('has every text and plural the panel reads, placeholders left for the page to fill', async () => {
    const { tab } = seed('https://shop.example/');
    const setup = await environment.background.formFillerSetup(tab);
    const source = readFileSync(resolve(process.cwd(), 'form-filler.js'), 'utf8');
    for (const name of new Set([...source.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))) expect(setup.texts[name], name).toEqual(expect.any(String));
    for (const name of new Set([...source.matchAll(/plural\('(\w+)'/g)].map(([, name]) => name))) expect(setup.plurals[name], name).toMatchObject({ one: expect.any(String), other: expect.any(String) });
    expect(setup.texts.apply).toBe('Fill with “{name}”');
    expect(setup.plurals.filled).toMatchObject({ one: 'Filled {count} field', other: 'Filled {count} fields' });
    expect(setup.plurals.filledInvalid).toMatchObject({ one: expect.any(String), other: expect.any(String) });
  });
});
