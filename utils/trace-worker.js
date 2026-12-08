// The media downloader's Convert to SVG, "Trace" (switcher.js): a picture's pixels made paths by imagetracerjs
// (utils/vendor/imagetracer.js, public domain), here so tracing a large picture doesn't stop the page.
//   { id, image: ImageData, options } → { id, svg } or { id, error }
import './vendor/imagetracer.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, svg: self.ImageTracer.imagedataToSVG(data.image, data.options) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String((error && error.message) || error || 'trace') });
  }
};
