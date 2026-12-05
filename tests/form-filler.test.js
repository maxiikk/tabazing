// form-filler.js (the Form filler page tool), a classic script: its source runs in the jsdom window after faker,
// utils/form-data.js and utils/form-fields.js, over a page with forms, as the background injects them, and is told what
// to do as the background tells it (run(setup)). The saved sets live in a stand-in for the background; each element's
// box is its data-box (jsdom lays nothing out), else 100×20.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const FAKER = read('utils/vendor/faker.js');
const DATA = read('utils/form-data.js');
const FIELDS = read('utils/form-fields.js');
const SOURCE = read('form-filler.js');
const TEMPLATES = { apply: 'Fill with “{name}”', saved: 'Saved “{name}”', deleted: 'Deleted “{name}”', formNumber: 'Form {number}', title: 'Form filler', undo: 'Undo', nothingToFill: 'Nothing to fill' };
const TEXTS = Object.fromEntries([...new Set([...SOURCE.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))].map((name) => [name, TEMPLATES[name] || name]));
const PLURALS = {
  filled: { one: 'Filled {count} field', other: 'Filled {count} fields' }, filledInvalid: { one: 'Filled {count} field with invalid values', other: 'Filled {count} fields with invalid values' },
  cleared: { one: 'Cleared {count} field', other: 'Cleared {count} fields' }, applied: { one: 'Filled {count} field with “{name}”', other: 'Filled {count} fields with “{name}”' },
  missing: { one: '{count} not found', other: '{count} not found' }, skippedFrames: { one: '{count} frame of another site skipped', other: '{count} frames of other sites skipped' },
  fields: { one: '{count} field', other: '{count} fields' },
};
const PAGE = `
  <form id="checkout" aria-label="Checkout">
    <label for="first">Vorname</label><input id="first" name="first">
    <label for="last">Nachname</label><input id="last" name="last">
    <input type="email" name="email" data-testid="email" required>
    <input name="plz" placeholder="PLZ" data-testid="plz">
    <input type="password" name="password" data-testid="password"><input type="password" name="password2" data-testid="password2">
    <input type="checkbox" name="terms" data-testid="terms" required>
    <input name="website_hp" data-testid="honeypot">
  </form>
  <form id="newsletter"><h2>Newsletter</h2><input type="email" name="news" data-testid="news"></form>`;

let root; // the tool's closed shadow root
let stored; // the stand-in background's sets
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid, within = root) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
const onPage = (testid) => document.querySelector(`[data-testid="${testid}"]`);
const settle = async (milliseconds = 50) => { await vi.advanceTimersByTimeAsync(milliseconds); };
const focused = () => root.activeElement;
const keyDown = async (key, target = focused(), more = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  await settle();
  return event;
};
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
const type = async (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true, composed: true })); input.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
const toast = () => (find('form-filler-toast').classList.contains('shown') ? find('form-filler-toast-text').textContent : '');
const host = () => document.querySelector('[data-testid="form-filler-host"]');
const api = () => window.__tabazingFormFiller;
const asked = (action) => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message.action === action);
const setNames = () => findAll('form-filler-set-name').map((name) => name.textContent);
const SET = (id, name, digit, fields, path = '/') => ({ id, name, origin: 'http://localhost:3000', path, digit, passwords: false, fields, created: 1, updated: 1 });

function load() {
  const attach = Element.prototype.attachShadow;
  root = null;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  try { new Function(FAKER)(); new Function(DATA)(); new Function(FIELDS)(); new Function(SOURCE)(); } finally { spy.mockRestore(); }
}
async function run(setup = {}) {
  if (!api()) load();
  const result = api().run({ texts: TEXTS, plurals: PLURALS, sets: [...stored], options: { fillOnOpen: true, locale: 'auto', seed: '' }, private: false, dir: 'ltr', lang: 'en', command: 'toggle', ...setup });
  await settle(100);
  return result;
}
// The background's part: it keeps the sets and answers with them.
async function background(message) {
  const answer = (extra = {}) => ({ sets: [...stored], ...extra });
  const index = stored.findIndex((set) => set.id === message.id);
  switch (message.action) {
    case 'save': {
      const set = SET(`set${stored.length + 1}`, message.name, message.digit, message.fields, message.everyPage ? '*' : '/');
      set.passwords = message.passwords;
      stored.push(set);
      return answer({ saved: set.id });
    }
    case 'update': stored[index] = { ...stored[index], name: message.name, path: message.path, digit: message.digit, fields: message.fields }; return answer({ saved: message.id });
    case 'duplicate': stored.splice(index + 1, 0, { ...stored[index], id: `copy${index}`, name: `${stored[index].name} (copy)`, digit: 0 }); return answer({ saved: `copy${index}` });
    case 'remove': return answer({ removed: stored.splice(index, 1)[0] });
    case 'restore': stored.push(message.set); return answer({ saved: message.set.id });
    case 'options': return answer({ options: message.options });
    default: return answer();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const [left, top, width, height] = (this.dataset?.box || '0,0,100,20').split(',').map(Number);
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  });
  chrome.runtime.sendMessage.mockImplementation(background);
  document.documentElement.lang = 'de';
  document.body.innerHTML = PAGE;
  stored = [];
});
afterEach(() => {
  api()?.stop();
  delete window.__tabazingFormFiller;
  delete globalThis.__tabazingFaker;
  delete globalThis.__tabazingFormData;
  delete globalThis.__tabazingFormFields;
  document.documentElement.removeAttribute('lang');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('filling', () => {
  it('opens and fills the page with data in its language, flashing each field, then says how many', async () => {
    await run();
    expect(api().opened).toBe(true);
    expect(find('form-filler-panel').hidden).toBe(false);
    expect(find('form-filler-title').textContent).toBe('Form filler');
    expect(document.querySelector('#first').value).not.toBe('');
    expect(onPage('email').value).toMatch(/@example\.(com|org|net)$/);
    expect(onPage('plz').value).toMatch(/^\d{5}$/); // (German postcodes, from <html lang="de">)
    expect(onPage('password2').value).toBe(onPage('password').value);
    expect(onPage('terms').checked).toBe(true);
    expect(onPage('honeypot').value).toBe('');
    expect(toast()).toBe('Filled 8 fields');
    expect(findAll('form-filler-flash')).toHaveLength(8);
    expect(focused()).toBe(find('form-filler-fill')); // (the focus is back in the panel)
    await settle(1200);
    expect(findAll('form-filler-flash')).toHaveLength(0);
  });

  it('closes on the shortcut again or Esc, taking itself off the page once its note has gone', async () => {
    await run({ options: { fillOnOpen: false } });
    expect(onPage('email').value).toBe('');
    expect(toast()).toBe('');
    await run();
    expect(api().opened).toBe(false);
    expect(host()).toBeNull();
    await run();
    await keyDown('Escape');
    expect(api().opened).toBe(false);
  });

  it('fills with the button, invalid values with the switch on, the chosen form only', async () => {
    await run({ options: { fillOnOpen: false } });
    await click(find('form-filler-invalid'));
    await click(find('form-filler-fill'));
    expect(onPage('email').validity.valid).toBe(false);
    expect(onPage('terms').checked).toBe(false);
    expect(toast()).toMatch(/^Filled \d+ fields with invalid values$/);
    await click(find('form-filler-invalid'));
    await click(find('form-filler-clear'));
    expect(onPage('email').value).toBe('');
    expect(toast()).toMatch(/^Cleared \d+ fields?$/);
    const scope = find('form-filler-scope');
    expect([...scope.options].map((option) => option.textContent)).toEqual(['wholePage · 8 fields', 'Checkout · 7 fields', 'Newsletter · 1 field']);
    scope.value = '1';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    await click(find('form-filler-fill'));
    expect(onPage('news').value).toMatch(/@/);
    expect(onPage('email').value).toBe('');
    expect(toast()).toBe('Filled 1 field');
  });

  it('fills the form with the focus when asked to at once (the palette), clears it, the same values from the same seed', async () => {
    onPage('news').focus();
    expect(await run({ command: 'fill', options: { seed: 'release' } })).toBe(1);
    expect(api().opened).toBe(false);
    expect(onPage('email').value).toBe('');
    const first = onPage('news').value;
    expect(document.activeElement).toBe(onPage('news'));
    expect(await run({ command: 'clear' })).toBe(1);
    expect(onPage('news').value).toBe('');
    expect(toast()).toBe('Cleared 1 field');
    await run({ command: 'fill', options: { seed: 'release' } });
    expect(onPage('news').value).toBe(first);
    document.activeElement.blur();
    expect(await run({ command: 'fill', invalid: true })).toBe(8);
  });

  it('keeps the options: the locale, the seed and whether to fill on opening', async () => {
    await run({ options: { fillOnOpen: false } });
    await click(find('form-filler-options-toggle'));
    expect(find('form-filler-options').hidden).toBe(false);
    expect(find('form-filler-fill-on-open').checked).toBe(false);
    const locale = find('form-filler-locale');
    expect([...locale.options].map((option) => option.value)).toEqual(['auto', 'en-US', 'en-GB', 'el-GR', 'de-DE', 'fr-FR', 'es-ES', 'it-IT']);
    locale.value = 'en-GB';
    locale.dispatchEvent(new Event('change', { bubbles: true }));
    await type(find('form-filler-seed'), ' fixed ');
    expect(asked('options').at(-1).options).toEqual({ fillOnOpen: false, locale: 'en-GB', seed: 'fixed' });
    await click(find('form-filler-fill'));
    expect(onPage('plz').value).toMatch(/^[A-Z]{1,2}\d{1,2}[A-Z]? \d[A-Z]{2}$/);
  });

  it('keeps the page from hearing the keys pressed in the panel', async () => {
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    await run({ options: { fillOnOpen: false } });
    await keyDown('a');
    expect(heard).not.toHaveBeenCalled();
    document.removeEventListener('keydown', heard);
  });
});

describe('saved sets', () => {
  const FILLED = [{ name: 'email', id: '', autocomplete: '', label: '', type: 'email', value: 'set@example.org' }, { name: 'plz', id: '', autocomplete: '', label: 'PLZ', type: 'text', value: '10115' }];

  it('saves the page’s values under a name, with the first free digit, passwords only when ticked (with a warning)', async () => {
    stored = [SET('one', 'Existing', 1, FILLED)];
    await run();
    await click(find('form-filler-save-as'));
    expect(find('form-filler-save-view').hidden).toBe(false);
    expect(focused()).toBe(find('form-filler-save-name'));
    expect(find('form-filler-save-digit').value).toBe('2');
    expect(find('form-filler-save-passwords-row').hidden).toBe(false);
    await click(find('form-filler-save-passwords'));
    expect(find('form-filler-save-warning').hidden).toBe(false);
    await click(find('form-filler-save-passwords'));
    await click(find('form-filler-save-confirm'));
    expect(asked('save')).toEqual([]); // (no name yet)
    await type(find('form-filler-save-name'), '  Valid   checkout ');
    await click(find('form-filler-save-confirm'));
    const [message] = asked('save');
    expect(message).toMatchObject({ name: 'Valid checkout', digit: 2, everyPage: false, passwords: false });
    expect(message.fields.map((field) => field.name)).toEqual(['first', 'last', 'email', 'plz', 'terms', 'news']);
    expect(find('form-filler-main').hidden).toBe(false);
    expect(setNames()).toEqual(['Existing', 'Valid checkout']);
    expect(focused()).toBe(findAll('form-filler-set-apply')[1]);
    expect(toast()).toBe('Saved “Valid checkout”');
  });

  it('puts a set back on the page drawn again, from the list, by its digit or at once', async () => {
    stored = [SET('one', 'Valid checkout', 3, FILLED), SET('two', 'Second', 0, [FILLED[0]], '*')];
    await run({ options: { fillOnOpen: false } });
    expect(setNames()).toEqual(['Valid checkout', 'Second']);
    expect(findAll('form-filler-set-digit').map((digit) => digit.textContent)).toEqual(['3', '']);
    expect(findAll('form-filler-set-path').map((path) => path.textContent)).toEqual(['/ · 2 fields', 'everyPage · 1 field']);
    document.body.innerHTML = PAGE.replace('id="checkout"', 'id="checkout-2"'); // (the page draws its form again)
    await keyDown('3', focused(), { code: 'Digit3' });
    expect(onPage('email').value).toBe('set@example.org');
    expect(onPage('plz').value).toBe('10115');
    expect(toast()).toBe('Filled 2 fields with “Valid checkout”');
    await click(findAll('form-filler-set-apply')[1]);
    expect(toast()).toBe('Filled 1 field with “Second”');
    await run(); // (closes)
    document.body.innerHTML = PAGE;
    expect(await run({ command: 'set', setId: 'one' })).toBe(2);
    expect(api().opened).toBe(false);
    expect(onPage('plz').value).toBe('10115');
    expect(await run({ command: 'set', setId: 'gone' })).toBe(0);
    stored = [SET('one', 'Valid checkout', 3, [...FILLED, { name: 'missing', type: 'text', value: 'x' }])];
    await run({ command: 'set', setId: 'one' });
    expect(toast()).toBe('Filled 2 fields with “Valid checkout” · 1 not found');
  });

  it('moves through the list with the arrow keys (one tab stop), deletes with Delete, and Undo puts it back', async () => {
    stored = [SET('one', 'First', 1, FILLED), SET('two', 'Second', 2, FILLED), SET('three', 'Third', 0, FILLED)];
    await run({ options: { fillOnOpen: false } });
    const rows = () => findAll('form-filler-set');
    expect(rows().flatMap((row) => [...row.querySelectorAll('button')].filter((button) => button.tabIndex === 0))).toHaveLength(1);
    findAll('form-filler-set-apply')[0].focus();
    await keyDown('ArrowDown');
    expect(focused()).toBe(findAll('form-filler-set-apply')[1]);
    await keyDown('ArrowRight');
    expect(focused()).toBe(findAll('form-filler-set-edit')[1]);
    await keyDown('End');
    expect(focused()).toBe(findAll('form-filler-set-edit')[2]);
    await keyDown('ArrowUp');
    await keyDown('ArrowLeft');
    expect(focused()).toBe(findAll('form-filler-set-apply')[1]);
    await keyDown('Delete');
    expect(asked('remove')).toEqual([expect.objectContaining({ id: 'two' })]);
    expect(setNames()).toEqual(['First', 'Third']);
    expect(focused()).toBe(findAll('form-filler-set-apply')[1]);
    expect(toast()).toBe('Deleted “Second”');
    await click(find('form-filler-toast-undo'));
    expect(asked('restore')[0].set).toMatchObject({ id: 'two', name: 'Second' });
    expect(setNames()).toEqual(['First', 'Third', 'Second']);
    expect(focused()).toBe(findAll('form-filler-set-apply')[2]);
  });

  it('reverses ← and → in a right-to-left language', async () => {
    stored = [SET('one', 'First', 1, FILLED)];
    await run({ options: { fillOnOpen: false }, dir: 'rtl', lang: 'he' });
    expect(find('form-filler-root').dir).toBe('rtl');
    findAll('form-filler-set-apply')[0].focus();
    await keyDown('ArrowLeft');
    expect(focused()).toBe(findAll('form-filler-set-edit')[0]);
    await keyDown('ArrowRight');
    expect(focused()).toBe(findAll('form-filler-set-apply')[0]);
  });

  it('edits a set’s name, digit, pages and values; Esc goes back, then closes', async () => {
    stored = [SET('one', 'Valid checkout', 1, [...FILLED, { name: 'terms', id: '', autocomplete: '', label: '', type: 'checkbox', value: 'on', checked: true }])];
    await run({ options: { fillOnOpen: false } });
    await click(find('form-filler-set-edit'));
    expect(find('form-filler-edit-view').hidden).toBe(false);
    expect(find('form-filler-edit-name').value).toBe('Valid checkout');
    expect(findAll('form-filler-edit-field-key').map((key) => key.textContent)).toEqual(['email', 'PLZ', 'terms']);
    const values = findAll('form-filler-edit-field-value');
    expect(values.map((input) => input.value)).toEqual(['set@example.org', '10115', 'true']);
    await type(values[1], '80331');
    values[2].value = 'false';
    values[2].dispatchEvent(new Event('change', { bubbles: true }));
    await click(findAll('form-filler-edit-field-remove')[0]);
    expect(findAll('form-filler-edit-field-key').map((key) => key.textContent)).toEqual(['PLZ', 'terms']);
    expect(focused()).toBe(findAll('form-filler-edit-field-remove')[0]);
    await type(find('form-filler-edit-name'), 'Munich');
    await type(find('form-filler-edit-path'), '/checkout/*');
    find('form-filler-edit-digit').value = '4';
    await click(find('form-filler-edit-save'));
    expect(asked('update')[0]).toMatchObject({ id: 'one', name: 'Munich', path: '/checkout/*', digit: 4, fields: [{ name: 'plz', value: '80331' }, { name: 'terms', checked: false }] });
    expect(setNames()).toEqual(['Munich']);
    expect(toast()).toBe('Saved “Munich”');
    await click(find('form-filler-set-edit'));
    await keyDown('Escape');
    expect(find('form-filler-main').hidden).toBe(false);
    expect(api().opened).toBe(true);
    await keyDown('Escape');
    expect(api().opened).toBe(false);
  });

  it('duplicates a set from its row', async () => {
    stored = [SET('one', 'Valid checkout', 1, FILLED)];
    await run({ options: { fillOnOpen: false } });
    await click(find('form-filler-set-duplicate'));
    expect(setNames()).toEqual(['Valid checkout', 'Valid checkout (copy)']);
    expect(focused()).toBe(findAll('form-filler-set-apply')[1]);
  });

  it('in a private window fills and puts sets back, but keeps nothing', async () => {
    stored = [SET('one', 'Valid checkout', 1, FILLED)];
    await run({ private: true, options: { fillOnOpen: false } });
    expect(find('form-filler-private').hidden).toBe(false);
    expect(find('form-filler-save-as').disabled).toBe(true);
    expect(find('form-filler-set-edit').hidden).toBe(true);
    expect(find('form-filler-set-delete').hidden).toBe(true);
    await click(find('form-filler-set-apply'));
    expect(onPage('plz').value).toBe('10115');
    find('form-filler-set-apply').focus();
    await keyDown('Delete');
    expect(asked('remove')).toEqual([]);
    await click(find('form-filler-fill'));
    expect(toast()).toBe('Filled 8 fields');
  });

  it('says when there is nothing to save', async () => {
    document.body.innerHTML = '<form><input name="empty"></form>';
    await run({ options: { fillOnOpen: false } });
    await click(find('form-filler-save-as'));
    expect(find('form-filler-save-view').hidden).toBe(true);
    expect(toast()).toBe('nothingToSave');
  });
});
