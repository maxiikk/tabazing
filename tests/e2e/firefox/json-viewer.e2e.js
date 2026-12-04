// The JSON viewer in real Firefox: Firefox shows JSON responses in its own viewer, which the extension leaves alone; what
// that one doesn't take (JSON sent as plain text), or every JSON response once it is turned off (about:config
// devtools.jsonview.enabled), the extension's viewer shows.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers } from '../helpers/harness.js';
import { launchFirefox, sleep } from '../helpers/firefox.js';

const JSON_TEXT = '{"data": {"items": [1, 2, 3]}, "ok": true}';
let servers;
beforeAll(async () => {
  servers = await startServers();
  servers.serve('/api/json', Buffer.from(JSON_TEXT), 'application/json');
  servers.serve('/api/text', Buffer.from(JSON_TEXT), 'text/plain; charset=utf-8');
});
afterAll(async () => { await servers?.close(); });

async function viewerIn(browser, path) {
  const page = await browser.newPage();
  await page.goto(servers.main + path);
  await page.bringToFront();
  let shown = false;
  for (let wait = 0; wait < 30 && !shown; wait++) {
    await sleep(100);
    shown = await page.evaluate(() => Boolean(document.querySelector('[data-testid="json-viewer-host"]')));
  }
  if (!shown) await sleep(1500);
  const result = await page.evaluate(() => ({ viewer: Boolean(document.querySelector('[data-testid="json-viewer-host"]')), pre: document.querySelector('body > pre')?.textContent || null, firefox: Boolean(document.querySelector('body > #content')) }));
  await page.close();
  return result;
}

describe('the JSON viewer in Firefox, with Firefox’s own viewer on', () => {
  let browser;
  // (puppeteer's Firefox has it turned off)
  beforeAll(async () => { ({ browser } = await launchFirefox({ preferences: { 'devtools.jsonview.enabled': true } })); });
  afterAll(async () => { await browser?.close(); });

  it('leaves application/json to Firefox’s viewer', async () => {
    expect(await viewerIn(browser, '/api/json')).toMatchObject({ viewer: false, firefox: true });
  });
  it('shows JSON sent as text/plain, keeping the page’s text', async () => {
    expect(await viewerIn(browser, '/api/text')).toEqual({ viewer: true, pre: JSON_TEXT, firefox: false });
  });
});

describe('the JSON viewer in Firefox, with Firefox’s own viewer off', () => {
  let browser;
  beforeAll(async () => { ({ browser } = await launchFirefox({ preferences: { 'devtools.jsonview.enabled': false } })); });
  afterAll(async () => { await browser?.close(); });

  it('shows application/json', async () => {
    expect((await viewerIn(browser, '/api/json')).viewer).toBe(true);
  });
});
