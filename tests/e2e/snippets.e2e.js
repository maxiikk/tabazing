// Text snippets in real Chrome: an abbreviation typed in a textarea, a text box and a rich editor (contenteditable) is
// replaced by its snippet (snippets.js, then snippet-insert.js put in by the background), as typing would put it in: the
// page hears an input event, Undo takes it back, the caret goes where {cursor} is. Never in a password field.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launch, startServers, sleep } from './helpers/harness.js';

let browser, extension, servers, page;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Form</title>
<textarea id="text"></textarea><input id="line" type="text"><input id="secret" type="password">
<div id="rich" contenteditable="true"></div>
<script>window.inputs = 0; document.addEventListener('input', () => { window.inputs++; });</script>`;
const SNIPPETS = [
  { id: 'sig', name: 'Signature', abbreviation: ';sig', body: 'Best regards,\nAnn', folder: '', uses: 0, used: 0, t: 1 },
  { id: 'hi', name: 'Greeting', abbreviation: ';hi', body: 'Hello {cursor}!', folder: '', uses: 0, used: 0, t: 1 },
];
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/form', Buffer.from(PAGE), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
  await extension.run((list) => chrome.storage.local.set({
    snippets: { list, seeded: true, settings: { expand: true, trigger: 'instant', sitesOff: [] } },
    snippetKeys: { abbreviations: list.map((snippet) => snippet.abbreviation), trigger: 'instant', sitesOff: [] },
  }), SNIPPETS);
  page = await browser.newPage();
  await page.goto(servers.main + '/form');
  await page.bringToFront();
}, 120_000);
afterAll(async () => { await browser?.close(); await servers?.close(); });

async function waitForValue(read, expected) {
  let value;
  for (let wait = 0; wait < 50; wait++) { value = await read(); if (value === expected) return value; await sleep(100); }
  return value;
}
const valueOf = (selector) => () => page.$eval(selector, (element) => element.value);

describe('typing an abbreviation, in Chrome', () => {
  it('in a textarea: replaced by its snippet, the page hears it, and Ctrl+Z takes it back', async () => {
    await page.click('#text');
    await page.keyboard.type('Thanks ;sig', { delay: 30 });
    expect(await waitForValue(valueOf('#text'), 'Thanks Best regards,\nAnn')).toBe('Thanks Best regards,\nAnn');
    expect(await page.evaluate(() => window.inputs)).toBeGreaterThan(11); // (the typing's, and the snippet's own)
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyZ');
    await page.keyboard.up('Control');
    await sleep(200);
    expect(await page.$eval('#text', (element) => element.value)).not.toContain('Best regards');
  });

  it('in a text box: the caret where {cursor} is, to type on from there', async () => {
    await page.click('#line');
    await page.keyboard.type(';hi', { delay: 30 });
    expect(await waitForValue(valueOf('#line'), 'Hello !')).toBe('Hello !');
    await page.keyboard.type('Ann');
    expect(await page.$eval('#line', (element) => element.value)).toBe('Hello Ann!');
  });

  it('in a rich editor (contenteditable)', async () => {
    await page.click('#rich');
    await page.keyboard.type('Bye ;sig', { delay: 30 });
    const text = () => page.$eval('#rich', (element) => element.innerText.replace(/\n+/g, '\n'));
    expect(await waitForValue(text, 'Bye Best regards,\nAnn')).toBe('Bye Best regards,\nAnn');
  });

  it('never in a password field', async () => {
    await page.click('#secret');
    await page.keyboard.type(';sig', { delay: 30 });
    await sleep(1000);
    expect(await page.$eval('#secret', (element) => element.value)).toBe(';sig');
  });

  it('counts each use', async () => {
    const uses = await extension.run(() => chrome.storage.local.get('snippets').then(({ snippets }) => Object.fromEntries(snippets.list.map((snippet) => [snippet.id, snippet.uses]))));
    expect(uses).toEqual({ sig: 2, hi: 1 });
  });
});
