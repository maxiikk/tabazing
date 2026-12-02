// The QR code dialog's presets (a Wi-Fi network, a contact) and how a scanned code's text is described.
import { describe, expect, it } from 'vitest';
import { contactText, describeCode, wifiText } from '../../utils/qr-presets.js';

describe('wifiText', () => {
  it('writes the network as phones join it, escaping \\ ; , : and "', () => {
    expect(wifiText({ name: 'Home;Net', password: 'a:b,"c"\\', security: 'WPA' })).toBe('WIFI:T:WPA;S:Home\\;Net;P:a\\:b\\,\\"c\\"\\\\;;');
  });
  it('an open network has no password; a hidden one says so', () => {
    expect(wifiText({ name: 'Cafe', password: 'ignored', security: 'nopass', hidden: true })).toBe('WIFI:T:nopass;S:Cafe;H:true;;');
  });
  it('an unknown security is taken as WPA', () => {
    expect(wifiText({ name: 'X', password: 'y', security: 'bogus' })).toBe('WIFI:T:WPA;S:X;P:y;;');
  });
});

describe('contactText', () => {
  it('a vCard 3.0 with CRLF lines, the last word as the family name, only the fields given', () => {
    expect(contactText({ name: 'Ada King Lovelace', phone: '+44 20', email: 'ada@example.com' }).split('\r\n')).toEqual([
      'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada King;;;', 'FN:Ada King Lovelace', 'TEL;TYPE=CELL:+44 20', 'EMAIL:ada@example.com', 'END:VCARD',
    ]);
  });
  it('escapes ; , \\ and line breaks', () => {
    const lines = contactText({ name: 'Plato', organization: 'Academy; Athens, GR', url: 'https://example.com' }).split('\r\n');
    expect(lines).toContain('N:;Plato;;;');
    expect(lines).toContain('ORG:Academy\\; Athens\\, GR');
    expect(lines).toContain('URL:https://example.com');
    expect(contactText({ name: 'A', organization: 'one\ntwo' })).toContain('ORG:one\\ntwo');
  });
});

describe('describeCode', () => {
  it('a web address is a link', () => {
    expect(describeCode(' https://example.com/a?b=c ')).toEqual({ kind: 'link', url: 'https://example.com/a?b=c' });
    expect(describeCode('javascript:alert(1)')).toEqual({ kind: 'text' });
    expect(describeCode('https://example.com and more')).toEqual({ kind: 'text' });
  });
  it('a Wi-Fi network, read back with its escapes undone', () => {
    const text = wifiText({ name: 'Home;Net', password: 'p:w', security: 'WEP' });
    expect(describeCode(text)).toEqual({ kind: 'wifi', name: 'Home;Net', password: 'p:w', security: 'WEP' });
    expect(describeCode('WIFI:S:Open;;')).toEqual({ kind: 'wifi', name: 'Open', password: '', security: 'nopass' });
  });
  it('a contact, by its full name', () => {
    expect(describeCode(contactText({ name: 'Smith, Jo' }))).toEqual({ kind: 'contact', name: 'Smith, Jo' });
  });
  it('anything else is text', () => {
    expect(describeCode('hello')).toEqual({ kind: 'text' });
    expect(describeCode('')).toEqual({ kind: 'text' });
  });
});
