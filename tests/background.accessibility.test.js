// background.js, the Accessibility check: axe-core, the rules and accessibility.js go into a page's top frame only when the
// tool runs, told to open with the texts in the extension's language; a page it can't run in says so.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { MESSAGE, KEY } from '../utils/constants.js';
import '../utils/wcag.js';
import '../utils/accessibility.js';
import './helpers/accessibility-checks.js';
import { environment, flush, freshWorker, seed, send, fromSwitcherPage } from './helpers/background.js';

freshWorker();
const CHECKS = ['common', 'keyboard', 'focus', 'dialogs', 'bypass', 'motion', 'colors', 'target-size', 'text-spacing', 'forms'];
const FILES = ['utils/vendor/axe.min.js', 'utils/wcag.js', 'utils/accessibility.js', ...CHECKS.map((name) => `utils/accessibility-checks/${name}.js`), 'utils/arrow-keys.js', 'utils/draggable.js', 'utils/page-tool-ui.js', 'accessibility.js'];
const calls = () => chrome.scripting.executeScript.mock.calls.map(([details]) => details);
const toggles = () => calls().filter((details) => details.func === environment.background.toggleAccessibility);
const injections = () => calls().filter((details) => details.files);
async function ask(message) {
  const { result, respond } = send({ type: MESSAGE.PAGE_TOOLS, ...message }, fromSwitcherPage());
  expect(result).toBe(true);
  for (let i = 0; i < 20 && !respond.mock.calls.length; i++) await flush();
  return respond.mock.calls[0][0];
}

describe('the page tool', () => {
  it('puts every check in, the common one first, and every file there is', () => {
    expect(environment.background.ACCESSIBILITY_FILES).toEqual(FILES);
    for (const file of FILES) expect(existsSync(resolve(process.cwd(), file)), file).toBe(true);
    expect(readdirSync(resolve(process.cwd(), 'utils/accessibility-checks')).map((name) => name.replace(/\.js$/, '')).sort()).toEqual([...CHECKS].sort());
  });

  it('puts axe-core, the rules and the panel in the top frame when they aren’t there, then opens it', async () => {
    const { tab } = seed('https://shop.example/');
    const say = vi.fn();
    await environment.background.pageTool(structuredClone(tab), 'accessibility', say);
    expect(injections()).toEqual([{ target: { tabId: tab.id, frameIds: [0] }, files: FILES }]);
    expect(toggles()).toHaveLength(2);
    expect(toggles()[0].target).toEqual({ tabId: tab.id, frameIds: [0] });
    expect(toggles()[0].args[0].texts.title).toBe('Accessibility check');
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page'); // (the fake page never answers that it opened)
  });

  it('only tells it to toggle when it is there already', async () => {
    const { tab } = seed('https://shop.example/');
    const say = vi.fn();
    chrome.scripting.executeScript.mockResolvedValueOnce([{ result: true }]);
    await environment.background.pageTool(structuredClone(tab), 'accessibility', say);
    expect(injections()).toEqual([]);
    expect(toggles()).toHaveLength(1);
    expect(say).not.toHaveBeenCalled();
  });

  it('a page that takes no scripts, the browser’s own pages and the switcher’s say it can’t run there', async () => {
    const say = vi.fn();
    const { tab } = seed('https://store.example/');
    chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await environment.background.pageTool(structuredClone(tab), 'accessibility', say);
    expect(say).toHaveBeenLastCalledWith('Page tools can’t run on this page');
    chrome.scripting.executeScript.mockReset();
    for (const url of ['chrome://settings/', environment.background.SWITCHER_URL]) {
      const { tab: other } = seed(url);
      say.mockClear();
      await environment.background.pageTool(structuredClone(other), 'accessibility', say);
      expect(say, url).toHaveBeenCalledWith('Page tools can’t run on this page');
    }
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('runs in the page: toggles a live copy, says false when there is none or it is orphaned', () => {
    const { toggleAccessibility } = environment.background;
    const toggle = vi.fn();
    window.__tabazingAccessibility = { alive: () => true, toggle };
    try {
      expect(toggleAccessibility({ texts: {} })).toBe(true);
      expect(toggle).toHaveBeenCalledWith({ texts: {} });
      window.__tabazingAccessibility.alive = () => false;
      expect(toggleAccessibility({})).toBe(false);
    } finally { delete window.__tabazingAccessibility; }
    expect(toggleAccessibility({})).toBe(false);
  });

  it('starts from the switcher once it has gone, not on a page it can’t run in', async () => {
    const { tab } = seed('https://shop.example/');
    expect(await ask({ action: 'start', tool: 'accessibility', tabId: tab.id })).toEqual({ ok: true });
    expect(toggles()).toEqual([]);
    await vi.advanceTimersByTimeAsync(environment.background.PAGE_TOOLS_DELAY_MILLISECONDS + 50);
    await flush(20);
    expect(toggles().length).toBeGreaterThan(0);
    chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'));
    expect(await ask({ action: 'start', tool: 'accessibility', tabId: tab.id })).toEqual({ ok: false });
    const { tab: settings } = seed('chrome://settings/');
    expect(await ask({ action: 'start', tool: 'accessibility', tabId: settings.id })).toEqual({ ok: false });
  });
});

describe('the texts', () => {
  it('has every text and plural the page reads, placeholders left for the page to fill', async () => {
    const setup = await environment.background.accessibilityTexts();
    const source = readFileSync(resolve(process.cwd(), 'accessibility.js'), 'utf8');
    const read = [...new Set([...source.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))];
    for (const name of read) expect(setup.texts[name], name).toEqual(expect.any(String));
    const plurals = [...new Set([...source.matchAll(/plural\('(\w+)'/g), ...source.matchAll(/plural\(severity \+ 's'/g)].map(([, name]) => name).filter(Boolean)), 'errors', 'warnings', 'notices', 'reviews'];
    for (const name of plurals) expect(setup.plurals[name], name).toMatchObject({ one: expect.any(String), other: expect.any(String) });
    expect(setup.texts.checking).toBe('Checking… {percent}%');
    expect(setup.plurals.errors).toMatchObject({ one: '{count} error', other: '{count} errors' });
    expect(setup.dir).toBe('ltr');
    expect(setup.target).toBe('');

  });

  it('gives the most found rules a title and an explanation, its own checks too', async () => {
    const { rules } = await environment.background.accessibilityTexts();
    expect(Object.keys(rules).length).toBeGreaterThan(30);
    for (const [id, rule] of Object.entries(rules)) {
      expect(rule.title, id).toMatch(/\S/);
      expect(rule.help.length, id).toBeGreaterThan(rule.title.length);
    }
    const own = [...Object.keys(globalThis.__tabazingAccessibilityRules.OWN_RULES), ...Object.values(globalThis.__tabazingAccessibilityChecks.modules).flatMap((module) => Object.keys(module.rules))];
    expect(own.length).toBeGreaterThan(20);
    for (const id of own) expect(rules, id).toHaveProperty(id);
    expect(rules['image-alt'].title).toBe('Image without alternative text');
  });

  it('tells the page the target it was last set to', async () => {
    await chrome.storage.local.set({ [KEY.ACCESSIBILITY_TARGET]: '2.1-AAA' });
    expect((await environment.background.accessibilityTexts()).target).toBe('2.1-AAA');
  });
});
