import { describe, it, expect, afterEach } from 'vitest';

const { selectorFor, labelFor, isStableId, isStableClass, escapeIdentifier, escapeString } = globalThis.__tabazingElementSelector;

// Pages are built from references (no lookups: a test attribute would change what the selector is made of).
function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
const page = (...children) => { document.body.append(...children); };
const findsJust = (selector, node, root = document) => {
  const found = root.querySelectorAll(selector);
  return found.length === 1 && found[0] === node;
};
afterEach(() => { document.body.replaceChildren(); });

describe('isStableId', () => {
  it('keeps the ids a page writes', () => {
    for (const id of ['header', 'main-nav', 'cookie_banner', 'sidebar2', 'step-3', 'app']) expect(isStableId(id)).toBe(true);
  });
  it('leaves out ids a framework or a build made up', () => {
    for (const id of [':r1:', '«r2»', 'ember1234', 'ember12', 'radix-:R1:', 'headlessui-menu-button-1', 'mui-42', 'ext-gen123', 'a1b2c3d4', 'item-48213', '3f9a7c2e-1b4d-4c8e-9f21-0a7b6c5d4e3f', 'x7f3k9', 'with space', ''])
      expect(isStableId(id), id).toBe(false);
  });
  it('leaves out an id too long to be a name', () => {
    expect(isStableId('a'.repeat(65))).toBe(false);
  });
});

describe('isStableClass', () => {
  it('keeps the classes a page writes', () => {
    for (const name of ['card', 'site-header', 'btn-primary', 'col-md-6', 'text-2xl', 'h1', 'MuiButton-root', 'navBar']) expect(isStableClass(name), name).toBe(true);
  });
  it('leaves out hashed and generated classes', () => {
    for (const name of ['css-1x2y3z', 'sc-bdVaJa', 'kHkDgE', 'Button_root__a1B2c', 'Button-module__root___3xYz1', '_3xYz1', 'jss12', 'svelte-1q2w3e', 'ng-star-inserted', 'abc123def'])
      expect(isStableClass(name), name).toBe(false);
  });
  it('leaves out Tailwind’s arbitrary values and variants', () => {
    for (const name of ['w-[37px]', 'md:flex', 'hover:bg-red-500', 'w-1/2', '!mt-0', 'bg-[#fff]']) expect(isStableClass(name), name).toBe(false);
  });
  it('leaves out states', () => {
    for (const name of ['active', 'is-open', 'has-focus', 'selected', 'hidden', 'expanded']) expect(isStableClass(name), name).toBe(false);
  });
});

describe('escaping', () => {
  it('escapes identifiers as CSS.escape does', () => {
    expect(escapeIdentifier('a.b')).toBe('a\\.b');
    expect(escapeIdentifier('1st')).toBe('\\31 st');
    expect(escapeIdentifier('-1')).toBe('-\\31 ');
    expect(escapeIdentifier('-')).toBe('\\-');
    expect(escapeIdentifier('a b{c}')).toBe('a\\ b\\{c\\}');
    expect(escapeIdentifier('ünï')).toBe('ünï');
  });
  it('quotes strings', () => {
    expect(escapeString('say "hi" \\ there')).toBe('"say \\"hi\\" \\\\ there"');
    expect(escapeString('a\nb')).toBe('"a\\a b"');
  });
});

describe('selectorFor', () => {
  it('uses a stable id', () => {
    const banner = element('div', { id: 'cookie-banner', class: 'banner' });
    page(banner);
    expect(selectorFor(banner)).toBe('#cookie-banner');
  });
  it('skips a generated id for a test attribute', () => {
    const button = element('button', { id: ':r5:', 'data-testid': 'close-ad' });
    page(button);
    expect(selectorFor(button)).toBe('button[data-testid="close-ad"]');
  });
  it('uses aria-label, a role with its name, and the name attribute', () => {
    const close = element('button', { 'aria-label': 'Dismiss' });
    const dialog = element('div', { role: 'dialog', title: 'Subscribe' });
    const other = element('div', { title: 'Subscribe' });
    const field = element('input', { name: 'newsletter' });
    page(close, dialog, other, field);
    expect(selectorFor(close)).toBe('button[aria-label="Dismiss"]');
    expect(selectorFor(dialog)).toBe('div[role="dialog"][title="Subscribe"]');
    expect(selectorFor(field)).toBe('input[name="newsletter"]');
  });
  it('leaves out a label with a number that changes', () => {
    const badge = element('span', { 'aria-label': '3 unread', class: 'unread-badge' });
    page(badge);
    expect(selectorFor(badge)).toBe('span.unread-badge');
  });
  it('uses the element’s own classes, not the hashed ones', () => {
    const promo = element('aside', { class: 'css-1x2y3z promo kHkDgE' });
    page(promo, element('aside', { class: 'related' }));
    expect(selectorFor(promo)).toBe('aside.promo');
  });
  it('narrows a class that isn’t unique with its parent', () => {
    const first = element('div', { class: 'ad' });
    const second = element('div', { class: 'ad' });
    page(element('section', { id: 'top' }, first), element('section', { id: 'bottom' }, second));
    expect(selectorFor(second)).toBe('#bottom div.ad');
    expect(findsJust(selectorFor(first), first)).toBe(true);
  });
  it('falls back to an :nth-of-type path from the nearest stable ancestor', () => {
    const items = [element('li', {}, 'One'), element('li', {}, 'Two'), element('li', {}, 'Three')];
    page(element('div', { id: 'feed' }, element('ul', { class: 'css-9z8y7x' }, ...items)));
    expect(selectorFor(items[1])).toBe('#feed > ul > li:nth-of-type(2)');
    expect(findsJust(selectorFor(items[2]), items[2])).toBe(true);
  });
  it('goes from the body when no ancestor can be found by itself', () => {
    const spans = [element('span'), element('span')];
    page(element('div', {}, spans[0]), element('div', {}, spans[1]));
    expect(selectorFor(spans[1])).toBe('body > div:nth-of-type(2) > span');
  });
  it('always finds just that element', () => {
    const nodes = [];
    for (let i = 0; i < 4; i++) {
      const card = element('article', { class: 'card' }, element('h2', { class: 'title' }, 'Post ' + i), element('button', { class: 'share' }, 'Share'));
      nodes.push(card, ...card.children);
    }
    page(element('main', {}, ...nodes.filter((node) => node.localName === 'article')));
    for (const node of nodes) expect(findsJust(selectorFor(node), node), selectorFor(node)).toBe(true);
  });
  it('escapes what it puts in the selector', () => {
    const odd = element('div', { id: 'a.b:c', class: 'x' });
    const quoted = element('div', { 'data-testid': 'say "hi"' });
    page(odd, quoted);
    expect(selectorFor(odd)).toBe('#a\\.b\\:c');
    expect(findsJust(selectorFor(quoted), quoted)).toBe(true);
  });
  it('works in a frame’s own document', () => {
    const frame = document.implementation.createHTMLDocument('frame');
    const inside = frame.createElement('div');
    inside.className = 'inner';
    frame.body.append(inside);
    expect(selectorFor(inside)).toBe('div.inner');
    expect(findsJust(selectorFor(inside), inside, frame)).toBe(true);
  });
  it('has none for an element in a shadow root, or not in a page', () => {
    const host = element('div');
    const inner = element('span', { id: 'inside' });
    host.attachShadow({ mode: 'open' }).append(inner);
    page(host);
    expect(selectorFor(inner)).toBe('');
    expect(selectorFor(element('div', { id: 'loose' }))).toBe('');
    expect(selectorFor(null)).toBe('');
  });
  it('names the page’s top elements by their tags', () => {
    expect(selectorFor(document.body)).toBe('body');
    expect(selectorFor(document.documentElement)).toBe('html');
  });
});

describe('labelFor', () => {
  it('gives the tag and the words, shortened', () => {
    expect(labelFor(element('p', {}, '  Hello\n  world  '))).toEqual({ tag: 'p', text: 'Hello world' });
    expect(labelFor(element('img', { alt: 'A cat' }))).toEqual({ tag: 'img', text: 'A cat' });
    const long = labelFor(element('div', {}, 'x'.repeat(200)));
    expect(long.text.length).toBe(80);
    expect(long.text.endsWith('…')).toBe(true);
  });
});
