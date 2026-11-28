// Settings -> Cards: how each card looks. Its buttons (on hover, always, only ×, none), its picture (a screenshot, the
// site's icon, none: a row) and the picture's height, the room in and between the cards, the text size, the site's name,
// the site icons, the tags, the first line of a note, when each tab was last used, a grouped tab's edge, sleeping tabs
// dimmed or not, Large cards, and "Card style" setting several at once. Cards without buttons still reach everything
// through their menu: a right-click, Shift+F10 or the menu key, a long touch.
import { describe, it, expect, vi } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, tabByTitle } from '../helpers/quiet-boot.js';
import { withWorkspaces, TABS as WORKSPACE_TABS } from '../helpers/workspaces.js';
import { menuLabels, menuItem, openSubmenu, chooseMenu } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';

const IMAGE = 'data:image/jpeg;base64,AAAA';
const TABS = () => [{ title: 'Alpha', url: 'https://alpha.example/' }, { title: 'Bravo', url: 'https://bravo.example/' }, { title: 'Charlie', url: 'https://charlie.example/' }];
const withPreviews = (tabs) => chrome.storage.local.set(Object.fromEntries(tabs.map((x, i) => ['pv:' + x.url, { img: IMAGE, t: 1000 + i }])));
const pageClasses = () => document.documentElement.classList;
const stored = async () => (await chrome.storage.local.get('prefs')).prefs || {};
const buttonsOf = (card) => card.querySelectorAll('button').length;
const GROUP = 7;
const GONE = 'https://gone.example/';
// Alpha, Bravo, W1 and W2 in the group Work, a recently closed page and a snoozed one.
const MIXED = () => [{ title: 'Alpha', url: 'https://alpha.example/' }, { title: 'Bravo', url: 'https://bravo.example/' }, { title: 'W1', url: 'https://w1.example/', groupId: GROUP }, { title: 'W2', url: 'https://w2.example/', groupId: GROUP }];
const mixed = (preferences = {}) => ({
  tabs: MIXED(), preferences,
  beforeImport: async () => {
    chrome._addGroup({ id: GROUP, title: 'Work', color: 'blue', windowId: 1 });
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: GONE, title: 'Gone' } }];
    await chrome.storage.local.set({ snoozed: [{ id: 'z1', url: 'https://snooze.example/', title: 'Snz', at: Date.now() + 3600e3, windowId: 1, pinned: false, t: Date.now() }] });
  },
});
// A touch on `target` (jsdom has no PointerEvent: a mouse event that says it is one).
function pointer(type, target, { pointerType = 'touch', x = 40, y = 50 } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerType: { value: pointerType }, isPrimary: { value: true } });
  target.dispatchEvent(event);
  return event;
}
async function openSettings() {
  byTestId('settings-button').click();
  await waitFor(() => byTestId('settings'));
  await tick();
}
// A Settings select set to `value` through its themed list.
function choose(testid, value) {
  byTestId('select-settings-' + testid).click();
  const option = byTestId('settings-' + testid + '-' + value);
  allByTestId('menu-item').find((item) => item.textContent === option.textContent).click();
}

describe('Settings -> Cards -> Buttons on cards', () => {
  it('on hover (the default) or always: every button; always shows them without the pointer (html.buttons-always)', async () => {
    await boot({ tabs: TABS() });
    for (const testid of ['card-pick', 'card-star-button', 'card-close', 'card-quick-actions']) expect(byTestId(testid, cardOf('Bravo')), testid).not.toBe(null);
    expect(byTestId('card-quick-actions', cardOf('Bravo')).parentElement).toBe(byTestId('card-thumb', cardOf('Bravo'))); // (on the picture, shown on hover)
    expect(pageClasses().contains('buttons-always')).toBe(false);
    await boot({ ...mixed({ cardButtons: 'always', showGroups: true }), tabs: TABS().concat(MIXED().slice(2)) });
    for (const testid of ['card-pick', 'card-star-button', 'card-close', 'card-quick-actions']) expect(byTestId(testid, cardOf('Bravo')), testid).not.toBe(null);
    expect(pageClasses().contains('buttons-always')).toBe(true);
    // Always shown: in a row of their own under the picture, on every card that has them (a tile's ⋯, a closed page's too).
    for (const card of [cardOf('Bravo'), byTestId('card-group'), cardOf('Gone', 'closed')]) expect(byTestId('card-quick-actions', card).parentElement).toBe(card);
    expect(byTestId('card-quick-actions', cardOf('Snz', 'snoozed'))).toBe(null);
  });

  it('only ×: the × of a tab and a tile, a closed page\'s trash can, a snoozed tab\'s ×; no star, no quick buttons; the tick boxes stay', async () => {
    await boot(mixed({ cardButtons: 'close', showGroups: true }));
    const tab = cardOf('Bravo'), tile = byTestId('card-group'), closed = cardOf('Gone', 'closed'), snoozed = cardOf('Snz', 'snoozed');
    expect([byTestId('card-close', tab), byTestId('card-pick', tab), byTestId('card-close', tile), byTestId('card-pick', tile), byTestId('card-closed-remove', closed), byTestId('card-cancel-snooze', snoozed)].every(Boolean)).toBe(true);
    for (const card of [tab, tile, closed, snoozed]) {
      expect(byTestId('card-quick-actions', card)).toBe(null);
      expect(byTestId('card-star-button', card)).toBe(null);
    }
    expect(pageClasses().contains('buttons-always')).toBe(false);
  });

  it('only ×: a workspace\'s closed tab keeps its bin, which takes it out', async () => {
    await boot({ tabs: WORKSPACE_TABS(), preferences: { cardButtons: 'close' }, beforeImport: withWorkspaces('shop') });
    const board = cardOf('Board', 'member');
    expect(byTestId('card-member-remove', board)).not.toBe(null);
    expect(byTestId('card-star-button', board)).toBe(null);
    expect(byTestId('card-quick-actions', board)).toBe(null);
  });

  it('none: not one button on any card (tabs, tiles, closed and snoozed pages); a tab\'s sound is only said', async () => {
    await boot({ ...mixed({ cardButtons: 'none', showGroups: true }), tabs: [...MIXED(), { title: 'Song', url: 'https://song.example/', audible: true }, { title: 'Quiet', url: 'https://quiet.example/', audible: true, mutedInfo: { muted: true } }] });
    const cards = allByTestId('scroller').flatMap((scroller) => [...scroller.querySelectorAll('.card')]);
    expect(cards.length).toBe(7); // Alpha, Bravo, the tile, Song, Quiet, the snoozed and the closed page
    expect(cards.map(buttonsOf)).toEqual(cards.map(() => 0));
    const sound = byTestId('card-audio', cardOf('Song'));
    expect(sound.tagName).toBe('SPAN');
    expect(sound.getAttribute('role')).toBe('img');
    expect(sound.getAttribute('aria-label')).toBe(translate('cardSound', { state: 'playing' }));
    expect(byTestId('card-audio', cardOf('Quiet')).getAttribute('aria-label')).toBe(translate('cardSound', { state: 'muted' }));
  });

  it('none: everything is in the card\'s menu, by a right-click, Shift+F10 or the menu key', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { cardButtons: 'none' } });
    // What the buttons do: star, pin, note, snooze, archive, close at once; the picture's capture and ticking in More ▸.
    const top = ['star', 'tabPin', 'noteAdd', 'actionSnooze', 'tabArchive', 'tabClose', 'actionMore'].map((name) => translate(name));
    const more = ['capturePreview', 'menuSelect'].map((name) => translate(name));
    const reachesAll = async () => {
      expect(menuLabels()).toEqual(expect.arrayContaining(top));
      await openSubmenu(translate('actionSnooze'));
      expect(menuLabels().length).toBeGreaterThan(1); // (its times)
      await openSubmenu(translate('actionMore'));
      expect(menuLabels()).toEqual(expect.arrayContaining(more));
      key('Escape', { target: document.activeElement });
      key('Escape', { target: document.activeElement });
      expect(byTestId('menu')).toBe(null);
    };
    cardOf('Bravo').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    await reachesAll();
    switcher.select(switcher.state.entries.findIndex((entry) => entry.kind === 'tab' && entry.tab.title === 'Charlie'));
    key('F10', { shiftKey: true });
    await reachesAll();
    key('ContextMenu');
    await reachesAll();
    expect(byTestId('card-capture')).toBe(null); // (no button on the picture: the menu has it)
  });

  it('none: a note is written from the menu, at the card\'s head; once closed, the card shows its first line', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { cardButtons: 'none' } });
    const head = byTestId('card-head', cardOf('Bravo'));
    cardOf('Bravo').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    menuItem(translate('noteAdd')).click();
    await waitFor(() => byTestId('note-popover'));
    expect(byTestId('note-popover').anchor).toBe(head);
    const box = byTestId('note-input');
    box.value = '\n  Call Bob  \nabout the invoice';
    box.dispatchEvent(new Event('input'));
    byTestId('note-close').click();
    await waitFor(() => byTestId('card-note', cardOf('Bravo')));
    expect(byTestId('card-note-text', cardOf('Bravo')).textContent).toBe('Call Bob');
    expect(switcher.noteOf('https://bravo.example/')).toBe('Call Bob  \nabout the invoice');
    const titleNow = byTestId('card-title', cardOf('Bravo'));
    expect([titleNow.classList.contains('on'), 'note' in titleNow.dataset]).toEqual([false, false]); // (not painted as a note button)
  });

  it('none: a recently closed page\'s and a workspace\'s closed tab\'s menus still write their notes', async () => {
    await boot(mixed({ cardButtons: 'none' }));
    cardOf('Gone', 'closed').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    menuItem(translate('noteAdd')).click();
    await waitFor(() => byTestId('note-popover'));
    expect(byTestId('note-popover').anchor).toBe(byTestId('card-head', cardOf('Gone', 'closed')));
    byTestId('note-close').click();
    await boot({ tabs: WORKSPACE_TABS(), preferences: { cardButtons: 'none' }, beforeImport: withWorkspaces('shop') });
    cardOf('Board', 'member').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    menuItem(translate('noteAdd')).click();
    await waitFor(() => byTestId('note-popover'));
    expect(byTestId('note-popover').anchor).toBe(byTestId('card-head', cardOf('Board', 'member')));
  });

  it('a tile\'s menu ticks it (without buttons it has no tick box: More ▸ Select), and says when it is ticked', async () => {
    const switcher = await boot(mixed({ cardButtons: 'none', showGroups: true }));
    const tile = () => byTestId('card-group');
    tile().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    await chooseMenu(translate('actionMore'), translate('menuSelect'));
    expect([...switcher.state.picked].sort()).toEqual([tabByTitle(switcher, 'W1').id, tabByTitle(switcher, 'W2').id].sort());
    tile().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    await openSubmenu(translate('actionMore'));
    expect(menuLabels()).toContain(translate('menuUnselect'));
    expect(menuLabels()).not.toContain(translate('menuSelect'));
  });
});

describe('a long touch on a card', () => {
  it('a finger held still opens the card\'s menu there; the click and the context menu that follow do nothing', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { cardButtons: 'none' } });
    const card = cardOf('Charlie');
    pointer('pointerdown', byTestId('card-title', card), { x: 60, y: 70 });
    await tick(switcher.LONG_PRESS_MILLISECONDS / 2);
    expect(byTestId('menu')).toBe(null);
    await waitFor(() => byTestId('menu'), { timeout: switcher.LONG_PRESS_MILLISECONDS + 300 });
    expect(switcher.state.entries[switcher.state.selected].tab.title).toBe('Charlie');
    expect(menuLabels()).toContain(translate('tabClose'));
    const menu = byTestId('menu');
    pointer('pointerup', card, { x: 60, y: 70 });
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 70 }));
    card.click();
    expect(byTestId('menu')).toBe(menu); // (not opened again)
    expect(switcher.state.done).toBe(false);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
  });

  it('no menu when the finger moves, lifts early or lands on a button, nor for a mouse', async () => {
    const switcher = await boot({ tabs: TABS() });
    const card = cardOf('Charlie'), title = byTestId('card-title', card), wait = () => tick(switcher.LONG_PRESS_MILLISECONDS + 80);
    pointer('pointerdown', title, { x: 60, y: 70 });
    pointer('pointermove', title, { x: 60 + switcher.LONG_PRESS_TOLERANCE + 5, y: 70 });
    await wait();
    pointer('pointerdown', title);
    await tick(100);
    pointer('pointerup', title);
    await wait();
    pointer('pointerdown', byTestId('card-star-button', card));
    await wait();
    pointer('pointerdown', title, { pointerType: 'mouse' });
    await wait();
    expect(byTestId('menu')).toBe(null);
    pointer('pointerdown', title);
    pointer('pointermove', title, { x: 42, y: 52 }); // (a finger is never quite still)
    await wait();
    expect(byTestId('menu')).not.toBe(null);
  });
});

describe('Settings -> Cards -> Picture', () => {
  it('the site\'s icon: no screenshot read or shown, each page\'s icon big, "Asleep" still on a sleeping tab\'s; nothing to capture', async () => {
    const tabs = [...TABS(), { title: 'Sleepy', url: 'https://sleepy.example/', discarded: true }];
    await chrome.storage.session.set({ slept: [4] });
    const switcher = await boot({ tabs, preferences: { cardPicture: 'icon' }, beforeImport: () => withPreviews(tabs) });
    expect(allByTestId('card-preview')).toHaveLength(0);
    expect(allByTestId('card-icon-only')).toHaveLength(4);
    expect(switcher.state.previews).toEqual({});
    expect(switcher.state.previewPending.size).toBe(0);
    expect(byTestId('card-pill', cardOf('Sleepy')).textContent).toBe(translate('sleeping'));
    expect(byTestId('card-pill', cardOf('Bravo'))).toBe(null); // (no "No preview yet": no screenshots are wanted)
    expect(byTestId('card-no-preview-label')).toBe(null);
    cardOf('Bravo').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    await openSubmenu(translate('actionMore')); // (where "Capture preview" is when there is one)
    expect(menuLabels()).not.toContain(translate('capturePreview'));
    expect(byTestId('sweep-button').hidden).toBe(true);
    expect(switcher.missingPreviews()).toEqual([]);
  });

  it('Lite mode offers no "Capture preview" either (regression: its menu did, for a screenshot it would never show)', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { lite: true } });
    cardOf('Bravo').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }));
    await openSubmenu(translate('actionMore'));
    expect(menuLabels()).not.toContain(translate('capturePreview'));
    expect(switcher.canCapture(tabByTitle(switcher, 'Bravo'))).toBe(false);
    await switcher.captureOne(switcher.state.entries.find((entry) => entry.kind === 'tab' && entry.tab.title === 'Bravo'));
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ tabId: tabByTitle(switcher, 'Bravo').id }));
  });

  it('the site\'s icon: a tile shows its tabs\' icons; a screenshot saved meanwhile is not drawn', async () => {
    const tabs = MIXED();
    const switcher = await boot({ ...mixed({ cardPicture: 'icon', showGroups: true }), beforeImport: async () => { await mixed().beforeImport(); await withPreviews(tabs); } });
    expect(allByTestId('card-group-favicon', byTestId('card-group'))).toHaveLength(2);
    await chrome.storage.local.set({ ['pv:https://bravo.example/']: { img: IMAGE, t: 9 } });
    await tick(20);
    expect(switcher.state.previews).toEqual({});
    expect(allByTestId('card-preview')).toHaveLength(0);
  });

  it('none: each card is a row (a list\'s) at its size\'s width, its tags, note and quick buttons in it', async () => {
    const tabs = TABS();
    tabs[1].pinned = true;
    const switcher = await boot({ ...mixed({ cardPicture: 'none', showGroups: true }), tabs: [...tabs, ...MIXED().slice(2)], beforeImport: async () => { await mixed().beforeImport(); await chrome.storage.local.set({ notes: { 'https://charlie.example/': { u: 'https://charlie.example/', n: 'Ask about it', t: 1 } } }); } });
    expect(byTestId('card-thumb')).toBe(null);
    const grid = byTestId('section-grid');
    expect([...grid.classList]).toEqual(['grid', 'list']); // (the default size: rows, as wide as its cards)
    expect(grid.style.getPropertyValue('--card-width')).toBe(switcher.state.cardWidth + 'px');
    expect(byTestId('card-pinned', byTestId('card-flags', byTestId('card-head', cardOf('Bravo'))))).not.toBe(null);
    expect(byTestId('card-quick-actions', byTestId('card-head', cardOf('Alpha')))).not.toBe(null);
    expect(byTestId('card-note', byTestId('card-head', cardOf('Charlie')))).not.toBe(null);
    expect(byTestId('card-group-peek', byTestId('card-group'))).not.toBe(null);
    expect(byTestId('closed-grid').className).toBe('grid list');
    expect(byTestId('snoozed-grid').className).toBe('grid list');
    expect(switcher.rowCards()).toBe(true);
  });

  it('small cards without pictures: small rows', async () => {
    await boot({ tabs: TABS(), preferences: { cardPicture: 'none', cardSize: 'small' } });
    expect([...byTestId('section-grid').classList]).toEqual(['grid', 'small', 'list']);
  });

  it('chosen in Settings: the cards follow at once; back to screenshots, they are read again', async () => {
    const tabs = TABS();
    const switcher = await boot({ tabs, preferences: { cardPicture: 'icon' }, beforeImport: () => withPreviews(tabs) });
    expect(allByTestId('card-preview')).toHaveLength(0);
    await openSettings();
    choose('card-picture', 'shot');
    await waitFor(() => allByTestId('card-preview').length === 3);
    expect((await stored()).cardPicture).toBe('shot');
    choose('card-picture', 'none');
    await waitFor(() => !byTestId('card-thumb'));
    expect(switcher.preference('cardPicture')).toBe('none');
    expect((await stored()).cardPicture).toBe('none');
  });
});

describe('Settings -> Cards: the size, the picture\'s height, the spacing, the text', () => {
  it('Large: its own width, its grid marked large; the history\'s cards too', async () => {
    const switcher = await boot({ tabs: TABS(), preferences: { cardSize: 'large' } });
    expect(switcher.CARD_SIZES.large).toEqual([420, 320, 560]);
    expect(byTestId('section-grid').classList.contains('large')).toBe(true);
    switcher.state.cardCount = 10;
    expect(switcher.gridColumns(1800).columns).toBe(Math.round((1800 + 18) / (420 + 18)));
    chrome._data.history.push({ url: 'https://p1.example/', title: 'Page 1', lastVisitTime: Date.now() - 60000, visitCount: 1 });
    await chrome.storage.local.set({ view: { historyLayout: 'grid' } });
    byTestId('history-button').click();
    await waitFor(() => switcher.historyOpen() && allByTestId('card-history').length);
    expect(byTestId('history-grid').className).toBe('grid large history-grid');
  });

  it('the picture\'s height, the spacing and the text size are classes on the page, set at once in Settings', async () => {
    await boot({ tabs: TABS(), preferences: { pictureHeight: 'short', cardSpacing: 'compact', textSize: 'large' } });
    expect(['pictures-short', 'spacing-compact', 'text-large', 'text-small'].map((name) => pageClasses().contains(name))).toEqual([true, true, true, false]);
    await openSettings();
    choose('picture-height', 'tall');
    choose('card-spacing', 'comfortable');
    choose('text-size', 'small');
    await waitFor(() => pageClasses().contains('text-small'));
    expect(['pictures-short', 'spacing-compact', 'text-large', 'text-small'].map((name) => pageClasses().contains(name))).toEqual([false, false, false, true]);
    await vi.waitFor(async () => expect(await stored()).toMatchObject({ pictureHeight: 'tall', cardSpacing: 'comfortable', textSize: 'small' }));
    choose('text-size', 'normal');
    await waitFor(() => !pageClasses().contains('text-small'));
    expect(pageClasses().contains('text-large')).toBe(false);
  });

  it('compact: the columns are worked out with its narrower gap; short pictures and rows fit more cards on the screen', async () => {
    const switcher = await boot({ tabs: TABS() });
    switcher.state.cardCount = 10;
    expect(switcher.gridColumns(1000)).toEqual({ columns: 3, width: (1000 - 2 * switcher.GRID_GAP) / 3 });
    const tall = switcher.previewBatch(1024, 768);
    switcher.state.preferences = { ...switcher.state.preferences, cardSpacing: 'compact' };
    expect(switcher.gridGap()).toBe(switcher.COMPACT_GRID_GAP);
    expect(switcher.gridColumns(1000)).toEqual({ columns: 3, width: (1000 - 2 * switcher.COMPACT_GRID_GAP) / 3 });
    switcher.state.preferences = { ...switcher.state.preferences, cardSpacing: 'comfortable', pictureHeight: 'short' };
    const short = switcher.previewBatch(1024, 768);
    expect(short).toBeGreaterThan(tall);
    switcher.state.preferences = { ...switcher.state.preferences, cardPicture: 'none' };
    expect(switcher.previewBatch(1024, 768)).toBeGreaterThan(short);
  });
});

describe('Settings -> Cards: what a card shows', () => {
  const OLD = Date.now() - 3 * 86400e3;
  it('the site\'s name: always (tags or not, in a list too), never (nor under a missing picture), or when there is room', async () => {
    const tabs = () => [TABS()[0], { ...TABS()[1], lastAccessed: OLD }, TABS()[2]];
    await boot({ tabs: tabs(), preferences: { showHost: 'always', cardSize: 'list' } });
    expect(byTestId('card-host', cardOf('Bravo')).textContent).toBe('bravo.example');
    expect(byTestId('card-host', cardOf('Alpha')).textContent).toBe('alpha.example');
    const switcher = await boot({ tabs: tabs(), preferences: { showHost: 'never' } });
    switcher.state.cardWidth = 400;
    switcher.redraw(() => true);
    expect(byTestId('card-host')).toBe(null);
    expect(byTestId('card-no-preview-subtitle', cardOf('Alpha')).textContent).toBe('');
  });

  it('site icons off: no icon before any card\'s title', async () => {
    await boot(mixed({ showFavicons: false }));
    expect(byTestId('card-favicon')).toBe(null);
    expect(byTestId('card-title', cardOf('Gone', 'closed'))).not.toBe(null);
    expect(byTestId('card-tile-favicon', cardOf('Alpha'))).not.toBe(null); // (a picture without a screenshot keeps its icon)
  });

  it('tags off: none on any card, whatever they would say; a tile says nothing about its tabs either', async () => {
    const tabs = [{ ...TABS()[0], pinned: true, lastAccessed: OLD }, ...MIXED().slice(1).map((x) => (x.title === 'W1' ? { ...x, audible: true } : x))];
    const changed = async () => { await mixed().beforeImport(); await chrome.storage.session.set({ changed: { 2: Date.now() } }); }; // (Bravo: not the current tab)
    await boot({ ...mixed({ showTags: false, showGroups: true }), tabs, beforeImport: changed });
    expect(byTestId('card-flags')).toBe(null);
    expect(byTestId('card-pinned')).toBe(null);
    await boot({ ...mixed({ showGroups: true }), tabs, beforeImport: changed });
    expect(byTestId('card-pinned', byTestId('card-flags', cardOf('Alpha')))).not.toBe(null);
    expect(byTestId('card-age', cardOf('Alpha'))).not.toBe(null);
    expect(byTestId('card-updated', cardOf('Bravo'))).not.toBe(null);
    expect(byTestId('card-group-sound', byTestId('card-flags', byTestId('card-group')))).not.toBe(null); // (how many of its tabs play sound)
  });

  it('a note\'s first line on its card (blank lines skipped), a closed page\'s too; off, none', async () => {
    const notes = { notes: { 'https://bravo.example/': { u: 'https://bravo.example/', n: '\n   \n  Ship it on Friday \nthen tell Ann', t: 1 }, 'https://w1.example/': { u: 'https://w1.example/', n: 'Shot', t: 1 }, [GONE]: { u: GONE, n: 'Read later', t: 1 } } };
    await boot({ ...mixed({ showGroups: false }), beforeImport: async () => { await mixed().beforeImport(); await chrome.storage.local.set(notes); await withPreviews([MIXED()[2]]); } });
    expect(byTestId('card-note-text', cardOf('Bravo')).textContent).toBe('Ship it on Friday');
    // Without a screenshot, in place of what the placeholder says (no room for both); on one, at its foot.
    expect(byTestId('card-note', cardOf('Bravo')).parentElement).toBe(byTestId('card-no-preview', cardOf('Bravo')));
    expect(byTestId('card-no-preview-label', cardOf('Bravo'))).toBe(null);
    expect(byTestId('card-capture', cardOf('Bravo'))).not.toBe(null);
    expect(byTestId('card-note', cardOf('W1')).parentElement).toBe(byTestId('card-thumb', cardOf('W1')));
    expect(byTestId('card-note-text', cardOf('Gone', 'closed')).textContent).toBe('Read later');
    expect(byTestId('card-note', cardOf('Alpha'))).toBe(null);
    await boot({ ...mixed({ showNotePreview: false }), beforeImport: async () => { await mixed().beforeImport(); await chrome.storage.local.set(notes); } });
    expect(byTestId('card-note')).toBe(null);
  });

  it('when each tab was last used, instead of "days ago"; nothing for a tab that doesn\'t say', async () => {
    const tabs = [TABS()[0], { ...TABS()[1], lastAccessed: Date.now() - 5 * 60e3 - 1000 }, { ...TABS()[2], lastAccessed: OLD }, { title: 'Delta', url: 'https://delta.example/', lastAccessed: 0 }];
    const switcher = await boot({ tabs, preferences: { showUsedTime: true } });
    expect(byTestId('card-used', cardOf('Bravo')).textContent).toBe(translate('agoMinute', { n: 5 }));
    expect(byTestId('card-used', cardOf('Charlie')).textContent).toBe(translate('agoDay', { n: 3 }));
    expect(byTestId('card-age')).toBe(null);
    expect(byTestId('card-used', cardOf('Delta'))).toBe(null);
    // A frame drawn ahead draws again when the time it shows has moved on (drawnSignature).
    const before = switcher.drawnSignature();
    tabByTitle(switcher, 'Bravo').lastAccessed -= 3600e3;
    expect(switcher.drawnSignature()).not.toBe(before);
    await boot({ tabs, preferences: { showUsedTime: false } });
    expect(byTestId('card-used')).toBe(null);
    expect(byTestId('card-age', cardOf('Charlie'))).not.toBe(null);
  });

  it('a grouped tab\'s card edged in its group\'s colour; not in that group\'s own view; off, none', async () => {
    await boot(mixed({ showGroups: false }));
    expect(cardOf('W1').classList.contains('group-edge')).toBe(true);
    expect(cardOf('W1').dataset.groupColor).toBe('blue');
    expect(cardOf('Alpha').classList.contains('group-edge')).toBe(false);
    const switcher = await boot(mixed({ showGroups: true }));
    switcher.enterGroup(GROUP);
    await waitFor(() => cardOf('W1'));
    expect(cardOf('W1').classList.contains('group-edge')).toBe(false);
    await boot(mixed({ showGroups: false, showGroupEdge: false }));
    expect(cardOf('W1').classList.contains('group-edge')).toBe(false);
    expect('groupColor' in cardOf('W1').dataset).toBe(false);
  });

  it('sleeping tabs not dimmed: html.asleep-undimmed; "Asleep" still on the picture, and a moon in a row', async () => {
    await chrome.storage.session.set({ slept: [2] });
    const tabs = [TABS()[0], { ...TABS()[1], discarded: true }, TABS()[2]];
    await boot({ tabs, preferences: { dimAsleep: false } });
    expect(pageClasses().contains('asleep-undimmed')).toBe(true);
    expect(cardOf('Bravo').classList.contains('asleep')).toBe(true);
    expect(byTestId('card-no-preview-label', cardOf('Bravo')).textContent).toBe(translate('sleeping'));
    await boot({ tabs, preferences: { dimAsleep: false, cardSize: 'list' } });
    expect(byTestId('card-asleep', byTestId('card-head', cardOf('Bravo'))).title).toBe(translate('sleeping'));
    expect(byTestId('card-asleep', cardOf('Alpha'))).toBe(null);
    await boot({ tabs, preferences: { cardSize: 'list' } });
    expect(pageClasses().contains('asleep-undimmed')).toBe(false);
    expect(byTestId('card-asleep')).toBe(null); // (dimmed: its look says it)
  });

  it('every new switch shows its stored value, saves, and draws the cards again with it', async () => {
    const switcher = await boot({ tabs: TABS() });
    await openSettings();
    const want = { 'show-favicons': ['showFavicons', true], 'show-tags': ['showTags', true], 'show-note-preview': ['showNotePreview', true], 'show-used-time': ['showUsedTime', false], 'show-group-edge': ['showGroupEdge', true], 'dim-asleep': ['dimAsleep', true] };
    for (const [id, [name, on]] of Object.entries(want)) {
      const box = byTestId('settings-' + id);
      expect(box.checked, id).toBe(on);
      const before = cardOf('Bravo');
      box.click();
      await vi.waitFor(async () => expect((await stored())[name], id).toBe(!on));
      await waitFor(() => cardOf('Bravo') !== before);
      expect(switcher.preference(name)).toBe(!on);
    }
    expect(byTestId('card-favicon')).toBe(null);
    expect(pageClasses().contains('asleep-undimmed')).toBe(true);
  });
});

describe('Settings -> Cards -> Card style', () => {
  it('Rich by default; Plain sets the picture, the buttons and the tags at once, and those controls follow', async () => {
    const switcher = await boot({ tabs: TABS() });
    await openSettings();
    expect(byTestId('settings-card-style').value).toBe('rich');
    expect(byTestId('settings-card-style-custom').disabled).toBe(true); // (said, not chosen)
    byTestId('select-settings-card-style').click();
    expect(menuLabels()).toEqual(['rich', 'simple', 'plain', 'custom'].map((style) => translate('settingsCardStyleName', { style })));
    menuItem(translate('settingsCardStyleName', { style: 'plain' })).click();
    await vi.waitFor(async () => expect(await stored()).toMatchObject({ cardPicture: 'none', cardButtons: 'none', showTags: false }));
    await waitFor(() => !byTestId('card-thumb'));
    expect(buttonsOf(cardOf('Bravo'))).toBe(0);
    expect([byTestId('settings-card-picture').value, byTestId('settings-card-buttons').value, byTestId('settings-show-tags').checked]).toEqual(['none', 'none', false]);
    expect(byTestId('select-label', byTestId('select-settings-card-buttons')).textContent).toBe(translate('settingsCardButtonsName', { buttons: 'none' }));
    expect(switcher.preference('showTags')).toBe(false);
  });

  it('any other mix is Custom; Simple: the site\'s icon and only ×', async () => {
    await boot({ tabs: TABS(), preferences: { cardPicture: 'none', cardButtons: 'none', showTags: false } });
    await openSettings();
    expect(byTestId('settings-card-style').value).toBe('plain');
    choose('card-buttons', 'hover');
    await waitFor(() => byTestId('settings-card-style').value === 'custom');
    expect(byTestId('select-label', byTestId('select-settings-card-style')).textContent).toBe(translate('settingsCardStyleName', { style: 'custom' }));
    choose('card-style', 'simple');
    await vi.waitFor(async () => expect(await stored()).toMatchObject({ cardPicture: 'icon', cardButtons: 'close', showTags: true }));
    await waitFor(() => byTestId('card-icon-only', cardOf('Bravo')));
    expect(byTestId('card-close', cardOf('Bravo'))).not.toBe(null);
    expect(byTestId('card-star-button', cardOf('Bravo'))).toBe(null);
    expect(byTestId('settings-show-tags').checked).toBe(true);
    byTestId('settings-show-tags').click(); // (a switch of the style too)
    await waitFor(() => byTestId('settings-card-style').value === 'custom');
  });

  it('every choice saves, applies at once, and is kept in a backup (cleanPreferences)', async () => {
    await boot({ tabs: TABS() });
    await openSettings();
    for (const [testid, name, value, pageClass] of [['card-buttons', 'cardButtons', 'always', 'buttons-always'], ['picture-height', 'pictureHeight', 'short', 'pictures-short'], ['card-spacing', 'cardSpacing', 'compact', 'spacing-compact'], ['show-host', 'showHost', 'never', null]]) {
      choose(testid, value);
      await vi.waitFor(async () => expect((await stored())[name], testid).toBe(value));
      if (pageClass) expect(pageClasses().contains(pageClass), pageClass).toBe(true);
    }
    const { validPreferences } = await import('../../utils/store.js');
    expect(validPreferences(await stored())).toMatchObject({ cardButtons: 'always', pictureHeight: 'short', cardSpacing: 'compact', showHost: 'never' });
  });
});
