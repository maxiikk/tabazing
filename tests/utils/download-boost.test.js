import { describe, it, expect } from 'vitest';
import {
  dispositionName, readProbe, sameFile, planSegments, stealSegment, cleanSegments, bytesDone, allDone, nextConnectionCount, backoffDelay,
} from '../../utils/download-boost.js';

const headers = (values) => ({ get: (name) => values[name.toLowerCase()] ?? null });
const MEGABYTE = 1024 * 1024;

describe('what the server says about the file', () => {
  it('a part asked for: its size, ranges, a strong ETag only, its name and type', () => {
    expect(readProbe(206, headers({ 'content-range': 'bytes 0-0/5000000', etag: '"abc"', 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT', 'content-disposition': 'attachment; filename="report.pdf"', 'content-type': 'application/pdf; charset=binary' })))
      .toEqual({ size: 5000000, ranges: true, etag: '"abc"', lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT', name: 'report.pdf', mime: 'application/pdf' });
    expect(readProbe(206, headers({ 'content-range': 'bytes 0-0/10', etag: 'W/"weak"' })).etag).toBe('');
  });

  it('the whole file instead: ranges only when it says it serves them; no size, no ranges', () => {
    expect(readProbe(200, headers({ 'content-length': '900', 'accept-ranges': 'bytes' }))).toMatchObject({ size: 900, ranges: true });
    expect(readProbe(200, headers({ 'content-length': '900' }))).toMatchObject({ size: 900, ranges: false });
    expect(readProbe(200, headers({ 'accept-ranges': 'bytes' }))).toMatchObject({ size: 0, ranges: false });
  });

  it('reads both kinds of Content-Disposition name', () => {
    expect(dispositionName("attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf")).toBe('résumé.pdf');
    expect(dispositionName('attachment; filename=plain.zip')).toBe('plain.zip');
    expect(dispositionName('inline')).toBe('');
  });

  it('a saved job is the same file while size, ETag and date agree where known', () => {
    const saved = { size: 10, etag: '"a"', lastModified: '' };
    expect(sameFile(saved, { size: 10, etag: '"a"', lastModified: 'x' })).toBe(true);
    expect(sameFile(saved, { size: 10, etag: '', lastModified: '' })).toBe(true);
    expect(sameFile(saved, { size: 10, etag: '"b"' })).toBe(false);
    expect(sameFile(saved, { size: 11, etag: '"a"' })).toBe(false);
  });
});

describe('the file in parts', () => {
  it('cut into the parts asked, fewer when they would be too small, covering every byte once', () => {
    const segments = planSegments(10 * MEGABYTE + 3, 4);
    expect(segments).toHaveLength(4);
    expect(segments[0].start).toBe(0);
    expect(segments.at(-1).end).toBe(10 * MEGABYTE + 3);
    segments.slice(1).forEach((segment, index) => expect(segment.start).toBe(segments[index].end));
    expect(planSegments(3 * MEGABYTE, 8)).toHaveLength(3);
    expect(planSegments(1000, 8)).toEqual([{ start: 0, end: 1000, position: 0 }]);
    expect(planSegments(0, 4)).toEqual([]);
  });

  it('a free connection takes the second half of what the busiest part has left', () => {
    const segments = [{ start: 0, end: 8 * MEGABYTE, position: 2 * MEGABYTE }, { start: 8 * MEGABYTE, end: 10 * MEGABYTE, position: 8 * MEGABYTE }];
    const { donor, segment } = stealSegment(segments, new Set(segments));
    expect(donor).toBe(segments[0]);
    expect(donor.end).toBe(5 * MEGABYTE);
    expect(segment).toEqual({ start: 5 * MEGABYTE, end: 8 * MEGABYTE, position: 5 * MEGABYTE });
    expect(segments.map((part) => part.start)).toEqual([0, 5 * MEGABYTE, 8 * MEGABYTE]);
    expect(cleanSegments(segments, 10 * MEGABYTE)).not.toBeNull();
  });

  it('nothing is taken from a part too small to share, nor from one no connection reads', () => {
    const small = [{ start: 0, end: MEGABYTE, position: 0 }];
    expect(stealSegment(small, new Set(small))).toBeNull();
    const idle = [{ start: 0, end: 10 * MEGABYTE, position: 0 }];
    expect(stealSegment(idle, new Set())).toBeNull();
  });

  it('saved parts are taken back only when they still cover the file exactly', () => {
    const saved = [{ start: 50, end: 100, position: 70 }, { start: 0, end: 50, position: 50 }];
    expect(cleanSegments(saved, 100)).toEqual([{ start: 0, end: 50, position: 50 }, { start: 50, end: 100, position: 70 }]);
    expect(bytesDone(cleanSegments(saved, 100))).toBe(70);
    expect(cleanSegments(saved, 120)).toBeNull(); // (the file has changed size)
    expect(cleanSegments([{ start: 0, end: 60, position: 0 }, { start: 50, end: 100, position: 50 }], 100)).toBeNull();
    expect(cleanSegments([{ start: 0, end: 100, position: 101 }], 100)).toBeNull();
    expect(allDone([{ start: 0, end: 10, position: 10 }])).toBe(true);
    expect(allDone([])).toBe(false);
  });
});

describe('how many connections', () => {
  it('grows by half while the speed grows by a tenth, then settles; never past the most allowed', () => {
    expect(nextConnectionCount({ current: 4, max: 16, speed: 100, previousSpeed: 0 })).toEqual({ count: 6, settled: false });
    expect(nextConnectionCount({ current: 6, max: 16, speed: 120, previousSpeed: 100 })).toEqual({ count: 9, settled: false });
    expect(nextConnectionCount({ current: 9, max: 16, speed: 125, previousSpeed: 120 })).toEqual({ count: 9, settled: true });
    expect(nextConnectionCount({ current: 6, max: 8, speed: 500, previousSpeed: 100 })).toEqual({ count: 8, settled: false });
    expect(nextConnectionCount({ current: 8, max: 8, speed: 500, previousSpeed: 100 })).toEqual({ count: 8, settled: true });
  });
});

describe('the wait before trying again', () => {
  it('doubles each time up to its most, a quarter shorter or longer at random', () => {
    const middle = () => 0.5;
    expect([1, 2, 3, 4].map((attempt) => backoffDelay(attempt, { base: 1000, random: middle }))).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffDelay(30, { base: 1000, max: 60000, random: middle })).toBe(60000);
    expect(backoffDelay(1, { base: 1000, random: () => 0 })).toBe(750);
    expect(backoffDelay(1, { base: 1000, random: () => 0.9999999 })).toBe(1250);
  });
});
