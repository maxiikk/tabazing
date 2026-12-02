// The workspaces' buttons with many of them (a row that scrolls, its wheel and faded edges, the one shown scrolled into view,
// "All workspaces ▾"), the next one and the one before (Alt+Shift+] / [), looking inside a closed one without opening it,
// and the one shown closing while the switcher is open (its view stays, a note says so).
import { describe, it, expect } from 'vitest';
import { key, waitFor, tick, scrollable } from '../helpers/switcher.js';
import { boot as quietBoot, closedMessage, toastText } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId, openCards, titleOf } from '../helpers/switcher-ui.js';
import { TABS, SHOP, WRIKE, DOCS, PR, BUILD, withWorkspaces, workspaceMessages, lastWorkspaceMessage, answering, realBackground } from '../helpers/workspaces.js';
import { menuLabels, menuItem, labelOf } from '../helpers/menus.js';
import { translate } from '../../utils/translations.js';
import { KEY } from '../../utils/constants.js';
import { getWorkspaces } from '../../utils/workspaces.js';

const shown = () => openCards().map(titleOf).sort();
const finished = () => !!closedMessage();
const chip = (name) => allByTestId('workspace-chip').find((x) => byTestId('workspace-chip-name', x).textContent === name);
const many = (count) => Array.from({ length: count }, (unused, i) => ({ id: 'w' + i, name: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'][i % 5] + ' ' + i, color: 'blue', key: i < 9 ? i + 1 : 0 }));

describe('every button within reach, however many there are', () => {
  it('All and + stay outside the row that scrolls; "All workspaces ▾" only once there are many', async () => {
    await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, many(14)) });
    const strip = byTestId('workspace-strip');
    expect([...byTestId('workspaces').children].map((x) => x.dataset.testid)).toEqual(['workspace-all', 'workspace-strip', 'workspace-list', 'workspace-new']);
    expect(allByTestId('workspace-chip', strip)).toHaveLength(14);
    expect(byTestId('workspace-list').hidden).toBe(true);
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: many(15), current: null, last: null } });
    await waitFor(() => allByTestId('workspace-chip').length === 15);
    expect(byTestId('workspace-list').hidden).toBe(false);
    expect(byTestId('workspace-list-label').textContent).toBe(translate('workspaceList'));
    expect(byTestId('workspace-list').title).toBe(translate('workspaceListTip'));
    expect(byTestId('workspace-list').getAttribute('aria-haspopup')).toBe('menu');
    expect(byTestId('workspace-strip')).toBe(strip); // (the same row: where it was scrolled to stays)
  });

  it('…its menu lists all of them (the one shown ticked, with the focus; their shortcuts), all tabs first; typing a name’s first letters goes to it; choosing one switches', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('w7', many(16)) });
    answering({ ok: true, name: 'Gamma 12', opened: 0, state: 'empty' });
    byTestId('workspace-list').click();
    expect(byTestId('menu').anchor).toBe(byTestId('workspace-list'));
    expect(menuLabels()).toEqual([translate('workspaceAll'), ...many(16).map((x) => x.name)]);
    expect(allByTestId('menu-item').filter((x) => x.getAttribute('aria-checked') === 'true').map(labelOf)).toEqual(['Gamma 7']);
    expect(document.activeElement).toBe(menuItem('Gamma 7'));
    expect(menuItem('Gamma 2').getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+3');
    expect(byTestId('menu-item-dot', menuItem('Gamma 2')).dataset.groupColor).toBe('blue');
    key('E');
    key('p');
    expect(document.activeElement).toBe(menuItem('Epsilon 9')); // (the first from it whose name starts so)
    key('Escape');
    byTestId('workspace-list').click();
    key('g');
    expect(document.activeElement).toBe(menuItem('Gamma 12')); // (one letter: the next one starting with it)
    menuItem('Gamma 12').click();
    await waitFor(() => switcher.state.workspace === 'w12');
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'w12', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow });
    byTestId('workspace-list').click();
    menuItem(translate('workspaceAll')).click();
    expect(switcher.state.workspace).toBe(null);
  });

  // The row as laid out (jsdom lays nothing out): 1000 px of buttons in 300 px, scrolling sideways on its own.
  const laidOut = (strip, { scrollWidth = 1000, clientWidth = 300 } = {}) => {
    let left = 0;
    strip.style.overflowX = 'auto';
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, get: () => scrollWidth });
    Object.defineProperty(strip, 'clientWidth', { configurable: true, get: () => clientWidth });
    Object.defineProperty(strip, 'scrollLeft', { configurable: true, get: () => left, set: (value) => { left = Math.max(-(scrollWidth - clientWidth), Math.min(scrollWidth - clientWidth, value)); } });
  };
  const wheel = (target, init) => { const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init }); target.dispatchEvent(event); return event; };
  const faded = (strip) => [strip.classList.contains('fade-start'), strip.classList.contains('fade-end')];

  it('the wheel scrolls the row sideways (down: toward its end) until an end, then the cards scroll; its edges fade while there is more that way', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, many(16)) });
    const strip = byTestId('workspace-strip');
    laidOut(strip);
    scrollable(byTestId('scroller'), { height: 2000 }); // (the cards under it, with more below)
    switcher.fadeStrip();
    expect(faded(strip)).toEqual([false, true]);
    expect(wheel(strip, { deltaY: 100 }).defaultPrevented).toBe(true);
    expect(strip.scrollLeft).toBe(100);
    strip.dispatchEvent(new Event('scroll'));
    expect(faded(strip)).toEqual([true, true]);
    expect(wheel(strip, { deltaY: 3, deltaMode: 1 }).defaultPrevented).toBe(true); // (lines)
    expect(strip.scrollLeft).toBe(220);
    strip.scrollLeft = 700; // (at its end)
    strip.dispatchEvent(new Event('scroll'));
    expect(faded(strip)).toEqual([true, false]);
    expect(wheel(strip, { deltaY: 100 }).defaultPrevented).toBe(false); // (the cards scroll now)
    expect(wheel(strip, { deltaY: -100 }).defaultPrevented).toBe(true);
    expect(strip.scrollLeft).toBe(600);
    expect(wheel(strip, { deltaY: 100, altKey: true }).defaultPrevented).toBe(false); // (Alt: the cards' steps)
    expect(wheel(strip, { deltaX: 50, deltaY: 10 }).defaultPrevented).toBe(false); // (sideways already: the row's own)
    laidOut(strip, { scrollWidth: 300 }); // (all of them fit: nothing to scroll, nothing faded)
    expect(wheel(strip, { deltaY: 100 }).defaultPrevented).toBe(false);
    switcher.fadeStrip();
    expect(faded(strip)).toEqual([false, false]);
  });

  it('…right to left, down scrolls toward its end too (leftward)', async () => {
    await quietBoot({ tabs: TABS(), preferences: { lang: 'he' }, beforeImport: withWorkspaces(null, many(16)) });
    const strip = byTestId('workspace-strip');
    laidOut(strip);
    expect(wheel(strip, { deltaY: 100 }).defaultPrevented).toBe(true);
    expect(strip.scrollLeft).toBe(-100);
    strip.dispatchEvent(new Event('scroll'));
    expect(faded(strip)).toEqual([true, true]);
  });

  it('the one shown is scrolled into view (with its ⋯), clear of the faded edge; a row scrolled by hand stays where it is', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces(null, many(16)) });
    const strip = byTestId('workspace-strip');
    laidOut(strip);
    strip.getBoundingClientRect = () => ({ left: 100, right: 400, top: 0, bottom: 30, width: 300, height: 30 });
    const at = (element, left, width) => { element.getBoundingClientRect = () => ({ left, right: left + width, top: 0, bottom: 30, width, height: 30 }); };
    switcher.state.workspace = 'w10';
    switcher.renderWorkspaces();
    at(chip('Alpha 10'), 900, 90);
    at(byTestId('workspace-more'), 990, 30);
    switcher.showShownWorkspace();
    expect(strip.scrollLeft).toBe(1020 - 400 + 28); // (its ⋯'s end, 28 px in)
    strip.scrollLeft = 0; // (scrolled by hand)
    switcher.showShownWorkspace();
    expect(strip.scrollLeft).toBe(0);
    switcher.state.workspace = 'w1'; // (another one shown, before the start of the row)
    switcher.renderWorkspaces();
    strip.scrollLeft = 500;
    at(chip('Beta 1'), 20, 90);
    at(byTestId('workspace-more'), 110, 30);
    switcher.showShownWorkspace();
    expect(strip.scrollLeft).toBe(500 + 20 - 100 - 28);
  });
});

describe('the next workspace, the one before (Alt+Shift+] / Alt+Shift+[)', () => {
  const next = () => key(']', { code: 'BracketRight', altKey: true, shiftKey: true });
  const before = () => key('[', { code: 'BracketLeft', altKey: true, shiftKey: true });

  it('along their buttons, round from the last to the first; from all tabs the first (or the last); as a press on its button', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces() });
    answering({ ok: true, name: 'Docs', opened: 0, state: 'empty' }); // (Docs: closed, nothing to open in this test)
    expect(next().defaultPrevented).toBe(true);
    expect(switcher.state.workspace).toBe('shop');
    expect(shown()).toEqual(['Shop PR', 'Shop build']);
    next();
    expect(switcher.state.workspace).toBe('wrike');
    next();
    await waitFor(() => switcher.state.workspace === 'docs');
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow }); // (closed: as a press, which opens its tabs)
    next();
    expect(switcher.state.workspace).toBe('shop'); // (round)
    before();
    await waitFor(() => switcher.state.workspace === 'docs');
    byTestId('workspace-all').click();
    before();
    await waitFor(() => workspaceMessages().filter((message) => message.id === 'docs').length === 3); // (from all tabs: the last)
    expect(finished()).toBe(false);
  });

  it('…with only the one shown, or none: says there is no other; Alt+A’s menu closes first', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', [SHOP]) });
    next();
    expect(toastText()).toBe(translate('workspaceStepNone'));
    expect(switcher.state.workspace).toBe('shop');
    const none = await quietBoot({ tabs: TABS() });
    none.select(0);
    key('a', { code: 'KeyA', altKey: true });
    expect(byTestId('menu')).not.toBe(null);
    before();
    expect(byTestId('menu')).toBe(null);
    expect(toastText()).toBe(translate('workspaceStepNone'));
  });
});

describe('looking inside a closed one, without opening it', () => {
  it('its menu has "Show its tabs (without opening them)": its view, its closed tabs as cards; the background hears nothing, so nothing opens or is left', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', undefined, 'wrike') });
    chip('Docs').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(menuLabels().slice(0, 3)).toEqual([translate('workspaceOpenAll', { count: 2 }), translate('workspaceOpenWindow'), translate('workspacePeek')]);
    menuItem(translate('workspacePeek')).click();
    expect(workspaceMessages()).toEqual([]);
    expect(switcher.state.workspace).toBe('docs');
    expect(chip('Docs').getAttribute('aria-pressed')).toBe('true');
    expect(openCards()).toEqual([]);
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Docs start', 'FAQ']);
    expect(byTestId('workspace-note').hidden).toBe(false);
    expect(byTestId('workspace-note-text').textContent).toBe(translate('workspacePeekNote', { name: 'Docs' }));
    expect(byTestId('workspace-note-open-label').textContent).toBe(translate('workspaceOpenAll', { count: 2 }));
    expect(byTestId('open-empty').hidden).toBe(true);
    // Read again meanwhile (the one in use is still Shop): it stays shown.
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: {} });
    await tick(80);
    expect(switcher.state.workspace).toBe('docs');
    // Its ⋯: open its tabs (switching to it), or in a new window; not "Show its tabs" again.
    byTestId('workspace-more').click();
    expect(menuLabels().slice(0, 2)).toEqual([translate('workspaceOpenAll', { count: 2 }), translate('workspaceOpenWindow')]);
    expect(menuLabels()).not.toContain(translate('workspacePeek'));
    key('Escape');
    // Alt+Shift+`: back to the one that was shown (Shop: in use all along).
    key('~', { code: 'Backquote', altKey: true, shiftKey: true });
    expect(switcher.state.workspace).toBe('shop');
    expect(byTestId('workspace-note').hidden).toBe(true);
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'shop', focus: false }]);
  });

  it('…choosing one of its tabs opens just that one, and that workspace is the one in use then (behind too)', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering({ ok: true, opened: 1, tabId: 50, tabIds: [50] });
    switcher.lookIntoWorkspace('docs');
    switcher.select(switcher.state.entries.findIndex((entry) => entry.kind === 'member' && entry.member.id === 'faq'));
    key('Enter', { ctrlKey: true }); // (behind: Windowful tabs stays)
    await waitFor(() => workspaceMessages().length === 1);
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'docs', memberIds: ['faq'], sourceTabId: switcher.CONTEXT.sourceTab, focus: false, use: true });
    await switcher.choose(switcher.state.entries.findIndex((entry) => entry.kind === 'member' && entry.member.id === 'start'));
    expect(lastWorkspaceMessage()).toEqual({ action: 'open-members', id: 'docs', memberIds: ['start'], sourceTabId: switcher.CONTEXT.sourceTab, focus: true, use: true });
    expect(finished()).toBe(true);
  });

  it('…its note’s button opens them all (switching to it); Esc leaves with nothing done', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    answering({ ok: true, name: 'Docs', opened: 2, tabId: 42, state: 'opened' });
    switcher.lookIntoWorkspace('docs');
    byTestId('workspace-note-open').click();
    await waitFor(() => finished());
    expect(workspaceMessages()).toEqual([{ action: 'switch', id: 'docs', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow }]);
    const other = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    const told = workspaceMessages().length;
    other.lookIntoWorkspace('docs');
    key('Escape');
    expect(closedMessage().reason).toBe('cancel');
    expect(workspaceMessages()).toHaveLength(told);
    expect((await getWorkspaces()).current).toBe('shop');
  });

  it('…the one in use closing meanwhile (none in use then) leaves it shown; another one in use (a page’s shortcut): that one shows', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    switcher.lookIntoWorkspace('docs');
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, DOCS], current: null, last: 'shop' } });
    await tick(80);
    expect(switcher.state.workspace).toBe('docs');
    expect(byTestId('workspace-note-text').textContent).toBe(translate('workspacePeekNote', { name: 'Docs' }));
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, DOCS], current: 'wrike', last: 'shop' } });
    await waitFor(() => switcher.state.workspace === 'wrike');
    expect(switcher.state.workspaceLook).toBe(null);
  });
});

describe('the one shown closing while the switcher is open', () => {
  it('its last tab closed (elsewhere): its view stays, its closed tabs, a note that it closed with a button that opens them again', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', undefined, 'docs') });
    // (its tabs closed, and the background has it in use no more: all tabs, Shop the one before)
    for (const x of switcher.state.tabs.filter((tab) => tab.url === PR || tab.url === BUILD)) await chrome.tabs.remove(x.id);
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, DOCS], current: null, last: 'shop' } });
    await waitFor(() => !byTestId('workspace-note').hidden);
    expect(switcher.state.workspace).toBe('shop');
    expect(allByTestId('card-member').map(titleOf)).toEqual(['Shop PR', 'Shop build', 'Board', 'Shop wiki']);
    expect(byTestId('workspace-note-text').textContent).toBe(translate('workspaceKeptNote', { name: '🛒 Shop' }));
    expect(switcher.elements.live.textContent).toBe(translate('workspaceKeptNote', { name: '🛒 Shop' })); // (screen readers hear it)
    expect(byTestId('workspace-note-open-label').textContent).toBe(translate('workspaceOpenAll', { count: 4 }));
    expect(chip('Shop').getAttribute('aria-pressed')).toBe('true');
    answering({ ok: true, name: 'Shop', opened: 4, tabId: 60, state: 'opened' });
    byTestId('workspace-note-open').click();
    await waitFor(() => finished());
    expect(lastWorkspaceMessage()).toEqual({ action: 'switch', id: 'shop', sourceTabId: switcher.CONTEXT.sourceTab, windowId: switcher.CONTEXT.sourceWindow });
  });

  it('…its tabs open again meanwhile (Ctrl+Z, or elsewhere): it is the one in use again, the one before it as before it closed; its view stays, the note goes', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop', undefined, 'docs') });
    await realBackground();
    for (const x of switcher.state.tabs.filter((tab) => tab.url === PR || tab.url === BUILD)) await chrome.tabs.remove(x.id);
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, DOCS], current: null, last: 'shop' } });
    await waitFor(() => !byTestId('workspace-note').hidden);
    expect(workspaceMessages()).toEqual([]); // (closed: nothing asked)
    await chrome.tabs.create({ windowId: switcher.CONTEXT.sourceWindow, url: PR });
    await switcher.reload();
    await waitFor(async () => (await getWorkspaces()).current === 'shop');
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: 'docs' });
    expect(workspaceMessages()).toEqual([{ action: 'use', id: 'shop', last: 'docs' }]);
    await waitFor(() => switcher.state.workspaceLook === null);
    expect(switcher.state.workspace).toBe('shop');
    expect(byTestId('workspace-note').hidden).toBe(true);
    expect(chip('Shop').getAttribute('aria-pressed')).toBe('true');
  });

  it('…not when all tabs were asked for here, nor when it was deleted', async () => {
    const switcher = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    byTestId('workspace-all').click();
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [SHOP, WRIKE, DOCS], current: null, last: 'shop' } });
    await tick(80);
    expect(switcher.state.workspace).toBe(null);
    expect(byTestId('workspace-note').hidden).toBe(true);
    expect(switcher.state.workspaceLook).toBe(null);
    const fresh = await quietBoot({ tabs: TABS(), beforeImport: withWorkspaces('shop') });
    await chrome.storage.local.set({ [KEY.WORKSPACES]: { list: [WRIKE, DOCS], current: null, last: null } }); // (deleted elsewhere)
    await waitFor(() => allByTestId('workspace-chip').length === 2);
    expect(fresh.state.workspaceLook).toBe(null);
    expect(fresh.state.workspace).toBe(null);
  });
});
