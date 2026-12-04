// utils/form-data.js (the Form filler's fake data), a classic script: it runs here as in a page, then is read from
// globalThis.__tabazingFormData.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let data;
beforeAll(() => {
  new Function(readFileSync(resolve(process.cwd(), 'utils/form-data.js'), 'utf8'))();
  data = globalThis.__tabazingFormData;
});
const NOW = Date.UTC(2026, 5, 15, 12);
const generator = (seed = 'seed', locale = 'en-US') => data.createGenerator({ seed, locale, now: NOW });
const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));

describe('the generator', () => {
  it('gives the same data for the same seed and locale, other data for another seed', () => {
    const run = (seed) => { const made = generator(seed, 'de-DE'); const someone = made.person(); return [someone, made.value('email', {}, someone), made.value('number', { type: 'number', min: '1', max: '1000' }, someone)]; };
    expect(run('checkout')).toEqual(run('checkout'));
    expect(run(42)).toEqual(run(42));
    expect(JSON.stringify(run('checkout'))).not.toBe(JSON.stringify(run('checkout2')));
  });
  it('makes one consistent person: the email and user name are their name in Latin letters, at example domains', () => {
    for (const locale of data.LOCALE_IDS) {
      for (let seed = 0; seed < 20; seed++) {
        const someone = generator(seed, locale).person();
        expect(someone.name).toBe(`${someone.given} ${someone.family}`);
        expect(someone.email).toMatch(/^[a-z0-9._]+@example\.(com|org|net)$/);
        expect(someone.email.startsWith(data.latin(someone.given).replace(/\s+/g, ''))).toBe(true);
        expect(someone.username).toMatch(/^[a-z0-9._]+$/);
      }
    }
  });
  it('writes each locale’s phone numbers, postcodes and addresses as people there do', () => {
    const FORMATS = {
      'en-US': { phone: /^\(\d{3}\) 555-01\d\d$/, postcode: /^\d{5}$/, country: 'US' },
      'en-GB': { phone: /^07700 900\d{3}$/, postcode: /^[A-Z]{1,2}\d{1,2}[A-Z]? \d[A-Z]{2}$/, country: 'GB' },
      'el-GR': { phone: /^69\d \d{3} \d{4}$|^2\d{1,3} \d{3,4} \d{3,4}$/, postcode: /^\d{3} \d{2}$/, country: 'GR' },
      'de-DE': { phone: /^01\d{2} \d{7,8}$/, postcode: /^\d{5}$/, country: 'DE' },
      'fr-FR': { phone: /^0[67]( \d\d){4}$/, postcode: /^\d{5}$/, country: 'FR' },
      'es-ES': { phone: /^[67]\d{2} \d{3} \d{3}$/, postcode: /^\d{5}$/, country: 'ES' },
      'it-IT': { phone: /^3\d{2} \d{3} \d{4}$/, postcode: /^\d{5}$/, country: 'IT' },
    };
    expect(Object.keys(FORMATS).sort()).toEqual([...data.LOCALE_IDS].sort());
    for (const [locale, format] of Object.entries(FORMATS)) {
      for (let seed = 0; seed < 30; seed++) {
        const someone = generator(seed, locale).person();
        expect(someone.phone, locale).toMatch(format.phone);
        expect(someone.postcode, locale).toMatch(format.postcode);
        expect(someone.country).toBe(format.country);
      }
    }
    expect(generator(1, 'el-GR').person().given).toMatch(/^[Α-Ωα-ωάέήίόύώϊϋΐΰ]+$/);
    expect(generator(1, 'de-DE').value('street-address', {}, generator(1, 'de-DE').person())).toMatch(/^\S.* \d+$/); // (Gartenstraße 31)
  });
  it('takes the locale of a language tag, en-US for others', () => {
    expect(data.localeFor('de')).toBe('de-DE');
    expect(data.localeFor('de-AT')).toBe('de-DE');
    expect(data.localeFor('en-gb')).toBe('en-GB');
    expect(data.localeFor('en_IE')).toBe('en-GB');
    expect(data.localeFor('en')).toBe('en-US');
    expect(data.localeFor('el')).toBe('el-GR');
    expect(data.localeFor('ja-JP')).toBe('en-US');
    expect(data.localeFor('')).toBe('en-US');
    expect(generator(1, 'fr').locale).toBe('fr-FR');
  });
  it('fills cards with the providers’ test numbers, which pass the Luhn check, with an expiry to come', () => {
    expect(data.luhnValid('4242 4242 4242 4242')).toBe(true);
    expect(data.luhnValid('4242 4242 4242 4241')).toBe(false);
    for (const card of data.TEST_CARDS) expect(data.luhnValid(card.number), card.number).toBe(true);
    for (let seed = 0; seed < 30; seed++) {
      const made = generator(seed);
      const someone = made.person();
      expect(data.luhnValid(made.value('cc-number', {}, someone))).toBe(true);
      const [month, year] = made.value('cc-exp', {}, someone).split('/').map(Number);
      expect(month).toBeGreaterThanOrEqual(1);
      expect(month).toBeLessThanOrEqual(12);
      expect(2000 + year).toBeGreaterThan(2026);
      expect(made.value('cc-exp', { type: 'month' }, someone)).toMatch(/^20\d\d-\d\d$/);
      expect(made.value('cc-csc', {}, someone)).toMatch(/^\d{3,4}$/);
    }
  });
  it('keeps numbers within min and max, on the step', () => {
    for (let seed = 0; seed < 200; seed++) {
      const made = generator(seed);
      const value = Number(made.value('quantity', { type: 'number', min: '3', max: '11', step: '4' }));
      expect([3, 7, 11]).toContain(value);
      const decimal = made.value('text', { type: 'number', min: '0.5', max: '2', step: '0.25' });
      expect(Number(decimal)).toBeGreaterThanOrEqual(0.5);
      expect(Number(decimal)).toBeLessThanOrEqual(2);
      expect(((Number(decimal) - 0.5) / 0.25) % 1).toBe(0);
      const range = Number(made.value('text', { type: 'range', min: '-10', max: '10', step: '5' }));
      expect([-10, -5, 0, 5, 10]).toContain(range);
    }
    expect(generator().value('text', { type: 'number', min: '6', max: '5' })).toBeNull(); // (no value fits)
    expect(generator().value('postal-code', { type: 'number', min: '0', max: '99999' }, generator('x').person())).toMatch(/^\d{5}$/); // (a US postcode is a number)
  });
  it('keeps dates, months, weeks and times within min and max, on the step', () => {
    for (let seed = 0; seed < 100; seed++) {
      const made = generator(seed);
      const date = made.value('text', { type: 'date', min: '2026-03-01', max: '2026-03-31' });
      expect(date >= '2026-03-01' && date <= '2026-03-31').toBe(true);
      expect(date).toMatch(/^\d{4}-\d\d-\d\d$/);
      const weekly = made.value('text', { type: 'date', min: '2026-01-05', step: '7' }); // (Mondays from 5 January)
      expect(new Date(weekly + 'T00:00:00Z').getUTCDay()).toBe(1);
      const month = made.value('text', { type: 'month', min: '2025-11', max: '2026-02' });
      expect(['2025-11', '2025-12', '2026-01', '2026-02']).toContain(month);
      const week = made.value('text', { type: 'week', min: '2026-W10', max: '2026-W12' });
      expect(['2026-W10', '2026-W11', '2026-W12']).toContain(week);
      const time = made.value('text', { type: 'time', min: '09:00', max: '10:00', step: '900' });
      expect(['09:00', '09:15', '09:30', '09:45', '10:00']).toContain(time);
      const local = made.value('text', { type: 'datetime-local', min: '2026-06-01T08:00', max: '2026-06-02T08:00' });
      expect(local >= '2026-06-01T08:00' && local <= '2026-06-02T08:00').toBe(true);
      expect(local).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
      expect(made.value('text', { type: 'color' })).toMatch(/^#[0-9a-f]{6}$/);
    }
    const someone = generator('b').person();
    const birthday = generator('b').value('bday', { type: 'date' }, someone);
    expect(birthday).toBe(someone.birthday);
    expect(Number(birthday.slice(0, 4))).toBeLessThanOrEqual(2008);
    expect(Number(birthday.slice(0, 4))).toBeGreaterThanOrEqual(1946);
  });
  it('writes a birthday as the placeholder shows, else as the locale does', () => {
    const made = generator('d', 'de-DE');
    const someone = made.person();
    const [year, month, day] = someone.birthday.split('-');
    expect(made.value('bday', {}, someone)).toBe(`${day}.${month}.${year}`);
    expect(made.value('bday', { placeholder: 'YYYY/MM/DD' }, someone)).toBe(`${year}/${month}/${day}`);
    expect(made.value('bday', { placeholder: 'MM-DD-YY' }, someone)).toBe(`${month}-${day}-${year.slice(-2)}`);
    expect(generator('d', 'en-US').value('bday', {}, someone)).toBe(`${month}/${day}/${year}`);
  });
  it('matches the pattern and keeps within minlength and maxlength', () => {
    for (let seed = 0; seed < 50; seed++) {
      const made = generator(seed);
      for (const pattern of ['[A-Z]{3}-\\d{4}', '\\d{5}(-\\d{4})?', '[a-z]+@corp\\.test', '(red|green|blue)', '[A-F0-9]{8}']) {
        const value = made.value('text', { type: 'text', pattern });
        expect(data.matchesPattern(pattern, value), `${pattern}: ${value}`).toBe(true);
      }
      const postcode = made.value('postal-code', { type: 'text', pattern: '\\d{4} ?[A-Z]{2}' }, made.person()); // (a Dutch one)
      expect(postcode).toMatch(/^\d{4} ?[A-Z]{2}$/);
      const bounded = made.value('message', { type: 'text', minLength: 30, maxLength: 40 });
      expect(bounded.length).toBeGreaterThanOrEqual(30);
      expect(bounded.length).toBeLessThanOrEqual(40);
      expect(made.value('given-name', { maxLength: 2 }, made.person()).length).toBeLessThanOrEqual(2);
      const password = made.value('new-password', { type: 'text', minLength: 20 });
      expect(password.length).toBeGreaterThanOrEqual(20);
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/\d/);
    }
    expect(data.matchesPattern('[', 'x')).toBeNull();
    expect(data.fromPattern(data.randomFrom(1), '(?<=a)b')).toBeNull();
  });
  it('makes values of the field’s type whatever it is for', () => {
    const made = generator('t');
    const someone = made.person();
    expect(made.value('given-name', { type: 'email' }, someone)).toBe(someone.email);
    expect(made.value('text', { type: 'tel' }, someone)).toBe(someone.phone);
    expect(made.value('organization', { type: 'url' }, someone)).toMatch(/^https:\/\/www\.[a-z0-9-]+\.example$/);
    expect(made.value('street-address', { multiline: true }, someone)).toContain('\n');
  });
});

describe('invalid values', () => {
  it('break the field’s rules: a wrong email, a number out of range, a text too short, one not matching its pattern', () => {
    for (let seed = 0; seed < 30; seed++) {
      const made = generator(seed);
      const someone = made.person();
      expect(made.invalid('email', { type: 'email' }, someone)).not.toMatch(/^[^@\s]+@[^@\s]+\.[^@\s]+$/);
      expect(Number(made.invalid('quantity', { type: 'number', min: '1', max: '10' }, someone))).toBe(11);
      expect(Number(made.invalid('quantity', { type: 'number', min: '5' }, someone))).toBe(4);
      expect(made.invalid('text', { type: 'text', minLength: 5 }, someone).length).toBeLessThan(5);
      expect(data.matchesPattern('[A-Z]{3}', made.invalid('text', { type: 'text', pattern: '[A-Z]{3}' }, someone))).toBe(false);
      expect(made.invalid('text', { type: 'date', max: '2026-01-31' }, someone)).toBe('2026-02-01');
      expect(data.luhnValid(made.invalid('cc-number', {}, someone))).toBe(false);
      expect(made.invalid('text', { type: 'text', maxLength: 3 }, someone).length).toBeGreaterThan(3);
    }
  });
  it('empty a required field nothing else can break; null when nothing would be wrong', () => {
    const made = generator();
    expect(made.invalid('text', { type: 'text', required: true })).toBe('');
    expect(made.invalid('text', { type: 'text' })).toBeNull();
    expect(made.invalid('text', { type: 'color' })).toBeNull();
    expect(made.invalid('given-name', { required: true })).toBe('');
  });
});

describe('randomness', () => {
  it('is spread out and the same from the same seed', () => {
    const one = data.randomFrom('a'), two = data.randomFrom('a');
    const numbers = many(1000, () => one.next());
    expect(numbers).toEqual(many(1000, () => two.next()));
    expect(numbers.every((number) => number >= 0 && number < 1)).toBe(true);
    const average = numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
    expect(average).toBeGreaterThan(0.45);
    expect(average).toBeLessThan(0.55);
    expect(data.seedNumber('a')).toBe(data.seedNumber('a'));
    expect(data.seedNumber('a')).not.toBe(data.seedNumber('b'));
  });
  it('writes names in Latin letters for addresses', () => {
    expect(data.latin('Γιώργος')).toBe('giorgos');
    expect(data.latin('Müller-Lüdenscheidt')).toBe('mullerludenscheidt');
    expect(data.latin('Straße')).toBe('strasse');
    expect(data.latin('Ruiz González')).toBe('ruiz gonzalez');
  });
});
