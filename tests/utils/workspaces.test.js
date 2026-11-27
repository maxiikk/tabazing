// Workspaces: what is kept, which tabs are in one, and a backup's added to them.
import { describe, it, expect } from 'vitest';
import { cleanWorkspace, getWorkspaces, updateWorkspaces, setCurrentWorkspace, ruleMatches, inWorkspace, mergeWorkspaces, freeKey, WORKSPACE_LIMITS } from '../../utils/workspaces.js';
import { KEY } from '../../utils/constants.js';

const shop = { id: 'shop', name: 'Shop', color: 'green', key: 1, sites: ['dev.azure.com/contoso/shop', '*.wrike.com'], groups: ['Release'], pinned: false, pages: ['https://dev.azure.com/contoso/Shop'] };

describe('cleanWorkspace', () => {
  it('keeps a valid one, trimmed and with rules in lower case', () => {
    expect(cleanWorkspace({ ...shop, name: '  Shop  ', sites: [' Dev.Azure.com/Contoso/Shop ', '', 'dev.azure.com/contoso/shop'] })).toEqual({ ...shop, sites: ['dev.azure.com/contoso/shop'] });
  });
  it('fixes what isn’t valid, and refuses one without a name or an id', () => {
    expect(cleanWorkspace({ ...shop, color: 'neon', key: 12, pinned: 'yes', pages: ['javascript:alert(1)', 'https://ok.example/'] })).toMatchObject({ color: 'blue', key: 0, pinned: false, pages: ['https://ok.example/'] });
    expect(cleanWorkspace({ ...shop, name: ' ' })).toBe(null);
    expect(cleanWorkspace({ ...shop, id: 'Bad Id!' })).toBe(null);
    expect(cleanWorkspace(null)).toBe(null);
    expect(cleanWorkspace({ ...shop, sites: Array.from({ length: 80 }, (unused, i) => 'site' + i) }).sites).toHaveLength(WORKSPACE_LIMITS.RULES);
  });
});

describe('getWorkspaces and updateWorkspaces', () => {
  it('none at first; kept as cleaned, each key used once, the current one only while it exists', async () => {
    expect(await getWorkspaces()).toEqual({ list: [], current: null });
    await updateWorkspaces(() => ({ list: [shop, { ...shop, id: 'two', name: 'Two' }, { name: 'no id' }], current: 'two' }));
    const { list, current } = await getWorkspaces();
    expect(list.map((x) => [x.id, x.key])).toEqual([['shop', 1], ['two', 0]]);
    expect(current).toBe('two');
    await setCurrentWorkspace('gone');
    expect((await getWorkspaces()).current).toBe(null);
    expect(chrome.storage.local._data.get(KEY.WORKSPACES).list).toHaveLength(2);
  });
  it('freeKey: the first key no workspace has', () => {
    expect(freeKey([])).toBe(1);
    expect(freeKey([{ key: 1 }, { key: 2 }, { key: 4 }])).toBe(3);
    expect(freeKey([1, 2, 3, 4, 5, 6, 7, 8, 9].map((key) => ({ key })))).toBe(0);
  });
});

describe('which tabs are in one', () => {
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
});
