// Time on sites (switcher.js openUsage and around): the dashboard from the menu, the palette and at launch; its periods,
// tiles, chart and sites; a site's own page (its limit, focus mode's block, hiding it, deleting its time); focus mode
// and the header's pill; Settings -> Time on sites. The time is seeded as background.js keeps it (ud:YYYY-MM-DD).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { tick, waitFor, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, toastText, toastButton } from '../helpers/quiet-boot.js';
import { MESSAGE, KEY } from '../../utils/constants.js';
import { translate } from '../../utils/translations.js';
import { dayOf, addDays, usageDayKey, formatDuration, MINUTE_MILLISECONDS } from '../../utils/usage.js';

const tabs = [{ title: 'Alpha', url: 'https://alpha.example/' }, { title: 'Bravo', url: 'https://bravo.example/' }];
const minutes = (count) => count * MINUTE_MILLISECONDS;
const spent = (milliseconds) => formatDuration(milliseconds, 'en');
const today = dayOf(Date.now());
const yesterday = addDays(today, -1);
const HOUR = new Date().getHours();
// Today: YouTube 50 min (9 visits), GitHub 30 min, news 10 min; yesterday: GitHub 2 h.
async function seed() {
  await chrome.storage.local.set({
    [KEY.USAGE_DAYS]: [yesterday, today],
    [usageDayKey(today)]: { s: { 'youtube.com': { t: minutes(50), v: 9, h: { [HOUR]: minutes(50) } }, 'github.com': { t: minutes(30), v: 3, h: { [HOUR]: minutes(30) } }, 'news.example': { t: minutes(10), v: 1, h: { [HOUR]: minutes(10) } } }, f: minutes(25), r: 1 },
    [usageDayKey(yesterday)]: { s: { 'github.com': { t: minutes(120), v: 4, h: { 10: minutes(120) } } } },
  });
}
let usageMessages;
let focusReply;
beforeEach(() => {
  usageMessages = [];
  focusReply = null;
  chrome.runtime.sendMessage.mockImplementation(async (message) => {
    if (!message || message.type !== MESSAGE.USAGE) return undefined;
    usageMessages.push(message);
    if (message.action === 'focus-start') {
      focusReply = { phase: 'focus', start: Date.now(), end: Date.now() + minutes(message.minutes), round: 1, rounds: 1, focusMinutes: message.minutes, breakMinutes: 5 };
      return { ok: true, focus: focusReply };
    }
    return { ok: true };
  });
});
afterEach(() => { allByTestId('usage-overlay').forEach((element) => element.remove()); });

const prefs = async () => (await chrome.storage.local.get('prefs')).prefs || {};
const rows = () => allByTestId('usage-row');
const sitesShown = () => rows().map((row) => row.dataset.site);
async function openDashboard(switcher) {
  byTestId('usage-button').click();
  await waitFor(() => switcher.usageOpen() && byTestId('usage-list'));
  return byTestId('usage-overlay');
}
async function openSite(switcher, site) {
  rows().find((row) => row.dataset.site === site).click();
  await waitFor(() => byTestId('usage-detail-site'));
}

describe('the dashboard', () => {
  it('opens from the menu (☰), before Backup & Restore, as a dialog; Esc closes it, the focus back on ☰', async () => {
    await seed();
    const switcher = await boot({ tabs });
    const order = [...byTestId('drawer').querySelectorAll('[data-testid$="-button-item"]')].map((item) => item.dataset.testid);
    expect(order.indexOf('usage-button-item')).toBe(order.indexOf('archive-button-item') + 1);
    expect(byTestId('drawer').contains(byTestId('usage-button'))).toBe(true);
    switcher.openDrawer();
    const overlay = await openDashboard(switcher);
    expect(switcher.drawerOpen()).toBe(false);
    expect(byTestId('usage-panel', overlay).getAttribute('role')).toBe('dialog');
    expect(byTestId('usage-panel', overlay).getAttribute('aria-labelledby')).toBe('usage-heading');
    expect(byTestId('usage-title').textContent).toBe(translate('usageTitle'));
    expect(document.activeElement.dataset.range).toBe('today'); // the chosen period
    key('Escape');
    expect(switcher.usageOpen()).toBe(false);
    expect(document.activeElement).toBe(byTestId('menu-button'));
  });

  it('shows today\'s total, how it compares with yesterday, the most used site and the time focused', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    expect(byTestId('usage-total-value').textContent).toBe(spent(minutes(90)));
    expect(byTestId('usage-change').classList.contains('up') || byTestId('usage-change').classList.contains('down')).toBe(true);
    expect(byTestId('usage-top-site-value').textContent).toBe('youtube.com');
    expect(byTestId('usage-top-site-time').textContent).toBe(spent(minutes(50)));
    expect(byTestId('usage-focused-value').textContent).toBe(spent(minutes(25)));
    expect(byTestId('usage-focused-rounds').textContent).toBe(translate('usageRounds', { count: 1 }));
  });

  it('lists the sites, most time first, each with its time, share and visits', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    expect(sitesShown()).toEqual(['youtube.com', 'github.com', 'news.example']);
    const first = rows()[0];
    expect(byTestId('usage-row-time', first).textContent).toBe(spent(minutes(50)));
    expect(byTestId('usage-row-share', first).textContent).toBe('56%');
    expect(byTestId('usage-row-visits', first).textContent).toBe(translate('usageVisits', { count: 9 }));
    expect(byTestId('usage-row-fill', first).style.inlineSize).toBe('100%');
    expect(byTestId('usage-row-fill', rows()[1]).style.inlineSize).toBe('60%');
    expect(byTestId('usage-list').getAttribute('role')).toBe('listbox');
    expect(byTestId('usage-sites-count').textContent).toBe('3');
  });

  it('the periods are radio buttons: ← → choose; yesterday shows its own time, by hour', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    const radios = allByTestId('usage-range');
    expect(radios.map((radio) => radio.textContent)).toEqual(['Today', 'Yesterday', 'This week', 'This month']);
    expect(byTestId('usage-ranges').getAttribute('role')).toBe('radiogroup');
    key('ArrowRight');
    await tick();
    expect(byTestId('usage-range').parentNode.querySelector('[aria-checked="true"]').dataset.range).toBe('yesterday');
    expect(document.activeElement.dataset.range).toBe('yesterday');
    expect(byTestId('usage-total-value').textContent).toBe(spent(minutes(120)));
    expect(sitesShown()).toEqual(['github.com']);
    expect(allByTestId('usage-chart-bar')).toHaveLength(24);
    key('End');
    expect(document.activeElement.dataset.range).toBe('month');
    expect(allByTestId('usage-chart-bar').length).toBeGreaterThanOrEqual(28);
  });

  it('the chart: a bar per hour, each a labelled image; focusing one shows its time above the chart', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    const bars = allByTestId('usage-chart-bar');
    expect(bars).toHaveLength(24);
    expect(byTestId('usage-chart-bars').getAttribute('role')).toBe('group');
    const busy = bars[HOUR];
    expect(busy.getAttribute('role')).toBe('img');
    expect(busy.getAttribute('aria-label')).toContain(spent(minutes(90)));
    expect(busy.getAttribute('tabindex')).toBe('0'); // the one Tab reaches
    expect(byTestId('usage-chart-readout').textContent).toContain(spent(minutes(90)));
    busy.focus();
    key(HOUR ? 'Home' : 'End');
    const other = document.activeElement;
    expect(other).not.toBe(busy);
    expect(other.dataset.testid).toBe('usage-chart-bar');
    expect(byTestId('usage-chart-readout').textContent).toBe(other.getAttribute('aria-label'));
  });

  it('the search narrows the sites; one that matches nothing says so; Esc empties it first', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    const search = byTestId('usage-search');
    search.focus();
    search.value = 'git';
    search.dispatchEvent(new Event('input'));
    expect(sitesShown()).toEqual(['github.com']);
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    expect(byTestId('usage-no-match').textContent).toBe(translate('usageNoMatch', { query: 'zzz' }));
    key('Escape');
    expect(search.value).toBe('');
    expect(sitesShown()).toHaveLength(3);
    expect(switcher.usageOpen()).toBe(true);
  });

  it('the list: ↓ chooses, Enter opens the site in a tab, Space shows its own page and Esc comes back to it', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    byTestId('usage-search').focus();
    key('ArrowDown');
    expect(document.activeElement).toBe(byTestId('usage-list'));
    key('ArrowDown');
    expect(byTestId('usage-list').getAttribute('aria-activedescendant')).toBe(rows()[1].id);
    expect(rows()[1].getAttribute('aria-selected')).toBe('true');
    key(' ');
    await waitFor(() => byTestId('usage-detail-site'));
    expect(byTestId('usage-detail-site').textContent).toBe('github.com');
    expect(document.activeElement).toBe(byTestId('usage-back'));
    key('Escape');
    expect(byTestId('usage-detail-site')).toBeNull();
    expect(document.activeElement).toBe(byTestId('usage-list'));
    expect(rows()[1].getAttribute('aria-selected')).toBe('true');
    key('Enter');
    await tick();
    expect(chrome._data.tabs.some((tab) => tab.url === 'https://github.com')).toBe(true);
  });

  it('nothing counted yet: says so; counting turned off: a banner turns it back on', async () => {
    const switcher = await boot({ tabs, preferences: { usageTracking: false } });
    await openDashboard(switcher);
    expect(byTestId('usage-nothing').textContent).toBe(translate('usageNothing'));
    expect(byTestId('usage-off-text').textContent).toBe(translate('usageOff'));
    byTestId('usage-turn-on').click();
    await waitFor(() => !byTestId('usage-off'));
    expect((await prefs()).usageTracking).toBe(true);
  });

  it('opens at launch from the toolbar button\'s menu, and from the palette', async () => {
    await seed();
    const switcher = await boot({ tabs, context: { show: 'usage' } });
    await waitFor(() => switcher.usageOpen() && byTestId('usage-list'));
    switcher.closeUsage();
    switcher.openPalette();
    await tick(40);
    const action = switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === 'open-usage');
    expect(action).toBeTruthy();
    await action.action.run();
    expect(switcher.usageOpen()).toBe(true);
  });
});

describe('a site\'s own page', () => {
  it('shows its time, share, visits, a 14-day trend; turning the limit on saves 60 minutes a day', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    await openSite(switcher, 'github.com');
    expect(byTestId('usage-detail-time-value').textContent).toBe(spent(minutes(30)));
    expect(byTestId('usage-detail-share').textContent).toBe('33%');
    expect(byTestId('usage-detail-visits-value').textContent).toBe('3');
    expect(allByTestId('usage-trend-chart-bar')).toHaveLength(14);
    expect(byTestId('usage-limit-row')).toBeNull();
    byTestId('usage-limit-check').click();
    await waitFor(() => byTestId('usage-limit-row'));
    expect((await prefs()).usageLimits).toEqual({ 'github.com': { minutes: 60, days: [] } });
    expect(byTestId('usage-limit-today').textContent).toBe(translate('usageLimitToday', { spent: spent(minutes(30)), limit: spent(minutes(60)) }));
    expect(byTestId('usage-limit-meter').getAttribute('aria-valuenow')).toBe(String(minutes(30)));
  });

  it('the limit\'s minutes and its days of the week (at least one)', async () => {
    await seed();
    const switcher = await boot({ tabs, preferences: { usageLimits: { 'github.com': { minutes: 60, days: [] } }, weekStart: 'monday' } });
    await openDashboard(switcher);
    await openSite(switcher, 'github.com');
    const input = byTestId('usage-limit-minutes');
    input.value = '20';
    input.dispatchEvent(new Event('change'));
    await waitFor(async () => (await prefs()).usageLimits['github.com'].minutes === 20);
    expect(byTestId('usage-limit-meter').classList.contains('over')).toBe(true);
    const days = allByTestId('usage-weekday');
    expect(days).toHaveLength(7);
    expect(days[0].getAttribute('aria-label')).toBe('Monday');
    expect(days.every((day) => day.getAttribute('aria-pressed') === 'true')).toBe(true);
    allByTestId('usage-weekday')[6].click(); // Sunday off
    await waitFor(async () => (await prefs()).usageLimits['github.com'].days.length === 6);
    expect((await prefs()).usageLimits['github.com'].days).toEqual([1, 2, 3, 4, 5, 6]);
    expect(allByTestId('usage-weekday')[6].getAttribute('aria-pressed')).toBe('false');
    byTestId('usage-limit-minutes').value = '0';
    byTestId('usage-limit-minutes').dispatchEvent(new Event('change'));
    expect(byTestId('usage-limit-minutes').value).toBe('20'); // not a limit
  });

  it('blocked while focusing; hidden from the stats (Undo brings it back)', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    await openSite(switcher, 'youtube.com');
    byTestId('usage-focus-block').click();
    await waitFor(async () => (await prefs()).focusSites?.length === 1);
    expect((await prefs()).focusSites).toEqual(['youtube.com']);
    byTestId('usage-hide').click();
    await waitFor(() => !byTestId('usage-detail-site'));
    expect(sitesShown()).toEqual(['github.com', 'news.example']);
    expect(toastText()).toBe(translate('usageHidden', { site: 'youtube.com' }));
    expect(byTestId('usage-row-focus')).toBeNull(); // (youtube's chip went with it)
    toastButton().click();
    await waitFor(() => sitesShown().length === 3);
    expect((await prefs()).usageHidden).toEqual([]);
    expect(byTestId('usage-row-focus', rows()[0])).toBeTruthy();
  });

  it('deleting its time asks first, then asks the background', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    await openSite(switcher, 'news.example');
    byTestId('usage-delete-site').click();
    await waitFor(() => byTestId('usage-delete-confirm-ok'));
    expect(byTestId('dialog-title').textContent).toBe(translate('usageDeleteSiteTitle', { site: 'news.example' }));
    byTestId('usage-delete-confirm-ok').click();
    await waitFor(() => !byTestId('usage-detail-site'));
    expect(usageMessages.at(-1)).toEqual({ type: MESSAGE.USAGE, action: 'delete-site', site: 'news.example' });
    expect(toastText()).toBe(translate('usageSiteDeleted', { site: 'news.example' }));
  });
});

describe('focus mode', () => {
  it('starts from the dashboard (a length chosen), its clock there and the header\'s pill; End stops it', async () => {
    await seed();
    const switcher = await boot({ tabs });
    await openDashboard(switcher);
    expect(byTestId('focus-pill').hidden).toBe(true);
    const lengths = allByTestId('usage-focus-length');
    expect(lengths.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']); // 25 minutes, the setting
    lengths[2].click();
    await tick();
    expect(allByTestId('usage-focus-length')[2].getAttribute('aria-pressed')).toBe('true');
    byTestId('usage-focus-start').click();
    await waitFor(() => byTestId('usage-focus-clock'));
    expect(usageMessages.at(-1)).toMatchObject({ action: 'focus-start', minutes: 50 });
    expect(byTestId('usage-focus-clock').textContent).toMatch(/^(50:00|49:5\d)$/);
    expect(byTestId('focus-pill').hidden).toBe(false);
    expect(byTestId('focus-pill-time').textContent).toBe(byTestId('usage-focus-clock').textContent);
    expect(byTestId('focus-pill').getAttribute('aria-label')).toBe(translate('focusPillLabel', { phase: 'focus', time: byTestId('focus-pill-time').textContent }));
    expect(byTestId('usage-focus-summary').textContent).toBe(translate('usageFocusSummary', { today: spent(minutes(25)), week: spent(minutes(25)) }));
    byTestId('usage-focus-end').click();
    await waitFor(() => byTestId('usage-focus-start'));
    expect(usageMessages.at(-1)).toMatchObject({ action: 'focus-end' });
    expect(byTestId('focus-pill').hidden).toBe(true);
    expect(toastText()).toBe(translate('usageFocusEnded'));
  });

  it('a session already running shows the pill at boot (a break in its own colour); the pill opens the dashboard', async () => {
    await chrome.storage.local.set({ [KEY.FOCUS]: { phase: 'break', start: Date.now(), end: Date.now() + minutes(4) + 30e3, round: 1, rounds: 2, focusMinutes: 25, breakMinutes: 5 } });
    const switcher = await boot({ tabs });
    await waitFor(() => !byTestId('focus-pill').hidden);
    expect(byTestId('focus-pill').classList.contains('break')).toBe(true);
    expect(byTestId('focus-pill-time').textContent).toMatch(/^4:(30|29|28)$/);
    byTestId('focus-pill').click();
    await waitFor(() => switcher.usageOpen() && byTestId('usage-focus-phase'));
    expect(byTestId('usage-focus-phase').textContent).toBe(translate('usageFocusRunning', { phase: 'break' }));
    expect(byTestId('usage-focus-round').textContent).toBe(translate('usageFocusRound', { round: 1, rounds: 2 }));
  });

  it('the palette: "Start focus" while none runs, "End focus" while one does; the pill follows storage', async () => {
    const switcher = await boot({ tabs, preferences: { focusMinutes: 15 } });
    switcher.openPalette();
    await tick(40);
    const actionOf = (id) => switcher.state.palette.items.find((item) => item.kind === 'action' && item.action.id === id);
    expect(actionOf('focus-start')).toBeTruthy();
    expect(actionOf('focus-end')).toBeFalsy();
    await actionOf('focus-start').action.run();
    expect(usageMessages.at(-1)).toMatchObject({ action: 'focus-start', minutes: 15 });
    expect(byTestId('focus-pill').hidden).toBe(false);
    await chrome.storage.local.set({ [KEY.FOCUS]: null });
    await chrome.storage.local.remove(KEY.FOCUS);
    await waitFor(() => byTestId('focus-pill').hidden);
  });
});

describe('Settings -> Time on sites', () => {
  async function openUsageSettings(switcher) {
    await switcher.openUsageSettings();
    await waitFor(() => byTestId('settings-panel-usage'));
    return byTestId('settings-panel-usage');
  }

  it('has its category; turning counting off offers to delete the time counted', async () => {
    const switcher = await boot({ tabs });
    const pane = await openUsageSettings(switcher);
    expect(byTestId('settings-tab-usage').getAttribute('aria-selected')).toBe('true');
    expect(byTestId('settings-usage-idle', pane).value).toBe('2');
    expect(byTestId('settings-usage-days', pane).value).toBe('90');
    const tracking = byTestId('settings-usage-tracking', pane);
    expect(tracking.checked).toBe(true);
    tracking.click();
    await waitFor(() => byTestId('usage-tracking-off-delete'));
    expect((await prefs()).usageTracking).toBe(false);
    byTestId('usage-tracking-off-delete').click();
    await waitFor(() => toastText() === translate('usageAllDeleted'));
    expect(usageMessages.some((message) => message.action === 'delete-all')).toBe(true);
  });

  it('focus mode\'s blocked sites: added by name or address, from the suggestions, and taken off with ×', async () => {
    const switcher = await boot({ tabs });
    const pane = await openUsageSettings(switcher);
    expect(byTestId('settings-focus-sites-empty', pane).hidden).toBe(false);
    const input = byTestId('settings-focus-sites-input', pane);
    input.value = 'https://www.Reddit.com/r/all';
    byTestId('settings-focus-sites-add-button', pane).click();
    await waitFor(async () => (await prefs()).focusSites?.length === 1);
    expect((await prefs()).focusSites).toEqual(['reddit.com']);
    expect(allByTestId('settings-focus-sites-chip-site', pane).map((chip) => chip.textContent)).toEqual(['reddit.com']);
    expect(allByTestId('settings-focus-sites-suggestion', pane).map((chip) => chip.textContent)).not.toContain('reddit.com');
    allByTestId('settings-focus-sites-suggestion', pane).find((chip) => chip.textContent === 'youtube.com').click();
    await waitFor(async () => (await prefs()).focusSites?.length === 2);
    input.value = 'not a site';
    byTestId('settings-focus-sites-add-button', pane).click();
    await tick();
    expect(toastText()).toBe(translate('settingsSiteInvalid', { text: 'not a site' }));
    byTestId('settings-focus-sites-remove', pane).click();
    await waitFor(async () => (await prefs()).focusSites?.length === 1);
    expect((await prefs()).focusSites).toEqual(['youtube.com']);
  });

  it('lists the daily limits; × removes one (Undo puts it back), Edit opens its site in the dashboard', async () => {
    const switcher = await boot({ tabs, preferences: { usageLimits: { 'github.com': { minutes: 45, days: [1, 2] } } } });
    const pane = await openUsageSettings(switcher);
    expect(byTestId('settings-limit-site', pane).textContent).toBe('github.com');
    expect(byTestId('settings-limit-amount', pane).textContent).toBe(translate('settingsLimitRow', { limit: spent(minutes(45)), days: 'Mon, Tue' }));
    byTestId('settings-limit-remove', pane).click();
    await waitFor(() => byTestId('settings-limits-none', pane));
    expect((await prefs()).usageLimits).toEqual({});
    expect(toastText()).toBe(translate('settingsLimitRemoved', { site: 'github.com' }));
    toastButton().click();
    await waitFor(() => byTestId('settings-limit', pane));
    expect((await prefs()).usageLimits).toEqual({ 'github.com': { minutes: 45, days: [1, 2] } });
    byTestId('settings-limit-edit', pane).click();
    await waitFor(() => switcher.usageOpen() && byTestId('usage-detail-site'));
    expect(byTestId('usage-detail-site').textContent).toBe('github.com');
    expect(byTestId('usage-limit-minutes').value).toBe('45');
  });
});
