// What the scenario tests (workspaces, What's new, the features, the browser's right-click menus) share: waiting for a
// condition instead of a fixed time, pages to open and press shortcuts on, the switcher opened over one (Alt+E) and driven
// as a user would (real clicks and keys), the extension's own page to change what it keeps, and the short notes the
// background shows on pages. Not a test file itself.
import { sleep } from './harness.js';

// Clicks count once Chrome has seen the overlay fully visible this long (LIMITS.POINTER_VISIBLE_MILLISECONDS is 300; on a
// busy machine the switcher hears of it later than this test's own observer does). A click that still came too early is
// made again (clickFor).
const POINTER_READY_MILLISECONDS = 600;

/** Until `test()` gives something truthy (a throw counts as not yet), or `timeout` ms: resolves to its last answer. */
export async function waitFor(test, { timeout = 8000, interval = 50 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(test).catch(() => false);
    if (value || Date.now() > end) return value;
    await sleep(interval);
  }
}

/** A key with modifiers: chord(page, 'Alt', 'Shift', 'Digit1'). */
export async function chord(page, ...keys) {
  for (const key of keys) await page.keyboard.down(key);
  for (const key of [...keys].reverse()) await page.keyboard.up(key);
}

/** The switcher's frame in a page (the overlay), or undefined. */
export const switcherFrame = (page) => page.frames().find((frame) => frame.url().includes('markup/switcher.html'));

/**
 * The switcher the background opened for `page`, where it shows: over the page (the overlay), or in a window of its own (as
 * it opens on a page too busy to run the overlay in time, LIMITS.PAGE_FROZEN_MILLISECONDS): once `test` (run in it, given
 * `argument`) holds. Resolves to its frame (frame.page(): its page, whose keyboard it has), or a falsy value after a while.
 */
export function shownSwitcher(page, test, { timeout = 8000, argument } = {}) {
  return waitFor(async () => {
    const windows = (await page.browser().pages()).filter((candidate) => /markup\/switcher\.html\?t=/.test(candidate.url()));
    for (const frame of [switcherFrame(page), ...windows.map((popup) => popup.mainFrame())].filter(Boolean)) {
      if (await frame.evaluate(test, argument).catch(() => false)) return frame;
    }
    return null;
  }, { timeout });
}

// How many keydowns of `code` the window it runs in has seen since the first call (a frame's and its page's are counted apart).
const keysSeen = (code) => {
  const seen = window.keysSeen || (window.keysSeen = {});
  if (seen[code] === undefined) { seen[code] = 0; window.addEventListener('keydown', (event) => { if (event.code === code) seen[code]++; }, true); }
  return seen[code];
};
// [the page's count, the switcher frame's] of `code` (null for a switcher in a window of its own: it has the keyboard).
const keyCounts = (frame, code) => (frame !== frame.page().mainFrame() ? Promise.all([frame.page().evaluate(keysSeen, code), frame.evaluate(keysSeen, code)]).catch(() => null) : null);
/**
 * Headless Chrome can lose track of which frame has the keyboard (seen after an Undo opened a tab behind the page): a key
 * then reaches the page's own document though both documents say the switcher's frame has the focus, and a click in the
 * frame doesn't change that. When the last key went to the page alone (counts `before` and `after` it), the page puts the
 * focus back in the frame (as its overlay host does when it shows the switcher); resolves to whether it had to.
 */
async function keyboardBack(frame, before, after) {
  if (!(before && after && after[0] > before[0] && after[1] === before[1])) return false;
  await frame.page().evaluate(() => { const overlay = document.querySelector('[data-testid="overlay-frame"]'); overlay.blur(); overlay.focus(); }).catch(() => {});
  return true;
}

/** Esc (a few times: one per thing open in it) until the switcher in `frame` has closed; resolves to whether it has (keyboardBack). */
export async function closeShown(frame) {
  const host = frame.page();
  const closed = () => host.isClosed() || frame.evaluate(() => !document.documentElement.classList.contains('revealed')).catch(() => true);
  for (let tries = 0; tries < 4 && !(await closed()); tries++) {
    const before = await keyCounts(frame, 'Escape');
    await host.keyboard.press('Escape').catch(() => {});
    if (await waitFor(closed, { timeout: 1000 })) break;
    await keyboardBack(frame, before, await keyCounts(frame, 'Escape'));
  }
  return closed();
}

/**
 * Until nothing in `frame` moves any more: every animation and transition that ends has ended (the cards come in, a dialog
 * pops up, ☰'s menu slides in, buttons fade in; on a busy machine all of it takes much longer than its time). Measured after
 * that, things are where they stay. (A switcher not shown yet holds its animations: they are waited for too, a while.)
 */
export const still = (frame) => frame.evaluate(async () => {
  const moving = () => document.getAnimations().filter((animation) => animation.playState !== 'finished' && animation.playState !== 'idle'
    && animation.effect && animation.effect.getComputedTiming().endTime !== Infinity);
  for (let rounds = 0; rounds < 10 && moving().length; rounds++) {
    await Promise.race([Promise.all(moving().map((animation) => animation.finished.catch(() => {}))), new Promise((resolve) => setTimeout(resolve, 3000))]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); // (what they ended with, drawn)
  }
}).catch(() => {});

/**
 * The scenarios' browser: `browser` and `extension` from launch(), `server` from startServers(). One extension page is
 * kept in a popup window of its own (no workspace's, never a normal window's tab) to change what the extension keeps
 * through its own modules, and to send the background what the switcher sends.
 */
export class Scenario {
  constructor({ browser, extension, server }) {
    Object.assign(this, { browser, extension, server, controlPage: null });
  }

  url(name) { return `${this.server.main}/p/${name}`; }

  /**
   * Nothing shown at the switcher's first opens (the tour, What's new: `onboard` says otherwise), once the install has
   * written its own first-run flags (else they would replace these). Tabs opening from now on are not the ones a starting
   * browser puts back (they may join a workspace, be marked "New").
   */
  async skipFirstRun(onboard = {}) {
    await waitFor(() => this.extension.run(() => chrome.storage.local.get('onb').then((stored) => !!(stored.onb && stored.onb.seen))));
    await this.extension.run((onboard) => chrome.storage.local.set({ onb: { at: 1, tour: true, flyout: true, seen: chrome.runtime.getManifest().version, ...onboard } }), onboard);
    await this.extension.run(() => chrome.storage.session.set({ bootAt: Date.now() - 60000 }));
  }

  /**
   * Runs `callback(...parameters)` in the extension's own page, where it can message the background and use the
   * extension's modules: `window.extensionModules.workspaces` (utils/workspaces.js).
   */
  async control(callback, ...parameters) {
    if (!this.controlPage || this.controlPage.isClosed()) {
      const url = `chrome-extension://${this.extension.id}/markup/switcher.html?control`;
      await this.extension.run((url) => chrome.windows.create({ url, type: 'popup', focused: false, width: 500, height: 400 }), url);
      const target = await this.browser.waitForTarget((candidate) => candidate.url() === url);
      this.controlPage = await target.page();
      await this.controlPage.waitForFunction(() => document.readyState === 'complete');
      // (as a string: the test runner would rewrite a dynamic import written in a function)
      await this.controlPage.evaluate("import(chrome.runtime.getURL('utils/workspaces.js')).then((workspaces) => { window.extensionModules = { workspaces }; })");
    }
    return this.controlPage.evaluate(callback, ...parameters);
  }

  /** Sends the background a MESSAGE.WORKSPACE, as the switcher does; resolves to its answer. */
  workspaceAction(message) {
    return this.control((message) => chrome.runtime.sendMessage({ type: 'tabazing:workspace', ...message }), message);
  }

  /** Change the workspaces as the extension does (utils/workspaces.js updateWorkspaces: the shortcut digits follow). */
  setWorkspaces(workspaces) {
    return this.control((workspaces) => window.extensionModules.workspaces.updateWorkspaces(() => workspaces).then(() => null), workspaces);
  }

  /** The workspaces as kept: { list, current, last }. */
  workspaces() {
    return this.control(() => window.extensionModules.workspaces.getWorkspaces());
  }

  /** Every tab of the normal windows, in their windows' order: { id, windowId, index, url, title, active, pinned, discarded, ... }. */
  tabs() {
    return this.extension.run(async () => {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal'], populate: true });
      return windows.flatMap((found) => found.tabs.sort((first, second) => first.index - second.index));
    });
  }

  /** A new tab with the page `name`, in front, ready for shortcuts (its switcher is prepared in it). */
  async open(name, { viewport = { width: 1280, height: 800 } } = {}) {
    const page = await this.browser.newPage();
    await page.setViewport(viewport);
    await page.goto(this.url(name));
    await page.bringToFront();
    await this.ready(page);
    return page;
  }

  /** `page` shown and ready for shortcuts: its prepared switcher is there (the background has seen it shown). */
  async ready(page) {
    await page.bringToFront();
    await waitFor(() => page.evaluate(() => !!document.querySelector('[data-testid="overlay-frame"]')), { timeout: 5000 });
    return page;
  }

  /**
   * A shortcut on a web page: Alt held, then `keys` with it (Alt+Shift+A: pageKey(page, 'Shift', 'KeyA')). The page's
   * shortcuts read the workspaces' keys from storage as Alt goes down, and know them once that read has answered: a read of
   * its own in the same world of the page, asked after theirs, answers after it.
   */
  async pageKey(page, ...keys) {
    await page.keyboard.down('Alt');
    const tabId = await this.extension.tabId(page);
    await this.extension.run((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => chrome.storage.local.get('prefs').then(() => true) }), tabId);
    await chord(page, ...keys);
    await page.keyboard.up('Alt');
  }

  /** The puppeteer page of a tab, by its address (`name`: a test page's). */
  async pageOf(name) {
    const url = this.url(name);
    const target = await this.browser.waitForTarget((candidate) => candidate.url() === url, { timeout: 5000 });
    return target.page();
  }

  /**
   * Alt+E over `page`: resolves to the switcher's frame once it is on screen, drawn, and takes clicks. `ready`: what else
   * the frame must show first (a test in it).
   */
  async openSwitcher(page, { ready = null } = {}) {
    await this.ready(page);
    await chord(page, 'Alt', 'KeyE');
    const shown = await waitFor(async () => {
      const frame = switcherFrame(page);
      return frame && await frame.evaluate(() => document.documentElement.classList.contains('revealed') && !document.querySelector('[data-testid="app"]').hidden) && frame;
    });
    if (!shown) throw new Error('the switcher did not open over ' + page.url());
    if (ready && !(await waitFor(() => shown.evaluate(ready)))) throw new Error('the switcher did not show what was waited for');
    await pointerReady(shown);
    return shown;
  }

  /** Has the switcher over `page` closed (its frame unseen again)? */
  async switcherClosed(page) {
    return waitFor(async () => {
      const frame = switcherFrame(page);
      return !frame || !(await frame.evaluate(() => document.documentElement.classList.contains('revealed')).catch(() => false));
    });
  }

  /**
   * From now on, every short note the background shows on a page (MESSAGE.PAGE_TOAST) is kept, in the worker: toasts()
   * reads them. (Its chrome.tabs is the one the background's code calls.)
   */
  async watchToasts() {
    await this.extension.run(() => {
      if (globalThis.pageToasts) { globalThis.pageToasts.length = 0; return; }
      globalThis.pageToasts = [];
      const send = chrome.tabs.sendMessage;
      chrome.tabs.sendMessage = function (tabId, message, ...rest) {
        if (message && message.type === 'tabazing:page-toast') globalThis.pageToasts.push({ tabId, text: message.text });
        return send.call(this, tabId, message, ...rest);
      };
    });
  }
  toasts() { return this.extension.run(() => globalThis.pageToasts || []); }
  /** The first toast (since `from` of them) whose text has `part`; resolves to it, or undefined after a while. */
  async toast(part, from = 0) {
    return waitFor(async () => (await this.toasts()).slice(from).find((toast) => toast.text.includes(part)));
  }

  /** Closes every tab but `keep` (puppeteer pages or tab ids), so a scenario starts from a known strip. */
  async closeAllBut(keep = []) {
    const ids = [];
    for (const page of keep) ids.push(Number.isInteger(page) ? page : await this.extension.tabId(page));
    await this.extension.run(async (ids) => {
      const tabs = await chrome.tabs.query({ windowType: 'normal' });
      const closing = tabs.filter((tab) => !ids.includes(tab.id)).map((tab) => tab.id);
      if (closing.length) await chrome.tabs.remove(closing);
    }, ids);
  }
}

// ---------------------------------------------------------------- in the switcher's frame
/** Until the overlay takes clicks: Chrome has seen it visible (IntersectionObserver v2, as the switcher asks) long enough. */
export const pointerReady = (frame) => frame.evaluate((wanted) => new Promise((resolve, reject) => {
  let since = 0;
  const observer = new IntersectionObserver((entries) => { since = entries.at(-1).isVisible ? (since || performance.now()) : 0; }, { trackVisibility: true, delay: 100 });
  observer.observe(document.querySelector('[data-testid="app"]'));
  const giveUp = setTimeout(() => { observer.disconnect(); reject(new Error('the overlay never became visible')); }, 5000);
  const check = () => {
    if (!since || performance.now() - since < wanted) return setTimeout(check, 30);
    observer.disconnect();
    clearTimeout(giveUp);
    resolve();
  };
  check();
}), POINTER_READY_MILLISECONDS);

/** The cards with this test id, as text: their titles. */
export const cardTitles = (frame, testid = 'card-tab') => frame.evaluate((testid) => [...document.querySelectorAll(`[data-testid="${testid}"]`)]
  .map((card) => (card.querySelector('[data-testid="card-title"]') || card).textContent.trim()), testid);

/** The card (test id `testid`) whose title is `title`: its element handle. */
export const cardNamed = (frame, title, testid = 'card-tab') => frame.evaluateHandle((title, testid) => [...document.querySelectorAll(`[data-testid="${testid}"]`)]
  .find((card) => (card.querySelector('[data-testid="card-title"]') || card).textContent.trim() === title) || null, title, testid).then((handle) => handle.asElement());

/**
 * Until what holds `element` has stopped moving in: a menu drops in through a clip (switcher.css `drop`), and a press on a
 * part of it not yet uncovered goes to what is under it (on a busy machine the 140 ms take much longer).
 */
export const settled = (element) => element.evaluate((node) => Promise.all(document.getAnimations()
  .filter((animation) => { const target = animation.effect && animation.effect.target; return target && target.contains(node) && animation.effect.getComputedTiming().endTime !== Infinity; })
  .map((animation) => animation.finished.catch(() => {}))).then(() => null)).catch(() => {});

/**
 * Click an element (a real click: `options` as puppeteer's) until `done()` says it did what it does: a click the overlay
 * ignored (it came before Chrome had seen the overlay visible long enough) is made again, a few times. `find()` gives the
 * element each time (the switcher may have drawn it anew meanwhile). Resolves to done()'s answer.
 */
export async function clickFor(find, done, options = {}) {
  for (let tries = 0; ; tries++) {
    const element = await find();
    if (!element) throw new Error('nothing to click');
    await settled(element);
    await element.click(options).catch(() => {}); // (drawn anew under the pointer: tried again)
    const result = await waitFor(done, { timeout: 1500 });
    if (result || tries >= 3) return result;
  }
}

/** Right-click a card: its menu opens (that card selected). */
export async function cardMenu(frame, title, testid = 'card-tab') {
  if (!(await cardNamed(frame, title, testid))) throw new Error(`no card "${title}" (${testid})`);
  const opened = await clickFor(() => cardNamed(frame, title, testid), () => frame.evaluate(() => !!document.querySelector('[data-testid="menu"]')), { button: 'right' });
  if (!opened) throw new Error(`no menu for "${title}"`);
}

/** The labels of the innermost open menu (a submenu once one is open). */
export const menuLabels = (frame) => frame.evaluate(() => {
  const menus = [...document.querySelectorAll('[data-testid="menu"], [data-testid="submenu"]')];
  const menu = menus.at(-1);
  return menu ? [...menu.querySelectorAll('[data-testid="menu-item"]')].map((item) => item.querySelector('[data-testid="menu-item-label"]').textContent) : [];
});

/** Clicks the open menus' item labelled `label` (the innermost menu first); a submenu's item: resolves once it shows. */
export async function chooseItem(frame, label) {
  const find = () => frame.evaluateHandle((label) => {
    const menus = [...document.querySelectorAll('[data-testid="menu"], [data-testid="submenu"]')].reverse();
    for (const menu of menus) {
      const found = [...menu.querySelectorAll('[data-testid="menu-item"]')].find((item) => item.querySelector('[data-testid="menu-item-label"]').textContent === label);
      if (found) return found;
    }
    return null;
  }, label).then((handle) => handle.asElement());
  const item = await find();
  if (!item) throw new Error(`no menu item "${label}" in ${JSON.stringify(await menuLabels(frame))}`);
  if (!(await item.evaluate((element) => element.getAttribute('aria-haspopup') === 'menu'))) { // (chosen, it closes its menu)
    if (!(await clickFor(find, async () => !(await find())))) throw new Error(`the menu item "${label}" did not take the click`);
    return;
  }
  const shown = () => frame.evaluate((label) => [...document.querySelectorAll('[data-testid="submenu"]')].some((submenu) => submenu.getAttribute('aria-label') === label), label);
  if (!(await clickFor(find, shown))) throw new Error(`the submenu "${label}" did not open`);
}

/** Through the menus: choose(frame, 'Copy', 'Copy link') opens Copy ▸, then clicks Copy link. */
export async function choose(frame, ...labels) {
  for (const label of labels) await chooseItem(frame, label);
}

/** The switcher's own toast's text ('' when none shows). */
export const switcherToast = (frame) => frame.evaluate(() => { const toast = document.querySelector('[data-testid="toast"]'); return toast && !toast.hidden ? toast.textContent : ''; });

/** Runs the command palette's action `id` (Ctrl+K, `words` typed, its row clicked); resolves once the palette has closed. */
export async function runAction(frame, page, words, id) {
  const opened = () => frame.evaluate(() => !document.querySelector('[data-testid="palette"]').hidden);
  for (let tries = 0; tries < 2; tries++) { // (again only when the page had the keyboard: Ctrl+K in the palette closes it)
    const before = await keyCounts(frame, 'KeyK');
    await chord(page, 'Control', 'KeyK');
    if (await waitFor(opened) || !(await keyboardBack(frame, before, await keyCounts(frame, 'KeyK')))) break;
  }
  if (!(await opened())) throw new Error('the palette did not open');
  await page.keyboard.type(words);
  const row = () => frame.$(`[data-testid="palette-row-action"][data-action="${id}"]`);
  if (!(await waitFor(row))) throw new Error(`no action ${id} for "${words}"`);
  if (!(await clickFor(row, () => frame.evaluate(() => document.querySelector('[data-testid="palette"]').hidden)))) throw new Error(`the action ${id} did not run`);
}

/** The label of the menu item that has the focus ('' when none has). */
export const focusedItem = (frame) => frame.evaluate(() => {
  const item = document.activeElement && document.activeElement.closest('[data-testid="menu-item"]');
  return item ? item.querySelector('[data-testid="menu-item-label"]').textContent : '';
});
