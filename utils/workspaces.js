// Workspaces: named sets of tabs that belong together (a project's Azure DevOps pages, Wrike, a client, a side
// project), each made of rules: parts of addresses ("dev.azure.com/contoso/shop", "*.wrike.com", "jira*/browse/SHOP-"),
// tab group names, and, if wanted, the pinned tabs. Switching to one (its button in the switcher, its own shortcut
// Alt+Shift+1…9 on any page and in the switcher, or the command palette) shows only its tabs, and Alt+Q / Alt+W step
// through them, until you switch to another or to All tabs. Its pages to open (`pages`) open when it has no tabs yet.
// Kept in storage.local (KEY.WORKSPACES) with the one in use, and in backups.
import { KEY } from './constants.js';
import { withLock } from './store.js';
import { GROUP_COLORS } from './groups.js';

export const WORKSPACE_LIMITS = Object.freeze({ COUNT: 20, RULES: 50, RULE_LENGTH: 300, NAME: 60, PAGES: 20 });
const localArea = () => chrome.storage.local;

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const lines = (value, max, length) => (Array.isArray(value) ? [...new Set(value.map((x) => text(x, length)).filter(Boolean))].slice(0, max) : []);
const isPage = (url) => { try { return /^(https?|file):$/.test(new URL(url).protocol); } catch { return false; } };

/** A workspace as kept ({ id, name, color, key, sites, groups, pinned, pages }), or null when it isn't one. */
export function cleanWorkspace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = text(raw.name, WORKSPACE_LIMITS.NAME);
  const id = typeof raw.id === 'string' && /^[a-z0-9]{1,24}$/.test(raw.id) ? raw.id : null;
  if (!name || !id) return null;
  return {
    id, name,
    color: GROUP_COLORS.includes(raw.color) ? raw.color : 'blue',
    key: Number.isInteger(raw.key) && raw.key >= 1 && raw.key <= 9 ? raw.key : 0, // Alt+Shift+key switches to it (0: no key)
    sites: lines(Array.isArray(raw.sites) ? raw.sites.map((rule) => (typeof rule === 'string' ? rule.toLowerCase() : rule)) : [], WORKSPACE_LIMITS.RULES, WORKSPACE_LIMITS.RULE_LENGTH),
    groups: lines(raw.groups, WORKSPACE_LIMITS.RULES, 200),
    pinned: raw.pinned === true, // the pinned tabs belong to it too
    pages: lines(raw.pages, WORKSPACE_LIMITS.PAGES, 2048).filter(isPage), // opened when it has no tabs yet
  };
}
// The list as kept: valid ones only, at most COUNT, ids and keys each used once.
function cleanList(raw) {
  const out = [], ids = new Set(), keys = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const workspace = cleanWorkspace(item);
    if (!workspace || ids.has(workspace.id) || out.length >= WORKSPACE_LIMITS.COUNT) continue;
    if (keys.has(workspace.key)) workspace.key = 0;
    if (workspace.key) keys.add(workspace.key);
    ids.add(workspace.id);
    out.push(workspace);
  }
  return out;
}

/** { list, current }: every workspace, and the id of the one in use (null: all tabs). */
export async function getWorkspaces() {
  const stored = (await localArea().get(KEY.WORKSPACES))[KEY.WORKSPACES] || {};
  const list = cleanList(stored.list);
  return { list, current: list.some((workspace) => workspace.id === stored.current) ? stored.current : null };
}
/** Change them: `change` gets { list, current } and returns the new ones. Resolves to what was kept. */
export function updateWorkspaces(change) {
  return withLock('workspaces', async () => {
    const before = await getWorkspaces();
    const next = change({ list: before.list.map((workspace) => ({ ...workspace })), current: before.current });
    const list = cleanList(next.list);
    const kept = { list, current: list.some((workspace) => workspace.id === next.current) ? next.current : null };
    await localArea().set({ [KEY.WORKSPACES]: kept });
    return kept;
  });
}
export const setCurrentWorkspace = (id) => updateWorkspaces((workspaces) => ({ ...workspaces, current: id }));
/** A new workspace's id. */
export const workspaceId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** The first key (1-9) no workspace has, or 0. */
export const freeKey = (list) => [1, 2, 3, 4, 5, 6, 7, 8, 9].find((key) => !list.some((workspace) => workspace.key === key)) || 0;

// An address as rules see it: without its scheme and "www.", in lower case.
const bare = (url) => String(url || '').toLowerCase().replace(/^[a-z][\w+.-]*:\/\/(www\.)?/, '');
const patterns = new Map(); // rule -> RegExp
/** Does `url` match `rule`: a part of an address, where `*` stands for anything ("*.wrike.com", "github.com/acme/*")? */
export function ruleMatches(rule, url) {
  if (!rule) return false;
  const address = bare(url);
  if (!rule.includes('*')) return address.includes(bare(rule));
  let pattern = patterns.get(rule);
  if (!pattern) {
    pattern = new RegExp(bare(rule).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*'));
    if (patterns.size > 500) patterns.clear();
    patterns.set(rule, pattern);
  }
  return pattern.test(address);
}
/** Is `tab` in `workspace`? `groups`: Chrome's tab groups by id (its group's name may be one of the rules). */
export function inWorkspace(workspace, tab, groups = new Map()) {
  if (!workspace || !tab) return false;
  if (workspace.pinned && tab.pinned) return true;
  const url = tab.url || tab.pendingUrl || '';
  if (workspace.sites.some((rule) => ruleMatches(rule, url))) return true;
  const group = tab.groupId >= 0 ? groups.get(tab.groupId) : null;
  return !!group && !!group.title && workspace.groups.some((name) => name.toLowerCase() === group.title.toLowerCase());
}

/**
 * A backup's workspaces, added to these (Backup & Restore): one whose name is here already is left as it is (skipped),
 * the others are added with a new id, keeping their key when no workspace has it. Resolves to { added, updated, skipped }.
 */
export async function mergeWorkspaces(items) {
  const report = { added: 0, updated: 0, skipped: 0 };
  await updateWorkspaces(({ list, current }) => {
    for (const raw of Array.isArray(items) ? items : []) {
      const workspace = cleanWorkspace({ ...raw, id: workspaceId() + list.length });
      if (!workspace || list.length >= WORKSPACE_LIMITS.COUNT || list.some((x) => x.name.toLowerCase() === workspace.name.toLowerCase())) { report.skipped++; continue; }
      if (list.some((x) => x.key === workspace.key)) workspace.key = 0;
      list.push(workspace);
      report.added++;
    }
    return { list, current };
  });
  return report;
}
