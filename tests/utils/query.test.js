// The search box's `in:` and `site:`.
import { describe, it, expect } from 'vitest';
import { parseQuery, onSite, SEARCH_SOURCES } from '../../utils/query.js';

describe('parseQuery', () => {
  it('takes `in:` and `site:` out of the words, anywhere and in any case', () => {
    expect(parseQuery('retry in:pages')).toEqual({ text: 'retry', source: 'pages', site: '' });
    expect(parseQuery('IN:Bookmarks  docs  site:https://www.GitHub.com/acme')).toEqual({ text: 'docs', source: 'bookmarks', site: 'github.com/acme' });
    expect(parseQuery('site:dev.azure.com/contoso/shop')).toEqual({ text: '', source: null, site: 'dev.azure.com/contoso/shop' });
  });
  it('words it doesn’t know stay words; "site:" still being typed is nothing yet', () => {
    expect(parseQuery('in:nowhere x')).toEqual({ text: 'in:nowhere x', source: null, site: '' });
    expect(parseQuery('site: report')).toEqual({ text: 'report', source: null, site: '' });
    expect(parseQuery('')).toEqual({ text: '', source: null, site: '' });
  });
  it('every `in:` names one of the sources the filter offers', () => {
    for (const word of ['tabs', 'pages', 'text', 'closed', 'workspace', 'workspaces', 'archive', 'bookmarks', 'history']) expect(SEARCH_SOURCES).toContain(parseQuery('in:' + word).source);
  });
  it('in:workspace (or in:workspaces) keeps the workspaces’ closed tabs, after the recently closed ones', () => {
    expect(parseQuery('wiki in:Workspaces')).toEqual({ text: 'wiki', source: 'workspace', site: '' });
    expect(SEARCH_SOURCES.indexOf('workspace')).toBe(SEARCH_SOURCES.indexOf('closed') + 1);
  });
});

describe('onSite', () => {
  it('compares addresses without their scheme and www.', () => {
    expect(onSite('https://dev.azure.com/contoso/Shop/_git/web', 'dev.azure.com/contoso/shop')).toBe(true);
    expect(onSite('https://www.wrike.com/open.htm?id=1', 'wrike')).toBe(true);
    expect(onSite('https://github.com/acme', 'gitlab')).toBe(false);
    expect(onSite('anything', '')).toBe(true);
  });
});
