// highlighter.js (the page's highlights, the selection's toolbar, a highlight's popover, the panel) and highlight-hook.js
// (on every page: waits for a selection or Alt+Shift+H / L). Both are classic content scripts: their sources run in the
// jsdom window, the highlighter after highlightAnchoring() as the background injects it. jsdom has no CSS Custom Highlight
// API, so the highlights are drawn as elements (as in a browser without it); one test stands one in.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE } from '../utils/constants.js';
import { highlightAnchoring } from '../utils/highlights.js';
import { selectionInsights } from '../utils/selection-insights.js';

const SOURCE = readFileSync(resolve(process.cwd(), 'highlighter.js'), 'utf8');
const HOOK_SOURCE = readFileSync(resolve(process.cwd(), 'highlight-hook.js'), 'utf8');
const TEXTS = { toolbar: 'Highlight', addNote: 'Add a note', copy: 'Copy', copyLink: 'Copy with link', removed: 'Highlight deleted', undo: 'Undo', panel: 'Page highlights', colors: {} };
const item = (more) => ({ id: 'first001', color: 'yellow', exact: 'brown fox', prefix: 'The quick ', suffix: ' jumps', start: 10, end: 19, note: '', t: 1, ...more });

let state; // what the background answers to 'state'
let root; // the highlighter's closed shadow root
const sent = () => chrome.runtime.sendMessage.mock.calls.map(([message]) => message);
const actions = () => sent().map((message) => message.action);
const find = (testid) => root.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid) => [...root.querySelectorAll(`[data-testid="${testid}"]`)];
const marks = () => [...document.querySelectorAll('windowful-highlight')];
const settle = async (milliseconds = 0) => { await vi.advanceTimersByTimeAsync(milliseconds); };
async function load() {
  const attach = Element.prototype.attachShadow;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  highlightAnchoring(true);
  selectionInsights(true);
  try { new Function(SOURCE)(); } finally { spy.mockRestore(); }
  await settle();
}
function select(text) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.data.indexOf(text);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    return range;
  }
  throw new Error('not on the page: ' + text);
}
const mouseUp = async () => { document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })); await settle(); };
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
const keyDown = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  document.body.innerHTML = '<p>The quick <b>brown</b> fox jumps over the lazy dog.</p><p>Second paragraph here.</p>';
  state = { items: [], texts: TEXTS, toolbar: true, dir: 'ltr', lang: 'en', note: '', watch: 5000 };
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.action === 'state') return structuredClone(state);
    if (message.action === 'add') return { item: message.item };
    if (message.action === 'remove') return { removed: state.items.filter((x) => message.ids.includes(x.id)) };
    return {};
  });
});
afterEach(() => {
  if (window.__tabazingHighlighter) window.__tabazingHighlighter.stop();
  if (window.__tabazingHighlightHook) { window.__tabazingHighlightHook.stop(); delete window.__tabazingHighlightHook; }
  window.getSelection().removeAllRanges();
  vi.useRealTimers();
});

it('both scripts send the message type the background listens for', () => {
  for (const source of [SOURCE, HOOK_SOURCE]) expect(source).toContain(`const HIGHLIGHT = '${MESSAGE.HIGHLIGHT}';`);
});

describe('restored', () => {
  it('draws the page’s highlights as it starts, across elements, without changing its text; a second copy does nothing', async () => {
    state.items = [item({ note: 'mine' })];
    await load();
    expect(actions()).toEqual(['state']);
    expect(marks().map((mark) => [mark.textContent, mark.dataset.id, mark.dataset.color, 'note' in mark.dataset])).toEqual([['brown', 'first001', 'yellow', true], [' fox', 'first001', 'yellow', true]]);
    expect(document.body.textContent).toBe('The quick brown fox jumps over the lazy dog.Second paragraph here.');
    new Function(SOURCE)();
    expect(marks()).toHaveLength(2);
    expect(actions()).toEqual(['state']);
  });

  it('finds one that moved, and one whose text the page brings in late (for a while)', async () => {
    document.body.innerHTML = '<p>Intro. The quick brown fox jumps.</p>';
    state.items = [item(), item({ id: 'late0001', exact: 'loaded later', prefix: '', suffix: '', start: 200, end: 212 })];
    await load();
    expect(marks().map((mark) => mark.textContent)).toEqual(['brown fox']);
    document.body.append(Object.assign(document.createElement('p'), { textContent: 'Some text loaded later on.' }));
    await settle(500);
    expect(marks().map((mark) => mark.textContent)).toEqual(['brown fox', 'loaded later']);
  });

  it('with the CSS Custom Highlight API: painted without touching the page’s elements', async () => {
    const highlights = new Map();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal('Highlight', class extends Set { priority = 0; });
    try {
      state.items = [item({ color: 'blue' })];
      await load();
      expect(marks()).toEqual([]);
      expect([...highlights.get('windowful-blue')].map((range) => range.toString())).toEqual(['brown fox']);
      state.items = [item({ color: '#a0b1c2' })];
      chrome.storage.onChanged._emit({ highlights: { newValue: {} } }, 'local');
      await settle(200);
      expect(highlights.get('windowful-blue').size).toBe(0);
      expect([...highlights.get('windowful-custom-a0b1c2')].map((range) => range.toString())).toEqual(['brown fox']);
      expect(sent().filter((message) => message.action === 'colors').map((message) => message.colors)).toEqual([['#a0b1c2']]);
      window.__tabazingHighlighter.stop();
      expect(highlights.size).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });

  it('a change to the page’s highlights elsewhere (the switcher) is drawn; stop() takes all of it away', async () => {
    state.items = [item()];
    await load();
    state.items = [item({ color: 'green' }), item({ id: 'second01', exact: 'lazy dog', prefix: 'over the ', suffix: '.', start: 35, end: 43 })];
    chrome.storage.onChanged._emit({ highlights: { newValue: {} } }, 'local');
    await settle(200);
    expect(marks().map((mark) => [mark.textContent, mark.dataset.color])).toEqual([['brown', 'green'], [' fox', 'green'], ['lazy dog', 'yellow']]);
    state.items = [];
    chrome.storage.onChanged._emit({ highlights: { newValue: {} } }, 'local');
    await settle(200);
    expect(marks()).toEqual([]);
    window.__tabazingHighlighter.stop();
    expect(document.querySelector('windowful-highlighter')).toBe(null);
    expect(window.__tabazingHighlighter).toBeUndefined();
    expect(document.body.innerHTML).toBe('<p>The quick <b>brown</b> fox jumps over the lazy dog.</p><p>Second paragraph here.</p>');
  });
});

describe('the toolbar', () => {
  it('shows as text is selected; a colour highlights it and keeps it with the quote and the text around it', async () => {
    await load();
    select('lazy dog');
    await mouseUp();
    expect(find('highlight-toolbar').getAttribute('role')).toBe('toolbar');
    expect(findAll('highlight-toolbar-color').map((button) => button.dataset.color)).toEqual(['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'cyan', 'green', 'grey']);
    await click(findAll('highlight-toolbar-color')[5]);
    expect(find('highlight-toolbar')).toBe(null);
    expect(marks().map((mark) => [mark.textContent, mark.dataset.color])).toEqual([['lazy dog', 'blue']]);
    expect(window.getSelection().isCollapsed).toBe(true);
    const added = sent().find((message) => message.action === 'add');
    expect(added).toMatchObject({ type: MESSAGE.HIGHLIGHT, title: document.title, item: { color: 'blue', exact: 'lazy dog', prefix: ' quick brown fox jumps over the ', suffix: '.Second paragraph here.', start: 35, end: 43, note: '' } });
  });

  it('a colour of one’s own: chosen in the picker drawn in the page (its code typed, or its shades), styled by the background once, then offered beside the others', async () => {
    state.texts = { ...TEXTS, customColor: 'Custom colour', pickColor: 'Choose a colour…', useColor: 'Use this colour', colorHex: 'Colour code' };
    await load();
    select('lazy dog');
    await mouseUp();
    const pick = find('highlight-toolbar-pick');
    expect([pick.getAttribute('aria-label'), pick.getAttribute('aria-expanded')]).toEqual(['Choose a colour…', 'false']);
    await click(pick);
    expect(pick.getAttribute('aria-expanded')).toBe('true');
    expect(find('highlight-toolbar').contains(find('highlight-color-panel'))).toBe(true);
    const field = find('highlight-color-hex');
    expect([field.value, field.getAttribute('aria-label')]).toEqual(['#ff7a00', 'Colour code']);
    window.getSelection().removeAllRanges(); // (as the page's selection goes when its field is clicked)
    field.value = 'nope';
    await click(find('highlight-color-apply'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(marks()).toEqual([]);
    field.value = '12AB34';
    field.dispatchEvent(new Event('input'));
    expect(find('highlight-color-preview').style.getPropertyValue('--swatch')).toBe('#12ab34');
    keyDown(field, 'Enter');
    await settle();
    expect(find('highlight-toolbar')).toBe(null);
    expect(marks().map((mark) => [mark.textContent, mark.dataset.color])).toEqual([['lazy dog', '#12ab34']]);
    expect(sent().find((message) => message.action === 'add')).toMatchObject({ item: { color: '#12ab34', exact: 'lazy dog' } });
    expect(sent().filter((message) => message.action === 'colors')).toEqual([{ type: MESSAGE.HIGHLIGHT, action: 'colors', colors: ['#12ab34'] }]);
    select('quick');
    await mouseUp();
    const own = findAll('highlight-toolbar-color').at(-1);
    expect([own.dataset.color, own.getAttribute('aria-label')]).toEqual(['#12ab34', 'Custom colour']);
    await click(own);
    expect(marks().filter((mark) => mark.dataset.color === '#12ab34').map((mark) => mark.textContent)).toEqual(['quick', 'lazy dog']);
    expect(sent().filter((message) => message.action === 'colors')).toHaveLength(1);
  });

  it('the picker’s shades: arrows move in the field of shades, the hue slider turns it, Enter takes it; Esc closes only the picker', async () => {
    await load();
    select('quick');
    await mouseUp();
    await click(find('highlight-toolbar-pick'));
    const pad = find('highlight-color-pad');
    const hue = find('highlight-color-hue');
    hue.value = '240';
    hue.dispatchEvent(new Event('input'));
    for (let i = 0; i < 50; i++) keyDown(pad, 'ArrowRight'); // (saturation all the way)
    for (let i = 0; i < 50; i++) keyDown(pad, 'ArrowUp'); // (brightness all the way)
    expect([find('highlight-color-hex').value, pad.getAttribute('aria-valuetext')]).toEqual(['#0000ff', '#0000ff']);
    keyDown(pad, 'Escape');
    expect(find('highlight-color-panel')).toBe(null);
    expect(find('highlight-toolbar')).not.toBe(null);
    expect(root.activeElement).toBe(find('highlight-toolbar-pick'));
    await click(find('highlight-toolbar-pick'));
    find('highlight-color-hue').value = '120';
    find('highlight-color-hue').dispatchEvent(new Event('input'));
    keyDown(find('highlight-color-pad'), 'Enter');
    await settle();
    expect(sent().find((message) => message.action === 'add')).toMatchObject({ item: { exact: 'quick' } });
    expect(marks()[0].dataset.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(find('highlight-toolbar')).toBe(null);
  });

  it('the colours of one’s own used lately (on any page, says the background): the first offered from the start, all of them in the picker', async () => {
    state.customs = ['#336699', '#aa0000'];
    await load();
    select('quick');
    await mouseUp();
    expect(findAll('highlight-toolbar-color').map((button) => button.dataset.color).at(-1)).toBe('#336699');
    await click(find('highlight-toolbar-pick'));
    expect(find('highlight-color-hex').value).toBe('#336699');
    expect(findAll('highlight-color-recent-swatch').map((button) => button.getAttribute('aria-label'))).toEqual(['#336699', '#aa0000']);
    await click(findAll('highlight-color-recent-swatch')[1]);
    expect(marks().map((mark) => [mark.textContent, mark.dataset.color])).toEqual([['quick', '#aa0000']]);
  });

  it('Esc hides it; ← → Home End move along its buttons; it doesn’t show when Settings say so', async () => {
    await load();
    select('quick');
    await mouseUp();
    const buttons = [...find('highlight-toolbar').querySelectorAll('button')];
    buttons[0].focus();
    keyDown(buttons[0], 'ArrowRight');
    expect(root.activeElement).toBe(buttons[1]);
    keyDown(buttons[1], 'End');
    expect(root.activeElement).toBe(buttons.at(-1));
    keyDown(buttons.at(-1), 'ArrowRight');
    expect(root.activeElement).toBe(buttons[0]);
    keyDown(document, 'Escape');
    expect(find('highlight-toolbar')).toBe(null);
    window.__tabazingHighlighter.stop();
    state.toolbar = false;
    await load();
    select('quick');
    await mouseUp();
    expect(find('highlight-toolbar')).toBe(null);
  });

  it('a page whose highlights are full: what was drawn goes again and a toast says why', async () => {
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.action === 'state' ? structuredClone(state) : message.action === 'add' ? { full: true } : {}));
    state.texts = { ...TEXTS, full: 'This page has as many highlights as it can keep' };
    await load();
    select('lazy dog');
    await mouseUp();
    await click(findAll('highlight-toolbar-color')[0]);
    expect(marks()).toEqual([]);
    expect(find('highlight-toast').textContent).toBe('This page has as many highlights as it can keep');
  });
});

describe('the selection’s tools', () => {
  const answers = {}; // what the background answers, by action
  let clipboard;
  beforeEach(() => {
    for (const key of Object.keys(answers)) delete answers[key];
    const reply = chrome.runtime.sendMessage.getMockImplementation();
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.action in answers ? structuredClone(answers[message.action]) : reply(message)));
    clipboard = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboard }, configurable: true });
  });
  afterEach(() => {
    delete navigator.clipboard;
    for (const name of ['Translator', 'speechSynthesis', 'SpeechSynthesisUtterance']) delete globalThis[name];
  });
  const showFor = async (text) => { select(text); await mouseUp(); };
  const toolButtons = () => [...find('highlight-toolbar').children].filter((child) => child.nodeName === 'BUTTON').map((button) => button.dataset.testid);

  it('after the colours, note and copies: Translate, Ask, Search, Read aloud (where the browser speaks), More; Search looks the text up', async () => {
    await load();
    await showFor('lazy dog');
    expect(toolButtons().slice(-5)).toEqual(['highlight-toolbar-link', 'highlight-toolbar-translate', 'highlight-toolbar-ask', 'highlight-toolbar-search', 'highlight-toolbar-more']);
    expect(['translate', 'ask', 'more'].map((name) => find('highlight-toolbar-' + name).getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    await click(find('highlight-toolbar-search'));
    expect(find('highlight-toolbar')).toBe(null);
    expect(sent().find((message) => message.action === 'search')).toEqual({ type: MESSAGE.HIGHLIGHT, action: 'search', text: 'lazy dog' });
    globalThis.speechSynthesis = { getVoices: () => [] };
    globalThis.SpeechSynthesisUtterance = function () {};
    await showFor('quick');
    expect(toolButtons().at(-2)).toBe('highlight-toolbar-speak');
  });

  it('what the selection is, under its buttons: a colour in other notations, money in your currency at the day’s rate; copied with a click; off in Settings', async () => {
    document.body.innerHTML = '<p>Paint it #ff7a00 now.</p><p>It costs $120 today.</p>';
    answers.rate = { value: 110.4, to: 'EUR', note: 'Rate of 3 Dec 2026' };
    await load();
    await showFor('#ff7a00');
    const [color] = findAll('highlight-insight');
    expect([color.dataset.kind, find('highlight-insight-value').textContent]).toEqual(['color', 'rgb(255 122 0) · hsl(29 100% 50%)']);
    expect(find('highlight-insight-swatch').style.getPropertyValue('--swatch')).toBe('#ff7a00');
    await click(find('highlight-insight-copy'));
    expect(clipboard).toHaveBeenCalledWith('rgb(255 122 0)');
    expect(find('highlight-toolbar')).toBe(null);
    await showFor('$120');
    expect(sent().find((message) => message.action === 'rate')).toMatchObject({ amount: 120, currency: 'USD' });
    expect([find('highlight-insight-value').textContent, find('highlight-insight-value').title, find('highlight-insight-caption').textContent]).toEqual(['≈ €110', 'Rate of 3 Dec 2026', '$120']);
    window.__tabazingHighlighter.stop();
    state.insights = false;
    await load();
    await showFor('$120');
    expect(find('highlight-insights')).toBe(null);
  });

  it('a token: what it says, when it expires, its claims in a sheet opened from the keyboard', async () => {
    const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMiLCJleHAiOjE5MDAwMDAwMDB9.signature';
    document.body.innerHTML = `<p>Token ${token} here.</p>`;
    state.texts = { ...TEXTS, expires: 'Expires', expired: 'Expired' };
    await load();
    await showFor(token);
    expect(find('highlight-insight-value').textContent).toBe('HS256 · sub 123');
    expect(find('highlight-insight-caption').textContent).toMatch(/^Expires/);
    await click(find('highlight-insight-details'));
    expect(find('highlight-insight-detail').textContent).toContain('"sub": "123"');
    expect(root.activeElement).toBe(find('highlight-insight-detail'));
    keyDown(find('highlight-insight-detail'), 'Escape');
    expect(find('highlight-insight-detail')).toBe(null);
    expect(root.activeElement).toBe(find('highlight-insight-details'));
    expect(find('highlight-toolbar')).not.toBe(null);
  });

  it('Translate on the device: from the text’s language into the one chosen (kept for next time), or on the web', async () => {
    const translate = vi.fn(async (text) => `«${text}»`);
    globalThis.Translator = { availability: vi.fn(async () => 'available'), create: vi.fn(async () => ({ translate })) };
    Object.assign(state, { languages: ['de', 'en', 'fr'], translateTo: 'de' });
    await load();
    await showFor('lazy dog');
    await click(find('highlight-toolbar-translate'));
    expect(find('highlight-toolbar-translate').getAttribute('aria-expanded')).toBe('true');
    expect(findAll('highlight-translate-language').map((option) => option.value).sort()).toEqual(['de', 'en', 'fr']);
    expect(find('highlight-translate-to').value).toBe('de');
    expect(find('highlight-translate-result').textContent).toBe('«lazy dog»');
    expect(Translator.create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'de' }));
    find('highlight-translate-to').value = 'fr';
    find('highlight-translate-to').dispatchEvent(new Event('change'));
    await settle();
    expect(sent().find((message) => message.action === 'translateTo')).toMatchObject({ to: 'fr' });
    expect(Translator.create).toHaveBeenLastCalledWith(expect.objectContaining({ targetLanguage: 'fr' }));
    await click(find('highlight-translate-copy'));
    expect(clipboard).toHaveBeenCalledWith('«lazy dog»');
    await showFor('quick');
    await click(find('highlight-toolbar-translate'));
    expect(find('highlight-translate-to').value).toBe('fr');
    await click(find('highlight-translate-web'));
    expect(sent().filter((message) => message.action === 'translate')).toEqual([{ type: MESSAGE.HIGHLIGHT, action: 'translate', text: 'quick', to: 'fr' }]);
  });

  it('Translate where the browser can’t: Google Translate, at once; a pair it can’t do says so', async () => {
    await load();
    await showFor('lazy dog');
    await click(find('highlight-toolbar-translate'));
    expect(find('highlight-toolbar')).toBe(null);
    expect(sent().find((message) => message.action === 'translate')).toEqual({ type: MESSAGE.HIGHLIGHT, action: 'translate', text: 'lazy dog' });
    globalThis.Translator = { availability: vi.fn(async () => 'unavailable'), create: vi.fn() };
    Object.assign(state, { languages: ['de', 'en'], translateTo: 'de' });
    state.texts = { ...TEXTS, translateUnavailable: 'Can’t on this device' };
    window.__tabazingHighlighter.stop();
    await load();
    await showFor('quick');
    await click(find('highlight-toolbar-translate'));
    expect(find('highlight-translate-result').textContent).toBe('Can’t on this device');
    expect(Translator.create).not.toHaveBeenCalled();
  });

  it('Ask: a ready question, or one typed and sent with Enter (the field takes the focus); nothing without one', async () => {
    state.texts = { ...TEXTS, askKinds: { explain: 'Explain', summarize: 'Summarise', check: 'Fact-check' } };
    await load();
    await showFor('lazy dog');
    await click(find('highlight-toolbar-ask'));
    expect(findAll('highlight-ask-kind').map((chip) => [chip.dataset.kind, chip.textContent])).toEqual([['explain', 'Explain'], ['summarize', 'Summarise'], ['check', 'Fact-check']]);
    const input = find('highlight-ask-input');
    expect(root.activeElement).toBe(input);
    keyDown(input, 'Enter');
    expect(find('highlight-toolbar')).not.toBe(null);
    input.value = 'Why lazy?';
    keyDown(input, 'Enter');
    await settle();
    expect(find('highlight-toolbar')).toBe(null);
    await showFor('quick');
    await click(find('highlight-toolbar-ask'));
    await click(findAll('highlight-ask-kind')[1]);
    expect(sent().filter((message) => message.action === 'ask')).toEqual([
      { type: MESSAGE.HIGHLIGHT, action: 'ask', kind: 'question', text: 'lazy dog', question: 'Why lazy?' },
      { type: MESSAGE.HIGHLIGHT, action: 'ask', kind: 'summarize', text: 'quick', question: '' },
    ]);
  });

  it('More: a menu (↑ ↓) to keep it as a snippet (then edit it), copy it as a Markdown quote, search the site; and its words counted', async () => {
    answers.stats = { text: '2 words' };
    answers.snippet = { id: 'snippet1' };
    state.texts = { ...TEXTS, snippetSaved: 'Saved as a snippet', snippetEdit: 'Edit', markdownCopied: 'Quote copied', snippet: 'Save as a snippet', markdown: 'Copy as Markdown', searchSite: 'Search this site' };
    await load();
    await showFor('lazy dog');
    await click(find('highlight-toolbar-more'));
    expect(find('highlight-more-menu').getAttribute('role')).toBe('menu');
    expect(sent().find((message) => message.action === 'stats')).toMatchObject({ words: 2, characters: 8 });
    expect(find('highlight-more-stats').textContent).toBe('2 words');
    expect(root.activeElement).toBe(find('highlight-more-snippet'));
    keyDown(find('highlight-more-snippet'), 'ArrowUp'); // (a menu: round from the first to the last)
    expect(root.activeElement).toBe(find('highlight-more-site'));
    keyDown(find('highlight-more-site'), 'c'); // (the item whose name starts with the letter typed)
    expect(root.activeElement).toBe(find('highlight-more-markdown'));
    keyDown(find('highlight-more-markdown'), 'ArrowUp');
    expect(root.activeElement).toBe(find('highlight-more-snippet'));
    keyDown(find('highlight-more-snippet'), 'ArrowDown');
    expect(root.activeElement).toBe(find('highlight-more-markdown'));
    await click(find('highlight-more-markdown'));
    expect(clipboard.mock.calls[0][0]).toMatch(/^> lazy dog\n>\n> — \[.+\]\(.+\)$/);
    expect(find('highlight-toast').textContent).toBe('Quote copied');
    await showFor('quick');
    await click(find('highlight-toolbar-more'));
    await click(find('highlight-more-snippet'));
    expect(sent().find((message) => message.action === 'snippet')).toMatchObject({ text: 'quick' });
    expect(find('highlight-toast').firstChild.textContent).toBe('Saved as a snippet');
    await click(find('highlight-toast-edit'));
    expect(sent().find((message) => message.action === 'snippets')).toMatchObject({ id: 'snippet1' });
    await showFor('quick');
    await click(find('highlight-toolbar-more'));
    await click(find('highlight-more-site'));
    expect(sent().filter((message) => message.action === 'search').at(-1)).toMatchObject({ text: 'quick', site: true });
  });

  it('Read aloud: a sentence at a time in the text’s language, a pill to pause, change the speed (from that sentence) and stop', async () => {
    const utterances = [];
    globalThis.SpeechSynthesisUtterance = class extends EventTarget { constructor(text) { super(); this.text = text; } };
    globalThis.speechSynthesis = {
      paused: false, getVoices: () => [{ lang: 'de-DE', localService: true }, { lang: 'en-US', localService: false }, { lang: 'en-GB', localService: true }],
      speak: vi.fn((utterance) => utterances.push(utterance)), cancel: vi.fn(), pause: vi.fn(), resume: vi.fn(),
    };
    const rect = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = () => ({ top: 10, bottom: 20, width: 10, height: 10 });
    state.texts = { ...TEXTS, pause: 'Pause', resume: 'Resume' };
    try {
      document.body.innerHTML = '<p>First one here. Second one there.</p><p>Last block.</p>';
      await load();
      const [first, last] = [...document.querySelectorAll('p')].map((paragraph) => paragraph.firstChild);
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, 4);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      await mouseUp();
      await click(find('highlight-toolbar-speak'));
      expect(find('highlight-toolbar')).toBe(null);
      expect(utterances.map((utterance) => [utterance.text, utterance.lang, utterance.voice && utterance.voice.lang, utterance.rate])).toEqual([['First one here.', 'en-US', 'en-GB', 1]]);
      utterances[0].dispatchEvent(new Event('end'));
      expect(utterances.at(-1).text).toBe('Second one there.');
      await click(find('highlight-reader-pause'));
      expect(speechSynthesis.pause).toHaveBeenCalled();
      expect(find('highlight-reader-pause').getAttribute('aria-label')).toBe('Resume');
      await click(find('highlight-reader-speed'));
      expect(find('highlight-reader-speed').textContent).toBe('1.25×');
      expect(utterances).toHaveLength(2);
      await click(find('highlight-reader-pause'));
      expect(utterances.map((utterance) => [utterance.text, utterance.rate]).at(-1)).toEqual(['Second one there.', 1.25]);
      utterances.at(-1).dispatchEvent(new Event('end'));
      expect(utterances.at(-1).text).toBe('Last');
      await click(find('highlight-reader-stop'));
      expect(find('highlight-reader')).toBe(null);
      utterances.at(-1).dispatchEvent(new Event('end'));
      expect(utterances).toHaveLength(4);
    } finally {
      if (rect) Range.prototype.getBoundingClientRect = rect; else delete Range.prototype.getBoundingClientRect;
    }
  });
});

describe('a highlight’s popover', () => {
  it('opens on a click on it: another colour; delete, then Undo puts it back', async () => {
    state.items = [item()];
    await load();
    await click(marks()[0]);
    expect(find('highlight-popover')).not.toBe(null);
    expect(findAll('highlight-popover-color').map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', ...Array(8).fill('false')]);
    await click(findAll('highlight-popover-color')[4]);
    expect(marks().map((mark) => mark.dataset.color)).toEqual(['purple', 'purple']);
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ id: 'first001', color: 'purple' });
    await click(find('highlight-popover-delete'));
    expect(marks()).toEqual([]);
    expect(sent().find((message) => message.action === 'remove')).toMatchObject({ ids: ['first001'] });
    expect(find('highlight-toast').textContent).toContain('Highlight deleted');
    await click(find('highlight-toast-undo'));
    expect(marks().map((mark) => mark.textContent)).toEqual(['brown', ' fox']);
    expect(sent().find((message) => message.action === 'restore')).toMatchObject({ items: [{ id: 'first001' }] });
  });

  it('one in a colour of one’s own: that colour is offered, pressed; the picker changes it to another', async () => {
    state.items = [item({ color: '#a0b1c2' })];
    await load();
    await click(marks()[0]);
    const own = findAll('highlight-popover-color').at(-1);
    expect([own.dataset.color, own.getAttribute('aria-pressed')]).toEqual(['#a0b1c2', 'true']);
    await click(find('highlight-popover-pick'));
    const panel = find('highlight-color-panel');
    expect(panel.previousElementSibling).toBe(find('highlight-popover-colors')); // (under the colours)
    const field = find('highlight-color-hex');
    expect(field.value).toBe('#a0b1c2');
    field.value = '#0F0F0F';
    await click(find('highlight-color-apply'));
    expect(marks().map((mark) => mark.dataset.color)).toEqual(['#0f0f0f', '#0f0f0f']);
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ id: 'first001', color: '#0f0f0f' });
    expect(findAll('highlight-popover-color').at(-1).getAttribute('aria-pressed')).toBe('true');
  });

  it('its note: written in the popover, saved with Enter', async () => {
    state.items = [item()];
    await load();
    await click(marks()[0]);
    await click(find('highlight-popover-note'));
    const box = find('highlight-popover-note-box');
    box.value = '  worth a look  ';
    keyDown(box, 'Enter');
    expect(find('highlight-popover')).toBe(null);
    expect(sent().find((message) => message.action === 'update')).toMatchObject({ id: 'first001', note: 'worth a look' });
    expect('note' in marks()[0].dataset).toBe(true);
  });
});

it('the panel: the page’s highlights in their order and its note; a lost one listed as such', async () => {
  state.items = [item({ id: 'second01', exact: 'lazy dog', prefix: 'over the ', suffix: '.', start: 35, end: 43, note: 'a dog' }), item(), item({ id: 'gone0001', exact: 'not on this page any more', start: 0, end: 25 })];
  state.note = 'Read again';
  state.watch = 0;
  await load();
  window.__tabazingHighlighter.run('panel');
  await settle();
  expect(find('highlights-panel-count').textContent).toBe('3');
  expect(find('highlights-panel-note').value).toBe('Read again');
  expect(findAll('highlights-panel-item').map((row) => row.dataset.id)).toEqual(['first001', 'second01']);
  expect(findAll('highlights-panel-orphan').map((row) => row.textContent)).toEqual(['not on this page any more']);
  find('highlights-panel-note').value = 'Read twice';
  find('highlights-panel-note').dispatchEvent(new Event('input'));
  await settle(800);
  expect(sent().find((message) => message.action === 'note')).toMatchObject({ text: 'Read twice' });
});

describe('highlight-hook.js', () => {
  // jsdom's events are untrusted and isTrusted can't be redefined on them: the hook's listeners get a view saying true.
  const trusted = (event, path) => new Proxy({}, {
    get: (unused, property) => (property === 'isTrusted' ? true : property === 'composedPath' && path ? () => path : typeof event[property] === 'function' ? event[property].bind(event) : event[property]),
  });
  const hook = () => window.__tabazingHighlightHook;
  beforeEach(() => { new Function(HOOK_SOURCE)(); });

  it('text selected with the mouse asks for the highlighter and its toolbar, unless Settings say only when asked', async () => {
    select('quick');
    hook().onSelect(trusted(new MouseEvent('mouseup', { button: 0 })));
    await settle();
    expect(sent()).toEqual([{ type: MESSAGE.HIGHLIGHT, action: 'load', then: 'toolbar' }]);
    chrome.runtime.sendMessage.mockClear();
    hook().onSelect(new MouseEvent('mouseup', { button: 0 })); // (the page's own: not real input)
    await chrome.storage.local.set({ prefs: { highlightToolbar: false } });
    hook().onSelect(trusted(new MouseEvent('mouseup', { button: 0 })));
    await settle();
    expect(sent()).toEqual([]);
  });

  it('a selection made just before the highlighter came in (a page with highlights, just loaded) gets its toolbar from it', async () => {
    select('quick');
    hook().onSelect(trusted(new MouseEvent('mouseup', { button: 0 })));
    const run = vi.fn();
    window.__tabazingHighlighter = { alive: () => true, run, stop: () => { delete window.__tabazingHighlighter; } }; // (in while the hook read the settings)
    await settle();
    expect(run).toHaveBeenCalledWith('toolbar');
    expect(sent()).toEqual([]);
  });

  it('Alt+Shift+H highlights what is selected, Alt+Shift+L the panel; not while typing, nor with the page keys off', async () => {
    const press = (code, target) => {
      const event = new KeyboardEvent('keydown', { code, altKey: true, shiftKey: true, cancelable: true });
      hook().onKey(trusted(event, target && [target]));
      return event;
    };
    expect(press('KeyH').defaultPrevented).toBe(false); // (nothing selected)
    select('quick');
    expect(press('KeyH').defaultPrevented).toBe(true);
    press('KeyL');
    press('KeyL', document.createElement('textarea'));
    await settle();
    expect(sent().map((message) => message.then)).toEqual(['highlight', 'panel']);
    await chrome.storage.local.set({ prefs: { pageKeys: false } });
    hook().onKey(trusted(new KeyboardEvent('keydown', { key: 'Alt' })));
    await settle();
    expect(press('KeyL').defaultPrevented).toBe(false);
  });
});
