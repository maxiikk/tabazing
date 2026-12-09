import { describe, it, expect, afterEach, vi } from 'vitest';

const { makeDraggable, grip, clampPlace, positionOf, placeOf, cleanPosition, STORAGE_KEY } = globalThis.__tabazingDraggable;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const AREA = { width: 1000, height: 800 };
const SIZE = { width: 200, height: 100 };

// A box that knows its own place (jsdom lays nothing out): its inline left / top, else where it starts.
function floatingBox(start = { left: 100, top: 50 }, dir = 'ltr') {
  const box = document.createElement('div');
  box.dataset.testid = 'box';
  box.dir = dir;
  const header = document.createElement('div');
  header.dataset.testid = 'box-header';
  const close = document.createElement('button');
  close.dataset.testid = 'box-close';
  const handle = grip('box-grip', { label: 'Move', tip: 'Drag to move' });
  header.append(handle, close);
  box.append(header);
  box.getBoundingClientRect = () => {
    const left = box.style.left ? parseFloat(box.style.left) : start.left, top = box.style.top ? parseFloat(box.style.top) : start.top;
    return { left, top, right: left + SIZE.width, bottom: top + SIZE.height, width: SIZE.width, height: SIZE.height, x: left, y: top };
  };
  document.body.append(box);
  return { box, header, close, handle };
}
const pointer = (target, type, x, y, init = {}) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, ...init });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType || 'mouse' });
  Object.defineProperty(event, 'isPrimary', { value: true });
  target.dispatchEvent(event);
  return event;
};
const key = (target, name, init = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const kept = async () => (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY];

afterEach(() => { document.body.replaceChildren(); });

describe('the arithmetic', () => {
  it('keeps a box inside the window', () => {
    expect(clampPlace({ left: -40, top: -5 }, SIZE, AREA)).toEqual({ left: 0, top: 0 });
    expect(clampPlace({ left: 950, top: 790 }, SIZE, AREA)).toEqual({ left: 800, top: 700 });
    expect(clampPlace({ left: 300.4, top: 200.6 }, SIZE, AREA)).toEqual({ left: 300, top: 201 });
    expect(clampPlace({ left: 50, top: 50 }, { width: 1200, height: 900 }, AREA)).toEqual({ left: 0, top: 0 }); // (bigger than the window)
  });
  it('keeps the distance from the nearest sides', () => {
    expect(positionOf({ left: 20, top: 30 }, SIZE, AREA)).toEqual({ x: 20, edgeX: 'start', y: 30, edgeY: 'top' });
    expect(positionOf({ left: 760, top: 680 }, SIZE, AREA)).toEqual({ x: 40, edgeX: 'end', y: 20, edgeY: 'bottom' });
  });
  it('says start and end the other way round right to left', () => {
    expect(positionOf({ left: 760, top: 30 }, SIZE, AREA, true)).toEqual({ x: 40, edgeX: 'start', y: 30, edgeY: 'top' });
    expect(placeOf({ x: 40, edgeX: 'start', y: 30, edgeY: 'top' }, SIZE, AREA, true)).toEqual({ left: 760, top: 30 });
    expect(placeOf({ x: 40, edgeX: 'start', y: 30, edgeY: 'top' }, SIZE, AREA, false)).toEqual({ left: 40, top: 30 });
  });
  it('puts a box back at the same distance from its sides in a window of another size', () => {
    const position = positionOf({ left: 760, top: 680 }, SIZE, AREA);
    expect(placeOf(position, SIZE, { width: 1400, height: 1000 })).toEqual({ left: 1160, top: 880 });
    expect(placeOf(position, SIZE, { width: 150, height: 90 })).toEqual({ left: 0, top: 0 });
  });
  it('reads back only a position that makes sense', () => {
    expect(cleanPosition({ x: 12.4, y: -3, edgeX: 'end', edgeY: 'sideways' })).toEqual({ x: 12, y: 0, edgeX: 'end', edgeY: 'top' });
    expect(cleanPosition({ x: 'a', y: 1 })).toBe(null);
    expect(cleanPosition(null)).toBe(null);
  });
});

describe('the grip', () => {
  it('is a button named Move, with how it moves as its tooltip', () => {
    const button = grip('my-grip', { label: 'Move', tip: 'Drag, or use the arrow keys' });
    expect(button.dataset.testid).toBe('my-grip');
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Move');
    expect(button.title).toBe('Drag, or use the arrow keys');
    expect(button.getAttribute('aria-description')).toBe('Drag, or use the arrow keys');
  });
});

describe('makeDraggable', () => {
  it('moves the box with the pointer, by its header, and keeps where it was put', async () => {
    const { box, header } = floatingBox();
    const moved = vi.fn();
    const drag = makeDraggable(box, { handle: header, kind: 'test-box', onMove: moved });
    await drag.ready;
    pointer(header, 'pointerdown', 110, 60);
    pointer(header, 'pointermove', 111, 61); // (under the threshold: not a drag yet)
    expect(box.style.left).toBe('');
    pointer(header, 'pointermove', 210, 160);
    expect(box.classList.contains('ui-dragging')).toBe(true);
    expect(box.style.left).toBe('200px');
    expect(box.style.top).toBe('150px');
    expect(box.style.getPropertyValue('position')).toBe('fixed');
    expect(box.style.getPropertyValue('transform')).toBe('none');
    pointer(header, 'pointerup', 210, 160);
    expect(box.classList.contains('ui-dragging')).toBe(false);
    await settle();
    expect(moved).toHaveBeenLastCalledWith({ x: 200, edgeX: 'start', y: 150, edgeY: 'top' });
    expect((await kept())['test-box']).toEqual({ x: 200, edgeX: 'start', y: 150, edgeY: 'top' });
  });
  it('keeps the box inside the window while it is dragged', () => {
    const { box, header } = floatingBox();
    makeDraggable(box, { handle: header });
    pointer(header, 'pointerdown', 110, 60);
    pointer(header, 'pointermove', -500, -500);
    expect(box.style.left).toBe('0px');
    expect(box.style.top).toBe('0px');
    pointer(header, 'pointermove', 5000, 5000);
    expect(box.style.left).toBe(window.innerWidth - SIZE.width + 'px');
    expect(box.style.top).toBe(window.innerHeight - SIZE.height + 'px');
  });
  it('leaves the header’s buttons to be clicked', () => {
    const { box, header, close } = floatingBox();
    const clicked = vi.fn();
    close.addEventListener('click', clicked);
    makeDraggable(box, { handle: header });
    const down = pointer(close, 'pointerdown', 110, 60);
    expect(down.defaultPrevented).toBe(false);
    pointer(header, 'pointermove', 300, 300);
    expect(box.style.left).toBe('');
    close.click();
    expect(clicked).toHaveBeenCalledTimes(1);
  });
  it('takes no text selection and swallows the click that ends a drag', async () => {
    const { box, handle } = floatingBox();
    const clicked = vi.fn();
    handle.addEventListener('click', clicked);
    makeDraggable(box, { grip: handle });
    expect(pointer(handle, 'pointerdown', 110, 60).defaultPrevented).toBe(true);
    pointer(handle, 'pointermove', 150, 90);
    pointer(handle, 'pointerup', 150, 90);
    handle.click();
    expect(clicked).not.toHaveBeenCalled();
  });
  it('moves with the arrow keys on the grip (Shift: further), and Home puts it back', async () => {
    const { box, handle } = floatingBox();
    box.style.left = '';
    const drag = makeDraggable(box, { grip: handle, kind: 'keys-box' });
    await drag.ready;
    expect(key(handle, 'ArrowRight').defaultPrevented).toBe(true);
    expect(box.style.left).toBe('110px');
    key(handle, 'ArrowDown', { shiftKey: true });
    expect(box.style.top).toBe('100px');
    key(handle, 'ArrowLeft');
    key(handle, 'ArrowUp');
    expect([box.style.left, box.style.top]).toEqual(['100px', '90px']);
    await settle();
    expect((await kept())['keys-box']).toEqual({ x: 100, edgeX: 'start', y: 90, edgeY: 'top' });
    key(handle, 'Home');
    expect(box.style.left).toBe('');
    expect(box.style.getPropertyValue('position')).toBe('');
    expect(drag.position).toBe(null);
    await settle();
    expect((await kept())['keys-box']).toBeUndefined();
  });
  it('puts back the box’s own inline style when it is reset with a double-click', async () => {
    const { box, handle } = floatingBox();
    box.style.setProperty('transform', 'translateX(-50%)');
    makeDraggable(box, { grip: handle });
    key(handle, 'ArrowRight');
    expect(box.style.getPropertyValue('transform')).toBe('none');
    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(box.style.getPropertyValue('transform')).toBe('translateX(-50%)');
    expect(box.style.left).toBe('');
  });
  it('opens where that kind was put last time', async () => {
    await chrome.storage.local.set({ [STORAGE_KEY]: { 'kept-box': { x: 40, edgeX: 'end', y: 20, edgeY: 'bottom' } } });
    const { box, header } = floatingBox();
    const drag = makeDraggable(box, { handle: header, kind: 'kept-box' });
    await drag.ready;
    expect(box.style.left).toBe(window.innerWidth - SIZE.width - 40 + 'px');
    expect(box.style.top).toBe(window.innerHeight - SIZE.height - 20 + 'px');
  });
  it('right to left, keeps the distance from the start side (the right)', async () => {
    const { box, handle } = floatingBox({ left: 700, top: 50 }, 'rtl');
    const drag = makeDraggable(box, { grip: handle, kind: 'rtl-box' });
    await drag.ready;
    key(handle, 'ArrowLeft');
    await settle();
    expect(drag.position).toEqual({ x: window.innerWidth - 690 - SIZE.width, edgeX: 'start', y: 50, edgeY: 'top' });
  });
  it('stays inside the window when the window gets smaller', () => {
    const { box, handle } = floatingBox({ left: 700, top: 500 });
    makeDraggable(box, { grip: handle });
    key(handle, 'ArrowRight');
    const width = window.innerWidth, height = window.innerHeight;
    const fromEnd = width - 710 - SIZE.width, fromBottom = height - 500 - SIZE.height;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 });
      window.dispatchEvent(new Event('resize'));
      expect(box.style.left).toBe(Math.max(0, 500 - fromEnd - SIZE.width) + 'px'); // (as far from the end side as it was)
      expect(box.style.top).toBe(Math.max(0, 400 - fromBottom - SIZE.height) + 'px');
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 150 });
      window.dispatchEvent(new Event('resize'));
      expect(box.style.left).toBe('0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
  });
  it('lets go of everything when destroyed', () => {
    const { box, handle } = floatingBox();
    const drag = makeDraggable(box, { grip: handle });
    drag.destroy();
    key(handle, 'ArrowRight');
    expect(box.style.left).toBe('');
  });
});
