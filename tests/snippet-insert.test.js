import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';
import { expandSnippet } from '../utils/snippets.js';

// snippet-insert.js is injected into a page's frame by background.js (a classic script): run its source in the jsdom window.
const SOURCE = readFileSync(resolve(process.cwd(), 'snippet-insert.js'), 'utf8');
const load = () => new Function(SOURCE)();
const insert = () => window.__windowfulSnippetInsert;

// Its panels live in a closed shadow root: kept here as they are made, so the tests can look inside.
const roots = [];
const { attachShadow } = HTMLElement.prototype;
const editableDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'isContentEditable');
beforeAll(() => {
  HTMLElement.prototype.attachShadow = function (init) { const root = attachShadow.call(this, init); roots.push(root); return root; };
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', { configurable: true, get() { return !!this.closest('[contenteditable="true"], [contenteditable=""]'); } });
});
afterAll(() => {
  HTMLElement.prototype.attachShadow = attachShadow;
  if (editableDescriptor) Object.defineProperty(HTMLElement.prototype, 'isContentEditable', editableDescriptor);
  else delete HTMLElement.prototype.isContentEditable;
});
const shown = () => { const root = roots[roots.length - 1]; return root && root.host.isConnected ? root : null; };
const byTestId = (testid) => shown() && shown().querySelector(`[data-testid="${testid}"]`);
const allByTestId = (testid) => (shown() ? [...shown().querySelectorAll(`[data-testid="${testid}"]`)] : []);

const TEXTS = { title: 'Insert a snippet', search: 'Search', empty: 'None yet', noMatches: 'No matches', manage: 'Manage', hint: 'Enter to insert', insert: 'Insert', cancel: 'Cancel', choose: 'Choose', clipboard: 'Allow the clipboard' };
const job = (body, extra = {}) => ({ ...expandSnippet(body, { url: 'https://example.com/a', title: 'Example' }), name: 'Test', clipboard: false, claimed: false, texts: TEXTS, accent: '#7DD3FC', ink: '#1B2A4A', dir: 'ltr', ...extra });
const sent = () => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message.type === MESSAGE.SNIPPET);
function field(html, value = '') {
  document.body.innerHTML = html;
  const element = document.body.firstElementChild;
  element.focus();
  if ('value' in element && element.tagName !== 'DIV') { element.value = value; element.setSelectionRange(value.length, value.length); }
  return element;
}
const key = (target, init) => { const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); target.dispatchEvent(event); return event; };

beforeEach(() => load());
afterEach(() => {
  if (insert()) insert().close(false);
  delete window.__windowfulSnippetInsert;
  document.body.innerHTML = '';
  roots.length = 0;
});

describe('snippet-insert.js: putting a snippet in', () => {
  it('replaces the abbreviation in a textarea, keeps what follows and puts the caret at {cursor}', async () => {
    const textarea = field('<textarea></textarea>', 'Hi ;sig');
    const heard = vi.fn();
    textarea.addEventListener('input', heard);
    expect(await insert().run(job('Kind regards,\n{cursor}— {site}', { remove: ';sig', after: ' ' }))).toBe('inserted');
    expect(textarea.value).toBe('Hi Kind regards,\n— example.com ');
    expect(textarea.selectionStart).toBe('Hi Kind regards,\n'.length);
    expect(heard).toHaveBeenCalled();
  });

  it('leaves the text as it is when the abbreviation is gone (typed on since)', async () => {
    const input = field('<input type="text">', ';sig and more');
    expect(await insert().run(job('Regards', { remove: ';sig' }))).toBe('changed');
    expect(input.value).toBe(';sig and more');
  });

  it('puts it in a contenteditable, lines as line breaks', async () => {
    const editor = field('<div contenteditable="true"><p>Dear ;hi</p></div>');
    const text = editor.querySelector('p').firstChild;
    getSelection().collapse(text, text.data.length);
    expect(await insert().run(job('Hello,\nthere', { remove: ';hi' }))).toBe('inserted');
    expect(editor.querySelector('p').innerHTML).toBe('Dear Hello,<br>there');
  });

  it('uses the selected text for {selection}', async () => {
    const input = field('<input type="text">', 'see docs now');
    input.setSelectionRange(4, 8);
    await insert().run(job('[{selection}]({url})'));
    expect(input.value).toBe('see [docs](https://example.com/a) now');
  });

  it('asks for the fill-ins first, then puts them in; Cancel leaves the abbreviation', async () => {
    const textarea = field('<textarea></textarea>', ';ok');
    expect(await insert().run(job('Hi {input:Name}, {choice:Size=S|M|L}. Bye {input:Name}', { remove: ';ok' }))).toBe('form');
    expect(byTestId('snippet-form')).not.toBe(null);
    expect(allByTestId('snippet-form-label').map((label) => label.firstChild.textContent)).toEqual(['Name', 'Size']);
    byTestId('snippet-form-input').value = 'Ann';
    byTestId('snippet-form-choice').value = 'M';
    byTestId('snippet-form-input').dispatchEvent(new Event('input', { bubbles: true }));
    expect(byTestId('snippet-form-preview').textContent).toBe('Hi Ann, M. Bye Ann');
    byTestId('snippet-form-fields').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(textarea.value).toBe('Hi Ann, M. Bye Ann');
    expect(shown()).toBe(null);

    textarea.value = ';ok';
    textarea.setSelectionRange(3, 3);
    await insert().run(job('Hi {input:Name}', { remove: ';ok' }));
    byTestId('snippet-form-cancel').click();
    expect(textarea.value).toBe(';ok');
    expect(shown()).toBe(null);
  });

  it('leaves {clipboard} empty without the permission, and says why', async () => {
    vi.useFakeTimers();
    try {
      const input = field('<input type="text">');
      await insert().run(job('Pasted: {clipboard}'));
      expect(input.value).toBe('Pasted: ');
      vi.advanceTimersByTime(1);
      expect(byTestId('snippet-toast-text').textContent).toBe('Allow the clipboard');
    } finally { vi.useRealTimers(); }
  });

  it('has nowhere to go without a field', async () => {
    document.body.innerHTML = '<p>text</p>';
    expect(await insert().run(job('x'))).toBe('no-field');
  });
});

describe('snippet-insert.js: the picker', () => {
  const SNIPPETS = [
    { id: 'aaa1', name: 'Address', abbreviation: ';addr', folder: 'Personal', body: '1 Main St, {input:City}' },
    { id: 'bbb2', name: 'Signature', abbreviation: ';sig', folder: '', body: 'Kind regards' },
    { id: 'ccc3', name: 'Meeting link', abbreviation: '', folder: 'Work', body: 'https://meet.example.com' },
  ];
  const picker = (extra) => insert().picker({ snippets: SNIPPETS, claimed: false, texts: TEXTS, accent: '#7DD3FC', ink: '#1B2A4A', dir: 'ltr', ...extra });

  it('lists the snippets with their abbreviations and previews the one selected', () => {
    field('<textarea></textarea>');
    expect(picker()).toBe('picker');
    expect(allByTestId('snippet-picker-name').map((name) => name.textContent)).toEqual(['Address', 'Signature', 'Meeting link']);
    expect(allByTestId('snippet-picker-abbreviation').map((abbreviation) => abbreviation.textContent)).toEqual([';addr', ';sig']);
    expect(byTestId('snippet-picker-preview').textContent).toBe('1 Main St, {input:City}');
    expect(byTestId('snippet-picker-placeholder').textContent).toBe('{input:City}');
    expect(shown().activeElement).toBe(byTestId('snippet-picker-search'));
  });

  it('searches, moves with the arrows and inserts with Enter', () => {
    const textarea = field('<textarea></textarea>');
    picker();
    const search = byTestId('snippet-picker-search');
    search.value = 'mtg';
    search.dispatchEvent(new Event('input'));
    expect(allByTestId('snippet-picker-name').map((name) => name.textContent)).toEqual(['Meeting link']); // (fuzzy: its letters in order)
    search.value = 'regards';
    search.dispatchEvent(new Event('input'));
    expect(allByTestId('snippet-picker-name').map((name) => name.textContent)).toEqual(['Signature']); // (in its text)
    search.value = '';
    search.dispatchEvent(new Event('input'));
    key(search, { key: 'ArrowDown' });
    key(search, { key: 'ArrowDown' });
    key(search, { key: 'ArrowDown' });
    key(search, { key: 'ArrowUp' });
    expect(allByTestId('snippet-picker-row').map((row) => row.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
    key(search, { key: 'Enter' });
    expect(sent()).toEqual([{ type: MESSAGE.SNIPPET, action: 'insert', id: 'ccc3' }]);
    expect(shown()).toBe(null);
    expect(document.activeElement).toBe(textarea);
  });

  it('says when nothing matches, closes with Escape, and Manage opens the Snippets dialog', () => {
    field('<input type="text">');
    picker();
    const search = byTestId('snippet-picker-search');
    search.value = 'zzzz';
    search.dispatchEvent(new Event('input'));
    expect(byTestId('snippet-picker-empty').textContent).toBe('No matches');
    key(search, { key: 'Escape' });
    expect(shown()).toBe(null);
    picker({ snippets: [] });
    expect(byTestId('snippet-picker-empty').textContent).toBe('None yet');
    byTestId('snippet-picker-manage').click();
    expect(sent()).toEqual([{ type: MESSAGE.SNIPPET, action: 'manage' }]);
  });

  it('keeps the page from hearing what is typed in it', () => {
    field('<textarea></textarea>');
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    try {
      picker();
      key(byTestId('snippet-picker-search'), { key: 'a', composed: true });
      expect(heard).not.toHaveBeenCalled();
    } finally { window.removeEventListener('keydown', heard); }
  });
});
