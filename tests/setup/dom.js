// Browser APIs jsdom doesn't have but Windowful tabs' pages use. Kept minimal: enough for the code to run.
import { vi } from 'vitest';
// The page tools' shared look (utils/page-tool-ui.js), which the background injects before each of them.
import '../../utils/page-tool-ui.js';
// The arrow keys through groups (utils/arrow-keys.js): injected before the page tools too.
import '../../utils/arrow-keys.js';
// The selectors of hidden elements (utils/element-selector.js) and dragging floating panels (utils/draggable.js): injected before the page tools too.
import '../../utils/element-selector.js';
import '../../utils/draggable.js';

if (!window.matchMedia) {
  window.matchMedia = vi.fn((query) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
}
globalThis.matchMedia = window.matchMedia;
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function () {};
// jsdom's players only log that they can't play; stopping one is all the pages ask of them here.
HTMLMediaElement.prototype.pause = function () {};
HTMLMediaElement.prototype.load = function () {};
if (!window.IntersectionObserver) {
  window.IntersectionObserver = class { constructor(callback) { this.callback = callback; } observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  globalThis.IntersectionObserver = window.IntersectionObserver;
}
if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 0);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
}
// Closing the switcher's own window would tear down the test page.
window.close = vi.fn();
window.focus = vi.fn();
