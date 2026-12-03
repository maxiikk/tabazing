// utils/environments.js: Switch environment's sets of addresses: what is kept, which one a page is at, its address at another,
// what kind each is, and the addresses the open tabs suggest.
import { describe, it, expect } from 'vitest';
import { KEY } from '../../utils/constants.js';
import { ENVIRONMENTS_MAX, BASES_MAX, cleanBase, cleanEnvironments, getEnvironments, saveEnvironments, matchEnvironment, addressAt, environmentKind, suggestBases } from '../../utils/environments.js';

const set = (...urls) => ({ id: 'shop', name: 'Shop', bases: urls.map((url, i) => ({ id: 'base' + i, label: '', url })) });

describe('cleanBase', () => {
  it('an origin, perhaps with a path: lower-case host, no slash at the end, no query or hash', () => {
    expect(cleanBase('  https://Shop.Example/  ')).toBe('https://shop.example');
    expect(cleanBase('https://shop.example/en/?page=2#top')).toBe('https://shop.example/en');
    expect(cleanBase('http://localhost:3000')).toBe('http://localhost:3000');
  });

  it('typed without its scheme: http on this computer, https elsewhere', () => {
    expect(cleanBase('localhost:3000')).toBe('http://localhost:3000');
    expect(cleanBase('192.168.1.20:8080/app')).toBe('http://192.168.1.20:8080/app');
    expect(cleanBase('staging.shop.example')).toBe('https://staging.shop.example');
  });

  it('nothing that isn’t a web address', () => {
    for (const value of ['', '   ', 'ftp://shop.example', 'file:///C:/site', 'javascript:alert(1)', 'https://', null]) expect(cleanBase(value), String(value)).toBe('');
  });
});

describe('cleanEnvironments', () => {
  it('keeps what is valid: addresses cleaned, each once in a set, sets without any left out; ids and names kept', () => {
    const sets = cleanEnvironments([
      { id: 'a', name: '  Shop  ', bases: [{ id: 'x', label: ' Local ', url: 'http://localhost:3000/' }, { url: 'HTTP://LOCALHOST:3000' }, { url: 'nope' }, { id: 'y', url: 'https://shop.example' }] },
      { id: 'b', name: 'Empty', bases: [{ url: 'mailto:a@b.c' }] },
      null, 'text',
    ]);
    expect(sets).toEqual([{ id: 'a', name: 'Shop', bases: [{ id: 'x', label: 'Local', url: 'http://localhost:3000' }, { id: 'y', label: '', url: 'https://shop.example' }] }]);
    expect(cleanEnvironments('nothing')).toEqual([]);
  });

  it('at most ENVIRONMENTS_MAX sets of BASES_MAX addresses; a missing id gets one', () => {
    const many = Array.from({ length: ENVIRONMENTS_MAX + 5 }, (_, i) => ({ bases: Array.from({ length: BASES_MAX + 3 }, (__, j) => ({ url: `https://s${i}-${j}.test` })) }));
    const sets = cleanEnvironments(many);
    expect(sets.length).toBe(ENVIRONMENTS_MAX);
    expect(sets.every((each) => each.bases.length === BASES_MAX && each.id && each.bases.every((base) => base.id))).toBe(true);
  });

  it('kept in storage.local, cleaned on the way in and out', async () => {
    expect(await getEnvironments()).toEqual([]);
    await saveEnvironments([set('http://localhost:3000/', 'https://shop.example'), { bases: [] }]);
    expect(chrome.storage.local._data.get(KEY.ENVIRONMENTS)).toEqual([set('http://localhost:3000', 'https://shop.example')]);
    expect(await getEnvironments()).toEqual([set('http://localhost:3000', 'https://shop.example')]);
  });
});

describe('matchEnvironment and addressAt', () => {
  const sets = [set('http://localhost:3000', 'https://staging.shop.example', 'https://shop.example'), { id: 'docs', name: 'Docs', bases: [{ id: 'live', label: '', url: 'https://shop.example/docs' }, { id: 'local', label: '', url: 'http://localhost:4000' }] }];

  it('the set and address a page is at, and the rest of its address', () => {
    const match = matchEnvironment('http://localhost:3000/cart?id=7#pay', sets);
    expect(match.set.id).toBe('shop');
    expect(match.base.id).toBe('base0');
    expect(match.rest).toBe('/cart?id=7#pay');
    expect(addressAt(sets[0].bases[2], match.rest)).toBe('https://shop.example/cart?id=7#pay');
  });

  it('the address with the longest path wins; a path matches whole parts only', () => {
    const match = matchEnvironment('https://shop.example/docs/start', sets);
    expect([match.set.id, match.base.id, match.rest]).toEqual(['docs', 'live', '/start']);
    expect(addressAt(sets[1].bases[1], match.rest)).toBe('http://localhost:4000/start');
    expect(matchEnvironment('https://shop.example/docsify', sets).set.id).toBe('shop');
    expect(addressAt(sets[1].bases[0], '/')).toBe('https://shop.example/docs/');
    expect(addressAt(sets[1].bases[0], '')).toBe('https://shop.example/docs');
    expect(addressAt(sets[0].bases[0], '')).toBe('http://localhost:3000/');
  });

  it('none: another origin, or not a web page', () => {
    expect(matchEnvironment('https://other.example/cart', sets)).toBeNull();
    expect(matchEnvironment('http://localhost:3001/', sets)).toBeNull();
    expect(matchEnvironment('chrome://settings/', sets)).toBeNull();
    expect(matchEnvironment('https://shop.example/', [])).toBeNull();
  });
});

describe('environmentKind', () => {
  it('told by the host', () => {
    const kinds = {
      'http://localhost:3000': 'local', 'http://127.0.0.1:8080': 'local', 'http://192.168.1.4': 'local', 'https://app.test': 'local', 'http://shop.local': 'local',
      'https://staging.shop.example': 'staging', 'https://shop-stg.example.com': 'staging', 'https://stage2.shop.example': 'staging',
      'https://dev.shop.example': 'dev', 'https://shop.dev.example.com': 'dev',
      'https://qa.shop.example': 'test', 'https://uat.shop.example': 'test',
      'https://my-app-git-fix.vercel.app': 'preview', 'https://deploy-preview-42.shop.example': 'preview',
      'https://shop.example': 'production', 'https://www.example.com': 'production', 'https://devices.example': 'production', 'https://shop.dev': 'production', 'nonsense': 'production',
    };
    for (const [url, kind] of Object.entries(kinds)) expect(environmentKind(url), url).toBe(kind);
  });
});

describe('suggestBases', () => {
  it('the open tabs’ origins of the same site, or at the same path; not the page’s own, nor one taken, each once', () => {
    const urls = ['http://localhost:3000/cart', 'https://staging.shop.example/', 'https://staging.shop.example/x', 'https://other.com/', 'https://shop.example/x', 'https://news.com/cart', 'chrome://newtab/'];
    expect(suggestBases('https://shop.example/cart', urls, ['http://localhost:3000'])).toEqual(['https://staging.shop.example', 'https://news.com']);
  });

  it('a home page has no path to match by', () => {
    expect(suggestBases('https://shop.example/', ['https://news.com/'])).toEqual([]);
    expect(suggestBases('chrome://settings/', ['https://news.com/'])).toEqual([]);
  });
});
