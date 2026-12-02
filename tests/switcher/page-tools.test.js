// The page tools in the switcher (switcher.js openPageTools, openQrDialog, openColorDialog): the header's button and its
// grid of tools, the QR code dialog (the code drawn as it is typed, presets, warnings, reading codes from a picture), the
// colour dialog (formats, contrast, the colours picked last, the page's own), the palette's actions and what a launch
// opens. The background is faked: each PAGE_TOOLS message gets the answer it would give. Elements by data-testid only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tick, waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';
import { wifiText } from '../../utils/qr-presets.js';

const detectCodes = vi.hoisted(() => vi.fn());
vi.mock('../../utils/qr-scan.js', () => ({ detectCodes }));

const PAGE = { title: 'Shop', url: 'https://shop.example/item?id=7' };
let sent = [];
let clipboard;
function answering({ start = { ok: true }, colors = [] } = {}) {
  sent = [];
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (!message || message.type !== MESSAGE.PAGE_TOOLS) return undefined;
    sent.push(message);
    if (message.action === 'palette') return { ok: true, colors };
    if (message.action === 'start') return start;
    return { ok: false };
  });
}
const tiles = () => allByTestId('page-tool');
const tile = (id) => tiles().find((element) => element.dataset.tool === id);
const typeIn = (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
const choose = (testid) => { const radio = byTestId(testid); radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); };
const colorTo = (testid, value) => { const input = byTestId(testid); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
async function openOn(tab = PAGE, options = {}) {
  const switcher = await boot({ tabs: [tab], beforeImport: async () => { answering(options.answers); if (options.stored) await chrome.storage.local.set(options.stored); }, context: options.context });
  await tick(5);
  return switcher;
}

beforeEach(() => {
  clipboard = { writeText: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  detectCodes.mockReset();
});

describe('the button and its tools', () => {
  it('sits right after the media downloader’s button and opens a grid of the tools, numbered, the first focused', async () => {
    await openOn();
    const button = byTestId('page-tools-button');
    expect(byTestId('downloads-button').nextElementSibling).toBe(button);
    button.click();
    const popover = await waitFor(() => byTestId('page-tools-popover'));
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(tiles().map((element) => element.dataset.tool)).toEqual(['qr', 'scan', 'color', 'colors', 'inspect', 'measure', 'screenshot', 'hide', 'edit', 'outline']);
    expect(allByTestId('page-tool-key').map((element) => element.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
    expect(byTestId('page-tool-label', tile('color')).textContent).toBe(translate('pageToolColor'));
    expect(byTestId('page-tools-site').textContent).toBe('shop.example');
    expect(document.activeElement).toBe(tile('qr'));
    key('ArrowRight');
    expect(document.activeElement).toBe(tile('scan'));
    key('ArrowDown');
    expect(document.activeElement).toBe(tile('colors'));
    key('Escape');
    expect(byTestId('page-tools-popover')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('a tool in the page asks the background to start it and gives the page back', async () => {
    await openOn();
    byTestId('page-tools-button').click();
    tile('inspect').click();
    await waitFor(() => closedMessage());
    expect(sent).toEqual([expect.objectContaining({ action: 'start', tool: 'inspect' })]);
    expect(closedMessage().reason).toBe('cancel');
  });

  it('the tenth tool’s digit is 0', async () => {
    await openOn();
    byTestId('page-tools-button').click();
    await waitFor(() => byTestId('page-tools-popover'));
    key('0');
    await waitFor(() => closedMessage());
    expect(sent).toEqual([expect.objectContaining({ action: 'start', tool: 'outline' })]);
  });

  it('a page that won’t have it: the switcher stays and says so', async () => {
    await openOn(PAGE, { answers: { start: { ok: false } } });
    byTestId('page-tools-button').click();
    tile('measure').click();
    await waitFor(() => toastText());
    expect(toastText()).toBe(translate('pageToolsCantRun'));
    expect(closedMessage()).toBeUndefined();
  });

  it('on a browser page the in-page tools are off; the dialogs still open, by their digit too', async () => {
    await openOn({ title: 'Settings', url: 'chrome://settings/' });
    byTestId('page-tools-button').click();
    expect(byTestId('page-tools-site').textContent).toBe(translate('pageToolsCantRun'));
    expect(tiles().filter((element) => element.getAttribute('aria-disabled') === 'true').map((element) => element.dataset.tool)).toEqual(['scan', 'color', 'inspect', 'measure', 'screenshot', 'hide', 'edit', 'outline']);
    expect(document.activeElement).toBe(tile('qr'));
    tile('color').click();
    await tick(5);
    expect(sent).toEqual([]);
    expect(toastText()).toBe(translate('pageToolsCantRun'));
    key('1');
    await waitFor(() => byTestId('qr-form'));
    expect(byTestId('qr-text').value).toBe(''); // no web page: nothing to say
    expect(byTestId('qr-info').textContent).toBe(translate('qrEmpty'));
    expect(byTestId('qr-download-svg').disabled).toBe(true);
  });

  it('every tool is an action of the command palette', async () => {
    const switcher = await openOn();
    const ids = switcher.PALETTE_ACTIONS.map((action) => action.id).filter((id) => id.startsWith('page-tool-'));
    expect(ids).toEqual(['page-tool-qr', 'page-tool-scan', 'page-tool-color', 'page-tool-colors', 'page-tool-inspect', 'page-tool-measure', 'page-tool-screenshot', 'page-tool-hide', 'page-tool-edit', 'page-tool-outline']);
  });
});

describe('the QR code dialog', () => {
  async function openQr(options) {
    await openOn(PAGE, options);
    byTestId('page-tools-button').click();
    tile('qr').click();
    return waitFor(() => byTestId('qr-form'));
  }

  it('draws the code for the page’s address at once, and says its version, size and length', async () => {
    await openQr();
    expect(byTestId('qr-text').value).toBe(PAGE.url);
    const code = byTestId('qr-code');
    expect(code.localName).toBe('svg');
    expect(byTestId('qr-info').textContent).toBe(translate('qrInfo', { version: 3, size: 29, count: PAGE.url.length }));
    expect(byTestId('qr-warning').hidden).toBe(true);
    expect(byTestId('qr-download-png').disabled).toBe(false);
    byTestId('qr-copy-text').click();
    await tick(5);
    expect(clipboard.writeText).toHaveBeenCalledWith(PAGE.url);
  });

  it('redraws as it is typed and as the error correction changes; too long says so', async () => {
    await openQr();
    typeIn(byTestId('qr-text'), 'hello');
    expect(byTestId('qr-info').textContent).toBe(translate('qrInfo', { version: 1, size: 21, count: 5 }));
    choose('qr-level-H');
    typeIn(byTestId('qr-text'), 'x'.repeat(1500));
    expect(byTestId('qr-info').textContent).toBe(translate('qrTooLong'));
    expect(byTestId('qr-code')).toBeNull();
    expect(byTestId('qr-download-svg').disabled).toBe(true);
    choose('qr-level-L');
    expect(byTestId('qr-code')).not.toBeNull();
  });

  it('warns of colours too alike, and of light on dark', async () => {
    await openQr();
    colorTo('qr-foreground', '#dddddd');
    expect(byTestId('qr-warning').hidden).toBe(false);
    expect(byTestId('qr-warning').textContent).toBe(translate('qrLowContrast'));
    colorTo('qr-foreground', '#000000');
    byTestId('qr-swap').click();
    expect(byTestId('qr-warning').textContent).toBe(translate('qrInverted'));
    byTestId('qr-swap').click();
    expect(byTestId('qr-warning').hidden).toBe(true);
  });

  it('the site’s icon in the middle takes the highest error correction, and gives back the one before', async () => {
    await openQr();
    choose('qr-level-Q');
    const logo = byTestId('qr-logo');
    logo.checked = true;
    logo.dispatchEvent(new Event('change'));
    await tick(5);
    expect(byTestId('qr-level-H').checked).toBe(true);
    expect(byTestId('qr-level-L').disabled).toBe(true);
    logo.checked = false;
    logo.dispatchEvent(new Event('change'));
    await tick(5);
    expect(byTestId('qr-level-Q').checked).toBe(true);
    expect(byTestId('qr-level-L').disabled).toBe(false);
  });

  it('the Wi-Fi preset writes the network as phones join it; an open one has no password field', async () => {
    await openQr();
    choose('qr-preset-wifi');
    expect(byTestId('qr-wifi-fields').hidden).toBe(false);
    expect(byTestId('qr-text-fields').hidden).toBe(true);
    expect(byTestId('qr-info').textContent).toBe(translate('qrEmpty'));
    typeIn(byTestId('qr-wifi-name'), 'Home;Net');
    typeIn(byTestId('qr-wifi-password'), 'secret');
    byTestId('qr-copy-text').click();
    await tick(5);
    expect(clipboard.writeText).toHaveBeenLastCalledWith(wifiText({ name: 'Home;Net', password: 'secret', security: 'WPA' }));
    choose('qr-security-nopass');
    expect(byTestId('qr-wifi-password-field').hidden).toBe(true);
  });

  it('the contact preset writes a vCard', async () => {
    await openQr();
    choose('qr-preset-contact');
    typeIn(byTestId('qr-contact-name'), 'Ada Lovelace');
    typeIn(byTestId('qr-contact-email'), 'ada@example.com');
    byTestId('qr-copy-text').click();
    await tick(5);
    expect(clipboard.writeText.mock.calls.at(-1)[0]).toMatch(/^BEGIN:VCARD\r\nVERSION:3\.0\r\nN:Lovelace;Ada;;;\r\nFN:Ada Lovelace\r\nEMAIL:ada@example\.com\r\nEND:VCARD$/);
  });

  it('a pasted picture is read: a link shows in full, its site picked out, with Open and Copy', async () => {
    detectCodes.mockResolvedValue([{ text: 'https://login.example.evil.test/path?x=1', corners: [] }, { text: 'plain words', corners: [] }]);
    const form = await openQr();
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { files: [new File(['x'], 'code.png', { type: 'image/png' })] } });
    form.dispatchEvent(paste);
    await waitFor(() => byTestId('qr-scan-count'));
    expect(byTestId('qr-panel-scan').hidden).toBe(false);
    expect(byTestId('qr-scan-count').textContent).toBe(translate('pageToolsCodesFound', { count: 2 }));
    const [link, text] = allByTestId('qr-result');
    expect(byTestId('qr-result-text', link).textContent).toBe('https://login.example.evil.test/path?x=1');
    expect(byTestId('qr-result-host', link).textContent).toBe('login.example.evil.test');
    expect(byTestId('qr-result-open', link)).not.toBeNull();
    expect(byTestId('qr-result-open', text)).toBeNull();
    byTestId('qr-result-copy', text).click();
    await tick(5);
    expect(clipboard.writeText).toHaveBeenCalledWith('plain words');
  });

  it('a picture with no code, or one that can’t be read, says so', async () => {
    const form = await openQr();
    const pasteFile = () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(paste, 'clipboardData', { value: { files: [new File(['x'], 'code.png', { type: 'image/png' })] } });
      form.dispatchEvent(paste);
    };
    detectCodes.mockResolvedValue([]);
    pasteFile();
    await waitFor(() => byTestId('qr-scan-none'));
    detectCodes.mockRejectedValue(new Error('broken'));
    pasteFile();
    await waitFor(() => byTestId('qr-scan-error'));
  });

  it('“Scan this page” asks the background to read the screen, and gives the page back', async () => {
    await openQr();
    byTestId('qr-tab-scan').click();
    byTestId('qr-scan-page').click();
    await waitFor(() => closedMessage());
    expect(sent.at(-1)).toMatchObject({ action: 'start', tool: 'scan' });
  });

  it('a link’s or a selection’s right-click opens it on that text', async () => {
    await openOn(PAGE, { context: { show: 'qr:https://elsewhere.example/a b', direction: 0, via: 'icon' } });
    await waitFor(() => byTestId('qr-form'));
    expect(byTestId('qr-text').value).toBe('https://elsewhere.example/a b');
  });
});

describe('the colour dialog', () => {
  const PICKED = { [KEY.PICKED_COLORS]: ['#112233', '#445566'] };
  const valueOf = (id) => byTestId('color-format-value', byTestId('color-format-' + id)).textContent;

  it('a picked colour (its launch) in every notation, each copied with a click, and its contrast on white and black', async () => {
    await openOn(PAGE, { context: { show: 'color:FF0000', direction: 0, via: 'icon' } });
    await waitFor(() => byTestId('color-form'));
    expect(byTestId('color-input').value).toBe('#FF0000');
    expect(valueOf('hex')).toBe('#FF0000');
    expect(valueOf('rgb')).toBe('rgb(255, 0, 0)');
    expect(valueOf('hsl')).toMatch(/^hsl\(0/);
    expect(valueOf('oklch')).toMatch(/^oklch\(/);
    expect(valueOf('variable')).toMatch(/^--[a-z0-9-]+: #FF0000;$/);
    byTestId('color-format-hex').click();
    await tick(5);
    expect(clipboard.writeText).toHaveBeenCalledWith('#FF0000');
    expect(toastText()).toBe(translate('pageToolsCopiedValue', { value: '#FF0000' }));
    expect(byTestId('color-on-white-ratio').textContent).toBe('4:1');
    expect(byTestId('color-on-black-ratio').textContent).toBe('5.25:1');
    const titles = (testid) => allByTestId('color-badge', byTestId(testid)).map((badge) => badge.title);
    const large = translate('colorLargeLevel', { level: 'AA' });
    expect(titles('color-on-white')).toEqual([translate('colorFails', { level: 'AA' }), translate('colorFails', { level: 'AAA' }), translate('colorPasses', { level: large })]);
    expect(titles('color-on-black')).toEqual([translate('colorPasses', { level: 'AA' }), translate('colorFails', { level: 'AAA' }), translate('colorPasses', { level: large })]);
  });

  it('“Copy as” shows the colour as code for other places', async () => {
    await openOn(PAGE, { context: { show: 'color:3B82F6', direction: 0, via: 'icon' } });
    await waitFor(() => byTestId('color-form'));
    expect(byTestId('color-code').hidden).toBe(true);
    byTestId('color-copy-as').click();
    expect(byTestId('color-code').hidden).toBe(false);
    expect(byTestId('color-copy-as').getAttribute('aria-expanded')).toBe('true');
    expect(allByTestId('color-format-value', byTestId('color-code')).length).toBeGreaterThan(3);
  });

  it('opens on the colour picked last; the recent ones and the page’s palette choose it; Clear forgets them', async () => {
    await openOn(PAGE, { stored: PICKED, answers: { colors: [{ color: 'rgb(16, 185, 129)', weight: 40 }, { color: 'rgb(0, 0, 0)', weight: 10 }] } });
    byTestId('page-tools-button').click();
    tile('colors').click();
    await waitFor(() => byTestId('color-form'));
    expect(byTestId('color-input').value).toBe('#112233');
    expect(allByTestId('color-recent-swatch').map((swatch) => swatch.title)).toEqual(['#112233', '#445566']);
    allByTestId('color-recent-swatch')[1].click();
    expect(byTestId('color-input').value).toBe('#445566');
    await waitFor(() => allByTestId('color-palette-swatch').length);
    expect(sent).toEqual([expect.objectContaining({ action: 'palette' })]);
    expect(allByTestId('color-palette-swatch').map((swatch) => swatch.title)).toEqual(['#10B981', '#000000']);
    allByTestId('color-palette-swatch')[0].click();
    expect(byTestId('color-input').value).toBe('#10B981');
    byTestId('color-clear-recent').click();
    await waitFor(() => byTestId('color-recent-none'));
    expect((await chrome.storage.local.get(KEY.PICKED_COLORS))[KEY.PICKED_COLORS]).toBeUndefined();
  });

  it('a colour typed in is taken; one that isn’t a colour is marked', async () => {
    await openOn(PAGE, { context: { show: 'color:000000', direction: 0, via: 'icon' } });
    await waitFor(() => byTestId('color-form'));
    const field = byTestId('color-input');
    field.value = 'rgb(102 51 153)';
    field.dispatchEvent(new Event('change'));
    expect(valueOf('hex')).toBe('#663399');
    field.value = 'not a colour';
    field.dispatchEvent(new Event('change'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(valueOf('hex')).toBe('#663399');
  });

  it('“Pick a colour” starts the picker on the page', async () => {
    await openOn(PAGE, { context: { show: 'color:000000', direction: 0, via: 'icon' } });
    await waitFor(() => byTestId('color-form'));
    byTestId('color-pick').click();
    await waitFor(() => closedMessage());
    expect(sent.at(-1)).toMatchObject({ action: 'start', tool: 'color' });
  });
});
