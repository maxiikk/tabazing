// The watched pages: the drawer's count, the "Watched pages" dialog (its list, filters, search, a watch's detail with its
// changes and chart, its buttons, Delete with Undo, keys) and the form that adds or edits a watch.
import { describe, it, expect, afterEach } from 'vitest';
import { waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, toastButton } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { makeWatch } from '../../utils/watch-store.js';
import { MESSAGE, KEY } from '../../utils/constants.js';

const TABS = [{ title: 'Shop', url: 'https://shop.example/item' }, { title: 'News', url: 'https://news.example/' }];
const HOUR = 3600000;

// Three watches: a price that dropped (2 unseen changes), a whole page, and a paused one (its unseen changes not counted).
function seedWatches() {
  const now = Date.now();
  const price = {
    ...makeWatch({ url: 'https://shop.example/item', title: 'Shop item', selector: '#price', label: 'Price', condition: { kind: 'below', value: 90 }, text: 'Price 100' }, now - 3 * HOUR),
    id: 'price', text: 'Price 80', number: 80, checked: now - 60000, changed: now - 60000, unseen: 2,
    values: [[now - 3 * HOUR, 100], [now - 2 * HOUR, 90], [now - 60000, 80]],
    history: [
      { t: now - 60000, alert: true, diff: [['=', 'Price '], ['-', '90'], ['+', '80']], number: 80, previousNumber: 90 },
      { t: now - 2 * HOUR, alert: true, diff: [['=', 'Price '], ['-', '100'], ['+', '90']], number: 90, previousNumber: 100 },
    ],
  };
  const page = { ...makeWatch({ url: 'https://news.example/', title: 'News front', text: 'Hello world' }, now - 5 * HOUR), id: 'page' };
  const paused = { ...makeWatch({ url: 'https://old.example/', title: 'Old stock' }, now - 9 * HOUR), id: 'paused', paused: true, unseen: 5 };
  return chrome.storage.local.set({ [KEY.WATCHES]: [price, page, paused] });
}
const stored = async () => (await chrome.storage.local.get(KEY.WATCHES))[KEY.WATCHES] || [];
const storedWatch = async (id) => (await stored()).find((watch) => watch.id === id);
const rowNames = () => allByTestId('watch-row').map((row) => byTestId('watch-row-name', row).textContent);
const watchMessages = (action) => chrome.runtime.sendMessage.mock.calls.map((call) => call[0]).filter((message) => message && message.type === MESSAGE.WATCH && message.action === action);
const type = (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
const choose = (select, value) => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); };

async function bootWatched({ seed = true, ...options } = {}) {
  if (seed) await seedWatches();
  return boot({ tabs: TABS, ...options });
}
async function openDialog(switcher) {
  byTestId('watch-button').click();
  await waitFor(() => byTestId('watch-overlay') && switcher.watchOpen() && (allByTestId('watch-row').length || byTestId('watch-empty')));
  return byTestId('watch-overlay');
}
// The background's answers to the switcher's watch messages.
function answerWatch(answers) {
  chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.WATCH && answers[message.action] ? answers[message.action](message) : undefined));
}

afterEach(() => {
  allByTestId('watch-overlay').forEach((element) => element.remove());
  chrome.runtime.sendMessage.mockImplementation(async () => undefined);
});

describe('the drawerâ€™s Watched pages', () => {
  it('counts the unseen changes of the watches that are not paused, and says so in its name', async () => {
    await bootWatched();
    await waitFor(() => !byTestId('watch-button-count').hidden);
    expect(byTestId('watch-button-count').textContent).toBe('2');
    expect(byTestId('watch-button').getAttribute('aria-label')).toBe(translate('watchButtonUnseen', { count: 2 }));
  });

  it('shows no count when nothing is unseen', async () => {
    await bootWatched({ seed: false });
    expect(byTestId('watch-button-count').hidden).toBe(true);
    expect(byTestId('watch-button').hasAttribute('aria-label')).toBe(false);
  });
});

describe('the Watched pages dialog', () => {
  it('lists the watches, the changed one first, with what part, its status, when it looked and a chart for numbers', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    expect(rowNames()).toEqual(['Shop item', 'News front', 'Old stock']);
    const [price, page, paused] = allByTestId('watch-row');
    expect(byTestId('watch-row-subtitle', price).textContent).toContain('Price');
    expect(byTestId('watch-row-status', price).textContent).toBe(translate('watchStatusChanged', { count: 2 }));
    expect(byTestId('watch-row-status', page).textContent).toBe(translate('watchStatusOk'));
    expect(byTestId('watch-row-status', paused).textContent).toBe(translate('watchStatusPaused'));
    expect(byTestId('watch-row-checked', paused).textContent).toBe(translate('watchNeverChecked'));
    expect(byTestId('watch-sparkline', price)).not.toBeNull();
    expect(byTestId('watch-sparkline', page)).toBeNull();
    expect(byTestId('watch-count', byTestId('watch-overlay')).textContent).toBe('3');
  });

  it('shows the selected watch: its changes word by word, said without colour, and its value chart', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    const detail = byTestId('watch-detail');
    expect(byTestId('watch-detail-title', detail).textContent).toBe('Shop item');
    const changes = allByTestId('watch-change', detail);
    expect(changes).toHaveLength(2);
    const added = byTestId('watch-diff-added', changes[0]), removed = byTestId('watch-diff-removed', changes[0]);
    expect(added.tagName).toBe('INS');
    expect(removed.tagName).toBe('DEL');
    expect(added.textContent).toBe(translate('watchDiffAdded') + ' 80');
    expect(removed.textContent).toBe(translate('watchDiffRemoved') + ' 90');
    expect(byTestId('watch-change-numbers-said', changes[0]).textContent).toBe(translate('watchNumberFromTo', { before: '90', after: '80' }));
    expect(byTestId('watch-chart', detail).getAttribute('aria-label')).toBe(translate('watchChartLabel', { first: '100', last: '80', lowest: '80', highest: '100' }));
    expect(byTestId('watch-stat-lowest', detail).textContent).toContain('80');
  });

  it('marks a watchâ€™s changes seen once it is selected (they stay marked new while it is shown)', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-list').focus();
    key('ArrowDown');
    key('ArrowUp');
    await waitFor(async () => (await storedWatch('price')).unseen === 0);
    await waitFor(() => byTestId('watch-row-status', allByTestId('watch-row')[0]).textContent === translate('watchStatusOk'));
    expect(allByTestId('watch-change-new')).toHaveLength(2);
    expect(byTestId('watch-button-count').hidden).toBe(true);
  });

  it('filters by status and searches by name, address or part', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    const chip = (filter) => allByTestId('watch-filter').find((element) => element.dataset.filter === filter);
    expect(byTestId('watch-filter-count', chip('paused')).textContent).toBe('1');
    chip('paused').click();
    expect(chip('paused').getAttribute('aria-pressed')).toBe('true');
    expect(rowNames()).toEqual(['Old stock']);
    chip('errors').click();
    expect(byTestId('watch-empty-filter')).not.toBeNull();
    chip('all').click();
    type(byTestId('watch-search'), 'news.example');
    expect(rowNames()).toEqual(['News front']);
    type(byTestId('watch-search'), 'price');
    expect(rowNames()).toEqual(['Shop item']);
  });

  it('says how to start when there are no watches', async () => {
    const switcher = await bootWatched({ seed: false });
    await openDialog(switcher);
    expect(byTestId('watch-empty-title').textContent).toBe(translate('watchEmptyTitle'));
    expect(byTestId('watch-empty-add')).not.toBeNull();
  });

  it('Check now asks the background to look, and says what it found', async () => {
    answerWatch({ check: async ({ id }) => ({ ok: true, watch: { ...(await storedWatch(id)), checked: 5, changed: 5 } }) });
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-check').click();
    await waitFor(() => toastText() === translate('watchCheckChanged'));
    expect(watchMessages('check').map((message) => message.id)).toEqual(['price']);
  });

  it('Check all now looks at every watch that is not paused', async () => {
    answerWatch({ 'check-all': async () => ({ ok: true, count: 2 }) });
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-check-all').click();
    await waitFor(() => toastText() === translate('watchCheckedAll', { count: 2 }));
    expect(watchMessages('check-all')).toHaveLength(1);
  });

  it('Mark all seen clears every unseen change', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-mark-seen').click();
    await waitFor(() => toastText() === translate('watchMarkedSeen'));
    expect((await stored()).filter((watch) => !watch.paused).map((watch) => watch.unseen)).toEqual([0, 0]);
  });

  it('pauses and resumes a watch', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-pause').click();
    await waitFor(() => toastText() === translate('watchPausedToast', { name: 'Shop item' }));
    expect((await storedWatch('price')).paused).toBe(true);
    await waitFor(() => byTestId('watch-pause').textContent === translate('watchResume'));
    byTestId('watch-pause').click();
    await waitFor(async () => (await storedWatch('price')).paused === false);
  });

  it('deletes a watch, and Undo puts it back where it was', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    allByTestId('watch-row')[1].click();
    await waitFor(() => byTestId('watch-detail-title').textContent === 'News front');
    byTestId('watch-delete').click();
    await waitFor(() => toastText() === translate('watchDeleted', { name: 'News front' }));
    expect((await stored()).map((watch) => watch.id)).toEqual(['price', 'paused']);
    expect(rowNames()).toEqual(['Shop item', 'Old stock']);
    toastButton().click();
    await waitFor(() => rowNames().length === 3);
    expect((await stored()).map((watch) => watch.id)).toEqual(['price', 'page', 'paused']);
    expect(byTestId('watch-detail-title').textContent).toBe('News front');
  });

  it('is run by the keys: â†‘ â†“ select, F2 edits, Del deletes, Esc closes', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-list').focus();
    key('ArrowDown');
    expect(allByTestId('watch-row')[1].getAttribute('aria-selected')).toBe('true');
    expect(byTestId('watch-detail-title').textContent).toBe('News front');
    key('F2');
    expect(byTestId('watch-form')).not.toBeNull();
    key('Escape', { target: byTestId('watch-form-name') });
    await waitFor(() => !byTestId('watch-form') && allByTestId('watch-row').length === 3);
    byTestId('watch-list').focus();
    key('Delete');
    await waitFor(() => rowNames().length === 2);
    byTestId('watch-list').focus();
    key('Escape');
    expect(byTestId('watch-overlay')).toBeNull();
    expect(switcher.watchOpen()).toBe(false);
  });
});

describe('the watch form', () => {
  it('+ watches the current tab: the preview shows what the page says, and the watch keeps it as its start', async () => {
    answerWatch({ read: async () => ({ ok: true, text: 'Price 1.299,00 â‚¬', via: 'tab' }) });
    const switcher = await bootWatched({ seed: false });
    await openDialog(switcher);
    byTestId('watch-empty-add').click();
    await waitFor(() => byTestId('watch-form-preview-text') && byTestId('watch-form-preview-text').textContent === 'Price 1.299,00 â‚¬');
    expect(byTestId('watch-form-url').textContent).toBe('https://shop.example/item');
    expect(byTestId('watch-form-preview-via').textContent).toBe(translate('watchFormViaTab'));
    expect(watchMessages('read').at(-1)).toMatchObject({ url: 'https://shop.example/item', selector: '' });
    choose(byTestId('watch-form-condition'), 'below');
    expect(byTestId('watch-form-preview-number').textContent).toBe(translate('watchFormNumber', { value: '1,299' }));
    byTestId('watch-form-save').click();
    await waitFor(() => !byTestId('watch-form-error').hidden);
    expect(byTestId('watch-form-error').textContent).toBe(translate('watchFormNeedValue'));
    expect(document.activeElement).toBe(byTestId('watch-form-condition-value'));
    type(byTestId('watch-form-condition-value'), '999,50');
    type(byTestId('watch-form-name'), 'Camera');
    choose(byTestId('watch-form-interval'), '15');
    byTestId('watch-form-save').click();
    await waitFor(() => !byTestId('watch-form') && allByTestId('watch-row').length === 1);
    const [watch] = await stored();
    expect(watch).toMatchObject({ name: 'Camera', url: 'https://shop.example/item', selector: '', interval: 15, condition: { kind: 'below', value: 999.5 }, text: 'Price 1.299,00 â‚¬', number: 1299 });
    expect(toastText()).toBe(translate('watchSaved', { name: 'Camera' }));
    expect(watchMessages('check')).toHaveLength(0); // it has its start already
  });

  it('wants a valid selector for a part, and a text for "appears"', async () => {
    const switcher = await bootWatched({ seed: false });
    await openDialog(switcher);
    byTestId('watch-empty-add').click();
    await waitFor(() => byTestId('watch-form'));
    byTestId('watch-form-part').click();
    byTestId('watch-form-save').click();
    await waitFor(() => byTestId('watch-form-error').textContent === translate('watchFormNeedSelector'));
    type(byTestId('watch-form-selector'), 'div[');
    expect(byTestId('watch-form-preview-status').textContent).toBe(translate('watchFormBadSelector'));
    byTestId('watch-form-save').click();
    await waitFor(() => byTestId('watch-form-error').textContent === translate('watchFormBadSelector'));
    type(byTestId('watch-form-selector'), '#stock');
    choose(byTestId('watch-form-condition'), 'appears');
    byTestId('watch-form-save').click();
    await waitFor(() => byTestId('watch-form-error').textContent === translate('watchFormNeedText'));
    type(byTestId('watch-form-condition-text'), 'In stock');
    byTestId('watch-form-save').click();
    await waitFor(async () => (await stored()).length === 1);
    expect((await stored())[0]).toMatchObject({ selector: '#stock', condition: { kind: 'appears', text: 'In stock' } });
    await waitFor(() => watchMessages('check').length === 1); // no start read here: the background reads it
  });

  it('edits a watch, keeping its changes', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    byTestId('watch-edit').click();
    expect(byTestId('watch-form-title').textContent).toBe(translate('watchFormEdit'));
    expect(byTestId('watch-form-selector').value).toBe('#price');
    expect(byTestId('watch-form-condition-value').value).toBe('90');
    type(byTestId('watch-form-name'), 'Cheaper camera');
    type(byTestId('watch-form-condition-value'), '75');
    byTestId('watch-form-save').click();
    await waitFor(() => !byTestId('watch-form'));
    const watch = await storedWatch('price');
    expect(watch).toMatchObject({ name: 'Cheaper camera', condition: { kind: 'below', value: 75 }, selector: '#price' });
    expect(watch.history).toHaveLength(2);
    expect(toastText()).toBe(translate('watchUpdated'));
  });

  it('asks for the notifications permission when they are switched on, and switches back off if refused', async () => {
    chrome.permissions.request.mockResolvedValueOnce(false);
    const switcher = await bootWatched({ seed: false });
    await openDialog(switcher);
    byTestId('watch-empty-add').click();
    await waitFor(() => byTestId('watch-form'));
    byTestId('watch-form-notify').click();
    await waitFor(() => toastText() === translate('watchFormNotifyDenied'));
    expect(chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['notifications'] });
    expect(byTestId('watch-form-notify').checked).toBe(false);
  });

  it('opens with the draft a pageâ€™s menu or the picker left (launch "watch:draft")', async () => {
    await chrome.storage.session.set({ [KEY.WATCH_DRAFT]: { url: 'https://shop.example/item', title: 'Shop', selector: '#price', label: 'Price', text: '$1,299.00' } });
    await bootWatched({ seed: false, context: { show: 'watch:draft', direction: 0 } });
    await waitFor(() => byTestId('watch-form'));
    expect(byTestId('watch-form-selector').value).toBe('#price');
    expect(byTestId('watch-form-picked').textContent).toBe(translate('watchFormPicked', { label: 'Price' }));
    expect(byTestId('watch-form-preview-text').textContent).toBe('$1,299.00');
    expect((await chrome.storage.session.get(KEY.WATCH_DRAFT))[KEY.WATCH_DRAFT]).toBeUndefined();
  });

  it('a tabâ€™s page already watched whole: + selects that watch instead', async () => {
    const switcher = await bootWatched();
    await openDialog(switcher);
    await switcher.watchTab(switcher.state.tabs.find((tab) => tab.title === 'News'));
    expect(toastText()).toBe(translate('watchAlready'));
    expect(byTestId('watch-detail-title').textContent).toBe('News front');
  });
});

describe('the palette', () => {
  async function runAction(switcher, id) {
    switcher.openPalette({ from: 'switcher', text: '' });
    const i = switcher.state.palette.items.findIndex((x) => x.kind === 'action' && x.action.id === id);
    expect(i, id).toBeGreaterThanOrEqual(0);
    switcher.state.palette.highlighted = i;
    switcher.paletteHighlight();
    key('Enter');
  }

  it('opens the Watched pages', async () => {
    const switcher = await bootWatched();
    await runAction(switcher, 'open-watches');
    await waitFor(() => allByTestId('watch-row').length === 3);
  });

  it('watches the current tabâ€™s page (the form), or a part of it (the picker on that tab)', async () => {
    answerWatch({ pick: async () => ({ ok: true }) });
    const switcher = await bootWatched({ seed: false });
    await runAction(switcher, 'watch-page');
    await waitFor(() => byTestId('watch-form'));
    expect(byTestId('watch-form-url').textContent).toBe('https://shop.example/item');
    key('Escape', { target: byTestId('watch-form-name') });
    key('Escape', { target: byTestId('watch-list') });
    await runAction(switcher, 'watch-part');
    await waitFor(() => watchMessages('pick').length === 1);
    expect(watchMessages('pick')[0]).toMatchObject({ tabId: switcher.state.tabs[0].id, url: 'https://shop.example/item', draft: { reopen: false } });
  });
});
