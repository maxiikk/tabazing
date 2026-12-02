// Picture in picture end to end (utils/picture-in-picture.js), in headless Chrome for Testing with the unpacked
// extension: a click in an extension page (as the switcher's buttons) starts the page's script at once, and Chrome
// passes the click on to it, so the video of another tab opens in picture in picture; media-hook.js reports it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServers, launch } from './helpers/harness.js';

let server, browser, extension;

beforeAll(async () => {
  server = await startServers();
  ({ browser, extension } = await launch());
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const poll = (check, timeout = 6000) => expect.poll(check, { timeout, interval: 100 });
// (strings: vitest would rewrite an import() written in a function)
const IMPORT = "import('/utils/picture-in-picture.js').then((module) => { window.pictureInPicture = module.pictureInPicture; })";

describe('picture in picture', () => {
  it('a click in an extension page opens another tab’s playing video in picture in picture, and asking again closes it', async () => {
    const page = await browser.newPage();
    await page.goto(`${server.main}/p/pip-video`);
    await page.evaluate(() => {
      // A video with a picture: a canvas drawn on, as a stream
      const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 120 });
      const drawing = canvas.getContext('2d');
      setInterval(() => { drawing.fillStyle = `hsl(${Date.now() % 360} 80% 50%)`; drawing.fillRect(0, 0, 160, 120); }, 33);
      const video = Object.assign(document.createElement('video'), { muted: true, width: 320, height: 240 });
      video.srcObject = canvas.captureStream(30);
      video.disablePictureInPicture = true; // as some sites do: taken off
      document.body.append(video);
      window.el = video;
      return video.play().then(() => true);
    });
    const tabId = await extension.tabId(page);

    const switcher = await extension.extensionPage();
    await switcher.evaluate(IMPORT);
    await switcher.evaluate((id) => {
      const button = document.createElement('button');
      button.id = 'picture-in-picture-test';
      button.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647';
      window.results = [];
      button.addEventListener('click', () => { window.pictureInPicture(id, 'toggle').then((result) => window.results.push(result)); });
      document.body.append(button);
    }, tabId);
    await switcher.bringToFront();
    await switcher.click('#picture-in-picture-test');
    await poll(() => switcher.evaluate(() => window.results)).toEqual(['entered']);
    expect(await page.evaluate(() => document.pictureInPictureElement === window.el)).toBe(true);
    await poll(async () => (await extension.topOf(page))?.pictureInPicture).toBe(true);

    // Asked again: it closes (leaving needs no click; a second click in headless Chrome, its window open, may not land)
    expect(await switcher.evaluate((id) => window.pictureInPicture(id, 'toggle'), tabId)).toBe('exited');
    expect(await page.evaluate(() => document.pictureInPictureElement)).toBe(null);
    await poll(async () => (await extension.topOf(page))?.pictureInPicture).toBeUndefined();
    await switcher.close();
    await page.close();
  });

  it('a page with no video says so', async () => {
    const page = await browser.newPage();
    await page.goto(`${server.main}/p/pip-none`);
    const tabId = await extension.tabId(page);
    const switcher = await extension.extensionPage();
    await switcher.evaluate(IMPORT);
    expect(await switcher.evaluate((id) => window.pictureInPicture(id, 'toggle'), tabId)).toBe('none');
    await switcher.close();
    await page.close();
  });
});
