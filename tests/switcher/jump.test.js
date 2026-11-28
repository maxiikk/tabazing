// The jump letters (Alt+J, the palette, Alt+Shift+J on a page): a label of a letter or two on every card; typing it goes
// to that card at once.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { key, tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';

const tab = (title, more = {}) => ({ title, url: `https://${title.toLowerCase().replace(/\s+/g, '-')}.example/`, ...more });
const ABC = () => [tab('Alpha'), tab('Bravo'), tab('Charlie')];
const many = (count) => Array.from({ length: count }, (unused, i) => tab('Tab ' + (i + 1)));
const jumping = () => document.documentElement.classList.contains('jumping');
const labelOf = (title, kind) => byTestId('card-jump', cardOf(title, kind))?.textContent;
const alt = (letter) => key(letter, { code: 'Key' + letter.toUpperCase(), altKey: true });
const tabId = (switcher, title) => switcher.state.tabs.find((x) => x.title === title).id;
const missing = (title) => cardOf(title).classList.contains('jump-miss');

describe('the labels', () => {
  it('single letters from the home row while they last, then pairs; no label starts another one', async () => {
    const switcher = await boot({ tabs: ABC() });
    expect(switcher.jumpLabels(0)).toEqual([]);
    expect(switcher.jumpLabels(4)).toEqual(['a', 's', 'd', 'f']);
    expect(switcher.jumpLabels(26)).toEqual([...switcher.JUMP_LETTERS]);
    for (const count of [27, 60, 200, 500, 676]) {
      const labels = switcher.jumpLabels(count);
      expect(labels, String(count)).toHaveLength(count);
      expect(new Set(labels).size).toBe(count);
      expect(labels.some((label) => labels.some((other) => other !== label && other.startsWith(label))), String(count)).toBe(false);
      expect(labels.every((label) => label.length <= 2)).toBe(true);
    }
    expect(switcher.jumpLabels(27).filter((label) => label.length === 1)).toHaveLength(25); // as many single letters as fit
    expect(switcher.jumpLabels(700)).toHaveLength(676); // (26 × 26 at most: the cards past them get none)
  });

  it('every card gets one, the current tab last; a recently closed card too', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'c1', url: 'https://gone.example/', title: 'Gone' } }];
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    expect(jumping()).toBe(true);
    expect([labelOf('Bravo'), labelOf('Charlie'), labelOf('Gone', 'closed'), labelOf('Alpha')]).toEqual(['a', 's', 'd', 'f']);
    expect(byTestId('jump-hint-text').textContent).toBe(translate('jumpHint'));
    expect(byTestId('jump-hint').getAttribute('aria-hidden')).toBe('true'); // (the live region says it)
    expect(byTestId('live-status').textContent).toBe(translate('jumpHint'));
    expect(switcher.state.jump.labels.size).toBe(4);
  });

  it('the cards on screen get the short ones first, whatever their place', async () => {
    const switcher = await boot({ tabs: many(40) });
    const shown = new Set(['Tab 30', 'Tab 31']);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function bounds() {
      if (this === switcher.elements.scroller) return { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 };
      const title = this.matches && this.matches('[data-testid="card-tab"]') ? byTestId('card-title', this).textContent : '';
      return shown.has(title) ? { top: 100, bottom: 300, left: 0, right: 300, width: 300, height: 200 } : { top: 900, bottom: 1100, left: 0, right: 300, width: 300, height: 200 };
    });
    alt('j');
    expect([labelOf('Tab 30'), labelOf('Tab 31')]).toEqual(['a', 's']);
    expect(labelOf('Tab 2')).toBe('d');
  });

  it('while searching, only the cards that match', async () => {
    const switcher = await boot({ tabs: ABC() });
    const box = byTestId('search');
    box.focus();
    box.value = 'charl';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    switcher.flushSearch();
    alt('j');
    expect(labelOf('Charlie')).toBe('a');
    expect(labelOf('Bravo')).toBeUndefined();
    expect(missing('Bravo')).toBe(true);
    expect(byTestId('search-dropdown')).toBe(null); // (the cards, not the search's results)
  });

  it('nothing to label: says so, and nothing changes', async () => {
    const switcher = await boot({ tabs: ABC(), preferences: { showClosed: false } });
    switcher.state.entries = [];
    switcher.startJump();
    expect(switcher.state.jump).toBe(null);
    expect(jumping()).toBe(false);
    expect(toastText()).toBe(translate('jumpNone'));
  });
});

describe('typing them', () => {
  it('a letter goes to its card at once, as Enter would', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    key(labelOf('Charlie'));
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Charlie'), { active: true });
    expect(closedMessage().reason).toBe('switch');
    expect(jumping()).toBe(false);
  });

  it('two letters: the first fades the cards it doesn’t start; Backspace takes it back; the second goes there', async () => {
    const switcher = await boot({ tabs: many(30) });
    alt('j');
    const label = labelOf('Tab 28');
    expect(label).toHaveLength(2);
    key(label[0]);
    expect(switcher.state.jump.typed).toBe(label[0]);
    expect(missing('Tab 2')).toBe(true); // (a single letter: not this one)
    expect(missing('Tab 28')).toBe(false);
    expect(byTestId('card-jump-typed', cardOf('Tab 28')).textContent).toBe(label[0]);
    expect(byTestId('jump-hint-typed').textContent).toBe(label[0].toUpperCase());
    expect(byTestId('jump-hint-typed').hidden).toBe(false);
    key('Backspace');
    expect(switcher.state.jump.typed).toBe('');
    expect(missing('Tab 2')).toBe(false);
    expect(byTestId('jump-hint-typed').hidden).toBe(true);
    key(label[0]);
    key(label[1]);
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Tab 28'), { active: true });
  });

  it('a letter no label goes on with is ignored (the hint shakes); Shift and Alt on their own change nothing', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    key('z');
    expect(switcher.state.jump.typed).toBe('');
    expect(byTestId('jump-hint').classList.contains('nope')).toBe(true);
    key('Shift');
    key('Alt', { altKey: true });
    expect(jumping()).toBe(true);
    expect(closedMessage()).toBe(undefined);
  });

  it('the search box takes no letters meanwhile, upper case and Alt held count the same', async () => {
    const switcher = await boot({ tabs: many(30) });
    byTestId('search').focus();
    alt('j');
    const label = labelOf('Tab 29');
    const event = key(label[0].toUpperCase(), { code: 'Key' + label[0].toUpperCase(), shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(byTestId('search').value).toBe('');
    expect(switcher.state.jump.typed).toBe(label[0]);
    alt(label[1]); // (still holding Alt)
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Tab 29'), { active: true });
  });

  it('a keyboard in another alphabet types the letter at the key’s place', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    expect(switcher.jumpLetter({ key: 'ы', code: 'KeyS' })).toBe('s');
    expect(switcher.jumpLetter({ key: 'α', code: 'KeyA' })).toBe('a');
    expect(switcher.jumpLetter({ key: '1', code: 'Digit1' })).toBe('');
    expect(switcher.jumpLetter({ key: 's', code: 'KeyS', ctrlKey: true })).toBe('');
    key('ы', { code: 'KeyA' });
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Bravo'), { active: true });
  });

  it('a group’s tile opens its group (Windowful tabs stays)', async () => {
    const switcher = await boot({
      tabs: [tab('Alpha'), tab('Work one', { groupId: 7 }), tab('Work two', { groupId: 7 })],
      beforeImport: () => chrome._addGroup({ id: 7, title: 'Work', color: 'blue', windowId: 1 }),
    });
    alt('j');
    const tile = byTestId('card-group');
    key(byTestId('card-jump', tile).textContent);
    await waitFor(() => switcher.state.inGroup === 7);
    expect(switcher.state.done).toBe(false);
    expect(switcher.state.jump).toBe(null);
  });
});

describe('leaving them', () => {
  it('Esc, or Alt+J again, takes the letters away and nothing else (Windowful tabs stays)', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    key('Escape');
    expect(jumping()).toBe(false);
    expect(allByTestId('card-jump')).toEqual([]);
    expect(byTestId('jump-hint')).toBe(null);
    expect(switcher.state.done).toBe(false);
    alt('j');
    expect(jumping()).toBe(true);
    alt('j');
    expect(jumping()).toBe(false);
    expect(switcher.state.done).toBe(false);
  });

  it('any other key ends them, and does what it does: → moves the selection, Alt+3 chooses the third card', async () => {
    const switcher = await boot({ tabs: ABC(), context: { direction: 0 } });
    alt('j');
    key('ArrowRight');
    expect(jumping()).toBe(false);
    expect(switcher.state.selected).toBe(1);
    alt('j');
    key('3', { code: 'Digit3', altKey: true });
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Charlie'), { active: true });
  });

  it('a click, or anything opened over the cards (the palette, a dialog), ends them', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(jumping()).toBe(false);
    alt('j');
    key('k', { code: 'KeyK', ctrlKey: true });
    expect(switcher.state.palette).not.toBe(null);
    expect(jumping()).toBe(false);
    expect(allByTestId('card-jump')).toEqual([]);
  });

  it('they don’t start under a layer, nor twice', async () => {
    const switcher = await boot({ tabs: ABC() });
    key('k', { code: 'KeyK', ctrlKey: true });
    switcher.startJump();
    expect(switcher.state.jump).toBe(null);
    key('Escape');
    switcher.startJump();
    const first = switcher.state.jump;
    switcher.startJump();
    expect(switcher.state.jump).toBe(first);
    expect(allByTestId('jump-hint')).toHaveLength(1);
  });

  it('cards drawn again keep their letters; when other cards show (a tab closed meanwhile), they are given again', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    const bravo = labelOf('Bravo');
    switcher.redraw((entry) => entry.kind === 'tab'); // (a new preview: every card built again)
    expect(labelOf('Bravo')).toBe(bravo);
    switcher.forgetTab(tabId(switcher, 'Bravo'));
    expect(labelOf('Charlie')).toBe('a');
    expect(switcher.state.jump.labels.size).toBe(2);
  });
});

describe('ways in', () => {
  it('the palette’s "Jump to a tab by its letters"', async () => {
    const switcher = await boot({ tabs: ABC() });
    key('k', { code: 'KeyK', ctrlKey: true });
    const action = switcher.paletteActions().find((x) => x.id === 'jump');
    expect(action.title()).toBe(translate('paletteJump'));
    await switcher.runAction(action);
    expect(switcher.state.palette).toBe(null);
    expect(jumping()).toBe(true);
  });

  it('Alt+Shift+J on a page: the switcher opens with them (its launch says so), or an open one shows them', async () => {
    const switcher = await boot({ tabs: ABC(), context: { show: 'jump', direction: 0 } });
    expect(jumping()).toBe(true);
    expect(labelOf('Bravo')).toBe('a');
    key('Escape');
    const respond = vi.fn();
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'jump' }, { id: chrome.runtime.id }, respond);
    expect(respond).toHaveBeenCalledWith({ ok: true });
    expect(jumping()).toBe(true);
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 1, hold: false }, { id: chrome.runtime.id }, vi.fn()); // (another shortcut: they end)
    expect(jumping()).toBe(false);
    await tick(10);
  });

  it('Alt+Shift+J while it was still opening (READY’s answer): the letters once it has, Alt no longer held', async () => {
    const switcher = await boot({
      tabs: ABC(), context: { hold: true, direction: 1 },
      beforeImport: () => chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.READY ? { extra: 0, show: 'jump' } : undefined)),
    });
    await waitFor(() => jumping());
    expect(switcher.state.holding).toBe(false);
    expect(labelOf('Bravo')).toBe('a');
    key(labelOf('Charlie'));
    await waitFor(() => closedMessage());
    expect(chrome.tabs.update).toHaveBeenCalledWith(tabId(switcher, 'Charlie'), { active: true });
  });

  it('every way in goes through showAtLaunch: the palette left, Alt no longer held, the letters started again', async () => {
    const switcher = await boot({ tabs: many(30) });
    expect(Object.keys(switcher.SHOWN_AT_LAUNCH)).toContain('jump');
    key('k', { code: 'KeyK', ctrlKey: true });
    switcher.state.holding = true;
    switcher.showAtLaunch('jump');
    expect(switcher.state.palette).toBe(null);
    expect(switcher.state.holding).toBe(false);
    expect(jumping()).toBe(true);
    key(labelOf('Tab 28')[0]); // (the first of two letters)
    expect(switcher.state.jump.typed).toHaveLength(1);
    chrome.runtime.onMessage._emit({ type: MESSAGE.CYCLE, direction: 0, hold: false, show: 'jump' }, { id: chrome.runtime.id }, vi.fn()); // (asked again)
    expect(jumping()).toBe(true);
    expect(switcher.state.jump.typed).toBe('');
    expect(allByTestId('jump-hint')).toHaveLength(1);
    expect(closedMessage()).toBe(undefined);
  });

  it('the first-run tour waits rather than cover them', async () => {
    const switcher = await boot({ tabs: ABC() });
    alt('j');
    let ran = false;
    switcher.whenTapMode(() => { ran = true; });
    await tick(400);
    expect(ran).toBe(false);
  });

  it('listed among the keys: Alt+J, and Alt+Shift+J on pages', async () => {
    const switcher = await boot({ tabs: ABC() });
    const groups = Object.fromEntries(switcher.shortcutGroups().map(([id, , rows]) => [id, rows]));
    expect(groups.action).toContainEqual([['Alt+J'], translate('keyJumpLetters')]);
    expect(groups.page).toContainEqual([['Alt+Shift+J'], translate('keyPageJump')]);
  });

  it('look: a big badge in the accent colour, read left to right, smaller in small cards, at the row’s start in a list', () => {
    const css = readFileSync('styles/switcher.css', 'utf8');
    expect(css).toMatch(/\.jump-label \{[^}]*position: absolute;[^}]*inset-inline-start: 50%;[^}]*translate: calc\(-50% \* var\(--direction-sign\)\) -50%/);
    expect(css).toMatch(/\.jump-label \{[^}]*background: var\(--md-primary\);[^}]*unicode-bidi: isolate;/);
    expect(css).not.toMatch(/\.jump-label \{[^}]*direction: ltr/); // (its place follows the page's direction: inset-inline-start)
    expect(css).toMatch(/\.grid\.small \.jump-label \{/);
    expect(css).toMatch(/\.grid\.list \.jump-label \{[^}]*inset-inline-start: 4px;/);
    expect(css).toMatch(/html\.jumping #scroller \.card \.thumb \{ opacity: \.45; \}/);
  });
});
