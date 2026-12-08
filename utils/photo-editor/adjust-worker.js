// The photo editor's adjustments on the CPU, off the page's thread (when there is no WebGL2): { id, image: { data, width,
// height }, adjustments, scale } → { id, image } (its pixels handed over, not copied).
import { applyAdjustments } from './adjustments.js';

self.onmessage = (event) => {
  const { id, image, adjustments, scale } = event.data;
  const result = applyAdjustments(image, adjustments, { scale });
  self.postMessage({ id, image: result }, [result.data.buffer]);
};
