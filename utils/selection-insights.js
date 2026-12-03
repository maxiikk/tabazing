// What text selected on a page is, besides words: the selection toolbar's line of "insights" (highlighter.js). An amount in
// units of one system, shown in the other's (5 mi → 8.05 km, 72 °F → 22.2 °C, 5′11″ → 180 cm); an amount of money (in your
// currency, with the background's rates); a date as a Unix time or ISO 8601 (in your time zone, and how long ago); a JSON
// Web Token, Base64, URL-encoded text, HTML entities, JSON (decoded, pretty-printed); a CSS colour (in its other notations);
// a sum (its result); an address that isn't a link (to open).
//
// selectionInsights() runs in the page (the background injects it before highlighter.js, as highlightAnchoring()): it
// refers to nothing outside itself. With `install`, it is kept as window.__tabazingInsights.
export function selectionInsights(install = false) {
  const SHORT = 80; // longer: prose, not an amount, a date, a colour or a sum
  const LONG = 20000; // longer: not looked at at all

  // ---------------------------------------------------------------- numbers
  const VULGAR = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };
  const NUMBER = String.raw`[-−]?(?:\d[\d.,\u00a0\u202f' ]*\d|\d)(?:\s*[½⅓⅔¼¾⅕⅛⅜⅝⅞]|\s+\d+\/\d+)?|[½⅓⅔¼¾⅕⅛⅜⅝⅞]|\d+\/\d+`;
  const commaDecimals = (lang) => { try { return (1.5).toLocaleString(lang).includes(','); } catch { return false; } };
  // "1,234.5", "1.234,5", "1 234,5", "3½", "1 1/2", "−4" as a number (NaN when it is none). One comma (or dot) with three
  // digits after it groups thousands, unless the page's language writes decimals with it.
  function parseNumber(raw, decimalComma = false) {
    let text = String(raw).replace(/−/g, '-').trim();
    let extra = 0;
    const vulgar = /[½⅓⅔¼¾⅕⅛⅜⅝⅞]$/.exec(text);
    if (vulgar) { extra = VULGAR[vulgar[0]]; text = text.slice(0, -1).trim(); }
    const fraction = !vulgar && /(?:^|\s)(\d+)\/(\d+)$/.exec(text);
    if (fraction) { if (Number(fraction[2]) === 0) return NaN; extra = Number(fraction[1]) / Number(fraction[2]); text = text.slice(0, fraction.index).trim(); }
    if (!text) return extra || NaN;
    const negative = text.startsWith('-');
    if (negative) text = text.slice(1);
    text = text.replace(/[\s\u00a0\u202f']/g, '');
    const commas = (text.match(/,/g) || []).length, dots = (text.match(/\./g) || []).length;
    let decimal = null;
    if (commas && dots) decimal = text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.';
    else if (commas === 1) decimal = /,\d{3}$/.test(text) && !decimalComma ? null : ',';
    else if (dots === 1) decimal = /\.\d{3}$/.test(text) && decimalComma ? null : '.';
    const group = decimal === ',' ? '.' : decimal === '.' ? ',' : commas ? ',' : '.';
    text = text.split(group).join('');
    if (decimal === ',') text = text.replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(text)) return NaN;
    const value = Number(text) + extra;
    return negative ? -value : value;
  }
  // As many digits as say it well: 8.05, 42.16, 0.0123, 12,346.
  const digits = (value) => Math.min(21, Math.max(3, Math.floor(Math.log10(Math.abs(value) || 1)) + 2));
  const formatNumber = (value, lang, options = {}) => new Intl.NumberFormat(lang, { maximumSignificantDigits: digits(value), ...options }).format(value);

  // ---------------------------------------------------------------- units
  // Each: its dimension, its size in the dimension's base (m, kg, L, m/s, m²; temperatures apart), its system, its name
  // for Intl.NumberFormat (none: written with its symbol), and how it is written.
  const UNITS = {
    millimeter: { dimension: 'length', size: 0.001, system: 'metric', intl: 'millimeter', names: ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'] },
    centimeter: { dimension: 'length', size: 0.01, system: 'metric', intl: 'centimeter', names: ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'] },
    meter: { dimension: 'length', size: 1, system: 'metric', intl: 'meter', names: ['m', 'meter', 'meters', 'metre', 'metres'] },
    kilometer: { dimension: 'length', size: 1000, system: 'metric', intl: 'kilometer', names: ['km', 'kms', 'kilometer', 'kilometers', 'kilometre', 'kilometres'] },
    inch: { dimension: 'length', size: 0.0254, system: 'imperial', intl: 'inch', names: ['in', 'inch', 'inches', '"', '″'] },
    foot: { dimension: 'length', size: 0.3048, system: 'imperial', intl: 'foot', names: ['ft', 'foot', 'feet', "'", '′'] },
    yard: { dimension: 'length', size: 0.9144, system: 'imperial', intl: 'yard', names: ['yd', 'yds', 'yard', 'yards'] },
    mile: { dimension: 'length', size: 1609.344, system: 'imperial', intl: 'mile', names: ['mi', 'mile', 'miles'] },
    gram: { dimension: 'mass', size: 0.001, system: 'metric', intl: 'gram', names: ['g', 'gr', 'gram', 'grams', 'gramme', 'grammes'] },
    kilogram: { dimension: 'mass', size: 1, system: 'metric', intl: 'kilogram', names: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes'] },
    ounce: { dimension: 'mass', size: 0.028349523125, system: 'imperial', intl: 'ounce', names: ['oz', 'ounce', 'ounces'] },
    pound: { dimension: 'mass', size: 0.45359237, system: 'imperial', intl: 'pound', names: ['lb', 'lbs', 'pound', 'pounds'] },
    stone: { dimension: 'mass', size: 6.35029318, system: 'imperial', intl: 'stone', names: ['stone', 'stones'] },
    milliliter: { dimension: 'volume', size: 0.001, system: 'metric', intl: 'milliliter', names: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'] },
    liter: { dimension: 'volume', size: 1, system: 'metric', intl: 'liter', names: ['l', 'lt', 'liter', 'liters', 'litre', 'litres'] },
    fluidOunce: { dimension: 'volume', size: 0.0295735295625, system: 'imperial', intl: 'fluid-ounce', names: ['fl oz', 'fl. oz.', 'fl.oz.', 'floz', 'fluid ounce', 'fluid ounces'] },
    teaspoon: { dimension: 'volume', size: 0.00492892159375, system: 'imperial', names: ['tsp', 'teaspoon', 'teaspoons'] },
    tablespoon: { dimension: 'volume', size: 0.01478676478125, system: 'imperial', names: ['tbsp', 'tablespoon', 'tablespoons'] },
    cup: { dimension: 'volume', size: 0.2365882365, system: 'imperial', names: ['cup', 'cups'] },
    pint: { dimension: 'volume', size: 0.473176473, system: 'imperial', names: ['pt', 'pint', 'pints'] },
    quart: { dimension: 'volume', size: 0.946352946, system: 'imperial', names: ['qt', 'quart', 'quarts'] },
    gallon: { dimension: 'volume', size: 3.785411784, system: 'imperial', intl: 'gallon', names: ['gal', 'gallon', 'gallons'] },
    kilometerPerHour: { dimension: 'speed', size: 1 / 3.6, system: 'metric', intl: 'kilometer-per-hour', names: ['km/h', 'kmh', 'kph', 'kmph', 'km/hr'] },
    meterPerSecond: { dimension: 'speed', size: 1, system: 'metric', intl: 'meter-per-second', names: ['m/s', 'mps'] },
    milePerHour: { dimension: 'speed', size: 0.44704, system: 'imperial', intl: 'mile-per-hour', names: ['mph', 'mi/h'] },
    knot: { dimension: 'speed', size: 1852 / 3600, system: 'imperial', names: ['kn', 'kt', 'kts', 'knot', 'knots'] },
    squareMeter: { dimension: 'area', size: 1, system: 'metric', symbol: 'm²', names: ['m²', 'm2', 'sq m', 'sqm', 'square meter', 'square meters', 'square metre', 'square metres'] },
    squareKilometer: { dimension: 'area', size: 1e6, system: 'metric', symbol: 'km²', names: ['km²', 'km2', 'sq km', 'square kilometer', 'square kilometers', 'square kilometre', 'square kilometres'] },
    hectare: { dimension: 'area', size: 1e4, system: 'metric', intl: 'hectare', names: ['ha', 'hectare', 'hectares'] },
    squareFoot: { dimension: 'area', size: 0.09290304, system: 'imperial', symbol: 'ft²', names: ['ft²', 'ft2', 'sq ft', 'sqft', 'square foot', 'square feet'] },
    squareMile: { dimension: 'area', size: 2589988.110336, system: 'imperial', symbol: 'mi²', names: ['mi²', 'mi2', 'sq mi', 'square mile', 'square miles'] },
    acre: { dimension: 'area', size: 4046.8564224, system: 'imperial', intl: 'acre', names: ['ac', 'acre', 'acres'] },
    celsius: { dimension: 'temperature', system: 'metric', intl: 'celsius', names: ['°c', '℃', 'celsius', 'degrees celsius', 'degree celsius', 'c'] },
    fahrenheit: { dimension: 'temperature', system: 'imperial', intl: 'fahrenheit', names: ['°f', '℉', 'fahrenheit', 'degrees fahrenheit', 'degree fahrenheit', 'f'] },
    kelvin: { dimension: 'temperature', system: 'metric', names: ['kelvin', 'kelvins'] },
  };
  const UNIT_NAMES = new Map();
  for (const [id, unit] of Object.entries(UNITS)) for (const name of unit.names) UNIT_NAMES.set(name, id);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const UNIT_PATTERN = [...UNIT_NAMES.keys()].sort((first, second) => second.length - first.length).map(escape).join('|');
  const QUANTITY = new RegExp(`^(${NUMBER})\\s*(${UNIT_PATTERN})\\.?$`, 'i');
  const FEET_INCHES = /^(\d+)\s*(?:'|′|ft\.?|feet|foot)\s*(\d+(?:[.,]\d+)?)\s*(?:"|″|in\.?|inch|inches)?$/i;

  function formatUnit(value, id, lang) {
    const unit = UNITS[id];
    if (unit.intl) { try { return new Intl.NumberFormat(lang, { style: 'unit', unit: unit.intl, unitDisplay: 'short', maximumSignificantDigits: digits(value) }).format(value); } catch {} }
    return formatNumber(value, lang) + ' ' + (unit.symbol || unit.names[0]);
  }
  const feetAndInches = (meters, lang) => {
    let feet = Math.floor(meters / 0.3048), inches = Math.round((meters - feet * 0.3048) / 0.0254);
    if (inches === 12) { feet++; inches = 0; }
    return formatUnit(feet, 'foot', lang) + ' ' + formatUnit(inches, 'inch', lang);
  };
  // Into the other system, in the unit that reads best for the amount.
  function otherUnit(base, unit) {
    const size = Math.abs(base);
    const metric = unit.system === 'metric';
    switch (unit.dimension) {
      case 'length': return metric ? (size < 0.3048 ? 'inch' : size < 1609.344 ? 'foot' : 'mile') : (size < 0.01 ? 'millimeter' : size < 1 ? 'centimeter' : size < 1000 ? 'meter' : 'kilometer');
      case 'mass': return metric ? (size < 0.45359237 ? 'ounce' : 'pound') : (size < 1 ? 'gram' : 'kilogram');
      case 'volume': return metric ? (size < 3.785411784 ? 'fluidOunce' : 'gallon') : (size < 1 ? 'milliliter' : 'liter');
      case 'speed': return metric ? 'milePerHour' : 'kilometerPerHour';
      case 'area': return metric ? (size < 4046.8564224 ? 'squareFoot' : size < 2589988.110336 ? 'acre' : 'squareMile') : (size < 1e4 ? 'squareMeter' : size < 1e6 ? 'hectare' : 'squareKilometer');
      default: return null;
    }
  }
  function unitInsight(text, lang, decimalComma) {
    const normal = text.replace(/[°º]\s*/g, '°').replace(/\s+/g, ' ').trim();
    const height = FEET_INCHES.exec(normal);
    if (height) {
      const meters = Number(height[1]) * 0.3048 + parseNumber(height[2], decimalComma) * 0.0254;
      if (!Number.isFinite(meters)) return null;
      return { kind: 'unit', from: feetAndInches(meters, lang), value: formatUnit(meters * 100, 'centimeter', lang) };
    }
    const match = QUANTITY.exec(normal);
    if (!match) return null;
    const written = match[2];
    const id = UNIT_NAMES.get(written.toLowerCase());
    if (!id) return null;
    if (written === 'c' || written === 'f') return null; // (a bare C or F only in capitals: "30C", "86 F")
    const amount = parseNumber(match[1], decimalComma);
    if (!Number.isFinite(amount)) return null;
    const unit = UNITS[id];
    if (unit.dimension === 'temperature') {
      const celsius = id === 'celsius' ? amount : id === 'fahrenheit' ? (amount - 32) * 5 / 9 : amount - 273.15;
      const to = id === 'celsius' ? 'fahrenheit' : 'celsius';
      const value = to === 'fahrenheit' ? celsius * 9 / 5 + 32 : celsius;
      const format = (number, unitId) => { try { return new Intl.NumberFormat(lang, { style: 'unit', unit: unitId, maximumFractionDigits: 1 }).format(number); } catch { return number.toFixed(1); } };
      return { kind: 'unit', from: id === 'kelvin' ? formatNumber(amount, lang) + ' K' : format(amount, id), value: format(value, to) };
    }
    const base = amount * unit.size;
    const from = unit.intl ? formatUnit(amount, id, lang) : normal; // (cups, pints, knots: as written)
    if (unit.dimension === 'length' && unit.system === 'metric' && base >= 0.5 && base <= 2.5) return { kind: 'unit', from, value: feetAndInches(base, lang) }; // (a height)
    const to = otherUnit(base, unit);
    return to ? { kind: 'unit', from, value: formatUnit(base / UNITS[to].size, to, lang) } : null;
  }

  // ---------------------------------------------------------------- money
  const SYMBOLS = [['US$', 'USD'], ['CA$', 'CAD'], ['C$', 'CAD'], ['AU$', 'AUD'], ['A$', 'AUD'], ['NZ$', 'NZD'], ['HK$', 'HKD'], ['S$', 'SGD'], ['R$', 'BRL'],
    ['MX$', 'MXN'], ['$', 'USD'], ['€', 'EUR'], ['£', 'GBP'], ['¥', 'JPY'], ['₹', 'INR'], ['₩', 'KRW'], ['₺', 'TRY'], ['₪', 'ILS'], ['₱', 'PHP'], ['฿', 'THB'],
    ['₫', 'VND'], ['₴', 'UAH'], ['₽', 'RUB'], ['₦', 'NGN'], ['zł', 'PLN'], ['Kč', 'CZK'], ['Ft', 'HUF'], ['lei', 'RON'], ['CHF', 'CHF'], ['Fr.', 'CHF']];
  const SYMBOL_CODES = new Map(SYMBOLS.map(([symbol, code]) => [symbol.toLowerCase(), code]));
  const CODES = (() => { try { return new Set(Intl.supportedValuesOf('currency')); } catch { return new Set(); } })();
  const SYMBOL_PATTERN = SYMBOLS.map(([symbol]) => escape(symbol)).join('|');
  const SCALE = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, mn: 1e6, bn: 1e9, B: 1e9 };
  const MONEY_BEFORE = new RegExp(`^(${SYMBOL_PATTERN}|[A-Z]{3})\\s*(${NUMBER})\\s*(k|K|M|mn|bn|B)?$`);
  const MONEY_AFTER = new RegExp(`^(${NUMBER})\\s*(k|K|M|mn|bn|B)?\\s*(${SYMBOL_PATTERN}|[A-Z]{3})$`);
  const currencyOf = (written) => (/^[A-Z]{3}$/.test(written) ? (CODES.has(written) ? written : null) : SYMBOL_CODES.get(written.toLowerCase()) || null);
  function moneyInsight(text, decimalComma) {
    const normal = text.replace(/\s+/g, ' ').trim();
    let match = MONEY_BEFORE.exec(normal), code, number, scale;
    if (match) [, code, number, scale] = match;
    else if ((match = MONEY_AFTER.exec(normal))) [, number, scale, code] = match;
    else return null;
    const currency = currencyOf(code);
    const amount = parseNumber(number, decimalComma) * (scale ? SCALE[scale] : 1);
    return currency && Number.isFinite(amount) ? { kind: 'currency', amount, currency } : null;
  }
  function money(amount, currency, lang) {
    try { return new Intl.NumberFormat(lang, { style: 'currency', currency, maximumFractionDigits: Math.abs(amount) >= 100 ? 0 : 2 }).format(amount); } catch { return formatNumber(amount, lang) + ' ' + currency; }
  }

  // ---------------------------------------------------------------- dates
  const ISO_ZONED = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
  const EARLIEST = Date.UTC(2001, 8, 9), LATEST = Date.UTC(2040, 0, 1); // (a Unix time of ten digits; most other ten-digit numbers fall outside)
  function relative(milliseconds, lang, now = Date.now()) {
    const seconds = (milliseconds - now) / 1000;
    const steps = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
    const [unit, size] = steps.find(([, length]) => Math.abs(seconds) >= length) || steps[steps.length - 1];
    try { return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(Math.round(seconds / size), unit); } catch { return ''; }
  }
  function timeInsight(text, lang, now) {
    let milliseconds = NaN;
    if (/^\d{10}$/.test(text)) milliseconds = Number(text) * 1000;
    else if (/^\d{13}$/.test(text)) milliseconds = Number(text);
    else if (ISO_ZONED.test(text)) milliseconds = Date.parse(text.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (!Number.isFinite(milliseconds) || milliseconds < EARLIEST || milliseconds >= LATEST) return null;
    let value;
    try { value = new Intl.DateTimeFormat(lang, { dateStyle: 'full', timeStyle: 'medium' }).format(milliseconds); } catch { value = new Date(milliseconds).toString(); }
    return { kind: 'time', value, caption: relative(milliseconds, lang, now), copy: new Date(milliseconds).toISOString() };
  }

  // ---------------------------------------------------------------- decoding
  const utf8 = (bytes) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; } };
  function fromBase64(text) {
    const standard = text.replace(/-/g, '+').replace(/_/g, '/');
    const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
    try { return utf8(Uint8Array.from(atob(padded), (character) => character.charCodeAt(0))); } catch { return null; }
  }
  // Text a person would read: no control characters but line breaks and tabs, and most of it not replacement characters.
  const readable = (text) => !!text && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text) && (text.match(/\uFFFD/g) || []).length <= text.length * 0.02;
  const pretty = (text) => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? JSON.stringify(value, null, 2) : null; } catch { return null; } };
  const firstLine = (text, length = 160) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > length ? line.slice(0, length - 1) + '…' : line; };
  function decoded(kind, text) {
    const json = pretty(text);
    return { kind, value: firstLine(text), detail: json || text, copy: json || text };
  }
  function jwtInsight(text) {
    const match = /^(eyJ[\w-]*)\.(eyJ[\w-]*)\.([\w-]*)$/.exec(text);
    if (!match) return null;
    let header, payload;
    try { header = JSON.parse(fromBase64(match[1])); payload = JSON.parse(fromBase64(match[2])); } catch { return null; }
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;
    const detail = JSON.stringify({ header, payload }, null, 2);
    const parts = [typeof header.alg === 'string' ? header.alg : '', typeof payload.sub === 'string' || typeof payload.sub === 'number' ? 'sub ' + payload.sub : '',
      typeof payload.iss === 'string' ? payload.iss : ''].filter(Boolean);
    return { kind: 'jwt', value: firstLine(parts.join(' · ') || JSON.stringify(payload)), expires: Number.isFinite(payload.exp) ? payload.exp * 1000 : null, detail, copy: detail };
  }
  function base64Insight(text) {
    if (text.length < 8 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(text) || (text.length % 4 === 1)) return null;
    if (/^[A-Za-z]+$/.test(text) && text.length < 16) return null; // (a word)
    if (/^\d+$/.test(text) || /^[0-9a-f]+$/i.test(text)) return null; // (a number, hex)
    const plain = fromBase64(text);
    return plain && plain.trim().length >= 3 && readable(plain) ? decoded('base64', plain) : null;
  }
  function urlInsight(text) {
    if (!/%[0-9a-f]{2}/i.test(text)) return null;
    let out;
    try { out = decodeURIComponent(text.includes('=') ? text.replace(/\+/g, ' ') : text); } catch { return null; }
    return out !== text && readable(out) ? decoded('url', out) : null;
  }
  function htmlInsight(text) {
    if (!/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i.test(text) || typeof DOMParser !== 'function') return null;
    const out = new DOMParser().parseFromString('<!doctype html><body>' + text.replace(/</g, '&lt;'), 'text/html').body.textContent; // (an inert document: nothing in it runs)
    return out && out !== text ? decoded('html', out) : null;
  }
  function jsonInsight(text) {
    if (!/^[[{][\s\S]*[\]}]$/.test(text)) return null;
    let value;
    try { value = JSON.parse(text); } catch { return null; }
    if (!value || typeof value !== 'object') return null;
    const detail = JSON.stringify(value, null, 2);
    return { kind: 'json', value: firstLine(JSON.stringify(value)), detail, copy: detail };
  }

  // ---------------------------------------------------------------- colours
  const hexOf = (red, green, blue) => '#' + [red, green, blue].map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('');
  function hslOf(red, green, blue) {
    const [r, g, b] = [red, green, blue].map((part) => part / 255);
    const most = Math.max(r, g, b), least = Math.min(r, g, b), lightness = (most + least) / 2, spread = most - least;
    if (!spread) return [0, 0, Math.round(lightness * 100)];
    const saturation = spread / (1 - Math.abs(2 * lightness - 1));
    const hue = most === r ? ((g - b) / spread + 6) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
    return [Math.round(hue * 60), Math.round(saturation * 100), Math.round(lightness * 100)];
  }
  function rgbOfHsl(hue, saturation, lightness) {
    const s = saturation / 100, l = lightness / 100;
    const channel = (offset) => { const k = (offset + hue / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return [channel(0), channel(8), channel(4)];
  }
  function colorInsight(text) {
    const lower = text.toLowerCase().replace(/\s+/g, ' ').trim();
    let rgb = null, written = null;
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(lower);
    if (hex) {
      const full = hex[1].length <= 4 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1];
      rgb = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
      written = 'hex';
    }
    const numbers = (inside) => inside.split(/[\s,/]+/).filter(Boolean);
    const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(lower);
    if (rgbMatch) {
      const parts = numbers(rgbMatch[1]);
      if (parts.length < 3 || parts.length > 4) return null;
      rgb = parts.slice(0, 3).map((part) => (part.endsWith('%') ? parseFloat(part) * 2.55 : parseFloat(part)));
      written = 'rgb';
    }
    const hslMatch = /^hsla?\(([^)]+)\)$/.exec(lower);
    if (hslMatch) {
      const parts = numbers(hslMatch[1]);
      if (parts.length < 3 || parts.length > 4) return null;
      rgb = rgbOfHsl(parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2]));
      written = 'hsl';
    }
    if (!rgb || rgb.some((part) => !Number.isFinite(part) || part < 0 || part > 255.5)) return null;
    const swatch = hexOf(...rgb);
    const [hue, saturation, lightness] = hslOf(...rgb.map(Math.round));
    const ways = { hex: swatch, rgb: `rgb(${rgb.map(Math.round).join(' ')})`, hsl: `hsl(${hue} ${saturation}% ${lightness}%)` };
    const others = Object.entries(ways).filter(([way]) => way !== written).map(([, value]) => value);
    return { kind: 'color', swatch, value: others.join(' · '), copy: others[0] };
  }

  // ---------------------------------------------------------------- sums
  // + − × ÷ ^ and brackets, without eval: null when it isn't a sum (one number, a date, a phone number, a fraction).
  function sumInsight(text, lang, decimalComma) {
    const source = text.replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').trim();
    if (!/^[\d\s.,+\-*/^()]+$/.test(source) || !/\d\s*[+\-*/^]\s*[\d(.-]/.test(source)) return null;
    if (/^\d+(?:[-/.]\d+)+$/.test(source)) return null; // (a date, a phone number, a version, a fraction: no spaces, - / . only)
    const tokens = [];
    const reader = /\s*(?:(\d[\d,.]*\d|\d)|([+\-*/^()]))/y;
    let at = 0;
    while (at < source.length) {
      reader.lastIndex = at;
      const match = reader.exec(source);
      if (!match) { if (/^\s*$/.test(source.slice(at))) break; return null; }
      at = reader.lastIndex;
      if (match[1]) { const number = parseNumber(match[1], decimalComma); if (!Number.isFinite(number)) return null; tokens.push(number); } else tokens.push(match[2]);
    }
    if (tokens.filter((token) => typeof token === 'number').length < 2) return null;
    let next = 0;
    const peek = () => tokens[next];
    function primary() {
      const token = tokens[next++];
      if (typeof token === 'number') return token;
      if (token === '-') return -power();
      if (token === '+') return power();
      if (token === '(') { const value = sum(); if (tokens[next++] !== ')') throw new Error('bracket'); return value; }
      throw new Error('token');
    }
    function power() { const base = primary(); if (peek() === '^') { next++; return base ** power(); } return base; }
    function product() {
      let value = power();
      while (peek() === '*' || peek() === '/') { const operator = tokens[next++]; const right = power(); value = operator === '*' ? value * right : value / right; }
      return value;
    }
    function sum() {
      let value = product();
      while (peek() === '+' || peek() === '-') { const operator = tokens[next++]; const right = product(); value = operator === '+' ? value + right : value - right; }
      return value;
    }
    let value;
    try { value = sum(); } catch { return null; }
    if (next !== tokens.length || !Number.isFinite(value)) return null;
    const shown = new Intl.NumberFormat(lang, { maximumFractionDigits: 10 }).format(value);
    return { kind: 'math', value: '= ' + shown, copy: String(Math.round(value * 1e10) / 1e10) };
  }

  // ---------------------------------------------------------------- links
  const TOP_DOMAINS = /\.(?:com|org|net|io|dev|app|ai|co|edu|gov|info|me|tv|xyz|site|online|blog|shop|uk|us|eu|de|fr|it|es|gr|ro|ru|il|nl|ch|at|be|se|no|dk|fi|pl|pt|cz|ca|au|nz|jp|cn|in|br|mx)$/i;
  function linkInsight(text) {
    if (/\s/.test(text) || text.includes('@') || text.length > 2000) return null;
    const schemed = /^https?:\/\//i.test(text);
    if (!schemed && !/^(?:www\.)?[\w-]+(?:\.[\w-]+)+(?:[/?#]\S*)?$/i.test(text)) return null;
    let url;
    try { url = new URL(schemed ? text : 'https://' + text); } catch { return null; }
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || !/[a-z]{2,}$/i.test(url.hostname)) return null;
    if (!schemed && !/^www\./i.test(text) && !/[/?#]/.test(text) && !TOP_DOMAINS.test(url.hostname)) return null; // ("file.txt", "v1.2")
    return { kind: 'link', url: url.href, value: firstLine(url.host + (url.pathname === '/' ? '' : url.pathname) + url.search, 80) };
  }

  /** What the selected text is ([] for words): the most telling first. `lang`: the page's (how its numbers are written,
   * and how the answers are). */
  function find(raw, { lang = 'en', now = Date.now() } = {}) {
    const text = String(raw || '').trim();
    if (!text || text.length > LONG) return [];
    const decimalComma = commaDecimals(lang);
    const found = [jwtInsight(text), jsonInsight(text)];
    if (!found.some(Boolean)) found.push(base64Insight(text), urlInsight(text), htmlInsight(text));
    if (text.length <= SHORT) {
      found.push(timeInsight(text, lang, now), moneyInsight(text, decimalComma), unitInsight(text, lang, decimalComma), colorInsight(text), sumInsight(text, lang, decimalComma));
      if (!found.some(Boolean)) found.push(linkInsight(text));
    }
    return found.filter(Boolean);
  }

  const api = { find, money, relative, parseNumber };
  if (install) { window.__tabazingInsights = api; return true; }
  return api;
}
