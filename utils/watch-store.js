// Watched pages, as kept (storage.local KEY.WATCHES: a list, see makeWatch for each one's fields). The switcher and the
// background both change them; each change reads the list afresh just before writing it, one at a time in each.
import { KEY } from './constants.js';
import { WATCH_INTERVALS, WATCH_CONDITIONS, DEFAULT_INTERVAL, parseNumber, nextCheckAt } from './page-watch.js';

let queue = Promise.resolve();
const inTurn = (task) => {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
};

const isWatch = (watch) => !!watch && typeof watch === 'object' && typeof watch.id === 'string' && typeof watch.url === 'string' && /^(https?|file):/i.test(watch.url);

/** The watches, in the order made (oldest first). */
export async function getWatches() {
  const stored = await chrome.storage.local.get(KEY.WATCHES);
  return Array.isArray(stored[KEY.WATCHES]) ? stored[KEY.WATCHES].filter(isWatch) : [];
}

/** Change the list: `change(list)` gives the new one (the same list: nothing to write). Resolves to the list as kept. */
export const updateWatches = (change) => inTurn(async () => {
  const list = await getWatches();
  const next = change(list);
  if (next === list || !Array.isArray(next)) return list;
  const kept = next.filter(isWatch);
  await chrome.storage.local.set({ [KEY.WATCHES]: kept });
  return kept;
});

/** Change one watch: `change` is what to set on it, or `(watch) => watch` (null: leave it). Resolves to it as kept, or null when there is none. */
export async function updateWatch(id, change) {
  let changed = null;
  await updateWatches((list) => {
    const index = list.findIndex((watch) => watch.id === id);
    if (index < 0) return list;
    const next = typeof change === 'function' ? change(list[index]) : { ...list[index], ...change };
    if (!next) return list;
    changed = next;
    return list.map((watch, i) => (i === index ? next : watch));
  });
  return changed;
}

/** Add a watch (or put back one deleted, at `index`). */
export const addWatch = (watch, index = Infinity) => updateWatches((list) => {
  const others = list.filter((x) => x.id !== watch.id);
  return [...others.slice(0, index), watch, ...others.slice(index)];
});

/** Delete a watch. Resolves to { watch, index } (what Undo needs), or null when there was none. */
export async function removeWatch(id) {
  let removed = null;
  await updateWatches((list) => {
    const index = list.findIndex((watch) => watch.id === id);
    if (index < 0) return list;
    removed = { watch: list[index], index };
    return list.filter((watch) => watch.id !== id);
  });
  return removed;
}

/** Its changes seen (`ids`: those watches; none given: all of them). */
export const markWatchesSeen = (ids = null) => updateWatches((list) => (list.some((watch) => watch.unseen && (!ids || ids.includes(watch.id)))
  ? list.map((watch) => (watch.unseen && (!ids || ids.includes(watch.id)) ? { ...watch, unseen: 0 } : watch)) : list));

/** How many changes of the watches haven't been seen yet. */
export const unseenCount = (list) => list.reduce((sum, watch) => sum + (watch.paused ? 0 : Math.max(0, Number(watch.unseen) || 0)), 0);

export const watchId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/**
 * A new watch: the page (`url`, `title`, `favIconUrl`), the part of it (`selector`, '' for the whole page, `label`: what the part
 * is called), what it alerts on (`condition`: { kind, text?, value? }), how it compares (`ignoreCase`, `ignoreWhitespace`,
 * `ignoreNumbers`, `minimumChange`: characters), how often it looks (`interval`, minutes), whether it notifies (`notify`), and
 * its name (`name`, its page's title when empty). `text`: what the part says now (its baseline), when already read.
 * The background adds as it looks: `checked`, `next`, `status` ('ok' | 'error'), `error`, `failures`, `number`, `values`
 * ([[time, number]]), `history` (newest first), `changed`, `unseen`, `via` ('tab' | 'fetch').
 */
export function makeWatch(fields, now = Date.now()) {
  const condition = fields.condition && WATCH_CONDITIONS.includes(fields.condition.kind) ? fields.condition : { kind: 'any' };
  const watch = {
    id: fields.id || watchId(), url: fields.url, title: fields.title || '', favIconUrl: fields.favIconUrl || '', name: String(fields.name || '').trim(),
    selector: fields.selector || '', label: fields.label || '', condition: { kind: condition.kind, text: String(condition.text || ''), value: Number(condition.value) || 0 },
    ignoreCase: !!fields.ignoreCase, ignoreWhitespace: !!fields.ignoreWhitespace, ignoreNumbers: !!fields.ignoreNumbers, minimumChange: Math.max(0, Math.round(Number(fields.minimumChange) || 0)),
    interval: WATCH_INTERVALS.includes(Number(fields.interval)) ? Number(fields.interval) : DEFAULT_INTERVAL, notify: !!fields.notify, paused: false,
    created: now, next: now, status: 'ok', error: '', failures: 0, unseen: 0, history: [], values: [],
  };
  if (typeof fields.text === 'string') {
    watch.text = fields.text;
    watch.checked = now;
    watch.via = 'tab';
    const number = parseNumber(fields.text);
    if (number !== null) { watch.number = number; watch.values = [[now, number]]; }
    watch.next = nextCheckAt(watch, now);
  }
  return watch;
}

/** What a watch is called: its own name, else its page's title, else its address. */
export const watchName = (watch) => watch.name || watch.title || watch.url;
