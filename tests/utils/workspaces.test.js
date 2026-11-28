// Workspaces: what is kept (their tabs, the one in use and the one before), which open tabs are in one, changing their tabs,
// and a backup's added to them.
import { describe, it, expect, vi } from 'vitest';
import { URL as NodeUrl } from 'node:url';
import { normalizeUrl } from '../../utils/extension.js';
import {
  cleanWorkspace, getWorkspaces, updateWorkspaces, setCurrentWorkspace, ruleMatches, inWorkspace, ownsTab, mergeWorkspaces, freeKey, WORKSPACE_LIMITS,
  isMemberUrl, memberOf, memberById, workspaceIndex, addMembers, removeMembers, moveMembers, changeMembers, getWorkspaceTabs, getWorkspaceWindows, getWorkspacePending, writeWorkspaceKeys,
  getWorkspaceJoined, getWorkspaceWindowPages,
} from '../../utils/workspaces.js';
import { KEY } from '../../utils/constants.js';

// normalizeUrl as it is, counted (how many times a read asks for an address).
vi.mock('../../utils/extension.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, normalizeUrl: vi.fn(actual.normalizeUrl) };
});

const shop = { id: 'shop', name: 'Shop', color: 'green', key: 1, icon: '', tabs: [], sites: ['dev.azure.com/contoso/shop', '*.wrike.com'], groups: ['Release'], pinned: false };
const member = (id, url, more = {}) => ({ id, url, title: '', pinned: false, used: 0, ...more });
const stored = () => chrome.storage.local._data.get(KEY.WORKSPACES);
const store = (list, current = null, last = null) => chrome.storage.local.set({ [KEY.WORKSPACES]: { list, current, last } });

describe('cleanWorkspace', () => {
  it('keeps a valid one, trimmed and with rules in lower case', () => {
    expect(cleanWorkspace({ ...shop, name: '  Shop  ', sites: [' Dev.Azure.com/Contoso/Shop ', '', 'dev.azure.com/contoso/shop'] })).toEqual({ ...shop, sites: ['dev.azure.com/contoso/shop'] });
  });
  it('fixes what isn’t valid, and refuses one without a name or an id', () => {
    expect(cleanWorkspace({ ...shop, color: 'neon', key: 12, pinned: 'yes', icon: 7, tabs: 'many' })).toMatchObject({ color: 'blue', key: 0, pinned: false, icon: '', tabs: [] });
    expect(cleanWorkspace({ ...shop, name: ' ' })).toBe(null);
    expect(cleanWorkspace({ ...shop, id: 'Bad Id!' })).toBe(null);
    expect(cleanWorkspace(null)).toBe(null);
    expect(cleanWorkspace([shop])).toBe(null);
    expect(cleanWorkspace({ ...shop, sites: Array.from({ length: 80 }, (unused, i) => 'site' + i) }).sites).toHaveLength(WORKSPACE_LIMITS.RULES);
  });
  it('its icon: one emoji or a short symbol, never cut inside a character', () => {
    expect(cleanWorkspace({ ...shop, icon: ' 🛒 ' }).icon).toBe('🛒');
    expect(cleanWorkspace({ ...shop, icon: 'ABCDEFGHIJ' }).icon).toBe('ABCDEFGH');
    expect(cleanWorkspace({ ...shop, icon: '1234567🛒' }).icon).toBe('1234567'); // (the emoji's two halves would make 9)
    expect(cleanWorkspace({ ...shop, icon: 'a\n\tb' }).icon).toBe('a b');
  });
  it('its tabs: web pages and files only, each address once (no #…, no trailing slash), at most TABS, ids kept or given', () => {
    const tabs = [
      { id: 'a1', url: 'https://a.example/x', title: '  A  ', pinned: true, used: 5 },
      { id: 'zz', url: 'https://a.example/x/#top', title: 'same page' },
      { url: 'javascript:alert(1)' }, { url: 'chrome://settings' }, { url: 'https://' + 'x'.repeat(2050) }, { url: 42 }, null, 'https://b.example/',
      { id: 'a1', url: 'file:///C:/notes.txt', title: 'x'.repeat(400), used: -1 },
      { id: 'Bad Id', url: 'http://c.example/' },
    ];
    const kept = cleanWorkspace({ ...shop, tabs }).tabs;
    expect(kept.map((x) => x.url)).toEqual(['https://a.example/x', 'file:///C:/notes.txt', 'http://c.example/']);
    expect(kept[0]).toEqual({ id: 'a1', url: 'https://a.example/x', title: 'A', pinned: true, used: 5 });
    expect(kept[1]).toMatchObject({ title: 'x'.repeat(WORKSPACE_LIMITS.TITLE), used: 0, pinned: false });
    expect(new Set(kept.map((x) => x.id)).size).toBe(3); // (the second "a1" and "Bad Id" were given new ids)
    for (const x of kept) expect(x.id).toMatch(/^[a-z0-9]{1,16}$/);
    expect(cleanWorkspace({ ...shop, tabs: Array.from({ length: 400 }, (unused, i) => ({ url: 'https://p.example/' + i })) }).tabs).toHaveLength(WORKSPACE_LIMITS.TABS);
  });
  it('one kept before 6.25: its pages become its tabs, with the same ids every time it is read; `pages` is gone', () => {
    const old = { id: 'docs', name: 'Docs', color: 'blue', key: 2, sites: [], groups: [], pinned: false, pages: ['https://docs.example/start', 'https://docs.example/faq', 'ftp://no'] };
    const first = cleanWorkspace(old), second = cleanWorkspace(old);
    expect(first.tabs.map((x) => [x.url, x.title])).toEqual([['https://docs.example/start', ''], ['https://docs.example/faq', '']]);
    expect(first.tabs.map((x) => x.id)).toEqual(second.tabs.map((x) => x.id));
    expect(first).not.toHaveProperty('pages');
    expect(cleanWorkspace({ ...old, tabs: [] }).tabs).toEqual([]); // (its tabs, once it has them)
  });
  it('isMemberUrl: what can be one of its tabs', () => {
    expect(['https://a.example/', 'http://a.example/x?y#z', 'file:///tmp/a.html'].every(isMemberUrl)).toBe(true);
    expect(['chrome://newtab/', 'about:blank', '', null, 'https://' + 'x'.repeat(2048), 'not a url'].some(isMemberUrl)).toBe(false);
  });
});

describe('getWorkspaces and updateWorkspaces', () => {
  it('none at first; kept as cleaned, each key used once, at most COUNT, the one in use only while it exists', async () => {
    expect(await getWorkspaces()).toEqual({ list: [], current: null, last: null });
    await updateWorkspaces(() => ({ list: [shop, { ...shop, id: 'two', name: 'Two' }, { name: 'no id' }], current: 'two' }));
    const { list, current } = await getWorkspaces();
    expect(list.map((x) => [x.id, x.key])).toEqual([['shop', 1], ['two', 0]]);
    expect(current).toBe('two');
    await setCurrentWorkspace('gone');
    expect((await getWorkspaces()).current).toBe(null);
    expect(stored().list).toHaveLength(2);
    await updateWorkspaces(() => ({ list: Array.from({ length: 50 }, (unused, i) => ({ ...shop, id: 'w' + i, key: 0 })) }));
    expect((await getWorkspaces()).list).toHaveLength(WORKSPACE_LIMITS.COUNT);
  });
  it('switching keeps the one in use before as `last`, the same one changes nothing, and `last` goes with its workspace', async () => {
    await store([shop, { ...shop, id: 'wrike', name: 'Wrike', key: 2 }]);
    await setCurrentWorkspace('shop');
    expect(await getWorkspaces()).toMatchObject({ current: 'shop', last: null });
    await setCurrentWorkspace('wrike');
    expect(await getWorkspaces()).toMatchObject({ current: 'wrike', last: 'shop' });
    chrome.storage.local.set.mockClear();
    await setCurrentWorkspace('wrike');
    expect(chrome.storage.local.set).not.toHaveBeenCalled(); // (nothing changed: nothing written)
    await setCurrentWorkspace(null);
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'wrike' });
    await updateWorkspaces(({ list, current }) => ({ list: list.filter((x) => x.id !== 'wrike'), current })); // (`last` left out: kept, while it exists)
    expect(await getWorkspaces()).toMatchObject({ current: null, last: null });
  });
  it('switching with the one before given (going through the switcher’s buttons keeps the one before them), never the one in use', async () => {
    await store([shop, { ...shop, id: 'wrike', name: 'Wrike', key: 2 }, { ...shop, id: 'docs', name: 'Docs', key: 3 }], 'shop');
    await setCurrentWorkspace('wrike', 'docs');
    expect(await getWorkspaces()).toMatchObject({ current: 'wrike', last: 'docs' });
    await setCurrentWorkspace('docs', 'docs');
    expect(await getWorkspaces()).toMatchObject({ current: 'docs', last: null });
    await setCurrentWorkspace(null, 'shop');
    expect(await getWorkspaces()).toMatchObject({ current: null, last: 'shop' });
    chrome.storage.local.set.mockClear();
    await setCurrentWorkspace(null, 'shop');
    expect(chrome.storage.local.set).not.toHaveBeenCalled(); // (nothing changed)
    await setCurrentWorkspace('wrike', null);
    expect(await getWorkspaces()).toMatchObject({ current: 'wrike', last: null });
  });
  it('the one before is never the one in use, and a change that leaves `last` out keeps it', async () => {
    await store([shop, { ...shop, id: 'wrike', name: 'Wrike', key: 2 }], 'shop', 'shop');
    expect((await getWorkspaces()).last).toBe(null);
    await store([shop, { ...shop, id: 'wrike', name: 'Wrike', key: 2 }], 'shop', 'wrike');
    await updateWorkspaces(({ list, current }) => ({ list: list.map((x) => ({ ...x, color: 'red' })), current }));
    expect(stored()).toMatchObject({ current: 'shop', last: 'wrike' });
  });
  it('what the shortcuts on web pages need of them is written with them (hotkey.js reads it, not them), and can be written alone', async () => {
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toBeUndefined();
    await updateWorkspaces(() => ({ list: [shop, { ...shop, id: 'two', name: 'Two', key: 4 }, { ...shop, id: 'three', name: 'Three', key: 0 }] }));
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toEqual({ digits: [0, 1, 4], previous: false, count: 3 });
    await setCurrentWorkspace('two');
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toEqual({ digits: [0, 1, 4], previous: true, count: 3 }); // (back to all tabs)
    await updateWorkspaces(() => ({ list: [], current: null }));
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toEqual({ digits: [], previous: false, count: 0 });
    await store([shop], 'shop'); // (kept before 6.25: no summary)
    chrome.storage.local._data.delete(KEY.WORKSPACE_KEYS);
    await writeWorkspaceKeys();
    expect(chrome.storage.local._data.get(KEY.WORKSPACE_KEYS)).toEqual({ digits: [0, 1], previous: true, count: 1 });
  });
  it('a change that returns what it got (or nothing) writes nothing', async () => {
    await store([shop]);
    chrome.storage.local.set.mockClear();
    expect((await updateWorkspaces((workspaces) => workspaces)).list).toHaveLength(1);
    await updateWorkspaces(() => null);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });
  it('freeKey: the first key no workspace has', () => {
    expect(freeKey([])).toBe(1);
    expect(freeKey([{ key: 1 }, { key: 2 }, { key: 4 }])).toBe(3);
    expect(freeKey([1, 2, 3, 4, 5, 6, 7, 8, 9].map((key) => ({ key })))).toBe(0);
  });
});

describe('which tabs are in one', () => {
  const docs = cleanWorkspace({ ...shop, id: 'docs', name: 'Docs', key: 2, sites: [], groups: [], tabs: [member('start', 'https://docs.example/start'), member('faq', 'https://docs.example/faq')] });
  it('a rule is a part of an address (no scheme, no www.), * standing for anything', () => {
    expect(ruleMatches('dev.azure.com/contoso/shop', 'https://dev.azure.com/Contoso/Shop/_git/web')).toBe(true);
    expect(ruleMatches('dev.azure.com/contoso/shop', 'https://dev.azure.com/contoso/other')).toBe(false);
    expect(ruleMatches('*.wrike.com', 'https://www.wrike.com/open.htm?id=1')).toBe(false); // (www. is left out: "wrike.com")
    expect(ruleMatches('*wrike.com', 'https://www.wrike.com/open.htm?id=1')).toBe(true);
    expect(ruleMatches('github.com/acme/*/pull', 'https://github.com/acme/api/pull/3')).toBe(true);
    expect(ruleMatches('a.b(c)', 'https://a.b(c).example')).toBe(true); // (no regular expressions: the text as written)
    expect(ruleMatches('', 'https://x.example')).toBe(false);
  });
  it('by its address, its tab group’s name, or being pinned when the workspace takes pinned tabs', () => {
    const groups = new Map([[5, { id: 5, title: 'release' }]]);
    expect(inWorkspace(cleanWorkspace(shop), { url: 'https://dev.azure.com/contoso/Shop/_build', groupId: -1 }, groups)).toBe(true);
    expect(inWorkspace(cleanWorkspace(shop), { url: 'https://other.example/', groupId: 5 }, groups)).toBe(true);
    expect(inWorkspace(cleanWorkspace(shop), { url: 'https://other.example/', groupId: -1, pinned: true }, groups)).toBe(false);
    expect(inWorkspace(cleanWorkspace({ ...shop, pinned: true }), { url: 'https://other.example/', groupId: -1, pinned: true }, groups)).toBe(true);
    expect(inWorkspace(null, { url: 'https://dev.azure.com/contoso/shop' })).toBe(false);
  });
  it('one of its tabs: at its address (as normalizeUrl compares them), or bound to it wherever it went; joined ones too', () => {
    expect(inWorkspace(docs, { id: 1, url: 'https://docs.example/faq/#answers' })).toBe(true);
    expect(inWorkspace(docs, { id: 1, url: 'https://docs.example/other' })).toBe(false);
    expect(inWorkspace(docs, { id: 1, url: 'https://elsewhere.example/' }, new Map(), { 1: { docs: 'faq' } })).toBe(true);
    expect(inWorkspace(docs, { id: 1, url: 'https://elsewhere.example/' }, new Map(), { 1: { docs: '' } })).toBe(true);
    expect(inWorkspace(docs, { id: 1, url: 'https://elsewhere.example/' }, new Map(), { 1: { docs: 'gone' } })).toBe(false); // (a member taken out)
    expect(inWorkspace(docs, { id: 1, pendingUrl: 'https://docs.example/start' })).toBe(true);
  });
  it('memberOf / memberById find its tabs, worked out once per workspace', () => {
    expect(memberOf(docs, 'https://docs.example/start#x')).toBe(docs.tabs[0]);
    expect(memberOf(docs, 'https://docs.example/nope')).toBe(null);
    expect(memberOf(null, 'https://docs.example/start')).toBe(null);
    expect(memberById(docs, 'faq')).toBe(docs.tabs[1]);
    expect(memberById(docs, '')).toBe(null);
  });
});

describe('workspaceIndex', () => {
  const list = [
    cleanWorkspace({ ...shop, tabs: [member('pr', 'https://dev.azure.com/contoso/Shop/pr/1'), member('board', 'https://board.example/')] }),
    cleanWorkspace({ id: 'docs', name: 'Docs', key: 2, tabs: [member('start', 'https://docs.example/start'), member('faq', 'https://docs.example/faq')] }),
    cleanWorkspace({ id: 'mail', name: 'Mail', pinned: true }),
  ];
  const tabs = [
    { id: 1, url: 'https://news.example/', groupId: -1 },
    { id: 2, url: 'https://docs.example/start', groupId: -1 },
    { id: 3, url: 'https://moved.example/', groupId: -1 }, // (bound to Docs' FAQ, went elsewhere)
    { id: 4, url: 'https://docs.example/faq', groupId: -1 }, // (FAQ's address, but tab 3 is FAQ)
    { id: 5, url: 'https://dev.azure.com/contoso/Shop/pr/1', groupId: -1, pinned: true },
    { id: 6, url: 'https://x.example/', groupId: 9 }, // (in the "Release" group)
    { id: 7, url: 'https://joined.example/', groupId: -1 },
  ];
  const bindings = { 3: { docs: 'faq' }, 7: { shop: '' }, 99: { docs: 'start' }, 1: { gone: 'x' } };
  const index = workspaceIndex(list, bindings, new Map([[9, { id: 9, title: 'RELEASE' }]]), tabs);
  const byId = (id) => tabs.find((tab) => tab.id === id);

  it('which workspaces each tab is in, in their order, and why', () => {
    expect(tabs.map((tab) => index.tabWorkspaces(tab))).toEqual([[], ['docs'], ['docs'], ['docs'], ['shop', 'mail'], ['shop'], ['shop']]);
    expect(index.how(byId(2), 'docs')).toBe('member');
    expect(index.how(byId(3), 'docs')).toBe('member');
    expect(index.how(byId(5), 'shop')).toBe('member'); // (its tab, before the rule)
    expect(index.how(byId(5), 'mail')).toBe('rule');
    expect(index.how(byId(6), 'shop')).toBe('rule');
    expect(index.how(byId(7), 'shop')).toBe('joined');
    expect(index.how(byId(1), 'shop')).toBe(null);
    expect(index.has(byId(4), 'docs')).toBe(true);
    expect(index.memberOfTab(byId(3), 'docs').id).toBe('faq');
    expect(index.memberOfTab(byId(7), 'shop')).toBe(null);
  });
  it('a member’s tab: the one bound to it first, else the first at its address; the closed ones and the open tabs', () => {
    expect(index.memberTab('docs', 'faq')).toBe(byId(3));
    expect(index.memberTab('docs', 'start')).toBe(byId(2));
    expect(index.memberTab('shop', 'board')).toBe(null);
    expect(index.closedMembers('shop').map((x) => x.id)).toEqual(['board']);
    expect(index.closedMembers('docs')).toEqual([]);
    expect(index.closedMembers('nope')).toEqual([]);
    expect(index.openTabs('docs').map((tab) => tab.id)).toEqual([2, 3, 4]);
    expect(index.openTabs('nope')).toEqual([]);
    expect([index.isOpen('docs'), index.isOpen('nope')]).toEqual([true, false]);
  });
  it('open: one of its tabs, or one that joined it; the tabs its rules take in show with it, but never open it', () => {
    expect(index.ownTabs('shop').map((tab) => tab.id)).toEqual([5, 7]); // (its PR, and the joined tab; not tab 6, in "Release")
    expect(index.openTabs('shop').map((tab) => tab.id)).toEqual([5, 6, 7]);
    expect(index.openTabs('mail').map((tab) => tab.id)).toEqual([5]); // (pinned: its rule takes it in)
    expect([index.isOpen('shop'), index.isOpen('mail')]).toEqual([true, false]);
    expect(index.ownTabs('mail')).toEqual([]);
    const ruledOnly = workspaceIndex(list, {}, new Map([[9, { id: 9, title: 'release' }]]), [tabs[5], { id: 8, url: 'https://dev.azure.com/contoso/shop/_build', groupId: -1 }]);
    expect(ruledOnly.openTabs('shop').map((tab) => tab.id)).toEqual([6, 8]);
    expect(ruledOnly.isOpen('shop')).toBe(false);
    expect(ruledOnly.closedMembers('shop').map((x) => x.id)).toEqual(['pr', 'board']); // (closed: switching to it opens them)
  });
  it('a closed one whose page is snoozed is snoozed, not closed (it opens by itself, at its time); an open one stays open', () => {
    const snoozed = new Set(['https://board.example/', 'https://docs.example/start']); // (as normalizeUrl gives them)
    const withSnoozed = workspaceIndex(list, bindings, new Map([[9, { id: 9, title: 'RELEASE' }]]), tabs, snoozed);
    expect(withSnoozed.closedMembers('shop')).toEqual([]);
    expect(withSnoozed.snoozedMembers('shop').map((x) => x.id)).toEqual(['board']);
    expect(withSnoozed.snoozedMembers('docs')).toEqual([]); // (its start page is open in tab 2)
    expect([withSnoozed.snoozedMembers('nope'), index.snoozedMembers('shop')]).toEqual([[], []]);
  });
  it('ownsTab: one of its tabs (bound, or at its address), or joined; not one only its rules take in', () => {
    const [shopWorkspace, docs, mail] = list;
    expect(ownsTab(docs, byId(3), bindings)).toBe(true);
    expect(ownsTab(docs, byId(4), bindings)).toBe(true);
    expect(ownsTab(shopWorkspace, byId(7), bindings)).toBe(true);
    expect(ownsTab(shopWorkspace, byId(6), bindings)).toBe(false);
    expect(ownsTab(mail, byId(5), bindings)).toBe(false);
    expect(inWorkspace(mail, byId(5), new Map(), bindings)).toBe(true);
    expect(ownsTab(null, byId(5))).toBe(false);
    expect(ownsTab(docs, null)).toBe(false);
  });
  it('a tab it wasn’t made with is asked about on its own', () => {
    const other = { id: 50, url: 'https://board.example/', groupId: -1 };
    expect(index.tabWorkspaces(other)).toEqual(['shop']);
    expect(index.has(other, 'shop')).toBe(true);
    expect(index.how(other, 'shop')).toBe(null);
  });
  it('is quick with 500 tabs and 40 workspaces of 300 tabs each', () => {
    const jsdomUrl = globalThis.URL;
    globalThis.URL = NodeUrl; // (jsdom's own URL parser is a thousand times slower than a browser's: this times the work done here)
    try {
      const many = Array.from({ length: 40 }, (unused, w) => cleanWorkspace({ id: 'w' + w, name: 'W' + w, sites: w % 10 ? [] : ['site' + w + '.example'], tabs: Array.from({ length: 300 }, (unused2, m) => ({ url: `https://w${w}.example/${m}` })) }));
      const open = Array.from({ length: 500 }, (unused, i) => ({ id: i, url: `https://w${i % 40}.example/${i}`, groupId: -1 }));
      const bindings = Object.fromEntries(open.slice(0, 100).map((tab) => [tab.id, { ['w' + (tab.id % 40)]: '' }]));
      const started = performance.now();
      const big = workspaceIndex(many, bindings, new Map(), open);
      for (const tab of open) big.tabWorkspaces(tab);
      for (const workspace of many) big.closedMembers(workspace.id);
      expect(performance.now() - started).toBeLessThan(250);
      expect(big.openTabs('w3').map((tab) => tab.id)).toEqual([3, 43, 83, 123, 163, 203, 243, 283]); // (at its members' addresses; 323… are past its 300)
      expect(big.closedMembers('w3')).toHaveLength(300 - 8);
      expect(big.how(open[43], 'w3')).toBe('member'); // (joined too, but its member first)
    } finally { globalThis.URL = jsdomUrl; }
  });
  it('a read looks at each of their tabs’ addresses once, however often it is asked after; 40 workspaces of 300 stay remembered', async () => {
    let parsed = 0;
    vi.stubGlobal('URL', class extends NodeUrl { constructor(...parameters) { parsed++; super(...parameters); } }); // (counted, and as fast as a browser's)
    try {
      await store(Array.from({ length: 40 }, (unused, w) => ({ id: 'r' + w, name: 'R' + w, tabs: Array.from({ length: 300 }, (unused2, m) => ({ id: 'm' + m, url: `https://read${w}.example/${m}/` })) })));
      const open = Array.from({ length: 500 }, (unused, i) => ({ id: i, url: `https://read${i % 40}.example/${i}`, groupId: -1 }));
      const use = (list) => {
        const big = workspaceIndex(list, {}, new Map(), open);
        for (const tab of open) big.tabWorkspaces(tab);
        for (const workspace of list) { big.closedMembers(workspace.id); memberOf(workspace, workspace.tabs[7].url); }
      };
      normalizeUrl.mockClear();
      const first = (await getWorkspaces()).list;
      expect(normalizeUrl).toHaveBeenCalledTimes(40 * 300); // (each tab of theirs once as it is read)
      use(first);
      parsed = 0;
      normalizeUrl.mockClear();
      const { list } = await getWorkspaces(); // (stored the same: the same objects)
      expect(list).toBe(first);
      use(list);
      expect(normalizeUrl).toHaveBeenCalledTimes(500 + 40); // (each open tab; each address asked about)
      expect(parsed).toBe(0); // (all remembered: none parsed again)
      // Another page changed one: only that one is read anew (its tabs looked at once more), the others are as they were.
      const stored = chrome.storage.local._data.get(KEY.WORKSPACES);
      await chrome.storage.local.set({ [KEY.WORKSPACES]: { ...stored, list: stored.list.map((workspace, i) => (i === 7 ? { ...workspace, name: 'Seven' } : workspace)) } });
      normalizeUrl.mockClear();
      const changed = (await getWorkspaces()).list;
      expect(normalizeUrl).toHaveBeenCalledTimes(300);
      expect(changed).not.toBe(first);
      expect(changed.filter((workspace, i) => workspace !== first[i]).map((workspace) => workspace.name)).toEqual(['Seven']);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('reading them again', () => {
  const docs = { id: 'docs', name: 'Docs', key: 2, tabs: [member('start', 'https://docs.example/start'), member('faq', 'https://docs.example/faq')] };
  it('the same objects while storage holds the same: the list, each workspace, its tabs (what is worked out from them is kept)', async () => {
    await store([shop, docs], 'shop');
    const first = await getWorkspaces(), second = await getWorkspaces();
    expect(second.list).toBe(first.list);
    expect(second.list[1].tabs[0]).toBe(first.list[1].tabs[0]);
    expect(second).toEqual(first);
    await store([shop, docs], 'docs'); // (another one in use: the workspaces are the same)
    const third = await getWorkspaces();
    expect(third).toMatchObject({ current: 'docs', last: null });
    expect(third.list).toBe(first.list);
  });
  it('one stored otherwise is read anew, with what it is now; the others stay the same objects', async () => {
    await store([shop, docs]);
    const first = (await getWorkspaces()).list;
    await store([shop, { ...docs, tabs: [...docs.tabs, member('new', 'https://docs.example/new', { title: 'New' })] }]);
    const second = (await getWorkspaces()).list;
    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1].tabs.map((x) => x.title)).toEqual(['', '', 'New']);
    expect(memberOf(second[1], 'https://docs.example/new#top').id).toBe('new');
    await store([docs]); // (one gone)
    expect((await getWorkspaces()).list.map((x) => x.id)).toEqual(['docs']);
  });
  it('a key two of them have stays with the first: the second gives it up on a copy, so it has its own again once the first is gone', async () => {
    await store([shop, { ...docs, key: 1 }]);
    const [, second] = (await getWorkspaces()).list;
    expect(second.key).toBe(0);
    await store([{ ...docs, key: 1 }]);
    expect((await getWorkspaces()).list[0].key).toBe(1);
  });
  it('a change keeps the workspaces it doesn’t touch as they were, and the next read gives what was written', async () => {
    await store([shop, docs]);
    const before = (await getWorkspaces()).list;
    const kept = await updateWorkspaces(({ list, current }) => ({ list: list.map((x) => (x.id === 'docs' ? { ...x, name: 'Documents' } : x)), current }));
    expect(kept.list[0]).toBe(before[0]);
    expect(kept.list[1]).toMatchObject({ id: 'docs', name: 'Documents' });
    const read = await getWorkspaces();
    expect(read.list).toBe(kept.list);
    // A copy given to the change and changed there (not a new object) is cleaned as any other.
    await updateWorkspaces(({ list }) => { list[0].name = '  Renamed  '; delete list[1].key; return { list }; });
    expect((await getWorkspaces()).list.map((x) => [x.name, x.key])).toEqual([['Renamed', 1], ['Documents', 0]]);
    expect(stored().list[0].name).toBe('Renamed');
  });
});

describe('changing a workspace’s tabs', () => {
  const docs = { id: 'docs', name: 'Docs', key: 2, tabs: [member('start', 'https://docs.example/start'), member('faq', 'https://docs.example/faq')] };
  const tabsOf = async (id = 'docs') => (await getWorkspaces()).list.find((x) => x.id === id).tabs;

  it('addMembers: new pages at the end (or where an Undo says), those it has already kept, the rest skipped', async () => {
    await store([docs]);
    const report = await addMembers('docs', [
      { url: 'https://docs.example/new', title: 'New', pinned: true }, { url: 'https://docs.example/faq#top', title: 'FAQ again' },
      { url: 'chrome://settings' }, { url: 'https://docs.example/back', id: 'start', index: 0 }, { url: 'https://docs.example/kept-id', id: 'mine' },
    ]);
    expect(report).toMatchObject({ added: 3, kept: 1, skipped: 1 });
    expect(report.members.map((x) => x && x.url)).toEqual(['https://docs.example/new', 'https://docs.example/faq', null, 'https://docs.example/back', 'https://docs.example/kept-id']);
    const tabs = await tabsOf();
    expect(tabs.map((x) => x.url)).toEqual(['https://docs.example/back', 'https://docs.example/start', 'https://docs.example/faq', 'https://docs.example/new', 'https://docs.example/kept-id']);
    expect(tabs[0].id).not.toBe('start'); // (that id is taken)
    expect(tabs[4].id).toBe('mine');
    expect(tabs[3]).toMatchObject({ title: 'New', pinned: true });
    expect(report.members[3]).toEqual(tabs[0]); // (as kept)
  });
  it('addMembers: no room left, no such workspace, nothing new: nothing written', async () => {
    await store([{ ...docs, tabs: Array.from({ length: WORKSPACE_LIMITS.TABS }, (unused, i) => ({ url: 'https://full.example/' + i })) }]);
    chrome.storage.local.set.mockClear();
    expect(await addMembers('docs', [{ url: 'https://one.more/' }])).toEqual({ added: 0, kept: 0, skipped: 1, members: [null] });
    expect(await addMembers('nope', [{ url: 'https://one.more/' }])).toMatchObject({ added: 0, skipped: 1 });
    expect(await addMembers('docs', 'junk')).toEqual({ added: 0, kept: 0, skipped: 0, members: [] });
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });
  it('removeMembers: what was taken out and where it was (an Undo gives it back there)', async () => {
    await store([docs]);
    const removed = await removeMembers('docs', ['faq', 'nope']);
    expect(removed).toEqual([{ member: docs.tabs[1], index: 1 }]);
    expect((await tabsOf()).map((x) => x.id)).toEqual(['start']);
    await addMembers('docs', removed.map(({ member: page, index }) => ({ ...page, index })));
    expect((await tabsOf()).map((x) => x.id)).toEqual(['start', 'faq']);
    expect(await removeMembers('nope', ['faq'])).toEqual([]);
  });
  it('moveMembers: to a place among the others; staying where they are changes nothing', async () => {
    await store([{ ...docs, tabs: [...docs.tabs, member('api', 'https://docs.example/api')] }]);
    expect(await moveMembers('docs', ['api'], 0)).toBe(true);
    expect((await tabsOf()).map((x) => x.id)).toEqual(['api', 'start', 'faq']);
    expect(await moveMembers('docs', ['start', 'faq'], 99)).toBe(false);
    expect(await moveMembers('docs', ['nope'], 0)).toBe(false);
    expect(await moveMembers('docs', ['api'], 'first')).toBe(false);
  });
  it('changeMembers: addresses and titles follow, `used` only goes forward; another one’s address is refused; nothing new, nothing written', async () => {
    await store([{ ...docs, tabs: [member('start', 'https://docs.example/start', { used: 50 }), member('faq', 'https://docs.example/faq')] }]);
    await changeMembers({ docs: { start: { url: 'https://docs.example/guide', title: 'Guide', used: 10 }, faq: { url: 'https://docs.example/guide' }, nope: { title: 'x' } }, nope: { start: { title: 'y' } } });
    expect(await tabsOf()).toEqual([member('start', 'https://docs.example/guide', { title: 'Guide', used: 50 }), member('faq', 'https://docs.example/faq')]);
    await changeMembers({ docs: { faq: { url: 'https://docs.example/faq#section', used: 70, title: ' ' } } });
    expect((await tabsOf())[1]).toEqual(member('faq', 'https://docs.example/faq#section', { used: 70 })); // (its #… follows; an empty title doesn't)
    chrome.storage.local.set.mockClear();
    await changeMembers({ docs: { faq: { url: 'javascript:void 0', used: 1 } } });
    await changeMembers('junk');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });
});

describe('what the background keeps of open tabs', () => {
  it('getWorkspaceTabs: tab id -> { workspace id: member id or "" }, the rest left out', async () => {
    expect(await getWorkspaceTabs()).toEqual({});
    await chrome.storage.session.set({ [KEY.WORKSPACE_TABS]: { 3: { docs: 'faq', shop: '', 'Bad!': 'x', mail: 7 }, x: { docs: 'faq' }, 4: 'junk', 5: { docs: 'Not valid' } } });
    expect(await getWorkspaceTabs()).toEqual({ 3: { docs: 'faq', shop: '' } });
  });
  it('getWorkspaceWindows: window id -> workspace id', async () => {
    expect(await getWorkspaceWindows()).toEqual({});
    await chrome.storage.session.set({ [KEY.WORKSPACE_WINDOWS]: { 7: 'docs', x: 'docs', 8: 9 } });
    expect(await getWorkspaceWindows()).toEqual({ 7: 'docs' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_WINDOWS]: [1] });
    expect(await getWorkspaceWindows()).toEqual({});
  });
  it('getWorkspacePending: what it has yet to do (for its worker started again), the rest left out', async () => {
    const none = { members: {}, keep: {}, leaving: null, empty: null };
    expect(await getWorkspacePending()).toEqual(none);
    await chrome.storage.session.set({ [KEY.WORKSPACE_PENDING]: {
      members: { docs: { faq: { title: 'FAQ', used: 5, url: 'https://docs.example/faq', other: 1 }, 'Bad!': { title: 'x' }, start: 'junk', api: { used: 'soon' } }, 'Bad!': { faq: { title: 'y' } }, shop: 'junk' },
      keep: { 7: 'docs', x: 'docs', 8: 9 },
      leaving: { from: 'shop', last: 'Bad!', at: 100 },
      empty: 'docs',
    } });
    expect(await getWorkspacePending()).toEqual({ members: { docs: { faq: { title: 'FAQ', used: 5, url: 'https://docs.example/faq' } } }, keep: { 7: 'docs' }, leaving: { from: 'shop', last: null, at: 100 }, empty: 'docs' });
    await chrome.storage.session.set({ [KEY.WORKSPACE_PENDING]: { members: [], keep: 'x', leaving: { from: 'shop' }, empty: 7 } });
    expect(await getWorkspacePending()).toEqual(none);
    await chrome.storage.session.set({ [KEY.WORKSPACE_PENDING]: 'junk' });
    expect(await getWorkspacePending()).toEqual(none);
  });
  it('getWorkspaceJoined: the joined tabs by address (storage.local), web pages only, at most JOINED, the rest left out', async () => {
    expect(await getWorkspaceJoined()).toEqual([]);
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: [
      { workspace: 'docs', tab: 7, url: 'https://docs.example/a', pinned: true, other: 1 },
      { workspace: 'shop', tab: 8, url: 'https://shop.example/', pinned: 'yes' },
      { workspace: 'Bad!', tab: 9, url: 'https://x.example/' }, { workspace: 'docs', tab: -1, url: 'https://x.example/' }, { workspace: 'docs', tab: 1.5, url: 'https://x.example/' },
      { workspace: 'docs', tab: 10, url: 'chrome://settings/' }, { workspace: 'docs', tab: 11, url: 'https://x.example/' + 'x'.repeat(2100) }, 'junk', null,
    ] });
    expect(await getWorkspaceJoined()).toEqual([{ workspace: 'docs', tab: 7, url: 'https://docs.example/a', pinned: true }, { workspace: 'shop', tab: 8, url: 'https://shop.example/', pinned: false }]);
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: Array.from({ length: WORKSPACE_LIMITS.JOINED + 5 }, (unused, i) => ({ workspace: 'docs', tab: i, url: 'https://docs.example/' + i })) });
    expect(await getWorkspaceJoined()).toHaveLength(WORKSPACE_LIMITS.JOINED);
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: { docs: [] } });
    expect(await getWorkspaceJoined()).toEqual([]);
    // (one gone with its window: that window's id, until it is known whether the browser quit with it)
    await chrome.storage.local.set({ [KEY.WORKSPACE_JOINED]: [{ workspace: 'docs', tab: 7, url: 'https://docs.example/a', window: 3 }, { workspace: 'docs', tab: 8, url: 'https://docs.example/b', window: 'x' }] });
    expect(await getWorkspaceJoined()).toEqual([{ workspace: 'docs', tab: 7, url: 'https://docs.example/a', pinned: false, window: 3 }, { workspace: 'docs', tab: 8, url: 'https://docs.example/b', pinned: false }]);
  });
  it('getWorkspaceWindowPages: the windows opened for a workspace by their tabs’ addresses (storage.local), with their id while known; at most WINDOWS, the rest left out', async () => {
    expect(await getWorkspaceWindowPages()).toEqual([]);
    await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: [
      { workspace: 'docs', urls: ['https://docs.example/a', 'https://docs.example/a', 7, '', 'https://docs.example/b'], window: 4, other: 1 },
      { workspace: 'shop', urls: ['https://shop.example/'], window: -1 },
      { workspace: 'Bad!', urls: ['https://x.example/'] }, { workspace: 'docs', urls: 'https://x.example/' }, { workspace: 'docs', urls: [] }, { workspace: 'docs', urls: ['https://x.example/' + 'x'.repeat(2100)] }, 'junk', null,
    ] });
    expect(await getWorkspaceWindowPages()).toEqual([{ workspace: 'docs', urls: ['https://docs.example/a', 'https://docs.example/b'], window: 4 }, { workspace: 'shop', urls: ['https://shop.example/'] }]);
    await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: [{ workspace: 'docs', urls: Array.from({ length: 30 }, (unused, i) => 'https://docs.example/' + i) }] });
    expect((await getWorkspaceWindowPages())[0].urls).toHaveLength(20);
    await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: Array.from({ length: WORKSPACE_LIMITS.WINDOWS + 5 }, (unused, i) => ({ workspace: 'docs', urls: ['https://docs.example/' + i] })) });
    expect(await getWorkspaceWindowPages()).toHaveLength(WORKSPACE_LIMITS.WINDOWS);
    await chrome.storage.local.set({ [KEY.WORKSPACE_WINDOW_PAGES]: { docs: [] } });
    expect(await getWorkspaceWindowPages()).toEqual([]);
  });
});

describe('mergeWorkspaces (a restore)', () => {
  it('adds those whose name isn’t here (with a new id, their key when it is free), skips the rest', async () => {
    await updateWorkspaces(() => ({ list: [shop], current: 'shop' }));
    const report = await mergeWorkspaces([{ ...shop, id: 'x' }, { ...shop, name: 'Wrike', key: 1 }, { ...shop, name: 'Docs', key: 3 }, { name: '' }, 'junk']);
    expect(report).toEqual({ added: 2, updated: 0, skipped: 3 });
    const { list, current } = await getWorkspaces();
    expect(list.map((x) => [x.name, x.key])).toEqual([['Shop', 1], ['Wrike', 0], ['Docs', 3]]);
    expect(new Set(list.map((x) => x.id)).size).toBe(3);
    expect(current).toBe('shop');
    expect(await mergeWorkspaces([{ ...shop, name: 'Docs' }])).toEqual({ added: 0, updated: 0, skipped: 1 }); // the same backup again: nothing
  });
  it('one of the same name gets the backup’s tabs it doesn’t have (updated); an older backup’s pages are tabs', async () => {
    await updateWorkspaces(() => ({ list: [{ ...shop, tabs: [member('a', 'https://a.example/')] }] }));
    const report = await mergeWorkspaces([
      { name: 'shop', tabs: [{ url: 'https://a.example/#x', title: 'A' }, { url: 'https://b.example/', title: 'B', pinned: true }] },
      { name: 'Docs', color: 'red', pages: ['https://docs.example/'] },
    ]);
    expect(report).toEqual({ added: 1, updated: 1, skipped: 0 });
    const { list } = await getWorkspaces();
    expect(list[0].tabs.map((x) => [x.url, x.title, x.pinned])).toEqual([['https://a.example/', '', false], ['https://b.example/', 'B', true]]);
    expect(new Set(list[0].tabs.map((x) => x.id)).size).toBe(2);
    expect(list[1]).toMatchObject({ name: 'Docs', color: 'red', tabs: [expect.objectContaining({ url: 'https://docs.example/' })] });
  });
  it('a full one takes what fits; past COUNT workspaces, none is added', async () => {
    await updateWorkspaces(() => ({ list: [{ ...shop, tabs: Array.from({ length: WORKSPACE_LIMITS.TABS - 1 }, (unused, i) => ({ url: 'https://s.example/' + i })) }] }));
    expect(await mergeWorkspaces([{ name: 'Shop', tabs: [{ url: 'https://n.example/1' }, { url: 'https://n.example/2' }] }])).toEqual({ added: 0, updated: 1, skipped: 0 });
    expect((await getWorkspaces()).list[0].tabs).toHaveLength(WORKSPACE_LIMITS.TABS);
    await updateWorkspaces(() => ({ list: Array.from({ length: WORKSPACE_LIMITS.COUNT }, (unused, i) => ({ id: 'w' + i, name: 'W' + i })) }));
    expect(await mergeWorkspaces([{ name: 'One more' }])).toEqual({ added: 0, updated: 0, skipped: 1 });
  });
});
