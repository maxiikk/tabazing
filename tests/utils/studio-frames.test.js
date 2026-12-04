// utils/studio-frames.js: the frame grabber's times, file names and contact sheet layout.
import { describe, it, expect } from 'vitest';
import { everyTimes, frameFileName, contactSheetLayout, FRAMES_MAX } from '../../utils/studio-frames.js';

describe('every N seconds', () => {
  it('from the start up to (not including) the end; a cut shorter than N still gives its first frame', () => {
    expect(everyTimes(0, 10, 3)).toEqual([0, 3, 6, 9]);
    expect(everyTimes(2, 8, 2)).toEqual([2, 4, 6]);
    expect(everyTimes(5, 5.5, 2)).toEqual([5]);
    expect(everyTimes(0, 1, 0.1)).toHaveLength(10);
    expect(everyTimes(0, 10, 0)).toEqual([]);
  });

  it('at most FRAMES_MAX', () => {
    expect(everyTimes(0, 1e6, 1)).toHaveLength(FRAMES_MAX);
  });

  it('names each frame by its time, without a colon', () => {
    expect(frameFileName('Clip', 3723.5, 'png')).toBe('Clip 1-02-03.500.png');
    expect(frameFileName('Clip', 0, 'jpg')).toBe('Clip 0-00-00.000.jpg');
  });
});

describe('the contact sheet', () => {
  const layout = contactSheetLayout({ columns: 4, rows: 3, width: 1600, start: 0, end: 120, pictureWidth: 1920, pictureHeight: 1080 });

  it('a grid of columns × rows pictures of the video’s shape, below a title band, inside the width', () => {
    expect(layout.cells).toHaveLength(12);
    for (const cell of layout.cells) {
      expect(cell.x).toBeGreaterThanOrEqual(layout.padding);
      expect(cell.x + cell.width).toBeLessThanOrEqual(layout.width - layout.padding);
      expect(cell.y).toBeGreaterThanOrEqual(layout.padding + layout.header);
      expect(cell.y + cell.height).toBeLessThanOrEqual(layout.height - layout.padding);
      expect(cell.width / cell.height).toBeCloseTo(16 / 9, 1);
    }
    const [first, second, , , fifth] = layout.cells;
    expect(second.x).toBe(first.x + first.width + layout.gap);
    expect(second.y).toBe(first.y);
    expect(fifth.x).toBe(first.x);
    expect(fifth.y).toBe(first.y + first.height + layout.gap);
    expect(layout.cells[11].y + layout.cells[11].height).toBe(layout.height - layout.padding);
  });

  it('each picture is taken in the middle of its equal stretch of the cut', () => {
    expect(layout.cells.map((cell) => cell.time)).toEqual([5, 15, 25, 35, 45, 55, 65, 75, 85, 95, 105, 115]);
    const cut = contactSheetLayout({ columns: 2, rows: 1, width: 800, start: 10, end: 20, pictureWidth: 640, pictureHeight: 480 });
    expect(cut.cells.map((cell) => cell.time)).toEqual([12.5, 17.5]);
  });

  it('a portrait video makes tall cells', () => {
    const portrait = contactSheetLayout({ columns: 3, rows: 2, width: 900, start: 0, end: 60, pictureWidth: 1080, pictureHeight: 1920 });
    expect(portrait.cells[0].height).toBeGreaterThan(portrait.cells[0].width);
  });
});
