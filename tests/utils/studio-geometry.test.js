// utils/studio-geometry.js: the Media studio’s crop box, output size, rotation and flips.
import { describe, it, expect } from 'vitest';
import {
  rotatedSize, fitCrop, clampCrop, moveCrop, resizeCrop, snapToCentre, evenCrop, isWholeFrame, outputSize, lockedSide, orientation,
} from '../../utils/studio-geometry.js';

describe('the crop box', () => {
  it('fits the largest box of a ratio in the middle', () => {
    expect(fitCrop(1920, 1080, 1)).toEqual({ left: 420, top: 0, width: 1080, height: 1080 });
    expect(fitCrop(1920, 1080, 9 / 16)).toEqual({ left: (1920 - 607.5) / 2, top: 0, width: 607.5, height: 1080 });
    expect(fitCrop(1080, 1920, 16 / 9)).toEqual({ left: 0, top: (1920 - 607.5) / 2, width: 1080, height: 607.5 });
    expect(fitCrop(640, 360, 0)).toEqual({ left: 0, top: 0, width: 640, height: 360 });
  });

  it('stays in the frame when moved', () => {
    const box = { left: 100, top: 100, width: 200, height: 100 };
    expect(moveCrop(box, 10, -5, 640, 360)).toEqual({ left: 110, top: 95, width: 200, height: 100 });
    expect(moveCrop(box, 1000, -1000, 640, 360)).toEqual({ left: 440, top: 0, width: 200, height: 100 });
  });

  it('is never smaller than 16 pixels nor larger than the frame', () => {
    expect(clampCrop({ left: -5, top: 0, width: 4, height: 900 }, 640, 360)).toEqual({ left: 0, top: 0, width: 16, height: 360 });
  });

  it('moves the sides of the handle dragged, the opposite ones staying', () => {
    const box = { left: 100, top: 100, width: 200, height: 100 };
    expect(resizeCrop(box, 'se', 50, 20, 640, 360)).toEqual({ left: 100, top: 100, width: 250, height: 120 });
    expect(resizeCrop(box, 'nw', -50, -20, 640, 360)).toEqual({ left: 50, top: 80, width: 250, height: 120 });
    expect(resizeCrop(box, 'w', 500, 0, 640, 360)).toEqual({ left: 284, top: 100, width: 16, height: 100 });
  });

  it('keeps its ratio, a side’s handle growing it around the middle and never out of the frame', () => {
    const box = { left: 200, top: 100, width: 100, height: 100 };
    const wider = resizeCrop(box, 'e', 40, 0, 640, 360, 1);
    expect(wider).toEqual({ left: 200, top: 80, width: 140, height: 140 });
    const corner = resizeCrop(box, 'se', 400, 10, 640, 360, 1);
    expect(corner.width).toBeCloseTo(corner.height);
    expect(corner.top + corner.height).toBeLessThanOrEqual(360);
    expect(corner.left).toBe(200);
  });

  it('snaps its middle to the frame’s', () => {
    const snapped = snapToCentre({ left: 216, top: 0, width: 200, height: 100 }, 640, 360, 8);
    expect(snapped).toEqual({ box: { left: 220, top: 0, width: 200, height: 100 }, x: true, y: false });
    expect(snapToCentre({ left: 300, top: 130, width: 200, height: 100 }, 640, 360, 8)).toMatchObject({ x: false, y: true });
  });

  it('is written in even pixels inside the frame', () => {
    expect(evenCrop({ left: 3.4, top: 1, width: 607.5, height: 1077 }, 1920, 1080)).toEqual({ left: 4, top: 2, width: 608, height: 1078 });
    expect(evenCrop({ left: 0, top: 0, width: 641, height: 361 }, 641, 361)).toEqual({ left: 0, top: 0, width: 640, height: 360 });
  });

  it('knows the whole frame', () => {
    expect(isWholeFrame(null, 640, 360)).toBe(true);
    expect(isWholeFrame({ left: 0, top: 0, width: 639.6, height: 360 }, 640, 360)).toBe(true);
    expect(isWholeFrame({ left: 10, top: 0, width: 600, height: 360 }, 640, 360)).toBe(false);
  });
});

describe('the output size', () => {
  it('brings the short side to a height, never larger, in even pixels', () => {
    expect(outputSize(1920, 1080, '720')).toEqual({ width: 1280, height: 720 });
    expect(outputSize(1080, 1920, '720')).toEqual({ width: 720, height: 1280 });
    expect(outputSize(1280, 720, '1080')).toEqual({ width: 1280, height: 720 });
    expect(outputSize(607, 1079, 'original')).toEqual({ width: 608, height: 1080 });
  });

  it('takes a custom size, a missing side following the ratio', () => {
    expect(outputSize(1920, 1080, 'custom', { width: 1000, height: 500 })).toEqual({ width: 1000, height: 500 });
    expect(outputSize(1920, 1080, 'custom', { width: 1000 })).toEqual({ width: 1000, height: 562 });
    expect(outputSize(1920, 1080, 'custom', { height: 360 })).toEqual({ width: 640, height: 360 });
  });

  it('locks the other side to the ratio', () => {
    expect(lockedSide('width', 1280, 16 / 9)).toBe(720);
    expect(lockedSide('height', 720, 16 / 9)).toBe(1280);
  });
});

describe('turning and flipping', () => {
  it('swaps the sides of a quarter turn', () => {
    expect(rotatedSize(1920, 1080, 90)).toEqual({ width: 1080, height: 1920 });
    expect(rotatedSize(1920, 1080, 180)).toEqual({ width: 1920, height: 1080 });
  });

  it('gives Mediabunny a turn and a horizontal flip', () => {
    expect(orientation({ rotate: 90 })).toEqual({ rotate: 90, flip: false });
    expect(orientation({ flipHorizontal: true })).toEqual({ rotate: 0, flip: true });
    expect(orientation({ rotate: 270, flipVertical: true })).toEqual({ rotate: 90, flip: true });
    expect(orientation({ rotate: 90, flipHorizontal: true, flipVertical: true })).toEqual({ rotate: 270, flip: false });
  });
});
