import { describe, it, expect } from 'vitest';
import { selectionInsights } from '../../utils/selection-insights.js';

const { find, parseNumber, money } = selectionInsights();
const NOW = Date.UTC(2026, 11, 3);
const first = (text, lang = 'en') => find(text, { lang, now: NOW })[0];

describe('selection insights', () => {
  it('converts amounts into the other system of units', () => {
    expect(first('5 miles')).toMatchObject({ kind: 'unit', from: '5 mi', value: '8.05 km' });
    expect(first('72°F')).toMatchObject({ value: '22.2°C' });
    expect(first('100 km/h')).toMatchObject({ value: '62.1 mph' });
    expect(first('2 cups')).toMatchObject({ from: '2 cups', value: '473.2 mL' });
    expect(first('½ tsp')).toMatchObject({ value: '2.46 mL' });
  });

  it('reads a height in feet and inches, and a metric height as one', () => {
    expect(first(`5'11"`)).toMatchObject({ from: '5 ft 11 in', value: '180.3 cm' });
    expect(first('1.80 m')).toMatchObject({ value: '5 ft 11 in' });
  });

  it('reads numbers the way the page’s language writes them', () => {
    expect(first('3,5 kg', 'de')).toMatchObject({ value: '7,72 lb' });
    expect(parseNumber('1.500', true)).toBe(1500);
    expect(parseNumber('1,500')).toBe(1500);
    expect(parseNumber('1 1/2')).toBe(1.5);
  });

  it('takes a temperature in a bare C or F only in capitals', () => {
    expect(first('30C')).toMatchObject({ value: '86°F' });
    expect(find('30 c')).toEqual([]);
  });

  it('finds an amount of money and its currency', () => {
    expect(first('$120')).toEqual({ kind: 'currency', amount: 120, currency: 'USD' });
    expect(first('49,99 €', 'de')).toEqual({ kind: 'currency', amount: 49.99, currency: 'EUR' });
    expect(first('$3.5k')).toMatchObject({ amount: 3500 });
    expect(first('120 USD')).toMatchObject({ currency: 'USD' });
    expect(find('120 ABC')).toEqual([]);
    expect(money(1234.5, 'EUR', 'en')).toBe('€1,235');
  });

  it('shows a Unix or ISO time in the reader’s zone, and how long ago', () => {
    expect(first('1733212800')).toMatchObject({ kind: 'time', caption: '2 years ago', copy: '2024-12-03T08:00:00.000Z' });
    expect(first('2024-12-03T10:00:00+02:00')).toMatchObject({ copy: '2024-12-03T08:00:00.000Z' });
    expect(find('2024-12-03')).toEqual([]);
    expect(find('5551234567')).toEqual([]);
  });

  it('decodes a token, Base64, URL encoding, HTML entities and JSON', () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMiLCJleHAiOjE5MDAwMDAwMDB9.signature';
    expect(first(token)).toMatchObject({ kind: 'jwt', value: 'HS256 · sub 123', expires: 1900000000000 });
    expect(first('SGVsbG8gV29ybGQ=')).toMatchObject({ kind: 'base64', value: 'Hello World' });
    expect(first('hello%20world')).toMatchObject({ kind: 'url', value: 'hello world' });
    expect(first('Tom &amp; Jerry')).toMatchObject({ kind: 'html', value: 'Tom & Jerry' });
    expect(first('{"a":1}')).toMatchObject({ kind: 'json', copy: '{\n  "a": 1\n}' });
    expect(find('Microsoft')).toEqual([]);
    expect(find('deadbeefcafe')).toEqual([]);
  });

  it('gives a colour in its other notations', () => {
    expect(first('#ff7a00')).toMatchObject({ kind: 'color', swatch: '#ff7a00', value: 'rgb(255 122 0) · hsl(29 100% 50%)' });
    expect(first('rgb(255, 122, 0)')).toMatchObject({ swatch: '#ff7a00', copy: '#ff7a00' });
    expect(first('#fff')).toMatchObject({ swatch: '#ffffff' });
  });

  it('works out a sum, but not a date, a time or a phone number', () => {
    expect(first('12 × (3 + 4)')).toMatchObject({ kind: 'math', value: '= 84', copy: '84' });
    expect(first('2^10')).toMatchObject({ value: '= 1,024' });
    expect(first('1,000 + 2,500')).toMatchObject({ value: '= 3,500' });
    for (const text of ['2024-12-03', '10:30', '210-555-1234', '1/2', '2 +', '(1 + 2']) expect(find(text)).toEqual([]);
  });

  it('opens an address that isn’t a link, but not a file or a version', () => {
    expect(first('example.com/path')).toMatchObject({ kind: 'link', url: 'https://example.com/path' });
    expect(first('www.example.org')).toMatchObject({ url: 'https://www.example.org/' });
    for (const text of ['Node.js', 'README.md', 'v1.2', 'me@example.com']) expect(find(text)).toEqual([]);
  });

  it('finds nothing in prose', () => {
    expect(find('The quick brown fox jumps over the lazy dog')).toEqual([]);
    expect(find('')).toEqual([]);
  });
});
