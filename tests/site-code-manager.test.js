import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY, MESSAGE } from '../utils/constants.js';
import { getSiteCode, saveRule, SITE_CODE_FILE_KIND } from '../utils/site-code.js';

// The Site CSS & JS manager: site-code-manager.js runs at import (top-level await) against its own markup, the rules read
// from storage, the background (status, edit, sync) answered by a stand-in here. Elements are found by data-testid only.
const BODY = readFileSync(resolve(process.cwd(), 'markup/site-code-manager.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
const allByTestId = (id, root = document) => [...root.querySelectorAll(`[data-testid="${id}"]`)];
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
const rows = () => allByTestId('site-code-manager-row');
const names = () => rows().map((row) => byTestIdIn(row, 'site-code-manager-row-name').textContent);
const byTestIdIn = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const key = (target, name, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));

let status, asked;
async function open(hash = '') {
  document.body.innerHTML = BODY;
  history.replaceState(null, '', `/markup/site-code-manager.html${hash}`);
  chrome._clearListeners();
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (message.type !== MESSAGE.SITE_CODE) return undefined;
    asked.push(message);
    if (message.action === 'status') return { status: { ...status }, errors: {} };
    if (message.action === 'edit') return { ok: true };
    return { ok: true };
  });
  vi.resetModules();
  await import('../site-code-manager.js');
  await flush();
}
async function seedRules() {
  await saveRule({ id: 'aaa', name: 'Dark mode', scope: 'site', target: 'https://example.com', css: 'body { background: black }' }, 1000);
  await saveRule({ id: 'bbb', name: 'Hide ads', scope: 'site', target: 'https://example.com', css: '.ad { display: none }', js: 'console.log(1)' }, 2000);
  await saveRule({ id: 'ccc', name: 'Wide news', scope: 'site', target: 'https://news.example.org', css: 'main { max-width: none }' }, 3000);
}

beforeEach(() => {
  status = { permission: true, usable: true, needsSwitch: false, canRunNow: true };
  asked = [];
  if (!globalThis.CSS) globalThis.CSS = {};
  if (!CSS.escape) CSS.escape = (value) => String(value).replace(/["\\]/g, '\\$&');
});
afterEach(() => { vi.useRealTimers(); });

describe('site code manager', () => {
  it('lists the rules grouped by site, in their order, with what each has; an empty list says how to start', async () => {
    await open();
    expect(rows()).toHaveLength(0);
    expect(byTestId('site-code-manager-empty').hidden).toBe(false);
    expect(byTestId('site-code-manager-empty-text').textContent).not.toBe('');
    await seedRules();
    await flush();
    expect(byTestId('site-code-manager-empty').hidden).toBe(true);
    expect(allByTestId('site-code-manager-group-name').map((element) => element.textContent)).toEqual(['example.com', 'news.example.org']);
    expect(names()).toEqual(['Dark mode', 'Hide ads', 'Wide news']);
    expect(byTestId('site-code-manager-count').textContent).toBe('3 rules');
    const [first, second] = rows();
    expect(allByTestId('site-code-manager-badge-js', first)).toHaveLength(0);
    expect(allByTestId('site-code-manager-badge-css', second)).toHaveLength(1);
    expect(allByTestId('site-code-manager-badge-js', second)).toHaveLength(1);
    expect(byTestIdIn(first, 'site-code-manager-row-where-target').dir).toBe('ltr');
  });

  it('search finds rules by name, site or code; Esc clears it, ↓ goes to the first', async () => {
    await seedRules();
    await open();
    const search = byTestId('site-code-manager-search');
    search.value = 'display';
    search.dispatchEvent(new Event('input'));
    expect(names()).toEqual(['Hide ads']);
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    expect(rows()).toHaveLength(0);
    expect(byTestId('site-code-manager-empty').hidden).toBe(false);
    key(search, 'Escape');
    expect(search.value).toBe('');
    expect(names()).toHaveLength(3);
    key(search, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('↓ ↑ Home End go through the rules; Space turns one off and on; Alt+↓ moves it within its site', async () => {
    await seedRules();
    await open();
    rows()[0].focus();
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement.dataset.id).toBe('bbb');
    key(document.activeElement, 'End');
    expect(document.activeElement.dataset.id).toBe('ccc');
    key(document.activeElement, 'Home');
    expect(document.activeElement.dataset.id).toBe('aaa');
    expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1);

    key(document.activeElement, ' ');
    await flush();
    expect((await getSiteCode()).rules[0].enabled).toBe(false);
    expect(rows()[0].classList.contains('off')).toBe(true);
    expect(byTestIdIn(rows()[0], 'site-code-manager-toggle').checked).toBe(false);
    expect(document.activeElement.dataset.id).toBe('aaa');
    key(document.activeElement, ' ');
    await flush();
    expect((await getSiteCode()).rules[0].enabled).toBe(true);

    key(document.activeElement, 'ArrowDown', { altKey: true });
    await flush();
    expect(names()).toEqual(['Hide ads', 'Dark mode', 'Wide news']);
    expect(document.activeElement.dataset.id).toBe('aaa');
    // the last of its site: no further down, into another site's rules
    key(document.activeElement, 'ArrowDown', { altKey: true });
    await flush();
    expect(names()).toEqual(['Hide ads', 'Dark mode', 'Wide news']);
    expect(byTestIdIn(rows()[1], 'site-code-manager-down').disabled).toBe(true);
    expect(byTestIdIn(rows()[0], 'site-code-manager-up').disabled).toBe(true);
    byTestIdIn(rows()[1], 'site-code-manager-up').click();
    await flush();
    expect(names()).toEqual(['Dark mode', 'Hide ads', 'Wide news']);
  });

  it('the switch turns a rule off; Duplicate copies it next to it', async () => {
    await seedRules();
    await open();
    const toggle = byTestIdIn(rows()[2], 'site-code-manager-toggle');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    await flush();
    expect((await getSiteCode()).rules[2].enabled).toBe(false);
    byTestIdIn(rows()[0], 'site-code-manager-duplicate').click();
    await flush();
    expect(names()).toEqual(['Dark mode', 'Dark mode (copy)', 'Hide ads', 'Wide news']);
    expect(byTestId('site-code-manager-toast-text').textContent).toContain('Dark mode (copy)');
  });

  it('Delete deletes a rule, Undo puts it back where it was', async () => {
    await seedRules();
    await open();
    rows()[1].focus();
    key(document.activeElement, 'Delete');
    await flush();
    expect(names()).toEqual(['Dark mode', 'Wide news']);
    expect(document.activeElement.dataset.id).toBe('ccc');
    expect(byTestId('site-code-manager-toast-text').textContent).toContain('Hide ads');
    const undo = byTestId('site-code-manager-toast-undo');
    expect(undo.hidden).toBe(false);
    undo.click();
    await flush();
    expect(names()).toEqual(['Dark mode', 'Hide ads', 'Wide news']);
    expect((await getSiteCode()).rules[1].js).toBe('console.log(1)');
  });

  it('Enter opens a rule in the editor on its site; one with nowhere to open says so', async () => {
    await seedRules();
    await saveRule({ id: 'ddd', name: 'Anywhere', scope: 'regex', target: '.*', css: 'a { color: red }' });
    await open();
    rows()[0].focus();
    key(document.activeElement, 'Enter');
    await flush();
    expect(asked).toContainEqual(expect.objectContaining({ action: 'edit', id: 'aaa' }));
    const anywhere = rows().find((row) => row.dataset.id === 'ddd');
    expect(byTestIdIn(anywhere, 'site-code-manager-edit').disabled).toBe(true);
    anywhere.focus();
    key(anywhere, 'Enter');
    await flush();
    expect(asked.filter((message) => message.action === 'edit')).toHaveLength(1);
    expect(byTestId('site-code-manager-toast-text').textContent).not.toBe('');
  });

  it('exports a rule as a file and imports one turned off', async () => {
    await seedRules();
    await open();
    let blob = null, download = '';
    URL.createObjectURL = vi.fn((value) => { blob = value; return 'blob:rule'; });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { download = this.download; });
    byTestIdIn(rows()[1], 'site-code-manager-export').click();
    expect(download).toBe('Hide ads.json');
    const file = JSON.parse(await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsText(blob); }));
    expect(file).toMatchObject({ kind: SITE_CODE_FILE_KIND, rule: expect.objectContaining({ name: 'Hide ads', js: 'console.log(1)' }) });
    click.mockRestore();

    const input = byTestId('site-code-manager-import-file');
    const pick = (text) => {
      Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => text }] });
      input.dispatchEvent(new Event('change'));
    };
    pick(JSON.stringify({ ...file, rule: { ...file.rule, name: 'Imported' } }));
    await flush();
    const imported = (await getSiteCode()).rules.find((rule) => rule.name === 'Imported');
    expect(imported).toMatchObject({ enabled: false, js: 'console.log(1)' });
    expect(names()).toContain('Imported');
    expect(byTestId('site-code-manager-toast-text').textContent).toContain('Imported');

    pick('not json');
    await flush();
    expect((await getSiteCode()).rules).toHaveLength(4);
    expect(byTestId('site-code-manager-toast-text').textContent).not.toContain('Imported');
  });

  it('while scripts can’t run, a rule with JS asks to allow them, then for the switch; once allowed it says so', async () => {
    status = { permission: false, usable: false, needsSwitch: false, canRunNow: false };
    chrome.permissions.request.mockImplementation(async () => { status = { permission: true, usable: false, needsSwitch: true, canRunNow: false }; return true; });
    await seedRules();
    await open();
    expect(byTestId('site-code-manager-setup').hidden).toBe(false);
    expect(byTestId('site-code-manager-allow').hidden).toBe(false);
    expect(byTestId('site-code-manager-details').hidden).toBe(true);
    expect(byTestId('site-code-manager-badge-js').classList.contains('inactive')).toBe(true);

    byTestId('site-code-manager-allow').click();
    await flush();
    expect(chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['userScripts'] });
    expect(asked).toContainEqual(expect.objectContaining({ action: 'sync' }));
    expect(byTestId('site-code-manager-allow').hidden).toBe(true);
    expect(byTestId('site-code-manager-details').hidden).toBe(false);
    expect(document.activeElement).toBe(byTestId('site-code-manager-details'));

    byTestId('site-code-manager-details').click();
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

    status = { permission: true, usable: true, needsSwitch: false, canRunNow: true };
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(byTestId('site-code-manager-setup').hidden).toBe(true);
    expect(byTestId('site-code-manager-ready').hidden).toBe(false);
    expect(byTestId('site-code-manager-badge-js').classList.contains('inactive')).toBe(false);
  });

  it('without rules with JS, the setup shows only when opened for it (#setup), its button focused', async () => {
    status = { permission: false, usable: false, needsSwitch: false, canRunNow: false };
    await open();
    expect(byTestId('site-code-manager-setup').hidden).toBe(true);
    await open('#setup');
    expect(byTestId('site-code-manager-setup').hidden).toBe(false);
    expect(document.activeElement).toBe(byTestId('site-code-manager-allow'));
  });

  it('shows the error a rule’s script threw', async () => {
    await seedRules();
    chrome.runtime.sendMessage.mockReset();
    await open();
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message.action === 'status'
      ? { status: { ...status }, errors: { bbb: { message: 'boom is not defined', line: 3 } } } : { ok: true }));
    await chrome.storage.session.set({ [KEY.SITE_CODE_ERRORS]: { bbb: { message: 'boom is not defined', line: 3 } } });
    await flush();
    const row = rows().find((element) => element.dataset.id === 'bbb');
    expect(allByTestId('site-code-manager-badge-failed', row)).toHaveLength(1);
    expect(byTestIdIn(row, 'site-code-manager-row-error-text').textContent).toContain('boom is not defined');
    expect(byTestIdIn(row, 'site-code-manager-row-error-text').textContent).toContain('3');
  });
});
