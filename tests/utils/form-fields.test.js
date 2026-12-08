// utils/form-fields.js (the Form filler's work on a page's fields), a classic script run here after utils/form-data.js.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Loaded as the file is read: a test is made for each locale the data knows.
for (const file of ['utils/vendor/faker.js', 'utils/form-data.js', 'utils/form-fields.js']) new Function(readFileSync(resolve(process.cwd(), file), 'utf8'))();
const { __tabazingFormFields: fields, __tabazingFormData: data } = globalThis;
// jsdom lays nothing out: a field is 100×20 at the top left, or where its data-box ("x,y,width,height") puts it.
const boxOf = function () {
  const [x, y, width, height] = (this.getAttribute?.('data-box') || '0,0,100,20').split(',').map(Number);
  return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
};
beforeEach(() => { vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(boxOf); });
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

const page = (html) => { document.body.innerHTML = html; return document.body; };
const byTest = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const generator = (seed = 'fields', locale = 'en-US') => data.createGenerator({ seed, locale, now: Date.UTC(2026, 5, 15) });
const fillable = (root = document) => fields.collect(root).fields.filter((field) => !fields.skipReason(field));

describe('what a field is for', () => {
  const kindOf = (html) => { page(html); return fields.classify(byTest('field')); };
  it('reads the autocomplete token first, its last one that names a field', () => {
    expect(kindOf('<input data-testid="field" autocomplete="email" name="firstName">')).toBe('email');
    expect(kindOf('<input data-testid="field" autocomplete="shipping postal-code" name="x">')).toBe('postal-code');
    expect(kindOf('<input data-testid="field" autocomplete="section-blue billing cc-number">')).toBe('cc-number');
    expect(kindOf('<input data-testid="field" autocomplete="cc-given-name">')).toBe('given-name');
    expect(kindOf('<input data-testid="field" autocomplete="off" name="nachname">')).toBe('family-name');
  });
  it('then its type', () => {
    expect(kindOf('<input data-testid="field" type="email" name="contact">')).toBe('email');
    expect(kindOf('<input data-testid="field" type="tel" name="x">')).toBe('tel');
    expect(kindOf('<input data-testid="field" type="url">')).toBe('url');
    expect(kindOf('<input data-testid="field" type="password" name="pw">')).toBe('new-password');
    expect(kindOf('<input data-testid="field" type="number" name="amount">')).toBe('number');
    expect(kindOf('<input data-testid="field" type="number" name="qty">')).toBe('quantity');
    expect(kindOf('<input data-testid="field" type="date" name="birth_date">')).toBe('bday');
    expect(kindOf('<input data-testid="field" type="week">')).toBe('week');
    expect(kindOf('<input data-testid="field" type="color">')).toBe('color');
    expect(kindOf('<textarea data-testid="field"></textarea>')).toBe('message');
    expect(kindOf('<select data-testid="field"><option>a</option></select>')).toBe('choice');
    expect(kindOf('<input data-testid="field">')).toBe('text');
  });
  it('then the words about it, in English, Greek, German, French, Spanish and Italian', () => {
    const WORDS = {
      'given-name': ['First name', 'Όνομα', 'Vorname', 'Prénom', 'Nombre', 'Nome'],
      'family-name': ['Last name', 'Επώνυμο', 'Nachname', 'Nom de famille', 'Apellido', 'Cognome'],
      'postal-code': ['ZIP code', 'Ταχυδρομικός κώδικας', 'PLZ', 'Code postal', 'Código postal', 'CAP'],
      'address-level2': ['City', 'Πόλη', 'Stadt', 'Ville', 'Ciudad', 'Città'],
      'street-address': ['Street address', 'Διεύθυνση', 'Straße', 'Adresse', 'Dirección', 'Indirizzo'],
      tel: ['Phone', 'Τηλέφωνο', 'Telefon', 'Téléphone', 'Teléfono', 'Cellulare'],
      email: ['E-mail', 'Ηλεκτρονικό ταχυδρομείο', 'E-Mail-Adresse', 'Courriel', 'Correo electrónico', 'Posta elettronica'],
      country: ['Country', 'Χώρα', 'Land', 'Pays', 'País', 'Paese'],
      organization: ['Company', 'Εταιρεία', 'Firma', 'Entreprise', 'Empresa', 'Azienda'],
      bday: ['Date of birth', 'Ημερομηνία γέννησης', 'Geburtsdatum', 'Date de naissance', 'Fecha de nacimiento', 'Data di nascita'],
    };
    for (const [kind, labels] of Object.entries(WORDS)) {
      for (const label of labels) expect(kindOf(`<label for="f">${label}</label><input id="f" data-testid="field">`), label).toBe(kind === 'country' ? 'country-name' : kind);
    }
    // (a box for a country gets its name, one too short for it or a list its code)
    expect(kindOf('<label for="f">Country</label><input id="f" maxlength="2" data-testid="field">')).toBe('country');
    expect(kindOf('<label for="f">Country</label><select id="f" data-testid="field"><option>Greece</option></select>')).toBe('country');
  });
  it('reads the name and id (camelCase, snake_case), aria-label, placeholder and the text just before it', () => {
    expect(kindOf('<input data-testid="field" name="billingFirstName">')).toBe('given-name');
    expect(kindOf('<input data-testid="field" id="user_last_name">')).toBe('family-name');
    expect(kindOf('<input data-testid="field" aria-label="Ville">')).toBe('address-level2');
    expect(kindOf('<input data-testid="field" placeholder="Your phone number">')).toBe('tel');
    expect(kindOf('<span>Postleitzahl</span><input data-testid="field">')).toBe('postal-code');
    expect(kindOf('<span id="l">Card number</span><input data-testid="field" aria-labelledby="l">')).toBe('cc-number');
    expect(kindOf('<input data-testid="field" type="text" name="password_hint">')).toBe('text');
  });
  it('knows a field’s rules', () => {
    page('<input data-testid="field" type="number" min="1" max="9" step="2" required>');
    expect(fields.constraintsOf(byTest('field'))).toMatchObject({ type: 'number', min: '1', max: '9', step: '2', required: true, multiline: false });
    page('<input data-testid="field" type="password" minlength="8" maxlength="12" pattern="\\w+">');
    expect(fields.constraintsOf(byTest('field'))).toMatchObject({ type: 'text', minLength: '8', maxLength: '12', pattern: '\\w+', required: false });
  });
});

describe('which fields it fills', () => {
  it('leaves hidden, disabled, read-only, file, search and honeypot fields alone', () => {
    page(`<form>
      <input data-testid="shown" name="email">
      <input data-testid="none" name="a" style="display:none">
      <div style="display:none"><input data-testid="in-none" name="b"></div>
      <input data-testid="invisible" name="c" style="visibility:hidden">
      <input data-testid="off-page" name="d" data-box="-9999,0,100,20">
      <input data-testid="tiny" name="e" data-box="0,0,1,1">
      <div aria-hidden="true"><input data-testid="aria-hidden" name="f"></div>
      <input data-testid="disabled" name="g" disabled>
      <fieldset disabled><input data-testid="in-disabled" name="h"></fieldset>
      <input data-testid="readonly" name="i" readonly>
      <input data-testid="hidden" type="hidden" name="j">
      <input data-testid="file" type="file" name="k">
      <input data-testid="search" type="search" name="q">
      <input data-testid="honeypot" name="website_hp">
      <input data-testid="honeypot-label" name="l" aria-label="Leave this field blank">
      <input data-testid="honeypot-class" name="m" class="hp-field honeypot">
      <input data-testid="submit" type="submit">
    </form>`);
    const reasons = Object.fromEntries([...document.querySelectorAll('[data-testid]')].map((element) => [element.dataset.testid, fields.skipReason(element)]));
    expect(reasons).toEqual({
      shown: '', none: 'hidden', 'in-none': 'hidden', invisible: 'hidden', 'off-page': 'hidden', tiny: 'hidden', 'aria-hidden': 'hidden', disabled: 'disabled', 'in-disabled': 'disabled',
      readonly: 'readonly', hidden: 'type', file: 'type', search: 'type', honeypot: 'honeypot', 'honeypot-label': 'honeypot', 'honeypot-class': 'honeypot', submit: 'type',
    });
  });
  it('fills a checkbox the page hides behind the label it draws', () => {
    page('<input data-testid="box" type="checkbox" id="terms" data-box="0,0,0,0"><label for="terms">I agree</label>');
    expect(fields.skipReason(byTest('box'))).toBe('');
  });
  it('finds fields in open shadow roots and same-origin frames, counts the frames of other sites', () => {
    page('<div data-testid="host"></div><iframe data-testid="frame"></iframe><iframe data-testid="other" src="https://other.example/"></iframe>');
    byTest('host').attachShadow({ mode: 'open' }).innerHTML = '<input data-testid="in-shadow" name="email">';
    const frame = byTest('frame');
    frame.contentDocument.body.innerHTML = '<input data-testid="in-frame" name="city">';
    vi.spyOn(frame.contentWindow.Element.prototype, 'getBoundingClientRect').mockImplementation(boxOf);
    Object.defineProperty(byTest('other'), 'contentDocument', { get: () => null });
    const found = fields.collect(document);
    expect(found.fields.map((field) => field.dataset.testid)).toEqual(['in-shadow', 'in-frame']);
    expect(found.skippedFrames).toBe(1);
    const filled = fields.fill(found.fields, generator());
    expect(filled).toHaveLength(2);
    expect(found.fields[0].value).toMatch(/@example\./);
    expect(found.fields[1].value).not.toBe('');
  });
  it('fills one form, or the fields within an element; lists the forms that have fields to fill', () => {
    page(`<form data-testid="first"><input name="a"></form>
      <form data-testid="empty"><input type="hidden" name="b"></form>
      <form data-testid="second" id="second"><input name="c"><input name="d"></form>
      <input name="e" form="second">`);
    expect(fields.formsOf(document).map((form) => form.dataset.testid)).toEqual(['first', 'second']);
    expect(fields.collect(document, { within: byTest('second') }).fields.map((field) => field.name)).toEqual(['c', 'd', 'e']);
    expect(fields.collect(document, { within: byTest('first') }).fields.map((field) => field.name)).toEqual(['a']);
  });
});

describe('setting values as typing does', () => {
  // React's value tracker in short: it sees a value set through the element's own property and ignores the input event
  // that follows (no onChange) unless the value changed under it, as a person's typing (or the browser's setter) does.
  function controlled(input, onChange) {
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    let tracked = native.get.call(input);
    Object.defineProperty(input, 'value', { configurable: true, get() { return native.get.call(this); }, set(value) { tracked = String(value); native.set.call(this, value); } });
    input.addEventListener('input', () => { const now = native.get.call(input); if (now !== tracked) { tracked = now; onChange(now); } });
  }
  it('sets the value with the browser’s own setter, so a React-style controlled field hears the change', () => {
    page('<input data-testid="field" name="email">');
    const onChange = vi.fn();
    controlled(byTest('field'), onChange);
    byTest('field').value = 'set@through.property'; // (what a naive filler does: React never hears of it)
    byTest('field').dispatchEvent(new Event('input', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
    fields.setValue(byTest('field'), 'ada@example.org');
    expect(onChange).toHaveBeenCalledWith('ada@example.org');
    expect(byTest('field').value).toBe('ada@example.org');
  });
  it('focuses, fires input and change (which bubble, as Vue, Angular and Svelte listen), then blurs', () => {
    page('<form data-testid="form"><input data-testid="field"><select data-testid="select"><option value="">-</option><option value="b">B</option></select></form>');
    const events = [];
    for (const type of ['focus', 'input', 'change', 'blur']) byTest('form').addEventListener(type, (event) => events.push(`${event.target.dataset.testid}:${type}${event instanceof InputEvent ? ':InputEvent' : ''}`), true);
    fields.setValue(byTest('field'), 'x');
    fields.setSelected(byTest('select'), ['b']);
    expect(events).toEqual(['field:focus', 'field:input:InputEvent', 'field:change', 'field:blur', 'select:focus', 'select:input', 'select:change', 'select:blur']);
    expect(byTest('select').value).toBe('b');
    expect(document.activeElement).toBe(document.body);
  });
  it('ticks with a click, as a person does; one the page stops is ticked all the same', () => {
    page('<input data-testid="box" type="checkbox"><input data-testid="stopped" type="checkbox">');
    const clicks = vi.fn();
    byTest('box').addEventListener('click', clicks);
    fields.setChecked(byTest('box'), true);
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(byTest('box').checked).toBe(true);
    fields.setChecked(byTest('box'), true);
    expect(clicks).toHaveBeenCalledTimes(1);
    byTest('stopped').addEventListener('click', (event) => event.preventDefault());
    const changes = vi.fn();
    byTest('stopped').addEventListener('change', changes);
    fields.setChecked(byTest('stopped'), true);
    expect(byTest('stopped').checked).toBe(true);
    expect(changes).toHaveBeenCalled();
  });
});

describe('filling', () => {
  const FORM = `<form data-testid="form">
    <input name="first_name" data-testid="given"><input name="last_name" data-testid="family">
    <input type="email" name="email" data-testid="email" required>
    <input name="zip" data-testid="zip" required minlength="5">
    <select name="country" data-testid="country"><option value="">Select…</option><option value="DE">Germany</option><option value="FR">France</option><option value="GR">Greece</option></select>
    <select name="size" data-testid="size" required><option value="">-- choose --</option><option value="s">S</option><option value="m" disabled>M</option><option value="l">L</option></select>
    <input type="radio" name="plan" value="basic" data-testid="basic"><input type="radio" name="plan" value="pro" data-testid="pro">
    <input type="radio" name="speed" value="slow" required><input type="radio" name="speed" value="fast">
    <input type="checkbox" name="terms" data-testid="terms" required>
    <input type="password" name="password" data-testid="password" minlength="10"><input type="password" name="password_confirm" data-testid="confirm">
    <input type="number" name="quantity" data-testid="quantity" min="1" max="5">
    <textarea name="comments" data-testid="comments"></textarea>
    <input name="website_hp" data-testid="honeypot">
    <input name="readonly" data-testid="readonly" readonly value="kept">
  </form>`;
  it('fills each field with fitting data for one made-up person in the locale', () => {
    page(FORM);
    const filled = fields.fill(fillable(), generator('fill', 'de-DE'));
    expect(byTest('email').value).toMatch(new RegExp(`^${data.latin(byTest('given').value)}\\.`));
    expect(byTest('zip').value).toMatch(/^\d{5}$/);
    expect(byTest('country').value).toBe('DE');
    expect(['s', 'l']).toContain(byTest('size').value);
    expect(byTest('form').querySelectorAll('[name="plan"]:checked')).toHaveLength(1);
    expect(byTest('form').querySelectorAll('[name="speed"]:checked')).toHaveLength(1);
    expect(byTest('terms').checked).toBe(true);
    expect(byTest('password').value.length).toBeGreaterThanOrEqual(10);
    expect(byTest('confirm').value).toBe(byTest('password').value);
    expect(Number(byTest('quantity').value)).toBeGreaterThanOrEqual(1);
    expect(Number(byTest('quantity').value)).toBeLessThanOrEqual(5);
    expect(byTest('comments').value).toMatch(/\w+.*[.!?]$/);
    expect(byTest('honeypot').value).toBe('');
    expect(byTest('readonly').value).toBe('kept');
    expect(filled).not.toContain(byTest('honeypot'));
    expect(byTest('form').checkValidity()).toBe(true);
  });
  it('fills the same with the same seed', () => {
    page(FORM);
    fields.fill(fillable(), generator('again'));
    const first = new FormData(byTest('form'));
    page(FORM);
    fields.fill(fillable(), generator('again'));
    expect([...new FormData(byTest('form'))]).toEqual([...first]);
  });
  it('with invalid values, breaks the rules the form checks', () => {
    page(FORM);
    fields.fill(fillable(), generator('bad'), { invalid: true });
    expect(byTest('email').validity.valid).toBe(false);
    expect(byTest('zip').value.length).toBeLessThan(5);
    expect(byTest('size').value).toBe('');
    expect(byTest('form').querySelectorAll('[name="speed"]:checked')).toHaveLength(0);
    expect(byTest('terms').checked).toBe(false);
    expect(byTest('password').value.length).toBeLessThan(10);
    expect(byTest('confirm').value).not.toBe(byTest('password').value);
    expect(Number(byTest('quantity').value)).toBe(6);
    expect(byTest('form').checkValidity()).toBe(false);
  });
  it('clears the form', () => {
    page(FORM);
    const all = fillable();
    fields.fill(all, generator());
    const cleared = fields.clear(all);
    expect(cleared.length).toBeGreaterThan(5);
    expect(byTest('given').value).toBe('');
    expect(byTest('country').value).toBe('');
    expect(byTest('terms').checked).toBe(false);
    expect(byTest('form').querySelectorAll(':checked:not(option)')).toHaveLength(0);
    expect(byTest('readonly').value).toBe('kept');
    expect(fields.clear(all)).toEqual([]);
  });
});

describe('a test page with a field of every kind (RoboForm’s), laid out in a grid with no labels', () => {
  const row = (label, control) => `<div class="row"><div class="col-xs-6 text-right">${label}</div><div class="col-xs-6">${control}</div></div>`;
  const select = (name, options) => `<select name="${name}" data-testid="${name}">${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select>`;
  const range = (from, to, text = String) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, text(from + i)]);
  const two = (number) => String(number).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // (name, label, what it is for)
  const TEXT_FIELDS = [
    ['01___title', 'Title', 'honorific-prefix'], ['02frstname', 'First Name', 'given-name'], ['03middle_i', 'Middle Initial', 'middle-initial'],
    ['04lastname', 'Last Name', 'family-name'], ['04fullname', 'Full Name', 'name'], ['05_company', 'Company', 'organization'],
    ['06position', 'Position', 'organization-title'], ['10address1', 'Address Line 1', 'street-address'], ['11address2', 'Address Line 2', 'address-line2'],
    ['13adr_city', 'City', 'address-level2'], ['14adrstate', 'State / Province', 'address-level1'], ['15_country', 'Country', 'country-name'],
    ['16addr_zip', 'Zip', 'postal-code'], ['20homephon', 'Home Phone', 'tel'], ['21workphon', 'Work Telephone', 'tel-work'], ['22faxphone', 'Fax', 'fax'],
    ['23cellphon', 'Cell Phone', 'tel'], ['24emailadr', 'E-mail', 'email'], ['25web_site', 'Web Site', 'url'], ['30_user_id', 'User ID', 'username'],
    ['41ccnumber', 'Credit Card Number', 'cc-number'], ['43cvc', 'Card Verification Code', 'cc-csc'], ['44cc_uname', 'Card User Name', 'cc-name'],
    ['45ccissuer', 'Card Issuing Bank', 'cc-issuer'], ['46cccstsvc', 'Card Customer Service Phone', 'tel-work'], ['60pers_sex', 'Sex', 'sex'],
    ['61pers_ssn', 'Social Security Number', 'ssn'], ['62driv_lic', 'Driver License Number', 'driver-license'], ['66pers_age', 'Age', 'age'],
    ['67birth_pl', 'Birth Place', 'birthplace'], ['68__income', 'Income', 'income'], ['71__custom', 'Custom Message', 'message'], ['72__commnt', 'Comments', 'message'],
  ];
  const SELECTS = { '40cc__type': 'cc-type', '42ccexp_mm': 'cc-exp-month', '43ccexp_yy': 'cc-exp-year', '66mm': 'bday-month', '67dd': 'bday-day', '68yy': 'bday-year' };
  const input = (name) => `<input type="${name === '31password' ? 'password' : 'text'}" size="20" name="${name}" data-testid="${name}" value="">`;
  const FORM = `<form class="container" data-testid="form"><input type="hidden" name="_form_type" value="MAIN">
    ${TEXT_FIELDS.slice(0, 20).map(([name, label]) => row(label, input(name))).join('')}
    ${row('Password', input('31password'))}
    ${row('Credit Card Type', select('40cc__type', [[0, '(Select Card Type)'], [9, 'Visa (Preferred)'], [6, 'Master Card'], [1, 'American Express'], [4, 'Discover'], [19, 'Diners Club']]))}
    ${TEXT_FIELDS.slice(20, 22).map(([name, label]) => row(label, input(name))).join('')}
    ${row('Card Expiration Date', `${select('42ccexp_mm', range(1, 12, two))} &nbsp;&nbsp; ${select('43ccexp_yy', range(2019, 2037))}`)}
    ${TEXT_FIELDS.slice(22, 28).map(([name, label]) => row(label, input(name))).join('')}
    ${row('Date Of Birth', `${select('66mm', [[0, 'Month'], ...range(1, 12, (month) => MONTHS[month - 1])])} ${select('67dd', [[0, 'Day'], ...range(1, 31, two)])} ${select('68yy', [[0, 'Year'], ...range(1920, 2030)])}`)}
    ${TEXT_FIELDS.slice(28).map(([name, label]) => row(label, input(name))).join('')}
    <p class="text-center"><input type="reset" value="Reset" data-testid="reset"></p></form>`;
  const value = (name) => byTest(name).value;

  it('knows what each field is for from the text beside it', () => {
    page(FORM);
    for (const [name, label, kind] of TEXT_FIELDS) expect(fields.classify(byTest(name)), `${name} (${label})`).toBe(kind);
    for (const [name, kind] of Object.entries(SELECTS)) expect(fields.classify(byTest(name)), name).toBe(kind);
  });
  // One test per locale: each fills the page three times (every one ~100 ms of jsdom's style work alone).
  it.each(data.LOCALE_IDS)('fills every field, the selects too, for one person whose card, birthday and age agree (%s)', (locale) => {
    for (const seed of ['roboform', 'again', 3]) {
      page(FORM);
      const made = generator(seed, locale);
      fields.fill(fillable(), made);
      for (const [name] of TEXT_FIELDS) expect(value(name), `${locale} ${name}`).not.toBe('');
      for (const name of Object.keys(SELECTS)) expect(value(name), `${locale} ${name}`).not.toBe('0');
      expect(value('03middle_i')).toMatch(/^\p{Lu}\.?$/u);
      expect(value('04fullname')).toContain(value('04lastname'));
      expect(value('15_country')).toBe(made.person().countryName);
      expect(data.luhnValid(value('41ccnumber'))).toBe(true);
      const cardType = byTest('40cc__type').selectedOptions[0].textContent;
      const PREFIXES = { 'Visa (Preferred)': /^4/, 'Master Card': /^(5[1-5]|2[2-7])/, 'American Express': /^3[47]/, Discover: /^6/, 'Diners Club': /^3[68]/ };
      expect(value('41ccnumber'), `${locale} ${cardType}`).toMatch(PREFIXES[cardType]);
      expect(value('43cvc')).toHaveLength(cardType === 'American Express' ? 4 : 3);
      expect(Number(value('43ccexp_yy')) * 12 + Number(value('42ccexp_mm'))).toBeGreaterThan(2026 * 12 + 6);
      const birthday = Date.UTC(Number(value('68yy')), Number(value('66mm')) - 1, Number(value('67dd')));
      expect(Number(value('66pers_age'))).toBe(Math.floor((Date.UTC(2026, 5, 15) - birthday) / (365.25 * 24 * 3600 * 1000)));
      expect(new Set([value('20homephon'), value('21workphon'), value('22faxphone')]).size).toBe(3);
      expect(value('31password').length).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('saved sets', () => {
  const FORM = (prefix = '') => `<form>
    <label for="${prefix}a">Email</label><input id="${prefix}a" name="email" autocomplete="email">
    <input id="${prefix}b" placeholder="City">
    <select name="tags" multiple><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select>
    <select name="size"><option value="">-</option><option value="m">M</option></select>
    <input type="radio" name="plan" value="basic"><input type="radio" name="plan" value="pro">
    <input type="checkbox" name="news" value="yes"><input type="checkbox" name="terms" value="ok">
    <input type="password" name="password">
  </form>`;
  const fill = () => {
    document.querySelector('[name="email"]').value = 'ada@example.org';
    document.querySelector('[placeholder="City"]').value = 'Thessaloniki';
    document.querySelector('[value="x"]').selected = true;
    document.querySelector('[value="z"]').selected = true;
    document.querySelector('[name="size"]').value = 'm';
    document.querySelector('[value="pro"]').checked = true;
    document.querySelector('[name="terms"]').checked = true;
    document.querySelector('[name="password"]').value = 'S3cret!pass';
  };
  it('capture the values, passwords only when asked to, checkboxes ticked or not', () => {
    page(FORM());
    fill();
    const saved = fields.capture(fillable());
    expect(saved).toEqual([
      { name: 'email', id: 'a', autocomplete: 'email', label: 'Email', type: 'text', value: 'ada@example.org' },
      { name: '', id: 'b', autocomplete: '', label: 'City', type: 'text', value: 'Thessaloniki' },
      { name: 'tags', id: '', autocomplete: '', label: '', type: 'select', values: ['x', 'z'] },
      { name: 'size', id: '', autocomplete: '', label: '', type: 'select', value: 'm' },
      { name: 'plan', id: '', autocomplete: '', label: '', type: 'radio', value: 'pro', checked: true },
      { name: 'news', id: '', autocomplete: '', label: '', type: 'checkbox', value: 'yes', checked: false },
      { name: 'terms', id: '', autocomplete: '', label: '', type: 'checkbox', value: 'ok', checked: true },
    ]);
    expect(fields.capture(fillable(), { passwords: true }).at(-1)).toMatchObject({ name: 'password', value: 'S3cret!pass' });
    expect(fields.capture(fillable(), { maxFields: 2 })).toHaveLength(2);
    expect(fields.capture(fillable(), { maxValue: 3 })[0].value).toBe('ada');
  });
  it('replay on the page drawn again (new ids, another order), each value on its field, with the events', () => {
    page(FORM());
    fill();
    const saved = fields.capture(fillable(), { passwords: true });
    page(FORM('new-').replace('<input type="radio" name="plan" value="basic"><input type="radio" name="plan" value="pro">', '<input type="radio" name="plan" value="pro"><input type="radio" name="plan" value="basic">'));
    const changes = vi.fn();
    document.addEventListener('change', changes);
    const { filled, missing } = fields.apply(fillable(), [...saved, { name: 'gone', id: 'gone', type: 'text', value: '?' }]);
    expect(missing).toBe(1);
    expect(filled).toHaveLength(saved.length);
    expect(document.querySelector('[name="email"]').value).toBe('ada@example.org');
    expect(document.querySelector('[placeholder="City"]').value).toBe('Thessaloniki');
    expect([...document.querySelector('[name="tags"]').selectedOptions].map((option) => option.value)).toEqual(['x', 'z']);
    expect(document.querySelector('[name="size"]').value).toBe('m');
    expect(document.querySelector('[name="plan"]:checked').value).toBe('pro');
    expect(document.querySelector('[name="news"]').checked).toBe(false);
    expect(document.querySelector('[name="terms"]').checked).toBe(true);
    expect(document.querySelector('[name="password"]').value).toBe('S3cret!pass');
    expect(changes.mock.calls.length).toBeGreaterThanOrEqual(6);
  });
  it('match a field by its name before its id, autocomplete and label', () => {
    page('<input data-testid="by-id" id="email"><input data-testid="by-name" name="email"><input data-testid="by-label" aria-label="E-mail">');
    expect(fields.matchScore(byTest('by-name'), { name: 'email', id: 'x', type: 'text' })).toBe(4);
    expect(fields.matchScore(byTest('by-id'), { name: 'x', id: 'email', type: 'text' })).toBe(3);
    expect(fields.matchScore(byTest('by-label'), { label: 'e mail', type: 'email' })).toBe(1);
    expect(fields.matchScore(byTest('by-name'), { name: 'email', type: 'checkbox' })).toBe(0);
    fields.apply(fillable(), [{ name: 'email', id: 'email', type: 'text', value: 'both' }]);
    expect(byTest('by-name').value).toBe('both');
    expect(byTest('by-id').value).toBe('');
  });
});
