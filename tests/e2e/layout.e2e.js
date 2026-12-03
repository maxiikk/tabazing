// The switcher's layout in real Chrome, where jsdom applies no CSS: a long search without spaces stays inside its
// results, the selected card stays clear of the floating actions bar while ticking, a window's buttons in the window
// list sit side by side, the jump letters sit on their cards (right to left too), a workspace's closed tabs follow its
// open ones and its buttons stay in one row (an empty one says, in the middle, how to fill it), 15 workspaces' buttons on a
// row of their own that scrolls (the one in use in view, All, "All workspaces ▾" and + always), the cards' looks of
// Settings -> Cards (plain rows all in line, compact and short cards filling their rows, the site's icon in the middle of
// the picture), the search box's hint fits in the long languages, and the weather card's hours and days show in a card
// shorter than its forecast.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';
import { waitFor, still, settled, clickFor } from './helpers/scenario.js';

let servers, browser, extension;
beforeAll(async () => {
  servers = await startServers();
  ({ browser, extension } = await launch());
  const extensionPage = await extension.extensionPage();
  const urls = Array.from({ length: 40 }, (unused, i) => `${servers.main}/p/Page${i}`);
  await extensionPage.evaluate((list) => Promise.all(list.map((url) => chrome.tabs.create({ url, active: false }))), urls);
  await extensionPage.close();
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

const switcherFrame = (page) => page.frames().find((frame) => frame.url().includes('markup/switcher.html'));
// Opens the switcher (Alt+E) over a fresh page, with these settings (and first-run flags, `onboard`); resolves to
// { page, frame } once it is drawn, on screen, and has stopped moving.
async function openSwitcher(preferences = {}, { onboard = {}, height = 800, width = 1280 } = {}) {
  await extension.run((prefs, flags) => chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true, ...flags }, prefs }), preferences, onboard);
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  await page.goto(`${servers.main}/p/Start`);
  await page.bringToFront();
  await sleep(1500);
  await page.keyboard.down('Alt'); await page.keyboard.press('KeyE'); await page.keyboard.up('Alt');
  let frame = null;
  for (let wait = 0; wait < 100; wait++) {
    await sleep(50);
    frame = switcherFrame(page);
    if (frame && await frame.evaluate(() => document.documentElement.classList.contains('overlay') && document.documentElement.classList.contains('revealed') && !document.querySelector('[data-testid="app"]').hidden).catch(() => false)) break;
  }
  await still(frame);
  return { page, frame };
}
// `read()` again until it gives the same twice in a row (what it measures has stopped moving), or a few seconds: its last answer.
async function steady(read) {
  let last = await read();
  for (let tries = 0; tries < 40; tries++) {
    await sleep(50);
    const now = await read();
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  return last;
}

describe('layout in Chrome', () => {
  it('a long search without spaces stays inside its results', async () => {
    const { page, frame } = await openSwitcher();
    await page.keyboard.type('x'.repeat(250));
    await sleep(300);
    const [scrollWidth, clientWidth] = await frame.evaluate(() => { const element = document.querySelector('[data-testid="search-dropdown"]'); return [element.scrollWidth, element.clientWidth]; });
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    await page.close();
  });

  it('while ticking, the selected card stays clear of the actions bar', async () => {
    const { page, frame } = await openSwitcher({ cardSize: 'list' });
    await page.keyboard.down('Control'); await page.keyboard.press('Space'); await page.keyboard.up('Control');
    await page.keyboard.down('Shift');
    for (let i = 0; i < 12; i++) { await page.keyboard.press('ArrowDown'); await sleep(60); }
    await page.keyboard.up('Shift');
    await sleep(400);
    const { cardBottom, barTop } = await frame.evaluate(() => ({
      cardBottom: document.querySelector('[data-testid="scroller"] [aria-selected="true"]').getBoundingClientRect().bottom, // (a tab's card, or a closed one further down)
      barTop: document.querySelector('[data-testid="actions"]').getBoundingClientRect().top,
    }));
    expect(cardBottom).toBeLessThanOrEqual(barTop);
    await page.close();
  });

  it('“What’s new” fits the window: its notes scroll between the title and the buttons', async () => {
    const { page, frame } = await openSwitcher({}, { onboard: { seen: '6.0.0' }, height: 600 }); // (six versions’ notes: more than fits)
    expect(await waitFor(() => frame.evaluate(() => !!document.querySelector('[data-testid="whats-new-body"]')))).toBe(true);
    await still(frame); // (it pops up)
    const layout = await frame.evaluate(() => {
      const rect = (testid) => { const { top, bottom } = document.querySelector(`[data-testid="${testid}"]`).getBoundingClientRect(); return { top, bottom }; };
      const body = document.querySelector('[data-testid="whats-new-body"]');
      return {
        dialog: rect('dialog'), title: rect('dialog-title'), body: rect('whats-new-body'), close: rect('whats-new-close'), all: rect('whats-new-all'),
        scrolls: body.scrollHeight > body.clientHeight, height: innerHeight,
      };
    });
    expect(layout.dialog.top).toBeGreaterThanOrEqual(0);
    expect(layout.dialog.bottom).toBeLessThanOrEqual(layout.height);
    expect(layout.scrolls).toBe(true);
    expect(layout.title.bottom).toBeLessThanOrEqual(layout.body.top);
    expect(layout.close.top).toBeGreaterThanOrEqual(layout.body.bottom);
    expect(layout.close.bottom).toBeLessThanOrEqual(layout.dialog.bottom);
    expect(layout.all.top).toBeCloseTo(layout.close.top, 0);
    await page.close();
  });

  it('the wheel scrolls the shortcuts card’s list, not the page (once its scroll bar showed but the wheel did nothing)', async () => {
    const { page, frame } = await openSwitcher({}, { height: 600 });
    const open = await clickFor(() => frame.$('[data-testid="keys-button"]'), () => frame.$('[data-testid="keys-body"]'));
    expect(open).toBeTruthy();
    await still(frame);
    const body = () => frame.evaluate(() => { const keysBody = document.querySelector('[data-testid="keys-body"]'); const bounds = keysBody.getBoundingClientRect(); return { top: keysBody.scrollTop, max: keysBody.scrollHeight - keysBody.clientHeight, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }; });
    const before = await body();
    expect(before.max).toBeGreaterThan(0); // (longer than the card: it has to scroll)
    await page.mouse.move(before.x, before.y);
    await page.mouse.wheel({ deltaY: 300 });
    await sleep(400);
    expect((await body()).top).toBeGreaterThan(before.top);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.close();
  });

  it('a window’s ⋯ and merge buttons show on hover, side by side inside its row of the window list', async () => {
    const other = await extension.run(async (url) => (await chrome.windows.create({ url, focused: false })).id, `${servers.main}/p/Other`);
    const { page, frame } = await openSwitcher({ allWindows: true });
    const row = await frame.$(`[data-window-id="${other}"]`);
    await row.hover();
    await waitFor(() => frame.evaluate((id) => [...document.querySelectorAll(`[data-window-id="${id}"] [data-testid="window-more"], [data-window-id="${id}"] [data-testid="window-merge"]`)]
      .filter((button) => getComputedStyle(button).display !== 'none').length === 2, other)); // (they show on hover)
    await still(frame);
    const boxes = await frame.evaluate((id) => {
      const rowElement = document.querySelector(`[data-window-id="${id}"]`);
      const box = (element) => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom, shown: getComputedStyle(element).display !== 'none' }; };
      return { row: box(rowElement), more: box(rowElement.querySelector('[data-testid="window-more"]')), merge: box(rowElement.querySelector('[data-testid="window-merge"]')) };
    }, other);
    expect(boxes.more.shown && boxes.merge.shown).toBe(true);
    expect(boxes.merge.right).toBeLessThanOrEqual(boxes.more.left); // (side by side, not one over the other)
    expect(boxes.more.right).toBeLessThanOrEqual(boxes.row.right);
    expect(boxes.more.top).toBeGreaterThanOrEqual(boxes.row.top);
    await extension.run((id) => chrome.windows.remove(id), other);
    await page.close();
  });

  it.each([['default', 'en'], ['small', 'en'], ['list', 'en'], ['default', 'ar'], ['list', 'he']])('the jump letters (Alt+J), %s cards, %s: in the middle of each card, at the start of a list’s rows', async (cardSize, lang) => {
    const { page, frame } = await openSwitcher({ cardSize, lang });
    await page.keyboard.down('Alt'); await page.keyboard.press('KeyJ'); await page.keyboard.up('Alt');
    await waitFor(() => frame.evaluate(() => [...document.querySelectorAll('[data-testid="card-tab"]')].slice(0, 6).every((card) => card.querySelector('[data-testid="card-jump"]'))));
    await still(frame);
    // Two letters read left to right in every language: the first one typed is the one on the left.
    const inOrder = await frame.evaluate(() => {
      const pair = [...document.querySelectorAll('[data-testid="card-jump"]')].find((badge) => badge.textContent.length === 2);
      const at = (i) => { const range = document.createRange(); range.setStart(pair.firstChild, i); range.setEnd(pair.firstChild, i + 1); return range.getBoundingClientRect().left; };
      return !!pair && at(0) < at(1);
    });
    expect(inOrder).toBe(true);
    const placed = await frame.evaluate(() => {
      const rightToLeft = getComputedStyle(document.documentElement).direction === 'rtl';
      return [...document.querySelectorAll('[data-testid="card-tab"]')].slice(0, 6).map((card) => {
        const badge = card.querySelector('[data-testid="card-jump"]').getBoundingClientRect(), box = card.getBoundingClientRect();
        return {
          inside: badge.width > 0 && badge.left >= box.left && badge.right <= box.right && badge.top >= box.top && badge.bottom <= box.bottom,
          offCentre: Math.abs((badge.left + badge.right) / 2 - (box.left + box.right) / 2), fromStart: rightToLeft ? box.right - badge.right : badge.left - box.left,
        };
      });
    });
    expect(placed.length).toBeGreaterThan(3);
    for (const card of placed) {
      expect(card.inside).toBe(true);
      if (cardSize === 'list') expect(card.fromStart).toBeLessThan(12); else expect(card.offCentre).toBeLessThan(2);
    }
    await page.close();
  });

  it('a workspace in use: its closed tabs follow its open ones in the same grid, quieter; its buttons in one row, the ⋯ beside the one in use', async () => {
    const tabs = (...pages) => pages.map(([id, page, title]) => ({ id, url: `${servers.main}/p/${page}`, title }));
    await extension.run((list) => chrome.storage.local.set({ workspaces: { list, current: 'shop', last: null } }), [
      { id: 'shop', name: 'Shop', color: 'green', key: 1, icon: '🛒', tabs: tabs(['a', 'Page1', 'Page1'], ['b', 'Page2', 'Page2'], ['c', 'Gone1', 'Gone one'], ['d', 'Gone2', 'Gone two']) },
      { id: 'docs', name: 'Docs', color: 'blue', key: 2, tabs: tabs(['x', 'Docs', 'Docs']) },
    ]);
    const { page, frame } = await openSwitcher();
    const layout = await frame.evaluate(() => {
      const box = (element) => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; };
      const opened = [...document.querySelectorAll('[data-testid="card-tab"]')], closed = [...document.querySelectorAll('[data-testid="card-member"]')];
      const all = document.querySelector('[data-testid="workspace-all"]'), more = document.querySelector('[data-testid="workspace-more"]'), add = document.querySelector('[data-testid="workspace-new"]');
      const shop = [...document.querySelectorAll('[data-testid="workspace-chip"]')].find((chip) => chip.getAttribute('aria-pressed') === 'true');
      const docs = [...document.querySelectorAll('[data-testid="workspace-chip"]')].find((chip) => chip.getAttribute('aria-pressed') === 'false');
      return {
        open: opened.length, closed: closed.length, sameGrid: closed.every((card) => card.parentElement === opened[0].parentElement),
        joined: opened.filter((card) => card.querySelector('[data-testid="card-joined"]')).map((card) => card.querySelector('[data-testid="card-title"]').textContent),
        after: closed.every((card) => opened.every((x) => x.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)),
        faviconOpacity: getComputedStyle(closed[0].querySelector('.favicon')).opacity,
        label: closed[0].querySelector('[data-testid="card-no-preview-label"]').textContent,
        chips: [all, shop, more, docs, add].map(box), dormantBorder: getComputedStyle(docs).borderStyle,
        openClosed: getComputedStyle(document.querySelector('[data-testid="workspace-open-closed"]')).display, emptyHidden: document.querySelector('[data-testid="open-empty"]').hidden,
      };
    });
    expect([layout.open, layout.closed]).toEqual([3, 2]); // (Page1, Page2, and the page it was opened over: opened while Shop was in use, it joined it)
    expect(layout.joined).toEqual(['Start']);
    expect(layout.sameGrid && layout.after).toBe(true);
    expect(Number(layout.faviconOpacity)).toBeLessThan(1);
    expect(layout.label).toBe('Closed');
    const [all, shop, more, docs, add] = layout.chips;
    for (const chip of [shop, more, docs, add]) expect(Math.abs(chip.top - all.top)).toBeLessThan(2); // (one row)
    expect(more.left).toBeGreaterThanOrEqual(shop.right);
    expect(docs.left).toBeGreaterThanOrEqual(more.right);
    expect(layout.dormantBorder).toBe('dashed');
    expect(layout.openClosed).not.toBe('none');
    expect(layout.emptyHidden).toBe(true);
    await page.close();
    await extension.run(() => chrome.storage.local.remove('workspaces'));
  });

  // 15 workspaces at 1280 px and at the popup window's narrowest (1000 px), the one before last in use: on a row of their
  // own under the heading, that row scrolled so the one in use shows, All, "All workspaces ▾" and + in view.
  it.each([[1280, 'en'], [1000, 'en'], [1280, 'he']])('15 workspaces, %i px, %s: a row of their own under the heading; the one in use (and its ⋯) in view, clear of the faded edges; All, “All workspaces ▾” and + in view; the wheel scrolls the row', async (width, lang) => {
    const colors = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'];
    const list = Array.from({ length: 15 }, (unused, i) => ({ id: 'w' + i, name: 'Workspace ' + i, color: colors[i % 8], key: i < 9 ? i + 1 : 0, tabs: [{ id: 'm', url: `${servers.main}/p/Gone${i}`, title: 'Gone' }] }));
    await extension.run((workspaces) => chrome.storage.local.set({ workspaces: { list: workspaces, current: 'w13', last: null } }), list);
    const { page, frame } = await openSwitcher({ workspaceJoin: 'off', lang }, { width });
    const read = () => frame.evaluate(() => {
      const rect = (element) => { const { left, right, top, bottom } = element.getBoundingClientRect(); return { left, right, top, bottom }; };
      const get = (testid) => document.querySelector(`[data-testid="${testid}"]`);
      const strip = get('workspace-strip'), pressed = strip.querySelector('[aria-pressed="true"]');
      return {
        heading: rect(get('open-heading')), sort: rect(get('sort-box')), strip: rect(strip), pressed: rect(pressed), more: rect(get('workspace-more')),
        all: rect(get('workspace-all')), list: rect(get('workspace-list')), add: rect(get('workspace-new')), listShown: !get('workspace-list').hidden,
        scrolls: strip.scrollWidth > strip.clientWidth, scrollLeft: strip.scrollLeft, fades: [strip.classList.contains('fade-start'), strip.classList.contains('fade-end')],
        scrollerTop: get('scroller').scrollTop, width: innerWidth,
      };
    });
    const layout = await steady(read); // (the row is scrolled once it is drawn)
    expect(layout.strip.top).toBeGreaterThanOrEqual(layout.heading.bottom); // (under the heading)
    expect(Math.abs(layout.sort.top - layout.heading.top)).toBeLessThan(24); // (Sort keeps the heading's line)
    expect(layout.scrolls).toBe(true);
    expect(layout.listShown).toBe(true);
    for (const shown of [layout.pressed, layout.more]) {
      expect(shown.left).toBeGreaterThanOrEqual(layout.strip.left + 20); // (clear of the faded edges)
      expect(shown.right).toBeLessThanOrEqual(layout.strip.right - 20);
    }
    for (const button of [layout.all, layout.list, layout.add]) {
      expect(button.left).toBeGreaterThanOrEqual(0);
      expect(button.right).toBeLessThanOrEqual(layout.width);
      expect(Math.abs(button.top - layout.strip.top)).toBeLessThan(6); // (on the row)
      expect(button.right <= layout.strip.left + 2 || button.left >= layout.strip.right - 2).toBe(true); // (not under the row that scrolls)
    }
    expect(layout.fades[0]).toBe(true); // (more before it: the one in use is near the end)
    // The wheel over the row scrolls it toward its start (up), not the cards.
    const strip = await frame.$('[data-testid="workspace-strip"]');
    const stripBox = await strip.boundingBox();
    await page.mouse.move(stripBox.x + stripBox.width / 2, stripBox.y + stripBox.height / 2);
    await page.mouse.wheel({ deltaY: -2000 });
    const after = await steady(read);
    expect(Math.abs(after.scrollLeft)).toBeLessThan(Math.abs(layout.scrollLeft));
    expect(after.scrollLeft).toBe(0); // (at its start)
    expect(after.fades).toEqual([false, true]);
    expect(after.scrollerTop).toBe(0);
    // "All workspaces ▾": every one in a menu, all tabs first; the one in use ticked.
    // (a click counts once Chrome has seen the switcher shown a moment: clicked again until it does)
    const menuShown = await clickFor(() => frame.$('[data-testid="workspace-list"]'), () => frame.$('[data-testid="menu"]'));
    expect(menuShown).toBeTruthy();
    await settled(menuShown);
    const menu = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="menu"] [data-testid="menu-item"]')].map((item) => [item.querySelector('[data-testid="menu-item-label"]').textContent, item.getAttribute('aria-checked')]));
    expect(menu).toHaveLength(16);
    expect(menu.filter(([, checked]) => checked === 'true').map(([label]) => label)).toEqual(['Workspace 13']);
    await page.close();
    await extension.run(() => chrome.storage.local.remove('workspaces'));
  });

  it('a workspace with no tab yet: how to give it some, in the middle, its buttons side by side', async () => {
    await extension.run(() => chrome.storage.local.set({ workspaces: { list: [{ id: 'bare', name: 'Bare', color: 'grey' }], current: 'bare', last: null } }));
    const { page, frame } = await openSwitcher({ workspaceJoin: 'off' }); // (the page it opens over stays out of it)
    const layout = await frame.evaluate(() => {
      const box = (testid) => { const { left, right, top, bottom, width } = document.querySelector(`[data-testid="${testid}"]`).getBoundingClientRect(); return { left, right, top, bottom, width }; };
      return { empty: box('workspace-empty'), grid: box('open-grid'), tab: box('workspace-empty-add-tab'), window: box('workspace-empty-add-window') };
    });
    expect(layout.empty.width).toBeGreaterThan(200);
    expect(Math.abs((layout.empty.left + layout.empty.right) / 2 - (layout.grid.left + layout.grid.right) / 2)).toBeLessThan(4); // (in the middle)
    expect(Math.abs(layout.tab.top - layout.window.top)).toBeLessThan(2);
    expect(layout.window.left).toBeGreaterThan(layout.tab.right);
    await page.close();
    await extension.run(() => chrome.storage.local.remove('workspaces'));
  });

  // Settings -> Cards. A tab group of two of the test pages, for a tile (and, with tiles off, grouped tabs' cards).
  const groupPages = async (...names) => {
    const urls = names.map((name) => `${servers.main}/p/${name}`);
    const tabIds = await extension.run(async (list) => (await chrome.tabs.query({})).filter((tab) => list.includes(tab.url)).map((tab) => tab.id), urls);
    await extension.run((ids) => chrome.tabs.group({ tabIds: ids }), tabIds);
    return () => extension.run((ids) => chrome.tabs.ungroup(ids), tabIds);
  };

  it.each([['default', 'en'], ['small', 'en'], ['default', 'ar']])('plain cards (no picture, no buttons, no tags), %s, %s: a grid of rows all as tall, a tile’s too, their contents in line and inside them', async (cardSize, lang) => {
    const ungroup = await groupPages('Page1', 'Page2');
    const { page, frame } = await openSwitcher({ cardSize, lang, cardPicture: 'none', cardButtons: 'none', showTags: false });
    const cards = await frame.evaluate(() => {
      const rightToLeft = getComputedStyle(document.documentElement).direction === 'rtl';
      const box = (element) => element.getBoundingClientRect();
      const fromStart = (inner, outer) => (rightToLeft ? box(outer).right - box(inner).right : box(inner).left - box(outer).left);
      return [...document.querySelectorAll('[data-testid="open-grid"] .card')].slice(0, 24).map((card) => {
        const own = box(card), head = card.querySelector('[data-testid="card-head"]'), title = box(card.querySelector('[data-testid="card-title"]'));
        return {
          kind: card.dataset.testid, top: Math.round(own.top), height: own.height, buttons: card.querySelectorAll('button').length, pictures: card.querySelectorAll('[data-testid="card-thumb"]').length,
          headFrom: fromStart(head, card), inside: box(head).top >= own.top && box(head).bottom <= own.bottom && title.width > 0 && title.left >= own.left && title.right <= own.right,
          offMiddle: Math.abs((title.top + title.bottom) / 2 - (own.top + own.bottom) / 2), overflow: card.scrollWidth - card.clientWidth,
        };
      });
    });
    expect(cards.length).toBeGreaterThan(12);
    expect(cards.some((card) => card.kind === 'card-group')).toBe(true);
    expect(new Set(cards.map((card) => Math.round(card.height))).size).toBe(1); // (every row as tall: a tile's thicker edge too)
    const perRow = new Map(); // (by rows 10 px apart: the selected card is raised 3 px)
    for (const card of cards) perRow.set(Math.round(card.top / 10), (perRow.get(Math.round(card.top / 10)) || 0) + 1);
    expect(Math.max(...perRow.values())).toBeGreaterThan(1); // (rows side by side, at their size's width)
    for (const card of cards) {
      expect(card.buttons + card.pictures).toBe(0);
      expect(card.inside).toBe(true);
      expect(card.offMiddle).toBeLessThan(1.5); // (the title in the middle of its row)
      expect(card.overflow).toBeLessThanOrEqual(0);
      expect(Math.abs(card.headFrom - cards[0].headFrom)).toBeLessThan(0.5); // (every row's contents start in line)
    }
    await page.close();
    await ungroup();
  });

  it('compact cards, short pictures, buttons always shown, large text: the cards fill their rows; the buttons in a row under the picture; a grouped tab’s edge keeps its contents in line; a note in its picture', async () => {
    const ungroup = await groupPages('Page3', 'Page4');
    const noted = `${servers.main}/p/Page5`;
    await extension.run((url) => chrome.storage.local.set({ notes: { [url]: { u: url, n: 'Ask Ann about it\nlater', t: Date.now() } } }), noted);
    const { page, frame } = await openSwitcher({ cardSpacing: 'compact', pictureHeight: 'short', cardButtons: 'always', textSize: 'large', showGroups: false });
    await still(frame); // (the buttons fade in)
    const layout = await frame.evaluate((notedUrl) => {
      const box = (element) => element.getBoundingClientRect();
      const grid = document.querySelector('[data-testid="section-grid"]'), cards = [...grid.querySelectorAll('[data-testid="card-tab"]')];
      const firstRow = cards.filter((card) => Math.abs(box(card).top - box(cards[0]).top) < 5); // (the selected card is raised 3 px)
      const edged = cards.find((card) => card.classList.contains('group-edge')), plain = cards.find((card) => !card.classList.contains('group-edge'));
      const notedCard = cards.find((card) => card.title.includes(notedUrl)), note = notedCard.querySelector('[data-testid="card-note"]'), noteThumb = box(notedCard.querySelector('[data-testid="card-thumb"]'));
      const thumb = box(cards[0].querySelector('[data-testid="card-thumb"]'));
      const headFrom = (card) => box(card.querySelector('[data-testid="card-head"]')).left - box(card).left;
      return {
        gap: parseFloat(getComputedStyle(grid).columnGap), perRow: firstRow.length, rowEnd: box(firstRow.at(-1)).right, gridEnd: box(grid).right,
        ratio: thumb.width / thumb.height, quickShown: getComputedStyle(cards[1].querySelector('[data-testid="quick-pin"]')).opacity,
        heights: new Set(firstRow.map((card) => Math.round(box(card).height))).size,
        quickRow: (() => { const quick = box(edged.querySelector('[data-testid="card-quick-actions"]')), picture = box(edged.querySelector('[data-testid="card-thumb"]')), own = box(edged); return quick.top >= picture.bottom && quick.bottom <= own.bottom && quick.right <= own.right; })(),
        edge: getComputedStyle(edged).borderInlineStartWidth, headFrom: [headFrom(edged), headFrom(plain)],
        titleSize: getComputedStyle(cards[0].querySelector('[data-testid="card-title"]')).fontSize,
        // (no screenshot of it: in place of what its placeholder says, between its icon and its Capture button)
        note: { text: note.textContent, inside: box(note).left >= noteThumb.left && box(note).right <= noteThumb.right && box(note).bottom <= noteThumb.bottom,
          between: box(note).top >= box(notedCard.querySelector('[data-testid="card-tile"]')).bottom && box(note).bottom <= box(notedCard.querySelector('[data-testid="card-capture"]')).top },
      };
    }, noted);
    expect(layout.gap).toBe(10);
    expect(layout.perRow).toBeGreaterThan(2);
    expect(layout.rowEnd).toBeLessThanOrEqual(layout.gridEnd + 0.5);
    expect(layout.gridEnd - layout.rowEnd).toBeLessThan(layout.perRow); // (filled: the gap the widths are worked out with is the one drawn)
    expect(layout.ratio).toBeCloseTo(16 / 7, 1);
    expect(layout.quickShown).toBe('1');
    expect(layout.heights).toBe(1); // (each card has its row of buttons: the rows stay level)
    expect(layout.quickRow).toBe(true); // (the buttons in a row of their own under the picture, clear of what is on it)
    expect(layout.edge).toBe('3px');
    expect(Math.abs(layout.headFrom[0] - layout.headFrom[1])).toBeLessThan(0.5);
    expect(layout.titleSize).toBe('16px');
    expect(layout.note.text).toBe('Ask Ann about it');
    expect(layout.note.inside && layout.note.between).toBe(true);
    await page.close();
    await ungroup();
    await extension.run(() => chrome.storage.local.remove('notes'));
  });

  it('the site’s icon as the picture: big, in the middle of it', async () => {
    const { page, frame } = await openSwitcher({ cardPicture: 'icon' });
    const placed = await frame.evaluate(() => [...document.querySelectorAll('[data-testid="card-tab"]')].slice(0, 6).map((card) => {
      const tile = card.querySelector('[data-testid="card-tile"]').getBoundingClientRect(), thumb = card.querySelector('[data-testid="card-thumb"]').getBoundingClientRect();
      return { size: tile.width, offCentre: Math.hypot((tile.left + tile.right) / 2 - (thumb.left + thumb.right) / 2, (tile.top + tile.bottom) / 2 - (thumb.top + thumb.bottom) / 2), shots: card.querySelectorAll('[data-testid="card-preview"]').length };
    }));
    for (const card of placed) expect(card).toEqual({ size: 64, offCentre: expect.any(Number), shots: 0 });
    for (const card of placed) expect(card.offCentre).toBeLessThan(1);
    await page.close();
  });

  it.each(['el', 'ar', 'de', 'ru', 'fr'])('%s: the search box’s hint fits at 1280 px', async (lang) => {
    const { page, frame } = await openSwitcher({ lang });
    const { textWidth, boxWidth } = await frame.evaluate(() => {
      const input = document.querySelector('[data-testid="search"]'), style = getComputedStyle(input);
      const context = document.createElement('canvas').getContext('2d');
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return { textWidth: context.measureText(input.placeholder).width, boxWidth: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
    });
    expect(textWidth).toBeLessThanOrEqual(boxWidth);
    await page.close();
  });

  it('the weather card shows its 24 hours (not an empty scroller) and every day, in a card shorter than the forecast', async () => {
    const place = { name: 'Athens', region: 'Attica', country: 'Greece', countryCode: 'GR', latitude: 37.9838, longitude: 23.7278, timezone: 'Europe/Athens' };
    const pad = (number) => String(number).padStart(2, '0');
    const forecast = {
      timezone: 'Europe/Athens',
      current: { time: '2026-05-01T12:00', temperature: 21, feelsLike: 20, humidity: 40, code: 1, isDay: true, wind: 12, windDirection: 90 },
      hours: Array.from({ length: 24 }, (unused, i) => ({ time: `2026-05-0${1 + Math.floor((12 + i) / 24)}T${pad((12 + i) % 24)}:00`, temperature: 21 - (i % 8), code: [1, 2, 3, 61][i % 4], isDay: (12 + i) % 24 < 20, rain: (i * 13) % 90 })),
      days: Array.from({ length: 7 }, (unused, i) => ({ date: `2026-05-0${1 + i}`, code: [1, 2, 3, 61, 95, 0, 71][i], high: 24 - i, low: 12 - i, rain: i * 12, sunrise: `2026-05-0${1 + i}T06:30`, sunset: `2026-05-0${1 + i}T20:10`, uv: 6 })),
    };
    await extension.run((kept) => chrome.storage.local.set({ weather: kept }), { place, units: 'metric', t: Date.now(), forecast });
    const { page, frame } = await openSwitcher({ weatherPlace: place, weatherUnits: 'metric' }, { height: 720 });
    const open = await clickFor(() => frame.$('[data-testid="weather-button"]'), () => frame.$('[data-testid="weather-hour"]'));
    expect(open).toBeTruthy();
    const layout = await steady(() => frame.evaluate(() => {
      const body = document.querySelector('[data-testid="weather-body"]'), hours = document.querySelector('[data-testid="weather-hours"]');
      const hour = hours.firstElementChild.getBoundingClientRect(), row = hours.getBoundingClientRect();
      return { count: hours.children.length, rowHeight: row.height, hourHeight: hour.height, hourInside: hour.top >= row.top && hour.bottom <= row.bottom + 1, bodyScrolls: body.scrollHeight > body.clientHeight };
    }));
    expect(layout).toMatchObject({ count: 24, hourInside: true, bodyScrolls: true });
    expect(layout.rowHeight).toBeGreaterThan(80);
    const bottom = await frame.evaluate(() => {
      const body = document.querySelector('[data-testid="weather-body"]');
      body.scrollTop = body.scrollHeight;
      const days = document.querySelectorAll('[data-testid="weather-day"]');
      return { days: days.length, lastInside: days[days.length - 1].getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom };
    });
    expect(bottom).toEqual({ days: 7, lastInside: true });
    await page.close();
  });
});
