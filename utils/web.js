// What a search box does with typed text: something that looks like an address opens as one, anything
// else is searched on Google. Used by the switcher's search box and the command palette.

/** A Google search for `text`. */
export const googleUrl = (text) => 'https://www.google.com/search?q=' + encodeURIComponent(text);

/** The address `s` stands for ("example.com" -> "https://example.com"), or null if it doesn't look like one. */
export function asUrl(text) {
  if (!text || /\s/.test(text)) return null;
  if (/^[a-z][\w+.-]*:\/\//i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(text)) return 'http://' + text;
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(text)) return 'https://' + text;
  return null;
}

// "Open links…": every address in a pasted text. One with its scheme (http, https, file) counts wherever it is; one
// without ("example.com/page", "www.example.org", "localhost:3000") counts as a word of its own when it has a path, starts
// with "www." or ends in one of these common domains, so that "index.html", "README.md", "Node.js", "main.rs", "libc.so"
// or "e.g." don't (no "rs" or "so" here: they are file names far more often than sites).
const LINK_DOMAINS = new Set(['com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'io', 'dev', 'app', 'ai', 'co', 'me', 'tv', 'ly', 'gg', 'xyz',
  'site', 'online', 'tech', 'cloud', 'page', 'blog', 'shop', 'store', 'news', 'wiki', 'pro', 'eu', 'us', 'uk', 'de', 'fr', 'it', 'es', 'nl', 'ru', 'gr', 'ro',
  'il', 'ca', 'au', 'nz', 'jp', 'cn', 'kr', 'tw', 'hk', 'sg', 'in', 'br', 'mx', 'ar', 'za', 'ch', 'at', 'be', 'se', 'no', 'dk', 'fi', 'is', 'ie', 'pl', 'cz',
  'sk', 'hu', 'pt', 'tr', 'ua', 'bg', 'hr', 'si', 'lt', 'lv', 'ee', 'lu', 'cy']);
// What is never part of an address written in a text, whatever its language: quotation marks and guillemets (“…”, „…“,
// ‘…’, «…», ‹…›, 「…」, 『…』), the ellipsis, and the commas, stops and other marks of Arabic and East Asian sentences
// (an address copied from the browser has them percent-encoded).
const NOT_IN_LINK = '“”„‟‘’‚‛«»‹›「」『』…،؛؟。、，；：！？';
// An address with its scheme, or else a word up to the next one (the capture: it may be an address without its scheme).
// An address goes up to a comma, semicolon, bar or quote that another one follows straight away (a list without spaces:
// "a,b", "'a','b'"); one inside it ("web.archive.org/web/2024/https://…", "?url=https://…") stays part of it. An
// apostrophe is part of an address ("Schindler's_List"), not of a word without a scheme ("l'exemple.fr").
const LINK_OR_WORD = new RegExp(`(?:https?|file)://(?:(?![,;|']+(?:https?|file)://)[^\\s<>"\`${NOT_IN_LINK}])+|((?:(?!(?:https?|file)://)[^\\s<>"'\`,;|()[\\]{}${NOT_IN_LINK}])+)`, 'gi');
// What isn't part of an address: around it in a text (punctuation after it, brackets round it), not inside it. An
// apostrophe in its host is the sentence's ("https://example.com's page"): the address ends there.
const trimLink = (word) => {
  let link = word.replace(/^[(<[{'"]+/, '').replace(/^([a-z]+:\/\/[^/?#']*)'[^]*$/i, '$1');
  for (;;) {
    const last = link.slice(-1);
    const unbalanced = (open) => link.split(open).length < link.split(last).length; // more closing brackets than opening ones
    if (/[.,;:!?'"*]/.test(last) || (last === ')' && unbalanced('(')) || (last === ']' && unbalanced('[')) || (last === '}' && unbalanced('{')) || last === '>') link = link.slice(0, -1);
    else return link;
  }
};
// A word without a scheme that is an address (as the search box would open it: asUrl), and one that is meant as one.
function bareLink(word) {
  const url = asUrl(word);
  if (!url || /^[a-z][\w+.-]*:\/\//i.test(word)) return null;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})/i.test(word)) return /^localhost$/i.test(word) ? null : url; // ("localhost" alone is a word)
  if (/^www\./i.test(word) || /^[^/?#]+[/?#]/.test(word)) return url;
  return LINK_DOMAINS.has(word.replace(/[:/?#].*$/, '').split('.').pop().toLowerCase()) ? url : null;
}
/**
 * Every web address in `text` (http, https and file ones, and those written without "https://"), each once, in order.
 * `files: false` leaves out the file: ones (where the browser won't open them for the extension).
 */
export function linksIn(text, { files = true } = {}) {
  const out = [], seen = new Set();
  for (const [match, word] of String(text || '').matchAll(LINK_OR_WORD)) {
    const link = word === undefined ? trimLink(match) : bareLink(trimLink(word));
    let parsed;
    try { parsed = link && new URL(link); } catch { continue; }
    if (!parsed || !(/^https?:$/.test(parsed.protocol) ? parsed.hostname : files && parsed.protocol === 'file:') || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    out.push(parsed.href);
  }
  return out;
}
