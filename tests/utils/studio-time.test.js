// utils/studio-time.js: the Media studio’s time fields.
import { describe, it, expect } from 'vitest';
import { formatTime, parseTime } from '../../utils/studio-time.js';

describe('formatTime', () => {
  it('writes minutes, seconds and milliseconds', () => {
    expect(formatTime(0)).toBe('00:00.000');
    expect(formatTime(83.25)).toBe('01:23.250');
    expect(formatTime(59.9996)).toBe('01:00.000');
  });

  it('adds the hours past an hour, or when the longest time of the column has them', () => {
    expect(formatTime(3723.5)).toBe('1:02:03.500');
    expect(formatTime(5, 4000)).toBe('0:00:05.000');
  });

  it('writes nothing below zero', () => {
    expect(formatTime(-3)).toBe('00:00.000');
  });
});

describe('parseTime', () => {
  it('reads seconds, minutes and hours', () => {
    expect(parseTime('83')).toBe(83);
    expect(parseTime('83.5')).toBe(83.5);
    expect(parseTime('.5')).toBe(0.5);
    expect(parseTime('1:23')).toBe(83);
    expect(parseTime(' 01:23.250 ')).toBe(83.25);
    expect(parseTime('1:02:03.5')).toBe(3723.5);
  });

  it('takes a decimal comma', () => {
    expect(parseTime('1:02,5')).toBe(62.5);
  });

  it('refuses what is not a time', () => {
    for (const text of ['', 'abc', '1:60', '1:61:00', '-3', '1::2', null]) expect(parseTime(text)).toBeNull();
  });

  it('reads back what formatTime writes', () => {
    for (const seconds of [0, 1.001, 83.25, 3599.999, 3723.5]) expect(parseTime(formatTime(seconds))).toBeCloseTo(seconds, 3);
  });
});
