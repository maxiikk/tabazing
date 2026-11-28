// What a page is on Azure DevOps, GitHub, GitLab, Bitbucket, Jira and Wrike, from its address alone.
import { describe, it, expect, vi } from 'vitest';
import { URL as NodeUrl } from 'node:url';
import { siteInfo, siteScope, SITE_ADDRESSES } from '../../utils/sites.js';

describe('siteInfo: Azure DevOps', () => {
  const ado = 'https://dev.azure.com/contoso/Shop';
  it('pull requests, commits and repositories, with the repository and the project', () => {
    expect(siteInfo(ado + '/_git/web/pullrequest/42')).toEqual({ service: 'azure', kind: 'pullRequest', id: '42', repository: 'web', scope: 'azure:contoso/shop', scopeName: 'Shop' });
    expect(siteInfo(ado + '/_git/web/commit/0123456789abcdef')).toMatchObject({ kind: 'commit', id: '01234567', repository: 'web' });
    expect(siteInfo(ado + '/_git/web?path=/src/app.ts')).toMatchObject({ kind: 'repository', id: '', repository: 'web' });
    expect(siteInfo(ado + '/_git/web/pullrequests?_a=mine')).toMatchObject({ kind: 'repository' });
  });
  it('builds, pipelines, releases, work items, boards and wikis', () => {
    expect(siteInfo(ado + '/_build/results?buildId=901&view=results')).toMatchObject({ kind: 'build', id: '901' });
    expect(siteInfo(ado + '/_build?definitionId=7')).toMatchObject({ kind: 'pipeline', id: '7' });
    expect(siteInfo(ado + '/_release?releaseId=12&_a=release-summary')).toMatchObject({ kind: 'release', id: '12' });
    expect(siteInfo(ado + '/_workitems/edit/4567')).toMatchObject({ kind: 'workItem', id: '4567' });
    expect(siteInfo(ado + '/_boards/board/t/Team/Stories')).toMatchObject({ kind: 'board', id: '' });
    expect(siteInfo(ado + '/_boards/board/t/Team/Stories?workitem=88')).toMatchObject({ kind: 'workItem', id: '88' }); // opened over the board
    expect(siteInfo(ado + '/_wiki/wikis/Shop.wiki/1/Home')).toMatchObject({ kind: 'wiki' });
  });
  it('the older organization.visualstudio.com addresses, and pages of the organization itself', () => {
    expect(siteInfo('https://contoso.visualstudio.com/Shop/_workitems/edit/5')).toMatchObject({ kind: 'workItem', id: '5', scope: 'azure:contoso/shop' });
    expect(siteInfo('https://dev.azure.com/contoso/_usersSettings/tokens')).toEqual({ service: 'azure', kind: null, id: '', scope: 'azure:contoso', scopeName: 'contoso' });
    expect(siteInfo('https://dev.azure.com/my%20org/My%20Project/_git/r')).toMatchObject({ scopeName: 'My Project', scope: 'azure:my org/my project' });
  });
});

describe('siteInfo: other sites', () => {
  it('GitHub', () => {
    expect(siteInfo('https://github.com/acme/api/pull/12')).toMatchObject({ service: 'github', kind: 'pullRequest', id: '12', scope: 'github:acme/api', scopeName: 'acme/api' });
    expect(siteInfo('https://github.com/acme/api/issues/3#issuecomment-1')).toMatchObject({ kind: 'issue', id: '3' });
    expect(siteInfo('https://github.com/acme/api/actions/runs/777')).toMatchObject({ kind: 'build', id: '777' });
    expect(siteInfo('https://github.com/acme/api')).toMatchObject({ kind: 'repository', id: '' });
    expect(siteInfo('https://github.com/acme')).toBe(null); // a person or an organization: no project
  });
  it('GitLab (also self-hosted gitlab.*), Bitbucket', () => {
    expect(siteInfo('https://gitlab.com/group/sub/app/-/merge_requests/9')).toMatchObject({ service: 'gitlab', kind: 'pullRequest', id: '9', scopeName: 'group/sub/app' });
    expect(siteInfo('https://gitlab.example.com/a/b/-/pipelines/31')).toMatchObject({ kind: 'build', id: '31' });
    expect(siteInfo('https://bitbucket.org/team/repo/pull-requests/4')).toMatchObject({ service: 'bitbucket', kind: 'pullRequest', id: '4' });
  });
  it('Jira issues by their key, the project being its letters', () => {
    expect(siteInfo('https://acme.atlassian.net/browse/SHOP-123')).toMatchObject({ service: 'jira', kind: 'issue', id: 'SHOP-123', scope: 'jira:acme.atlassian.net/shop', scopeName: 'SHOP' });
    expect(siteInfo('https://acme.atlassian.net/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-7')).toMatchObject({ kind: 'issue', id: 'SHOP-7' });
    expect(siteInfo('https://acme.atlassian.net/jira/your-work')).toMatchObject({ kind: null, scope: 'jira:acme.atlassian.net' });
  });
  it('Wrike tasks and folders, however the app writes their address', () => {
    expect(siteInfo('https://www.wrike.com/open.htm?id=123456')).toMatchObject({ service: 'wrike', kind: 'task', id: '123456' });
    expect(siteInfo('https://www.wrike.com/workspace.htm?acc=1#/task-view?id=998877&pid=1')).toMatchObject({ kind: 'task', id: '998877' });
    expect(siteInfo('https://www.wrike.com/workspace.htm?acc=1#/folder/5566/tableV2')).toMatchObject({ kind: 'folder', id: '5566' });
    expect(siteInfo('https://www.wrike.com/workspace.htm?acc=1#/inbox')).toMatchObject({ kind: null, scope: 'wrike' });
  });
  it('anything else, and what isn\u2019t an address', () => {
    expect(siteInfo('https://example.com/pull/1')).toBe(null);
    expect(siteInfo('chrome://settings')).toBe(null);
    expect(siteInfo('not a url')).toBe(null);
    expect(siteInfo('')).toBe(null);
  });
});

describe('siteScope', () => {
  it('the project for the sites above, the host (without www.) for any other, with the start of their addresses', () => {
    expect(siteScope('https://dev.azure.com/contoso/Shop/_git/web')).toEqual({ key: 'azure:contoso/shop', name: 'Shop', prefix: 'dev.azure.com/contoso/shop' });
    expect(siteScope('https://contoso.visualstudio.com/Shop/_build')).toMatchObject({ key: 'azure:contoso/shop', prefix: 'contoso.visualstudio.com/shop' });
    expect(siteScope('https://dev.azure.com/contoso/_settings')).toMatchObject({ key: 'azure:contoso', prefix: 'dev.azure.com/contoso' });
    expect(siteScope('https://github.com/Acme/API/pull/1')).toMatchObject({ name: 'Acme/API', prefix: 'github.com/acme/api' });
    expect(siteScope('https://gitlab.com/group/sub/app/-/issues/2')).toMatchObject({ prefix: 'gitlab.com/group/sub/app' });
    expect(siteScope('https://acme.atlassian.net/browse/SHOP-1')).toMatchObject({ name: 'SHOP', prefix: 'acme.atlassian.net' });
    expect(siteScope('https://www.wrike.com/open.htm?id=1')).toMatchObject({ key: 'wrike', prefix: 'wrike.com' });
    expect(siteScope('https://www.Example.com/a?b')).toEqual({ key: 'example.com', name: 'example.com', prefix: 'example.com' });
    expect(siteScope('file:///C:/notes.txt')).toEqual({ key: 'file', name: 'file', prefix: '' });
  });
});

describe('remembered', () => {
  // Each address parsed once, however often it is asked about: the switcher asks on every keystroke and draw, for the
  // workspaces' closed tabs too (40 x 300). The oldest go first past SITE_ADDRESSES, more than a search goes through.
  it('40 workspaces of 300 tabs and 500 open ones, asked about again: none parsed again (a cap of 5000 parsed them all each time)', () => {
    let parsed = 0;
    vi.stubGlobal('URL', class extends NodeUrl { constructor(...parameters) { parsed++; super(...parameters); } });
    try {
      const urls = Array.from({ length: 40 * 300 + 500 }, (unused, i) => 'https://dev.azure.com/remembered/Project' + (i % 40) + '/_git/web/pullrequest/' + i);
      const first = urls.map(siteInfo), scopes = urls.map(siteScope);
      parsed = 0;
      expect(urls.map(siteInfo).every((info, i) => info === first[i])).toBe(true);
      expect(urls.map(siteScope).every((scope, i) => scope === scopes[i])).toBe(true);
      expect(parsed).toBe(0);
      expect(scopes[7]).toEqual({ key: 'azure:remembered/project7', name: 'Project7', prefix: 'dev.azure.com/remembered/project7' });
      expect(Object.isFrozen(scopes[7])).toBe(true); // (the same one for every caller)
    } finally { vi.unstubAllGlobals(); }
  });
  it('past SITE_ADDRESSES, the address asked about longest ago is the one parsed again', () => {
    vi.stubGlobal('URL', NodeUrl);
    try {
      const urls = Array.from({ length: SITE_ADDRESSES + 1 }, (unused, i) => 'https://github.com/cap/repo' + i + '/pull/1');
      const first = urls.map(siteInfo);
      expect(siteInfo(urls[SITE_ADDRESSES])).toBe(first[SITE_ADDRESSES]);
      expect(siteInfo(urls[1])).toBe(first[1]);
      expect(siteInfo(urls[0])).not.toBe(first[0]); // (parsed again: the same, a new object)
      expect(siteInfo(urls[0])).toEqual(first[0]);
    } finally { vi.unstubAllGlobals(); }
  });
});
