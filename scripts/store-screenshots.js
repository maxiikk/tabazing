// The store's pictures, in every language (or those named: `npm run store:screenshots -- en ar`): the extension in
// Chrome for Testing (the e2e harness) over local demo pages of made-up content, its pictures drawn here, shot at the
// Chrome Web Store's 1280 × 800 into store/screenshots/<lang>/NN-name.png; then each language's small promo tile
// (440 × 280) and marquee (1400 × 560), and store/screenshots/icon-128.png (the toolbar icon drawn at 96 × 96 in the
// 128 × 128 the store asks for, its 16 px edges clear).
import { mkdirSync, readFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServers, launch, sleep } from '../tests/e2e/helpers/harness.js';
import { Scenario, waitFor, chord, clickFor } from '../tests/e2e/helpers/scenario.js';
import { png } from '../tests/e2e/helpers/png.js';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const OUT = resolve(ROOT, 'store', 'screenshots');
export const LANGUAGES = ['en', 'el', 'de', 'it', 'fr', 'es', 'ru', 'ar', 'he', 'ro'];
const RIGHT_TO_LEFT = ['ar', 'he'];
const SIZE = { width: 1280, height: 800 };
// Each demo page's title in every language (scripts/store-demo-pages.json), its colour and picture.
const TITLES = JSON.parse(readFileSync(resolve(ROOT, 'scripts', 'store-demo-pages.json'), 'utf8'));
const DEMO_PAGES = [
  { key: 'garden', hue: 120 }, { key: 'recipe', hue: 45 }, { key: 'trail', hue: 200 }, { key: 'wiki', hue: 260 },
  { key: 'reading', hue: 15 }, { key: 'budget', hue: 160 }, { key: 'planner', hue: 300 }, { key: 'birds', hue: 185 },
  { key: 'gallery', hue: 220 }, { key: 'signup', hue: 30 },
];
const DOWNLOADS = resolve(ROOT, 'dist', `store-downloads-${process.pid}`);

// ---------------------------------------------------------------- made-up pictures
const clamp = (value) => Math.max(0, Math.min(255, Math.round(value)));
function hsl(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation, part = chroma * (1 - Math.abs(((hue / 60) % 2) - 1)), base = lightness - chroma / 2;
  const [red, green, blue] = hue < 60 ? [chroma, part, 0] : hue < 120 ? [part, chroma, 0] : hue < 180 ? [0, chroma, part] : hue < 240 ? [0, part, chroma] : hue < 300 ? [part, 0, chroma] : [chroma, 0, part];
  return [clamp((red + base) * 255), clamp((green + base) * 255), clamp((blue + base) * 255)];
}
/** A landscape of `width` × `height`: a sky fading down, a sun, three rows of hills and a lake; `hue` sets its light. */
export function landscape(width, height, hue) {
  const sun = { x: width * 0.7, y: height * 0.3, radius: height * 0.09 };
  const ridge = (x, row) => height * (0.5 + row * 0.1) + Math.sin(x / width * (3 + row * 2) * Math.PI + row) * height * (0.06 - row * 0.012);
  return png(width, height, (x, y) => {
    if (y > height * 0.86) { const ripple = Math.sin(y * 0.9 + x * 0.02) * 6; return [...hsl(hue, 0.45, 0.42 + ripple / 255), 255]; }
    for (let row = 2; row >= 0; row--) {
      if (y > ridge(x, row) && (row === 2 || y <= ridge(x, row + 1))) return [...hsl((hue + 120 + row * 10) % 360, 0.35, 0.2 + (2 - row) * 0.1 + row * 0.05), 255];
    }
    if (Math.hypot(x - sun.x, y - sun.y) < sun.radius) return [255, 236, 190, 255];
    const glow = Math.max(0, 1 - Math.hypot(x - sun.x, y - sun.y) / (height * 0.6));
    const [red, green, blue] = hsl(hue, 0.6, 0.55 + (y / height) * 0.3);
    return [clamp(red + glow * 60), clamp(green + glow * 45), clamp(blue + glow * 20), 255];
  });
}
/** A round icon of the page's colour with a simple shape on it (the tab's favicon). */
const favicon = (hue, shape) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="hsl(${hue} 60% 45%)"/>${shape}</svg>`;
const SHAPES = [
  '<path d="M16 7c5 4 6 10 0 18-6-8-5-14 0-18z" fill="#fff"/>', '<circle cx="16" cy="16" r="7" fill="none" stroke="#fff" stroke-width="3"/>',
  '<path d="M6 23l7-11 5 7 3-4 5 8z" fill="#fff"/>', '<rect x="9" y="8" width="14" height="16" rx="2" fill="#fff"/>',
  '<path d="M9 8h6v16H9zM17 8h6v16h-6z" fill="#fff"/>', '<path d="M8 20h4v4H8zM14 14h4v10h-4zM20 9h4v15h-4z" fill="#fff"/>',
  '<rect x="8" y="9" width="16" height="15" rx="2" fill="none" stroke="#fff" stroke-width="2.5"/>', '<path d="M7 18c5-6 13-6 18-2-4 1-6 4-9 6-3-2-6-3-9-4z" fill="#fff"/>',
  '<rect x="7" y="9" width="18" height="14" rx="2" fill="#fff"/><circle cx="13" cy="14" r="2" fill="#888"/>', '<path d="M8 10h16v4H8zM8 17h10v4H8z" fill="#fff"/>',
];

// ---------------------------------------------------------------- demo pages
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Lines of greyed text (bars, so they need no language), as a wireframe's.
const lines = (count, seed) => Array.from({ length: count }, (unused, i) => `<i class="line" style="width:${60 + ((seed * 7 + i * 13) % 38)}%"></i>`).join('');
const PICTURES = ['mountain-lake', 'evening-hills', 'morning-valley', 'quiet-bay', 'forest-ridge', 'harbour-light'];

function demoPage(lang, { key, hue }, index) {
  const title = TITLES[lang][key];
  const direction = RIGHT_TO_LEFT.includes(lang) ? 'rtl' : 'ltr';
  let main = `<figure class="hero"><img src="/pictures/${PICTURES[index % PICTURES.length]}.png" alt="${escape(title)}"></figure>
<section class="columns"><div>${lines(5, index)}</div><div>${lines(4, index + 3)}</div></section>
<section class="tiles">${[0, 1, 2].map((i) => `<div class="tile" style="background:hsl(${(hue + i * 25) % 360} 55% 88%)">${lines(3, index + i)}</div>`).join('')}</section>`;
  if (key === 'gallery') {
    main = `<section class="gallery">${PICTURES.map((name) => `<img src="/pictures/${name}.png" alt="${name.replace('-', ' ')}">`).join('')}</section>
<p class="files"><a href="/files/lakeside-photos.zip">lakeside-photos.zip</a> · <a href="/files/gallery-notes.pdf">gallery-notes.pdf</a></p>`;
  }
  if (key === 'signup') { // made with problems for the accessibility check: no alt, no label, an empty button, faint text, a skipped heading level
    main = `<img src="/pictures/morning-valley.png" class="banner">
<p class="faint">${escape(title)}</p><h3>${escape(title)}</h3>
<form><p><input placeholder="…"></p><p><input type="email"></p><p><button type="button" class="send"></button></p></form>
<section class="columns"><div>${lines(4, 2)}</div><div>${lines(4, 5)}</div></section>`;
  }
  return `<!doctype html><html${key === 'signup' ? '' : ` lang="${lang}"`} dir="${direction}"><head><meta charset="utf-8">
<title>${escape(title)}</title><link rel="icon" href="/icons/${key}.svg" type="image/svg+xml">
<style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#223;background:hsl(${hue} 30% 97%)}
header{display:flex;align-items:center;gap:12px;padding:14px 32px;background:hsl(${hue} 55% 38%);color:#fff;font-weight:600;font-size:18px}
header img{width:28px;height:28px}
nav{margin-inline-start:auto;display:flex;gap:18px;opacity:.85}nav i{display:block;width:56px;height:8px;border-radius:4px;background:#fff}
main{max-width:960px;margin:0 auto;padding:28px 32px}
h1{font-size:34px;margin:0 0 18px;color:hsl(${hue} 50% 25%)}
.hero img,.banner{width:100%;height:300px;object-fit:cover;border-radius:14px;display:block}
.columns{display:grid;grid-template-columns:2fr 1fr;gap:32px;margin:24px 0}
.line{display:block;height:10px;border-radius:5px;background:#d6d9e0;margin:12px 0}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.tile{border-radius:12px;padding:12px 18px}
.tile .line{background:rgba(0,0,0,.12)}
.gallery{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.gallery img{width:100%;aspect-ratio:8/5;object-fit:cover;border-radius:10px}
.files{margin-top:18px}
.faint{color:#c9c9c9;font-size:15px;margin:18px 0 0}
input{font:inherit;padding:8px;border:1px solid #ccc;border-radius:6px;width:320px}
.send{width:44px;height:36px;border-radius:8px;border:0;background:hsl(${hue} 55% 45%)}
</style></head>
<body><header><img src="/icons/${key}.svg" alt=""><span>${escape(title)}</span><nav><i></i><i></i><i></i></nav></header>
<main><h1>${escape(title)}</h1>${main}</main></body></html>`;
}

function serveDemo(server) {
  PICTURES.forEach((name, i) => server.serve(`/pictures/${name}.png`, landscape(800, 500, [210, 25, 190, 230, 150, 35][i]), 'image/png'));
  server.serve('/pictures/photo.png', landscape(1200, 800, 200), 'image/png');
  DEMO_PAGES.forEach((page, i) => server.serve(`/icons/${page.key}.svg`, Buffer.from(favicon(page.hue, SHAPES[i])), 'image/svg+xml'));
  for (const lang of LANGUAGES) DEMO_PAGES.forEach((page, i) => server.serve(`/${lang}/${page.key}`, Buffer.from(demoPage(lang, page, i)), 'text/html; charset=utf-8'));
  // Files for the download manager to list: made-up bytes, a real picture for its preview.
  const filler = (size) => Buffer.alloc(size, 'Windowful tabs demo file. ');
  const files = [
    ['lakeside-photos.zip', 'application/zip', filler(18_400_000)], ['gallery-notes.pdf', 'application/pdf', filler(1_250_000)],
    ['trip-budget.csv', 'text/csv', filler(24_000)], ['mountain-lake.png', 'image/png', landscape(800, 500, 210)],
    ['workshop-slides.pdf', 'application/pdf', filler(6_300_000)], ['evening-walk.mp3', 'audio/mpeg', filler(4_700_000)],
    ['field-guide.epub', 'application/epub+zip', filler(2_100_000)], ['planner-template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filler(86_000)],
  ];
  for (const [name, type, body] of files) server.serve(`/files/${name}`, body, type, { 'content-disposition': `attachment; filename="${name}"` });
  return files.map(([name]) => name);
}

// ---------------------------------------------------------------- shots
const frameOf = (page) => page.frames().find((frame) => frame.url().includes('markup/switcher.html'));
const shot = (page, lang, name) => page.screenshot({ path: join(OUT, lang, `${name}.png`) });
const closeSwitcher = async (page) => {
  for (let i = 0; i < 4 && await frameOf(page)?.evaluate(() => document.documentElement.classList.contains('revealed')).catch(() => false); i++) {
    await page.keyboard.press('Escape');
    await sleep(300);
  }
};
// The switcher's pictures are drawn: its cards' previews and favicons loaded.
const picturesLoaded = (frame) => waitFor(() => frame.evaluate(() => [...document.images].filter((image) => image.getClientRects().length)
  .every((image) => image.complete)), { timeout: 5000 });
// The test ids in the page's closed shadow roots (the accessibility check's panel), read through the DevTools protocol.
async function inShadow(page, testid) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    let found = false;
    const walk = (node) => {
      const attributes = node.attributes || [];
      for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === 'data-testid' && attributes[i + 1] === testid) found = true;
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child);
    };
    walk(root);
    return found;
  } finally { await session.detach().catch(() => {}); }
}

async function setLanguage(extension, lang) {
  await extension.run((lang) => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...(prefs || {}), lang } })), lang);
}

/** Every shot of one language, over the open demo tabs (`tabs`: by key) and the extension's own pages. */
async function shootLanguage({ lang, server, extension, scenario, tabs, editor, manager, fileCount }) {
  mkdirSync(join(OUT, lang), { recursive: true });
  await setLanguage(extension, lang);
  // The demo pages in this language, each shown a moment so the switcher has its preview (the last shown is in front).
  const order = ['signup', 'gallery', 'birds', 'planner', 'budget', 'reading', 'wiki', 'trail', 'recipe', 'garden'];
  for (const key of order) {
    const page = tabs[key];
    await page.goto(`${server.main}/${lang}/${key}`, { waitUntil: 'load' });
    await page.bringToFront();
    await scenario.ready(page);
    await sleep(700);
  }
  await editor.reload({ waitUntil: 'load' });
  await manager.reload({ waitUntil: 'load' });
  const front = tabs.garden;
  await front.bringToFront();
  await scenario.ready(front);
  await sleep(500);

  // 1. The switcher with the tabs.
  let frame = await scenario.openSwitcher(front);
  const direction = await frame.evaluate(() => document.documentElement.dir);
  if ((direction === 'rtl') !== RIGHT_TO_LEFT.includes(lang)) throw new Error(`the switcher is ${direction || 'ltr'} in ${lang}`);
  await picturesLoaded(frame);
  await front.mouse.move(5, 5);
  await sleep(400);
  await shot(front, lang, '01-switcher');

  // 2. The command palette (Ctrl+K in the switcher), with its suggestions.
  await chord(front, 'Control', 'KeyK');
  if (!(await waitFor(() => frame.evaluate(() => !document.querySelector('[data-testid="palette"]').hidden)))) throw new Error('the palette did not open');
  await sleep(500);
  await shot(front, lang, '02-palette');
  await closeSwitcher(front);

  // 3. The accessibility check (Ctrl+Alt+Y) on the sign-up page, made with problems.
  const signup = tabs.signup;
  await signup.bringToFront();
  await scenario.ready(signup);
  await signup.mouse.click(640, 760);
  await chord(signup, 'Control', 'Alt', 'KeyY');
  if (!(await waitFor(() => inShadow(signup, 'accessibility-score-value'), { timeout: 20_000 }))) throw new Error('the accessibility check did not open');
  await sleep(1200);
  await shot(signup, lang, '03-accessibility');
  await signup.keyboard.press('Escape');

  // 4. The media downloader over the gallery, on its pictures.
  const gallery = tabs.gallery;
  frame = await scenario.openSwitcher(gallery);
  if (!(await clickFor(() => frame.$('[data-testid="downloads-button"]'), () => frame.$('[data-testid="downloads-popover"]')))) throw new Error('the media downloader did not open');
  await frame.evaluate(() => document.querySelector('[data-testid="downloads-kind"][data-kind="image"]')?.click());
  await waitFor(() => frame.evaluate(() => document.querySelector('[data-testid="downloads-list"]')?.getAttribute('aria-busy') === 'false'
    && [...document.querySelectorAll('[data-testid="downloads-row-image"]')].every((image) => image.complete && image.naturalWidth > 0)), { timeout: 15_000 });
  await frame.evaluate(() => document.querySelector('[data-testid="downloads-row"] [data-testid="downloads-row-check"]')?.click());
  await sleep(600);
  await shot(gallery, lang, '04-media-downloader');
  await closeSwitcher(gallery);

  // 5. The photo editor with a picture open.
  await editor.bringToFront();
  await editor.evaluate(() => { document.querySelector('[data-testid="photo-url"]').value = ''; });
  await editor.type('[data-testid="photo-url"]', `${server.main}/pictures/photo.png`);
  await editor.click('[data-testid="photo-url-open"]');
  await editor.waitForFunction(() => !document.querySelector('[data-testid="photo-editor"]').hidden, { timeout: 20_000 });
  await sleep(1200);
  await shot(editor, lang, '05-photo-editor');

  // 6. The download manager with the finished downloads.
  await manager.bringToFront();
  await waitFor(() => manager.evaluate((count) => document.querySelectorAll('[data-testid="manager-row"], [data-testid="manager-card"]').length >= count, fileCount), { timeout: 10_000 });
  await sleep(800);
  await shot(manager, lang, '06-download-manager');

  // 7. Settings, on its storage view.
  frame = await scenario.openSwitcher(front);
  if (!(await clickFor(() => frame.$('[data-testid="menu-button"]'), () => frame.$('[data-testid="settings-button"]')))) throw new Error('the menu did not open');
  if (!(await clickFor(() => frame.$('[data-testid="settings-button"]'), () => frame.$('[data-testid="settings-tab-storage"]')))) throw new Error('Settings did not open');
  await clickFor(() => frame.$('[data-testid="settings-tab-storage"]'), () => frame.$('[data-testid="settings-storage-row"]'));
  await sleep(900);
  await shot(front, lang, '07-settings-storage');
  await closeSwitcher(front);
}

// ---------------------------------------------------------------- promo tiles
const dataUrl = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`;
function promoPage(lang, { width, height }, withShot) {
  const dictionary = JSON.parse(readFileSync(resolve(ROOT, 'dictionaries', `${lang}.json`), 'utf8'));
  const direction = RIGHT_TO_LEFT.includes(lang) ? 'rtl' : 'ltr';
  const large = width > 1000;
  return `<!doctype html><html lang="${lang}" dir="${direction}"><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
body{display:flex;align-items:center;gap:${large ? 56 : 18}px;padding:0 ${large ? 72 : 28}px;box-sizing:border-box;font-family:system-ui,sans-serif;color:#fff;
background:radial-gradient(circle at 20% 20%,#3b4a8c,#151a33 70%)}
.text{flex:1;min-width:0}
img.icon{width:${large ? 104 : 64}px;height:${large ? 104 : 64}px;display:block;margin-bottom:${large ? 22 : 12}px}
h1{margin:0 0 ${large ? 16 : 8}px;font-size:${large ? 58 : 32}px;letter-spacing:-.01em}
p{margin:0;font-size:${large ? 24 : 15}px;line-height:1.45;color:#d7dcf5}
.shot{width:${Math.round(width * 0.52)}px;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.5);border:1px solid rgba(255,255,255,.15)}
</style></head><body><div class="text"><img class="icon" src="${dataUrl(resolve(ROOT, 'icons', 'icon128.png'))}" alt="">
<h1>Windowful tabs</h1><p>${escape(dictionary.extensionDescription)}</p></div>
${withShot ? `<img class="shot" src="${dataUrl(join(OUT, lang, '01-switcher.png'))}" alt="">` : ''}</body></html>`;
}

async function promoTiles(browser, lang) {
  const page = await browser.newPage();
  for (const [name, size, withShot] of [['promo-small-440x280', { width: 440, height: 280 }, false], ['promo-marquee-1400x560', { width: 1400, height: 560 }, true]]) {
    await page.setViewport(size);
    await page.setContent(promoPage(lang, size, withShot), { waitUntil: 'load' });
    await page.screenshot({ path: join(OUT, lang, `${name}.png`) });
  }
  await page.close();
}

async function storeIcon(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 128, height: 128 });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}img{display:block;margin:16px;width:96px;height:96px}</style><img src="${dataUrl(resolve(ROOT, 'icons', 'icon128.png'))}">`, { waitUntil: 'load' });
  await page.screenshot({ path: join(OUT, 'icon-128.png'), omitBackground: true });
  await page.close();
}

// ---------------------------------------------------------------- run
export async function main(languages = LANGUAGES) {
  const unknown = languages.filter((lang) => !LANGUAGES.includes(lang));
  if (unknown.length) throw new Error(`unknown languages: ${unknown.join(', ')}`);
  const server = await startServers();
  const fileNames = serveDemo(server);
  mkdirSync(DOWNLOADS, { recursive: true });
  const { browser, extension } = await launch({ downloads: DOWNLOADS });
  try {
    const scenario = new Scenario({ browser, extension, server });
    await scenario.skipFirstRun();
    // The downloads the download manager lists, made once.
    for (const name of fileNames) await extension.run((url) => chrome.downloads.download({ url, conflictAction: 'overwrite' }), `${server.main}/files/${name}`);
    await waitFor(() => extension.run((count) => chrome.downloads.search({ state: 'complete' }).then((items) => items.length >= count), fileNames.length), { timeout: 60_000 });
    // The tabs: the start page becomes the first demo page, the others open next to it, then the extension's pages.
    const tabs = {};
    const [first] = await browser.pages();
    for (const { key } of DEMO_PAGES) {
      const page = key === DEMO_PAGES[0].key && first ? first : await browser.newPage();
      await page.setViewport(SIZE);
      await page.goto(`${server.main}/${languages[0]}/${key}`, { waitUntil: 'load' });
      tabs[key] = page;
    }
    const editor = await browser.newPage(), manager = await browser.newPage();
    await editor.setViewport(SIZE);
    await manager.setViewport(SIZE);
    await editor.goto(`chrome-extension://${extension.id}/markup/photo-editor.html`, { waitUntil: 'load' });
    await manager.goto(`chrome-extension://${extension.id}/markup/download.html`, { waitUntil: 'load' });
    for (const lang of languages) {
      console.log(`${lang}…`);
      await shootLanguage({ lang, server, extension, scenario, tabs, editor, manager, fileCount: fileNames.length });
      await promoTiles(browser, lang);
    }
    await storeIcon(browser);
  } finally {
    await browser.close();
    await server.close();
    rmSync(DOWNLOADS, { recursive: true, force: true });
    rmSync(`${DOWNLOADS}-profile`, { recursive: true, force: true });
  }
  const sizes = readdirSync(OUT, { recursive: true }).filter((name) => name.endsWith('.png')).map((name) => statSync(join(OUT, name)).size);
  console.log(`${sizes.length} pictures, ${(sizes.reduce((sum, size) => sum + size, 0) / 1024 / 1024).toFixed(1)} MB in ${OUT}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2).length ? process.argv.slice(2) : LANGUAGES).catch((error) => { console.error(error); process.exit(1); });
}
