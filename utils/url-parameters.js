// URL parameters (a page tool, switcher.js openUrlParametersDialog): an address's query string as rows to change, turn off
// or add, its fragment, and the same change made to other addresses (the site's other tabs). A parameter left as it was
// stays as it was written ('?flag' stays '?flag', not '?flag='); one changed or added is encoded.

// The query's parts, each { name, value, raw } (decoded, and as written).
function segments(search) {
  return search.replace(/^\?/, '').split('&').filter(Boolean).map((raw) => {
    const [[name, value] = ['', '']] = new URLSearchParams(raw);
    return { name, value, raw };
  });
}
const baseOf = (parsed, url) => (parsed.origin === 'null' ? url.split(/[?#]/)[0] : parsed.origin + parsed.pathname);
const encoded = (row) => (row.raw !== undefined && segments(row.raw).some((part) => part.name === row.name && part.value === row.value) ? row.raw : new URLSearchParams([[row.name, row.value]]).toString());

/** An address as { base (all before '?'), parameters [{ name, value, raw }] (decoded, in order, a name as often as it comes), hash ('' or without '#') }; null when it isn't one. */
export function readParameters(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  return { base: baseOf(parsed, url), parameters: segments(parsed.search).filter((row) => row.name), hash: parsed.hash.replace(/^#/, '') };
}

/** The address again from its parts: the rows turned on (`on` not false) that have a name; no '?' without any. */
export function buildAddress(base, parameters, hash = '') {
  const query = parameters.filter((row) => row.on !== false && row.name).map(encoded).join('&');
  return base + (query ? '?' + query : '') + (hash ? '#' + hash : '');
}

const valuesOf = (parameters) => {
  const out = new Map();
  for (const row of parameters) if (row.on !== false && row.name) out.set(row.name, [...(out.get(row.name) || []), row.value]);
  return out;
};
/** What changed from `before` to `after` (rows): { set: Map name -> values (added or changed), removed: [names] }. */
export function parameterChanges(before, after) {
  const was = valuesOf(before), now = valuesOf(after);
  const set = new Map([...now].filter(([name, values]) => !was.has(name) || was.get(name).join('\n') !== values.join('\n')));
  return { set, removed: [...was.keys()].filter((name) => !now.has(name)) };
}
export const hasChanges = (changes) => changes.set.size > 0 || changes.removed.length > 0;

/** `url` with those changes made (its other parameters, as written, and their order kept; a changed one where it was); unchanged when it isn't an address. */
export function applyChanges(url, changes) {
  let parsed;
  try { parsed = new URL(url); } catch { return url; }
  const out = [], done = new Set();
  for (const row of segments(parsed.search)) {
    if (changes.removed.includes(row.name)) continue;
    if (!changes.set.has(row.name)) { out.push(row.raw); continue; }
    if (done.has(row.name)) continue;
    done.add(row.name);
    for (const value of changes.set.get(row.name)) out.push(encoded({ name: row.name, value }));
  }
  for (const [name, values] of changes.set) if (!done.has(name)) for (const value of values) out.push(encoded({ name, value }));
  return baseOf(parsed, url) + (out.length ? '?' + out.join('&') : '') + parsed.hash;
}