import { describe, it, expect } from 'vitest';
import { wantsToast, groupToastEvents } from '../../utils/download-notify.js';

describe('which moments are said', () => {
  const on = { downloadToast: true, downloadToastEvents: ['finished', 'failed'], downloadToastScope: 'all' };

  it('only when Settings turn the notes on, for the moments chosen', () => {
    expect(wantsToast(on, { kind: 'finished' })).toBe(true);
    expect(wantsToast(on, { kind: 'started' })).toBe(false);
    expect(wantsToast({ ...on, downloadToast: false }, { kind: 'finished' })).toBe(false);
    expect(wantsToast(on, { kind: 'cancelled' })).toBe(false);
  });

  it('“Only the extension’s own” leaves the rest unsaid', () => {
    const own = { ...on, downloadToastScope: 'own' };
    expect(wantsToast(own, { kind: 'finished', own: false })).toBe(false);
    expect(wantsToast(own, { kind: 'finished', own: true })).toBe(true);
  });
});

describe('a burst of moments', () => {
  it('one note per kind, in order, counting each download once', () => {
    const groups = groupToastEvents([
      { kind: 'finished', id: '1', name: 'a.zip' }, { kind: 'failed', id: '2', name: 'b.zip' }, { kind: 'finished', id: '3', name: 'c.zip' },
      { kind: 'finished', id: '3', name: 'c.zip' },
    ]);
    expect(groups.map(({ kind, count, ids }) => ({ kind, count, ids }))).toEqual([{ kind: 'finished', count: 2, ids: ['1', '3'] }, { kind: 'failed', count: 1, ids: ['2'] }]);
    expect(groups[0].last.name).toBe('c.zip');
  });

  it('one that started and ended in it only ends; one interrupted and resumed in it only resumed', () => {
    const groups = groupToastEvents([
      { kind: 'started', id: '1' }, { kind: 'finished', id: '1' }, { kind: 'started', id: '2' },
      { kind: 'interrupted', id: '3' }, { kind: 'resumed', id: '3' }, { kind: 'bogus', id: '4' },
    ]);
    expect(groups.map(({ kind, ids }) => [kind, ids])).toEqual([['started', ['2']], ['finished', ['1']], ['resumed', ['3']]]);
  });
});
