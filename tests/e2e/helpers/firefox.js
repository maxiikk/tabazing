// The Firefox copy (scripts/firefox.js) in real Firefox, through puppeteer's WebDriver BiDi: built afresh, installed as a
// temporary add-on, with a fixed internal address (Firefox gives each install a random moz-extension uuid otherwise).
// Which Firefox: firefox-path.js. The extension's page, its background, the switcher over a page and Firefox's own window
// (its tab strip, its right-click menus), for the tests to drive and read.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import puppeteer from 'puppeteer';
import { build, OUT, GECKO_ID } from '../../../scripts/firefox.js';
import { findFirefox } from './firefox-path.js';
import { waitFor, chord } from './scenario.js';

export const UUID = '6f1e2d3c-4b5a-4c7d-8e9f-0a1b2c3d4e5f';
export const ORIGIN = `moz-extension://${UUID}`;
// Firefox's ids for the extension's things in its window (ext-menus.js, ext-browserAction.js: its widget id first).
const WIDGET = GECKO_ID.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
const MENU_ITEM = `${WIDGET}-menuitem-_`; // + the item's id
/** The toolbar button's element. */
export const TOOLBAR_BUTTON = `${WIDGET}-browser-action`;
export const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
// Clicks in the overlay count once its page has seen it visible a while (LIMITS.POINTER_VISIBLE_MILLISECONDS, 300).
const POINTER_READY_MILLISECONDS = 500;

const FIREFOX = findFirefox();

// The built copy's manifest says `version` (the extension installed as another release).
function writeVersion(version) {
  const path = join(OUT, 'manifest.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), version }, null, 2) + '\n');
}

/** Firefox with the extension. `version`: installed as that release (FirefoxExtension.update installs another one over it). */
export async function launchFirefox({ preferences = {}, version = null } = {}) {
  if (!FIREFOX) throw new Error('No Firefox found: set FIREFOX_PATH, or run `npx puppeteer browsers install firefox@stable`');
  build();
  if (version) writeVersion(version);
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: FIREFOX, headless: true,
    // To run code in the extension's own pages and in Firefox's window: the flag, and the variable recent Firefox wants too.
    args: ['--remote-allow-system-access'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: { 'xpinstall.signatures.required': false, 'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }), ...preferences },
  });
  await browser.installExtension(OUT);
  const firstPages = await browser.pages();
  const extension = await FirefoxExtension.open(browser);
  for (const page of firstPages) await page.close(); // (Firefox's first tab: not one the tests use)
  return { browser, extension };
}

// The extension's side, through one of its own pages (a page may go to the switcher's page: it is web accessible). It is
// a tab of the window, which the extension leaves out of everything (its own page).
export class FirefoxExtension {
  static async open(browser, { skipFirstRun = true } = {}) {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await page.evaluate((url) => { location.href = url; }, `${ORIGIN}/markup/switcher.html`);
    for (let wait = 0; wait < 100; wait++) {
      await sleep(50);
      if (await page.evaluate(() => typeof chrome !== 'undefined' && !!chrome.tabs).catch(() => false)) break;
    }
    const extension = new FirefoxExtension(browser, page);
    if (skipFirstRun) await extension.skipFirstRun();
    return extension;
  }
  constructor(browser, page) { this.browser = browser; this.page = page; this.modules = false; }
  run(callback, ...parameters) { return this.page.evaluate(callback, ...parameters); }

  /**
   * No tour over the switcher (and no notes: the install says which version's were seen, kept). Tabs opening from now on
   * are not the ones a starting browser puts back.
   */
  async skipFirstRun() {
    await waitFor(() => this.run(() => chrome.storage.local.get('onb').then((stored) => !!(stored.onb && stored.onb.seen))), { timeout: 5000 });
    await this.run(() => chrome.storage.local.get('onb').then(({ onb }) => chrome.storage.local.set({ onb: { ...onb, at: 1, tour: true, flyout: true } })));
    await this.run(() => chrome.storage.session.set({ bootAt: Date.now() - 60000 }));
  }

  /** The extension updated in place to `version` (Firefox: runtime.onInstalled, reason 'update'); its page opened again. */
  async update(version) {
    writeVersion(version);
    await (await this.browser.newPage()).goto('about:blank'); // (the update closes the extension's page: the window keeps a tab, and Firefox runs on)
    await this.browser.installExtension(OUT);
    await this.page.close().catch(() => {}); // (closed by the update, or else now)
    const fresh = await FirefoxExtension.open(this.browser, { skipFirstRun: false });
    this.page = fresh.page;
    this.modules = false;
  }

  // ---------------------------------------------------------------- what it keeps, and the tabs
  /** Every tab of the normal windows but the extension's own page, in their windows' order. */
  tabs() {
    return this.run(async (origin) => {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal'], populate: true });
      return windows.flatMap((found) => found.tabs.sort((first, second) => first.index - second.index)).filter((tab) => !tab.url.startsWith(origin));
    }, ORIGIN);
  }
  async tabNamed(title) { return (await this.tabs()).find((tab) => tab.title === title); }
  /** A page's tab id, by its address. */
  async tabId(page) {
    const url = page.url();
    const id = await this.run((url) => chrome.tabs.query({}).then((tabs) => (tabs.find((tab) => tab.url === url) || {}).id), url);
    if (!Number.isInteger(id)) throw new Error(`no tab for ${url}`);
    return id;
  }
  local(key) { return this.run((key) => chrome.storage.local.get(key).then((stored) => stored[key]), key); }
  setPreferences(preferences) {
    return this.run((wanted) => chrome.storage.local.get('prefs').then(({ prefs }) => chrome.storage.local.set({ prefs: { ...prefs, ...wanted } })), preferences);
  }
  /** Runs `callback` in the extension's page with its modules: `window.extensionModules.workspaces` (utils/workspaces.js), `.store` (utils/store.js). */
  async withModules(callback, ...parameters) {
    if (!this.modules) {
      // (as a string: the test runner would rewrite a dynamic import written in a function)
      await this.run("Promise.all(['workspaces', 'store'].map((name) => import(chrome.runtime.getURL(`utils/${name}.js`)))).then(([workspaces, store]) => { window.extensionModules = { workspaces, store }; })");
      this.modules = true;
    }
    return this.run(callback, ...parameters);
  }
  workspaces() { return this.withModules(() => window.extensionModules.workspaces.getWorkspaces()); }
  /** Change the workspaces as the extension does (utils/workspaces.js updateWorkspaces). */
  setWorkspaces(workspaces) { return this.withModules((wanted) => window.extensionModules.workspaces.updateWorkspaces(() => wanted).then(() => null), workspaces); }
  bindings() { return this.run(() => chrome.storage.session.get('workspaceTabs').then((stored) => stored.workspaceTabs || {})); }
  /** Sends the background a MESSAGE.WORKSPACE, as the switcher does; resolves to its answer. */
  workspaceAction(message) { return this.run((message) => chrome.runtime.sendMessage({ type: 'tabazing:workspace', ...message }), message); }

  // ---------------------------------------------------------------- the notes the background shows on pages
  /**
   * From now on, every short note the background shows on a page (MESSAGE.PAGE_TOAST) is kept in its page (Firefox lets an
   * extension page reach it): toasts() reads them. A background Firefox stopped and started again is a new page: called
   * again, it keeps them there.
   */
  watchToasts() {
    return this.run(async () => {
      const background = await browser.runtime.getBackgroundPage();
      if (background.pageToasts) return;
      background.pageToasts = [];
      const send = background.chrome.tabs.sendMessage;
      background.chrome.tabs.sendMessage = function (tabId, message, ...rest) {
        if (message && message.type === 'tabazing:page-toast') background.pageToasts.push({ tabId, text: message.text });
        return send.call(this, tabId, message, ...rest);
      };
    });
  }
  toasts() { return this.run(() => browser.runtime.getBackgroundPage().then((background) => JSON.parse(JSON.stringify(background.pageToasts || [])))); }
  /** The first note (since `from` of them) with `part` in it; resolves to it ({ tabId, text }), or undefined after a while. */
  toast(part, from = 0) { return waitFor(async () => (await this.toasts()).slice(from).find((toast) => toast.text.includes(part))); }

  // ---------------------------------------------------------------- pages, and the switcher over them
  /** A new tab at `address`, in front, ready for shortcuts (its switcher is prepared in it). */
  async openPage(address) {
    const page = await this.browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(address);
    return this.ready(page);
  }
  /** `page` in front, ready for shortcuts. */
  async ready(page) {
    await page.bringToFront();
    await waitFor(() => page.evaluate(() => !!document.querySelector('[data-testid="overlay-frame"]')), { timeout: 5000 });
    return page;
  }
  /** The switcher's frame over `page` (the overlay), or null. Puppeteer lists it as about:blank; it runs fine. */
  async overlayFrame(page) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      if (await frame.evaluate((origin) => location.origin === origin, ORIGIN).catch(() => false)) return frame;
    }
    return null;
  }
  /** The switcher in its own window, or null. */
  async switcherWindow() {
    for (const page of await this.browser.pages()) {
      if (page === this.page) continue;
      if (await page.evaluate((origin) => location.origin === origin && /[?&]t=/.test(location.search), ORIGIN).catch(() => false)) return page;
    }
    return null;
  }
  /** The switcher over `page` once it is on screen and `ready` (a test run in it, given `argument`) holds: its frame, or null after a while. */
  shownOver(page, ready = () => true, { timeout = 8000, argument } = {}) {
    return waitFor(async () => {
      const frame = await this.overlayFrame(page);
      return frame && await frame.evaluate(ready, argument).catch(() => false) && await page.evaluate(() => document.querySelector('[data-testid="overlay-frame"]')?.style.visibility === 'visible') && frame;
    }, { timeout });
  }
  /** Alt+E over `page` (brought to the front): resolves to the switcher's frame, drawn and taking clicks. */
  async openOver(page, ready = () => true) {
    await this.ready(page);
    await chord(page, 'Alt', 'KeyE');
    const frame = await this.shownOver(page, () => document.documentElement.classList.contains('revealed') && !document.querySelector('[data-testid="app"]').hidden);
    if (!frame) throw new Error('the switcher did not open over ' + page.url());
    if (!(await waitFor(() => frame.evaluate(ready)))) throw new Error('the switcher did not show what was waited for');
    await sleep(POINTER_READY_MILLISECONDS);
    return frame;
  }
  /** Is the switcher over `page` closed (its frame unseen)? */
  async closedOver(page) {
    const frame = await this.overlayFrame(page);
    return !frame || !(await frame.evaluate(() => document.documentElement.classList.contains('revealed')).catch(() => false));
  }
  /** Until the switcher over `page` has closed (by itself); resolves to whether it has. */
  switcherClosed(page) { return waitFor(() => this.closedOver(page)); }
  /** Esc (a few times: one per thing open in it) until the switcher over `page` has closed; resolves to whether it has. */
  async closeOver(page) {
    for (let tries = 0; tries < 4 && !(await this.closedOver(page)); tries++) {
      await page.keyboard.press('Escape').catch(() => {});
      await waitFor(() => this.closedOver(page), { timeout: 1000 });
    }
    return this.closedOver(page);
  }

  // ---------------------------------------------------------------- its background, an event page
  /** 'running' or 'stopped' (Firefox starts it again for what it listens to: a message, a menu shown, a tab event). */
  backgroundState() { return this.inBrowserWindow((id) => String(WebExtensionPolicy.getByID(id).extension.backgroundState), GECKO_ID); }
  /**
   * Stops the background, as Firefox does once it has been unused a while (extensions.background.idle.timeout); resolves
   * once it has stopped (what listens to it may start it again at once: a new page). Firefox would put it off while one of
   * its listeners is still at work, or while its developer tools are open, and say nothing: here it stops all the same, and
   * this throws if the page that ran before is still the one running.
   */
  async stopBackground() {
    await this.run(() => browser.runtime.getBackgroundPage().then((background) => { background.runningBeforeStop = true; }));
    await this.inBrowserWindow((id) => WebExtensionPolicy.getByID(id).extension.terminateBackground({ ignoreDevToolsAttached: true, disableResetIdleForTest: true }), GECKO_ID);
    const stopped = await waitFor(async () => (await this.backgroundState()) === 'stopped'
      || ((await this.backgroundState()) === 'running' && !(await this.run(() => browser.runtime.getBackgroundPage().then((background) => !!background.runningBeforeStop)))), { timeout: 5000 });
    if (!stopped) throw new Error('the background did not stop');
  }

  // ---------------------------------------------------------------- Firefox's own window
  /**
   * Runs `callback(...parameters)` in Firefox's browser window itself (browser.xhtml, with its rights: the tab strip, its
   * menus, `gBrowser`); its parameters and answer go as JSON. Puppeteer has no call for that: WebDriver BiDi has (Firefox's
   * `moz:scope`, allowed by --remote-allow-system-access).
   */
  async inBrowserWindow(callback, ...parameters) {
    const connection = this.browser.connection;
    const { result: { contexts } } = await connection.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
    const window = contexts.find((context) => context.url === 'chrome://browser/content/browser.xhtml');
    if (!window) throw new Error('no browser window');
    const { result } = await connection.send('script.callFunction', {
      functionDeclaration: `async function (json) { const answer = await (${callback.toString()})(...JSON.parse(json)); return JSON.stringify(answer === undefined ? null : answer); }`,
      arguments: [{ type: 'string', value: JSON.stringify(parameters) }], target: { context: window.context }, awaitPromise: true,
    });
    if (result.type !== 'success') throw new Error(result.exceptionDetails?.text || 'failed in the browser window');
    return JSON.parse(result.result.value);
  }

  // ---------------------------------------------------------------- Firefox's right-click menus, in its window
  /**
   * Opens Firefox's menu `menuId` ('tabContextMenu': a tab's, 'toolbar-context-menu': a toolbar button's) with a right-click
   * on a tab of its tab strip ({ tab: its title }) or an element of its window ({ id }). Resolves to its state ('open').
   */
  rightClick(menuId, on) {
    return this.inBrowserWindow(async (menuId, on) => {
      const target = on.id ? document.getElementById(on.id) : [...gBrowser.tabs].find((tab) => tab.label === on.tab);
      const menu = document.getElementById(menuId);
      const shown = new Promise((resolve) => menu.addEventListener('popupshown', resolve, { once: true }));
      const box = target.getBoundingClientRect();
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, view: window }));
      await Promise.race([shown, new Promise((resolve) => setTimeout(resolve, 3000))]);
      return menu.state;
    }, menuId, on);
  }
  /** The tab strip's menu on the tab titled `title`. */
  tabMenu(title) { return this.rightClick('tabContextMenu', { tab: title }); }
  /** The extension's items in the open menu `menuId`: { [item id]: { label, checked, type } }, those Firefox shows. */
  menuItems(menuId) {
    return this.inBrowserWindow((menuId, prefix) => {
      const found = {};
      for (const element of document.getElementById(menuId).querySelectorAll('[id^="' + prefix + '"]')) {
        if (element.hidden || element.localName === 'menuseparator') continue;
        found[element.id.slice(prefix.length)] = { label: element.getAttribute('label'), checked: element.getAttribute('checked') === 'true', type: element.getAttribute('type') || element.localName };
      }
      return found;
    }, menuId, MENU_ITEM);
  }
  /** Until the open menu `menuId` shows its items as `test` wants them (Firefox makes them right for its tab as it shows). */
  menuItemsWhen(menuId, test) { return waitFor(async () => { const items = await this.menuItems(menuId); return test(items) && items; }); }
  /**
   * Clicks the item `id` of the open menu `menuId` (its submenus opened on the way, as a user goes); resolves once the menu
   * has closed. Firefox makes the menu again when the extension changes it as it shows (menus.refresh): what was being opened
   * then is gone, and the way to the item is taken again.
   */
  async chooseMenuItem(menuId, id) {
    const chosen = await this.inBrowserWindow(async (menuId, elementId) => {
      const menu = document.getElementById(menuId);
      const event = (target, name) => new Promise((resolve) => { target.addEventListener(name, () => resolve(true), { once: true }); setTimeout(() => resolve(false), 1500); });
      for (let tries = 0; tries < 5; tries++) {
        const item = document.getElementById(elementId);
        if (!item || menu.state !== 'open') return false;
        const path = [];
        for (let node = item.parentElement; node && node !== menu; node = node.parentElement) if (node.localName === 'menu') path.unshift(node);
        let reached = true;
        for (const parent of path) {
          if (parent.menupopup.state === 'open') continue;
          const opened = event(parent.menupopup, 'popupshown');
          parent.openMenu(true);
          if (!(await opened) || !item.isConnected) { reached = false; break; }
        }
        if (!reached || !item.isConnected) continue;
        const hidden = event(menu, 'popuphidden');
        item.closest('menupopup').activateItem(item);
        if ((await hidden) || menu.state === 'closed') return true;
      }
      return false;
    }, menuId, MENU_ITEM + id);
    if (!chosen) throw new Error(`the menu item ${id} could not be chosen`);
  }
  closeMenu(menuId) { return this.inBrowserWindow((menuId) => { const menu = document.getElementById(menuId); if (menu.state !== 'closed') menu.hidePopup(); }, menuId); }
}
