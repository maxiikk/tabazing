// What a QR code can say besides plain text, as the QR code dialog's presets write it: a Wi-Fi network (the "WIFI:" text
// phones join from, ZXing's format) and a contact (a vCard 3.0, which phones offer to save). Also what a scanned code's
// text is, to show it as it should be (a link to open, a network, a contact).

/** The Wi-Fi network's securities, as the "WIFI:" text writes them ('nopass': an open network). */
export const WIFI_SECURITIES = Object.freeze(['WPA', 'WEP', 'nopass']);

// In "WIFI:" text a backslash, ; , : and " are written with a backslash before them.
const wifiEscape = (text) => String(text || '').replace(/([\\;,:"])/g, '\\$1');
/** A Wi-Fi network as a QR code's text: { name, password, security: WPA | WEP | nopass, hidden }. */
export function wifiText({ name = '', password = '', security = 'WPA', hidden = false } = {}) {
  const kind = WIFI_SECURITIES.includes(security) ? security : 'WPA';
  return `WIFI:T:${kind};S:${wifiEscape(name)};${kind === 'nopass' ? '' : `P:${wifiEscape(password)};`}${hidden ? 'H:true;' : ''};`;
}

// In a vCard a backslash, ; and , are written with a backslash before them, a line break as \n.
const vcardEscape = (text) => String(text || '').trim().replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
/** A contact as a vCard 3.0 (lines ending in CRLF): { name, phone, email, organization, url }; the name's last word is the family name. */
export function contactText({ name = '', phone = '', email = '', organization = '', url = '' } = {}) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const family = words.length > 1 ? words[words.length - 1] : '', given = words.length > 1 ? words.slice(0, -1).join(' ') : words.join(' ');
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vcardEscape(family)};${vcardEscape(given)};;;`, `FN:${vcardEscape(name)}`];
  if (String(organization).trim()) lines.push(`ORG:${vcardEscape(organization)}`);
  if (String(phone).trim()) lines.push(`TEL;TYPE=CELL:${vcardEscape(phone)}`);
  if (String(email).trim()) lines.push(`EMAIL:${vcardEscape(email)}`);
  if (String(url).trim()) lines.push(`URL:${vcardEscape(url)}`);
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

// One "WIFI:" field's value (up to the next unescaped ;), unescaped.
function wifiField(text, field) {
  const match = new RegExp(`[:;]${field}:((?:\\\\.|[^;\\\\])*)`).exec(text);
  return match ? match[1].replace(/\\(.)/g, '$1') : '';
}
/**
 * What a scanned code's text is: { kind: 'link', url } (a web address), { kind: 'wifi', name, password, security },
 * { kind: 'contact', name }, or { kind: 'text' }.
 */
export function describeCode(text) {
  const value = String(text || '').trim();
  if (/^https?:\/\/[^\s]+$/i.test(value)) return { kind: 'link', url: value };
  if (/^WIFI:/i.test(value)) return { kind: 'wifi', name: wifiField(value, 'S'), password: wifiField(value, 'P'), security: wifiField(value, 'T') || 'nopass' };
  if (/^BEGIN:VCARD/i.test(value)) {
    const match = /^FN[^:\r\n]*:(.*)$/im.exec(value);
    return { kind: 'contact', name: match ? match[1].replace(/\\(.)/g, '$1').trim() : '' };
  }
  return { kind: 'text' };
}
