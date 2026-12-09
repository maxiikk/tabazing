// Download gallery…: the link to a gallery's next page, found in one of its pages (a Document: DOMParser's, in the offscreen
// document or Firefox's background, or the page itself). Pure DOM reading, no browser APIs. In this order:
//   1. the Next button the user picked (its selector): the link it is, or holds, or is in;
//   2. <link rel="next">, then <a rel="next">;
//   3. a link whose label (aria-label, title, its text) says "next" in one of the extension's languages or in English ("Next",
//      "Older posts", "Επόμενη", "Weiter", "Suivant", "Siguiente", "Далее", "التالي", "הבא", "Următoarea" …), or is just "›",
//      "»", "→" (never one that says "previous", "first" or "last");
//   4. pagination: the current page's number (aria-current, a "current" / "active" class) and the link to the number after it;
//   5. the address: the link to this address with its page number one higher (?page=N, &p=N, /page/N/, /page-N);
//   6. a guess, when this address has such a number and no link was found: the same address with the number one higher (the
//      crawl stops when that page brings nothing new).
// What it gives: { url, via: 'selector' | 'rel' | 'label' | 'number' | 'address' | 'guess' } or null.

const fold = (text) => String(text || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Words that say "next" (folded: no accents, lower case): English and the extension's languages.
const NEXT_WORDS = new Set([
  'next', 'older', 'forward', 'nextpage', // en
  'επομενη', 'επομενο', 'επομενες', 'επομενα', 'παλαιοτερα', 'παλαιοτερες', 'παλιοτερα', // el
  'weiter', 'nachste', 'nachster', 'nachstes', 'naechste', 'altere', 'aeltere', 'vorwarts', // de
  'successiva', 'successivo', 'successive', 'avanti', 'prossima', 'prossimo', // it
  'suivant', 'suivante', 'suivantes', 'anciens', 'anciennes', // fr
  'siguiente', 'siguientes', 'proxima', 'proximo', 'antiguos', 'antiguas', // es
  'следующая', 'следующие', 'следующии', 'следующая страница', 'далее', 'вперед', 'дальше', 'старые', 'старее', // ru (ё and й fold to е and и)
  'التالي', 'التالية', 'التالى', 'اللاحق', // ar
  'הבא', 'הבאה', 'הבאים', 'קדימה', // he
  'urmatoarea', 'urmator', 'urmatorul', 'urmatoare', 'inainte', // ro
]);
// Words that say "previous", "first" or "last": a label with one of them is never the next page.
const NOT_NEXT_WORDS = new Set([
  'prev', 'previous', 'back', 'newer', 'first', 'last', 'latest', 'newest', 'start',
  'προηγουμενη', 'προηγουμενο', 'πισω', 'νεοτερα', 'νεοτερες', 'πρωτη', 'τελευταια',
  'zuruck', 'vorherige', 'vorheriger', 'neuere', 'erste', 'letzte',
  'precedente', 'precedenti', 'indietro', 'prima', 'ultima', 'recenti',
  'precedent', 'precedents', 'premiere', 'derniere', 'recents',
  'anterior', 'anteriores', 'atras', 'primera', 'ultima', 'recientes',
  'предыдущая', 'предыдущие', 'назад', 'новые', 'первая', 'последняя',
  'السابق', 'السابقة', 'الاول', 'الاولى', 'الاخير', 'الاخيرة',
  'הקודם', 'הקודמת', 'אחורה', 'ראשון', 'אחרון',
  'anterioara', 'anterior', 'inapoi', 'prima', 'ultima',
]);
const NEXT_SYMBOLS = new Set(['›', '»', '→', '>', '⟩', '❯', '▶', '▸', '⇒', '⟶', '〉']);
const LABEL_MAX = 40; // a longer label is a text with a link in it, not a button
const CURRENT_CLASS = /(?:^|[\s_-])(?:current|active|selected|is-current|is-active)(?:$|[\s_-])/i;
const PAGINATION = 'nav, [role="navigation"], [class*="pagin"], [class*="Pagin"], [class*="pager"], [class*="Pager"], [class*="page-numbers"], [class*="pages"]';
// Where an address keeps its page number: query parameters and path forms.
const PAGE_PARAMETERS = ['page', 'p', 'pg', 'paged', 'pagenum', 'page_num', 'pagenumber', 'pageno', 'currentpage', 'seite', 'pagina'];
const PATH_FORMS = [/(\/page\/)(\d{1,6})(\/|$)/i, /(\/page-)(\d{1,6})(\/|\.html?|$)/i, /(\/p)(\d{1,6})(\/|$)/i];

// The document's base address: its <base href> read against the page's own.
function baseOf(doc, pageUrl) {
  const base = doc.querySelector('base[href]');
  if (base) { try { return new URL(base.getAttribute('href'), pageUrl).href; } catch { /* none */ } }
  return pageUrl;
}
// An href read against the base: a web address without its #part, else ''.
function absolute(href, base) {
  if (typeof href !== 'string' || !href.trim() || /^\s*(?:javascript|mailto|tel|data):/i.test(href)) return '';
  try {
    const url = new URL(href.trim(), base);
    if (!/^https?:$/.test(url.protocol)) return '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}
const withoutHash = (url) => String(url || '').replace(/#.*$/s, '');

/** The words of a link's label, folded. */
function labelOf(element) {
  const parts = [element.getAttribute('aria-label'), element.getAttribute('title'), element.textContent];
  const image = element.querySelector && element.querySelector('img[alt]');
  if (image) parts.push(image.getAttribute('alt'));
  return parts.map(fold).filter(Boolean);
}
// Whether a label says "next" (and not "previous" / "first" / "last").
function saysNext(label) {
  if (!label || label.length > LABEL_MAX) return false;
  const compact = label.replace(/\s+/g, '');
  if (NEXT_SYMBOLS.has(compact)) return true;
  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.some((word) => NOT_NEXT_WORDS.has(word))) return false;
  if (/[‹«←<⟨❮◀◂⇐]/.test(compact)) return false;
  if (words.some((word) => NEXT_WORDS.has(word))) return true;
  return NEXT_WORDS.has(label);
}
/** Whether a link's label (any of its labels) says "next". */
export function isNextLabel(element) {
  const labels = labelOf(element);
  if (labels.some((label) => label.length <= LABEL_MAX && label.split(/[^\p{L}\p{N}]+/u).some((word) => NOT_NEXT_WORDS.has(word)))) return false;
  return labels.some(saysNext);
}

// The page number an address holds: { number, make(n) } (the same address with another number), else null.
export function pageNumberOf(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  for (const [name, value] of parsed.searchParams) {
    if (!PAGE_PARAMETERS.includes(name.toLowerCase()) || !/^\d{1,6}$/.test(value)) continue;
    return { number: Number(value), make: (n) => { const next = new URL(parsed.href); next.searchParams.set(name, String(n)); next.hash = ''; return next.href; } };
  }
  for (const form of PATH_FORMS) {
    const found = form.exec(parsed.pathname);
    if (!found) continue;
    return {
      number: Number(found[2]),
      make: (n) => { const next = new URL(parsed.href); next.pathname = parsed.pathname.replace(form, (match, start, number, end) => start + n + end); next.hash = ''; return next.href; },
    };
  }
  return null;
}
// The same address, except for its page number (compared without the number: '?page=2' and '?page=3' are the same place).
function samePlace(first, second) {
  const a = pageNumberOf(first), b = pageNumberOf(second);
  if (!a || !b) return false;
  return a.make(0) === b.make(0);
}
// The address of page 2 of a page with no number yet: the links to it look like this one with ?page=2 or /page/2/.
function secondPageOf(url, href) {
  const theirs = pageNumberOf(href);
  if (!theirs || theirs.number !== 2) return false;
  const back = new URL(theirs.make(1));
  const plain = new URL(url);
  const stripped = (address) => { const copy = new URL(address.href); copy.hash = ''; for (const name of PAGE_PARAMETERS) copy.searchParams.delete(name); return copy.href.replace(/\/page\/1\/?$|\/page-1(?=\/|\.html?$|$)|\/p1\/?$/i, '/').replace(/\/+$/, '/'); };
  return stripped(back) === stripped(plain);
}

const linksIn = (root) => [...root.querySelectorAll('a[href]')];

/**
 * The next page's address after `doc` (the page at `pageUrl`): { url, via } or null. `selector`: the Next button the user
 * picked (it wins when it finds a link).
 */
export function findNextPage(doc, pageUrl, { selector = '' } = {}) {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const base = baseOf(doc, pageUrl);
  const here = withoutHash(pageUrl);
  const usable = (url) => !!url && url !== here;
  const answer = (url, via) => (usable(url) ? { url, via } : null);
  // 1. the picked button
  if (selector) {
    let element = null;
    try { element = doc.querySelector(selector); } catch { element = null; }
    if (element) {
      const link = element.closest('a[href], link[href]') || element.querySelector('a[href]');
      const found = link && answer(absolute(link.getAttribute('href'), base), 'selector');
      if (found) return found;
    }
  }
  // 2. rel="next"
  for (const link of doc.querySelectorAll('link[rel][href], a[rel][href]')) {
    if (!/(?:^|\s)next(?:\s|$)/i.test(link.getAttribute('rel') || '')) continue;
    const found = answer(absolute(link.getAttribute('href'), base), 'rel');
    if (found) return found;
  }
  const links = linksIn(doc);
  // 3. a label that says "next": those in a pagination block first
  const labelled = links.filter(isNextLabel);
  const inPagination = labelled.filter((link) => link.closest(PAGINATION));
  for (const link of [...inPagination, ...labelled]) {
    const found = answer(absolute(link.getAttribute('href'), base), 'label');
    if (found) return found;
  }
  // 4. pagination: the number after the current one
  const current = pageNumberOf(here);
  const currentNumber = currentPageNumber(doc) || (current ? current.number : 0);
  const numberLink = (number) => {
    for (const block of doc.querySelectorAll(PAGINATION)) {
      for (const link of linksIn(block)) {
        if (fold(link.textContent) === String(number)) {
          const found = answer(absolute(link.getAttribute('href'), base), 'number');
          if (found) return found;
        }
      }
    }
    return null;
  };
  const byNumber = numberLink((currentNumber || 1) + 1);
  if (byNumber) return byNumber;
  // 5. the address one page on
  if (current) {
    const wanted = current.make(current.number + 1);
    for (const link of links) {
      const url = absolute(link.getAttribute('href'), base);
      if (url === wanted || (url && samePlace(url, wanted) && pageNumberOf(url).number === current.number + 1)) return { url, via: 'address' };
    }
  } else {
    for (const link of links) {
      const url = absolute(link.getAttribute('href'), base);
      if (url && secondPageOf(here, url)) return { url, via: 'address' };
    }
  }
  // 6. the guess
  if (current) return answer(current.make(current.number + 1), 'guess');
  return null;
}

// The current page's number in a pagination block (aria-current="page", or a "current" / "active" element), else 0.
function currentPageNumber(doc) {
  const number = (element) => { const text = fold(element.textContent); return /^\d{1,6}$/.test(text) ? Number(text) : 0; };
  for (const element of doc.querySelectorAll('[aria-current="page"], [aria-current="true"]')) { const found = number(element); if (found) return found; }
  for (const block of doc.querySelectorAll(PAGINATION)) {
    for (const element of block.querySelectorAll('[class]')) {
      if (!CURRENT_CLASS.test(element.getAttribute('class') || '')) continue;
      const found = number(element);
      if (found) return found;
    }
  }
  return 0;
}
