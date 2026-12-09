import { describe, it, expect } from 'vitest';
import { expandPattern, patternPreview, patternCount, parsePattern, PATTERN_LIMITS } from '../../utils/url-pattern.js';

describe('url patterns', () => {
  it('expands a zero-padded number range', () => {
    const { urls, total, capped, error } = expandPattern('https://site.test/img[001-120].jpg');
    expect(error).toBe('');
    expect(total).toBe(120);
    expect(capped).toBe(false);
    expect(urls[0]).toBe('https://site.test/img001.jpg');
    expect(urls[9]).toBe('https://site.test/img010.jpg');
    expect(urls[119]).toBe('https://site.test/img120.jpg');
  });

  it('leaves numbers unpadded when the range is written without zeros', () => {
    expect(expandPattern('https://a.test/[8-11].png').urls).toEqual(['https://a.test/8.png', 'https://a.test/9.png', 'https://a.test/10.png', 'https://a.test/11.png']);
  });

  it('takes a step, and counts down when written backwards', () => {
    expect(expandPattern('https://a.test/[0-20:5]').urls).toEqual(['https://a.test/0', 'https://a.test/5', 'https://a.test/10', 'https://a.test/15', 'https://a.test/20']);
    expect(expandPattern('https://a.test/[3-1]').urls).toEqual(['https://a.test/3', 'https://a.test/2', 'https://a.test/1']);
    expect(expandPattern('https://a.test/[0-7:5]').urls).toEqual(['https://a.test/0', 'https://a.test/5']);
  });

  it('expands letter ranges and lists', () => {
    expect(expandPattern('https://a.test/[a-c].jpg').urls).toEqual(['https://a.test/a.jpg', 'https://a.test/b.jpg', 'https://a.test/c.jpg']);
    expect(expandPattern('https://a.test/[X-Z]').urls).toEqual(['https://a.test/X', 'https://a.test/Y', 'https://a.test/Z']);
    expect(expandPattern('https://a.test/{cat,dog, owl}.jpg').urls).toEqual(['https://a.test/cat.jpg', 'https://a.test/dog.jpg', 'https://a.test/owl.jpg']);
  });

  it('multiplies several ranges, the last changing fastest', () => {
    const { urls, total } = expandPattern('https://a.test/{s,m}/[1-2]-[a-b].jpg');
    expect(total).toBe(8);
    expect(urls).toEqual([
      'https://a.test/s/1-a.jpg', 'https://a.test/s/1-b.jpg', 'https://a.test/s/2-a.jpg', 'https://a.test/s/2-b.jpg',
      'https://a.test/m/1-a.jpg', 'https://a.test/m/1-b.jpg', 'https://a.test/m/2-a.jpg', 'https://a.test/m/2-b.jpg',
    ]);
  });

  it('caps the product and says so', () => {
    const { urls, total, capped } = expandPattern('https://a.test/[1-100]/[1-100].jpg');
    expect(total).toBe(10000);
    expect(capped).toBe(true);
    expect(urls).toHaveLength(PATTERN_LIMITS.MAX_URLS);
    expect(expandPattern('https://a.test/[1-10]', { max: 3 })).toMatchObject({ urls: ['https://a.test/1', 'https://a.test/2', 'https://a.test/3'], capped: true });
  });

  it('counts huge patterns without writing them out', () => {
    expect(patternCount('https://a.test/[1-1000000]/[1-1000].jpg')).toBe(1e9);
    const preview = patternPreview('https://a.test/[1-1000000]/[1-1000].jpg');
    expect(preview).toMatchObject({ total: 1e9, capped: true });
    expect(preview.last[2]).toBe('https://a.test/5/1000.jpg'); // (the last of the 5000 used)
  });

  it('previews the first and last few', () => {
    expect(patternPreview('https://a.test/[01-10].jpg')).toEqual({
      total: 10, capped: false, error: '',
      first: ['https://a.test/01.jpg', 'https://a.test/02.jpg', 'https://a.test/03.jpg'],
      last: ['https://a.test/08.jpg', 'https://a.test/09.jpg', 'https://a.test/10.jpg'],
    });
    expect(patternPreview('https://a.test/[1-4]')).toMatchObject({ first: ['https://a.test/1', 'https://a.test/2', 'https://a.test/3'], last: ['https://a.test/4'] });
  });

  it('says what is wrong with a pattern', () => {
    expect(expandPattern('').error).toBe('empty');
    expect(expandPattern('https://a.test/plain.jpg').error).toBe('no-range');
    expect(expandPattern('ftp://a.test/[1-2]').error).toBe('url');
    expect(expandPattern('img[1-3].jpg').error).toBe('url');
    expect(expandPattern(`https://a.test/${'[1-2]'.repeat(PATTERN_LIMITS.MAX_PARTS + 1)}`).error).toBe('parts');
    expect(patternCount('nope')).toBe(0);
  });

  it('keeps brackets that are not ranges', () => {
    expect(expandPattern('http://[::1]/x[1-2]').urls).toEqual(['http://[::1]/x1', 'http://[::1]/x2']);
    expect(parsePattern('https://a.test/{one}/[1-2]').parts[0]).toBe('https://a.test/{one}/');
  });
});
