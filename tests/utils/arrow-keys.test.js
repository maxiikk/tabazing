import { describe, it, expect, vi, afterEach } from 'vitest';

const { rovingFocus, arrowRows, handles, refresh, isRtl } = globalThis.__tabazingArrowKeys;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const press = (target, key, init = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const testid = (testId, root = document) => root.querySelector(`[data-testid="${testId}"]`);
const all = (testId, root = document) => [...root.querySelectorAll(`[data-testid="${testId}"]`)];
function make(tag, testId, attributes = {}, ...children) {
  const element = document.createElement(tag);
  element.dataset.testid = testId;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}
const chips = (count, testId = 'chip') => Array.from({ length: count }, (_, i) => make('button', testId, { type: 'button', 'data-key': 'k' + i }, 'Chip ' + i));
function group(count, options = {}, testId = 'chip') {
  const container = make('div', 'group', { role: 'toolbar' }, ...chips(count, testId));
  document.body.append(container);
  return rovingFocus(container, options);
}

afterEach(() => { document.body.replaceChildren(); document.documentElement.removeAttribute('dir'); });

describe('rovingFocus', () => {
  it('moves with ← → between the items, stopping at the ends, Home / End to the first and the last', () => {
    group(3);
    const [first, second, third] = all('chip');
    first.focus();
    expect(press(first, 'ArrowRight').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);
    press(second, 'ArrowRight');
    expect(document.activeElement).toBe(third);
    expect(press(third, 'ArrowRight').defaultPrevented).toBe(false); // the end: it stays, the key goes on
    expect(document.activeElement).toBe(third);
    press(third, 'Home');
    expect(document.activeElement).toBe(first);
    press(first, 'End');
    expect(document.activeElement).toBe(third);
    expect(press(third, 'ArrowDown').defaultPrevented).toBe(false); // (a row: ↑ ↓ aren't its own)
  });

  it('mirrors ← → right to left', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    group(2);
    const [first, second] = all('chip');
    first.focus();
    press(first, 'ArrowLeft');
    expect(document.activeElement).toBe(second);
    expect(isRtl(second)).toBe(true);
  });

  it('wraps round when asked (a menu), and goes ↑ ↓ when vertical', () => {
    group(3, { orientation: 'vertical', wrap: true });
    const [first, , third] = all('chip');
    first.focus();
    press(first, 'ArrowUp');
    expect(document.activeElement).toBe(third);
    press(third, 'ArrowDown');
    expect(document.activeElement).toBe(first);
    expect(press(first, 'ArrowRight').defaultPrevented).toBe(false);
  });

  it('leaves keys with a modifier, while composing or already taken alone', () => {
    group(2);
    const [first] = all('chip');
    first.focus();
    for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }]) {
      expect(press(first, 'ArrowRight', init).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(first);
    }
    first.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    press(first, 'ArrowRight');
    expect(document.activeElement).toBe(first);
  });

  it('skips disabled and hidden items', () => {
    group(4);
    const [first, second, third, fourth] = all('chip');
    second.disabled = true;
    third.hidden = true;
    first.focus();
    press(first, 'ArrowRight');
    expect(document.activeElement).toBe(fourth);
  });

  it('is one Tab stop: the chosen one first, then the one last focused, kept when drawn anew', async () => {
    const container = group(3, { current: (items) => items.find((item) => item.getAttribute('aria-pressed') === 'true'), keyOf: (item) => item.dataset.key });
    expect(all('chip').map((item) => item.tabIndex)).toEqual([0, -1, -1]);
    all('chip')[2].setAttribute('aria-pressed', 'true');
    await settle();
    expect(all('chip').map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
    all('chip')[1].focus();
    expect(all('chip').map((item) => item.tabIndex)).toEqual([-1, 0, -1]);
    container.replaceChildren(...chips(3)); // drawn anew: the same key keeps the stop
    await settle();
    expect(all('chip').map((item) => item.tabIndex)).toEqual([-1, 0, -1]);
    container.replaceChildren(make('button', 'chip', { 'data-key': 'other' }, 'Other'));
    refresh(container);
    expect(testid('chip').tabIndex).toBe(0);
  });

  it('takes no key in an empty group', () => {
    const container = group(0);
    container.tabIndex = 0;
    container.focus();
    expect(() => press(container, 'ArrowRight')).not.toThrow();
  });

  it('chooses as it moves when asked (a radio group)', () => {
    group(2, { orientation: 'both', select: true });
    const [first, second] = all('chip');
    const clicked = vi.fn();
    second.addEventListener('click', clicked);
    first.focus();
    press(first, 'ArrowDown');
    expect(document.activeElement).toBe(second);
    expect(clicked).toHaveBeenCalledOnce();
  });

  it('goes ↑ ↓ to the tile under or above as they show in a grid', () => {
    group(4, { orientation: 'grid' });
    const tiles = all('chip');
    tiles.forEach((tile, i) => { tile.getBoundingClientRect = () => ({ left: (i % 2) * 50, width: 40, top: Math.floor(i / 2) * 50, bottom: Math.floor(i / 2) * 50 + 40, height: 40, right: (i % 2) * 50 + 40 }); });
    tiles[1].focus();
    press(tiles[1], 'ArrowDown');
    expect(document.activeElement).toBe(tiles[3]);
    press(tiles[3], 'ArrowUp');
    expect(document.activeElement).toBe(tiles[1]);
    press(tiles[1], 'ArrowRight');
    expect(document.activeElement).toBe(tiles[2]);
  });

  it('goes to the item that starts with the letters typed', () => {
    const container = make('div', 'group', {}, make('button', 'item', {}, 'Apple'), make('button', 'item', {}, 'Banana'), make('button', 'item', {}, 'Blueberry'));
    document.body.append(container);
    rovingFocus(container, { orientation: 'vertical', typeahead: (item) => item.textContent });
    const [apple, banana, blueberry] = all('item');
    apple.focus();
    press(apple, 'b');
    expect(document.activeElement).toBe(banana);
    press(banana, 'b'); // the same letter again: the next one with it
    expect(document.activeElement).toBe(blueberry);
  });
});

describe('arrowRows', () => {
  function rows(count, options = {}) {
    const list = make('ul', 'list', {}, ...Array.from({ length: count }, (_, i) => make('li', 'row', { 'data-key': 'r' + i },
      make('input', 'row-check', { type: 'checkbox', 'aria-label': 'Row ' + i }), make('span', 'row-name', {}, 'Row ' + i), make('button', 'row-download', { type: 'button' }, 'Download'), make('button', 'row-more', { type: 'button' }, 'More'))));
    document.body.append(list);
    return arrowRows(list, options);
  }

  it('moves ↑ ↓ to the same control of the next row, ← → along a row, Home / End to the first and last row', () => {
    rows(3);
    const downloads = all('row-download'), checks = all('row-check'), more = all('row-more');
    downloads[0].focus();
    press(downloads[0], 'ArrowDown');
    expect(document.activeElement).toBe(downloads[1]);
    press(downloads[1], 'ArrowRight');
    expect(document.activeElement).toBe(more[1]);
    expect(press(more[1], 'ArrowRight').defaultPrevented).toBe(false);
    press(more[1], 'Home');
    expect(document.activeElement).toBe(more[0]);
    press(more[0], 'End');
    expect(document.activeElement).toBe(more[2]);
    expect(press(more[2], 'ArrowDown').defaultPrevented).toBe(false); // the last row: the key goes on
    checks[2].focus();
    press(checks[2], 'ArrowRight');
    expect(document.activeElement).toBe(downloads[2]);
  });

  it('leaves a text field its caret but lets ↑ ↓ go on, and leaves a text area, a select and a field with suggestions alone', () => {
    const list = make('div', 'list', {},
      make('div', 'row', {}, make('input', 'field', { type: 'text' })),
      make('div', 'row', {}, make('textarea', 'area')),
      make('div', 'row', {}, make('input', 'suggesting', { type: 'text', 'aria-expanded': 'true' })),
      make('div', 'row', {}, make('button', 'last', { type: 'button' }, 'Last')));
    document.body.append(list);
    arrowRows(list);
    testid('field').focus();
    expect(press(testid('field'), 'ArrowLeft').defaultPrevented).toBe(false);
    expect(press(testid('field'), 'Home').defaultPrevented).toBe(false);
    press(testid('field'), 'ArrowDown');
    expect(document.activeElement).toBe(testid('area'));
    expect(press(testid('area'), 'ArrowDown').defaultPrevented).toBe(false);
    testid('suggesting').focus();
    expect(press(testid('suggesting'), 'ArrowDown').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(testid('suggesting'));
  });

  it('is one Tab stop when roving, and finds its row again by key (else the one in its place) when drawn anew', async () => {
    const list = rows(3, { roving: true, keyOf: (row) => row.dataset.key });
    const stops = () => [...list.querySelectorAll('input, button')].filter((control) => control.tabIndex === 0);
    expect(stops()).toEqual([all('row-check')[0]]);
    all('row-download')[1].focus();
    expect(stops()).toEqual([all('row-download')[1]]);
    const [first, second, third] = [...list.children];
    list.replaceChildren(second.cloneNode(true), first, third); // drawn in another order
    await settle();
    expect(stops()).toEqual([all('row-download')[0]]);
    expect(stops()[0].closest('li').dataset.key).toBe('r1');
    list.firstChild.remove(); // its row gone: the one in its place
    await settle();
    expect(stops().length).toBe(1);
  });

  it('starts its one Tab stop on the chosen control, and keeps the column when the next row lacks the first control', () => {
    const list = rows(3, { roving: true, current: (controls) => controls.find((control) => control.getAttribute('aria-pressed') === 'true') });
    all('row-download')[2].setAttribute('aria-pressed', 'true');
    refresh(list);
    expect([...list.querySelectorAll('input, button')].filter((control) => control.tabIndex === 0)).toEqual([all('row-download')[2]]);
    all('row-check')[1].disabled = true;
    all('row-download')[0].focus();
    press(all('row-download')[0], 'ArrowDown');
    expect(document.activeElement).toBe(all('row-download')[1]);
  });

  it('goes to the row that starts with the letters typed', () => {
    rows(3, { typeahead: (row) => row.querySelector('[data-testid="row-name"]').textContent.replace('Row 2', 'Zebra') });
    const downloads = all('row-download');
    downloads[0].focus();
    const asked = new KeyboardEvent('keydown', { key: 'z' });
    Object.defineProperty(asked, 'target', { value: downloads[0] });
    expect(handles(asked)).toBe(true); // (only asked: the word typed so far stays as it was)
    press(downloads[0], 'z');
    expect(document.activeElement).toBe(downloads[2]);
  });

  it('enters a group in a row at its Tab stop, and the group passes on what it has no use for', () => {
    const head = make('div', 'head', {}, make('button', 'head-button', { type: 'button' }, 'Refresh'));
    const kinds = make('div', 'kinds', {}, ...chips(3, 'kind'));
    const inner = make('ul', 'inner', {}, ...Array.from({ length: 2 }, (_, i) => make('li', 'inner-row', {}, make('button', 'inner-button', { type: 'button' }, 'Item ' + i))));
    const foot = make('div', 'foot', {}, make('button', 'foot-button', { type: 'button' }, 'Go'));
    const outer = make('div', 'outer', {}, head, kinds, inner, foot);
    document.body.append(outer);
    arrowRows(outer);
    rovingFocus(kinds, { current: (items) => items[1] });
    arrowRows(inner);
    testid('head-button').focus();
    press(testid('head-button'), 'ArrowDown');
    expect(document.activeElement).toBe(all('kind')[1]); // the group's Tab stop
    press(all('kind')[1], 'ArrowRight');
    expect(document.activeElement).toBe(all('kind')[2]);
    expect(press(all('kind')[2], 'ArrowRight').defaultPrevented).toBe(false); // its end: nothing beside it in the row
    press(all('kind')[2], 'ArrowDown');
    expect(document.activeElement).toBe(all('inner-button')[0]); // a list: its first row going down
    press(all('inner-button')[0], 'Home'); // already there: stays in the inner list
    expect(document.activeElement).toBe(all('inner-button')[0]);
    press(all('inner-button')[0], 'ArrowDown');
    press(all('inner-button')[1], 'ArrowDown');
    expect(document.activeElement).toBe(testid('foot-button'));
    press(testid('foot-button'), 'ArrowUp');
    expect(document.activeElement).toBe(all('inner-button')[1]); // its last row going up
    press(all('inner-button')[1], 'ArrowUp');
    press(all('inner-button')[0], 'ArrowUp');
    expect(document.activeElement).toBe(all('kind')[2]);
  });

  it('skips a section with nothing to focus', () => {
    const outer = make('div', 'outer', {}, make('div', 'a', {}, make('button', 'first', {}, 'First')), make('div', 'empty', {}), make('div', 'gone', { hidden: '' }, make('button', 'hidden', {}, 'Hidden')), make('div', 'b', {}, make('button', 'second', {}, 'Second')));
    document.body.append(outer);
    arrowRows(outer);
    testid('first').focus();
    press(testid('first'), 'ArrowDown');
    expect(document.activeElement).toBe(testid('second'));
  });
});

describe('handles', () => {
  it('says whether a group would move on the key (for a handler that hears it first)', () => {
    group(2);
    const [first, second] = all('chip');
    first.focus();
    const event = (key, init = {}) => { const keyEvent = new KeyboardEvent('keydown', { key, ...init }); Object.defineProperty(keyEvent, 'target', { value: document.activeElement }); return keyEvent; };
    expect(handles(event('ArrowRight'))).toBe(true);
    expect(handles(event('ArrowDown'))).toBe(false);
    expect(handles(event('ArrowRight', { altKey: true }))).toBe(false);
    second.focus();
    expect(handles(event('ArrowRight'))).toBe(false);
  });

  it('asks about the target given (a control in a closed shadow root, the key’s target being its host)', () => {
    const host = make('div', 'host');
    document.body.append(host);
    const shadow = host.attachShadow({ mode: 'closed' });
    const container = make('div', 'group', { role: 'toolbar' }, ...chips(2));
    shadow.append(container);
    rovingFocus(container);
    const [first] = all('chip', shadow);
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight' });
    Object.defineProperty(event, 'target', { value: host });
    expect(handles(event)).toBe(false);
    expect(handles(event, first)).toBe(true);
    expect(event.target).toBe(host);
  });
});

describe('a group set up again in the same element', () => {
  it('goes the new way only, one listener for it', () => {
    const container = group(3);
    rovingFocus(container, { orientation: 'vertical' });
    const [first, second] = all('chip');
    first.focus();
    expect(press(first, 'ArrowRight').defaultPrevented).toBe(false);
    press(first, 'ArrowDown');
    expect(document.activeElement).toBe(second); // (once: not on past it by a second listener)
  });
});
