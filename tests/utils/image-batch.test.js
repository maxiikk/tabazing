// utils/image-batch.js: the batch image tools' formats, new sizes and names.
import { describe, it, expect } from 'vitest';
import { formatOfType, outputFormat, resizedSize, renamed, siteOf } from '../../utils/image-batch.js';

describe('the format', () => {
  it('a chosen one, or each picture’s own when the browser writes it, else PNG', () => {
    expect(formatOfType('image/jpg')).toBe('jpeg');
    expect(formatOfType('image/gif')).toBe('');
    expect(outputFormat('webp', 'image/png', ['png'])).toBe('webp');
    expect(outputFormat('keep', 'image/jpeg', ['png', 'jpeg'])).toBe('jpeg');
    expect(outputFormat('keep', 'image/avif', ['png', 'jpeg', 'webp'])).toBe('png');
    expect(outputFormat('keep', 'image/gif', ['png', 'jpeg'])).toBe('png');
  });
});

describe('the new size', () => {
  it('fits within width × height, its shape kept, never larger unless asked', () => {
    expect(resizedSize(4000, 3000, { mode: 'fit', width: 1920, height: 1080 })).toEqual({ width: 1440, height: 1080 });
    expect(resizedSize(4000, 3000, { mode: 'fit', width: 1000 })).toEqual({ width: 1000, height: 750 });
    expect(resizedSize(800, 600, { mode: 'fit', width: 1920, height: 1080 })).toEqual({ width: 800, height: 600 });
    expect(resizedSize(800, 600, { mode: 'fit', width: 1920, height: 1080, upscale: true })).toEqual({ width: 1440, height: 1080 });
  });

  it('exact (one side given keeps the shape), or a percentage', () => {
    expect(resizedSize(4000, 3000, { mode: 'exact', width: 800, height: 800 })).toEqual({ width: 800, height: 800 });
    expect(resizedSize(4000, 3000, { mode: 'exact', width: 800 })).toEqual({ width: 800, height: 600 });
    expect(resizedSize(400, 300, { mode: 'exact', width: 800, height: 800 })).toEqual({ width: 400, height: 300 });
    expect(resizedSize(400, 300, { mode: 'exact', width: 800, height: 800, upscale: true })).toEqual({ width: 800, height: 800 });
    expect(resizedSize(4000, 3000, { mode: 'percent', percent: 25 })).toEqual({ width: 1000, height: 750 });
    expect(resizedSize(400, 300, { mode: 'percent', percent: 200 })).toEqual({ width: 400, height: 300 });
    expect(resizedSize(400, 300)).toEqual({ width: 400, height: 300 });
  });
});

describe('the new name', () => {
  const picture = { name: 'IMG_0042', index: 4, count: 12, date: new Date(2024, 0, 5, 12).getTime(), width: 800, height: 600, site: 'example.com' };

  it('fills each token: the old name, the place padded to the count, the date, the size and the site', () => {
    expect(renamed('{site}-{n}-{width}x{height}', picture)).toBe('example.com-05-800x600');
    expect(renamed('{name} {date}', picture)).toBe('IMG_0042 2024-01-05');
    expect(renamed('holiday {n}', { ...picture, index: 0, count: 3 })).toBe('holiday 1');
  });

  it('an empty token leaves no stray separators; nothing left gives the old name; unsafe characters go', () => {
    expect(renamed('{site}-{name}', { ...picture, site: '' })).toBe('IMG_0042');
    expect(renamed('{name}--{site}', { ...picture, site: '' })).toBe('IMG_0042');
    expect(renamed('', picture)).toBe('IMG_0042');
    expect(renamed('{site}', { ...picture, site: '' })).toBe('IMG_0042');
    expect(renamed('a/b:c {n}', picture)).toBe('a b c 05');
  });

  it('the site of an address, without www; none for a file', () => {
    expect(siteOf('https://www.example.com/a.jpg')).toBe('example.com');
    expect(siteOf('file:///C:/a.jpg')).toBe('');
    expect(siteOf('not an address')).toBe('');
  });
});
