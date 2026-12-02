import { describe, it, expect } from 'vitest';
import { KEY } from '../../utils/constants.js';
import {
  NETWORK_DEFAULT_COLUMNS, cleanNetworkSettings, getNetworkSettings, updateNetworkSettings, networkPageUrl, isInspectableUrl, networkTabOf, openNetworkInspector,
} from '../../utils/network-open.js';

describe('network inspector settings', () => {
  it('fills in what is missing and drops what is invalid', () => {
    expect(cleanNetworkSettings(null)).toMatchObject({ columns: [...NETWORK_DEFAULT_COLUMNS], sort: [], preserveLog: false, openIn: 'tab', maxRequests: 5000, timeFormat: 'auto', sizeUnits: 'decimal', bodies: false, detailSize: 0 });
    const settings = cleanNetworkSettings({
      columns: ['status', 'bogus', 'name', 'status'], widths: { name: 5, size: 5000, bogus: 100, time: 'x' },
      sort: [{ column: 'time', descending: 1 }, { column: 'time' }, { column: 'nope' }], openIn: 'window', maxRequests: 123, timeFormat: 'seconds', sizeUnits: 'binary', detailSize: 99999,
    });
    expect(settings).toMatchObject({
      columns: ['status', 'name'], widths: { name: 40, size: 1200 }, sort: [{ column: 'time', descending: true }],
      openIn: 'window', maxRequests: 5000, timeFormat: 'seconds', sizeUnits: 'binary', detailSize: 2000,
    });
  });

  it('keeps the other settings when one changes', async () => {
    await updateNetworkSettings({ sizeUnits: 'binary' });
    await updateNetworkSettings({ preserveLog: true });
    expect(await getNetworkSettings()).toMatchObject({ sizeUnits: 'binary', preserveLog: true });
    expect((await chrome.storage.local.get(KEY.NETWORK))[KEY.NETWORK].sizeUnits).toBe('binary');
  });
});

describe('opening the network inspector', () => {
  it('knows which pages it can inspect and which tab its address names', () => {
    expect(isInspectableUrl('https://a.com/')).toBe(true);
    expect(isInspectableUrl('file:///C:/a.html')).toBe(true);
    expect(isInspectableUrl('chrome://settings')).toBe(false);
    expect(isInspectableUrl(undefined)).toBe(false);
    expect(networkTabOf(networkPageUrl(42))).toBe(42);
    expect(networkTabOf('https://a.com/?tab=x')).toBeNull();
  });

  it('opens a tab right after the inspected one', async () => {
    const tab = chrome._addTab({ url: 'https://a.com/' });
    await openNetworkInspector(tab);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: networkPageUrl(tab.id), active: true, openerTabId: tab.id, windowId: tab.windowId, index: tab.index + 1 });
  });

  it('opens a window of its own when Settings says so', async () => {
    await updateNetworkSettings({ openIn: 'window' });
    const tab = chrome._addTab({ url: 'https://a.com/' });
    await openNetworkInspector(tab);
    expect(chrome.windows.create).toHaveBeenCalledWith(expect.objectContaining({ url: networkPageUrl(tab.id), type: 'popup' }));
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('brings an inspector already open for the tab to the front', async () => {
    const tab = chrome._addTab({ url: 'https://a.com/' });
    const open = chrome._addTab({ url: networkPageUrl(tab.id), active: false });
    expect((await openNetworkInspector(tab)).id).toBe(open.id);
    expect(chrome.tabs.update).toHaveBeenCalledWith(open.id, { active: true });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});
