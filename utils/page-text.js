// Searching inside pages: the text each open tab shows, as hotkey.js reads it (a moment after the page has loaded,
// and again each time you leave the tab), kept by the background in memory only (storage.session: gone when the
// browser closes; never sent anywhere). The switcher's search asks the background (MESSAGE.FIND_TEXT), which looks
// through every page's text and answers with the tabs whose text has every word typed, with a snippet around the
// first of them.
import { LIMITS } from './constants.js';

// Lower case without accents, letter for letter (é → e, ά → α, ü → u): a word typed without its accents still finds
// it. Each letter stays one letter, so a place in the folded text is the same place in the text itself.
const foldMemo = new Map();
const foldChar = (character) => {
  let folded = foldMemo.get(character);
  if (folded === undefined) {
    folded = character.normalize('NFD').replace(/\p{M}+/gu, '');
    if (folded.length !== character.length) folded = character;
    foldMemo.set(character, folded);
  }
  return folded;
};
export const fold = (text) => { const lower = text.toLowerCase(); return /[^\x00-\x7f]/.test(lower) ? lower.replace(/[^\x00-\x7f]/g, foldChar) : lower; };

/** A page's text as kept: spaces collapsed, at most LIMITS.PAGE_TEXT_MAX characters. */
export const cleanPageText = (text) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.PAGE_TEXT_MAX) : '');

// The words of what was typed that are looked for: two letters or more (one letter is in every page).
const wordsOf = (query) => [...new Set(fold(String(query || '')).split(/\s+/).filter((word) => word.length >= 2))];

/** `text` around [at, at + length): about `radius` characters each side, cut at a space, with "…" where it is cut. */
export function snippetAt(text, at, length, radius = 70) {
  let start = Math.max(0, at - radius), end = Math.min(text.length, at + length + radius);
  if (start > 0 && text[start - 1] !== ' ') { const space = text.indexOf(' ', start); if (space >= 0 && space < at) start = space + 1; } // (mid-word: from the next word)
  if (end < text.length && text[end] !== ' ') { const space = text.lastIndexOf(' ', end); if (space > at + length) end = space; }
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

/**
 * The pages (`pages`: [{ tabId, text, folded? }]) whose text has every word of `query`, most hits first:
 * [{ tabId, hits, snippet }], at most `limit`. All the words together, as typed, count most; the snippet is around
 * them, else around the first place of the longest word.
 */
export function findInPages(pages, query, limit = LIMITS.PAGE_TEXT_RESULTS) {
  const words = wordsOf(query);
  if (!words.length) return [];
  const phrase = words.length > 1 ? fold(String(query)).trim().replace(/\s+/g, ' ') : '';
  const longest = words.reduce((best, word) => (word.length > best.length ? word : best), '');
  const found = [];
  for (const page of pages) {
    const folded = page.folded ?? (page.folded = fold(page.text)); // (folded the first time it is searched, then kept)
    if (!folded || !words.every((word) => folded.includes(word))) continue;
    let hits = 0;
    for (const word of words) for (let at = folded.indexOf(word); at >= 0 && hits < 50; at = folded.indexOf(word, at + word.length)) hits++;
    const phraseAt = phrase ? folded.indexOf(phrase) : -1;
    if (phraseAt >= 0) hits += 50;
    const at = phraseAt >= 0 ? phraseAt : folded.indexOf(longest);
    found.push({ tabId: page.tabId, hits, snippet: snippetAt(page.text, at, phraseAt >= 0 ? phrase.length : longest.length) });
  }
  return found.sort((first, second) => second.hits - first.hits).slice(0, limit);
}
