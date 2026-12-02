// Colours, for the colour picker and the page's palette (the switcher's colour dialog): reading CSS colours, writing them
// as HEX, RGB, HSL and OKLCH and as code for other places (SCSS, Tailwind, Swift, Android…), how they contrast (WCAG), the
// nearest named colour (a CSS variable's name), the colours picked last, and a page's colours merged into a palette.

/** How many picked colours are kept (KEY.PICKED_COLORS). */
export const RECENT_COLORS_MAX = 24;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const channel = (text, scale = 255) => (String(text).endsWith('%') ? (parseFloat(text) / 100) * scale : parseFloat(text));
const alphaOf = (text) => (text === undefined ? 1 : clamp(channel(text, 1), 0, 1));

/** A CSS colour (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla(), color(srgb …), transparent) as { r, g, b, a } (0–255, alpha 0–1), or null. */
export function parseColor(text) {
  const value = String(text || '').trim().toLowerCase();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  let match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
  if (match) {
    const digits = match[1].length <= 4 ? match[1].replace(/./g, '$&$&') : match[1];
    const [r, g, b, a = 255] = digits.match(/../g).map((pair) => parseInt(pair, 16));
    return { r, g, b, a: Math.round((a / 255) * 1000) / 1000 };
  }
  const parts = (inside) => inside.split(/[\s,/]+/).filter(Boolean);
  if ((match = /^rgba?\((.*)\)$/.exec(value))) {
    const [r, g, b, a] = parts(match[1]);
    if (b === undefined) return null;
    const color = { r: Math.round(clamp(channel(r), 0, 255)), g: Math.round(clamp(channel(g), 0, 255)), b: Math.round(clamp(channel(b), 0, 255)), a: alphaOf(a) };
    return Object.values(color).some(Number.isNaN) ? null : color;
  }
  if ((match = /^hsla?\((.*)\)$/.exec(value))) {
    const [h, s, l, a] = parts(match[1]);
    if (l === undefined) return null;
    const color = { ...hslToRgb({ h: parseFloat(h), s: parseFloat(s), l: parseFloat(l) }), a: alphaOf(a) };
    return Object.values(color).some(Number.isNaN) ? null : color;
  }
  if ((match = /^color\(srgb\s+(.*)\)$/.exec(value))) {
    const [r, g, b, a] = parts(match[1]);
    if (b === undefined) return null;
    const color = { r: Math.round(clamp(channel(r, 1), 0, 1) * 255), g: Math.round(clamp(channel(g, 1), 0, 1) * 255), b: Math.round(clamp(channel(b, 1), 0, 1) * 255), a: alphaOf(a) };
    return Object.values(color).some(Number.isNaN) ? null : color;
  }
  return null;
}

const hexPair = (value) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0').toUpperCase();
/** #RRGGBB. */
export const toHex = ({ r, g, b }) => '#' + hexPair(r) + hexPair(g) + hexPair(b);

/** { h: 0–360, s: 0–100, l: 0–100 }. */
export function rgbToHsl({ r, g, b }) {
  const red = r / 255, green = g / 255, blue = b / 255;
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue), l = (max + min) / 2, delta = max - min;
  let h = 0, s = 0;
  if (delta) {
    s = delta / (1 - Math.abs(2 * l - 1));
    h = max === red ? ((green - blue) / delta) % 6 : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: s * 100, l: l * 100 };
}
/** { r, g, b } (0–255) of { h: degrees, s: 0–100, l: 0–100 }. */
export function hslToRgb({ h, s, l }) {
  const saturation = clamp(s, 0, 100) / 100, lightness = clamp(l, 0, 100) / 100, hue = ((h % 360) + 360) % 360;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation, x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1)), base = lightness - chroma / 2;
  const [red, green, blue] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return { r: Math.round((red + base) * 255), g: Math.round((green + base) * 255), b: Math.round((blue + base) * 255) };
}

const linear = (value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** OKLab (Björn Ottosson's): { l: 0–1, a, b }. */
export function rgbToOklab({ r, g, b }) {
  const red = linear(r), green = linear(g), blue = linear(b);
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return {
    l: 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    a: 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    b: 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  };
}
/** OKLCH: { l: 0–1, c, h: degrees }. */
export function rgbToOklch(color) {
  const { l, a, b } = rgbToOklab(color);
  const c = Math.hypot(a, b);
  return { l, c, h: c < 0.0002 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

const round = (value, digits = 0) => { const factor = 10 ** digits; return String(Math.round(value * factor) / factor); };
/** The colour as CSS text in each notation: { hex, rgb, hsl, oklch }. */
export function colorTexts(color) {
  const hsl = rgbToHsl(color), oklch = rgbToOklch(color);
  return {
    hex: toHex(color),
    rgb: `rgb(${color.r}, ${color.g}, ${color.b})`,
    hsl: `hsl(${round(hsl.h)}, ${round(hsl.s)}%, ${round(hsl.l)}%)`,
    oklch: `oklch(${round(oklch.l * 100, 1)}% ${round(oklch.c, 3)} ${round(oklch.h, 1)})`,
  };
}

/** WCAG relative luminance (0 black – 1 white). */
export function relativeLuminance({ r, g, b }) {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
/** WCAG contrast ratio of two colours (1–21). */
export function contrastRatio(first, second) {
  const [light, dark] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
/** Which WCAG levels a contrast ratio passes: normal text AA (4.5) and AAA (7), large text AA (3) and AAA (4.5). */
export function contrastGrades(ratio) {
  return { aa: ratio >= 4.5, aaa: ratio >= 7, aaLarge: ratio >= 3, aaaLarge: ratio >= 4.5 };
}

// The CSS named colours (one name each where two say the same: cyan, magenta, gray).
const NAMED = ('aliceblue f0f8ff antiquewhite faebd7 aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff '
  + 'blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc '
  + 'crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkkhaki bdb76b darkmagenta 8b008b '
  + 'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f '
  + 'darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 '
  + 'forestgreen 228b22 gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f honeydew f0fff0 '
  + 'hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd '
  + 'lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightpink ffb6c1 lightsalmon ffa07a '
  + 'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 '
  + 'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 '
  + 'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 '
  + 'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 '
  + 'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd '
  + 'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 '
  + 'seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 snow fffafa springgreen 00ff7f '
  + 'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 '
  + 'yellow ffff00 yellowgreen 9acd32').split(' ');
let namedLab = null;
/** How far apart two colours look (OKLab distance: about 0.02 is just noticeable). */
export function colorDistance(first, second) {
  const a = rgbToOklab(first), b = rgbToOklab(second);
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}
/** The CSS named colour nearest to `color`: its name. */
export function nearestName(color) {
  namedLab ||= Array.from({ length: NAMED.length / 2 }, (_, i) => ({ name: NAMED[2 * i], lab: rgbToOklab(parseColor('#' + NAMED[2 * i + 1])) }));
  const lab = rgbToOklab(color);
  let best = null;
  for (const named of namedLab) {
    const away = Math.hypot(named.lab.l - lab.l, named.lab.a - lab.a, named.lab.b - lab.b);
    if (!best || away < best.away) best = { name: named.name, away };
  }
  return best.name;
}
/** A CSS variable's name for it, after the nearest named colour: --color-tomato. */
export const variableName = (color) => '--color-' + nearestName(color);

/** The colour as code for other places: [{ id, label, value }] (the labels are the tools' own names, never translated). */
export function codeFormats(color) {
  const hex = toHex(color), bare = hex.slice(1), name = nearestName(color), fraction = (value) => round(value / 255, 3);
  return [
    { id: 'css-variable', label: 'CSS', value: `--color-${name}: ${hex};` },
    { id: 'scss', label: 'SCSS', value: `$color-${name}: ${hex};` },
    { id: 'tailwind', label: 'Tailwind', value: `bg-[${hex}]` },
    { id: 'swiftui', label: 'SwiftUI', value: `Color(red: ${fraction(color.r)}, green: ${fraction(color.g)}, blue: ${fraction(color.b)})` },
    { id: 'uikit', label: 'UIKit', value: `UIColor(red: ${fraction(color.r)}, green: ${fraction(color.g)}, blue: ${fraction(color.b)}, alpha: 1)` },
    { id: 'android', label: 'Android', value: `<color name="${name}">#FF${bare}</color>` },
    { id: 'compose', label: 'Compose / Flutter', value: `Color(0xFF${bare})` },
    { id: 'glsl', label: 'GLSL', value: `vec3(${fraction(color.r)}, ${fraction(color.g)}, ${fraction(color.b)})` },
  ];
}

/** The picked colours with `hex` first (once), at most RECENT_COLORS_MAX. */
export function addRecentColor(list, hex) {
  const color = parseColor(hex);
  if (!color) return Array.isArray(list) ? list : [];
  const value = toHex(color);
  return [value, ...(Array.isArray(list) ? list : []).filter((item) => item !== value)].slice(0, RECENT_COLORS_MAX);
}

/**
 * A page's colours as a palette: `found` ([{ color: CSS text, weight }], what utils/page-colors.js gathers) merged where
 * they look alike (the heavier one's shade stays), the most used first, at most `limit`: [{ hex, weight }].
 */
export function paletteOf(found, limit = 16) {
  const totals = new Map();
  for (const { color, weight } of Array.isArray(found) ? found : []) {
    const parsed = parseColor(color);
    if (!parsed || parsed.a < 0.5 || !(weight > 0)) continue;
    const hex = toHex(parsed);
    totals.set(hex, (totals.get(hex) || 0) + weight);
  }
  const merged = [];
  for (const [hex, weight] of [...totals].sort((a, b) => b[1] - a[1])) {
    const color = parseColor(hex), near = merged.find((item) => colorDistance(item.color, color) < 0.03);
    if (near) near.weight += weight;
    else merged.push({ hex, color, weight });
  }
  return merged.sort((a, b) => b.weight - a.weight).slice(0, limit).map(({ hex, weight }) => ({ hex, weight }));
}
