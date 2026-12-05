// utils/form-data.js (the Form filler's fake data), a classic script: it runs here as in a page, then is read from
// globalThis.__tabazingFormData.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let data;
beforeAll(() => {
  for (const file of ['utils/vendor/faker.js', 'utils/form-data.js']) new Function(readFileSync(resolve(process.cwd(), file), 'utf8'))();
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
    for (let seed = 0; seed < 10; seed++) expect(generator(seed, 'de-DE').value('street-address', {}, generator(seed, 'de-DE').person())).toMatch(/^\S.* \d+[a-z]?$/); // (Gartenstraße 31, Dhünnstr. 91b)
  });
  it('draws names, streets, cities, companies and colours from a large stock, in the locale’s language', () => {
    for (const locale of data.LOCALE_IDS) {
      const people = many(40, (seed) => generator(seed, locale).person());
      for (const key of ['given', 'family', 'street', 'city', 'company', 'color']) expect(new Set(people.map((someone) => someone[key])).size, `${locale} ${key}`).toBeGreaterThan(8);
      expect(new Set(people.map((someone) => someone.bank)).size, `${locale} bank`).toBeGreaterThan(3);
    }
    const greek = many(30, (seed) => generator(seed, 'el-GR').person());
    for (const someone of greek) {
      expect(someone.region).toMatch(/^[\p{Script=Greek} ]+$/u);
      expect(/ς$/.test(someone.family), someone.family).toBe(someone.gender === 'm'); // (a woman’s family name: Παπαδοπούλου)
    }
    expect(new Set(greek.map((someone) => someone.middle)).size).toBeGreaterThan(8);
    expect(many(30, (seed) => generator(seed, 'it-IT').person().title).every((title) => /^[A-Za-zà-ù ]+$/.test(title))).toBe(true);
  });
  it('gives a person a title, a middle name, a sex, a birthplace, an income, work and fax numbers, as the locale writes them', () => {
    for (const locale of data.LOCALE_IDS) {
      for (let seed = 0; seed < 10; seed++) {
        const made = generator(seed, locale);
        const someone = made.person();
        expect(made.value('honorific-prefix', {}, someone), locale).toBeTruthy();
        expect(made.value('middle-initial', {}, someone)).toBe(someone.middle[0]);
        expect(made.value('sex', {}, someone)).toBe(someone.sex);
        expect(made.value('birthplace', {}, someone)).toBeTruthy();
        expect(Number(made.value('income', {}, someone)) % 500).toBe(0);
        expect(made.value('tel-work', {}, someone).replace(/\D/g, '').length).toBeGreaterThanOrEqual(9);
        expect(made.value('fax', { type: 'tel' }, someone)).toBe(someone.fax);
        expect(made.value('cc-issuer', {}, someone)).toBe(someone.bank);
        const sentences = made.value('message', {}, someone).split(/(?<=[.!?;]) /);
        expect(new Set(sentences).size, locale).toBe(sentences.length);
        expect(made.value('iban', {}, someone)).toMatch(/^[A-Z]{2}\d\d( [A-Z0-9]{1,4})+$/);
        expect(made.value('bic', {}, someone)).toMatch(new RegExp(`^[A-Z]{4}${someone.country}[A-Z0-9]{2}(XXX)?$`));
      }
    }
    const men = many(20, (seed) => generator(seed, 'de-DE').person()).filter((someone) => someone.gender === 'm');
    expect(men.length).toBeGreaterThan(0);
    for (const someone of men) { expect(someone.sex).toBe('männlich'); expect(['Herr', 'Dr.', 'Prof. Dr.']).toContain(someone.prefix); }
    expect(generator(1, 'en-GB').person().workPhone).toMatch(/^020 7946 0\d{3}$/);
  });
  it('writes identity and licence numbers in each country’s format, with their check digits right', () => {
    const check = {
      'en-US': (someone) => expect(someone.nationalId).toMatch(/^9\d\d-\d\d-\d{4}$/),
      'en-GB': (someone) => { expect(someone.nationalId).toMatch(/^QQ \d\d \d\d \d\d [A-D]$/); expect(someone.driverLicense).toMatch(/^[A-Z9]{5}\d{6}[A-Z9]{2}9[A-Z]{2}$/); },
      // (an AMKA has 11 digits, luhnValid wants 12 or more: a leading 0 changes no Luhn sum)
      'el-GR': (someone) => { expect(someone.nationalId).toMatch(/^\d{11}$/); expect(data.luhnValid(`0${someone.nationalId}`)).toBe(true); expect(someone.nationalId.slice(0, 6)).toBe(someone.birthday.slice(8) + someone.birthday.slice(5, 7) + someone.birthday.slice(2, 4)); },
      'de-DE': (someone) => { expect(someone.nationalId).toMatch(/^\d\d \d{6} [A-Z] \d{3}$/); expect(Number(someone.nationalId.slice(12, 14)) >= 50).toBe(someone.gender === 'f'); },
      'fr-FR': (someone) => {
        const digits = someone.nationalId.replace(/ /g, '');
        expect(digits).toMatch(/^[12]\d{14}$/);
        expect(97 - (Number(digits.slice(0, 13)) % 97)).toBe(Number(digits.slice(13)));
        expect(digits[0]).toBe(someone.gender === 'm' ? '1' : '2');
      },
      'es-ES': (someone) => { expect(someone.nationalId).toMatch(/^\d{8}[A-Z]$/); expect('TRWAGMYFPDXBNJZSQVHLCKE'[Number(someone.nationalId.slice(0, 8)) % 23]).toBe(someone.nationalId[8]); },
      'it-IT': (someone) => {
        expect(someone.nationalId).toMatch(/^[A-Z]{6}\d\d[ABCDEHLMPRST]\d\d[A-Z]\d{3}[A-Z]$/);
        const day = Number(someone.nationalId.slice(9, 11));
        expect(day > 40).toBe(someone.gender === 'f');
      },
    };
    for (const locale of data.LOCALE_IDS) for (let seed = 0; seed < 10; seed++) { const made = generator(seed, locale); const someone = made.person(); check[locale](someone); expect(made.value('ssn', {}, someone)).toBe(someone.nationalId); expect(made.value('driver-license', {}, someone)).toBe(someone.driverLicense); }
    // (Italian tax codes are 16 characters)
    expect(generator('x', 'it-IT').person().nationalId).toHaveLength(16);
  });
  it('drops a number’s spaces and dashes when the field is too short for them', () => {
    const made = generator('fit', 'en-GB');
    const someone = made.person();
    expect(made.value('iban', { maxLength: 22 }, someone)).toBe(someone.iban.replace(/ /g, ''));
    expect(made.value('tel', { maxLength: 11 }, someone)).toBe(someone.phone.replace(/ /g, ''));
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
  it('fills cards with random numbers of the brand that pass the Luhn check, with an expiry to come', () => {
    expect(data.luhnValid('4242 4242 4242 4242')).toBe(true);
    expect(data.luhnValid('4242 4242 4242 4241')).toBe(false);
    const brands = new Set();
    for (let seed = 0; seed < 30; seed++) {
      const made = generator(seed);
      const someone = made.person();
      brands.add(someone.card.brand);
      expect(data.luhnValid(made.value('cc-number', {}, someone))).toBe(true);
      expect(made.value('cc-csc', {}, someone)).toHaveLength(someone.card.brand === 'American Express' ? 4 : 3);
      const [month, year] = made.value('cc-exp', {}, someone).split('/').map(Number);
      expect(month).toBeGreaterThanOrEqual(1);
      expect(month).toBeLessThanOrEqual(12);
      expect(2000 + year).toBeGreaterThan(2026);
      expect(made.value('cc-exp', { type: 'month' }, someone)).toMatch(/^20\d\d-\d\d$/);
      expect(made.value('cc-csc', {}, someone)).toMatch(/^\d{3,4}$/);
    }
    expect(brands.size).toBeGreaterThan(2);
    const made = generator('card');
    for (const [name, prefix, length] of [['Visa (Preferred)', /^4/, 16], ['Master Card', /^(5[1-5]|2[2-7])/, 16], ['AMEX', /^3[47]/, 15], ['Diners Club', /^3[68]/, 14]]) {
      const card = made.card(name);
      expect(card.number, name).toMatch(prefix);
      expect(card.number).toHaveLength(length);
      expect(data.luhnValid(card.number)).toBe(true);
    }
    expect(made.cardBrand('(Select Card Type)')).toBeNull();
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
