// utils/responsive-devices.js: Responsive views' screen sizes: which are kept, their sizes turned, how small they are drawn,
// and what is typed in its address field.
import { describe, it, expect } from 'vitest';
import { KEY } from '../../utils/constants.js';
import { DEVICES, DEFAULT_VIEWS, VIEWS_MAX, SIZE_MIN, SIZE_MAX, cleanViews, viewSize, sizeText, scaleFor, pageAddress, getViews, saveViews } from '../../utils/responsive-devices.js';

describe('cleanViews', () => {
  it('nothing kept yet: a phone, a tablet and a laptop', () => {
    expect(cleanViews(undefined)).toEqual(DEFAULT_VIEWS);
    expect(DEFAULT_VIEWS.map((view) => view.device)).toEqual(['phone', 'tablet', 'laptop']);
  });

  it('the known devices and custom sizes (kept within SIZE_MIN and SIZE_MAX), at most VIEWS_MAX', () => {
    expect(cleanViews([{ device: 'tablet', rotated: true }, { device: 'toaster' }, { device: 'custom', width: 50, height: 99999.6 }, { device: 'custom', width: 'x' }, null])).toEqual([
      { device: 'tablet', rotated: true }, { device: 'custom', rotated: false, width: SIZE_MIN, height: SIZE_MAX },
    ]);
    expect(cleanViews([])).toEqual([]);
    expect(cleanViews(Array.from({ length: VIEWS_MAX + 3 }, () => ({ device: 'phone' }))).length).toBe(VIEWS_MAX);
  });

  it('kept in storage.local', async () => {
    expect(await getViews()).toEqual(DEFAULT_VIEWS);
    await saveViews([{ device: 'desktop', rotated: false }, { device: 'gone' }]);
    expect(chrome.storage.local._data.get(KEY.RESPONSIVE_DEVICES)).toEqual([{ device: 'desktop', rotated: false }]);
    expect(await getViews()).toEqual([{ device: 'desktop', rotated: false }]);
  });
});

describe('sizes', () => {
  it('a device’s size, swapped when it is turned; a custom one’s own', () => {
    const tablet = DEVICES.find((device) => device.id === 'tablet');
    expect(viewSize({ device: 'tablet', rotated: false })).toEqual({ width: tablet.width, height: tablet.height });
    expect(viewSize({ device: 'tablet', rotated: true })).toEqual({ width: tablet.height, height: tablet.width });
    expect(viewSize({ device: 'custom', rotated: false, width: 500, height: 700 })).toEqual({ width: 500, height: 700 });
    expect(sizeText({ width: 1280, height: 800 })).toBe('1280 × 800');
  });

  it('the devices go from the smallest to the widest', () => {
    const widths = DEVICES.map((device) => device.width);
    expect(widths).toEqual([...widths].sort((a, b) => a - b));
  });

  it('the scale: a zoom as given; fit makes the tallest fit the stage, never above 1 nor below 0.2', () => {
    const views = [{ device: 'phone', rotated: false }, { device: 'laptop', rotated: false }];
    const tallest = viewSize(views[0]).height;
    expect(scaleFor(views, '50', 900)).toBe(0.5);
    expect(scaleFor(views, 'fit', tallest / 2 + 44, 44)).toBeCloseTo(0.5);
    expect(scaleFor(views, 'fit', 99999)).toBe(1);
    expect(scaleFor(views, 'fit', 10)).toBe(0.2);
  });
});

describe('pageAddress', () => {
  it('a web page’s address; without its scheme, http on this computer and https elsewhere; nothing else', () => {
    expect(pageAddress('example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(pageAddress(' http://localhost:3000 ')).toBe('http://localhost:3000/');
    expect(pageAddress('localhost:3000/app')).toBe('http://localhost:3000/app');
    for (const text of ['', 'javascript:alert(1)', 'file:///C:/a.html', 'chrome://settings']) expect(pageAddress(text), text).toBe('');
  });
});
