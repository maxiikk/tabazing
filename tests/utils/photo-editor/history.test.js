import { describe, it, expect } from 'vitest';
import { createHistory, historyBudget } from '../../../utils/photo-editor/history.js';

const MEGABYTE = 1024 * 1024;

describe('history', () => {
  it('goes back and forth, naming the step Undo and Redo would take', () => {
    const history = createHistory();
    history.reset('Open', 'opened');
    history.push('Crop', 'cropped');
    history.push('Rotate', 'rotated');
    expect([history.undoLabel(), history.redoLabel()]).toEqual(['Rotate', null]);
    expect(history.undo()).toBe('cropped');
    expect([history.undoLabel(), history.redoLabel(), history.canUndo, history.canRedo]).toEqual(['Crop', 'Rotate', true, true]);
    expect(history.undo()).toBe('opened');
    expect(history.undo()).toBe('opened');
    expect(history.canUndo).toBe(false);
    expect(history.redo()).toBe('cropped');
    expect(history.jumpTo(2)).toBe('rotated');
    expect(history.jumpTo(9)).toBe('rotated');
    expect(history.first).toBe('opened');
  });
  it('forgets the undone steps when a new one is made', () => {
    const history = createHistory();
    history.reset('Open', 0);
    history.push('A', 1);
    history.push('B', 2);
    history.undo();
    history.push('C', 3);
    expect(history.list().map((step) => step.label)).toEqual(['Open', 'A', 'C']);
    expect(history.canRedo).toBe(false);
  });
  it('keeps at most so many steps, dropping the oldest but never the picture as it was opened', () => {
    const history = createHistory({ countLimit: 4 });
    history.reset('Open', 0);
    for (let step = 1; step <= 6; step++) history.push(`Step ${step}`, step);
    expect(history.list().map((step) => step.label)).toEqual(['Open', 'Step 4', 'Step 5', 'Step 6']);
    expect([history.index, history.current, history.first]).toEqual([3, 6, 0]);
  });
  it('drops the oldest steps when their pictures pass the memory allowed', () => {
    const history = createHistory({ byteLimit: 10 * MEGABYTE });
    history.reset('Open', 'opened', 4 * MEGABYTE);
    history.push('A', 'a', 3 * MEGABYTE);
    history.push('B', 'b', 3 * MEGABYTE);
    expect(history.bytes).toBe(10 * MEGABYTE);
    history.push('C', 'c', 2 * MEGABYTE);
    expect(history.list().map((step) => step.label)).toEqual(['Open', 'B', 'C']);
    expect(history.bytes).toBe(9 * MEGABYTE);
    history.push('Huge', 'huge', 50 * MEGABYTE);
    expect(history.list().map((step) => step.label)).toEqual(['Open', 'Huge']);
    expect(history.undo()).toBe('opened');
  });
  it('allows about a quarter of the device’s memory, within limits', () => {
    expect(historyBudget(2)).toBe(512 * MEGABYTE);
    expect(historyBudget(0.5)).toBe(128 * MEGABYTE);
    expect(historyBudget(32)).toBe(768 * MEGABYTE);
    expect(historyBudget(undefined)).toBe(historyBudget(4));
  });
});
