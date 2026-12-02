import { describe, it, expect } from 'vitest';
import {
  pageText, normalizeText, readNumber, parseNumber, numbersIn, compareForm, wordDiff, compactDiff, diffSize,
  evaluateChange, waitMinutes, nextCheckAt, dueWatches, nextDue, applyCheck, applyFailure, samePage, WATCH_LIMITS,
} from '../../utils/page-watch.js';

const parse = (html) => new DOMParser().parseFromString(html, 'text/html');

describe('pageText', () => {
  const page = parse(`<html><head><title>Shop</title><style>.x{}</style></head><body>
    <header><nav>Home <a href="/">Shop</a></nav></header>
    <main><h1>Coffee grinder</h1><div class="price" itemprop="price"><span>1.299,00</span> €</div>
    <p hidden>Secret</p><script>var a = 1;</script><p>In   stock</p><img alt="Photo of it"><ul><li>One</li><li>Two</li></ul></main>
    <table><tr><td>A</td><td>B</td></tr></table></body></html>`);

  it('reads the whole page as lines, without scripts, styles or hidden parts', () => {
    const text = pageText('', page);
    expect(text).toContain('Coffee grinder\n1.299,00 €\nIn stock\nPhoto of it\nOne\nTwo');
    expect(text).not.toMatch(/Secret|var a|\.x\{\}/);
  });

  it('reads the part a selector finds', () => {
    expect(pageText('[itemprop="price"]', page)).toBe('1.299,00 €');
    expect(pageText('main > h1', page)).toBe('Coffee grinder');
  });

  it('gives null when the selector finds nothing or is not one', () => {
    expect(pageText('.missing', page)).toBeNull();
    expect(pageText('>>>', page)).toBeNull();
  });
});

describe('normalizeText', () => {
  it('tidies spaces and empty lines', () => {
    expect(normalizeText('  a \u00a0 b \n\n\t c  \r\n')).toBe('a b\nc');
    expect(normalizeText(null)).toBe('');
  });

  it('cuts very long texts', () => {
    expect(normalizeText('x'.repeat(WATCH_LIMITS.TEXT + 50))).toHaveLength(WATCH_LIMITS.TEXT);
  });
});

describe('numbers', () => {
  it.each([
    ['1.299,00', 1299], ['1,299.00', 1299], ['1 299,50', 1299.5], ['1\u202f299,50', 1299.5], ["1'299.95", 1299.95],
    ['1,29,999', 129999], ['1,29,999.50', 129999.5], ['1.299', 1299], ['1,299', 1299], ['0.125', 0.125], ['12,5', 12.5],
    ['1.234.567', 1234567], ['1,234,567.8', 1234567.8], ['−5,5', -5.5], ['42', 42], ['1234.5', 1234.5],
  ])('reads %s', (written, value) => {
    expect(readNumber(written)).toBe(value);
  });

  it('reads nothing from what is no number', () => {
    expect(readNumber('abc')).toBeNull();
    expect(parseNumber('Out of stock')).toBeNull();
  });

  it.each([
    ['Price: 1.299,00 €', 1299], ['$1,299.00', 1299], ['Only 3 left at £24.99', 24.99], ['CHF 1\'299.95 incl. VAT', 1299.95],
    ['₹1,29,999', 129999], ['1 299,50 zł', 1299.5], ['Item 7 of 12', 7], ['199,90 ₽', 199.9],
  ])('takes the price from %s', (text, value) => {
    expect(parseNumber(text)).toBe(value);
  });

  it('lists every number', () => {
    expect(numbersIn('3 items, 1.299,00 € and 12')).toEqual([3, 1299, 12]);
  });
});

describe('compareForm', () => {
  it('ignores case, spaces and numbers as asked', () => {
    expect(compareForm('Hello  World')).toBe('Hello World');
    expect(compareForm('Hello World', { ignoreCase: true })).toBe('hello world');
    expect(compareForm('Hello \n World', { ignoreWhitespace: true })).toBe('HelloWorld');
    expect(compareForm('Updated 12/05/2024 at 10:30, 5 views', { ignoreNumbers: true })).toBe('Updated # at #, # views');
  });
});

describe('wordDiff', () => {
  it('marks words added and removed', () => {
    expect(wordDiff('The price is 10 euro', 'The price is 8 euro')).toEqual([['=', 'The price is '], ['-', '10'], ['+', '8'], ['=', ' euro']]);
    expect(wordDiff('a b', 'a b c')).toEqual([['=', 'a b'], ['+', ' c']]);
    expect(wordDiff('a b c', 'a c')).toEqual([['=', 'a '], ['-', 'b '], ['=', 'c']]);
  });

  it('is all unchanged for the same text and all new from nothing', () => {
    expect(wordDiff('same text', 'same text')).toEqual([['=', 'same text']]);
    expect(wordDiff('', 'new')).toEqual([['+', 'new']]);
  });

  it('shows a too long middle as replaced whole', () => {
    const many = (prefix) => Array.from({ length: 2100 }, (_, i) => prefix + i).join(' ');
    const diff = wordDiff(many('a'), many('b'));
    expect(diff.map(([kind]) => kind)).toEqual(['-', '+']);
  });

  it('counts the characters changed', () => {
    expect(diffSize(wordDiff('a bc d', 'a xyz d'))).toBe(5);
  });
});

describe('compactDiff', () => {
  it('keeps a few words around each change', () => {
    const words = Array.from({ length: 30 }, (_, i) => 'w' + i);
    const after = [...words];
    after[15] = 'NEW';
    const diff = compactDiff(wordDiff(words.join(' '), after.join(' ')), 2);
    expect(diff[0]).toEqual(['…', '']);
    expect(diff.find(([kind]) => kind === '+')).toEqual(['+', 'NEW']);
    expect(diff[diff.length - 1]).toEqual(['…', '']);
    expect(diff.map(([, text]) => text).join('')).toContain('w13 w14 ');
  });

  it('is empty when nothing changed', () => {
    expect(compactDiff([['=', 'same']])).toEqual([]);
  });
});

describe('evaluateChange', () => {
  const watch = (fields) => ({ text: 'Price 100 €', condition: { kind: 'any' }, ...fields });

  it('takes the first look as the baseline', () => {
    expect(evaluateChange({ condition: { kind: 'any' } }, 'Price 100 €')).toMatchObject({ baseline: true, alert: false, number: 100 });
  });

  it('alerts on any change of at least the minimum size', () => {
    expect(evaluateChange(watch(), 'Price 90 €')).toMatchObject({ changed: true, alert: true, number: 90, previousNumber: 100 });
    expect(evaluateChange(watch({ minimumChange: 6 }), 'Price 90 €')).toMatchObject({ changed: true, alert: false });
    expect(evaluateChange(watch(), 'Price  100 €')).toMatchObject({ changed: false, alert: false });
  });

  it('ignores case, spaces and numbers as asked', () => {
    expect(evaluateChange(watch({ ignoreCase: true }), 'PRICE 100 €').changed).toBe(false);
    expect(evaluateChange(watch({ ignoreWhitespace: true }), 'Price100€').changed).toBe(false);
    expect(evaluateChange(watch({ ignoreNumbers: true }), 'Price 120 €').changed).toBe(false);
  });

  it('alerts when a text appears or disappears', () => {
    const appears = watch({ text: 'Out of stock', condition: { kind: 'appears', text: 'in stock' }, ignoreCase: true });
    expect(evaluateChange(appears, 'Back In Stock!').alert).toBe(true);
    expect(evaluateChange(appears, 'Out of stock, sorry').alert).toBe(false);
    const disappears = watch({ text: 'Sold out', condition: { kind: 'disappears', text: 'Sold out' } });
    expect(evaluateChange(disappears, 'Available').alert).toBe(true);
  });

  it('alerts when the number goes below or above a value, or changes by a share', () => {
    expect(evaluateChange(watch({ condition: { kind: 'below', value: 95 } }), 'Price 90 €').alert).toBe(true);
    expect(evaluateChange(watch({ condition: { kind: 'below', value: 80 } }), 'Price 90 €').alert).toBe(false);
    expect(evaluateChange(watch({ condition: { kind: 'above', value: 110 } }), 'Price 120 €').alert).toBe(true);
    expect(evaluateChange(watch({ condition: { kind: 'percent', value: 10 } }), 'Price 89 €').alert).toBe(true);
    expect(evaluateChange(watch({ condition: { kind: 'percent', value: 10 } }), 'Price 95 €').alert).toBe(false);
  });

  it('does not ignore the numbers of a watch about its number', () => {
    expect(evaluateChange(watch({ ignoreNumbers: true, condition: { kind: 'below', value: 95 } }), 'Price 90 €').alert).toBe(true);
  });
});

describe('scheduling', () => {
  it('waits the interval, doubled after each error up to a limit', () => {
    expect(waitMinutes({ interval: 15 })).toBe(15);
    expect(waitMinutes({ interval: 15, failures: 2 })).toBe(60);
    expect(waitMinutes({ interval: 1440, failures: 5 })).toBe(WATCH_LIMITS.BACKOFF_MAX_MINUTES);
    expect(waitMinutes({ interval: 7 })).toBe(60);
  });

  it('spreads the next look by a tenth either way', () => {
    expect(nextCheckAt({ interval: 60 }, 0, 0)).toBe(54 * 60000);
    expect(nextCheckAt({ interval: 60 }, 0, 1)).toBe(66 * 60000);
    expect(nextCheckAt({ interval: 60 }, 0, 0.5)).toBe(60 * 60000);
  });

  it('finds the watches due, not paused, soonest first', () => {
    const watches = [{ id: 'a', next: 50 }, { id: 'b', next: 10 }, { id: 'c', next: 5, paused: true }, { id: 'd', next: 500 }];
    expect(dueWatches(watches, 100).map((watch) => watch.id)).toEqual(['b', 'a']);
    expect(nextDue(watches)).toBe(10);
    expect(nextDue([{ next: 1, paused: true }])).toBeNull();
  });
});

describe('applyCheck and applyFailure', () => {
  it('keeps the history, the values and the unseen count', () => {
    let watch = { id: 'w', interval: 60, condition: { kind: 'below', value: 1000 } };
    ({ watch } = applyCheck(watch, '1.299,00 €', { at: 1000, random: 0.5 }));
    expect(watch).toMatchObject({ text: '1.299,00 €', number: 1299, values: [[1000, 1299]], checked: 1000, next: 1000 + 3600000, status: 'ok' });
    expect(watch.history).toBeUndefined();
    ({ watch } = applyCheck(watch, '999,00 €', { at: 2000, random: 0.5 }));
    expect(watch.unseen).toBe(1);
    expect(watch.values).toEqual([[1000, 1299], [2000, 999]]);
    expect(watch.history[0]).toMatchObject({ t: 2000, alert: true, number: 999, previousNumber: 1299, before: '1.299,00 €', after: '999,00 €' });
    expect(watch.history[0].diff).toEqual([['-', '1.299,00'], ['+', '999,00'], ['=', ' €']]);
  });

  it('keeps at most so many changes', () => {
    let watch = { id: 'w', interval: 60, text: '0', history: Array.from({ length: WATCH_LIMITS.HISTORY }, (_, i) => ({ t: i })) };
    ({ watch } = applyCheck(watch, '1', { at: 99 }));
    expect(watch.history).toHaveLength(WATCH_LIMITS.HISTORY);
    expect(watch.history[0].t).toBe(99);
  });

  it('backs off after errors and clears them when it works again', () => {
    let watch = applyFailure({ id: 'w', interval: 30 }, 'http', { at: 0, status: 503, random: 0.5 });
    expect(watch).toMatchObject({ status: 'error', error: 'http', httpStatus: 503, failures: 1, next: 60 * 60000 });
    watch = applyFailure(watch, 'network', { at: 0, random: 0.5 });
    expect(watch.next).toBe(120 * 60000);
    ({ watch } = applyCheck(watch, 'fine', { at: 0, random: 0.5 }));
    expect(watch).toMatchObject({ status: 'ok', error: '', failures: 0, next: 30 * 60000 });
  });
});

it('samePage ignores the #fragment', () => {
  expect(samePage('https://a.example/p#x', 'https://a.example/p')).toBe(true);
  expect(samePage('https://a.example/p', 'https://a.example/q')).toBe(false);
});
