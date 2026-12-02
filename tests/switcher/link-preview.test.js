// Settings -> Link preview, and "Preview a link…" (the palette): an address shown in a link preview over the page
// Windowful tabs was opened from.
import { describe, it, expect } from 'vitest';
import { key, tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';

const tabs = () => [{ title: 'Alpha', url: 'https://alpha.example/' }, { title: 'Bravo', url: 'https://bravo.example/' }];
const stored = async () => (await chrome.storage.local.get('prefs')).prefs || {};
async function openPane() {
  byTestId('settings-button').click();
  await waitFor(() => byTestId('settings'));
  await tick();
  byTestId('settings-tab-preview').click();
  await tick();
}
// A Settings select set to `value` through its themed list.
function choose(testid, value) {
  byTestId('select-settings-' + testid).click();
  const option = byTestId('settings-' + testid + '-' + value);
  allByTestId('menu-item').find((item) => item.textContent === option.textContent).click();
}
const fieldOf = (testid) => byTestId('settings-' + testid + '-label').closest('[data-testid="settings-field"]');
const siteNames = () => allByTestId('settings-preview-site-name').map((name) => name.textContent);
function addSite(text) {
  byTestId('settings-preview-site-input').value = text;
  byTestId('settings-preview-site-form').requestSubmit();
}

describe('Settings -> Link preview', () => {
  it('on, how it opens (the hover delay only for plain hovering), how it looks: each saved as chosen', async () => {
    await boot({ tabs: tabs() });
    await openPane();
    expect(byTestId('settings-link-preview').checked).toBe(true);
    expect(byTestId('settings-preview-trigger').value).toBe('shift-click');
    expect(fieldOf('preview-hover-delay').hidden).toBe(true);
    choose('preview-trigger', 'hover');
    await waitFor(async () => (await stored()).linkPreviewTrigger === 'hover');
    expect(fieldOf('preview-hover-delay').hidden).toBe(false);
    choose('preview-hover-delay', '800');
    await waitFor(async () => (await stored()).linkPreviewHoverDelay === 800);
    choose('preview-trigger', 'long-press');
    await waitFor(() => fieldOf('preview-hover-delay').hidden);
    choose('preview-position', 'right');
    byTestId('settings-preview-backdrop').click();
    await waitFor(async () => (await stored()).linkPreviewBackdrop === false);
    expect(await stored()).toMatchObject({ linkPreviewTrigger: 'long-press', linkPreviewHoverDelay: 800, linkPreviewPosition: 'right', linkPreviewBackdrop: false });
    byTestId('settings-link-preview').click();
    await waitFor(async () => (await stored()).linkPreview === false);
  });

  it('the sites it is off on: added as hosts (an address, "www." left out), once each; × turns it on there again', async () => {
    await boot({ tabs: tabs(), preferences: { linkPreviewOffSites: ['old.example'] } });
    await openPane();
    expect(siteNames()).toEqual(['old.example']);
    addSite('https://www.News.example/today?x=1');
    await waitFor(() => siteNames().length === 2);
    expect(siteNames()).toEqual(['old.example', 'news.example']);
    addSite('news.example');
    await tick();
    expect((await stored()).linkPreviewOffSites).toEqual(['old.example', 'news.example']);
    addSite('not a site');
    await waitFor(() => toastText() === translate('settingsPreviewSiteInvalid'));
    expect(siteNames()).toHaveLength(2);
    allByTestId('settings-preview-site-remove')[0].click();
    await waitFor(() => siteNames().length === 1);
    expect((await stored()).linkPreviewOffSites).toEqual(['news.example']);
    allByTestId('settings-preview-site-remove')[0].click();
    await waitFor(() => byTestId('settings-preview-no-sites'));
  });
});

describe('Preview a link…', () => {
  async function openDialog(switcher) {
    key('k', { code: 'KeyK', ctrlKey: true });
    await switcher.runAction(switcher.paletteActions().find((action) => action.id === 'preview-link'));
    return byTestId('preview-link-form');
  }
  const type = (text) => { const input = byTestId('preview-link-input'); input.value = text; input.dispatchEvent(new Event('input')); };

  it('the palette offers it on a web page: a field for the address (with the focus), open only with a link in it', async () => {
    const switcher = await boot({ tabs: tabs() });
    expect(switcher.paletteActions().find((action) => action.id === 'preview-link').title()).toBe(translate('palettePreviewLink'));
    await openDialog(switcher);
    expect(switcher.state.modal).toBe('preview-link');
    expect(document.activeElement).toBe(byTestId('preview-link-input'));
    expect(byTestId('preview-link-open').disabled).toBe(true);
    type('javascript:alert(1)');
    expect(byTestId('preview-link-open').disabled).toBe(true);
    type('example.com/page');
    expect(byTestId('preview-link-open').disabled).toBe(false);
  });

  it('asks the background to show it over the page (Windowful tabs closes); refused, it says so', async () => {
    const switcher = await boot({ tabs: tabs() });
    const source = switcher.state.tabs.find((tab) => tab.url === 'https://alpha.example/');
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.LINK_PREVIEW ? { ok: true } : undefined));
    await openDialog(switcher);
    type('example.com/page');
    byTestId('preview-link-form').requestSubmit();
    await waitFor(() => closedMessage());
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: MESSAGE.LINK_PREVIEW, action: 'open', url: 'https://example.com/page', tabId: source.id });
    expect(closedMessage().reason).toBe('switch');

    const again = await boot({ tabs: tabs() });
    chrome.runtime.sendMessage.mockImplementation(async (message) => (message && message.type === MESSAGE.LINK_PREVIEW ? { ok: false } : undefined));
    await openDialog(again);
    type('https://example.com/');
    byTestId('preview-link-form').requestSubmit();
    await waitFor(() => toastText() === translate('previewLinkFailed'));
    expect(again.state.done).toBe(false);
  });
});
