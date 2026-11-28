// The menus' engine (switcher.js menu()): submenus (a click, the keys → / ← / Esc, mirrored right to left, resting the pointer
// on an item; items read later; beside their item and on screen), type-ahead, shortcut hints (a Mac's symbols too); and the
// first view of every card's menu (short, in groups, the families in submenus, nothing it had before gone), also for a card
// that shows no buttons. Against the real switcher page; elements by data-testid only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { key, tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, tabByTitle, entryByTitle, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { menuLabels, menuItem, openSubmenu, chooseMenu, openMenus, labelOf } from '../helpers/menus.js';
import { TABS, withWorkspaces } from '../helpers/workspaces.js';
import { translate } from '../../utils/translations.js';

const THREE = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }, { title: 'C', url: 'https://c.example/' }];
const focused = () => document.activeElement;
const anchorButton = (switcher) => { const anchor = switcher.makeElement('button', '', 'Anchor', 'test-anchor'); byTestId('app').append(anchor); return anchor; };
// A menu: One, More ▸ (Red, Green ▸ (Lime, Olive)), Two; and what each ran.
function sample() {
  const ran = [];
  const run = (name) => () => ran.push(name);
  const items = [
    { icon: 'star', label: 'One', run: run('one') },
    { icon: 'more', label: 'More', submenu: () => [
      { label: 'Red', run: run('red') },
      { label: 'Green', submenu: () => [{ label: 'Lime', run: run('lime') }, { label: 'Olive', run: run('olive') }] },
    ] },
    null,
    { icon: 'close', label: 'Two', run: run('two'), danger: true },
  ];
  return { items, ran };
}
// A menu's items, then lines: never first, last, or two together.
function wellFormed(panel) {
  const parts = [...panel.children].map((child) => child.dataset.testid);
  expect(parts[0]).toBe('menu-item');
  expect(parts.at(-1)).toBe('menu-item');
  expect(parts.join(' ')).not.toContain('menu-separator menu-separator');
}

let clipboard;
beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
});

describe('submenus', () => {
  it('an item with one shows a chevron and says it has a menu; a click opens it beside it, its first item focused', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    const more = menuItem('More');
    expect(byTestId('menu-item-chevron', more).querySelector('svg')).toBeTruthy();
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.textContent).toBe('More'); // (the chevron adds no text)
    more.click();
    const submenu = byTestId('submenu');
    expect(submenu.getAttribute('role')).toBe('menu');
    expect(submenu.getAttribute('aria-label')).toBe('More');
    expect(submenu.classList.contains('menu')).toBe(true);
    expect(submenu.parentElement).toBe(byTestId('app')); // (beside the menu, not inside it: it would be clipped)
    expect(menuLabels()).toEqual(['Red', 'Green']);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(focused()).toBe(menuItem('Red'));
    more.click(); // again: it stays, the focus in it
    expect(allByTestId('submenu')).toHaveLength(1);
    expect(focused()).toBe(menuItem('Red'));
  });

  it('choosing an item in it runs it and closes them all; the focus goes back to what opened the menu', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items, ran } = sample();
    const anchor = anchorButton(switcher);
    switcher.menu(anchor, items);
    await chooseMenu('More', 'Green', 'Olive');
    await tick();
    expect(ran).toEqual(['olive']);
    expect(openMenus()).toEqual([]);
    expect(focused()).toBe(anchor);
  });

  it('→ opens it (its first item focused), ← goes back to its item; Esc one level at a time, then out; the switcher stays', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    const anchor = anchorButton(switcher);
    switcher.menu(anchor, items);
    key('ArrowRight'); // on One: no submenu, nothing
    expect(byTestId('submenu')).toBe(null);
    key('ArrowDown');
    expect(focused()).toBe(menuItem('More'));
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    expect(focused()).toBe(menuItem('Red'));
    key('ArrowDown');
    key('ArrowRight');
    expect(menuLabels()).toEqual(['Lime', 'Olive']);
    expect(focused()).toBe(menuItem('Lime'));
    key('ArrowLeft');
    expect(openMenus()).toHaveLength(2);
    expect(focused()).toBe(menuItem('Green'));
    expect(menuItem('Green').getAttribute('aria-expanded')).toBe('false');
    key('ArrowRight');
    key('Escape');
    expect(focused()).toBe(menuItem('Green'));
    key('Escape');
    expect(focused()).toBe(menuItem('More'));
    expect(openMenus()).toHaveLength(1);
    key('ArrowLeft'); // in the menu itself: nowhere to go back to
    expect(openMenus()).toHaveLength(1);
    key('Escape');
    expect(openMenus()).toEqual([]);
    expect(focused()).toBe(anchor);
    expect(switcher.state.done).toBe(false);
  });

  it('right to left the arrows are mirrored: ← opens, → goes back', async () => {
    const switcher = await boot({ tabs: THREE, preferences: { lang: 'he' } });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    key('ArrowDown');
    key('ArrowRight');
    expect(byTestId('submenu')).toBe(null);
    key('ArrowLeft');
    expect(focused()).toBe(menuItem('Red'));
    key('ArrowRight');
    expect(byTestId('submenu')).toBe(null);
    expect(focused()).toBe(menuItem('More'));
  });

  it('resting the pointer on its item opens it a moment later, the focus staying; on another item it closes; passing over opens nothing', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    const hover = (item) => item.dispatchEvent(new MouseEvent('mouseenter'));
    const leave = (item) => item.dispatchEvent(new MouseEvent('mouseleave'));
    hover(menuItem('More'));
    await tick(switcher.SUBMENU_DELAY_MILLISECONDS / 3);
    leave(menuItem('More'));
    await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
    expect(byTestId('submenu')).toBe(null); // (only passing over it)
    hover(menuItem('More'));
    await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
    expect(menuLabels()).toEqual(['Red', 'Green']);
    expect(focused()).toBe(menuItem('One')); // (the keyboard's place is kept)
    leave(menuItem('More'));
    hover(menuItem('Red')); // (into the submenu: it stays)
    await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
    expect(byTestId('submenu')).not.toBe(null);
    hover(menuItem('Two')); // (with a submenu open, another item waits longer: the pointer may only be on its way)
    await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
    expect(byTestId('submenu')).not.toBe(null);
    await tick(switcher.SUBMENU_SWITCH_MILLISECONDS - switcher.SUBMENU_DELAY_MILLISECONDS);
    expect(byTestId('submenu')).toBe(null);
  });

  // The pointer, heading for an open submenu, crosses other items: it stays open while the pointer keeps going there.
  describe('on its way to an open submenu', () => {
    // A menu: Move ▸ (its submenu open, beside the menu at x 300–540, y 40–200), Copy ▸, Plain; the pointer moved over it.
    async function aiming() {
      const switcher = await boot({ tabs: THREE });
      switcher.menu(anchorButton(switcher), [
        { label: 'Move', submenu: () => [{ label: 'Window', run() {} }, { label: 'Start', run() {} }] },
        { label: 'Copy', submenu: () => [{ label: 'Link', run() {} }] },
        { label: 'Plain', run() {} },
      ]);
      const submenu = await openSubmenu('Move');
      submenu.getBoundingClientRect = () => ({ left: 300, right: 540, top: 40, bottom: 200, width: 240, height: 160 });
      const move = (item, x, y) => item.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
      const enter = (item) => item.dispatchEvent(new MouseEvent('mouseenter'));
      return { switcher, move, enter, open: () => byTestId('submenu') && byTestId('submenu').getAttribute('aria-label') };
    }

    it('crossing another submenu’s item diagonally towards it: it stays; once the pointer rests there, that item’s opens', async () => {
      const { switcher, move, enter, open } = await aiming();
      move(menuItem('Move'), 200, 50);
      enter(menuItem('Copy'));
      move(menuItem('Copy'), 240, 80); // (down and towards the submenu)
      await tick(switcher.SUBMENU_SWITCH_MILLISECONDS + 30);
      expect(open()).toBe('Move');
      move(menuItem('Copy'), 270, 95); // (still going there)
      await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
      expect(open()).toBe('Move');
      await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30); // (it rests on Copy)
      expect(open()).toBe('Copy');
    });

    it('…an item without one too: the open one stays while the pointer heads there, and closes once it rests', async () => {
      const { switcher, move, enter, open } = await aiming();
      move(menuItem('Move'), 200, 50);
      enter(menuItem('Plain'));
      move(menuItem('Plain'), 230, 100);
      await tick(switcher.SUBMENU_SWITCH_MILLISECONDS + 30);
      expect(open()).toBe('Move');
      await tick(switcher.SUBMENU_DELAY_MILLISECONDS + 30);
      expect(open()).toBe(null);
    });

    it('straight down, or away from it: the item reached has its way after the longer wait', async () => {
      const { switcher, move, enter, open } = await aiming();
      move(menuItem('Move'), 200, 50);
      enter(menuItem('Copy'));
      move(menuItem('Copy'), 200, 90); // (straight down: the next item is meant)
      await tick(switcher.SUBMENU_SWITCH_MILLISECONDS + 30);
      expect(open()).toBe('Copy');
      const again = await aiming();
      again.move(menuItem('Move'), 200, 50);
      again.enter(menuItem('Copy'));
      again.move(menuItem('Copy'), 150, 90); // (away from it)
      await tick(again.switcher.SUBMENU_SWITCH_MILLISECONDS + 30);
      expect(again.open()).toBe('Copy');
    });

    it('aimingAt: inside the triangle from where the pointer was to the submenu’s near edge (a little longer), on either side', async () => {
      const switcher = await boot({ tabs: THREE });
      const submenu = { getBoundingClientRect: () => ({ left: 300, right: 540, top: 40, bottom: 200 }) };
      const from = { x: 200, y: 50 };
      expect(switcher.aimingAt(submenu, from, { x: 250, y: 60 })).toBe(true);
      expect(switcher.aimingAt(submenu, from, { x: 250, y: 140 })).toBe(true);
      expect(switcher.aimingAt(submenu, from, { x: 280, y: 15 })).toBe(true); // (above its top, within the slack)
      expect(switcher.aimingAt(submenu, from, { x: 280, y: 5 })).toBe(false); // (past it)
      expect(switcher.aimingAt(submenu, from, { x: 205, y: 120 })).toBe(false); // (down, hardly towards it)
      expect(switcher.aimingAt(submenu, from, { x: 190, y: 60 })).toBe(false);
      expect(switcher.aimingAt(submenu, from, from)).toBe(false); // (resting)
      expect(switcher.aimingAt(submenu, null, from)).toBe(false);
      // Right to left: the submenu on the menu's left.
      const left = { getBoundingClientRect: () => ({ left: 60, right: 300, top: 40, bottom: 200 }) };
      expect(switcher.aimingAt(left, { x: 400, y: 50 }, { x: 350, y: 70 })).toBe(true);
      expect(switcher.aimingAt(left, { x: 400, y: 50 }, { x: 450, y: 70 })).toBe(false);
      expect(switcher.aimingAt(left, { x: 200, y: 50 }, { x: 210, y: 60 })).toBe(false); // (over it already)
    });
  });

  it('a press outside closes them all; inside a submenu it doesn’t; closePops closes them all', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    await openSubmenu('More');
    await openSubmenu('Green');
    await tick(5); // (the outside-press listener is armed)
    menuItem('Lime').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(openMenus()).toHaveLength(3);
    byTestId('scroller').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(openMenus()).toEqual([]);
    switcher.menu(anchorButton(switcher), items);
    await openSubmenu('More');
    switcher.closePops();
    expect(openMenus()).toEqual([]);
  });

  it('Tab stays in the innermost one (the top layer)', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    const submenu = await openSubmenu('More');
    expect(switcher.focusLayer()).toBe(submenu);
    key('Tab', { shiftKey: true }); // from Red: around to Green
    expect(focused()).toBe(menuItem('Green'));
    key('Tab');
    expect(focused()).toBe(menuItem('Red'));
  });

  it('items read first (a promise) show once read, unless another submenu or none was asked for meanwhile', async () => {
    const switcher = await boot({ tabs: THREE });
    let resolve;
    const later = new Promise((done) => { resolve = done; });
    const items = [{ label: 'Slow', submenu: () => later }, { label: 'Quick', submenu: () => [{ label: 'Now', run() {} }] }, { label: 'Plain', run() {} }];
    switcher.menu(anchorButton(switcher), items);
    menuItem('Slow').click();
    expect(byTestId('submenu')).toBe(null);
    resolve([{ label: 'Read', run() {} }]);
    await waitFor(() => byTestId('submenu'));
    expect(menuLabels()).toEqual(['Read']);
    // Asked for, then another one: only that one shows.
    let resolveAgain;
    const again = new Promise((done) => { resolveAgain = done; });
    items[0].submenu = () => again;
    switcher.menu(anchorButton(switcher), items);
    menuItem('Slow').click();
    menuItem('Quick').click();
    resolveAgain([{ label: 'Late', run() {} }]);
    await tick(5);
    expect(menuLabels()).toEqual(['Now']);
    // Asked for, then the menu closed: nothing shows.
    let resolveLast;
    items[0].submenu = () => new Promise((done) => { resolveLast = done; });
    switcher.menu(anchorButton(switcher), items);
    menuItem('Slow').click();
    switcher.closePops();
    resolveLast([{ label: 'Gone', run() {} }]);
    await tick(5);
    expect(openMenus()).toEqual([]);
  });

  it('one with nothing in it doesn’t open; one that fails says what failed; a disabled one does nothing', async () => {
    const switcher = await boot({ tabs: THREE });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    switcher.menu(anchorButton(switcher), [
      { label: 'Empty', submenu: () => [null] },
      { label: 'Broken', error: 'Could not read the windows.', submenu: async () => { throw new Error('no'); } },
      { label: 'Off', disabled: true, submenu: () => [{ label: 'Hidden', run() {} }] },
    ]);
    menuItem('Empty').click();
    expect(byTestId('submenu')).toBe(null);
    expect(menuItem('Empty').getAttribute('aria-expanded')).toBe('false');
    menuItem('Off').click();
    expect(byTestId('submenu')).toBe(null);
    menuItem('Broken').click();
    await waitFor(() => toastText() === 'Could not read the windows.');
    expect(byTestId('submenu')).toBe(null);
  });

  it('placeSubmenu: beside its menu after it, its first item level with its own; on the other side when there is no room; on screen', async () => {
    const switcher = await boot({ tabs: THREE });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    const submenu = await openSubmenu('More');
    const opener = menuItem('More'), panel = byTestId('menu');
    const rect = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });
    submenu.getBoundingClientRect = rect(0, 0, 240, 100);
    panel.getBoundingClientRect = rect(100, 50, 240, 300);
    opener.getBoundingClientRect = rect(107, 90, 226, 34);
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.left).toBe(100 + 240 - 2 + 'px'); // (overlapping its menu's edge a little)
    expect(submenu.style.top).toBe(90 - switcher.MENU_INSET + 'px');
    panel.getBoundingClientRect = rect(innerWidth - 300, 50, 240, 300); // (no room on the right)
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.left).toBe(innerWidth - 300 - 240 + 2 + 'px');
    opener.getBoundingClientRect = rect(innerWidth - 293, innerHeight - 40, 226, 34); // (near the bottom: moved up)
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.top).toBe(innerHeight - 8 - 100 + 'px');
    // (Chrome: as tall as drawn, fractions too; offsetHeight rounded 352.03 down, and its bottom ran 0.03 px past the margin)
    submenu.getBoundingClientRect = rect(0, 0, 240, 100.4);
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.top).toBe(innerHeight - 8 - 100.4 + 'px');
    submenu.getBoundingClientRect = rect(0, 0, innerWidth, 100); // (fits nowhere: on screen anyway)
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.left).toBe('8px');
  });

  it('right to left it goes on the left of its menu first', async () => {
    const switcher = await boot({ tabs: THREE, preferences: { lang: 'ar' } });
    const { items } = sample();
    switcher.menu(anchorButton(switcher), items);
    const submenu = await openSubmenu('More');
    const opener = menuItem('More'), panel = byTestId('menu');
    submenu.getBoundingClientRect = () => ({ left: 0, right: 240, top: 0, bottom: 100, width: 240, height: 100 });
    panel.getBoundingClientRect = () => ({ left: 500, right: 740, top: 50, bottom: 350, width: 240, height: 300 });
    opener.getBoundingClientRect = () => ({ left: 507, right: 733, top: 90, bottom: 124, width: 226, height: 34 });
    switcher.placeSubmenu(submenu, opener);
    expect(submenu.style.left).toBe(500 - 240 + 2 + 'px');
  });
});

describe('type-ahead', () => {
  const items = () => ['Archive', 'Bookmark…', 'Close', 'Copy', 'Öffnen', '🛒 Shop', 'Close group'].map((label) => ({ label, run() {} }));

  it('a letter goes to the next item starting with it (around the end), again to the one after; Shift too', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.menu(anchorButton(switcher), items());
    expect(key('c').defaultPrevented).toBe(true);
    expect(labelOf(focused())).toBe('Close');
    await tick(switcher.TYPE_AHEAD_MILLISECONDS + 20);
    key('c');
    expect(labelOf(focused())).toBe('Copy');
    key('c'); // (the same letter again, quickly: the next one with it)
    expect(labelOf(focused())).toBe('Close group');
    key('c');
    expect(labelOf(focused())).toBe('Close');
    await tick(switcher.TYPE_AHEAD_MILLISECONDS + 20);
    key('B', { shiftKey: true });
    expect(labelOf(focused())).toBe('Bookmark…');
  });

  it('letters typed quickly are a word (a space in it too); after a pause a new word starts', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.menu(anchorButton(switcher), items());
    key('c'); key('l'); key('o'); key('s'); key('e'); key(' '); key('g');
    expect(labelOf(focused())).toBe('Close group');
    await tick(switcher.TYPE_AHEAD_MILLISECONDS + 20);
    key('a');
    expect(labelOf(focused())).toBe('Archive');
  });

  it('an arrow key (or Home, End) ends the word: the next letter starts a new one, and Space presses again', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.menu(anchorButton(switcher), [...items(), { label: 'Open', run() {} }]);
    key('c'); key('o');
    expect(labelOf(focused())).toBe('Copy');
    key('ArrowUp');
    expect(labelOf(focused())).toBe('Close');
    key('o'); // (a word of its own: not "coo")
    expect(labelOf(focused())).toBe('Öffnen');
    key('End');
    key('a');
    expect(labelOf(focused())).toBe('Archive');
    key('ArrowDown');
    key('ArrowDown');
    expect(labelOf(focused())).toBe('Close');
    key('o');
    key('ArrowDown');
    expect(key(' ').defaultPrevented).toBe(false); // (the item's own press, not a space in a word)
  });

  it('ignores accents and what comes before the first letter (a workspace’s emoji)', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.menu(anchorButton(switcher), items());
    key('o');
    expect(labelOf(focused())).toBe('Öffnen');
    await tick(switcher.TYPE_AHEAD_MILLISECONDS + 20);
    key('s');
    expect(labelOf(focused())).toBe('🛒 Shop');
    expect(switcher.foldLabel('Άνοιγμα τώρα')).toBe('ανοιγμα τωρα');
  });

  it('no match: the focus stays; Space alone presses the item; with Ctrl, Alt or ⌘ a letter is not typed here', async () => {
    const switcher = await boot({ tabs: THREE });
    const run = vi.fn();
    switcher.menu(anchorButton(switcher), [{ label: 'Alpha', run }, { label: 'Beta', run() {} }]);
    key('z');
    expect(labelOf(focused())).toBe('Alpha');
    await tick(switcher.TYPE_AHEAD_MILLISECONDS + 20);
    expect(key(' ').defaultPrevented).toBe(false); // (the button's own press)
    expect(key('b', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(labelOf(focused())).toBe('Alpha');
    expect(byTestId('search').value).toBe(''); // (and not typed into the search box behind it)
  });

  it('a digit picks the item it belongs to (in a submenu too); without one it is a letter like the others', async () => {
    const switcher = await boot({ tabs: THREE });
    const picked = vi.fn();
    switcher.menu(anchorButton(switcher), [
      { label: '2024 plans', run() {} },
      { label: 'Workspaces', submenu: () => [{ dot: 'red', label: 'Shop', key: '1', run: picked }, { dot: 'blue', label: 'Docs', key: '2', run() {} }] },
    ]);
    key('2', { code: 'Digit2' });
    expect(labelOf(focused())).toBe('2024 plans');
    await openSubmenu('Workspaces');
    key('1', { code: 'Digit1' });
    await tick();
    expect(picked).toHaveBeenCalledOnce();
    expect(openMenus()).toEqual([]);
  });
});

describe('shortcut hints', () => {
  it('shown at the item’s end, said through aria-keyshortcuts (with its digit too), not part of its name', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.menu(anchorButton(switcher), [
      { icon: 'star', label: 'Star', hint: 'Alt+S', run() {} },
      { label: 'Close', hint: 'Delete', run() {} },
      { label: 'Tick', hint: 'Control+Space', run() {} },
      { label: 'Start', hint: 'Alt+Shift+Home', run() {} },
      { dot: 'red', label: 'Shop', key: '1', hint: 'Alt+Shift+1', run() {} },
    ]);
    expect(allByTestId('menu-item-hint').map((hint) => hint.textContent)).toEqual(['Alt+S', 'Del', 'Ctrl+Space', 'Alt+Shift+Home', 'Alt+Shift+1']);
    expect(allByTestId('menu-item').map((item) => item.getAttribute('aria-keyshortcuts'))).toEqual(['Alt+S', 'Delete', 'Control+Space', 'Alt+Shift+Home', '1 Alt+Shift+1']);
    for (const hint of allByTestId('menu-item-hint')) expect(hint.getAttribute('aria-hidden')).toBe('true');
    expect(menuLabels()).toEqual(['Star', 'Close', 'Tick', 'Start', 'Shop']);
  });

  it('on a Mac with its symbols (⌥, ⇧, ⌘, ⌘⌫), as the keys are taken there', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const switcher = await boot({ tabs: THREE });
      expect(switcher.IS_MAC).toBe(true);
      expect(['Alt+S', 'Delete', 'Control+Space', 'Alt+Shift+Home', 'Control+Enter', 'F2'].map(switcher.keyHint)).toEqual([
        { text: '⌥S', aria: 'Alt+S' }, { text: '⌘⌫', aria: 'Meta+Backspace' }, { text: '⌘Space', aria: 'Meta+Space' },
        { text: '⌥⇧Home', aria: 'Alt+Shift+Home' }, { text: '⌘Enter', aria: 'Meta+Enter' }, { text: 'F2', aria: 'F2' },
      ]);
    } finally { platform.mockRestore(); }
  });
});

describe('the cards’ menus: a short first view', () => {
  // (13 rows for a tab, one more for what only some have: Mute while it plays, its workspace's Keep / Remove)
  const shortAndTidy = (most = 13) => {
    expect(menuLabels().length).toBeLessThanOrEqual(most);
    wellFormed(byTestId('menu'));
  };

  it('a tab playing sound has Mute in its first view (not in More); its hints act on it (it is the selected card)', async () => {
    const switcher = await boot({ tabs: [...THREE, { title: 'Song', url: 'https://song.example/', audible: true }] });
    switcher.cardMenu(entryByTitle(switcher, 'Song'));
    shortAndTidy(14);
    expect(menuLabels().slice(7, 11)).toEqual([translate('actionSnooze'), translate('tabArchive'), translate('sleepThis'), translate('tabMute')]);
    expect(switcher.state.entries[switcher.state.selected].tab.title).toBe('Song');
    await openSubmenu(translate('actionMore'));
    expect(menuLabels()).not.toContain(translate('tabMute'));
  });

  it('with tabs ticked, Add to workspace shows no Alt+A (that adds the ticked ones)', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    expect(menuItem(translate('workspaceAddTo')).getAttribute('aria-keyshortcuts')).toBe('Alt+A');
    switcher.closePops();
    switcher.pick(entryByTitle(switcher, 'C'));
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    expect(menuItem(translate('workspaceAddTo')).hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(byTestId('menu-item-hint', menuItem(translate('workspaceAddTo')))).toBe(null);
  });

  it('in a workspace, its tab can be taken out of it, a tab that only joined kept in it, from the first view', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    switcher.cardMenu(switcher.state.entries.find((entry) => entry.tab && entry.tab.title === 'Shop PR'));
    shortAndTidy(14);
    const labels = menuLabels();
    expect(labels[labels.indexOf(translate('workspaceAddTo')) + 1]).toBe(translate('memberRemove', { name: '🛒 Shop' }));
    await openSubmenu(translate('workspaceAddTo'));
    expect(menuLabels()).toEqual(['🛒 Shop', 'Wrike', 'Docs', translate('workspaceNewWith', { count: 1 })]);
  });

  it('a group tile, a closed tab and a closed window: short, in groups', async () => {
    const switcher = await boot({ tabs: [...THREE, { title: 'W1', url: 'https://w1.example/', groupId: 7 }, { title: 'W2', url: 'https://w2.example/', groupId: 7 }], beforeImport: () => {
      chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 });
      chrome._data.closed = [
        { lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: 'https://gone.example/', title: 'Gone' } },
        { lastModified: Math.floor(Date.now() / 1000) - 90, window: { sessionId: 'w1', tabs: [{ url: 'https://one.example/', title: 'One' }, { url: 'https://two.example/', title: 'Two' }] } },
      ];
    } });
    const entries = [
      switcher.state.entries.find((entry) => entry.kind === 'group'),
      switcher.state.entries.find((entry) => entry.kind === 'closed' && entry.item.kind !== 'window'),
      switcher.state.entries.find((entry) => entry.kind === 'closed' && entry.item.kind === 'window'),
    ];
    expect(entries.every(Boolean)).toBe(true);
    for (const entry of entries) {
      switcher.cardMenu(entry);
      shortAndTidy();
      switcher.closePops();
    }
  });

  it('a workspace’s closed tab: short, in groups', async () => {
    const switcher = await boot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const member = switcher.state.entries.find((entry) => entry.kind === 'member');
    expect(member).toBeTruthy();
    switcher.cardMenu(member);
    shortAndTidy();
  });

  it('a snoozed tab: open it now, star it, copy it, cancel the snooze', async () => {
    const switcher = await boot({ tabs: THREE, beforeImport: () => chrome.storage.local.set({ snoozed: [{ id: 'z1', url: 'https://later.example/', title: 'Later', at: Date.now() + 3600e3, windowId: 1, pinned: false, t: Date.now() }] }) });
    const snoozed = () => switcher.state.entries.find((entry) => entry.kind === 'snoozed');
    switcher.cardMenu(snoozed());
    expect(menuLabels()).toEqual([translate('snoozedOpenNow'), translate('star'), translate('menuCopy'), translate('cancelSnooze')]);
    wellFormed(byTestId('menu'));
    expect(menuItem(translate('cancelSnooze')).classList.contains('danger')).toBe(true);
    await chooseMenu(translate('menuCopy'), translate('copyTitle'));
    await waitFor(() => clipboard.writeText.mock.calls.length);
    expect(clipboard.writeText).toHaveBeenCalledWith('Later');
    switcher.cardMenu(snoozed());
    menuItem(translate('snoozedOpenNow')).click();
    await waitFor(() => closedMessage());
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://later.example/', active: true }));
    expect((await chrome.storage.local.get('snoozed')).snoozed).toEqual([]);
  });

  it('…Cancel the snooze in its menu, as Del does', async () => {
    const switcher = await boot({ tabs: THREE, beforeImport: () => chrome.storage.local.set({ snoozed: [{ id: 'z1', url: 'https://later.example/', title: 'Later', at: Date.now() + 3600e3, windowId: 1, pinned: false, t: Date.now() }] }) });
    switcher.cardMenu(switcher.state.entries.find((entry) => entry.kind === 'snoozed'));
    expect(menuItem(translate('cancelSnooze')).getAttribute('aria-keyshortcuts')).toBe('Delete');
    menuItem(translate('cancelSnooze')).click();
    await waitFor(() => toastText() === translate('snoozeCancelled'));
    expect(switcher.state.snoozed).toEqual([]);
  });

  describe('a starred page that isn’t open', () => {
    const withStar = { tabs: THREE, beforeImport: () => chrome.storage.local.set({ stars: { 'https://s.example/': { u: 'https://s.example/', ti: 'Saved', t: Date.now() } } }) };
    const openStarMenu = async (switcher) => {
      byTestId('star-filter').click();
      await waitFor(() => cardOf('Saved', 'star'));
      switcher.cardMenu(switcher.state.entries.find((entry) => entry.kind === 'star'));
    };

    it('open it (here, behind, in a new window), copy it, unstar it; behind, Windowful tabs stays', async () => {
      const switcher = await boot(withStar);
      await openStarMenu(switcher);
      expect(menuLabels()).toEqual([translate('historyOpen'), translate('historyBehind'), translate('historyNewWindow'), translate('menuCopy'), translate('unstar')]);
      wellFormed(byTestId('menu'));
      menuItem(translate('historyBehind')).click();
      await waitFor(() => toastText() === translate('openedCount', { count: 1 }));
      expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://s.example/', active: false }));
      expect(switcher.state.done).toBe(false);
    });

    it('Unstar takes its star away (Alt+S does the same)', async () => {
      const switcher = await boot(withStar);
      await openStarMenu(switcher);
      expect(menuItem(translate('unstar')).getAttribute('aria-keyshortcuts')).toBe('Alt+S');
      menuItem(translate('unstar')).click();
      await waitFor(() => !switcher.isStarred('https://s.example/'));
    });

    it('Open: in this window, and Windowful tabs closes on it', async () => {
      const switcher = await boot(withStar);
      await openStarMenu(switcher);
      menuItem(translate('historyOpen')).click();
      await waitFor(() => closedMessage());
      expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://s.example/', windowId: 1, active: true });
      expect(switcher.state.done).toBe(true);
    });
  });
});

describe('a card that shows no buttons (Settings → Cards) has all they do in its menu', () => {
  // Its buttons gone, as with no buttons on cards: the tick box, star, ×, pin, snooze, archive, the note and ⋯.
  const plain = (card) => { card.querySelectorAll('button').forEach((button) => button.remove()); return card; };

  it('star, pin, note, snooze, archive and close in the first view; ticking and muting in More', async () => {
    const switcher = await boot({ tabs: THREE });
    plain(cardOf('B'));
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    for (const label of ['star', 'tabPin', 'noteAdd', 'actionSnooze', 'tabArchive', 'tabClose']) expect(menuItem(translate(label)), label).toBeTruthy();
    await openSubmenu(translate('actionMore'));
    for (const label of ['menuSelect', 'tabMute']) expect(menuItem(translate(label)), label).toBeTruthy();
  });

  it('its note opens at its title and is kept (nothing on the card painted as a note button)', async () => {
    const switcher = await boot({ tabs: THREE });
    const card = plain(cardOf('B'));
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    menuItem(translate('noteAdd')).click();
    const popover = byTestId('note-popover');
    expect(popover.anchor).toBe(byTestId('card-head', card));
    const box = byTestId('note-input', popover);
    box.value = 'call back';
    box.dispatchEvent(new Event('input'));
    popover.close();
    await waitFor(() => switcher.noteOf('https://b.example/') === 'call back');
    expect(byTestId('card-head', card).classList.contains('on')).toBe(false);
    expect(byTestId('card-head', card).dataset.note).toBe(undefined);
  });

  it('with its buttons, the note button opens it and shows the note after', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.cardMenu(entryByTitle(switcher, 'B'));
    menuItem(translate('noteAdd')).click();
    const box = byTestId('note-input');
    box.value = 'read';
    box.dispatchEvent(new Event('input'));
    byTestId('note-popover').close();
    await waitFor(() => byTestId('quick-note', cardOf('B')).classList.contains('on'));
    expect(byTestId('quick-note', cardOf('B')).dataset.note).toBe('read');
  });
});

describe('the ticked tabs’ More', () => {
  it('Snooze ▸ “Pick a time…” opens its card at More', async () => {
    const switcher = await boot({ tabs: THREE });
    switcher.pick(entryByTitle(switcher, 'B'));
    byTestId('actions-more').click();
    await chooseMenu(translate('actionSnooze'), translate('snoozePick'));
    await waitFor(() => byTestId('snooze-picker'));
    expect(openMenus()).toEqual([]);
    expect(tabByTitle(switcher, 'B')).toBeTruthy();
  });
});

describe('the menus’ items are keyed in the dictionaries', () => {
  it('the submenus’ own labels', () => {
    for (const key of ['menuCopy', 'copyTitle', 'menuCloseMany', 'moveToGroup', 'snoozedOpenNow']) expect(translate(key), key).not.toBe(key);
    expect(translate('copiedTitle', { count: 1 })).toBe('Copied the title');
    expect(translate('copiedTitle', { count: 3 })).toBe('Copied 3 titles');
  });

  it('labels that open a submenu say so with the chevron, not with “…”', () => {
    for (const key of ['actionSnooze', 'tabMoveTo', 'windowSort', 'workspaceAddTo', 'memberMoveTo', 'menuCopy', 'menuCloseMany', 'moveToGroup', 'actionMore']) expect(translate(key), key).not.toMatch(/…$/);
  });
});
