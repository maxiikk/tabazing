// The Snippets dialog (in the menu, the palette): the examples put in the first time, the list (search, folders, order),
// the editor (saved as it is typed, its preview, the abbreviation's note), New / Duplicate / Delete with Undo, Import /
// Export, its settings; and a snippet found in the palette, copied with its fill-ins asked for, or put in the page.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { tick, waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, toastButton, closedMessage } from '../helpers/quiet-boot.js';
import { MESSAGE, KEY } from '../../utils/constants.js';
import { translate } from '../../utils/translations.js';
import { getSnippets } from '../../utils/snippets.js';

const twoTabs = [{ title: 'Alpha', url: 'https://alpha.example/a' }, { title: 'Bravo', url: 'https://bravo.example/' }];
const snippet = (id, fields = {}) => ({ id, name: id, abbreviation: '', body: '', folder: '', uses: 0, used: 0, t: 1, ...fields });
// Snippets already there (the examples already put in once).
const withSnippets = (list, settings) => async () => { await chrome.storage.local.set({ [KEY.SNIPPETS]: { list, seeded: true, ...(settings ? { settings } : {}) } }); };
const rowNames = () => allByTestId('snippets-row-name').map((x) => x.textContent);
const selectedRow = () => allByTestId('snippets-row').find((row) => row.getAttribute('aria-selected') === 'true');
const stored = async () => (await getSnippets()).list;
function typeInto(element, value) {
  element.focus();
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}
async function openSnippets(switcher) {
  byTestId('snippets-button').click();
  await waitFor(() => switcher.snippetsOpen() && byTestId('snippets-list'));
  await tick(10);
}

let clicked, clipboard;
const realURL = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
let blobs;
beforeEach(() => {
  clicked = [];
  blobs = new Map();
  URL.createObjectURL = (blob) => { const blobUrl = 'blob:tabazing/' + blobs.size; blobs.set(blobUrl, blob); return blobUrl; };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicked.push({ name: this.download, href: this.href }); });
  clipboard = { writeText: vi.fn(async () => {}), readText: vi.fn(async () => 'copied text') };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});
afterEach(() => { URL.createObjectURL = realURL.create; URL.revokeObjectURL = realURL.revoke; vi.restoreAllMocks(); });

describe('opening the Snippets dialog', () => {
  it('is in the menu, before Settings; the first time it puts in the examples (once), the first one in the editor', async () => {
    const switcher = await boot({ tabs: twoTabs });
    const button = byTestId('snippets-button');
    expect(byTestId('drawer').contains(button)).toBe(true);
    await openSnippets(switcher);
    expect(byTestId('snippets-title').textContent).toContain(translate('snippetsTitle'));
    expect(byTestId('snippets-count').textContent).toBe('4');
    const list = await stored();
    expect(list.map((item) => item.abbreviation).sort()).toEqual([';date', ';link', ';meet', ';ty']);
    expect(list.every((item) => item.example && item.folder === translate('snippetExamplesFolder'))).toBe(true);
    expect((await getSnippets()).seeded).toBe(true);
    expect(byTestId('snippets-editor')).toBeTruthy();
    expect(byTestId('snippets-name').value).toBe(byTestId('snippets-row-name', selectedRow()).textContent);
    expect(document.activeElement).toBe(byTestId('snippets-search'));
    // Removed, they don't come back the next time.
    byTestId('snippets-remove-examples').click();
    await waitFor(() => byTestId('snippets-count').textContent === '0');
    expect(toastText()).toBe(translate('snippetsExamplesRemoved', { count: 4 }));
    expect(byTestId('snippets-remove-examples').hidden).toBe(true);
    expect(byTestId('snippets-editor-empty')).toBeTruthy();
    key('Escape');
    await waitFor(() => !switcher.snippetsOpen());
    await openSnippets(switcher);
    expect(byTestId('snippets-count').textContent).toBe('0');
    expect(await stored()).toEqual([]);
  });

  it('removing the examples can be undone', async () => {
    const switcher = await boot({ tabs: twoTabs });
    await openSnippets(switcher);
    byTestId('snippets-remove-examples').click();
    await waitFor(() => byTestId('snippets-count').textContent === '0');
    toastButton().click();
    await waitFor(() => byTestId('snippets-count').textContent === '4');
    expect((await stored()).length).toBe(4);
  });

  it('Esc clears the search first, then closes the dialog', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Address' }), snippet('two', { name: 'Signature' })]) });
    await openSnippets(switcher);
    const search = byTestId('snippets-search');
    typeInto(search, 'sign');
    expect(rowNames()).toEqual(['Signature']);
    key('Escape');
    expect(search.value).toBe('');
    expect(rowNames().sort()).toEqual(['Address', 'Signature']);
    expect(switcher.snippetsOpen()).toBe(true);
    key('Escape');
    expect(switcher.snippetsOpen()).toBe(false);
  });
});

describe('the list', () => {
  const list = [
    snippet('aaa', { name: 'Zebra', body: 'z', uses: 1, used: 5 }),
    snippet('bbb', { name: 'Apple', body: 'a', folder: 'Work', abbreviation: ';ap', uses: 9, used: 9 }),
    snippet('ccc', { name: 'Mango', body: 'Mailing address\nline two', folder: 'Home' }),
  ];

  it('shows the most used first, or by name; a folder keeps to its snippets; the search finds by name, abbreviation or text', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets(list) });
    await openSnippets(switcher);
    expect(rowNames()).toEqual(['Apple', 'Zebra', 'Mango']);
    expect(byTestId('snippets-row-abbreviation').textContent).toBe(';ap');
    expect(allByTestId('snippets-row-uses').map((x) => x.textContent)).toEqual([translate('snippetUses', { count: 9 }), translate('snippetUses', { count: 1 })]);
    const sort = byTestId('snippets-sort');
    sort.value = 'name';
    sort.dispatchEvent(new Event('change'));
    expect(rowNames()).toEqual(['Apple', 'Mango', 'Zebra']);
    const folder = byTestId('snippets-folder-filter');
    expect(allByTestId('snippets-folder-option').map((option) => option.value)).toEqual(['', 'Home', 'Work']);
    folder.value = 'Home';
    folder.dispatchEvent(new Event('change'));
    expect(rowNames()).toEqual(['Mango']);
    folder.value = '';
    folder.dispatchEvent(new Event('change'));
    typeInto(byTestId('snippets-search'), ';ap');
    expect(rowNames()).toEqual(['Apple']);
    typeInto(byTestId('snippets-search'), 'mailing');
    expect(rowNames()).toEqual(['Mango']);
    typeInto(byTestId('snippets-search'), 'qqqqq');
    expect(byTestId('snippets-list-empty').hidden).toBe(false);
    expect(byTestId('snippets-list-empty').textContent).toBe(translate('snippetsNoMatches'));
  });

  it('a click on a row shows it in the editor; ↓ from the search goes to the list, ↑ ↓ move, Enter goes to its text', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets(list) });
    await openSnippets(switcher);
    allByTestId('snippets-row')[2].click();
    expect(byTestId('snippets-name').value).toBe('Mango');
    expect(byTestId('snippets-body-text').value).toBe('Mailing address\nline two');
    byTestId('snippets-search').focus();
    key('ArrowDown');
    expect(document.activeElement).toBe(selectedRow());
    key('ArrowUp');
    expect(byTestId('snippets-name').value).toBe('Zebra');
    key('Home');
    expect(byTestId('snippets-name').value).toBe('Apple');
    key('Enter');
    expect(document.activeElement).toBe(byTestId('snippets-body-text'));
  });
});

describe('the editor', () => {
  it('saves what is typed a moment later (the list at once), its preview showing the placeholders filled in', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Old' })]) });
    await openSnippets(switcher);
    typeInto(byTestId('snippets-name'), 'Greeting');
    typeInto(byTestId('snippets-abbreviation'), ';g r');
    typeInto(byTestId('snippets-body-text'), 'Hi {input:Name}, see {url}{cursor} {clipboard} {choice:A|B}');
    expect(byTestId('snippets-abbreviation').value).toBe(';gr'); // (no spaces)
    expect(rowNames()).toEqual(['Greeting']);
    expect((await stored())[0].name).toBe('Old');
    await waitFor(async () => (await stored())[0].name === 'Greeting');
    expect(await stored()).toMatchObject([{ name: 'Greeting', abbreviation: ';gr', body: 'Hi {input:Name}, see {url}{cursor} {clipboard} {choice:A|B}' }]);
    expect((await chrome.storage.local.get(KEY.SNIPPET_KEYS))[KEY.SNIPPET_KEYS].abbreviations).toEqual([';gr']);
    const preview = byTestId('snippets-preview');
    expect(preview.textContent).toContain('https://alpha.example/a'); // the page it covers
    expect(allByTestId('snippets-preview-field').map((x) => x.textContent)).toEqual(['Name', 'A / B']);
    expect(byTestId('snippets-preview-cursor', preview)).toBeTruthy();
    expect(byTestId('snippets-preview-clipboard', preview).textContent).toBe(translate('snippetChipClipboard'));
    typeInto(byTestId('snippets-body-text'), '');
    expect(byTestId('snippets-preview-empty')).toBeTruthy();
  });

  it('closing the dialog saves at once what was typed', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Old' })]) });
    await openSnippets(switcher);
    typeInto(byTestId('snippets-body-text'), 'Typed just now');
    byTestId('snippets-close').click();
    await waitFor(async () => (await stored())[0].body === 'Typed just now', { timeout: 200 });
  });

  it('closing the switcher saves at once what was typed', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Old' })]) });
    await openSnippets(switcher);
    typeInto(byTestId('snippets-body-text'), 'Typed before closing');
    await switcher.finish('cancel');
    expect((await stored())[0].body).toBe('Typed before closing');
  });

  it('says when another snippet has the same abbreviation, or one that begins the same', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Address', abbreviation: ';addr' }), snippet('two', { name: 'Other' })]) });
    await openSnippets(switcher);
    allByTestId('snippets-row').find((row) => row.dataset.id === 'two').click();
    const note = byTestId('snippets-abbreviation-note');
    expect(note.classList.contains('warn')).toBe(false);
    typeInto(byTestId('snippets-abbreviation'), ';addr');
    expect(note.textContent).toBe(translate('snippetConflictSame', { name: 'Address' }));
    expect(note.classList.contains('warn')).toBe(true);
    typeInto(byTestId('snippets-abbreviation'), ';ad');
    expect(note.classList.contains('warn')).toBe(true); // (expanding at once, ;ad would win before ;addr is typed)
    typeInto(byTestId('snippets-abbreviation'), ';other');
    expect(note.classList.contains('warn')).toBe(false);
  });

  it('the placeholder menu puts one in at the caret', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { body: 'Hello ' })]) });
    await openSnippets(switcher);
    const text = byTestId('snippets-body-text');
    text.setSelectionRange(6, 6);
    switcher.insertPlaceholder(text, '{date}');
    expect(text.value).toBe('Hello {date}');
    await waitFor(async () => (await stored())[0].body === 'Hello {date}');
  });

  it('New adds one and names it; Duplicate copies it (without the abbreviation); Delete removes it, Undo puts it back', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Address', abbreviation: ';addr', body: 'Main St' })]) });
    await openSnippets(switcher);
    byTestId('snippets-duplicate').click();
    await waitFor(() => byTestId('snippets-count').textContent === '2');
    expect(byTestId('snippets-name').value).toBe(translate('snippetsCopyName', { name: 'Address' }));
    expect(byTestId('snippets-abbreviation').value).toBe('');
    expect(byTestId('snippets-body-text').value).toBe('Main St');
    byTestId('snippets-new').click();
    await waitFor(() => byTestId('snippets-count').textContent === '3');
    expect(byTestId('snippets-name').value).toBe(translate('snippetsNewName'));
    expect(document.activeElement).toBe(byTestId('snippets-name'));
    allByTestId('snippets-row').find((row) => row.dataset.id === 'one').click();
    byTestId('snippets-delete').click();
    await waitFor(() => byTestId('snippets-count').textContent === '2');
    expect(toastText()).toBe(translate('snippetsDeleted', { name: 'Address' }));
    expect((await stored()).some((item) => item.id === 'one')).toBe(false);
    toastButton().click();
    await waitFor(() => byTestId('snippets-count').textContent === '3');
    expect((await stored()).find((item) => item.id === 'one')).toMatchObject({ abbreviation: ';addr', body: 'Main St' });
    expect(byTestId('snippets-name').value).toBe('Address');
  });

  it('opened for a snippet just saved from a page: that one, its name to be given', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'First' }), snippet('two', { name: 'Saved' })]) });
    await switcher.openSnippets('two');
    expect(byTestId('snippets-name').value).toBe('Saved');
    expect(document.activeElement).toBe(byTestId('snippets-name'));
  });
});

describe('import and export', () => {
  const fileOf = (name, text) => ({ name, size: text.length, text: async () => text });
  function choose(input, files) {
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    input.dispatchEvent(new Event('change'));
  }

  it('Export downloads every snippet in a JSON file', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Address', body: 'Main St' })]) });
    await openSnippets(switcher);
    byTestId('snippets-export').click();
    expect(clicked.map((x) => x.name)).toEqual(['windowful-tabs-snippets.json']);
    expect(toastText()).toBe(translate('snippetsExported', { count: 1 }));
    const text = await new Promise((ok) => { const reader = new FileReader(); reader.onload = () => ok(reader.result); reader.readAsText(blobs.get(clicked[0].href)); }); // (jsdom's Blob has no text())
    expect(JSON.parse(text).snippets).toMatchObject([{ name: 'Address', body: 'Main St' }]);
  });

  it('Import adds the snippets of a file (ours or another expander’s), those already here skipped; a bad file says so', async () => {
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { name: 'Address', body: 'Main St' })]) });
    await openSnippets(switcher);
    const input = byTestId('snippets-import-input');
    choose(input, [fileOf('mine.json', JSON.stringify([{ name: 'Address', body: 'Main St' }, { name: 'Sign', shortcut: ';sig', text: 'Bye' }]))]);
    await waitFor(() => byTestId('snippets-count').textContent === '2');
    expect(toastText()).toBe(translate('snippetsImported', { added: 1, skipped: 1 }));
    expect((await stored()).find((item) => item.name === 'Sign')).toMatchObject({ abbreviation: ';sig', body: 'Bye' });
    choose(input, [fileOf('bad.json', 'not json')]);
    await waitFor(() => toastText() === translate('snippetsImportBad'));
  });
});

describe('its settings', () => {
  it('turn expanding off, change when it happens and the sites where it doesn’t; ask to read the clipboard', async () => {
    chrome.permissions.contains.mockImplementation(async () => false);
    const switcher = await boot({ tabs: twoTabs, beforeImport: withSnippets([snippet('one', { abbreviation: ';a' })]) });
    await openSnippets(switcher);
    byTestId('snippets-settings-button').click();
    expect(byTestId('snippets-settings-button').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('snippets-settings')).toBeTruthy();
    const expand = byTestId('snippets-expand');
    expect(expand.checked).toBe(true);
    expand.checked = false;
    expand.dispatchEvent(new Event('change'));
    const trigger = byTestId('snippets-trigger');
    trigger.value = 'delimiter';
    trigger.dispatchEvent(new Event('change'));
    const sites = byTestId('snippets-sites');
    sites.value = 'https://mail.example.com/inbox, docs.example.org';
    sites.dispatchEvent(new Event('change'));
    expect(sites.value).toBe('mail.example.com\ndocs.example.org');
    await waitFor(async () => (await getSnippets()).settings.sitesOff.length === 2);
    expect((await getSnippets()).settings).toEqual({ expand: false, trigger: 'delimiter', sitesOff: ['mail.example.com', 'docs.example.org'] });
    expect((await chrome.storage.local.get(KEY.SNIPPET_KEYS))[KEY.SNIPPET_KEYS]).toMatchObject({ abbreviations: [], trigger: 'delimiter' });
    await waitFor(() => byTestId('snippets-clipboard-status').textContent === translate('snippetsClipboardOff'));
    chrome.permissions.request.mockImplementation(async () => true);
    chrome.permissions.contains.mockImplementation(async () => true);
    byTestId('snippets-clipboard-allow').click();
    await waitFor(() => byTestId('snippets-clipboard-status').textContent === translate('snippetsClipboardOn'));
    expect(chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['clipboardRead'] });
    expect(byTestId('snippets-clipboard-allow').hidden).toBe(true);
    expect(byTestId('snippets-commands').textContent).toContain(translate('commandSnippet'));
    // Back to the editor.
    byTestId('snippets-settings-button').click();
    expect(byTestId('snippets-editor')).toBeTruthy();
  });
});

describe('in the palette', () => {
  const list = [
    snippet('aaa', { name: 'Signature', body: 'Best, {clipboard}' }),
    snippet('bbb', { name: 'Thanks reply', body: 'Hi {input:Name}, thanks{cursor}!' }),
  ];
  const typeInPalette = async (text) => {
    const input = byTestId('palette-input');
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(40);
  };
  const snippetRowOf = (id) => allByTestId('palette-row-action').find((row) => row.dataset.action === 'snippet:' + id);
  async function run(switcher, id) {
    const i = switcher.state.palette.items.findIndex((item) => item.kind === 'action' && item.action.id === 'snippet:' + id);
    expect(i).toBeGreaterThanOrEqual(0);
    switcher.state.palette.highlighted = i;
    switcher.paletteHighlight();
    key('Enter');
    await tick(30);
  }

  it('lists a snippet by its name once something is typed; Enter copies it, filled in', async () => {
    const switcher = await boot({ tabs: twoTabs, context: { palette: true, direction: 0 }, beforeImport: withSnippets(list) });
    await tick(20);
    expect(snippetRowOf('aaa')).toBeFalsy();
    await typeInPalette('signat');
    expect(snippetRowOf('aaa')).toBeTruthy();
    await run(switcher, 'aaa');
    await waitFor(() => clipboard.writeText.mock.calls.length > 0);
    expect(clipboard.writeText).toHaveBeenCalledWith('Best, copied text');
    expect(toastText()).toBe(translate('snippetCopied', { name: 'Signature' }));
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: MESSAGE.SNIPPET, action: 'palette', id: 'aaa' }));
    await waitFor(async () => (await stored()).find((item) => item.id === 'aaa').uses === 1);
  });

  it('a snippet with fill-ins asks for them first (Cancel copies nothing)', async () => {
    const switcher = await boot({ tabs: twoTabs, context: { palette: true, direction: 0 }, beforeImport: withSnippets(list) });
    await typeInPalette('thanks');
    await run(switcher, 'bbb');
    await waitFor(() => byTestId('snippet-form'));
    byTestId('snippet-form-cancel').click();
    await tick(20);
    expect(clipboard.writeText).not.toHaveBeenCalled();
    const copying = switcher.paletteSnippet(list[1]);
    await waitFor(() => byTestId('snippet-form-input'));
    byTestId('snippet-form-input').value = 'Ann';
    byTestId('snippet-form-copy').click();
    await copying;
    expect(clipboard.writeText).toHaveBeenCalledWith('Hi Ann, thanks!');
  });

  it('put in the page’s field by the background instead (it had one): the switcher closes', async () => {
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.SNIPPET ? { insert: true } : undefined));
    const switcher = await boot({ tabs: twoTabs, context: { palette: true, direction: 0 }, beforeImport: withSnippets(list) });
    await typeInPalette('signat');
    await run(switcher, 'aaa');
    await waitFor(() => closedMessage());
    expect(closedMessage()).toMatchObject({ reason: 'cancel' });
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });
});
