// The Media studio's GIF maker's encoder (studio.js starts it as a module worker): the frames come in as RGBA pixels, each
// gets a palette of its own (gifenc's quantizer), dithered or not, and the GIF goes back whole. Off the page's thread, so
// the page stays smooth while a long GIF is written.
//   page → worker  { type: 'start', width, height, repeat (utils/studio-gif.js gifRepeat), colors, dither }
//                  { type: 'frame', pixels (an ArrayBuffer of width × height × 4), delay (milliseconds) } → { type: 'written', count }
//                  { type: 'finish' } → { type: 'done', bytes (an ArrayBuffer: the GIF) }
//   on a problem   → { type: 'failed', error }
import { GIFEncoder, quantize, applyPalette } from './vendor/gifenc.js';
import { ditherIndexes } from './studio-gif.js';

let gif = null, options = null, count = 0;
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'start') {
      gif = GIFEncoder();
      options = data;
      count = 0;
    } else if (data.type === 'frame' && gif) {
      const rgba = new Uint8ClampedArray(data.pixels);
      const palette = quantize(rgba, options.colors, { format: 'rgb565' });
      const indexes = options.dither ? ditherIndexes(rgba, options.width, options.height, palette) : applyPalette(rgba, palette, 'rgb565');
      gif.writeFrame(indexes, options.width, options.height, { palette, delay: data.delay, repeat: options.repeat });
      self.postMessage({ type: 'written', count: ++count });
    } else if (data.type === 'finish' && gif) {
      gif.finish();
      const bytes = gif.bytes();
      gif = null;
      self.postMessage({ type: 'done', bytes: bytes.buffer }, [bytes.buffer]);
    }
  } catch (error) {
    gif = null;
    self.postMessage({ type: 'failed', error: String((error && error.message) || error) });
  }
};
