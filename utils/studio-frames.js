// The Media studio's frame grabber (studio.js) in numbers: the picture formats it saves, the times of "every N seconds",
// the frames' file names, and a contact sheet's layout (a title band with the file's name and facts, then a grid of
// pictures, each with its time).

/** The picture formats: their MIME type and file extension; `quality` only for the lossy ones. */
export const FRAME_FORMATS = Object.freeze({
  png: { type: 'image/png', extension: 'png', lossy: false },
  jpeg: { type: 'image/jpeg', extension: 'jpg', lossy: true },
  webp: { type: 'image/webp', extension: 'webp', lossy: true },
});
/** At most this many frames go in one ZIP. */
export const FRAMES_MAX = 2000;

/** The times from `start` up to (not including) `end`, `every` seconds apart: at most FRAMES_MAX. */
export function everyTimes(start, end, every) {
  const times = [];
  if (!(every > 0)) return times;
  for (let i = 0; times.length < FRAMES_MAX; i++) {
    const time = start + i * every;
    if (time >= end - 1e-6 && i) break;
    times.push(Math.round(time * 1000) / 1000);
  }
  return times;
}

/** A frame's file name: the file's name, then its time as h-mm-ss.mmm (no ":" in a file name), then the extension. */
export function frameFileName(name, time, extension) {
  const milliseconds = Math.max(0, Math.round(time * 1000));
  const hours = Math.floor(milliseconds / 3600000), minutes = Math.floor(milliseconds / 60000) % 60, seconds = Math.floor(milliseconds / 1000) % 60;
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  return `${name} ${hours}-${pad(minutes)}-${pad(seconds)}.${pad(milliseconds % 1000, 3)}.${extension}`;
}

/**
 * Where everything goes on a contact sheet `width` pixels wide: `columns` × `rows` pictures of a `pictureWidth`×`pictureHeight`
 * video, taken in the middle of equal stretches of the cut from `start` to `end`. → { width, height, padding, gap, header
 * (the title band's height), fontSize (the title's), labelSize (the times'), cells: [{ x, y, width, height, time }] }.
 */
export function contactSheetLayout({ columns, rows, width, start, end, pictureWidth, pictureHeight }) {
  const padding = Math.max(8, Math.round(width * 0.015));
  const gap = Math.max(4, Math.round(padding / 2));
  const cellWidth = Math.max(8, Math.floor((width - padding * 2 - gap * (columns - 1)) / columns));
  const cellHeight = Math.max(4, Math.round((cellWidth * pictureHeight) / pictureWidth));
  const fontSize = Math.max(12, Math.round(width * 0.018));
  const header = Math.round(fontSize * 3.4);
  const labelSize = Math.max(9, Math.round(cellWidth * 0.07));
  const count = columns * rows, span = Math.max(0, end - start);
  const cells = [];
  for (let i = 0; i < count; i++) {
    const column = i % columns, row = Math.floor(i / columns);
    cells.push({
      x: padding + column * (cellWidth + gap), y: padding + header + row * (cellHeight + gap), width: cellWidth, height: cellHeight,
      time: start + ((i + 0.5) * span) / count,
    });
  }
  return { width, height: padding * 2 + header + rows * cellHeight + (rows - 1) * gap, padding, gap, header, fontSize, labelSize, cells };
}
