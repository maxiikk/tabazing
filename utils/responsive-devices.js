// Responsive views (responsive.js): the screen sizes a page can be shown at, which of them show (storage.local
// KEY.RESPONSIVE_DEVICES: [{ device, rotated }], a custom one with its own { width, height }), and how small they are drawn.
import { KEY } from './constants.js';
import { asUrl } from './web.js';

/** The screen sizes to choose from, smallest first: id (stored), label (a dictionary key), width and height in CSS pixels. */
export const DEVICES = Object.freeze([
  { id: 'phone-small', label: 'responsiveSmallPhone', width: 375, height: 667, kind: 'phone' },
  { id: 'phone', label: 'responsivePhone', width: 390, height: 844, kind: 'phone' },
  { id: 'phone-large', label: 'responsiveLargePhone', width: 430, height: 932, kind: 'phone' },
  { id: 'tablet', label: 'responsiveTablet', width: 768, height: 1024, kind: 'tablet' },
  { id: 'laptop', label: 'responsiveLaptop', width: 1280, height: 800, kind: 'desktop' },
  { id: 'desktop', label: 'responsiveDesktop', width: 1440, height: 900, kind: 'desktop' },
  { id: 'desktop-wide', label: 'responsiveWideDesktop', width: 1920, height: 1080, kind: 'desktop' },
]);
export const DEFAULT_VIEWS = Object.freeze([{ device: 'phone', rotated: false }, { device: 'tablet', rotated: false }, { device: 'laptop', rotated: false }]);
export const VIEWS_MAX = 8;
export const SIZE_MIN = 200, SIZE_MAX = 3840;
export const ZOOMS = Object.freeze(['fit', '100', '75', '50', '33']);

const clampSize = (value) => Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, value)));
/** `value` (as stored, or anything) as the views to show: each { device, rotated } (custom: also width, height), at most VIEWS_MAX. */
export function cleanViews(value) {
  if (!Array.isArray(value)) return DEFAULT_VIEWS.map((view) => ({ ...view }));
  const views = [];
  for (const view of value) {
    if (!view || typeof view !== 'object' || views.length >= VIEWS_MAX) continue;
    const rotated = view.rotated === true;
    if (view.device === 'custom' && Number.isFinite(view.width) && Number.isFinite(view.height)) views.push({ device: 'custom', rotated, width: clampSize(view.width), height: clampSize(view.height) });
    else if (DEVICES.some((device) => device.id === view.device)) views.push({ device: view.device, rotated });
  }
  return views;
}
/** A view's size as it shows: { width, height } (turned sideways: swapped). */
export function viewSize(view) {
  const device = DEVICES.find((each) => each.id === view.device);
  const width = device ? device.width : view.width, height = device ? device.height : view.height;
  return view.rotated ? { width: height, height: width } : { width, height };
}
/** A size as plain numbers ("1280 × 800"), the same in every language. */
export const sizeText = ({ width, height }) => `${width} × ${height}`;
/**
 * How much the views are scaled: `zoom` one of ZOOMS; 'fit' makes the tallest fit `stageHeight` (CSS pixels, its header
 * `chrome` taken off), never above 1, never below 0.2.
 */
export function scaleFor(views, zoom, stageHeight, chrome = 0) {
  if (zoom !== 'fit') return (Number(zoom) || 100) / 100;
  const tallest = Math.max(1, ...views.map((view) => viewSize(view).height));
  return Math.min(1, Math.max(0.2, (stageHeight - chrome) / tallest));
}
/** What is typed in the address field as a web page's address, or ''. ('example.com' -> 'https://example.com/', 'localhost:3000' -> 'http://localhost:3000/') */
export function pageAddress(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(asUrl(value) || value);
    return /^https?:$/.test(parsed.protocol) && parsed.hostname ? parsed.href : '';
  } catch { return ''; }
}

export async function getViews() {
  const stored = await chrome.storage.local.get(KEY.RESPONSIVE_DEVICES).catch(() => ({}));
  return cleanViews(stored[KEY.RESPONSIVE_DEVICES]);
}
export const saveViews = (views) => chrome.storage.local.set({ [KEY.RESPONSIVE_DEVICES]: cleanViews(views) }).catch(() => {});
