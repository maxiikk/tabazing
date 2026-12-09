// The updater's side in the switcher: Settings -> Version, the notice of the first open, and the progress dialog.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { MESSAGE } from '../../utils/constants.js';
import MANIFEST from '../../manifest.json';

const defaultTabs = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }];
const NEWER = '99.0.0';
const RELEASES = [{ version: NEWER, date: '2026-12-09', sections: [{ kind: 'added', items: ['A brand new thing'] }] }];

// The background's answers to MESSAGE.UPDATE, by action (a function: called with the message); what was asked is kept.
function answerUpdates(answers) {
  const asked = [];
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (!message || message.type !== MESSAGE.UPDATE) return undefined;
    asked.push(message);
    const answer = answers[message.action];
    return typeof answer === 'function' ? answer(message) : answer;
  });
  return asked;
}
const actions = (asked) => asked.map((message) => message.action);
const unpacked = (extra = {}) => ({ ok: true, installType: 'development', store: false, helperAllowed: false, state: { checked: 0 }, waiting: '', ...extra });

async function openVersion() {
  byTestId('settings-button').click();
  await waitFor(() => byTestId('settings'));
  byTestId('settings-tab-version').click();
  await tick();
}

describe('Settings -> Version', () => {
  it('says the version and how it was installed, looks as it shows, and offers "Update now" with what is new', async () => {
    const asked = answerUpdates({ state: unpacked(), check: { ok: true, state: { checked: Date.now() }, waiting: NEWER }, changelog: { ok: true, releases: RELEASES } });
    await boot({ tabs: defaultTabs });
    await openVersion();
    expect(byTestId('settings-version-installed').textContent).toBe(translate('updateInstalled', { version: MANIFEST.version }));
    await waitFor(() => byTestId('settings-version-status').textContent === translate('updateAvailable', { version: NEWER }));
    expect(actions(asked)).toContain('check');
    expect(byTestId('settings-version-install-type').textContent).toBe(translate('updateInstallType', { type: 'development' }));
    expect(byTestId('settings-version-update').disabled).toBe(false);
    await waitFor(() => allByTestId('whats-new-item').length === 1);
    expect(byTestId('whats-new-item').textContent).toBe('A brand new thing');
    expect(asked.find((message) => message.action === 'changelog')).toMatchObject({ latest: NEWER });
    expect(byTestId('settings-update-helper-command-text').textContent).toContain(chrome.runtime.id);
    expect(byTestId('settings-update-helper-allow').hidden).toBe(false);
  });

  it('up to date: "Update now" stays disabled; a store’s copy has no helper', async () => {
    answerUpdates({ state: unpacked({ installType: 'normal', store: true }), check: { ok: true, state: { checked: Date.now() }, waiting: '' } });
    await boot({ tabs: defaultTabs });
    await openVersion();
    await waitFor(() => byTestId('settings-version-status').textContent === translate('updateUpToDate', { version: MANIFEST.version }));
    expect(byTestId('settings-version-update').disabled).toBe(true);
    expect(byTestId('settings-version-notes').hidden).toBe(true);
    expect(byTestId('settings-update-helper')).toBe(null);
    expect(byTestId('settings-update-folder')).toBe(null);
  });

  it('a failed look is said, and "Check for updates" looks again', async () => {
    let looks = 0;
    answerUpdates({ state: unpacked(), check: () => (++looks === 1 ? { ok: true, state: { checked: Date.now(), error: 'offline' }, waiting: '' } : { ok: true, state: { checked: Date.now() }, waiting: '' }) });
    await boot({ tabs: defaultTabs });
    await openVersion();
    await waitFor(() => byTestId('settings-version-status').textContent === translate('updateCheckFailed', { error: 'offline' }));
    expect(byTestId('settings-version-status').classList.contains('error')).toBe(true);
    byTestId('settings-version-check').click();
    await waitFor(() => byTestId('settings-version-status').textContent === translate('updateUpToDate', { version: MANIFEST.version }));
    expect(looks).toBe(2);
  });
});

describe('the update notice', () => {
  const firstOpen = { ok: true, notify: true, version: NEWER, installType: 'development', store: false, state: {} };

  it('shows on the first open, leaves the focus in the search box and is said politely', async () => {
    answerUpdates({ 'first-open': firstOpen });
    await boot({ tabs: defaultTabs });
    await waitFor(() => byTestId('update-notice'));
    expect(byTestId('update-notice-title').textContent).toBe(translate('updateNoticeTitle', { version: NEWER }));
    expect(document.activeElement).toBe(byTestId('search'));
    expect(byTestId('live-status').textContent).toBe(translate('updateNoticeAnnounce', { version: NEWER }));
    expect(byTestId('update-notice').getAttribute('role')).toBe('region');
  });

  it('not when the background says no (a later open, skipped or put off)', async () => {
    const asked = answerUpdates({ 'first-open': { ok: true, notify: false } });
    await boot({ tabs: defaultTabs });
    await waitFor(() => actions(asked).includes('first-open'));
    await tick(50);
    expect(byTestId('update-notice')).toBe(null);
  });

  it('Skip this version and Remind me later say so to the background', async () => {
    const asked = answerUpdates({ 'first-open': firstOpen });
    const switcher = await boot({ tabs: defaultTabs });
    await waitFor(() => byTestId('update-notice'));
    byTestId('update-notice-skip').click();
    expect(byTestId('update-notice')).toBe(null);
    expect(asked.find((message) => message.action === 'skip')).toMatchObject({ version: NEWER });
    expect(toastText()).toBe(translate('updateSkipped', { version: NEWER }));
    switcher.showUpdateNotice(NEWER);
    byTestId('update-notice-later').click();
    expect(byTestId('update-notice')).toBe(null);
    expect(actions(asked)).toContain('snooze');
  });

  it('Esc on it closes it and gives the focus back to the search box', async () => {
    answerUpdates({ 'first-open': firstOpen });
    await boot({ tabs: defaultTabs });
    await waitFor(() => byTestId('update-notice'));
    byTestId('update-notice-later').focus();
    byTestId('update-notice-later').dispatchEvent(key('Escape'));
    expect(byTestId('update-notice')).toBe(null);
    expect(document.activeElement).toBe(byTestId('search'));
  });
});

describe('the progress dialog', () => {
  let downloads; // the backups saved: their names
  const realURL = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    downloads = [];
    URL.createObjectURL = () => 'blob:tabazing/backup';
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads.push(this.download); });
  });
  afterEach(() => { URL.createObjectURL = realURL.create; URL.revokeObjectURL = realURL.revoke; vi.restoreAllMocks(); });

  it('the helper not answering and no folder: backed up, then the steps by hand with why', async () => {
    const asked = answerUpdates({
      state: unpacked({ helperAllowed: true }),
      check: { ok: true, state: { checked: Date.now() }, waiting: NEWER },
      helper: { ok: false, error: 'not-installed' },
    });
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.startUpdate();
    expect(byTestId('dialog-title', byTestId('dialog')).textContent).toBe(translate('updateDialogTitle'));
    const steps = Object.fromEntries(allByTestId('update-step').map((item) => [item.dataset.step, item.dataset.status]));
    expect(steps).toEqual({ check: 'done', backup: 'done', manual: 'waiting' });
    expect(byTestId('update-error').textContent).toBe(translate('updateError', { error: 'not-installed' }));
    expect(byTestId('update-manual').hidden).toBe(false);
    expect(byTestId('update-manual-git-text').textContent).toBe('git pull --ff-only');
    expect(byTestId('update-versions').textContent).toBe(translate('updateFromTo', { from: MANIFEST.version, to: NEWER }));
    expect(asked.find((message) => message.action === 'helper')).toMatchObject({ command: 'status' });
    expect(byTestId('update-log-text').textContent).toContain('helper: not-installed');
    expect(downloads).toEqual([expect.stringMatching(/^windowful-tabs-backup-.*\.zip$/)]);
  });

  it('a failed check is said in plain words, with Retry', async () => {
    answerUpdates({ state: unpacked(), check: { ok: true, state: { checked: Date.now(), error: 'offline' }, waiting: '' } });
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.startUpdate();
    expect(byTestId('update-step').dataset.status).toBe('failed');
    expect(byTestId('update-error').textContent).toBe(translate('updateError', { error: 'offline' }));
    expect(byTestId('update-retry').hidden).toBe(false);
    expect(document.activeElement).toBe(byTestId('update-retry'));
  });

  it('a store’s copy goes through the store, then reloads', async () => {
    const asked = answerUpdates({
      state: unpacked({ installType: 'normal', store: true }),
      check: { ok: true, state: { checked: Date.now() }, waiting: NEWER },
      'store-update': { ok: true, version: NEWER },
      reload: { ok: true },
    });
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.startUpdate();
    const steps = Object.fromEntries(allByTestId('update-step').map((item) => [item.dataset.step, item.dataset.status]));
    expect(steps).toMatchObject({ check: 'done', backup: 'done', download: 'done', reload: 'running' });
    expect(actions(asked)).not.toContain('helper');
    expect(asked.find((message) => message.action === 'reload')).toMatchObject({ to: NEWER, route: 'store' });
  });
});
