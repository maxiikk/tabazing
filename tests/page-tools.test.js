// page-tools.js: what the in-page tools work out (the fonts of a stack, the one shown, an element's selector, the distances
// between two boxes, the styles C copies), and the tools put on a page and taken off it.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let tools;
beforeAll(() => {
  delete window.__tabazingPageTools;
  new Function(readFileSync(resolve(process.cwd(), 'page-tools.js'), 'utf8'))();
  tools = window.__tabazingPageTools;
});
afterEach(() => { tools.stop(); document.body.replaceChildren(); });
const byTestId = (testid) => document.querySelector('[data-testid="' + testid + '"]');
const host = () => byTestId('page-tools-host');

describe('parseFontStack', () => {
  it('the families in order, unquoted, with their spaces tidied; commas inside quotes kept', () => {
    expect(tools.parseFontStack('"Helvetica Neue", Arial,  sans-serif')).toEqual(['Helvetica Neue', 'Arial', 'sans-serif']);
    expect(tools.parseFontStack("'Odd, Name' ,  Segoe   UI")).toEqual(['Odd, Name', 'Segoe UI']);
    expect(tools.parseFontStack('')).toEqual([]);
    expect(tools.parseFontStack(undefined)).toEqual([]);
  });
});

describe('renderedFont', () => {
  // A browser that has only these fonts: text set in any other comes out in the generic font.
  const browserWith = (installed) => (font) => {
    const family = /"([^"]+)"/.exec(font);
    return family && installed.includes(family[1]) ? 100 + family[1].length : 50;
  };
  it('the first family of the stack the browser has (WhatFont’s way)', () => {
    expect(tools.renderedFont('"Fancy Missing", Arial, sans-serif', browserWith(['Arial']))).toBe('Arial');
    expect(tools.renderedFont('Inter, Arial', browserWith(['Inter', 'Arial']))).toBe('Inter');
  });
  it('none of them: the generic one the stack ends with, else nothing', () => {
    expect(tools.renderedFont('"Fancy Missing", monospace', browserWith([]))).toBe('monospace');
    expect(tools.renderedFont('"Fancy Missing"', browserWith([]))).toBe('');
  });
});

describe('cssSelector', () => {
  it('an element’s id when no other has it', () => {
    document.body.innerHTML = '<main><p id="intro" data-testid="intro">Hi</p></main>';
    expect(tools.cssSelector(byTestId('intro'))).toBe('#intro');
  });
  it('else the path down to it, from the nearest unique id, as short as finds just it', () => {
    document.body.innerHTML = '<div id="app"><ul class="list"><li class="item">a</li><li class="item" data-testid="second">b</li></ul></div><div><ul class="list"><li class="item">c</li><li class="item">d</li></ul></div>';
    const second = byTestId('second');
    const selector = tools.cssSelector(second);
    expect(selector).toBe('#app > ul.list > li.item:nth-of-type(2)');
    expect(document.querySelectorAll(selector)).toHaveLength(1);
    expect(document.querySelector(selector)).toBe(second);
  });
  it('leaves out classes made up by build tools and states', () => {
    document.body.innerHTML = '<section><button class="css-1x2y3z is-active primary" data-testid="go">Go</button></section><div><button class="primary">Stop</button></div>';
    expect(tools.cssSelector(byTestId('go'))).toBe('section > button.primary');
  });
  it('a selector every element it makes finds', () => {
    document.body.innerHTML = '<div data-testid="a"><span data-testid="b">1</span><span class="x" data-testid="c">2</span><span class="x" data-testid="d">3</span><a data-testid="e"><b data-testid="f">4</b></a></div><div data-testid="g"><b data-testid="h">5</b></div>';
    for (const element of document.body.querySelectorAll('[data-testid]')) expect(document.querySelectorAll(tools.cssSelector(element)), tools.cssSelector(element)).toEqual(expect.objectContaining({ length: 1, 0: element }));
  });
  it('nothing for what isn’t an element', () => {
    expect(tools.cssSelector(null)).toBe('');
    expect(tools.cssSelector(document.createTextNode('x'))).toBe('');
  });
});

describe('distancesBetween', () => {
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
  it('apart: the gap across and the gap down, drawn where they face each other', () => {
    expect(tools.distancesBetween(box(0, 0, 100, 50), box(140, 0, 60, 50))).toEqual([{ axis: 'x', from: 100, to: 140, at: 25, length: 40 }]);
    expect(tools.distancesBetween(box(0, 0, 100, 50), box(0, 80, 100, 20))).toEqual([{ axis: 'y', from: 50, to: 80, at: 50, length: 30 }]);
    expect(tools.distancesBetween(box(150, 100, 50, 50), box(0, 0, 100, 40)).map(({ axis, length }) => [axis, length])).toEqual([['x', 50], ['y', 60]]);
  });
  it('one inside the other: how far in each edge is', () => {
    const lines = tools.distancesBetween(box(0, 0, 200, 100), box(20, 10, 100, 50));
    expect(lines.map(({ axis, from, to, length }) => [axis, from, to, length])).toEqual([['x', 0, 20, 20], ['x', 120, 200, 80], ['y', 0, 10, 10], ['y', 60, 100, 40]]);
  });
  it('edges that meet: no line of nothing', () => {
    expect(tools.distancesBetween(box(0, 0, 100, 50), box(0, 0, 100, 50))).toEqual([]);
  });
});

describe('stylesText, hexOf, contrastOf', () => {
  it('the CSS C copies: what has a value, under the selector', () => {
    expect(tools.stylesText('#intro', { fontFamily: 'Inter, sans-serif', fontSize: '16px', fontWeight: '400', color: '#112233', padding: '', margin: undefined }))
      .toBe('#intro {\n  font-family: Inter, sans-serif;\n  font-size: 16px;\n  font-weight: 400;\n  color: #112233;\n}');
  });
  it('colours as HEX, the alpha when see-through; WCAG contrast', () => {
    expect(tools.hexOf({ r: 255, g: 0, b: 10 })).toBe('#FF000A');
    expect(tools.hexOf({ r: 0, g: 0, b: 0, a: 0.5 })).toBe('#00000080');
    expect(tools.contrastOf({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 5);
    expect(tools.contrastOf({ r: 119, g: 119, b: 119 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(4.48, 2);
  });
});

describe('cropBox, countWords, markSkippedLevels, outlineMarkdown', () => {
  it('a box on screen in the screenshot’s pixels, kept inside it; one off screen is nothing', () => {
    expect(tools.cropBox({ left: 10.4, top: 20, width: 100, height: 50 }, 2, 1000, 800)).toEqual({ x: 20, y: 40, width: 201, height: 100 });
    expect(tools.cropBox({ left: -50, top: 700, width: 200, height: 300 }, 1, 1000, 800)).toEqual({ x: 0, y: 700, width: 150, height: 100 });
    expect(tools.cropBox({ left: 1200, top: 0, width: 50, height: 50 }, 1, 1000, 800)).toBeNull();
  });
  it('words in any script, not the punctuation between them', () => {
    expect(tools.countWords('Hello, world — it’s 2026!', 'en')).toBe(4);
    expect(tools.countWords('Γεια σου κόσμε', 'el')).toBe(3);
    expect(tools.countWords('', 'en')).toBe(0);
  });
  it('a heading more than one level down from the one before is marked, as is a page that starts below h1', () => {
    const levels = (list) => tools.markSkippedLevels(list.map((level) => ({ level, text: 'h' + level }))).map((heading) => heading.skipped);
    expect(levels([1, 2, 3, 2, 3, 1])).toEqual([false, false, false, false, false, false]);
    expect(levels([1, 3, 4, 2, 4])).toEqual([false, true, false, false, true]);
    expect(levels([2, 3])).toEqual([true, false]);
  });
  it('the outline as a nested Markdown list, the highest level at the left', () => {
    expect(tools.outlineMarkdown([{ level: 2, text: 'Intro' }, { level: 3, text: 'Why' }, { level: 4, text: 'Deep' }, { level: 2, text: 'End' }]))
      .toBe('- Intro\n  - Why\n    - Deep\n- End');
    expect(tools.outlineMarkdown([])).toBe('');
  });
});

describe('on a page', () => {
  it('Edit page text: the whole page editable while it runs, as it was after', () => {
    document.designMode = 'off';
    tools.start({ tool: 'edit', texts: {} });
    expect(document.designMode).toBe('on');
    expect(host().getAttribute('contenteditable')).toBe('false');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.designMode).toBe('off');
    expect(host()).toBeNull();
  });
  it('Page outline: shown over the page; Esc takes it off', () => {
    document.body.innerHTML = '<h1>Title</h1><p>Some words here</p><h3>Deep</h3><img src="a.png">';
    tools.start({ tool: 'outline', texts: {} });
    expect(host()).not.toBeNull();
    expect(tools.running()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host()).toBeNull();
  });
  it('in a closed shadow root, over everything; Esc takes it off', () => {
    tools.start({ tool: 'inspect', texts: { inspect: 'Inspect', close: 'Close (Esc)' } });
    expect(host()).not.toBeNull();
    expect(host().shadowRoot).toBeNull();
    expect(host().style.zIndex).toBe('2147483647');
    expect(tools.running()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host()).toBeNull();
    expect(tools.running()).toBe(false);
  });
  it('started again: one at a time', () => {
    tools.start({ tool: 'measure' });
    tools.start({ tool: 'inspect' });
    expect(document.querySelectorAll('[data-testid="page-tools-host"]')).toHaveLength(1);
  });
  it('the toolbar is one Tab stop and the arrows go along it (the page’s own arrows are left to the tool)', () => {
    const attach = Element.prototype.attachShadow;
    let root = null;
    const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
    try { tools.start({ tool: 'hide', texts: {} }); } finally { spy.mockRestore(); }
    const modes = [...root.querySelectorAll('[data-testid="page-tools-mode"]')];
    expect(modes.filter((mode) => mode.tabIndex === 0)).toEqual([modes.find((mode) => mode.dataset.mode === 'hide')]);
    modes[0].focus();
    const press = (target, key) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }); target.dispatchEvent(event); return event; };
    expect(press(modes[0], 'ArrowRight').defaultPrevented).toBe(true);
    expect(root.activeElement).toBe(modes[1]);
    const buttons = [...modes[0].parentElement.querySelectorAll('button:not([data-testid="page-tools-grip"])')], last = buttons[buttons.length - 1]; // (the grip: a stop of its own)
    press(modes[1], 'End');
    expect(root.activeElement).toBe(last);
    expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([last]);
    expect(press(last, 'ArrowRight').defaultPrevented).toBe(false); // (the end: it stops)
    expect(tools.running()).toBe(true);
    document.body.focus();
    expect(press(document.body, 'ArrowUp').defaultPrevented).toBe(true); // (hiding: a bigger box)
  });
});

describe('hiding, kept after a reload', () => {
  // The tools started on a page with a banner, in their (closed) shadow root; the background's answers faked.
  async function startHiding(options, rules = []) {
    document.body.innerHTML = '<div id="banner">Subscribe now</div><p class="gone">Old</p>';
    const messages = [];
    chrome.runtime.sendMessage.mockImplementation(async (message) => {
      messages.push(message);
      if (message.action === 'hidden-list') return { rules };
      if (message.action === 'hidden-save') return { ok: true, id: 'new-rule' };
      return { ok: true };
    });
    const attach = Element.prototype.attachShadow;
    let root = null;
    const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (shadowOptions) { root = attach.call(this, shadowOptions); return root; });
    try { tools.start({ tool: 'hide', texts: { move: 'Move' }, ...options }); } finally { spy.mockRestore(); }
    await vi.waitFor(() => expect(messages.length > 0 || !options.canKeep).toBe(true));
    const find = (testid) => root.querySelector('[data-testid="' + testid + '"]');
    const findAll = (testid) => [...root.querySelectorAll('[data-testid="' + testid + '"]')];
    const banner = document.getElementById('banner');
    const hideBanner = () => {
      document.elementsFromPoint = () => [banner, document.body, document.documentElement];
      const glass = find('page-tools-glass');
      glass.dispatchEvent(new MouseEvent('pointermove', { clientX: 5, clientY: 5, bubbles: true }));
      glass.dispatchEvent(new MouseEvent('pointerup', { clientX: 5, clientY: 5, button: 0, bubbles: true }));
    };
    return { messages, find, findAll, banner, hideBanner };
  }
  afterEach(() => { delete document.elementsFromPoint; });

  it('what is hidden is kept as a rule for the site; Undo and Show all again forget the rules they bring back', async () => {
    const { messages, find, findAll, banner, hideBanner } = await startHiding({ keepHidden: true, hideScope: 'site', canKeep: true }, [{ id: 'old-rule', selector: 'p.gone' }, { id: 'elsewhere', selector: '#not-here' }]);
    expect(messages[0]).toMatchObject({ action: 'hidden-list' });
    await vi.waitFor(() => expect(find('page-tools-hidden-number').textContent).toBe('1')); // (the kept rule that hides something here)
    expect(find('page-tools-keep-hidden').checked).toBe(true);
    expect(find('page-tools-hide-scope-group').hidden).toBe(false);
    hideBanner();
    expect(banner.style.getPropertyValue('display')).toBe('none');
    expect(messages.find((message) => message.action === 'hidden-save')).toMatchObject({ selector: '#banner', scope: 'site', label: { tag: 'div', text: 'Subscribe now' } });
    expect(find('page-tools-hidden-number').textContent).toBe('2');
    find('page-tools-undo').click();
    expect(banner.style.getPropertyValue('display')).toBe('');
    await vi.waitFor(() => expect(messages.filter((message) => message.action === 'hidden-remove')).toEqual([expect.objectContaining({ ids: ['new-rule'] })]));
    find('page-tools-show-all').click();
    await vi.waitFor(() => expect(messages.filter((message) => message.action === 'hidden-remove').pop()).toMatchObject({ ids: ['old-rule'] }));
    expect(find('page-tools-hidden-number').textContent).toBe('0');
    const [site, page] = findAll('page-tools-hide-scope');
    expect(site.getAttribute('aria-checked')).toBe('true');
    page.click();
    expect(messages.pop()).toMatchObject({ action: 'hidden-settings', hideScope: 'page' });
    expect(page.getAttribute('aria-checked')).toBe('true');
    hideBanner();
    expect(messages.filter((message) => message.action === 'hidden-save').pop()).toMatchObject({ scope: 'page' });
  });

  it('"Keep hidden after reload" off: hidden until the page reloads, as before', async () => {
    const { messages, find, hideBanner } = await startHiding({ keepHidden: true, canKeep: true });
    const keep = find('page-tools-keep-hidden');
    keep.click();
    expect(messages.pop()).toMatchObject({ action: 'hidden-settings', keepHidden: false });
    expect(find('page-tools-hide-scope-group').hidden).toBe(true);
    hideBanner();
    expect(messages.some((message) => message.action === 'hidden-save')).toBe(false);
  });

  it('where nothing can be kept (a private window): no switch, nothing asked or kept', async () => {
    const { messages, find, hideBanner } = await startHiding({ keepHidden: true, canKeep: false });
    expect(find('page-tools-keep-hidden-label').hidden).toBe(true);
    expect(find('page-tools-hide-scope-group').hidden).toBe(true);
    hideBanner();
    expect(messages).toEqual([]);
  });
});

describe('gridColumns', () => {
  it('the columns across the container, gutters between them, the container centred on the screen', () => {
    const columns = tools.gridColumns(1400, { columns: 12, gutter: 24, width: 1200 });
    expect(columns).toHaveLength(12);
    expect(columns[0]).toEqual({ left: 100, width: 78 });
    expect(columns[11].left + columns[11].width).toBeCloseTo(1300);
  });
  it('no width (or one wider than the screen): the whole screen', () => {
    expect(tools.gridColumns(1000, { columns: 4, gutter: 20, width: 0 })[0]).toEqual({ left: 0, width: 235 });
    expect(tools.gridColumns(1000, { columns: 4, gutter: 20, width: 3000 })[0]).toEqual({ left: 0, width: 235 });
  });
  it('gutters too wide for the screen are made smaller; nowhere to draw: none', () => {
    expect(tools.gridColumns(100, { columns: 4, gutter: 50 }).every((column) => column.width > 0)).toBe(true);
    expect(tools.gridColumns(0, { columns: 4, gutter: 10 })).toEqual([]);
  });
});

describe('overflowBy', () => {
  it('how far past the right edge (the left one on a right-to-left page), in whole pixels', () => {
    expect(tools.overflowBy({ left: 10, right: 1030.7 }, 1000)).toBe(30);
    expect(tools.overflowBy({ left: 10, right: 990 }, 1000)).toBe(0);
    expect(tools.overflowBy({ left: -45.5, right: 300 }, 1000, true)).toBe(45);
    expect(tools.overflowBy({ left: -45, right: 1200 }, 1000, true)).toBe(45);
  });
});

describe('pageSlices', () => {
  it('a screen at a time, the last scrolled only as far as the page goes, nothing twice', () => {
    expect(tools.pageSlices(2500, 1000)).toEqual([
      { y: 0, from: 0, to: 1000 },
      { y: 1000, from: 1000, to: 2000 },
      { y: 1500, from: 2000, to: 2500 },
    ]);
  });
  it('at most `limit` of it; a page shorter than the screen is one slice; nothing to picture: none', () => {
    expect(tools.pageSlices(5000, 1000, 1500)).toEqual([{ y: 0, from: 0, to: 1000 }, { y: 1000, from: 1000, to: 1500 }]);
    expect(tools.pageSlices(600, 1000)).toEqual([{ y: 0, from: 0, to: 600 }]);
    expect(tools.pageSlices(0, 1000)).toEqual([]);
    expect(tools.pageSlices(1000, 0)).toEqual([]);
  });
});

describe('metaChecks', () => {
  const statuses = (meta) => Object.fromEntries(tools.metaChecks(meta).map((check) => [check.key, check.status]));
  it('a page with all of it, in good lengths: all good', () => {
    expect(statuses({
      title: 'A title long enough to be a good one', description: 'd'.repeat(120), canonical: 'https://site.test/', lang: 'en',
      viewport: 'width=device-width', robots: 'index, follow', openGraphTitle: 'Title', openGraphImage: 'https://site.test/a.png',
    })).toEqual({ title: 'good', description: 'good', canonical: 'good', lang: 'good', viewport: 'good', robots: 'good', openGraph: 'good' });
  });
  it('missing: bad for what breaks a page (title, language, viewport), a warning for the rest; too short, noindex: warnings', () => {
    expect(statuses({})).toEqual({ title: 'bad', description: 'warn', canonical: 'warn', lang: 'bad', viewport: 'bad', robots: 'good', openGraph: 'warn' });
    expect(statuses({ title: 'Short', description: 'Short', robots: 'NOINDEX', openGraphTitle: 'Only a title' }))
      .toMatchObject({ title: 'warn', description: 'warn', robots: 'warn', openGraph: 'warn' });
  });
  it('lengths count characters, not code units', () => {
    expect(tools.metaChecks({ title: '😀😀' })[0].length).toBe(2);
  });
});

describe('cleanGrid', () => {
  it('whole numbers in range kept (rounded); anything else: the default', () => {
    expect(tools.cleanGrid({ columns: '6', gutter: 15.6, width: 0 })).toEqual({ columns: 6, gutter: 16, width: 0 });
    expect(tools.cleanGrid({ columns: 0, gutter: -1, width: 99999 })).toEqual({ columns: 12, gutter: 24, width: 1200 });
    expect(tools.cleanGrid(null)).toEqual({ columns: 12, gutter: 24, width: 1200 });
  });
});

describe('the layout debugger', () => {
  it('outlines the page’s boxes until it is stopped, and starts with the grid kept from last time', async () => {
    await chrome.storage.local.set({ layoutGrid: { columns: 6, gutter: 30, width: 900 } });
    tools.start({ tool: 'layout', texts: {} });
    expect(document.querySelector('[data-testid="page-tools-layout-style"]').textContent).toContain('outline');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tools.running()).toBe(true);
    tools.stop();
    expect(document.querySelector('[data-testid="page-tools-layout-style"]')).toBeNull();
  });
});