import { describe, it, expect } from 'vitest';
import { readParameters, buildAddress, parameterChanges, hasChanges, applyChanges } from '../../utils/url-parameters.js';

describe('readParameters', () => {
  it('splits an address into its base, its parameters (decoded, in order, repeated ones kept) and its fragment', () => {
    expect(readParameters('https://shop.example/list?q=red%20shoes&tag=a&tag=b&flag#top')).toEqual({
      base: 'https://shop.example/list',
      parameters: [
        { name: 'q', value: 'red shoes', raw: 'q=red%20shoes' },
        { name: 'tag', value: 'a', raw: 'tag=a' },
        { name: 'tag', value: 'b', raw: 'tag=b' },
        { name: 'flag', value: '', raw: 'flag' },
      ],
      hash: 'top',
    });
    expect(readParameters('https://a.example/')).toEqual({ base: 'https://a.example/', parameters: [], hash: '' });
    expect(readParameters('file:///C:/site/index.html?debug=1')).toMatchObject({ base: 'file:///C:/site/index.html', parameters: [{ name: 'debug', value: '1' }] });
  });
  it('null for what is not an address', () => {
    expect(readParameters('not an address')).toBe(null);
  });
});

describe('buildAddress', () => {
  it('leaves what was not changed as it was written, encodes what was, and drops rows turned off or without a name', () => {
    const { base, parameters, hash } = readParameters('https://a.example/p?flag&q=a%2Bb&x=1#h');
    expect(buildAddress(base, parameters, hash)).toBe('https://a.example/p?flag&q=a%2Bb&x=1#h');
    const rows = [{ ...parameters[0], on: false }, { ...parameters[1], value: 'c&d' }, parameters[2], { name: '', value: 'lost' }, { name: 'new one', value: 'é' }];
    expect(buildAddress(base, rows, '')).toBe('https://a.example/p?q=c%26d&x=1&new+one=%C3%A9');
    expect(buildAddress(base, [{ name: 'x', value: '1', on: false }])).toBe('https://a.example/p');
  });
});

describe('parameterChanges and applyChanges: the same change made to another address', () => {
  const before = readParameters('https://a.example/?env=dev&debug=0&tag=a').parameters;
  const after = [{ name: 'env', value: 'staging' }, { name: 'debug', value: '0', raw: 'debug=0' }, { name: 'tag', value: 'a', on: false }, { name: 'lang', value: 'de' }];

  it('says what was set (changed or added) and what was taken out; nothing when nothing changed', () => {
    const changes = parameterChanges(before, after);
    expect([...changes.set]).toEqual([['env', ['staging']], ['lang', ['de']]]);
    expect(changes.removed).toEqual(['tag']);
    expect(hasChanges(changes)).toBe(true);
    expect(hasChanges(parameterChanges(before, before))).toBe(false);
  });

  it('changes a parameter where it is, keeps the others as written and in order, adds new ones at the end, and keeps the fragment', () => {
    const changes = parameterChanges(before, after);
    expect(applyChanges('https://a.example/item?tag=b&env=prod&keep=%7E&tag=c#reviews', changes)).toBe('https://a.example/item?env=staging&keep=%7E&lang=de#reviews');
    expect(applyChanges('https://a.example/', changes)).toBe('https://a.example/?env=staging&lang=de');
    expect(applyChanges('https://a.example/?tag=x', { set: new Map(), removed: ['tag'] })).toBe('https://a.example/');
  });

  it('a name given several values gets them all in place of the first; an address that isn’t one stays as it is', () => {
    const changes = { set: new Map([['tag', ['x', 'y']]]), removed: [] };
    expect(applyChanges('https://a.example/?tag=a&n=1&tag=b', changes)).toBe('https://a.example/?tag=x&tag=y&n=1');
    expect(applyChanges('nonsense', changes)).toBe('nonsense');
  });
});
