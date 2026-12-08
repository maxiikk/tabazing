// The photo editor's filters: looks made of the adjustments (adjustments.js), each one shown as a thumbnail of the picture.
import { cleanAdjustments } from './adjustments.js';

const curve = (...points) => points;

/** Each filter: its id, the dictionary key of its name, and its adjustments (the rest neutral). */
export const FILTERS = Object.freeze([
  { id: 'original', label: 'photoFilterOriginal', adjustments: {} },
  { id: 'vivid', label: 'photoFilterVivid', adjustments: { contrast: 12, saturation: 22, vibrance: 30, shadows: 8 } },
  { id: 'warm', label: 'photoFilterWarm', adjustments: { temperature: 32, tint: -4, vibrance: 12, highlights: -8 } },
  { id: 'cool', label: 'photoFilterCool', adjustments: { temperature: -30, tint: 4, contrast: 6, highlights: 6 } },
  { id: 'golden', label: 'photoFilterGolden', adjustments: { temperature: 42, exposure: 6, saturation: 10, vignette: 22, curves: { b: curve([0, 18], [255, 230]) } } },
  { id: 'fade', label: 'photoFilterFade', adjustments: { contrast: -18, saturation: -22, curves: { rgb: curve([0, 34], [128, 132], [255, 236]) } } },
  { id: 'matte', label: 'photoFilterMatte', adjustments: { contrast: 8, saturation: -10, curves: { rgb: curve([0, 26], [64, 60], [192, 196], [255, 244]) } } },
  { id: 'vintage', label: 'photoFilterVintage', adjustments: { sepia: 38, contrast: -8, vignette: 34, noise: 10, curves: { rgb: curve([0, 22], [255, 238]), b: curve([0, 30], [255, 220]) } } },
  { id: 'dramatic', label: 'photoFilterDramatic', adjustments: { contrast: 38, shadows: -18, highlights: -22, saturation: -14, vignette: 40, sharpen: 25 } },
  { id: 'lush', label: 'photoFilterLush', adjustments: { saturation: 18, vibrance: 24, hue: -6, tint: -12, shadows: 12 } },
  { id: 'crisp', label: 'photoFilterCrisp', adjustments: { contrast: 22, saturation: 16, highlights: -10, curves: { r: curve([0, 0], [128, 138], [255, 255]), b: curve([0, 12], [128, 122], [255, 250]) } } },
  { id: 'mono', label: 'photoFilterMono', adjustments: { grayscale: 100, contrast: 10 } },
  { id: 'noir', label: 'photoFilterNoir', adjustments: { grayscale: 100, contrast: 46, shadows: -20, vignette: 46, noise: 8 } },
  { id: 'sepia', label: 'photoFilterSepia', adjustments: { sepia: 85, contrast: 6, vignette: 18 } },
]);

/** A filter's full adjustments (unknown ids: none). `strength` 0…100 scales its sliders toward neutral. */
export function filterAdjustments(id, strength = 100) {
  const filter = FILTERS.find((each) => each.id === id) || FILTERS[0];
  const amount = Math.max(0, Math.min(100, strength)) / 100;
  const scaled = {};
  for (const [name, value] of Object.entries(filter.adjustments)) {
    if (typeof value === 'number') scaled[name] = Math.round(value * amount * 100) / 100;
    else if (name === 'curves') scaled.curves = Object.fromEntries(Object.entries(value).map(([channel, points]) => [channel, points.map(([x, y]) => [x, Math.round(x + (y - x) * amount)])]));
  }
  return cleanAdjustments(scaled);
}
