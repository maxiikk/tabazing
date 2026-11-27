// The search learns: which result you chose for what you had typed, so that the next time you type it (or the start of
// it) that result comes first, as Firefox's address bar and Raycast do. Each choice counts less as the weeks pass, and
// only a few hundred are kept. On this computer only (storage.local), never sent anywhere.
//
//   stored: { [typed]: { [result key]: { c: how often, t: when last } } }   typed: lower case, without accents
import { KEY } from './constants.js';
import { withLock } from './store.js';
import { fold } from './page-text.js';

export const CHOICE_LIMITS = Object.freeze({ TYPED: 400, PER_TYPED: 6, COUNT: 10, TYPED_LENGTH: 60, HALF_LIFE_MILLISECONDS: 14 * 864e5 });
const localArea = () => chrome.storage.local;
const isTime = (value) => Number.isFinite(value) && value > 0;

/** What a search's text is kept as: its words folded, one space apart ('' when there is nothing to learn from). */
export const typedKey = (text) => fold(String(text || '')).trim().replace(/\s+/g, ' ').slice(0, CHOICE_LIMITS.TYPED_LENGTH);

/** Every choice kept, checked. */
export async function getChoices() {
  const stored = (await localArea().get(KEY.CHOICES))[KEY.CHOICES];
  const out = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [typed, results] of Object.entries(stored)) {
    if (!typed || typed.length > CHOICE_LIMITS.TYPED_LENGTH || !results || typeof results !== 'object') continue;
    const kept = {};
    for (const [key, value] of Object.entries(results)) if (key.length <= 2100 && value && Number.isFinite(value.c) && value.c > 0 && isTime(value.t)) kept[key] = { c: Math.min(CHOICE_LIMITS.COUNT, value.c), t: value.t };
    if (Object.keys(kept).length) out[typed] = kept;
  }
  return out;
}

/** `key` (a result's) was chosen for `text`: it counts one more (up to COUNT, the older count fading). */
export function noteChoice(text, key, now = Date.now()) {
  const typed = typedKey(text);
  if (!typed || typeof key !== 'string' || !key) return Promise.resolve(null);
  return withLock('choices', async () => {
    const all = await getChoices();
    const results = all[typed] || {};
    const before = results[key];
    results[key] = { c: Math.min(CHOICE_LIMITS.COUNT, (before ? before.c * 0.9 : 0) + 1), t: now };
    all[typed] = Object.fromEntries(Object.entries(results).sort((first, second) => second[1].t - first[1].t).slice(0, CHOICE_LIMITS.PER_TYPED));
    // At most TYPED texts: those chosen from longest ago go.
    const newest = (results) => Math.max(...Object.values(results).map((value) => value.t));
    const kept = Object.entries(all).sort((first, second) => newest(second[1]) - newest(first[1])).slice(0, CHOICE_LIMITS.TYPED);
    await localArea().set({ [KEY.CHOICES]: Object.fromEntries(kept) });
    return Object.fromEntries(kept);
  });
}

/**
 * How much each result was chosen for `text`, or for a longer text that starts with it ("pi" counts a choice made for
 * "pipeline"): { [result key]: weight }, each choice halving every HALF_LIFE. Empty when nothing was.
 */
export function choiceWeights(choices, text, now = Date.now()) {
  const typed = typedKey(text);
  const out = {};
  if (!typed) return out;
  for (const [stored, results] of Object.entries(choices || {})) {
    if (!stored.startsWith(typed)) continue;
    const exact = stored === typed ? 1 : 0.6; // (chosen for exactly this text: most)
    for (const [key, { c, t }] of Object.entries(results)) out[key] = (out[key] || 0) + exact * c * 0.5 ** (Math.max(0, now - t) / CHOICE_LIMITS.HALF_LIFE_MILLISECONDS);
  }
  return out;
}

/** Forget them all (Settings -> Search). */
export const clearChoices = () => withLock('choices', () => localArea().remove(KEY.CHOICES));
