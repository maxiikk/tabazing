// The Media studio's picture geometry (studio.js, utils/convert.js): the crop box (aspect presets, moved and resized by
// its handles or the keyboard, kept in the frame, snapped to the centre), the output size, and rotation and flips as
// Mediabunny takes them. Every box is { left, top, width, height } in the source's pixels, after its rotation and flips.

/** The aspect presets: 0 is free. */
export const ASPECT_PRESETS = Object.freeze([
  { id: 'free', ratio: 0 },
  { id: '16:9', ratio: 16 / 9 },
  { id: '9:16', ratio: 9 / 16 },
  { id: '1:1', ratio: 1 },
  { id: '4:5', ratio: 4 / 5 },
  { id: '4:3', ratio: 4 / 3 },
]);
/** The output sizes: the picture's own, a height (the short side), or one typed in. */
export const OUTPUT_SIZES = Object.freeze(['original', '1080', '720', '480', 'custom']);
/** The handles of the crop box, by the sides they move. */
export const HANDLES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
const MINIMUM_SIDE = 16;

const even = (value) => Math.max(2, Math.round(value / 2) * 2);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The frame's size once turned by `rotate` degrees (90 or 270 swap its sides). */
export function rotatedSize(width, height, rotate = 0) {
  return rotate % 180 ? { width: height, height: width } : { width, height };
}

/** The largest box of this ratio (0: the whole frame) in the middle of a `width` × `height` frame. */
export function fitCrop(width, height, ratio = 0) {
  if (!(ratio > 0)) return { left: 0, top: 0, width, height };
  const boxWidth = Math.min(width, height * ratio);
  const boxHeight = boxWidth / ratio;
  return { left: (width - boxWidth) / 2, top: (height - boxHeight) / 2, width: boxWidth, height: boxHeight };
}

/** The box kept inside the frame and no smaller than 16 pixels a side. */
export function clampCrop(box, width, height) {
  const boxWidth = clamp(box.width, Math.min(MINIMUM_SIDE, width), width);
  const boxHeight = clamp(box.height, Math.min(MINIMUM_SIDE, height), height);
  return { left: clamp(box.left, 0, width - boxWidth), top: clamp(box.top, 0, height - boxHeight), width: boxWidth, height: boxHeight };
}

/** The box moved by dx, dy, staying in the frame. */
export function moveCrop(box, dx, dy, width, height) {
  return clampCrop({ ...box, left: box.left + dx, top: box.top + dy }, width, height);
}

/**
 * The box with one of its handles (HANDLES) dragged by dx, dy: the opposite side or corner stays; with a ratio the box
 * keeps it (a side's handle grows the other side around the middle), and it never leaves the frame.
 */
export function resizeCrop(box, handle, dx, dy, width, height, ratio = 0) {
  const west = handle.includes('w'), east = handle.includes('e'), north = handle.includes('n'), south = handle.includes('s');
  let left = box.left, top = box.top, right = box.left + box.width, bottom = box.top + box.height;
  if (west) left = clamp(left + dx, 0, right - MINIMUM_SIDE);
  if (east) right = clamp(right + dx, left + MINIMUM_SIDE, width);
  if (north) top = clamp(top + dy, 0, bottom - MINIMUM_SIDE);
  if (south) bottom = clamp(bottom + dy, top + MINIMUM_SIDE, height);
  if (!(ratio > 0)) return clampCrop({ left, top, width: right - left, height: bottom - top }, width, height);
  // With a ratio: the side dragged sets the size; the box grows from the corner opposite (or around its middle).
  let boxWidth = right - left, boxHeight = bottom - top;
  if ((west || east) && !(north || south)) boxHeight = boxWidth / ratio;
  else if ((north || south) && !(west || east)) boxWidth = boxHeight * ratio;
  else if (boxWidth / boxHeight > ratio) boxHeight = boxWidth / ratio; else boxWidth = boxHeight * ratio;
  // The most it can be from where it is anchored.
  const anchorX = west ? box.left + box.width : east ? box.left : box.left + box.width / 2;
  const anchorY = north ? box.top + box.height : south ? box.top : box.top + box.height / 2;
  const roomX = west ? anchorX : east ? width - anchorX : 2 * Math.min(anchorX, width - anchorX);
  const roomY = north ? anchorY : south ? height - anchorY : 2 * Math.min(anchorY, height - anchorY);
  const scale = Math.min(1, roomX / boxWidth, roomY / boxHeight);
  boxWidth *= scale;
  boxHeight *= scale;
  const newLeft = west ? anchorX - boxWidth : east ? anchorX : anchorX - boxWidth / 2;
  const newTop = north ? anchorY - boxHeight : south ? anchorY : anchorY - boxHeight / 2;
  return clampCrop({ left: newLeft, top: newTop, width: boxWidth, height: boxHeight }, width, height);
}

/** The box with its middle snapped to the frame's when within `tolerance` pixels: { box, x, y } (x, y: snapped so). */
export function snapToCentre(box, width, height, tolerance) {
  const offsetX = width / 2 - (box.left + box.width / 2), offsetY = height / 2 - (box.top + box.height / 2);
  const x = Math.abs(offsetX) <= tolerance, y = Math.abs(offsetY) <= tolerance;
  return { box: { ...box, left: x ? box.left + offsetX : box.left, top: y ? box.top + offsetY : box.top }, x, y };
}

/** The box in whole, even pixels (what H.264's halved colour needs), inside the frame. */
export function evenCrop(box, width, height) {
  const boxWidth = Math.min(even(box.width), width - (width % 2));
  const boxHeight = Math.min(even(box.height), height - (height % 2));
  const left = clamp(Math.round(box.left / 2) * 2, 0, width - boxWidth);
  const top = clamp(Math.round(box.top / 2) * 2, 0, height - boxHeight);
  return { left, top, width: boxWidth, height: boxHeight };
}

/** Whether the box is the whole frame (nothing to crop). */
export const isWholeFrame = (box, width, height) => !box || (Math.round(box.left) <= 0 && Math.round(box.top) <= 0
  && Math.round(box.width) >= width - 1 && Math.round(box.height) >= height - 1);

/**
 * The output size for a picture of `width` × `height` (after cropping): its own, a height for its short side (never made
 * larger), or `custom` { width, height } (a missing side follows the picture's ratio). Always even.
 */
export function outputSize(width, height, size = 'original', custom = {}) {
  if (size === 'custom') {
    const ratio = width / height;
    const customWidth = Number(custom.width) > 0 ? Number(custom.width) : 0, customHeight = Number(custom.height) > 0 ? Number(custom.height) : 0;
    if (customWidth && customHeight) return { width: even(customWidth), height: even(customHeight) };
    if (customWidth) return { width: even(customWidth), height: even(customWidth / ratio) };
    if (customHeight) return { width: even(customHeight * ratio), height: even(customHeight) };
    return { width: even(width), height: even(height) };
  }
  const short = Number(size);
  if (!(short > 0) || Math.min(width, height) <= short) return { width: even(width), height: even(height) };
  const scale = short / Math.min(width, height);
  return { width: even(width * scale), height: even(height * scale) };
}

/** The other side of a custom size when its ratio is locked: `changed` is 'width' or 'height'. */
export function lockedSide(changed, value, ratio) {
  return changed === 'width' ? even(value / ratio) : even(value * ratio);
}

/**
 * Draws a frame (`image`, `width` × `height` as the file shows it) turned and flipped as the edit says, the part `box` of
 * the turned frame (all of it when left out) filling the canvas from `x`, `y` at `scaleX` (and `scaleY`) canvas pixels a
 * frame pixel: the preview, the pictures grabbed, the GIF and the clips joined all look as the export does.
 */
export function paintPicture(context, image, { width, height, edit = {}, box = null, scaleX = 1, scaleY = scaleX, x = 0, y = 0 }) {
  const frame = rotatedSize(width, height, edit.rotate || 0);
  const part = box || { left: 0, top: 0 };
  context.setTransform(scaleX, 0, 0, scaleY, x - part.left * scaleX, y - part.top * scaleY);
  context.translate(frame.width / 2, frame.height / 2);
  context.scale(edit.flipHorizontal ? -1 : 1, edit.flipVertical ? -1 : 1);
  context.rotate(((edit.rotate || 0) * Math.PI) / 180);
  context.drawImage(image, -width / 2, -height / 2, width, height);
  context.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * The user's turn and flips as Mediabunny's { rotate, flip } (it turns, then flips horizontally): a vertical flip is a
 * half turn and a horizontal flip, both flips together a half turn.
 */
export function orientation({ rotate = 0, flipHorizontal = false, flipVertical = false } = {}) {
  return { rotate: (((rotate + (flipVertical ? 180 : 0)) % 360) + 360) % 360, flip: flipHorizontal !== flipVertical };
}
