// Workspaces: named sets of tabs that belong together (a project's pull requests and pipelines, Wrike, a client, a side
// project). Each one has its tabs (`tabs`, its members): they stay in it when they close, and switching to it while none
// of its tabs is open opens them again. Open tabs can be in it in two more ways while they are open: a tab opened from
// one of its tabs (or while it is in use) joins it until it closes (Settings), and its rules take in the tabs they match:
// parts of addresses ("dev.azure.com/contoso/shop", "*.wrike.com"), tab group names and, if wanted, the pinned tabs. It is
// open while one of its tabs, or one that joined it, is open; the tabs its rules take in only show with it.
// Switching to one (its button in the switcher, its own shortcut Alt+Shift+1…9 on any page and in the switcher, or the
// command palette) shows only its tabs, and Alt+Q / Alt+W step through them, until you switch to another or to All tabs.
// Kept in storage.local (KEY.WORKSPACES) with the one in use and the one before it, and in backups. Which open tab is
// which member, and which tabs joined, the background keeps (KEY.WORKSPACE_TABS: utils/workspace-tabs.js; the joined ones
// by their address too, KEY.WORKSPACE_JOINED, so they join again after the browser starts again).
//
// A workspace is never changed in place (every change makes new objects): what is worked out from one is kept by it.
import { KEY } from './constants.js';
import { withLock } from './store.js';
import { GROUP_COLORS } from './groups.js';
import { normalizeUrl } from './extension.js';
import { WINDOW_NAMES } from './window-names.js';

export const WORKSPACE_LIMITS = Object.freeze({ COUNT: 40, RULES: 50, RULE_LENGTH: 300, NAME: 60, ICON: 8, TABS: 300, URL: 2048, TITLE: 300, JOINED: 500, WINDOWS: 100 });
const localArea = () => chrome.storage.local;
const sessionArea = () => chrome.storage.session;

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const lines = (value, max, length) => (Array.isArray(value) ? [...new Set(value.map((x) => text(x, length)).filter(Boolean))].slice(0, max) : []);
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isId = (value) => typeof value === 'string' && /^[a-z0-9]{1,24}$/.test(value);
const isMemberId = (value) => typeof value === 'string' && /^[a-z0-9]{1,16}$/.test(value);
// The address of one of a workspace's tabs as members are compared (normalizeUrl), or '' when it can't be one.
const memberKey = (url) => {
  if (typeof url !== 'string' || url.length > WORKSPACE_LIMITS.URL || !/^(https?|file):/i.test(url)) return '';
  const key = normalizeUrl(url);
  return /^(https?|file):/.test(key) ? key : '';
};
/** Can this address be one of a workspace's tabs (a web page or a file, not too long)? */
export const isMemberUrl = (url) => !!memberKey(url);

// Its icon: one emoji or a short symbol, cut between characters, never inside one.
function cleanIcon(value) {
  let out = '';
  for (const character of text(value, 64).replace(/\s+/g, ' ')) {
    if (out.length + character.length > WORKSPACE_LIMITS.ICON) break;
    out += character;
  }
  return out.trim();
}

// A member's id when it has none (an older workspace's pages, a backup's tabs): made from its address, so reading the same
// workspace twice gives the same ids; one its workspace has already gets a number after it.
function memberIdFor(key, taken) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  const base = (hash >>> 0).toString(36);
  let id = base;
  for (let i = 1; taken.has(id); i++) id = base + i.toString(36);
  return id;
}
// What each member's address is as they are compared (memberKey), worked out once as it is read (a read makes new members:
// each is looked at once, however many times it is asked about after).
const memberKeys = new WeakMap(); // member -> key
const keyOf = (member) => memberKeys.get(member) ?? normalizeUrl(member.url);
// One of its tabs as kept: { id, url, title, pinned, used } (`used`: when its tab was last shown, 0: not known), from what
// is given (`id`: '' when it has none yet), or null when it can't be one. `key`: memberKey(page.url), when known already.
function asMember(page, key = isObject(page) ? memberKey(page.url) : '') {
  if (!key) return null;
  const member = { id: isMemberId(page.id) ? page.id : '', url: page.url, title: text(page.title, WORKSPACE_LIMITS.TITLE), pinned: page.pinned === true, used: Number.isFinite(page.used) && page.used > 0 ? page.used : 0 };
  memberKeys.set(member, key);
  return member;
}
// Its tabs as kept: each address (as normalizeUrl compares them) once, at most TABS. Ids are kept (the first of two with
// the same id keeps it), and given to those without one.
function cleanMembers(raw) {
  const kept = [], urls = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (kept.length >= WORKSPACE_LIMITS.TABS) break;
    const key = isObject(item) ? memberKey(item.url) : '';
    if (!key || urls.has(key)) continue;
    urls.add(key);
    kept.push([key, asMember(item, key)]);
  }
  const ids = new Set();
  for (const [, member] of kept) { if (member.id && !ids.has(member.id)) ids.add(member.id); else member.id = ''; }
  for (const [key, member] of kept) if (!member.id) { member.id = memberIdFor(key, ids); ids.add(member.id); }
  return kept.map(([, member]) => member);
}

/**
 * A workspace as kept ({ id, name, color, key, icon, tabs, sites, groups, pinned }), or null when it isn't one. One kept
 * before 6.25 has `pages` (opened when none of its tabs was open) and no `tabs`: they become its tabs.
 */
export function cleanWorkspace(raw) {
  if (!isObject(raw)) return null;
  const name = text(raw.name, WORKSPACE_LIMITS.NAME);
  const id = isId(raw.id) ? raw.id : null;
  if (!name || !id) return null;
  return {
    id, name,
    color: GROUP_COLORS.includes(raw.color) ? raw.color : 'blue',
    key: Number.isInteger(raw.key) && raw.key >= 1 && raw.key <= 9 ? raw.key : 0, // Alt+Shift+key switches to it (0: no key)
    icon: cleanIcon(raw.icon), // shown before its name ('': none)
    tabs: cleanMembers(Array.isArray(raw.tabs) ? raw.tabs : Array.isArray(raw.pages) ? raw.pages.map((url) => ({ url })) : []),
    sites: lines(Array.isArray(raw.sites) ? raw.sites.map((rule) => (typeof rule === 'string' ? rule.toLowerCase() : rule)) : [], WORKSPACE_LIMITS.RULES, WORKSPACE_LIMITS.RULE_LENGTH),
    groups: lines(raw.groups, WORKSPACE_LIMITS.RULES, 200),
    pinned: raw.pinned === true, // the pinned tabs are in it too
  };
}
// The list as kept: valid ones only, at most COUNT, ids and keys each used once. `clean`: what makes each one (cleanWorkspace,
// or one remembered: never changed here, a key taken already is given up on a copy).
function cleanList(raw, clean = cleanWorkspace) {
  const out = [], ids = new Set(), keys = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    let workspace = clean(item);
    if (!workspace || ids.has(workspace.id) || out.length >= WORKSPACE_LIMITS.COUNT) continue;
    if (keys.has(workspace.key)) workspace = { ...workspace, key: 0 };
    if (workspace.key) keys.add(workspace.key);
    ids.add(workspace.id);
    out.push(workspace);
  }
  return out;
}
// `current` and `last` only while they are in the list (null: all tabs), and never the same.
function cleanState(list, current, last) {
  const known = (id) => list.some((workspace) => workspace.id === id);
  const kept = known(current) ? current : null;
  return { list, current: kept, last: known(last) && last !== kept ? last : null };
}

// Is `first` the same as `second`, as storage keeps values (JSON: objects, arrays, text, numbers, true / false, null)?
function sameStored(first, second) {
  if (first === second) return true;
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object' || Array.isArray(first) !== Array.isArray(second)) return false;
  if (Array.isArray(first)) {
    if (first.length !== second.length) return false;
    for (let i = 0; i < first.length; i++) if (!sameStored(first[i], second[i])) return false;
    return true;
  }
  let keys = 0;
  for (const key in first) { if (!sameStored(first[key], second[key])) return false; keys++; }
  for (const key in second) keys--;
  return keys === 0;
}
// Each workspace as read (or written) last, as stored and as cleaned, and the list they made. Storage is read every time
// (another page or the background may have changed it), but a workspace stored as it was then is the same object again,
// and the list too while they all are: its 300 tabs aren't cleaned again, and what is worked out from it (membersOf,
// workspaceIndex; the switcher's cards and search, the background's menus) is kept, where every read used to make it anew.
let remembered = { byId: new Map(), list: [] }; // byId: workspace id -> { stored, workspace }
// Remember these (byId) and `list`, which is the list remembered before when it holds the same workspaces in the same order.
function remember(byId, list) {
  const same = list.length === remembered.list.length && list.every((workspace, i) => workspace === remembered.list[i]);
  remembered = { byId, list: same ? remembered.list : list };
  return remembered.list;
}
/** { list, current, last }: every workspace, the id of the one in use (null: all tabs), and of the one in use before it. */
export async function getWorkspaces() {
  const stored = (await localArea().get(KEY.WORKSPACES))[KEY.WORKSPACES] || {};
  const byId = new Map();
  const list = cleanList(stored.list, (raw) => {
    const known = isObject(raw) ? remembered.byId.get(raw.id) : null;
    const workspace = known && sameStored(raw, known.stored) ? known.workspace : cleanWorkspace(raw);
    if (workspace && !byId.has(workspace.id)) byId.set(workspace.id, { stored: raw, workspace });
    return workspace;
  });
  return cleanState(remember(byId, list), stored.current, stored.last);
}
// What the shortcuts on web pages need of them (KEY.WORKSPACE_KEYS: hotkey.js reads it each time Alt goes down, where the
// workspaces themselves, with all their tabs, would be a lot to read): the digits that switch (0 too, while there is one),
// whether there is one to go back to (or all tabs, from one), and how many there are (two or more: ] and [ go through them).
const pageKeysOf = ({ list, current, last }) => ({ digits: list.length ? [0, ...list.map((workspace) => workspace.key).filter(Boolean)] : [], previous: !!(current || last), count: list.length });
/**
 * Are there any workspaces, as KEY.WORKSPACE_KEYS says (a small read, where the workspaces themselves are big): true or
 * false, or null when it isn't kept (it is written with every change since 6.25, and when the extension is updated).
 */
export async function haveWorkspaces() {
  const keys = (await localArea().get(KEY.WORKSPACE_KEYS))[KEY.WORKSPACE_KEYS];
  return isObject(keys) && Array.isArray(keys.digits) ? keys.digits.length > 0 : null;
}
/** Write KEY.WORKSPACE_KEYS (it is written with every change; this for those kept before it was). */
export const writeWorkspaceKeys = () => withLock('workspaces', async () => localArea().set({ [KEY.WORKSPACE_KEYS]: pageKeysOf(await getWorkspaces()) }));
/**
 * Change them: `change` gets { list, current, last } (copies: new objects for what changes, never one changed in place, as
 * everywhere here) and returns the new ones (`current` / `last` left out stay as they were); returning what it got (or
 * nothing) changes nothing. Resolves to what was kept: the workspaces it didn't change are the ones it got (not cleaned
 * again), and the next read gives the same objects while storage holds what was written.
 */
export function updateWorkspaces(change) {
  return withLock('workspaces', async () => {
    const before = await getWorkspaces();
    const given = { list: before.list.map((workspace) => ({ ...workspace })), current: before.current, last: before.last };
    const next = change(given);
    if (!next || next === given) return before;
    const copied = new Map(given.list.map((copy, i) => [copy, before.list[i]])); // copy -> the workspace it is a copy of
    const unchanged = (copy) => {
      const original = copied.get(copy), keys = original ? Object.keys(copy) : [];
      return original && keys.length === Object.keys(original).length && keys.every((key) => copy[key] === original[key]) ? original : null;
    };
    const list = cleanList(next.list, (raw) => unchanged(raw) || cleanWorkspace(raw));
    const kept = cleanState(list, 'current' in next ? next.current : before.current, 'last' in next ? next.last : before.last);
    await localArea().set({ [KEY.WORKSPACES]: kept, [KEY.WORKSPACE_KEYS]: pageKeysOf(kept) });
    kept.list = remember(new Map(list.map((workspace) => [workspace.id, { stored: workspace, workspace }])), list); // (as written)
    return kept;
  });
}
/** Use this one (null: all tabs); the one in use until now becomes the one before it, or `last` when it is given. */
export const setCurrentWorkspace = (id, last = undefined) => updateWorkspaces((workspaces) => {
  const before = last !== undefined ? last : workspaces.current === id ? workspaces.last : workspaces.current;
  const kept = before === id ? null : before;
  return workspaces.current === id && workspaces.last === kept ? workspaces : { ...workspaces, current: id, last: kept };
});
/** A new workspace's id. */
export const workspaceId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** The first key (1-9) no workspace has, or 0. */
export const freeKey = (list) => [1, 2, 3, 4, 5, 6, 7, 8, 9].find((key) => !list.some((workspace) => workspace.key === key)) || 0;

// ---------------------------------------------------------------- which tabs are in one
// An address as rules see it: without its scheme and "www.", in lower case.
const bare = (url) => String(url || '').toLowerCase().replace(/^[a-z][\w+.-]*:\/\/(www\.)?/, '');
/**
 * Does `url` match `rule`: a part of an address, where `*` stands for anything ("*.wrike.com", "github.com/acme/*")?
 * The parts between the *s are looked for in order (no regular expression: a rule can't make it slow). `address`: the
 * address as rules see it, when it is known already.
 */
export function ruleMatches(rule, url, address = bare(url)) {
  if (!rule) return false;
  let at = 0;
  for (const part of bare(rule).split('*')) {
    if (!part) continue;
    const found = address.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return true;
}
const hasRules = (workspace) => workspace.pinned || workspace.sites.length > 0 || workspace.groups.length > 0;
// Does one of its rules take `tab` in? `groups`: Chrome's tab groups by id (its group's name may be one of the rules).
function ruleTakes(workspace, tab, groups) {
  if (workspace.pinned && tab.pinned) return true;
  const url = tab.url || tab.pendingUrl || '', address = bare(url);
  if (workspace.sites.some((rule) => ruleMatches(rule, url, address))) return true;
  const group = tab.groupId >= 0 && groups ? groups.get(tab.groupId) : null;
  return !!group && !!group.title && workspace.groups.some((name) => name.toLowerCase() === group.title.toLowerCase());
}

// Its tabs by address and by id, worked out once per workspace object.
const memberMaps = new WeakMap();
function membersOf(workspace) {
  let maps = memberMaps.get(workspace);
  if (!maps) {
    maps = { byUrl: new Map(), byId: new Map() };
    for (const member of workspace.tabs) {
      maps.byId.set(member.id, member);
      const key = keyOf(member);
      if (key && !maps.byUrl.has(key)) maps.byUrl.set(key, member);
    }
    memberMaps.set(workspace, maps);
  }
  return maps;
}
/** The tab of `workspace` that has this address (as normalizeUrl compares them: no #…, no trailing slash), or null. */
export const memberOf = (workspace, url) => (workspace && url ? membersOf(workspace).byUrl.get(normalizeUrl(url)) || null : null);
/** The tab of `workspace` with this id, or null. */
export const memberById = (workspace, id) => (workspace && id ? membersOf(workspace).byId.get(id) || null : null);

/**
 * Is the open `tab` one of the tabs of `workspace` (bound to one, or at its address), or joined to it? While one is, the
 * workspace is open; its rules' tabs only show with it. `bindings`: KEY.WORKSPACE_TABS (getWorkspaceTabs).
 */
export function ownsTab(workspace, tab, bindings = {}) {
  if (!workspace || !tab) return false;
  const bound = bindings[tab.id] && bindings[tab.id][workspace.id];
  return bound === '' || !!memberById(workspace, bound) || !!memberOf(workspace, tab.url || tab.pendingUrl);
}
/**
 * Is the open `tab` in `workspace`: one of its tabs (bound to it, or at its address), joined to it, or taken in by its
 * rules? `groups`: Chrome's tab groups by id; `bindings`: KEY.WORKSPACE_TABS (getWorkspaceTabs). For one question; for
 * many tabs at once, workspaceIndex.
 */
export function inWorkspace(workspace, tab, groups = new Map(), bindings = {}) {
  return ownsTab(workspace, tab, bindings) || (!!workspace && !!tab && ruleTakes(workspace, tab, groups));
}

/**
 * Which of the open `tabs` is in which workspace, worked out at once (O(tabs + their tabs)): what the switcher draws from,
 * and what the background decides by. A tab bound to one of a workspace's tabs (KEY.WORKSPACE_TABS) is that tab, wherever
 * it has gone since; otherwise one at a member's address is it (the first such tab is the member's tab); a joined tab is
 * in it until it closes; a rule takes in the tabs it matches (they show with it, but don't make it open). `snoozed`: the
 * addresses (normalizeUrl) of the snoozed pages: a tab of a workspace that isn't open and is one of them is snoozed, not
 * closed (it opens again by itself, at its time; opening it now would open it twice).
 *   tabWorkspaces(tab)           the ids of the workspaces it is in, in their order
 *   has(tab, id)                 is it in that one?
 *   how(tab, id)                 'member' | 'joined' | 'rule' | null: why it is (being one of its tabs comes first)
 *   memberOfTab(tab, id)         the member it is, or null
 *   memberTab(id, memberId)      the open tab of that member, or null
 *   openTabs(id)                 its open tabs (its rules' too), in the order of `tabs`
 *   ownTabs(id)                  those that are its tabs or joined it (not its rules' only), in the order of `tabs`
 *   closedMembers(id)            its tabs that aren't open (nor snoozed), in their order
 *   snoozedMembers(id)           its tabs that aren't open because they are snoozed, in their order
 *   isOpen(id)                   is one of its tabs open, or one that joined it?
 */
export function workspaceIndex(list, bindings = {}, groups = new Map(), tabs = [], snoozed = new Set()) {
  const byId = new Map(list.map((workspace) => [workspace.id, workspace]));
  const order = new Map(list.map((workspace, i) => [workspace.id, i]));
  const ruled = list.filter(hasRules);
  const atUrl = new Map(); // normalized address -> [[workspace, member]]
  for (const workspace of list) {
    for (const [key, member] of membersOf(workspace).byUrl) {
      if (!atUrl.has(key)) atUrl.set(key, []);
      atUrl.get(key).push([workspace, member]);
    }
  }
  const tabsIn = new Map(); // tab id -> Map(workspace id -> { how, member })
  const memberTabs = new Map(); // workspace id -> Map(member id -> tab)
  const claim = (workspaceId, member, tab) => {
    if (!memberTabs.has(workspaceId)) memberTabs.set(workspaceId, new Map());
    const claimed = memberTabs.get(workspaceId);
    if (!claimed.has(member.id)) claimed.set(member.id, tab);
  };
  // Bound tabs first: a member is the tab bound to it before any other at its address.
  for (const tab of tabs) {
    const entry = new Map();
    tabsIn.set(tab.id, entry);
    for (const [workspaceId, memberId] of Object.entries(bindings[tab.id] || {})) {
      const workspace = byId.get(workspaceId);
      if (!workspace) continue;
      if (memberId === '') { entry.set(workspaceId, { how: 'joined', member: null }); continue; }
      const member = memberById(workspace, memberId);
      if (!member) continue;
      entry.set(workspaceId, { how: 'member', member });
      claim(workspaceId, member, tab);
    }
  }
  for (const tab of tabs) {
    const entry = tabsIn.get(tab.id);
    for (const [workspace, member] of atUrl.get(normalizeUrl(tab.url || tab.pendingUrl)) || []) {
      const known = entry.get(workspace.id);
      if (known && known.how === 'member') continue; // bound to one of its tabs already
      entry.set(workspace.id, { how: 'member', member });
      claim(workspace.id, member, tab);
    }
    for (const workspace of ruled) if (!entry.has(workspace.id) && ruleTakes(workspace, tab, groups)) entry.set(workspace.id, { how: 'rule', member: null });
  }
  const openIn = new Map(), ownIn = new Map(); // workspace id -> tabs (all of them; not those only its rules take in)
  const add = (map, workspaceId, tab) => { if (!map.has(workspaceId)) map.set(workspaceId, []); map.get(workspaceId).push(tab); };
  for (const tab of tabs) {
    for (const [workspaceId, { how }] of tabsIn.get(tab.id)) {
      add(openIn, workspaceId, tab);
      if (how !== 'rule') add(ownIn, workspaceId, tab);
    }
  }
  const sorted = new Map(); // tab id -> workspace ids, in the list's order
  const closed = new Map(), asleep = new Map(); // workspace id -> members (not open; not open and snoozed)
  const notOpen = (workspaceId) => {
    if (closed.has(workspaceId)) return;
    const workspace = byId.get(workspaceId), claimed = memberTabs.get(workspaceId), shut = [], later = [];
    for (const member of workspace ? workspace.tabs : []) {
      if (claimed && claimed.has(member.id)) continue;
      (snoozed.has(keyOf(member)) ? later : shut).push(member);
    }
    closed.set(workspaceId, shut);
    asleep.set(workspaceId, later);
  };
  const entryOf = (tab) => (tab && tabsIn.get(tab.id)) || null;
  const found = (tab, workspaceId) => { const entry = entryOf(tab); return (entry && entry.get(workspaceId)) || null; };
  return {
    tabWorkspaces(tab) {
      const entry = entryOf(tab);
      if (!entry) return list.filter((workspace) => inWorkspace(workspace, tab, groups, bindings)).map((workspace) => workspace.id); // (a tab this wasn't made with)
      if (!sorted.has(tab.id)) sorted.set(tab.id, [...entry.keys()].sort((first, second) => order.get(first) - order.get(second)));
      return sorted.get(tab.id);
    },
    has: (tab, workspaceId) => (entryOf(tab) ? !!found(tab, workspaceId) : inWorkspace(byId.get(workspaceId), tab, groups, bindings)),
    how: (tab, workspaceId) => { const known = found(tab, workspaceId); return known ? known.how : null; },
    memberOfTab: (tab, workspaceId) => { const known = found(tab, workspaceId); return known ? known.member : null; },
    memberTab: (workspaceId, memberId) => (memberTabs.get(workspaceId) && memberTabs.get(workspaceId).get(memberId)) || null,
    openTabs: (workspaceId) => openIn.get(workspaceId) || [],
    ownTabs: (workspaceId) => ownIn.get(workspaceId) || [],
    closedMembers(workspaceId) { notOpen(workspaceId); return closed.get(workspaceId); },
    snoozedMembers(workspaceId) { notOpen(workspaceId); return asleep.get(workspaceId); },
    isOpen: (workspaceId) => ownIn.has(workspaceId),
  };
}

// ---------------------------------------------------------------- changing a workspace's tabs
// `workspaces` (as updateWorkspaces' change gets them) with new tabs for the one at `at`: a new object, so it is written.
const withTabs = (workspaces, at, tabs) => ({ ...workspaces, list: workspaces.list.map((workspace, i) => (i === at ? { ...workspace, tabs } : workspace)) });
/**
 * Add `pages` ([{ url, title, pinned, used?, index?, id? }]) to the workspace `id`'s tabs: at `index` when a page says
 * where (as it was before it was taken out: an Undo, which also gives back its id, kept while no other tab of it has it),
 * else at the end. One whose address it has already is left as it is.
 * Resolves to { added, kept, skipped, members }: how many were added, how many it had already, how many couldn't be (not a
 * page, no room left, no such workspace); `members`: the member each page is now (null: none), in the pages' order.
 */
export async function addMembers(id, pages) {
  const given = Array.isArray(pages) ? pages : [];
  const report = { added: 0, kept: 0, skipped: 0, members: given.map(() => null) };
  const kept = await updateWorkspaces((workspaces) => {
    const at = workspaces.list.findIndex((workspace) => workspace.id === id);
    if (at < 0) return workspaces;
    const members = [...workspaces.list[at].tabs];
    const urls = new Map(members.map((member) => [keyOf(member), member]));
    const ids = new Set(members.map((member) => member.id));
    given.forEach((page, i) => {
      const member = asMember(page);
      if (!member) return;
      const key = keyOf(member);
      if (urls.has(key)) { report.kept++; report.members[i] = urls.get(key); return; }
      if (members.length >= WORKSPACE_LIMITS.TABS) return;
      member.id = member.id && !ids.has(member.id) ? member.id : memberIdFor(key, ids);
      ids.add(member.id);
      urls.set(key, member);
      const index = Number.isInteger(page.index) && page.index >= 0 ? Math.min(page.index, members.length) : members.length;
      members.splice(index, 0, member);
      report.added++;
      report.members[i] = member;
    });
    return report.added ? withTabs(workspaces, at, members) : workspaces;
  });
  // What was kept is what counts (cleaning keeps every member added here: they were checked the same way).
  const workspace = kept.list.find((x) => x.id === id);
  report.members = report.members.map((member) => (member && workspace ? memberById(workspace, member.id) : null));
  report.skipped = given.length - report.added - report.kept;
  return report;
}
/** Take these tabs out of the workspace `id`. Resolves to what was taken out: [{ member, index }] (index: where it was). */
export async function removeMembers(id, memberIds) {
  const wanted = new Set(Array.isArray(memberIds) ? memberIds : []);
  const removed = [];
  await updateWorkspaces((workspaces) => {
    const at = workspaces.list.findIndex((workspace) => workspace.id === id);
    if (at < 0) return workspaces;
    const members = workspaces.list[at].tabs;
    members.forEach((member, index) => { if (wanted.has(member.id)) removed.push({ member, index }); });
    return removed.length ? withTabs(workspaces, at, members.filter((member) => !wanted.has(member.id))) : workspaces;
  });
  return removed;
}
/** Move these tabs of the workspace `id` (in their order) to `index`, counted among the others. Resolves to whether they moved. */
export async function moveMembers(id, memberIds, index) {
  const wanted = new Set(Array.isArray(memberIds) ? memberIds : []);
  let moved = false;
  await updateWorkspaces((workspaces) => {
    const at = workspaces.list.findIndex((workspace) => workspace.id === id);
    if (at < 0 || !Number.isInteger(index)) return workspaces;
    const members = workspaces.list[at].tabs;
    const moving = members.filter((member) => wanted.has(member.id)), others = members.filter((member) => !wanted.has(member.id));
    others.splice(Math.max(0, Math.min(index, others.length)), 0, ...moving);
    if (!moving.length || others.every((member, i) => member === members[i])) return workspaces;
    moved = true;
    return withTabs(workspaces, at, others);
  });
  return moved;
}
/**
 * What the background saw of the workspaces' open tabs, written at once: { [workspace id]: { [member id]: { url?, title?,
 * used? } } } (a tab that went to another page takes its member along, its title follows, when it was last shown). An
 * address another of its tabs has already, or that can't be one, is left out. Writes nothing when nothing changes.
 */
export function changeMembers(changes) {
  return updateWorkspaces((workspaces) => {
    let changed = false;
    const list = workspaces.list.map((workspace) => {
      const patches = isObject(changes) ? changes[workspace.id] : null;
      if (!isObject(patches)) return workspace;
      let touched = false;
      const urls = new Set(workspace.tabs.map(keyOf));
      const members = workspace.tabs.map((member) => {
        const patch = patches[member.id];
        if (!isObject(patch)) return member;
        const next = { ...member };
        const key = memberKey(patch.url), before = keyOf(member);
        if (key && key !== before && !urls.has(key)) {
          urls.delete(before);
          urls.add(key);
          next.url = patch.url;
        } else if (key && key === before) next.url = patch.url; // (its #… may have changed)
        if (typeof patch.title === 'string' && text(patch.title, WORKSPACE_LIMITS.TITLE)) next.title = text(patch.title, WORKSPACE_LIMITS.TITLE);
        if (Number.isFinite(patch.used) && patch.used > member.used) next.used = patch.used;
        if (next.url === member.url && next.title === member.title && next.used === member.used) return member;
        touched = true;
        return next;
      });
      if (!touched) return workspace;
      changed = true;
      return { ...workspace, tabs: members };
    });
    return changed ? { ...workspaces, list } : workspaces;
  });
}

// ---------------------------------------------------------------- what the background keeps of open tabs (storage.session)
/** KEY.WORKSPACE_TABS: { [tab id]: { [workspace id]: member id | '' } } ('': joined, until it closes). */
export async function getWorkspaceTabs() {
  const stored = (await sessionArea().get(KEY.WORKSPACE_TABS))[KEY.WORKSPACE_TABS];
  const out = {};
  if (!isObject(stored)) return out;
  for (const [tabId, entry] of Object.entries(stored)) {
    if (!/^\d+$/.test(tabId) || !isObject(entry)) continue;
    const kept = Object.fromEntries(Object.entries(entry).filter(([workspaceId, memberId]) => isId(workspaceId) && (memberId === '' || isMemberId(memberId))));
    if (Object.keys(kept).length) out[tabId] = kept;
  }
  return out;
}
/** KEY.WORKSPACE_WINDOWS: { [window id]: workspace id } the windows opened for a workspace. */
export async function getWorkspaceWindows() {
  const stored = (await sessionArea().get(KEY.WORKSPACE_WINDOWS))[KEY.WORKSPACE_WINDOWS];
  return isObject(stored) ? Object.fromEntries(Object.entries(stored).filter(([windowId, workspaceId]) => /^\d+$/.test(windowId) && isId(workspaceId))) : {};
}
// A member's change as kept until it is written: { url?, title?, used? } (changeMembers checks what they say).
function cleanPatch(raw) {
  const patch = {};
  if (typeof raw.url === 'string') patch.url = raw.url;
  if (typeof raw.title === 'string') patch.title = raw.title;
  if (Number.isFinite(raw.used)) patch.used = raw.used;
  return patch;
}
/**
 * KEY.WORKSPACE_PENDING: what the background has yet to do (it is kept apart from its worker, which Chrome stops when idle):
 * { members: { [workspace id]: { [member id]: { url?, title?, used? } } } seen of their open tabs and not written yet;
 * keep: { [tab id]: workspace id } tabs to keep in one once they have a page's address (Settings); leaving: { from, last, at }
 * | null the workspace to leave once the switcher closes (`last`: the one before it); empty: the id of the one in use, switched
 * to while none of its tabs was open (new tabs join it all the same), or null }.
 */
export async function getWorkspacePending() {
  const stored = (await sessionArea().get(KEY.WORKSPACE_PENDING))[KEY.WORKSPACE_PENDING];
  const given = isObject(stored) ? stored : {};
  const members = {};
  for (const [workspaceId, patches] of Object.entries(isObject(given.members) ? given.members : {})) {
    if (!isId(workspaceId) || !isObject(patches)) continue;
    const kept = Object.fromEntries(Object.entries(patches).filter(([memberId, patch]) => isMemberId(memberId) && isObject(patch)).map(([memberId, patch]) => [memberId, cleanPatch(patch)]).filter(([, patch]) => Object.keys(patch).length));
    if (Object.keys(kept).length) members[workspaceId] = kept;
  }
  const keep = isObject(given.keep) ? Object.fromEntries(Object.entries(given.keep).filter(([tabId, workspaceId]) => /^\d+$/.test(tabId) && isId(workspaceId))) : {};
  const leaving = given.leaving;
  return {
    members, keep,
    leaving: isObject(leaving) && isId(leaving.from) && Number.isFinite(leaving.at) ? { from: leaving.from, last: isId(leaving.last) ? leaving.last : null, at: leaving.at } : null,
    empty: isId(given.empty) ? given.empty : null,
  };
}
/**
 * KEY.WORKSPACE_JOINED (storage.local, where what is kept of open tabs goes when the browser quits): [{ workspace, tab, url,
 * pinned, window? }] the tabs that joined a workspace until they close (KEY.WORKSPACE_TABS ''), each with its page: they join
 * it again when the browser puts them back as it starts, or as the extension is updated (`tab`: its id until then). One
 * gone with its window has its id (`window`) until it is known whether the browser quit with it. At most JOINED, web pages
 * only.
 */
export async function getWorkspaceJoined() {
  const stored = (await localArea().get(KEY.WORKSPACE_JOINED))[KEY.WORKSPACE_JOINED];
  return (Array.isArray(stored) ? stored : [])
    .filter((entry) => isObject(entry) && isId(entry.workspace) && Number.isInteger(entry.tab) && entry.tab >= 0 && isMemberUrl(entry.url))
    .slice(0, WORKSPACE_LIMITS.JOINED).map((entry) => ({ workspace: entry.workspace, tab: entry.tab, url: entry.url, pinned: entry.pinned === true, ...(Number.isInteger(entry.window) && entry.window >= 0 ? { window: entry.window } : {}) }));
}
/**
 * KEY.WORKSPACE_WINDOW_PAGES (storage.local): [{ workspace, urls, window? }] the windows opened for a workspace (KEY.WORKSPACE_WINDOWS,
 * gone as the browser starts again), each by its tabs' addresses (utils/window-names.js windowUrls): the browser puts it back
 * as it starts, and it is that workspace's window again. `window`: its id while it is known to be that window. At most
 * WINDOWS, each with WINDOW_NAMES.URLS addresses at most.
 */
export async function getWorkspaceWindowPages() {
  const stored = (await localArea().get(KEY.WORKSPACE_WINDOW_PAGES))[KEY.WORKSPACE_WINDOW_PAGES];
  return (Array.isArray(stored) ? stored : []).filter((entry) => isObject(entry) && isId(entry.workspace) && Array.isArray(entry.urls)).map((entry) => {
    const urls = [...new Set(entry.urls.filter((url) => typeof url === 'string' && url && url.length <= WORKSPACE_LIMITS.URL))].slice(0, WINDOW_NAMES.URLS);
    return { workspace: entry.workspace, urls, ...(Number.isInteger(entry.window) && entry.window >= 0 ? { window: entry.window } : {}) };
  }).filter((entry) => entry.urls.length).slice(0, WORKSPACE_LIMITS.WINDOWS);
}

/**
 * A backup's workspaces, added to these (Backup & Restore): one whose name is here already gets the backup's tabs it
 * doesn't have (updated; skipped when it has them all), the others are added with a new id, keeping their key when no
 * workspace has it. Resolves to { added, updated, skipped }.
 */
export async function mergeWorkspaces(items) {
  const report = { added: 0, updated: 0, skipped: 0 };
  await updateWorkspaces(({ list, current, last }) => {
    for (const raw of Array.isArray(items) ? items : []) {
      const workspace = cleanWorkspace(isObject(raw) ? { ...raw, id: workspaceId() + list.length } : null);
      const same = workspace && list.findIndex((x) => x.name.toLowerCase() === workspace.name.toLowerCase());
      if (workspace && same >= 0) {
        const urls = new Set(list[same].tabs.map(keyOf));
        const ids = new Set(list[same].tabs.map((member) => member.id));
        const more = workspace.tabs.filter((member) => !urls.has(keyOf(member))).slice(0, Math.max(0, WORKSPACE_LIMITS.TABS - list[same].tabs.length))
          .map((member) => { const id = ids.has(member.id) ? memberIdFor(keyOf(member), ids) : member.id; ids.add(id); return { ...member, id }; });
        if (!more.length) { report.skipped++; continue; }
        list[same] = { ...list[same], tabs: [...list[same].tabs, ...more] };
        report.updated++;
        continue;
      }
      if (!workspace || list.length >= WORKSPACE_LIMITS.COUNT) { report.skipped++; continue; }
      if (list.some((x) => x.key === workspace.key)) workspace.key = 0;
      list.push(workspace);
      report.added++;
    }
    return { list, current, last };
  });
  return report;
}
