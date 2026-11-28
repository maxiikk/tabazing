// The workspaces' open tabs, as the background keeps them (the workspaces themselves: utils/workspaces.js). Which open tab
// is which workspace's tab, and which tabs joined one until they close (KEY.WORKSPACE_TABS), the windows opened for one
// (KEY.WORKSPACE_WINDOWS); and what switching to a workspace, opening its tabs, closing it, putting it to sleep, adding
// tabs to it or taking them out does (MESSAGE.WORKSPACE, and the shortcuts on web pages).
// A workspace is open while one of its tabs, or one that joined it, is open; the tabs its rules take in only show with it
// (they never open it, nor make it the one in use). The one in use that closes is in use no more.
// Only the background writes those keys: one change at a time (serial), written once a run of changes is over. The
// switcher reads them. What is yet to be done is kept with them (KEY.WORKSPACE_PENDING), so a worker that Chrome stopped
// while it was idle, started again, goes on from there. The joined tabs are kept by address too (KEY.WORKSPACE_JOINED),
// so they join again when the browser puts them back as it starts, and so are the windows opened for one
// (KEY.WORKSPACE_WINDOW_PAGES), which are its windows again then; and a window that closes keeps its joined tabs in
// their workspace, as closing the workspace does. Nothing here is shown on screen: background.js says what happened (only
// it can translate).
//
// Every entry point takes the settings as `preferences`: an object, or a function giving them (or a promise of them),
// asked only when needed (Settings -> Workspaces: utils/store.js).
import { KEY } from './constants.js';
import { getMru, getSnoozed, getClosedLog, WORKSPACE_WINDOW_CHOICES, WORKSPACE_JOIN_CHOICES, WORKSPACE_LEAVE_CHOICES } from './store.js';
import { isOwnUrl, normalizeUrl, isWorthReopening } from './extension.js';
import { IS_FIREFOX } from './browser.js';
import { WINDOW_NAMES, windowUrls, similarity } from './window-names.js';
import {
  WORKSPACE_LIMITS, getWorkspaces, setCurrentWorkspace, workspaceIndex, inWorkspace, ownsTab, memberOf, memberById, isMemberUrl,
  addMembers, removeMembers, changeMembers, getWorkspaceTabs, getWorkspaceWindows, getWorkspacePending, getWorkspaceJoined, getWorkspaceWindowPages,
} from './workspaces.js';

const FOLLOW_MILLISECONDS = 2000; // a tab that went to another page: its member follows this soon after
const LATER_MILLISECONDS = 15 * 1000; // ...its title, when it was last shown: written with the next change, or after this long (well within the half minute Chrome gives an idle worker)
const CLOSED_MILLISECONDS = 500; // ...or this soon after one of the tabs closed (its card shows them); then too: is the workspace in use closed now?
const SEEN_MILLISECONDS = 5000; // ...and kept with what is yet to be done (a worker started again writes it) this soon after it was seen
const SLEEP_SLOTS = 5; // tabs opened to load only when visited (Chrome): at most this many load their address at once
const SLOT_MILLISECONDS = 10 * 1000; // ...each keeps its place this long at most (it still goes to sleep once its address is there)
const TITLE_MILLISECONDS = 3000; // ...and, its address there, it waits this long at most for its page's title (the tab strip shows it)
const SETTLE_MILLISECONDS = 300; // a tab shown: is it still the one shown this long after (not one passed while going through tabs)?
const QUIET_MILLISECONDS = 600; // ...and no tab closed this close to it (the browser then shows its neighbour: not a tab you went to)
const RESTORE_MILLISECONDS = 20000; // tabs opening this soon after the browser started are the ones it puts back: they join nothing (but those that had joined one)
const LEAVE_MILLISECONDS = 10 * 60 * 1000; // a leaving that waits for the switcher to close is dropped after this long (it never said it closed)
const JOINED_MILLISECONDS = 2000; // the joined tabs, as kept for the browser's next start: written this soon after they change (a run of changes, a page changing its address as it is used, is one write)
const WINDOW_GONE_MILLISECONDS = 10000; // a window closed: its joined tabs become their workspace's own (and it is its window no more) this long after, when other windows are still open (the browser quitting may close its windows one after the other first)

// Settings -> Workspaces, each with its default when the settings can't be read.
function settingsOf(preferences) {
  const given = preferences && typeof preferences === 'object' ? preferences : {};
  const choice = (choices, value) => (choices.includes(value) ? value : choices[0]);
  return {
    window: choice(WORKSPACE_WINDOW_CHOICES, given.workspaceWindow), join: choice(WORKSPACE_JOIN_CHOICES, given.workspaceJoin), leave: choice(WORKSPACE_LEAVE_CHOICES, given.workspaceLeave),
    lazy: given.workspaceLazy !== false, follow: given.workspaceFollow !== false,
  };
}
const settingsFrom = (preferences) => Promise.resolve(typeof preferences === 'function' ? preferences() : preferences).catch(() => ({})).then(settingsOf);

// ---------------------------------------------------------------- what is kept, one change at a time
let bindings = {}; // tab id -> { workspace id: member id | '' } (KEY.WORKSPACE_TABS)
let windowsOf = {}; // window id -> workspace id (KEY.WORKSPACE_WINDOWS)
let pending = { members: {}, keep: {}, leaving: null, empty: null }; // what is yet to be done (KEY.WORKSPACE_PENDING: getWorkspacePending)
const joinedPages = new Map(); // tab id -> { url, pinned }: the page of each tab that joined a workspace (web pages only: KEY.WORKSPACE_JOINED)
let joinedWaiting = []; // [{ workspace, tab, url, pinned, window? }] joined tabs gone: from before the browser (or the extension) started again, until they are back; and those gone with their window (`window`), until it is known whether the browser quit
let windowPages = []; // [{ workspace, urls, window? }] the windows opened for a workspace by their tabs' addresses (KEY.WORKSPACE_WINDOW_PAGES): this browser's (`window`: open, or gone until it is known whether the browser quit), and those from before it started again, until it has put its windows back
let loaded = null, ready = false;
const load = () => (loaded ||= Promise.all([getWorkspaceTabs().catch(() => ({})), getWorkspaceWindows().catch(() => ({})), getWorkspacePending().catch(() => null), getWorkspaceJoined().catch(() => []), getWorkspaceWindowPages().catch(() => [])]).then(([tabs, windows, kept, joined, pages]) => {
  bindings = tabs;
  windowsOf = windows;
  if (kept) pending = kept;
  for (const entry of joined) {
    if (bindings[entry.tab] && bindings[entry.tab][entry.workspace] === '') joinedPages.set(entry.tab, { url: entry.url, pinned: entry.pinned });
    else joinedWaiting.push(entry); // (what is kept of open tabs is gone: the browser started again, or the extension was updated)
  }
  joinedWritten = JSON.stringify(joined);
  windowPages = pages;
  windowPagesWritten = JSON.stringify(pages);
  // (a window that closed while the worker before this one ran: it stopped before it knew whether the browser quit)
  for (const windowId of new Set([...joinedWaiting, ...windowPages].map((entry) => entry.window))) if (windowId !== undefined && !(windowId in windowsOf)) windowGoneSoon(windowId);
  ready = true;
  if (Object.keys(pending.members).length) writeSoon(CLOSED_MILLISECONDS); // (seen by the worker before this one, not written yet)
}));
let queue = Promise.resolve(), waiting = 0;
let changed = { tabs: false, windows: false, pending: false };
function serial(task) {
  waiting++;
  const run = queue.then(load).then(task).finally(() => (--waiting === 0 ? persist() : null));
  queue = run.catch(() => {});
  return run;
}
async function persist() {
  const writes = {};
  if (changed.tabs) { writes[KEY.WORKSPACE_TABS] = bindings; keptSoon(); } // (the joined ones are kept by address too)
  if (changed.windows) { writes[KEY.WORKSPACE_WINDOWS] = windowsOf; keptSoon(); } // (...and the windows by their tabs' addresses)
  if (changed.pending) { writes[KEY.WORKSPACE_PENDING] = pending; clearTimeout(seenTimer); seenTimer = 0; }
  changed = { tabs: false, windows: false, pending: false };
  if (Object.keys(writes).length) await chrome.storage.session.set(writes).catch(() => {});
}
// What was seen of the workspaces' open tabs (noteMembers) is kept with what is yet to be done a moment after it was seen, so
// a run of tabs shown, or a title that changes every second, is one write: Chrome stops a worker only after half a minute
// without events, and what it kept is written by then.
let seenTimer = 0;
function keepSeenSoon() {
  if (!seenTimer) seenTimer = setTimeout(() => { seenTimer = 0; serial(async () => { changed.pending = true; }).catch(() => {}); }, SEEN_MILLISECONDS);
}
function bind(tabId, workspaceId, memberId) {
  const entry = bindings[tabId] || (bindings[tabId] = {});
  if (entry[workspaceId] === memberId) return;
  entry[workspaceId] = memberId;
  changed.tabs = true;
  if (pending.empty === workspaceId) setEmpty(null); // (it is open now)
}
function unbind(tabId, workspaceId) {
  const entry = bindings[tabId];
  if (!entry || !(workspaceId in entry)) return;
  delete entry[workspaceId];
  if (!Object.keys(entry).length) delete bindings[tabId];
  changed.tabs = true;
}
// A tab that closed: no workspace's now, and nothing waits for it.
function forgetTab(tabId) {
  if (bindings[tabId]) { delete bindings[tabId]; changed.tabs = true; }
  setKeep(tabId, null);
}
// The members some tab is bound to: 'workspace id member id'.
const boundMembers = () => new Set(Object.values(bindings).flatMap((entry) => Object.entries(entry).filter(([, memberId]) => memberId).map(([workspaceId, memberId]) => workspaceId + ' ' + memberId)));
// A tab at the address of a workspace's tab no other tab is bound to becomes that tab (unless it is one of its tabs already).
// `taken`: boundMembers(), when it is known already.
function bindByAddress(tabId, url, list, taken = null) {
  for (const workspace of list) {
    const member = memberOf(workspace, url);
    const bound = member && bindings[tabId] && bindings[tabId][workspace.id];
    if (!member || (bound && memberById(workspace, bound))) continue;
    taken ||= boundMembers();
    if (taken.has(workspace.id + ' ' + member.id)) continue;
    bind(tabId, workspace.id, member.id);
    taken.add(workspace.id + ' ' + member.id);
  }
}
// What is yet to be done, changed (each written with the rest at the end of the run of changes).
// The workspace in use, switched to while none of its tabs was open: new tabs join it all the same, until it is left (or
// it is open: then they do anyway, and it closes as any other).
function setEmpty(id) {
  if (pending.empty === id) return;
  pending.empty = id;
  changed.pending = true;
}
// Switched to from the switcher, which only shows the workspace's tabs (its buttons can be gone through one after the
// other): what leaving the one in use before does waits until the switcher closes (workspaceSwitcherClosed).
function setLeaving(leaving) {
  pending.leaving = leaving;
  changed.pending = true;
}
const awaitedLeave = () => (pending.leaving && Date.now() - pending.leaving.at < LEAVE_MILLISECONDS ? pending.leaving : null);
// A tab without a page yet, kept in a workspace (Settings) once it has one (null: no longer).
function setKeep(tabId, workspaceId) {
  if ((pending.keep[tabId] || null) === workspaceId) return;
  if (workspaceId) pending.keep[tabId] = workspaceId; else delete pending.keep[tabId];
  changed.pending = true;
}

// The workspaces as last read, read again once they changed (workspacesChanged, and after every change made here).
let known = null;
/** The workspaces ({ list, current, last }) as last read: read again only once they changed. */
export function knownWorkspaces() {
  if (!known) { known = getWorkspaces(); known.catch(() => { known = null; }); }
  return known;
}
/** The workspaces changed in storage (here or in the switcher): they are read again when next needed. */
export function workspacesChanged() { known = null; }
// The one in use is `id` now (null: none, all tabs), the one before it `last` (left out: the one in use until now).
async function use(id, last = undefined) {
  await setCurrentWorkspace(id, last);
  known = null;
  if (pending.empty !== id) setEmpty(null);
}

// ---------------------------------------------------------------- the browser's tabs and windows
const notOurs = (tab) => !!tab.incognito || isOwnUrl(tab.url || tab.pendingUrl);
const openTabs = () => chrome.tabs.query({ windowType: 'normal' }).then((tabs) => tabs.filter((tab) => !notOurs(tab)), () => []);
const tabGroups = () => (chrome.tabGroups ? chrome.tabGroups.query({}).then((groups) => new Map(groups.map((group) => [group.id, group])), () => new Map()) : Promise.resolve(new Map()));
const groupsOf = (tab) => (tab.groupId >= 0 && chrome.tabGroups ? chrome.tabGroups.get(tab.groupId).then((group) => new Map([[group.id, group]]), () => new Map()) : Promise.resolve(new Map()));
// The workspaces, the open tabs and which is in which.
async function lookAround() {
  const [state, tabs, groups] = await Promise.all([knownWorkspaces(), openTabs(), tabGroups()]);
  return { ...state, tabs, index: workspaceIndex(state.list, bindings, groups, tabs) };
}
// The addresses of the snoozed pages: a workspace's tab among them doesn't open with the others (it opens again by itself,
// at its time; opened now, it would open twice).
const snoozedPages = () => getSnoozed().then((list) => new Set(list.map((x) => normalizeUrl(x.url))), () => new Set());
const awake = (members, snoozed) => members.filter((member) => !snoozed.has(normalizeUrl(member.url)));
// Is one of the workspace's tabs open, or one that joined it (but `exceptTabId`)? The bound ones first: the browser is
// asked for its tabs only when none is.
async function hasOpenTab(workspace, exceptTabId = null) {
  for (const [tabId, entry] of Object.entries(bindings)) {
    if (Number(tabId) === exceptTabId || !(workspace.id in entry)) continue;
    if (entry[workspace.id] === '' || memberById(workspace, entry[workspace.id])) return true;
  }
  return workspace.tabs.length > 0 && (await openTabs()).some((tab) => tab.id !== exceptTabId && !!memberOf(workspace, tab.url || tab.pendingUrl));
}
const pageOf = (tab) => ({ url: tab.url || tab.pendingUrl || '', title: tab.title || '', pinned: !!tab.pinned, used: tab.lastAccessed || 0 });
// By recent use (the switcher's order), those never used since the browser started last, the one shown last of them first.
async function byUse(tabs) {
  const mru = await getMru().catch(() => []);
  const rank = new Map(mru.map((id, i) => [id, i]));
  const rankOf = (tab) => (rank.has(tab.id) ? rank.get(tab.id) : Infinity);
  return [...tabs].sort((first, second) => (rankOf(first) - rankOf(second)) || (second.lastAccessed || 0) - (first.lastAccessed || 0));
}
// Of these workspaces, the one used most recently: whose open tab (but `exceptTabId`) was shown last; else the first.
async function lastUsed(workspaceIds, index, exceptTabId) {
  const mru = await getMru().catch(() => []);
  const rank = new Map(mru.map((id, i) => [id, i]));
  let best = workspaceIds[0], bestRank = Infinity;
  for (const id of workspaceIds) {
    for (const tab of index.ownTabs(id)) if (tab.id !== exceptTabId && rank.has(tab.id) && rank.get(tab.id) < bestRank) { best = id; bestRank = rank.get(tab.id); }
  }
  return best;
}
async function show(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}
// A normal window (not a popup, not a private one) that is still there: its id, else null.
async function usableWindow(windowId) {
  if (!Number.isInteger(windowId)) return null;
  const found = await chrome.windows.get(windowId).catch(() => null);
  return found && found.type === 'normal' && !found.incognito ? found.id : null;
}
const lastWindow = () => chrome.windows.getLastFocused({ windowTypes: ['normal'] }).then((found) => (found && found.type === 'normal' && !found.incognito ? found.id : null), () => null);
// The tab on screen: the one shown in the window used last (else in `windowId`), or null.
async function tabShown(windowId) {
  const shownIn = (await lastWindow()) ?? (await usableWindow(windowId));
  if (shownIn === null) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: shownIn }).catch(() => []);
  return tab || null;
}
// The window opened for this workspace (where its tabs went last), if it is still there.
async function ownWindow(workspaceId) {
  for (const [windowId, id] of Object.entries(windowsOf)) {
    if (id !== workspaceId) continue;
    const found = await usableWindow(Number(windowId));
    if (found !== null) return found;
  }
  return null;
}
// When the browser started (or the extension was updated, or installed): KEY.BOOT_AT.
const startedAt = () => chrome.storage.session.get(KEY.BOOT_AT).then((stored) => stored[KEY.BOOT_AT] || 0, () => 0);
// Tabs opening right after the browser started are the ones it puts back (they are bound by their address only).
const restoring = async () => Date.now() - (await startedAt()) < RESTORE_MILLISECONDS;

// ---------------------------------------------------------------- the joined tabs and the windows, kept for the browser's next start
// A tab that joined a workspace is in it until it closes. The browser puts its tabs back as it starts again, but what is
// kept of open tabs is gone then (as after an update of the extension): kept by their address too, in storage.local
// (KEY.WORKSPACE_JOINED, a moment after they change), those tabs join again as they come back (rejoin). One that closes
// with its window becomes one of its workspace's own tabs, as closing the workspace makes it (windowGone), unless the
// browser quit with it. So with the windows opened for a workspace (KEY.WORKSPACE_WINDOW_PAGES, by their tabs' addresses):
// each is its window again once the browser has put it back (giveWindowsBack).
let keptTimer = 0, joinedWritten = '', windowPagesWritten = ''; // (KEY.WORKSPACE_JOINED and KEY.WORKSPACE_WINDOW_PAGES as last read or written)
function keptSoon() {
  if (!keptTimer) keptTimer = setTimeout(() => { keptTimer = 0; serial(writeKept).catch(() => {}); }, JOINED_MILLISECONDS);
}
async function writeKept() {
  const { list } = await knownWorkspaces();
  const ids = new Set(list.map((workspace) => workspace.id));
  await writeJoined(ids);
  await writeWindowPages(ids);
}
async function writeJoined(ids) {
  const kept = [];
  for (const [tabId, page] of joinedPages) {
    const entry = bindings[tabId] || {};
    const joined = Object.keys(entry).filter((id) => entry[id] === '');
    if (!joined.length) { joinedPages.delete(tabId); continue; } // (one of its own tabs now, or in none)
    for (const workspace of joined) if (ids.has(workspace)) kept.push({ workspace, tab: tabId, url: page.url, pinned: page.pinned });
  }
  joinedWaiting = joinedWaiting.filter((entry) => ids.has(entry.workspace));
  kept.push(...joinedWaiting); // (with their window, those gone with it: a worker started again still knows to wait for it)
  const value = kept.slice(0, WORKSPACE_LIMITS.JOINED), json = JSON.stringify(value);
  if (json === joinedWritten) return;
  joinedWritten = json;
  await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: value }).catch(() => { joinedWritten = ''; });
}
// Each window opened for a workspace by the addresses of its tabs now (one with none of them is not kept); those of the
// windows gone and from before the browser started again, as they were.
async function writeWindowPages(ids) {
  const opened = Object.keys(windowsOf).map(Number);
  const tabs = opened.length ? await openTabs() : [];
  const fresh = opened.map((windowId) => ({ workspace: windowsOf[windowId], urls: windowUrls(tabs.filter((tab) => tab.windowId === windowId)), window: windowId }));
  const others = windowPages.filter((entry) => entry.window === undefined || !(entry.window in windowsOf));
  windowPages = [...fresh.filter((entry) => entry.urls.length), ...others].filter((entry) => ids.has(entry.workspace)).slice(0, WORKSPACE_LIMITS.WINDOWS);
  const json = JSON.stringify(windowPages);
  if (json === windowPagesWritten) return;
  windowPagesWritten = json;
  await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: windowPages }).catch(() => { windowPagesWritten = ''; });
}
const hasJoined = (tabId) => !!bindings[tabId] && Object.values(bindings[tabId]).includes('');
// The page a joined tab is at now (`url`), as kept. One that can't be a workspace's tab (a New Tab page, the browser's own)
// isn't: closing with its window it isn't kept in it, as closing the workspace doesn't keep it.
function noteJoined(tab, url) {
  const before = joinedPages.get(tab.id);
  if (!isMemberUrl(url)) {
    if (before) { joinedPages.delete(tab.id); keptSoon(); }
    return;
  }
  if (before && before.url === url && before.pinned === !!tab.pinned) return;
  joinedPages.set(tab.id, { url, pinned: !!tab.pinned });
  keptSoon();
}
/**
 * Joined tabs that are gone (joinedWaiting) whose page is among `tabs` join their workspace again (one of `list`; those of
 * a workspace deleted since are forgotten): the same tab when it is still there (the extension was updated), else the
 * first at its address that isn't in it yet (the browser put it back). `all`: those from before the browser started again
 * too; else only those gone with their window a moment ago (reopened).
 */
function rejoin(tabs, all, list) {
  const atAddress = new Map(); // normalized address -> the tabs there
  for (const tab of tabs) {
    const key = normalizeUrl(tab.url || tab.pendingUrl);
    if (!atAddress.has(key)) atAddress.set(key, []);
    atAddress.get(key).push(tab);
  }
  const ids = new Set(list.map((workspace) => workspace.id));
  joinedWaiting = joinedWaiting.filter((entry) => {
    if (!ids.has(entry.workspace)) return false;
    const there = (all || entry.window !== undefined) && atAddress.get(normalizeUrl(entry.url));
    if (!there) return true;
    const free = (tab) => !(bindings[tab.id] && entry.workspace in bindings[tab.id]);
    const tab = there.find((x) => x.id === entry.tab && free(x)) || there.find(free);
    if (!tab) return true;
    bind(tab.id, entry.workspace, '');
    noteJoined(tab, entry.url);
    return false;
  });
}
// The window `windowId` closed with these joined tabs ([{ workspace, tab, url, pinned }]): they are kept (and join again
// if it is reopened) until it is known whether the browser quit with it (windowGone).
function keepWhenWindowGone(windowId, entries) {
  if (!entries.length) return;
  joinedWaiting.push(...entries.map((entry) => ({ ...entry, window: windowId })));
  keptSoon();
  windowGoneSoon(windowId);
}
// Windows closed whose fate waits: a moment (windowsGone), or, closed as the last one with the browser running on (a Mac),
// until another window opens (untilWindowOpens: workspaceWindowCreated).
const windowsGone = new Set(), untilWindowOpens = new Set();
function windowGoneSoon(windowId) {
  if (windowsGone.has(windowId)) return;
  windowsGone.add(windowId);
  setTimeout(() => serial(() => windowGone(windowId)).catch(() => {}), WINDOW_GONE_MILLISECONDS);
}
/**
 * The window `windowId` closed a moment ago, and other windows are open (the browser didn't quit with it): the tabs that
 * had joined a workspace and closed with it become its own tabs, with the titles they had (the closed tabs' log), as
 * closing the workspace makes them (web pages only, while it has room); and, opened for a workspace, it is kept as its
 * window no more. With no window left the browser quit with it (they join again as it puts them back, and it is its
 * workspace's window again), or it runs on with none (a Mac): the next window that opens says which. Those reopened
 * meanwhile have joined again already.
 */
async function windowGone(windowId) {
  windowsGone.delete(windowId);
  const gone = joinedWaiting.filter((entry) => entry.window === windowId);
  if (!gone.length && !windowPages.some((entry) => entry.window === windowId)) return;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
  if (windows.some((found) => found.id === windowId)) return; // (one with its id is open: not that one, from before the browser started again)
  if (!windows.length) { untilWindowOpens.add(windowId); return; }
  joinedWaiting = joinedWaiting.filter((entry) => entry.window !== windowId);
  windowPages = windowPages.filter((entry) => entry.window !== windowId);
  keptSoon();
  if (!gone.length) return;
  const titles = new Map((await getClosedLog().catch(() => [])).map((closed) => [normalizeUrl(closed.url), closed.title]));
  const pages = new Map(); // workspace id -> its tabs to keep
  for (const entry of gone) {
    if (!pages.has(entry.workspace)) pages.set(entry.workspace, []);
    pages.get(entry.workspace).push({ url: entry.url, title: titles.get(normalizeUrl(entry.url)) || '', pinned: entry.pinned });
  }
  for (const [workspaceId, kept] of pages) await addMembers(workspaceId, kept);
  known = null;
}
/**
 * A window opened: the browser still runs, so the windows closed as the last one (a Mac) were closed for good: windowGone,
 * a moment from now (as after any window closed: one reopened meanwhile has its joined tabs join again). A worker started
 * by it (stopped while no window was left) knows them from what it kept (load).
 */
export async function workspaceWindowCreated() {
  await load();
  for (const windowId of untilWindowOpens) windowGoneSoon(windowId);
  untilWindowOpens.clear();
}
/** A tab of the window `windowId` opened, closed, moved or went to another page: opened for a workspace, it is kept by its tabs' addresses again, a moment later. */
export async function workspaceWindowTabsChanged(windowId) {
  await load();
  if (windowId in windowsOf) keptSoon();
}
// Once the browser has put its tabs back (RESTORE_MILLISECONDS after it started; at once after an update): the joined tabs
// that didn't come back are forgotten, and the workspaces have their windows again (giveWindowsBack).
let restoredTimer = 0;
async function whenRestored() {
  const at = await startedAt();
  clearTimeout(restoredTimer);
  restoredTimer = setTimeout(() => serial(async () => {
    const before = joinedWaiting.length;
    joinedWaiting = joinedWaiting.filter((entry) => entry.window !== undefined); // (gone with their window since: until it is known whether the browser quit)
    if (joinedWaiting.length !== before) keptSoon();
    await giveWindowsBack();
  }).catch(() => {}), Math.max(0, at + RESTORE_MILLISECONDS - Date.now()));
}
/**
 * Each workspace has its windows again (which windows were opened for one is forgotten as the browser starts again, or the
 * extension is updated): each window opened for it before, as kept (KEY.WORKSPACE_WINDOW_PAGES), is the window put back
 * most like it (at least half of their addresses the same, as named windows find theirs: utils/window-names.js), while its
 * tabs there are its own (or joined it), none another's, and none is a page of no workspace. Never another window, however
 * many of its tabs are there. Those that didn't come back are forgotten.
 */
async function giveWindowsBack() {
  const waiting = windowPages.filter((entry) => entry.window === undefined);
  if (!waiting.length) return;
  const { list, tabs, index } = await lookAround();
  const windows = new Map(); // window id -> { tabs, owners: the workspaces whose own (or joined) tabs are there, stray: a page of no workspace is }
  for (const tab of tabs) {
    if (!windows.has(tab.windowId)) windows.set(tab.windowId, { tabs: [], owners: new Set(), stray: false });
    const counted = windows.get(tab.windowId), ids = index.tabWorkspaces(tab);
    counted.tabs.push(tab);
    if (!ids.length && isWorthReopening(tab.url || tab.pendingUrl)) counted.stray = true;
    for (const id of ids) if (index.how(tab, id) !== 'rule') counted.owners.add(id);
  }
  const ids = new Set(list.map((workspace) => workspace.id)), pairs = [];
  for (const [windowId, { tabs: there, owners, stray }] of windows) {
    if (windowId in windowsOf || stray || owners.size !== 1) continue;
    const urls = windowUrls(there);
    for (const entry of waiting) {
      if (!ids.has(entry.workspace) || !owners.has(entry.workspace)) continue;
      const score = similarity(entry.urls, urls);
      if (score >= WINDOW_NAMES.MATCH) pairs.push({ entry, windowId, score });
    }
  }
  pairs.sort((first, second) => second.score - first.score); // (the closest first)
  for (const { entry, windowId } of pairs) {
    if (entry.window !== undefined || windowId in windowsOf) continue;
    entry.window = windowId;
    windowsOf[windowId] = entry.workspace;
    changed.windows = true;
  }
  windowPages = windowPages.filter((entry) => entry.window !== undefined);
  keptSoon();
}

// ---------------------------------------------------------------- opening a workspace's tabs
// Opened to load only when visited: Chrome puts a tab to sleep once its address is there (before, it would forget it) and
// its page has said its title (asleep, a tab keeps the title it had: until then it is its address), or a moment after its
// address came, unless it was shown meanwhile; Firefox opens it asleep to begin with (tabs.create: discarded, with its
// title). A few load at a time (each loading page is a process of its own): the next one opens once one of them is asleep,
// shown or closed, or after a while.
const toSleep = new Map(); // tab id -> frees its place
const titleTimers = new Map(); // tab id -> the wait for its title, its address there
const slotsTaken = new Set(); // promises, each resolved as its tab frees its place
const addressed = (tab) => !!tab && !!tab.url && !tab.pendingUrl && tab.url !== 'about:blank';
// ...and its title is its page's own (Chrome shows the address, without its scheme, until the page says one), or it has
// loaded (one without a title keeps showing its address).
const titled = (tab) => addressed(tab) && (tab.status === 'complete' || (!!tab.title && !tab.url.includes(tab.title)));
function sleepWhenAddressed(tab) {
  if (titled(tab)) { sleepTab(tab.id); return; }
  let free = null;
  const slot = new Promise((resolve) => { free = resolve; });
  const timer = setTimeout(free, SLOT_MILLISECONDS);
  slotsTaken.add(slot);
  slot.then(() => { clearTimeout(timer); slotsTaken.delete(slot); });
  forgetSleep(tab.id);
  toSleep.set(tab.id, free);
  if (addressed(tab)) waitForTitle(tab.id);
}
// Its address is there: it goes to sleep once its title is, or TITLE_MILLISECONDS from now.
function waitForTitle(tabId) {
  if (titleTimers.has(tabId)) return;
  titleTimers.set(tabId, setTimeout(() => {
    titleTimers.delete(tabId);
    if (!toSleep.has(tabId)) return;
    forgetSleep(tabId);
    sleepTab(tabId);
  }, TITLE_MILLISECONDS));
}
// It goes to sleep no more (it is shown, closed, or asleep now); its place is free.
function forgetSleep(tabId) {
  clearTimeout(titleTimers.get(tabId));
  titleTimers.delete(tabId);
  const free = toSleep.get(tabId);
  if (!free) return;
  toSleep.delete(tabId);
  free();
}
// Until there is a place among the tabs loading their address before they go to sleep.
async function sleepSlot() {
  while (slotsTaken.size >= SLEEP_SLOTS) await Promise.race(slotsTaken);
}
async function sleepTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.active || tab.discarded) return;
    const slept = await chrome.tabs.discard(tabId);
    if (slept && Number.isInteger(slept.id) && slept.id !== tabId) workspaceTabReplaced(slept.id, tabId); // (an older browser gives it a new id)
  } catch {}
}
// One of them opened: at `index` in out.windowId, or in a new window (kept as the workspace's), bound to its member.
// Resolves to its tab, or null when the browser won't open it (Firefox and file: addresses).
async function openMember(workspace, member, out, { index, active, asleep }) {
  let tab = null;
  try {
    if (out.windowId === null) {
      const made = await chrome.windows.create({ url: member.url, focused: active });
      out.windowId = made.id;
      windowsOf[made.id] = workspace.id;
      changed.windows = true;
      tab = (made.tabs || [])[0] || null;
      if (tab && member.pinned) tab = await chrome.tabs.update(tab.id, { pinned: true }).catch(() => tab);
      if (tab && asleep) sleepWhenAddressed(tab); // (shown until the next one is)
    } else {
      const born = asleep && IS_FIREFOX && !member.pinned; // (Firefox can't make a pinned tab asleep)
      tab = await chrome.tabs.create({ windowId: out.windowId, url: member.url, index, active, pinned: member.pinned, ...(born ? { discarded: true, ...(member.title ? { title: member.title } : {}) } : {}) });
      if (asleep && !born) sleepWhenAddressed(tab);
    }
  } catch { return null; }
  if (!tab) return null;
  bind(tab.id, workspace.id, member.id);
  return tab;
}
/**
 * Open `members` of `workspace` in `target` (a window id, or 'new': a new window, then kept as the workspace's), in their
 * order after the window's tabs, pinned ones pinned, each bound to its member. `shown`: the member whose tab is shown, made
 * first so it is on screen at once (one the browser won't open: the next that opens is shown); with `lazy` the others load
 * only when visited. Resolves once that first tab is open, to { tabId: the shown one's (null: none shown, or none would
 * open), count: how many are opening, all told, rest }: rest() opens the others, each in a run of changes of its own (so it
 * is called once the run this is called in is over), and resolves to all their tabs' ids, in their order.
 */
async function openInto(workspace, members, target, { shown = null, lazy = false, focus = true } = {}) {
  const out = { windowId: target === 'new' ? null : target };
  const placed = new Map(); // member -> its tab's id
  const tried = new Set();
  let base = out.windowId === null ? 0 : (await chrome.tabs.query({ windowId: out.windowId }).catch(() => [])).length;
  // Where a member's tab goes: after the tabs of the members before it.
  const indexOf = (member) => { let index = base; for (const other of members) { if (other === member) break; if (placed.has(other)) index++; } return index; };
  let tabId = null;
  if (shown || out.windowId === null) {
    for (const member of shown ? [shown, ...members.filter((x) => x !== shown)] : members) {
      tried.add(member);
      const tab = await openMember(workspace, member, out, { index: indexOf(member), active: !!shown && focus, asleep: lazy && !shown });
      if (!tab) continue;
      placed.set(member, tab.id);
      if (shown) tabId = tab.id;
      break;
    }
    if (tabId !== null && focus) await chrome.windows.update(out.windowId, { focused: true }).catch(() => {});
  }
  const others = members.filter((member) => !tried.has(member));
  async function rest() {
    let anchored = false;
    for (const member of others) {
      if (lazy && !(IS_FIREFOX && !member.pinned)) await sleepSlot(); // (Chrome: until a place is free among those loading)
      await serial(async () => {
        if (!anchored) { // (where the tab opened first is now: the others go around it)
          anchored = true;
          const [first] = placed.values();
          const tab = first === undefined ? null : await chrome.tabs.get(first).catch(() => null);
          base = tab && tab.windowId === out.windowId ? tab.index : (await chrome.tabs.query({ windowId: out.windowId }).catch(() => [])).length;
        }
        const tab = await openMember(workspace, member, out, { index: indexOf(member), active: false, asleep: lazy });
        if (tab) placed.set(member, tab.id);
      });
    }
    return members.filter((member) => placed.has(member)).map((member) => placed.get(member));
  }
  return { tabId, count: placed.size + others.length, rest };
}
// The tab of a closed workspace shown when it opens again: the one shown last, else its first.
const firstShown = (members) => members.reduce((best, member) => (member.used > best.used ? member : best), members[0]);

// ---------------------------------------------------------------- closing and leaving
// Closing all the tabs of a window would close it (and, the last one, the browser): a New Tab page opens in it first,
// joined to no workspace.
const leftAlone = new Set(); // tab ids: New Tab pages opened so
async function keepWindowsOpen(tabs) {
  const closing = new Set(tabs.map((tab) => tab.id));
  for (const windowId of new Set(tabs.map((tab) => tab.windowId))) {
    const all = await chrome.tabs.query({ windowId }).catch(() => null);
    if (!all || all.some((tab) => !closing.has(tab.id))) continue;
    const blank = await chrome.tabs.create({ windowId, active: true }).catch(() => null);
    if (blank) leftAlone.add(blank.id);
  }
}
/**
 * Close these open tabs of `workspace`, keeping them in it: those that aren't its tabs yet (joined, taken in by a rule)
 * become its tabs first, and each keeps when it was last shown. Pinned tabs only its rules take in stay open (a rule for
 * pinned tabs takes in every one), as do pages it can't keep (no room left, not a web page; they are in it no more) but
 * blank ones and New Tab pages. A window none of whose tabs would be left keeps a New Tab page. Resolves to { closed: tab
 * ids, memberIds: the ids of its tabs that closed, in its order, windowId: the window most of them closed from (null: none
 * closed), where an Undo opens them again }.
 */
async function closeTabs(workspace, tabs, index) {
  await workspaceWriteTabs(); // (where they are and what they show, first)
  const members = [], saving = [], staying = [], closing = new Set();
  for (const tab of tabs) {
    const member = index.memberOfTab(tab, workspace.id), url = tab.url || tab.pendingUrl;
    if (member) members.push([tab, member]);
    else if (tab.pinned && index.how(tab, workspace.id) === 'rule') continue;
    else if (isMemberUrl(url)) saving.push(tab);
    else if (!isWorthReopening(url)) closing.add(tab);
    else staying.push(tab);
  }
  const saved = saving.length ? await addMembers(workspace.id, saving.map(pageOf)) : { members: [] };
  const used = Object.fromEntries(members.filter(([tab, member]) => tab.lastAccessed > member.used).map(([tab, member]) => [member.id, { used: tab.lastAccessed }]));
  if (Object.keys(used).length) await changeMembers({ [workspace.id]: used });
  known = null;
  const memberIds = new Set(members.map(([, member]) => member.id));
  saving.forEach((tab, i) => { if (saved.members[i]) { memberIds.add(saved.members[i].id); closing.add(tab); } else staying.push(tab); });
  for (const [tab] of members) closing.add(tab);
  for (const tab of staying) unbind(tab.id, workspace.id); // (it is closed: they stay open, in it no more)
  const gone = tabs.filter((tab) => closing.has(tab)); // (in their order)
  await keepWindowsOpen(gone);
  const ids = gone.map((tab) => tab.id);
  if (ids.length) await chrome.tabs.remove(ids).catch(() => Promise.all(ids.map((id) => chrome.tabs.remove(id).catch(() => {})))); // (one already gone fails them all)
  for (const id of ids) forgetTab(id);
  const after = (await knownWorkspaces()).list.find((x) => x.id === workspace.id);
  const counts = new Map(); // window id -> how many of them closed there
  for (const tab of gone) counts.set(tab.windowId, (counts.get(tab.windowId) || 0) + 1);
  const [windowId] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [null, 0]);
  return { closed: ids, memberIds: after ? after.tabs.filter((member) => memberIds.has(member.id)).map((member) => member.id) : [...memberIds], windowId };
}
/**
 * What switching away from `fromId` to `toId` does to its tabs (not those in `toId` too, nor those in `spare`: the tab it
 * was asked from, the one shown), as Settings say: nothing, put them to sleep (not one shown or playing), or close them
 * (closeTabs). Only once something of `toId` is on screen: else the old one's tabs stay as they are.
 */
async function leave(fromId, toId, settings, spare = []) {
  if (settings.leave === 'keep' || !fromId || fromId === toId) return;
  const { list, index } = await lookAround();
  const from = list.find((workspace) => workspace.id === fromId);
  if (!from || !index.openTabs(toId).length) return;
  const leaving = index.openTabs(fromId).filter((tab) => !spare.includes(tab.id) && !index.has(tab, toId));
  if (settings.leave === 'sleep') {
    for (const tab of leaving) if (!tab.active && !tab.audible && !tab.discarded) await chrome.tabs.discard(tab.id).catch(() => {});
  } else await closeTabs(from, leaving, index);
}
// The one in use none of whose tabs is open any more (it was closed, or the last of them closed): none is in use now, it is
// the one before. Not while no window is left (the browser quitting: it is still in use when it starts again). Another open
// tab at the address of one of its tabs is that tab now (so it is seen when that one closes too).
async function leaveClosed() {
  const { list, current } = await knownWorkspaces();
  const workspace = list.find((x) => x.id === current);
  if (!workspace || Object.values(bindings).some((entry) => entry[current] === '' || memberById(workspace, entry[current]))) return;
  const atAddress = (await openTabs()).filter((tab) => memberOf(workspace, tab.url || tab.pendingUrl));
  const taken = boundMembers();
  for (const tab of atAddress) bindByAddress(tab.id, tab.url || tab.pendingUrl, [workspace], taken);
  if (atAddress.length) return;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => null);
  if (windows && windows.length) await use(null);
}
// After a run of tabs closed: if one was the workspace in use's (closedFrom: the workspaces they were in), is it closed now?
let closedTimer = 0, closedFrom = new Set();
const closedSoon = () => {
  clearTimeout(closedTimer);
  closedTimer = setTimeout(() => serial(async () => {
    const from = closedFrom;
    closedFrom = new Set();
    if (from.has((await knownWorkspaces()).current)) await leaveClosed();
  }).catch(() => {}), CLOSED_MILLISECONDS);
};

// ---------------------------------------------------------------- MESSAGE.WORKSPACE
/**
 * Switch to the workspace `id`: it is the one in use (the one before it becomes `last`). With `focus` (a page's shortcut, a
 * workspace none of whose tabs the switcher shows), it shows: open (one of its tabs, or one that joined it), its tab used
 * last is shown, or the page's own when it is one ('here'); else, having tabs (not snoozed: they open by themselves, at
 * their time), they open (in its own window, else in the window of `sourceTabId` / `windowId` or a new one, as Settings
 * and `where` say), the one shown last on screen, the others loading only when visited (Settings) and still opening when it
 * answers; else (rules only) the tab its rules take in used last. Then, something of it on screen, what leaving the one
 * before does (spared: the page it was asked from, the tab shown). Answers { ok, name, opened, tabId?, state: 'here' |
 * 'shown' | 'opened' | 'empty' } ('empty': nothing of it to show). Without `focus` only the first part: leaving waits for
 * the switcher to close, and the one in use before the switcher's buttons were gone through stays the one before.
 */
async function switchTo({ id, where, windowId, sourceTabId, focus }, settings) {
  let opening = null;
  const answer = await serial(async () => {
    const { list, current, last, tabs, index } = await lookAround();
    const workspace = list.find((x) => x.id === id);
    if (!workspace) return { ok: false, error: 'no such workspace' };
    const answer = { ok: true, name: workspace.name, opened: 0 };
    let waited = awaitedLeave();
    if (!focus) {
      if (!waited && current && current !== id) setLeaving(waited = { from: current, last, at: Date.now() });
      if (current !== id) await use(id, !waited ? current : waited.from === id ? waited.last : waited.from);
      setEmpty(index.isOpen(id) ? null : id);
      return answer;
    }
    const from = waited ? waited.from : current;
    if (waited) setLeaving(null);
    if (current !== id) await use(id, from !== id ? from : waited ? waited.last : last);
    const sourceTab = tabs.find((tab) => tab.id === sourceTabId) || null;
    const showOne = async (candidates) => {
      if (sourceTab && candidates.includes(sourceTab)) return Object.assign(answer, { tabId: sourceTab.id, state: 'here' });
      const [tab] = await byUse(candidates);
      await show(tab);
      return Object.assign(answer, { tabId: tab.id, state: 'shown' });
    };
    const own = index.ownTabs(id);
    const snoozed = own.length ? null : await snoozedPages();
    if (own.length) await showOne(own);
    else if (awake(workspace.tabs, snoozed).length) {
      await workspaceWriteTabs(); // (when each was last shown)
      const fresh = (await knownWorkspaces()).list.find((x) => x.id === id) || workspace;
      const members = awake(fresh.tabs, snoozed);
      const target = await switchTarget(fresh, { where, windowId, sourceTab }, settings);
      opening = await openInto(fresh, members, target, { shown: firstShown(members), lazy: settings.lazy });
      if (opening.tabId !== null) Object.assign(answer, { opened: opening.count, tabId: opening.tabId, state: 'opened' });
      else answer.state = 'empty';
    } else if (index.openTabs(id).length) await showOne(index.openTabs(id));
    else answer.state = 'empty';
    if (answer.state !== 'opened') setEmpty(own.length ? null : id);
    if (answer.state !== 'empty') await leave(from, id, settings, [sourceTabId, answer.tabId]);
    return answer;
  });
  if (opening) opening.rest().catch(() => {});
  return answer;
}
// Where a closed workspace's tabs open: the window opened for it, else as Settings say (the window you are in, or a new
// one); `where` says which instead ('current' is the window you are in, even with a window of its own).
async function switchTarget(workspace, { where, windowId, sourceTab }, settings) {
  if (where === 'new') return 'new';
  if (where === 'auto') {
    const own = await ownWindow(workspace.id);
    if (own !== null) return own;
    if (settings.window === 'new') return 'new';
  }
  return (await usableWindow(sourceTab ? sourceTab.windowId : windowId)) ?? (await usableWindow(windowId)) ?? (await lastWindow()) ?? 'new';
}
/**
 * Open closed tabs of the workspace `id`: `memberIds`, or all of them (but the snoozed ones, which open by themselves at
 * their time). In `windowId` when given, else in its own window, else where its tab used last is; else, it being closed,
 * as switching to it opens them (Settings: in a new window), or in the window of `sourceTabId` or the one used last
 * (`where`: 'new' for a new window, 'current' for that window whatever Settings say).
 * With `focus` the first is shown (and the others load only when visited, Settings), and it answers once it is: { ok,
 * opened, tabId, tabIds: [it] }; without, all open behind, and it answers once they are: { ok, opened, tabId, tabIds }.
 * `use` (the switcher's Undo of closing the one in use): it is the one in use again once they are open, `last` the one
 * before it, as before it closed (useAgain).
 */
async function openMembers({ id, memberIds, where, windowId, sourceTabId, focus, use: again, last }, settings) {
  const { answer, opening } = await serial(async () => {
    await workspaceWriteTabs();
    const { list, tabs, index } = await lookAround();
    const workspace = list.find((x) => x.id === id);
    if (!workspace) return { answer: { ok: false, error: 'no such workspace' } };
    const wanted = memberIds ? new Set(memberIds) : null;
    const members = wanted ? index.closedMembers(id).filter((member) => wanted.has(member.id)) : awake(index.closedMembers(id), await snoozedPages());
    if (!members.length) return { answer: { ok: true, opened: 0 } };
    let target = where === 'new' ? 'new' : (await usableWindow(windowId)) ?? (await ownWindow(id));
    if (target === null && index.isOpen(id)) target = await usableWindow((await byUse(index.ownTabs(id)))[0].windowId);
    else if (target === null && where === 'auto' && settings.window === 'new') target = 'new'; // (closed: as switching to it opens its tabs)
    if (target === null) target = (await usableWindow((tabs.find((tab) => tab.id === sourceTabId) || {}).windowId)) ?? (await lastWindow()) ?? 'new';
    return { opening: await openInto(workspace, members, target, { shown: focus ? members[0] : null, lazy: settings.lazy && members.length > 1, focus }) };
  });
  if (!opening) {
    if (again && answer.ok) await useAgain(id, last);
    return answer;
  }
  if (focus) {
    opening.rest().catch(() => {});
    if (again) await useAgain(id, last);
    return opening.tabId === null ? { ok: true, opened: 0, tabId: null, tabIds: [] } : { ok: true, opened: opening.count, tabId: opening.tabId, tabIds: [opening.tabId] };
  }
  const tabIds = await opening.rest();
  if (again) await useAgain(id, last);
  return { ok: true, opened: tabIds.length, tabId: tabIds[0] ?? null, tabIds };
}
// The one in use again (an Undo of closing it), its tabs open (bound: the check that the one in use has closed, which may
// still be waiting since they closed, finds them), `last` the one before it as it was then (unless another one is in use
// now: that one). Nothing else: no leaving waits for the switcher to close, as switching to it from there would leave.
const useAgain = (id, last) => serial(async () => {
  const { current } = await knownWorkspaces();
  if (current !== id) await use(id, current === null ? last : current);
});
/**
 * The workspace `id`, which closed while the switcher showed it (it kept it on screen), is open again there (its tabs
 * reopened: Ctrl+Z): it is the one in use again, as Close's Undo makes it (useAgain). Not while none of its tabs is open.
 * Answers { ok, used }.
 */
async function useOpenAgain({ id, last }) {
  const open = await serial(async () => (await lookAround()).index.isOpen(id));
  if (open) await useAgain(id, last);
  return { ok: true, used: open };
}
/**
 * Close the workspace `id` (closeTabs, every open tab of it): its tabs stay in it. The one in use, it is in use no more.
 * Answers { ok, closed, memberIds, windowId } (Undo: open-members of those, in that window).
 */
function closeWorkspace({ id }) {
  return serial(async () => {
    const { list, current, index } = await lookAround();
    const workspace = list.find((x) => x.id === id);
    if (!workspace) return { ok: false, error: 'no such workspace' };
    const answer = { ok: true, ...(await closeTabs(workspace, index.openTabs(id), index)) };
    if (current === id) await leaveClosed();
    return answer;
  });
}
/** Put the open tabs of the workspace `id` to sleep (not one shown or playing). Answers { ok, slept }. */
function sleepWorkspace({ id }) {
  return serial(async () => {
    const { list, index } = await lookAround();
    if (!list.some((x) => x.id === id)) return { ok: false, error: 'no such workspace' };
    let slept = 0;
    for (const tab of index.openTabs(id)) {
      if (tab.active || tab.audible || tab.discarded) continue;
      if (await chrome.tabs.discard(tab.id).then(() => true, () => false)) slept++;
    }
    return { ok: true, slept };
  });
}
/**
 * Make open tabs (`tabIds`: they are bound to it) and `pages` ([{ url, title, pinned, index?, id? }]: an Undo of 'remove'
 * gives back what it answered; an open tab at the address of one is bound to it, as one opened there would be) tabs of the
 * workspace `id`. Joined tabs stay in it this way ('keep'). A tab of a popup or an app's window is added too, but not
 * bound: only the normal windows' tabs are a workspace's open tabs. Answers { ok, added, kept, skipped, addedIds } (kept:
 * it had them already; skipped: not web pages, or no room left; addedIds: the ids of the tabs it has now that it didn't
 * have, what an Undo takes out again).
 */
function addToWorkspace({ id, tabIds, pages }) {
  return serial(async () => {
    const [{ list }, tabs] = await Promise.all([knownWorkspaces(), openTabs()]);
    if (!list.some((x) => x.id === id)) return { ok: false, error: 'no such workspace' };
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const elsewhere = await Promise.all((tabIds || []).filter((tabId) => !byId.has(tabId)).map((tabId) => chrome.tabs.get(tabId).catch(() => null)));
    const outside = new Map(elsewhere.filter((tab) => tab && !notOurs(tab)).map((tab) => [tab.id, tab]));
    const given = (tabIds || []).map((tabId) => byId.get(tabId) || outside.get(tabId)).filter(Boolean);
    const had = new Set(list.find((x) => x.id === id).tabs.map((member) => member.id));
    const result = await addMembers(id, [...given.map(pageOf), ...pages]);
    known = null;
    given.forEach((tab, i) => {
      if (!result.members[i] || !byId.has(tab.id)) return;
      bind(tab.id, id, result.members[i].id);
      setKeep(tab.id, null);
    });
    const fresh = new Set(result.members.slice(given.length).filter((member) => member && !had.has(member.id)).map((member) => normalizeUrl(member.url)));
    if (fresh.size) { // (so the open one is seen to close: its workspace is closed then)
      const workspace = (await knownWorkspaces()).list.filter((x) => x.id === id), taken = boundMembers();
      for (const tab of tabs) if (fresh.has(normalizeUrl(tab.url || tab.pendingUrl))) bindByAddress(tab.id, tab.url || tab.pendingUrl, workspace, taken);
    }
    const addedIds = [...new Set(result.members.filter((member) => member && !had.has(member.id)).map((member) => member.id))];
    return { ok: true, added: result.added, kept: result.kept, skipped: result.skipped, addedIds };
  });
}
/** Take `memberIds` out of the workspace `id`: their open tabs stay open, in it no more. Answers { ok, removed: [{ ...member, index }] }. */
function removeFromWorkspace({ id, memberIds }) {
  return serial(async () => {
    const removed = await removeMembers(id, memberIds || []);
    known = null;
    const gone = new Set(removed.map(({ member }) => member.id));
    for (const tabId of Object.keys(bindings)) if (gone.has(bindings[tabId][id])) unbind(tabId, id);
    return { ok: true, removed: removed.map(({ member, index }) => ({ ...member, index })) };
  });
}
/**
 * The workspace `id` is the one in use now (one of its tabs was opened or shown for it, outside the switcher: a link opened
 * in it), the one in use until now the one before it. Leaving that one does nothing, as going to a tab of another does.
 */
export function useWorkspace(id) {
  return serial(async () => {
    const { list, current } = await knownWorkspaces();
    if (current !== id && list.some((x) => x.id === id)) await use(id);
  });
}
/** No workspace in use: all tabs (from the switcher's buttons, the one before stays the one in use before they were gone through). */
function leaveWorkspaces() {
  return serial(async () => {
    const waited = awaitedLeave();
    await use(null, waited ? waited.from : undefined);
    return { ok: true };
  });
}

const ACTIONS = {
  switch: switchTo, 'open-members': openMembers, use: useOpenAgain, close: closeWorkspace, sleep: sleepWorkspace,
  add: addToWorkspace, keep: addToWorkspace, remove: removeFromWorkspace, leave: leaveWorkspaces,
};
// What a message may ask, as asked (MESSAGE.WORKSPACE comes from the switcher; background.js checks who sends it).
function cleanRequest(message) {
  const strings = (value) => (Array.isArray(value) ? value.filter((x) => typeof x === 'string').slice(0, WORKSPACE_LIMITS.TABS) : null);
  return {
    id: typeof message.id === 'string' ? message.id : null,
    memberIds: strings(message.memberIds),
    tabIds: Array.isArray(message.tabIds) ? message.tabIds.filter(Number.isInteger).slice(0, 500) : null,
    pages: Array.isArray(message.pages) ? message.pages.slice(0, WORKSPACE_LIMITS.TABS) : [],
    where: ['auto', 'new', 'current'].includes(message.where) ? message.where : 'auto',
    windowId: Number.isInteger(message.windowId) ? message.windowId : null,
    sourceTabId: Number.isInteger(message.sourceTabId) ? message.sourceTabId : null,
    focus: message.focus !== false,
    use: message.use === true,
    last: typeof message.last === 'string' ? message.last : null,
  };
}
/**
 * Do what a MESSAGE.WORKSPACE (or a shortcut on a page, or a menu) asks: { action: 'switch' | 'open-members' | 'use' |
 * 'close' | 'sleep' | 'add' | 'keep' | 'remove' | 'leave', id, ... } (cleanRequest). Resolves to the answer ({ ok, ... }).
 */
export async function workspaceAction(message, preferences) {
  const action = message && typeof message.action === 'string' && Object.hasOwn(ACTIONS, message.action) ? ACTIONS[message.action] : null;
  if (!action) return { ok: false, error: 'unknown action' };
  known = null; // (read anew: the switcher may have just made or changed the one it asks about, before storage told us)
  return action(cleanRequest(message), await settingsFrom(preferences));
}
/**
 * The switcher closed (opened over the tab `sourceTabId` in the window `windowId`): what leaving the workspace it switched
 * away from does happens now, not to that tab nor to the one shown now. Closed on a tab of that workspace (and not of the
 * one in use), it is still in use: nothing leaves.
 */
export async function workspaceSwitcherClosed(preferences, { sourceTabId = null, windowId = null } = {}) {
  await serial(async () => {
    const waited = awaitedLeave();
    if (pending.leaving) setLeaving(null);
    if (!waited) return;
    const { list, current, index } = await lookAround();
    if (!current || current === waited.from) return;
    const shown = await tabShown(windowId);
    const from = list.find((workspace) => workspace.id === waited.from);
    if (shown && from && ownsTab(from, shown, bindings) && !index.has(shown, current)) return use(waited.from, waited.last);
    await leave(waited.from, current, await settingsFrom(preferences), [sourceTabId, shown ? shown.id : null]);
  });
}

// ---------------------------------------------------------------- following the tabs
let removedAt = 0; // when a tab last closed
/**
 * A new tab: at the address of a workspace's tab no other tab has, it is that tab. Otherwise, unless some workspace has it
 * already, it joins (or, as Settings say, is kept in) the workspace of the tab it was opened from (joinTarget). Not a tab
 * the browser puts back as it starts (but one that had joined a workspace joins it again: rejoin), nor one opened to keep a
 * window open.
 */
export async function workspaceTabCreated(tab, preferences) {
  if (!tab || notOurs(tab)) return;
  const settings = await settingsFrom(preferences);
  await serial(async () => {
    if (leftAlone.delete(tab.id)) return;
    const { list, current } = await knownWorkspaces();
    if (!list.length || bindings[tab.id]) return; // (bound already: one opened for its member)
    const url = tab.pendingUrl || tab.url || '';
    bindByAddress(tab.id, url, list);
    if (joinedWaiting.length && (await usableWindow(tab.windowId)) !== null) rejoin([tab], joinedWaiting.some((entry) => entry.window === undefined) && (await restoring()), list);
    const groups = await groupsOf(tab);
    if (settings.join === 'off' || list.some((workspace) => inWorkspace(workspace, tab, groups, bindings))) return;
    const target = await joinTarget(tab, list, current);
    if (!target || (await restoring()) || (await usableWindow(tab.windowId)) === null) return;
    if (settings.join === 'keep' && isMemberUrl(url)) {
      const { members: [member] } = await addMembers(target, [pageOf(tab)]);
      known = null;
      if (member) bind(tab.id, target, member.id);
      return;
    }
    bind(tab.id, target, '');
    noteJoined(tab, url);
    if (settings.join === 'keep') setKeep(tab.id, target);
  });
}
// The workspace a new tab joins: that of the tab it was opened from (the one in use, when it is one of them; else the one
// used last), else that of the window it opened in, else the one in use; those two only while they are open, or the one in
// use was switched to while it had none open (pending.empty): a closed workspace takes nothing in. Null: none.
async function joinTarget(tab, list, current) {
  const opener = Number.isInteger(tab.openerTabId) ? await chrome.tabs.get(tab.openerTabId).catch(() => null) : null;
  if (opener && !notOurs(opener)) {
    const ids = list.filter((workspace) => ownsTab(workspace, opener, bindings)).map((workspace) => workspace.id);
    if (ids.includes(current)) return current;
    if (ids.length) return ids.length === 1 ? ids[0] : lastUsed(ids, (await lookAround()).index, opener.id);
  }
  for (const id of new Set([windowsOf[tab.windowId], current])) {
    const workspace = list.find((x) => x.id === id);
    if (workspace && ((id === current && pending.empty === id) || (await hasOpenTab(workspace, tab.id)))) return id;
  }
  return null;
}
/**
 * A tab changed. Its address and title there (one opened to load only when visited goes to sleep now; its address only: a
 * moment later at the latest); another page: a workspace's tab takes its member along (Settings: the member's address and
 * title follow), or becomes the member whose page it shows now; at the address of a member no tab has, it is that member.
 * Its title: its member's follows. A joined tab's page (and pin) is kept for the browser's next start.
 */
export async function workspaceTabUpdated(tabId, changes, tab, preferences) {
  if (toSleep.has(tabId) && titled(tab)) {
    forgetSleep(tabId);
    sleepTab(tabId);
  } else if (toSleep.has(tabId) && addressed(tab)) waitForTitle(tabId);
  if (!tab || !changes || (!changes.url && changes.title === undefined && changes.pinned === undefined) || notOurs(tab)) return;
  if (!changes.url && ready && !bindings[tabId]) return; // (a title, a pin: only a workspace's tab's count)
  const settings = await settingsFrom(preferences);
  await serial(async () => {
    const url = tab.url || '';
    if (hasJoined(tabId)) noteJoined(tab, url);
    if (!changes.url && changes.title === undefined) return;
    const { list } = await knownWorkspaces();
    if (!list.length) return;
    for (const [workspaceId, memberId] of Object.entries(bindings[tabId] || {})) {
      const workspace = list.find((x) => x.id === workspaceId);
      const member = memberById(workspace, memberId);
      if (!member) continue;
      const samePage = normalizeUrl(url) === normalizeUrl(member.url);
      if (changes.url && url !== member.url && isMemberUrl(url)) {
        const other = memberOf(workspace, url);
        if (other && other.id !== member.id) { // another of its tabs' page: it is that one now, if no tab is
          if (!boundMembers().has(workspaceId + ' ' + other.id)) bind(tabId, workspaceId, other.id);
          continue;
        }
        if (settings.follow) noteMembers(workspaceId, memberId, { url, ...(tab.title ? { title: tab.title } : {}) }, FOLLOW_MILLISECONDS);
      } else if (changes.title !== undefined && tab.title && (samePage || settings.follow)) noteMembers(workspaceId, memberId, { title: tab.title }, LATER_MILLISECONDS);
    }
    if (!changes.url || !isMemberUrl(url)) return;
    bindByAddress(tabId, url, list);
    if (tab.active) for (const [workspaceId, memberId] of Object.entries(bindings[tabId] || {})) if (memberId) noteMembers(workspaceId, memberId, { used: Date.now() }, LATER_MILLISECONDS); // (on screen: used now)
    const keepIn = pending.keep[tabId];
    if (!keepIn) return;
    setKeep(tabId, null);
    if (!bindings[tabId] || bindings[tabId][keepIn] !== '') return;
    const { members: [member] } = await addMembers(keepIn, [pageOf(tab)]);
    known = null;
    if (member) bind(tabId, keepIn, member.id);
  });
}
/**
 * A tab was shown (activated, or its window was focused): its members were used now, and it is not put to sleep any more.
 * And when it is one of the tabs of workspaces (or joined them) but not of the one in use, the one in use becomes the one
 * of those used last ("you went to a tab of Shop: you are in Shop"), unless it was only passed through, or shown by the
 * browser because the tab next to it closed. A tab only a workspace's rules take in changes nothing.
 */
export async function workspaceTabActivated(tab) {
  if (!tab || notOurs(tab)) return;
  forgetSleep(tab.id);
  const at = Date.now();
  await serial(async () => {
    for (const [workspaceId, memberId] of Object.entries(bindings[tab.id] || {})) if (memberId) noteMembers(workspaceId, memberId, { used: at }, LATER_MILLISECONDS);
  });
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MILLISECONDS));
  await serial(async () => {
    if (Math.abs(removedAt - at) < QUIET_MILLISECONDS) return;
    const { list, current } = await knownWorkspaces();
    if (!current) return;
    const now = await chrome.tabs.get(tab.id).catch(() => null);
    if (!now || !now.active) return;
    const ids = list.filter((workspace) => ownsTab(workspace, now, bindings)).map((workspace) => workspace.id);
    if (!ids.length || ids.includes(current)) return;
    await use(ids.length === 1 ? ids[0] : await lastUsed(ids, (await lookAround()).index, now.id));
  });
}
/**
 * A tab closed: it is no workspace's tab now (its member stays, closed). The one in use, none of its tabs open now, is left.
 * One that had joined a workspace and closed with its window (`isWindowClosing`, as tabs.onRemoved says) is kept in it, as
 * one of its own tabs, unless the browser quit (keepWhenWindowGone).
 */
export async function workspaceTabRemoved(tabId, { isWindowClosing = false, windowId = null } = {}) {
  removedAt = Date.now();
  forgetSleep(tabId);
  closedSoon(); // (after the run below: runs of changes go one after the other)
  await serial(async () => {
    const entry = bindings[tabId], page = joinedPages.get(tabId);
    forgetTab(tabId);
    if (page) { joinedPages.delete(tabId); keptSoon(); }
    if (!entry) return;
    if (isWindowClosing && page) keepWhenWindowGone(windowId, Object.keys(entry).filter((id) => entry[id] === '').map((workspace) => ({ workspace, tab: tabId, url: page.url, pinned: page.pinned })));
    for (const workspaceId of Object.keys(entry)) closedFrom.add(workspaceId);
    if (Object.values(entry).some(Boolean) && Object.keys(pending.members).length) writeSoon(CLOSED_MILLISECONDS); // (its card shows what it showed last)
  });
}
/** The browser put another tab in a tab's place (prerendering): it is what the old one was. */
export async function workspaceTabReplaced(addedId, removedId) {
  if (toSleep.has(removedId)) {
    toSleep.set(addedId, toSleep.get(removedId));
    toSleep.delete(removedId);
    if (titleTimers.has(removedId)) { clearTimeout(titleTimers.get(removedId)); titleTimers.delete(removedId); waitForTitle(addedId); }
  }
  await serial(async () => {
    if (pending.keep[removedId]) { setKeep(addedId, pending.keep[removedId]); setKeep(removedId, null); }
    if (joinedPages.has(removedId)) { joinedPages.set(addedId, joinedPages.get(removedId)); joinedPages.delete(removedId); keptSoon(); }
    if (!bindings[removedId]) return;
    bindings[addedId] = { ...bindings[addedId], ...bindings[removedId] };
    delete bindings[removedId];
    changed.tabs = true;
  });
}
/** A window closed: it is no workspace's window now (kept as its window until it is known whether the browser quit: windowGone). */
export async function workspaceWindowRemoved(windowId) {
  await serial(async () => {
    if (!(windowId in windowsOf)) return;
    delete windowsOf[windowId];
    changed.windows = true;
    if (windowPages.some((entry) => entry.window === windowId)) windowGoneSoon(windowId);
  });
}
/**
 * The browser started (or the extension was installed or updated: what was kept is gone): each open tab at the address of
 * a workspace's tab is that tab again, those that had joined one join it again (rejoin: those it puts back later too), and
 * what is kept of tabs and windows that are gone goes. Once it has put its tabs back, the workspaces have their windows
 * again (whenRestored).
 */
export async function rebindWorkspaceTabs() {
  await serial(async () => {
    const [{ list }, tabs, windows] = await Promise.all([knownWorkspaces(), openTabs(), chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => null)]);
    const open = new Set(tabs.map((tab) => String(tab.id)));
    for (const tabId of Object.keys(bindings)) if (!open.has(tabId)) { delete bindings[tabId]; changed.tabs = true; }
    for (const tabId of Object.keys(pending.keep)) if (!open.has(tabId)) setKeep(tabId, null);
    if (windows) {
      const there = new Set(windows.map((found) => String(found.id)));
      for (const windowId of Object.keys(windowsOf)) if (!there.has(windowId)) { delete windowsOf[windowId]; changed.windows = true; }
    }
    // (what was kept with a window's id is from before: those ids are gone, or another window's now)
    for (const entry of [...joinedWaiting, ...windowPages]) if (entry.window !== undefined && !(entry.window in windowsOf)) { delete entry.window; keptSoon(); }
    const taken = boundMembers();
    for (const tab of tabs) bindByAddress(tab.id, tab.url || tab.pendingUrl, list, taken);
    rejoin(tabs, true, list);
    await whenRestored();
  });
}

// What was seen of the workspaces' open tabs (where they went, their titles, when they were shown), written together: soon
// for a new address, with the next write or after a while for the rest (a title can change every second). Kept with what
// is yet to be done until it is written (pending.members: a worker started again writes it).
let writeTimer = null, writeAt = Infinity;
function noteMembers(workspaceId, memberId, patch, delay) {
  const members = pending.members[workspaceId] || (pending.members[workspaceId] = {});
  members[memberId] = { ...members[memberId], ...patch };
  keepSeenSoon();
  writeSoon(delay);
}
function writeSoon(delay) {
  const at = Date.now() + delay;
  if (writeTimer && writeAt <= at) return;
  clearTimeout(writeTimer);
  writeAt = at;
  writeTimer = setTimeout(() => { writeTimer = null; writeAt = Infinity; workspaceWriteTabs().catch(() => {}); }, delay);
}
/** Write now what was seen of the workspaces' open tabs (before the worker stops, before they open or close). */
export async function workspaceWriteTabs() {
  clearTimeout(writeTimer);
  writeTimer = null;
  writeAt = Infinity;
  if (!Object.keys(pending.members).length) return;
  const changes = pending.members;
  pending.members = {};
  changed.pending = true;
  await changeMembers(changes);
  known = null;
  await persist(); // (written: not for the next worker to write again)
}
