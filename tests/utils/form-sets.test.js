import { describe, it, expect } from 'vitest';
import { KEY, LIMITS } from '../../utils/constants.js';
import {
  addFormSet, cleanFormPath, cleanFormSet, duplicateFormSet, editFormSet, formOrigin, getFormSets, mergeFormSets, pathMatches, removeFormSet, restoreFormSet,
  setFormOptions, setsForUrl,
} from '../../utils/form-sets.js';

const FIELDS = [{ name: 'email', type: 'email', value: 'ada@example.org' }, { name: 'password', type: 'password', value: 'S3cret!' }, { name: 'terms', type: 'checkbox', value: 'on', checked: true }];

describe('where sets belong', () => {
  it('to a web page’s or a file’s site, not to other pages', () => {
    expect(formOrigin('https://Shop.Example.com:8443/checkout?step=2')).toBe('https://shop.example.com:8443');
    expect(formOrigin('file:///C:/forms/test.html')).toBe('file://');
    expect(formOrigin('chrome://settings')).toBe('');
    expect(formOrigin('not a url')).toBe('');
  });
  it('to a path, with * for any characters, or to every page', () => {
    expect(cleanFormPath('/checkout/?x#y')).toBe('/checkout');
    expect(cleanFormPath('checkout')).toBe('/checkout');
    expect(cleanFormPath('')).toBe('*');
    expect(cleanFormPath('/')).toBe('/');
    expect(pathMatches('/checkout', '/checkout/')).toBe(true);
    expect(pathMatches('/checkout', '/checkout/pay')).toBe(false);
    expect(pathMatches('/orders/*/edit', '/orders/42/edit')).toBe(true);
    expect(pathMatches('/orders/*', '/Orders/42')).toBe(true);
    expect(pathMatches('*', '/anything')).toBe(true);
    expect(pathMatches('/a.b', '/axb')).toBe(false);
  });
  it('a page shows its site’s sets for its path, its own page’s first, then by digit and name', () => {
    const set = (id, name, path, digit = 0, origin = 'https://shop.example') => cleanFormSet({ id, name, origin, path, digit, fields: FIELDS });
    const sets = [set('a', 'Zeta', '*'), set('b', 'Beta', '/checkout'), set('c', 'Alpha', '/checkout', 2), set('d', 'Other page', '/cart'), set('e', 'Other site', '*', 0, 'https://elsewhere.example')];
    expect(setsForUrl(sets, 'https://shop.example/checkout?x=1').map((item) => item.id)).toEqual(['c', 'b', 'a']);
    expect(setsForUrl(sets, 'chrome://newtab')).toEqual([]);
  });
});

describe('keeping sets', () => {
  it('keeps no passwords unless asked to, and nothing that isn’t a set', () => {
    const base = { id: 'abc', name: ' Valid   checkout ', origin: 'https://shop.example/x', path: '/checkout/', fields: FIELDS };
    expect(cleanFormSet(base, 5)).toEqual({
      id: 'abc', name: 'Valid checkout', origin: 'https://shop.example', path: '/checkout', digit: 0, passwords: false, created: 5, updated: 5,
      fields: [{ name: 'email', id: '', autocomplete: '', label: '', type: 'email', value: 'ada@example.org' }, { name: 'terms', id: '', autocomplete: '', label: '', type: 'checkbox', value: 'on', checked: true }],
    });
    expect(cleanFormSet({ ...base, passwords: true }).fields.map((field) => field.name)).toEqual(['email', 'password', 'terms']);
    expect(cleanFormSet({ ...base, id: 'Bad id!' })).toBeNull();
    expect(cleanFormSet({ ...base, name: ' ' })).toBeNull();
    expect(cleanFormSet({ ...base, origin: 'chrome://x' })).toBeNull();
    expect(cleanFormSet({ ...base, fields: [{ type: 'text', value: 'no name' }] })).toBeNull();
    expect(cleanFormSet({ ...base, digit: 12 }).digit).toBe(0);
    expect(cleanFormSet({ ...base, fields: [{ name: 'long', value: 'x'.repeat(LIMITS.FORM_SET_VALUE_MAX + 9) }] }).fields[0].value).toHaveLength(LIMITS.FORM_SET_VALUE_MAX);
  });
  it('saves, edits, duplicates, deletes and puts back a set, in storage.local', async () => {
    const saved = await addFormSet('https://shop.example/checkout', { name: 'Valid checkout', digit: 1, fields: FIELDS }, 100);
    expect(saved).toMatchObject({ name: 'Valid checkout', origin: 'https://shop.example', path: '/checkout', digit: 1, passwords: false });
    expect(saved.fields).toHaveLength(2);
    expect((await chrome.storage.local.get(KEY.FORM_SETS))[KEY.FORM_SETS].sets).toEqual([saved]);
    const everywhere = await addFormSet('https://shop.example/checkout', { name: 'Long names', everyPage: true, passwords: true, digit: 1, fields: FIELDS }, 200);
    expect(everywhere).toMatchObject({ path: '*', passwords: true, digit: 1 });
    expect((await getFormSets()).sets.map((set) => [set.name, set.digit])).toEqual([['Valid checkout', 0], ['Long names', 1]]); // (a site's digit is one set's)
    const edited = await editFormSet(saved.id, { name: 'Renamed', path: '/pay/*', digit: 3, fields: [{ name: 'city', type: 'text', value: 'Patras' }] }, 300);
    expect(edited).toMatchObject({ name: 'Renamed', path: '/pay/*', digit: 3, updated: 300, created: 100, fields: [{ name: 'city', value: 'Patras' }] });
    expect(await editFormSet(saved.id, { fields: [] })).toBeNull(); // (a set left empty isn't kept: it stays as it was)
    expect(await editFormSet(saved.id, { name: '' })).toBeNull();
    expect(await editFormSet('missing', { name: 'x' })).toBeNull();
    const copy = await duplicateFormSet(saved.id, 'Renamed (copy)', 400);
    expect(copy).toMatchObject({ name: 'Renamed (copy)', digit: 0, path: '/pay/*' });
    expect(copy.id).not.toBe(saved.id);
    expect((await getFormSets()).sets.map((set) => set.name)).toEqual(['Renamed', 'Renamed (copy)', 'Long names']);
    const removed = await removeFormSet(saved.id);
    expect(removed.name).toBe('Renamed');
    expect(await removeFormSet(saved.id)).toBeNull();
    await editFormSet(everywhere.id, { digit: 3 });
    expect(await restoreFormSet(removed)).toMatchObject({ name: 'Renamed', digit: 0 }); // (its digit was taken meanwhile)
    expect(await restoreFormSet(removed)).toBeNull();
    expect((await getFormSets()).sets).toHaveLength(3);
  });
  it('keeps the panel’s settings', async () => {
    expect((await getFormSets()).options).toEqual({ fillOnOpen: true, locale: 'auto', seed: '' });
    expect(await setFormOptions({ locale: 'el-GR', seed: ' release ', fillOnOpen: false, other: 1 })).toEqual({ fillOnOpen: false, locale: 'el-GR', seed: 'release' });
    expect(await setFormOptions({ locale: 'klingon' })).toEqual({ fillOnOpen: false, locale: 'auto', seed: 'release' });
  });
  it('drops a second set with a site’s digit, a repeated id and broken data from storage', async () => {
    const raw = { id: 'one', name: 'One', origin: 'https://a.example', path: '*', digit: 4, fields: FIELDS };
    await chrome.storage.local.set({ [KEY.FORM_SETS]: { sets: [raw, { ...raw, name: 'Again' }, { ...raw, id: 'two', name: 'Two' }, null, 'x'], options: 'x' } });
    expect((await getFormSets()).sets.map((set) => [set.id, set.digit])).toEqual([['one', 4], ['two', 0]]);
  });
  it('a restore adds only sets not here (by site, pages and name), with new ids', async () => {
    await addFormSet('https://shop.example/checkout', { name: 'Valid checkout', digit: 2, fields: FIELDS });
    const result = await mergeFormSets([
      { name: 'Valid checkout', origin: 'https://shop.example', path: '/checkout', fields: FIELDS },
      { name: 'Valid checkout', origin: 'https://shop.example', path: '*', digit: 2, fields: FIELDS },
      { name: 'Broken', origin: 'https://shop.example', fields: [] },
      'nothing',
    ]);
    expect(result).toEqual({ added: 1, updated: 0, skipped: 3 });
    const { sets } = await getFormSets();
    expect(sets.map((set) => [set.path, set.digit])).toEqual([['/checkout', 2], ['*', 0]]);
    expect(new Set(sets.map((set) => set.id)).size).toBe(2);
  });
});
