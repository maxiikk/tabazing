// The batch image tools' (images.js) worker: one picture at a time read, turned upright (a JPEG's EXIF orientation applied by
// utils/exif.js, so every browser shows it the same), made the size asked, and written in the format asked with
// OffscreenCanvas. Writing it again leaves its metadata (EXIF: the camera, where it was taken…) behind.
//   { id, type: 'measure', blob }                              → { id, width, height } (upright)
//   { id, type: 'make', blob, width, height, format, quality, resize, keep }
//        → { id, blob, width, height } (`width` / `height`: its size measured, when known; `keep`: the file itself when
//          nothing would change)
//   either can answer { id, error }
import { jpegOrientation, withoutOrientation, orientationTransform } from './exif.js';
import { IMAGE_FORMATS, formatOfType, resizedSize } from './image-batch.js';

const isJpeg = (bytes) => bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;

/** The picture as stored, its orientation and its upright size, decoded at `size` (upright) when given. */
async function decode(blob, size = null) {
  let source = blob, orientation = 1;
  if (!blob.type || /jpe?g/i.test(blob.type)) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (isJpeg(bytes)) {
      orientation = jpegOrientation(bytes).orientation;
      if (orientation !== 1) source = new Blob([withoutOrientation(bytes)], { type: 'image/jpeg' });
    }
  }
  const turned = orientation >= 5;
  const options = size ? { resizeWidth: turned ? size.height : size.width, resizeHeight: turned ? size.width : size.height, resizeQuality: 'high' } : {};
  const bitmap = await createImageBitmap(source, options);
  return { bitmap, orientation, ...orientationTransform(orientation, bitmap.width, bitmap.height) };
}

async function measure(blob) {
  const { bitmap, width, height } = await decode(blob);
  bitmap.close();
  return { width, height };
}

async function make({ blob, width: knownWidth, height: knownHeight, format, quality, resize, keep }) {
  const measured = knownWidth > 0 && knownHeight > 0 ? { width: knownWidth, height: knownHeight } : await measure(blob);
  const size = resizedSize(measured.width, measured.height, resize);
  const wanted = IMAGE_FORMATS[format] || IMAGE_FORMATS.png;
  const same = size.width === measured.width && size.height === measured.height;
  if (keep && same && formatOfType(blob.type) === format) return { blob, ...measured };
  const { bitmap, matrix, width, height } = await decode(blob, same ? null : size);
  try {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    // (JPEG has no transparency: white under it, not black)
    if (format === 'jpeg') { context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); }
    context.imageSmoothingQuality = 'high';
    context.setTransform(...matrix);
    context.drawImage(bitmap, 0, 0);
    const written = await canvas.convertToBlob({ type: wanted.type, ...(wanted.lossy ? { quality: Math.min(1, Math.max(0.1, quality / 100)) } : {}) });
    return { blob: written, width, height };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const answer = data.type === 'measure' ? await measure(data.blob) : await make(data);
    self.postMessage({ id: data.id, ...answer });
  } catch (error) {
    self.postMessage({ id: data.id, error: String((error && error.message) || error || 'image') });
  }
};
