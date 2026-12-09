// background.js, Site CSS & JS: what pages get is kept the same as the rules (utils/site-code-scripts.js): the CSS through one
// registered content script (site-css.js, for the hosts of the rules with CSS: none, nowhere), each rule's JS as a user script
// only while the optional "userScripts" permission is granted and the browser allows it; again on startup, mending what is
// missing. The editor's panel asks about its own page; the manager page about scripts; errors scripts throw come back here.
import { describe, it, expect, vi } from 'vitest';
import { KEY, MESSAGE } from '../utils/constants.js';
import { getSiteCode, saveRule, setRuleEnabled } from '../utils/site-code.js';
import { syncSiteCode } from '../utils/site-code-scripts.js';
import { environment, flush, freshWorker, seed, send, fromPage, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const SITE = 'https://shop.example';
const settle = async () => { await vi.advanceTimersByTimeAsync(50); await flush(30); };
const cssScript = () => chrome._data.contentScripts.get('site-code-css');
const userScriptIds = () => [...chrome._data.userScripts.keys()];
const managerSender = () => ({ id: chrome.runtime.id, url: chrome.runtime.getURL('markup/site-code-manager.html') });
async function ask(message, sender) {
  const { result, respond } = send({ type: MESSAGE.SITE_CODE, ...message }, sender);
  expect(result).toBe(true);
  for (let i = 0; i < 40 && !respond.mock.calls.length; i++) { await vi.advanceTimersByTimeAsync(10); await flush(); }
  return respond.mock.calls[0][0];
}
// Chrome without "Allow User Scripts" on: reading the API throws.
const scriptsNotAllowed = () => chrome.userScripts.getScripts.mockImplementation(() => { throw new Error('The userScripts API is not available'); });

describe('what pages get, kept the same as the rules', () => {
  it('a rule’s CSS: site-css.js registered for its host from the start of the load, the CSS stored for it, put in the open pages it applies to', async () => {
    const { tab } = seed(SITE + '/cart');
    const other = chrome._addTab({ url: 'https://elsewhere.example/' });
    await saveRule({ name: 'Bigger', scope: 'site', target: SITE, css: 'body { font-size: 20px }' });
    await settle();
    expect(cssScript()).toMatchObject({ js: ['site-css.js'], matches: ['https://shop.example/*'], runAt: 'document_start', allFrames: true, persistAcrossSessions: true });
    expect(chrome.storage.local._data.get(KEY.SITE_CSS)).toEqual([{ id: expect.any(String), match: '^https://shop\\.example(?:[/?]|$)', css: 'body { font-size: 20px }' }]);
    const injected = chrome.scripting.executeScript.mock.calls.map(([details]) => details).filter((details) => details.files);
    expect(injected).toEqual([{ target: { tabId: tab.id, allFrames: true }, files: ['site-css.js'] }]);
    expect(injected.some((details) => details.target.tabId === other.id)).toBe(false);
  });

  it('turned off, its CSS leaves (the pages’ site-css.js takes it out at once) and nothing is registered any more', async () => {
    const rule = await saveRule({ scope: 'site', target: SITE, css: 'a { color: red }' });
    await settle();
    expect(cssScript()).toBeTruthy();
    await setRuleEnabled(rule.id, false);
    await settle();
    expect(cssScript()).toBeUndefined();
    expect(chrome.storage.local._data.get(KEY.SITE_CSS)).toEqual([]);
  });

  it('a rule’s JS: a user script for its host, in its world and at its time, with messages from its world on; off: unregistered', async () => {
    const rule = await saveRule({ scope: 'pattern', target: 'https://*.shop.example/app/*', js: 'console.log(1)', runAt: 'document_start', world: 'MAIN' });
    await settle();
    expect(chrome._data.userScriptWorld).toEqual({ messaging: true });
    expect(userScriptIds()).toEqual(['site-code-relay', 'site-code-' + rule.id]);
    expect(chrome._data.userScripts.get('site-code-' + rule.id)).toMatchObject({ matches: ['https://*.shop.example/*'], runAt: 'document_start', world: 'MAIN' });
    expect(chrome._data.userScripts.get('site-code-' + rule.id).js[0].code).toContain('console.log(1)');
    await setRuleEnabled(rule.id, false);
    await settle();
    expect(userScriptIds()).toEqual([]);
    expect(cssScript()).toBeUndefined(); // (no CSS: site-css.js goes nowhere)
  });

  it('doing it again changes nothing; on startup what went missing is registered again', async () => {
    await saveRule({ scope: 'site', target: SITE, css: 'a{}', js: 'go()' });
    await settle();
    vi.clearAllMocks();
    await syncSiteCode();
    expect(chrome.userScripts.register).not.toHaveBeenCalled();
    expect(chrome.scripting.registerContentScripts).not.toHaveBeenCalled();
    chrome._data.userScripts.clear();
    chrome._data.contentScripts.clear();
    chrome.runtime.onStartup._emit();
    await settle();
    expect(userScriptIds()).toHaveLength(1);
    expect(cssScript()).toBeTruthy();
  });

  it('without the "userScripts" permission the scripts stay inert (CSS still works); granted later, they are registered', async () => {
    chrome.permissions.contains.mockResolvedValue(false);
    await saveRule({ scope: 'site', target: SITE, css: 'a{}', js: 'go()' });
    await settle();
    expect(chrome.userScripts.register).not.toHaveBeenCalled();
    expect(cssScript()).toBeTruthy();
    chrome.permissions.contains.mockResolvedValue(true);
    chrome.permissions.onAdded._emit({ permissions: ['userScripts'] });
    await settle();
    expect(userScriptIds()).toHaveLength(1);
  });

  it('granted, but Chrome’s "Allow User Scripts" is off: inert too, and the panel is told the switch is needed', async () => {
    scriptsNotAllowed();
    await saveRule({ scope: 'site', target: SITE, js: 'go()' });
    await settle();
    expect(chrome.userScripts.register).not.toHaveBeenCalled();
    const { tab } = seed(SITE + '/');
    const state = await ask({ action: 'state' }, fromPage(tab));
    expect(state.status).toEqual({ permission: true, usable: false, needsSwitch: true, canRunNow: false });
    expect(state.rules).toHaveLength(1);
  });
});

describe('the page tool and its panel', () => {
  it('puts the editor in the top frame with the page’s rules and its texts, when it isn’t there', async () => {
    const { tab } = seed(SITE + '/cart');
    await saveRule({ name: 'Here', scope: 'site', target: SITE, css: 'a{}' });
    await saveRule({ name: 'Elsewhere', scope: 'site', target: 'https://other.example', css: 'a{}' });
    await settle();
    vi.clearAllMocks();
    const say = vi.fn();
    await environment.background.pageTool(structuredClone(tab), 'site-code', say);
    const calls = chrome.scripting.executeScript.mock.calls.map(([details]) => details);
    expect(calls.filter((details) => details.files)).toEqual([{ target: { tabId: tab.id, frameIds: [0] }, files: ['utils/site-code-match.js', 'utils/vendor/acorn.js', 'utils/code-editor.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'site-css.js', 'site-code.js'] }]);
    const [setup] = calls.find((details) => details.func === environment.background.runSiteCode).args;
    expect(setup.rules.map((rule) => rule.name)).toEqual(['Here']);
    expect(setup.texts).toMatchObject({ title: 'Site CSS & JS', runAtOptions: { document_start: expect.any(String) }, worldOptions: { USER_SCRIPT: expect.any(String), MAIN: expect.any(String) } });
    expect(setup.texts.cssProblems.property).toContain('{name}');
  });

  it('can’t run on a browser page or the extension’s own', async () => {
    const say = vi.fn();
    const { tab } = seed('chrome://settings/');
    await environment.background.pageTool(structuredClone(tab), 'site-code', say);
    expect(say).toHaveBeenCalledWith('Page tools can’t run on this page');
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('saves a rule with the page it was saved on (none from a private window), and answers with the page’s rules', async () => {
    const { tab } = seed(SITE + '/cart#top');
    const answer = await ask({ action: 'save', rule: { name: 'Mine', scope: 'site', target: SITE, css: 'a{}' } }, fromPage(tab));
    expect(answer.rule).toMatchObject({ name: 'Mine', url: SITE + '/cart' });
    expect(answer.rules.map((rule) => rule.name)).toEqual(['Mine']);
    expect(cssScript()).toBeTruthy();
    const { tab: hidden } = seed(SITE + '/secret', { incognito: true });
    hidden.incognito = true;
    expect((await ask({ action: 'save', rule: { name: 'Private', scope: 'site', target: SITE } }, fromPage(hidden))).rule.url).toBe('');
  });

  it('a page asks only about its own top frame', () => {
    const { tab } = seed(SITE + '/');
    expect(send({ type: MESSAGE.SITE_CODE, action: 'state' }, { ...fromPage(tab), frameId: 3 }).result).toBeUndefined();
    expect(send({ type: MESSAGE.SITE_CODE, action: 'status' }, fromPage(tab)).result).toBe(true); // (answered as a page, not as the manager)
  });

  it('Run now: the script as it is in the editor, in the page’s top frame, its errors reported from there', async () => {
    const { tab } = seed(SITE + '/');
    const answer = await ask({ action: 'run', rule: { scope: 'site', target: SITE, world: 'USER_SCRIPT' }, js: 'document.title = "x"' }, fromPage(tab));
    expect(answer.ok).toBe(true);
    const [[details]] = chrome.userScripts.execute.mock.calls;
    expect(details).toMatchObject({ target: { tabId: tab.id, frameIds: [0] }, world: 'USER_SCRIPT', injectImmediately: true });
    expect(details.js[0].code).toContain('document.title = "x"');
    expect(details.js[0].code).toContain('"draft"');
  });

  it('Run now where the browser can’t run a script at once (Firefox, older Chrome): it says a reload is needed', async () => {
    const execute = chrome.userScripts.execute;
    delete chrome.userScripts.execute;
    try {
      const { tab } = seed(SITE + '/');
      expect(await ask({ action: 'run', rule: { scope: 'site', target: SITE }, js: 'x()' }, fromPage(tab))).toMatchObject({ ok: false, reason: 'reload' });
    } finally { chrome.userScripts.execute = execute; }
  });

  it('an error a rule’s script throws is kept for it and told to the editor in that tab; a message for no rule is ignored', async () => {
    const { tab } = seed(SITE + '/');
    const rule = await saveRule({ scope: 'site', target: SITE, js: 'boom()' });
    await settle();
    chrome.runtime.onUserScriptMessage._emit({ type: MESSAGE.SITE_CODE_ERROR, rule: rule.id, message: 'boom is not defined', line: 1, column: 1 }, { tab, url: tab.url });
    chrome.runtime.onUserScriptMessage._emit({ type: MESSAGE.SITE_CODE_ERROR, rule: 'unknown1', message: 'x' }, { tab, url: tab.url });
    await settle();
    const errors = chrome.storage.session._data.get(KEY.SITE_CODE_ERRORS);
    expect(Object.keys(errors)).toEqual([rule.id]);
    expect(errors[rule.id]).toMatchObject({ message: 'boom is not defined', line: 1, url: tab.url });
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(tab.id, { type: MESSAGE.SITE_CODE, action: 'error', error: expect.objectContaining({ rule: rule.id }) }, { frameId: 0 });
  });
});

describe('the manager page', () => {
  it('the switcher opens it next to the tab it was opened on; again, the one open comes to the front', async () => {
    const { tab } = seed(SITE + '/');
    expect(await ask({ action: 'manager', tabId: tab.id }, fromSwitcherPage())).toEqual({ ok: true });
    const url = chrome.runtime.getURL('markup/site-code-manager.html');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url, active: true, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
    await ask({ action: 'manager', tabId: tab.id }, fromSwitcherPage());
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
  });

  it('asks whether scripts can run, and their errors; after allowing them, it has them registered', async () => {
    chrome.permissions.contains.mockResolvedValue(false);
    await saveRule({ scope: 'site', target: SITE, js: 'go()' });
    await settle();
    expect((await ask({ action: 'status' }, managerSender())).status).toMatchObject({ permission: false, usable: false });
    chrome.permissions.contains.mockResolvedValue(true);
    const answer = await ask({ action: 'sync' }, managerSender());
    expect(answer.status).toMatchObject({ permission: true, usable: true, canRunNow: true });
    expect(userScriptIds()).toHaveLength(1);
  });

  it('a rule restored from a backup with JS stays off until turned on here', async () => {
    const { mergeSiteCode } = await import('../utils/site-code.js');
    await mergeSiteCode([{ name: 'From a file', scope: 'site', target: SITE, js: 'steal()', enabled: true }]);
    await settle();
    expect((await getSiteCode()).rules[0].enabled).toBe(false);
    expect(userScriptIds()).toEqual([]);
  });
});
