// Link preview end to end, in headless Chrome for Testing with the unpacked extension: Shift+click on a link shows its
// page in a preview over the page (link-preview.js -> markup/peek.html -> the page in its frame), even a page that
// refuses to be framed (X-Frame-Options: DENY, CSP frame-ancestors 'none'): the background lifts those two headers,
// only for frames the extension's own page loads in that tab, and only while the preview is open.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch, sleep } from './helpers/harness.js';

let server, browser, extension;
const poll = (check, timeout = 10000) => expect.poll(check, { timeout, interval: 100 });
const html = (text) => Buffer.from(`<!doctype html><meta charset="utf-8">${text}`);
const sessionRules = () => extension.run(() => chrome.declarativeNetRequest.getSessionRules());

beforeAll(async () => {
  server = await startServers();
  server.serve('/denied', html('<title>Denied</title><h1 data-testid="said">Framed after all</h1>'), 'text/html; charset=utf-8',
    { 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", 'cache-control': 'no-store' });
  server.serve('/links', html(`<title>Links</title><p><a data-testid="link" href="${server.cross}/denied">A page that refuses frames</a></p>`), 'text/html; charset=utf-8');
  ({ browser, extension } = await launch());
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('link preview', () => {
  it('Shift+click shows a page that refuses to be framed, in a preview over the page; its × closes it and its rules go', async () => {
    const page = await browser.newPage();
    await page.bringToFront(); // (Shift goes to the focused page)
    await page.setViewport({ width: 1200, height: 800 });
    await page.goto(`${server.main}/links`);
    await sleep(300); // (the content script is in)
    expect(await sessionRules()).toEqual([]);

    await page.keyboard.down('Shift');
    await page.click('[data-testid="link"]');
    await page.keyboard.up('Shift');

    // The target's own frame, inside the extension's peek page, with its content: the headers were lifted.
    const target = `${server.cross}/denied`;
    await poll(() => page.frames().some((frame) => frame.url() === target)).toBe(true);
    const frame = page.frames().find((x) => x.url() === target);
    expect(frame.parentFrame().url()).toMatch(new RegExp(`^chrome-extension://${extension.id}/markup/peek\\.html`));
    await poll(() => frame.evaluate(() => document.querySelector('[data-testid="said"]')?.textContent).catch(() => null)).toBe('Framed after all');
    expect(page.url()).toBe(`${server.main}/links`); // (the page itself stayed)

    // The rules: for this tab, for sub-frames the extension starts, nothing wider.
    const tabId = await extension.tabId(page);
    const rules = await sessionRules();
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule.condition.tabIds).toEqual([tabId]);
      expect(rule.condition.initiatorDomains).toEqual([extension.id]);
      expect(rule.condition.resourceTypes).toEqual(['sub_frame']);
    }
    expect(rules.flatMap((rule) => rule.action.responseHeaders || []).map((header) => header.header.toLowerCase())).toEqual(expect.arrayContaining(['x-frame-options', 'content-security-policy']));

    // The page itself still can't frame it (the rules are for the extension's frames only).
    await page.evaluate((url) => { const iframe = document.createElement('iframe'); iframe.src = url; document.body.append(iframe); }, target);
    await sleep(1500);
    const said = await Promise.all(page.frames().map((x) => x.evaluate(() => document.querySelector('[data-testid="said"]')?.textContent || null).catch(() => null)));
    expect(said.filter(Boolean)).toHaveLength(1);

    // The preview's × (in its header, the extension's page): it closes, and the rules go with it.
    await frame.parentFrame().click('[data-testid="peek-close"]');
    await poll(async () => (await Promise.all(page.frames().map((x) => x.evaluate(() => !!document.querySelector('[data-testid="said"]')).catch(() => false)))).some(Boolean)).toBe(false);
    await poll(() => sessionRules()).toEqual([]);
    await page.close();
  });
});
