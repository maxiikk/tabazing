// Dialogs (the first-run tour, the review prompt), the alert bar and its health checks, Settings and the ⓘ card.
import { describe, it, expect, vi } from 'vitest';
import { waitFor, tick, key, scrollable, wheel } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, toastText, closedMessage } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { REVIEW_URL } from '../../utils/constants.js';
import { SETTINGS_TABS } from '../../utils/store.js';
import MANIFEST from '../../manifest.json';
import RU from '../../dictionaries/ru.json';

const defaultTabs = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }];
const local = async (storageKey) => (await chrome.storage.local.get(storageKey))[storageKey];
const preferences = () => local('prefs');
const modalOpen = () => !byTestId('modal').hidden;

describe('showDialog / closeDialog', () => {
  it('shows the nodes, focuses the main button, and closing goes back to the search box', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const quiet = switcher.button('q', 'Later', 'quiet', () => {});
    const main = switcher.button('m', 'Go', 'primary', () => {});
    switcher.showDialog('ask', [switcher.paragraph('Hello'), quiet, main]);
    expect(modalOpen()).toBe(true);
    expect(switcher.state.modal).toBe('ask');
    expect(byTestId('dialog-text', byTestId('dialog')).textContent).toBe('Hello');
    expect(document.activeElement).toBe(main);
    switcher.closeDialog();
    expect(modalOpen()).toBe(false);
    expect(switcher.state.modal).toBe(null);
    expect(document.activeElement).toBe(byTestId('search'));
  });

  it('the box moves by its grip (the arrow keys) and its place is kept for that kind of dialog; Home puts it back', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const title = document.createElement('h3');
    title.dataset.testid = 'dialog-title';
    title.textContent = 'Ask';
    switcher.showDialog('ask', [title, switcher.button('m', 'Go', 'primary', () => {})]);
    const dialog = byTestId('dialog');
    dialog.getBoundingClientRect = () => ({ left: parseFloat(dialog.style.left) || 100, top: parseFloat(dialog.style.top) || 80, width: 400, height: 200 });
    const grip = byTestId('dialog-grip', dialog);
    expect(grip.getAttribute('aria-label')).toBe(translate('popupMove'));
    grip.focus();
    key('ArrowRight', { target: grip });
    key('ArrowDown', { target: grip, shiftKey: true });
    expect([dialog.style.left, dialog.style.top]).toEqual(['110px', '130px']);
    await waitFor(async () => (await local('popupPositions'))?.['dialog-ask']);
    expect((await local('popupPositions'))['dialog-ask']).toMatchObject({ x: 110, y: 130 });
    expect(modalOpen()).toBe(true);
    key('Home', { target: grip });
    expect(dialog.style.left).toBe('');
    switcher.closeDialog();
  });
});

describe('whenTapMode', () => {
  it('runs once Alt is no longer held, not while a dialog is open or text is typed', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const callback = vi.fn();
    switcher.state.holding = true;
    switcher.whenTapMode(callback);
    await tick(400);
    expect(callback).not.toHaveBeenCalled();
    switcher.state.holding = false;
    await waitFor(() => callback.mock.calls.length);

    const typed = vi.fn();
    byTestId('search').value = 'x';
    switcher.whenTapMode(typed);
    switcher.state.modal = null;
    const busy = vi.fn();
    await tick(400);
    expect(typed).not.toHaveBeenCalled();
    byTestId('search').value = '';
    switcher.state.modal = 'ask';
    switcher.whenTapMode(busy);
    await tick(400);
    expect(busy).not.toHaveBeenCalled();
  });
});

describe('the tour', () => {
  const tourIds = (switcher) => switcher.TOUR.map((step) => step.id);
  const stepOf = () => byTestId('tour-step-of').textContent;
  const title = () => byTestId('dialog-title').textContent;
  const spotlight = () => byTestId('tour-spotlight');
  const texts = () => allByTestId('dialog-text').map((paragraph) => paragraph.textContent);

  it('walks through every step with a spotlight on what it is about: Next, Back, then Done remembers it', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(0);
    const ids = tourIds(switcher);
    expect(ids.slice(0, 5)).toEqual(['switch', 'search', 'cards', 'views', 'palette']);
    expect(ids).toContain('on-page'); // (no target: always there)
    expect(ids[ids.length - 1]).toBe('settings');
    expect(switcher.state.modal).toBe('tour');
    expect(title()).toBe(translate('tourSwitchTitle'));
    expect(stepOf()).toBe(`1 / ${ids.length}`);
    expect(allByTestId('tour-dot')).toHaveLength(ids.length);
    expect(allByTestId('tour-dot')[0].classList.contains('on')).toBe(true);
    expect(byTestId('tour-back')).toBe(null);
    expect(byTestId('tour-skip')).not.toBe(null);
    expect(spotlight().classList.contains('empty')).toBe(false);
    expect(byTestId('dialog').dataset.side).toBeTruthy();
    expect(document.activeElement).toBe(byTestId('tour-next'));
    byTestId('tour-next').click();
    expect(title()).toBe(translate('tour3Title'));
    expect(allByTestId('tour-dot')[0].classList.contains('past')).toBe(true);
    expect(allByTestId('tour-dot')[1].classList.contains('on')).toBe(true);
    byTestId('tour-back').click();
    expect(stepOf()).toBe(`1 / ${ids.length}`);
    for (let i = 1; i < ids.length; i++) byTestId('tour-next').click();
    expect(title()).toBe(translate('tourSettingsTitle'));
    expect(texts()).toContain(translate('tourSettingsSearch'));
    expect(byTestId('tour-next')).toBe(null);
    expect(byTestId('tour-skip')).toBe(null);
    byTestId('tour-done').click();
    expect(modalOpen()).toBe(false);
    expect(spotlight()).toBe(null);
    await vi.waitFor(async () => expect(await local('onb')).toMatchObject({ tour: true, flyout: true }));
  });

  it('the step about the pages themselves points at nothing: the card in the middle, everything dimmed', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(0);
    switcher.tourStep(tourIds(switcher).indexOf('on-page'));
    expect(title()).toBe(translate('tourOnPageTitle'));
    expect(texts()).toEqual([translate('tourOnPageBody'), translate('tourOnPageFind')]);
    expect(spotlight().classList.contains('empty')).toBe(true);
    expect(byTestId('dialog').dataset.side).toBeUndefined();
  });

  it('Skip ends it; → and Enter go on, ← back; Esc ends it without closing the switcher', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await chrome.storage.local.set({ onb: { tour: false } });
    switcher.tourStep(0);
    byTestId('tour-skip').click();
    expect(modalOpen()).toBe(false);
    await vi.waitFor(async () => expect((await local('onb')).tour).toBe(true));

    await chrome.storage.local.set({ onb: { tour: false } });
    switcher.tourStep(0);
    const count = switcher.TOUR.length;
    key('ArrowRight');
    expect(stepOf()).toBe(`2 / ${count}`);
    document.activeElement.blur();
    key('Enter');
    expect(stepOf()).toBe(`3 / ${count}`);
    byTestId('tour-back').focus();
    key('Enter'); // (a focused button presses itself: Enter is not Next there)
    expect(stepOf()).toBe(`3 / ${count}`);
    key('ArrowLeft');
    key('ArrowLeft');
    key('ArrowLeft'); // stays on the first
    expect(stepOf()).toBe(`1 / ${count}`);
    key('Escape');
    expect(modalOpen()).toBe(false);
    expect(switcher.state.done).toBe(false);
    await vi.waitFor(async () => expect((await local('onb')).tour).toBe(true));
  });

  it('right to left, ← goes on and → back', async () => {
    const switcher = await boot({ tabs: defaultTabs, preferences: { lang: 'he' } });
    switcher.tourStep(0);
    const count = switcher.TOUR.length;
    key('ArrowLeft');
    expect(stepOf()).toBe(`2 / ${count}`);
    key('ArrowRight');
    expect(stepOf()).toBe(`1 / ${count}`);
  });

  it('ArrowRight on the last step ends it', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(0);
    switcher.tourStep(switcher.TOUR.length - 1);
    key('ArrowRight');
    expect(modalOpen()).toBe(false);
  });

  it('Tab stays in its card', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(1);
    byTestId('tour-next').focus();
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('tour-skip'));
    expect(key('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('tour-next'));
  });

  it('leaves out a step whose target is not on screen, at the start or by the time it comes', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    byTestId('search-box').hidden = true;
    switcher.tourStep(0);
    expect(tourIds(switcher)).not.toContain('search');
    expect(tourIds(switcher)).not.toContain('palette');
    switcher.endTour();
    byTestId('search-box').hidden = false;

    switcher.tourStep(0);
    const count = switcher.TOUR.length;
    switcher.tourStep(tourIds(switcher).indexOf('cards'));
    byTestId('menu-button').hidden = true; // the views menu's step goes
    byTestId('tour-next').click();
    expect(title()).toBe(translate('tourPaletteTitle'));
    expect(stepOf()).toBe(`4 / ${count - 1}`);
    expect(tourIds(switcher)).not.toContain('views');
    byTestId('tour-back').click();
    expect(title()).toBe(translate('tourCardsTitle'));
  });

  it('the first step names the switcher’s keys as the browser has them', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(0);
    expect(texts()[0]).toBe(translate('tourOpenBody', { modifier: 'Alt', letter: 'Q' }));
    expect(byTestId('dialog').textContent).toContain(translate('keyPreviousTab'));
    expect(byTestId('dialog').textContent).toContain(translate('keyNextTab'));
    switcher.endTour();
    chrome.commands.getAll.mockResolvedValue([{ name: 'open-switcher', shortcut: 'Ctrl+Shift+Y' }]);
    switcher.tourStep(0);
    await waitFor(() => texts()[0] === translate('tourOpenBody', { modifier: 'Ctrl+Shift', letter: 'Y' }));
    expect(allByTestId('dialog-keys-combo')[0].textContent).toContain('Y');
  });

  it('the cards step says what the cards’ buttons do as Settings -> Cards shows them: on the picture, always, only ×, none', async () => {
    for (const [cardButtons, words] of [['hover', 'The buttons on its picture'], ['always', 'Its buttons pin it'], ['close', 'Its × closes the tab'], ['none', 'Everything it can do is in its menu (right-click the card, or Shift+F10)']]) {
      const switcher = await boot({ tabs: defaultTabs, preferences: { cardButtons } });
      switcher.tourStep(switcher.TOUR_ALL.findIndex((step) => step.id === 'cards'));
      const text = texts()[0];
      expect(text, cardButtons).toBe(translate('tourCardsBody', { buttons: cardButtons, key: 'Shift+F10' }));
      expect(text, cardButtons).toContain(words);
    }
  });

  it('the page tools step shows some tools’ shortcuts, or where to set them while they are off', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const step = switcher.TOUR_ALL.find((other) => other.id === 'page-tools');
    let body = step.body().map((node) => node.textContent);
    expect(body[0]).toBe(translate('tourPageToolsBody'));
    expect(body[1]).toBe(translate('tourPageToolsKeys', { shown: 'true', keys: 'Ctrl+Alt' }));
    expect(body[2]).toContain(translate('pageToolScreenshot'));
    const off = await boot({ tabs: defaultTabs, preferences: { pageKeys: false } });
    body = off.TOUR_ALL.find((other) => other.id === 'page-tools').body().map((node) => node.textContent);
    expect(body).toEqual([translate('tourPageToolsBody'), translate('tourPageToolsKeys', { shown: 'false', keys: 'Ctrl+Alt' })]);
  });

  it('the last step’s quick settings save at once', async () => {
    const switcher = await boot({ tabs: defaultTabs, preferences: { browserMenus: true } });
    switcher.tourStep(0);
    switcher.tourStep(switcher.TOUR.length - 1);
    expect(byTestId('tour-toggles-title').textContent).toBe(translate('tourQuickToggles'));
    const box = byTestId('tour-toggle-browser-menus');
    expect(byTestId('tour-toggle-browser-menus-label').textContent).toBe(translate('settingsBrowserMenus'));
    expect(box.checked).toBe(true);
    box.click();
    await vi.waitFor(async () => expect((await preferences()).browserMenus).toBe(false));
    expect(byTestId('tour-toggle-all-windows')).not.toBe(null);
    expect(byTestId('tour-toggle-lite')).not.toBe(null);
  });

  it('placeTour: the card below what is along the top, beside what is lower down, always on screen; with no target in the middle', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.tourStep(0);
    const dialog = byTestId('dialog');
    Object.defineProperty(dialog, 'offsetWidth', { configurable: true, value: 360 });
    Object.defineProperty(dialog, 'offsetHeight', { configurable: true, value: 200 });
    const target = byTestId('search');
    target.getBoundingClientRect = () => ({ left: 100, right: 300, top: 10, bottom: 40, width: 200, height: 30 });
    switcher.placeTour(target);
    expect(dialog.dataset.side).toBe('below');
    expect(dialog.style.top).toBe('62px'); // (its bottom, 6 px around it, 16 px apart)
    expect([spotlight().style.left, spotlight().style.top, spotlight().style.width, spotlight().style.height]).toEqual(['94px', '4px', '212px', '42px']);
    const card = cardOf('B');
    card.getBoundingClientRect = () => ({ left: 200, right: 400, top: 300, bottom: 420, width: 200, height: 120 });
    switcher.placeTour(card);
    expect(dialog.dataset.side).toBe('right');
    expect(dialog.style.left).toBe('422px');
    card.getBoundingClientRect = () => ({ left: 700, right: 1000, top: 300, bottom: 420, width: 300, height: 120 });
    switcher.placeTour(card);
    expect(dialog.dataset.side).toBe('left');
    expect(dialog.style.left).toBe('318px');
    card.getBoundingClientRect = () => ({ left: 200, right: 400, top: 700, bottom: 760, width: 200, height: 60 });
    switcher.placeTour(card);
    expect(dialog.style.top).toBe(`${window.innerHeight - 200 - 12}px`); // (kept on screen)
    switcher.placeTour(null);
    expect(dialog.dataset.side).toBeUndefined();
    expect(spotlight().classList.contains('empty')).toBe(true);
    expect(dialog.style.left).toBe(`${(window.innerWidth - 360) / 2}px`);
  });

  it('right to left, the card goes on the left of a target first; a resize moves it with its target', async () => {
    const switcher = await boot({ tabs: defaultTabs, preferences: { lang: 'he' } });
    switcher.tourStep(0);
    const dialog = byTestId('dialog');
    Object.defineProperty(dialog, 'offsetWidth', { configurable: true, value: 360 });
    Object.defineProperty(dialog, 'offsetHeight', { configurable: true, value: 200 });
    const card = allByTestId('card-tab').find((other) => other.getAttribute('aria-selected') === 'true');
    card.getBoundingClientRect = () => ({ left: 500, right: 700, top: 300, bottom: 420, width: 200, height: 120 });
    switcher.placeTour(card);
    expect(dialog.dataset.side).toBe('left');
    expect(dialog.style.left).toBe('118px');
    card.getBoundingClientRect = () => ({ left: 450, right: 650, top: 300, bottom: 420, width: 200, height: 120 });
    window.dispatchEvent(new Event('resize'));
    await waitFor(() => dialog.style.left === '68px');
  });
});

describe('the review prompt', () => {
  it('step 1 offers moods, "don\'t ask again" and "not now"', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.askStep1();
    expect(byTestId('dialog-title').textContent).toBe(translate('askTitle'));
    expect(['good', 'okay', 'bad'].map((mood) => byTestId('ask-mood-' + mood).textContent)).toEqual([translate('moodGood'), translate('moodOkay'), translate('moodBad')]);
    byTestId('ask-not-now').click();
    expect(modalOpen()).toBe(false);
    switcher.askStep1();
    byTestId('ask-dont-ask').click();
    expect(modalOpen()).toBe(false);
    await vi.waitFor(async () => expect((await local('rv')).done).toBe(true));
  });

  it('a good mood offers the store review, which opens it and stops asking', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.askStep1();
    byTestId('ask-mood-good').click();
    expect(byTestId('dialog-title').textContent).toBe(translate('askGoodTitle'));
    expect(byTestId('ask-survey')).toBe(null);
    expect(byTestId('ask-note').textContent).toBe(translate('askNote'));
    byTestId('ask-review').click();
    await waitFor(() => closedMessage());
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: REVIEW_URL, windowId: 1, active: true });
    expect((await local('rv')).done).toBe(true);
  });

  it('another mood offers the survey too, with the mood in its address', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.askStep2('bad');
    expect(byTestId('dialog-title').textContent).toBe(translate('askBadTitle'));
    expect(byTestId('ask-review')).not.toBe(null);
    byTestId('ask-survey').click();
    await waitFor(() => closedMessage());
    const url = chrome.tabs.create.mock.calls[0][0].url;
    expect(url).toMatch(/\/survey\?from=extension-prompt&v=[\d.]+&lang=en&mood=bad$/);
    expect(closedMessage().reason).toBe('switch');
  });

  it('Esc puts it off (askLater)', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.askStep1();
    key('Escape');
    expect(modalOpen()).toBe(false);
    expect(switcher.state.done).toBe(false);
    expect((await local('rv')).done).toBe(false); // it will ask again
  });

  it('openUrl opens the page in this window and closes the switcher', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.openUrl('https://x.example/');
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://x.example/', windowId: 1, active: true });
    expect(closedMessage().reason).toBe('switch');
  });
});

describe('dialogKey', () => {
  it('lets other keys through to the dialog', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.askStep1();
    const event = key('Enter');
    expect(event.defaultPrevented).toBe(false);
    expect(closedMessage()).toBeUndefined(); // Enter did not open a tab
  });
});

describe('firstRun', () => {
  it('starts the tour on a first open, and counts the open', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await chrome.storage.local.set({ onb: { tour: false, flyout: false } });
    const opens = (await local('rv')).opens;
    await switcher.firstRun();
    expect((await local('rv')).opens).toBe(opens + 1);
    await waitFor(() => switcher.state.modal === 'tour');
    expect(byTestId('tour-step-of').textContent).toMatch(/^1 \/ \d+$/);
    expect(byTestId('tour-spotlight')).not.toBe(null);
    expect((await local('onb')).flyout).toBe(true);
  });

  it('after the tour shows nothing (the review prompt is turned off)', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.firstRun();
    await tick(400);
    expect(modalOpen()).toBe(false);
  });
});

describe('What’s new, with the notes shipped (utils/changelog.js)', () => {
  it('shows the version running first, its day and its changes', async () => {
    const { RELEASES } = await import('../../utils/changelog.js');
    const switcher = await boot({ tabs: defaultTabs });
    await switcher.showWhatsNew();
    expect(switcher.state.modal).toBe('whats-new');
    expect(byTestId('whats-new-version').textContent).toBe(translate('whatsNewVersion', { version: MANIFEST.version }));
    expect(byTestId('whats-new-date').dateTime).toBe(RELEASES[0].date);
    expect(allByTestId('whats-new-release')).toHaveLength(Math.min(switcher.WHATS_NEW_MAX, RELEASES.length));
    expect(allByTestId('whats-new-item').length).toBeGreaterThan(0);
    await vi.waitFor(async () => expect((await local('onb')).seen).toBe(MANIFEST.version));
  });
});

describe('alerts and health checks', () => {
  it('showAlert: text, an optional button, and the detail as a tooltip', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const callback = vi.fn();
    switcher.showAlert('Problem', 'Fix', callback, 'why');
    expect(byTestId('alert').hidden).toBe(false);
    expect(byTestId('alert-text').textContent).toBe('Problem');
    expect(byTestId('alert').title).toBe('why');
    expect(byTestId('alert-button').textContent).toBe('Fix');
    byTestId('alert-button').click();
    expect(callback).toHaveBeenCalled();
    switcher.showAlert('Just this');
    expect(byTestId('alert-button').hidden).toBe(true);
  });

  it('a missing Alt+Q shortcut gets an alert that opens the shortcuts page', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    chrome.commands.getAll.mockResolvedValueOnce([{ name: 'open-switcher', shortcut: '' }]);
    await switcher.healthCheck();
    expect(byTestId('alert-text').textContent).toBe(translate('shortcutMissing'));
    expect(byTestId('alert-button').textContent).toBe(translate('settingsShortcut'));
    byTestId('alert-button').click();
    await waitFor(() => closedMessage());
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts', windowId: 1, active: true });
  });

  it('withheld site access gets an alert that asks for it', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    chrome.permissions.contains.mockResolvedValueOnce(false);
    await switcher.healthCheck();
    expect(switcher.state.hostAllowed).toBe(false);
    expect(byTestId('alert-text').textContent).toBe(translate('hostBlocked'));
    expect(byTestId('alert').title).toBe(translate('hostBlockedTip'));
    expect(byTestId('sweep-button').hidden).toBe(true);
    byTestId('alert-button').click();
    await waitFor(() => byTestId('alert-text').textContent === translate('hostThanks'));
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
    expect(window.focus).toHaveBeenCalled();
  });

  it('a recent screenshot error on this page is explained', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await chrome.storage.session.set({ capdiag: { t: Date.now(), stage: 'error', message: 'Cannot access contents of the page', host: 'a.example' } });
    await switcher.healthCheck();
    expect(byTestId('alert-text').textContent).toBe(translate('captureErrorPage'));
    expect(byTestId('alert-button').hidden).toBe(true);
    expect(byTestId('alert').title).toBe('a.example: Cannot access contents of the page');
  });

  it('opened from the toolbar icon, it tips Alt+Q', async () => {
    const switcher = await boot({ tabs: defaultTabs, context: { via: 'icon' } });
    await switcher.healthCheck();
    expect(toastText()).toBe(translate('iconTip', { key: 'Alt+Q' }));
    expect(byTestId('alert').hidden).toBe(true);
  });

  it('requestHostAccess does nothing more when refused', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    chrome.permissions.request.mockResolvedValueOnce(false);
    await switcher.requestHostAccess();
    expect(byTestId('alert').hidden).toBe(true);
  });

  it('updateSweepButton offers to capture the tabs without a preview', async () => {
    const switcher = await boot({ tabs: [...defaultTabs, { title: 'C', url: 'https://c.example/' }, { title: 'X', url: 'chrome://extensions/' }] });
    switcher.updateSweepButton();
    expect(byTestId('sweep-button').hidden).toBe(false);
    // compact: a camera and the count; the label and tooltip say the rest
    expect(byTestId('sweep-text').textContent).toBe('2'); // B and C: not the current tab, not chrome://
    expect(byTestId('sweep-button').getAttribute('aria-label')).toBe(translate('sweepAll', { count: 2 }));
    expect(byTestId('sweep-button').title).toContain(translate('sweepTitleAll'));
    switcher.state.query = 'c';
    switcher.updateSweepButton();
    expect(byTestId('sweep-button').getAttribute('aria-label')).toBe(translate('sweepThese', { count: 2 }));
    switcher.state.hostAllowed = false;
    switcher.updateSweepButton();
    expect(byTestId('sweep-button').hidden).toBe(true);
  });
});

describe('Settings', () => {
  const open = async () => { byTestId('settings-button').click(); await waitFor(() => byTestId('settings')); await tick(); return byTestId('settings'); };

  it('Lite mode: on, the screenshots give way to the pages\' icons at once; off, they come back', async () => {
    await boot({ tabs: defaultTabs, beforeImport: () => chrome.storage.local.set(Object.fromEntries(defaultTabs.map((x) => ['pv:' + x.url, { img: 'data:image/jpeg;base64,AAAA', t: 1 }]))) });
    await waitFor(() => allByTestId('card-preview').length === defaultTabs.length);
    await open();
    byTestId('settings-lite').click();
    await waitFor(() => allByTestId('card-preview').length === 0);
    expect(allByTestId('card-icon-only').length).toBe(defaultTabs.length);
    expect(document.documentElement.classList.contains('lite')).toBe(true);
    expect(await preferences()).toMatchObject({ lite: true });
    byTestId('settings-lite').click();
    await waitFor(() => allByTestId('card-preview').length === defaultTabs.length);
    expect(document.documentElement.classList.contains('lite')).toBe(false);
    expect(await preferences()).toMatchObject({ lite: false });
  });
  const tab = (id) => byTestId('settings-tab-' + id);
  const panel = (id) => byTestId('settings-panel-' + id);
  const shownPanels = () => SETTINGS_TABS.filter((id) => !panel(id).hidden);
  const view = () => local('view');
  const backdropClick = () => {
    const back = byTestId('settings-backdrop');
    back.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    back.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };

  it('is a modal dialog: a title, its ×, the categories as tabs and the chosen one\'s panel; the rest is inert', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    expect(switcher.SETTINGS_CATEGORIES.map((category) => category.id)).toEqual(SETTINGS_TABS); // what the store accepts
    const dialog = await open();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby'))).toBe(byTestId('settings-title'));
    expect(byTestId('settings-title').textContent).toBe(translate('settings'));
    expect(byTestId('settings-close').getAttribute('aria-label')).toBe(translate('settingsClose'));
    const list = byTestId('settings-tabs');
    expect(list.getAttribute('role')).toBe('tablist');
    expect(list.getAttribute('aria-orientation')).toBe('vertical');
    expect(allByTestId('settings-tab-label').map((x) => x.textContent)).toEqual([translate('settingsGroupLook'), translate('settingsGroupCards'), translate('settingsGroupSearch'), translate('keysGroupPalette'), translate('settingsGroupBehave'), translate('settingsGroupWorkspaces'), translate('usageTitle'), translate('settingsGroupDownloads'), translate('settingsGroupPreview'), translate('settingsGroupStorage'), translate('settingsGroupKeys'), translate('settingsGroupVersion')]);
    expect(allByTestId('settings-tab-icon')).toHaveLength(12);
    for (const id of SETTINGS_TABS) {
      expect(tab(id).getAttribute('role')).toBe('tab');
      expect(document.getElementById(tab(id).getAttribute('aria-controls'))).toBe(panel(id));
      expect(panel(id).getAttribute('role')).toBe('tabpanel');
      expect(document.getElementById(panel(id).getAttribute('aria-labelledby'))).toBe(tab(id));
    }
    expect(shownPanels()).toEqual(['look']);
    expect(tab('look').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('look'));
    expect(byTestId('header').hasAttribute('inert')).toBe(true);
    expect(byTestId('scroller').closest('[inert]')).not.toBe(null);
    expect(byTestId('settings-backdrop').hasAttribute('inert')).toBe(false);
  });

  it('closes with ×, Esc, a click on the backdrop or the gear again, giving the focus back to the gear', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const closed = () => {
      expect(byTestId('settings')).toBe(null);
      expect(document.activeElement).toBe(byTestId('menu-button'));
      expect(byTestId('header').hasAttribute('inert')).toBe(false);
    };
    await open();
    byTestId('settings-close').click();
    closed();
    await open();
    key('Escape');
    closed();
    await open();
    byTestId('settings').dispatchEvent(new MouseEvent('click', { bubbles: true })); // inside: stays
    expect(byTestId('settings')).not.toBe(null);
    backdropClick();
    closed();
    await open();
    await switcher.openSettings(byTestId('settings-button')); // what the gear does (behind the backdrop, it can't be clicked)
    closed();
    expect(switcher.state.done).toBe(false);
  });

  it('a press on the backdrop that only closes a select\'s list leaves Settings open', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    byTestId('select-settings-theme').click();
    expect(byTestId('menu')).not.toBe(null);
    expect(byTestId('menu').hasAttribute('inert')).toBe(false);
    await tick(); // the list's press-outside listener
    backdropClick();
    expect(byTestId('menu')).toBe(null);
    expect(byTestId('settings')).not.toBe(null);
  });

  it('↑/↓, Home and End move between the categories and show each at once; the last one is remembered', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    expect(key('ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(tab('cards'));
    expect(shownPanels()).toEqual(['cards']);
    expect(tab('look').tabIndex).toBe(-1);
    expect(tab('cards').tabIndex).toBe(0);
    key('ArrowUp');
    expect(document.activeElement).toBe(tab('look'));
    key('ArrowUp'); // wraps around
    expect(document.activeElement).toBe(tab('version'));
    key('Home');
    expect(shownPanels()).toEqual(['look']);
    key('ArrowRight'); // ←/→ only when the tabs are a row
    expect(shownPanels()).toEqual(['look']);
    key('End');
    expect(shownPanels()).toEqual(['version']);
    await vi.waitFor(async () => expect((await view()).settingsTab).toBe('version'));
    tab('search').click();
    expect(shownPanels()).toEqual(['search']);
    await vi.waitFor(async () => expect((await view()).settingsTab).toBe('search'));
    key('Escape');
    await open();
    expect(shownPanels()).toEqual(['search']);
    expect(document.activeElement).toBe(tab('search'));
    expect(switcher.state.done).toBe(false);
  });

  it('opens on the stored category, or on Appearance when that is not one', async () => {
    await boot({ tabs: defaultTabs, beforeImport: () => chrome.storage.local.set({ view: { settingsTab: 'behave' } }) });
    await open();
    expect(shownPanels()).toEqual(['behave']);
    await boot({ tabs: defaultTabs, beforeImport: () => chrome.storage.local.set({ view: { settingsTab: 'nope' } }) });
    await open();
    expect(shownPanels()).toEqual(['look']);
  });

  it('in a narrow window the categories are a row of tabs (horizontal: ←/→ move too)', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    switcher.settingsLayout(switcher.SETTINGS_NARROW_WIDTH - 1);
    expect(byTestId('settings').classList.contains('narrow')).toBe(true);
    expect(byTestId('settings-tabs').getAttribute('aria-orientation')).toBe('horizontal');
    key('ArrowRight');
    expect(document.activeElement).toBe(tab('cards'));
    key('ArrowLeft');
    expect(document.activeElement).toBe(tab('look'));
    key('ArrowDown');
    expect(document.activeElement).toBe(tab('cards'));
    switcher.settingsLayout(1280);
    expect(byTestId('settings').classList.contains('narrow')).toBe(false);
    expect(byTestId('settings-tabs').getAttribute('aria-orientation')).toBe('vertical');
  });

  it('every control is in its category', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const has = (id, ...testids) => { for (const x of testids) expect(panel(id).contains(byTestId(x)), x).toBe(true); };
    has('look', 'settings-language', 'settings-theme', 'settings-accents', 'settings-animations', 'settings-show-player');
    has('cards', 'settings-card-style', 'settings-lite', 'settings-pinned-first', 'settings-show-age', 'settings-show-closed', 'settings-show-snoozed', 'settings-all-windows');
    // Cards: its style, then its parts (size, what a card shows, its buttons, which cards show), each control in its own.
    has('cards', 'settings-cards-size', 'settings-cards-shows', 'settings-cards-buttons', 'settings-cards-lists');
    const inPart = (part, ...testids) => { for (const x of testids) expect(byTestId(part).contains(byTestId(x)), x).toBe(true); };
    inPart('settings-cards-size', 'settings-card-size', 'settings-picture-height', 'settings-card-spacing', 'settings-text-size', 'settings-title-lines');
    inPart('settings-cards-shows', 'settings-card-picture', 'settings-lite', 'settings-show-host', 'settings-show-favicons', 'settings-show-tags', 'settings-show-site-tags', 'settings-show-age',
      'settings-show-used-time', 'settings-mark-updated', 'settings-mark-unseen', 'settings-show-note-preview', 'settings-show-group-edge', 'settings-dim-asleep', 'settings-show-numbers');
    inPart('settings-cards-buttons', 'settings-card-buttons', 'settings-card-buttons-note');
    inPart('settings-cards-lists', 'settings-pinned-first', 'settings-show-closed', 'settings-show-snoozed', 'settings-show-window-list', 'settings-show-groups', 'settings-group-wrap', 'settings-all-windows');
    expect(byTestId('settings-card-style').compareDocumentPosition(byTestId('settings-cards-size')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // (the style first)
    for (const part of ['size', 'shows', 'buttons', 'lists']) expect(byTestId('settings-cards-' + part).getAttribute('aria-labelledby')).toBe(byTestId('settings-cards-' + part + '-title').id);
    has('search', 'settings-search-history', 'settings-search-bookmarks');
    has('palette', 'settings-palette-look', 'settings-palette-results', 'settings-palette-mine', 'select-settings-palette-theme', 'settings-palette-remember', 'settings-palette-open');
    has('behave', 'settings-own-window', 'settings-browser-menus', 'settings-browser-menus-note', 'settings-startup', 'settings-tour', 'settings-private-windows', 'settings-private-windows-open');
    has('keys', 'settings-keys-chrome', 'settings-keys-inside', 'settings-keys-change-all');
    expect(byTestId('settings-shortcut')).toBe(null); // the old links are gone: Shortcuts replaces them
    expect(byTestId('settings-keys')).toBe(null);
  });

  it('shows the stored settings', async () => {
    await boot({ tabs: defaultTabs, preferences: { lang: 'en', startup: true, cardSize: 'small', accent: '#86EFAC', allWindows: true, theme: 'light' } });
    await open();
    expect(byTestId('settings-language').value).toBe('en');
    expect(byTestId('settings-startup').checked).toBe(true);
    expect(byTestId('settings-all-windows').checked).toBe(true);
    expect(byTestId('settings-card-size').value).toBe('small');
    expect(byTestId('settings-theme').value).toBe('light');
    expect(allByTestId('settings-accent').find((button) => button.getAttribute('aria-checked') === 'true').dataset.c).toBe('#86EFAC');
    expect(byTestId('select-label', byTestId('select-settings-card-size')).textContent).toBe(translate('settingsSizeSmall'));
  });

  it('Behaviour: Windowful tabs in the browser’s right-click menus, on by default; off is saved (the background takes them away)', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const menus = byTestId('settings-browser-menus');
    expect(menus.checked).toBe(true);
    expect(byTestId('settings-browser-menus-label').textContent).toBe(translate('settingsBrowserMenus'));
    expect(byTestId('settings-browser-menus-note').textContent).toBe(translate('settingsBrowserMenusNote'));
    expect(translate('settingsBrowserMenus')).toBe('Show Windowful tabs in Chrome’s right-click menus');
    menus.click();
    await vi.waitFor(async () => expect((await preferences()).browserMenus).toBe(false));
  });

  it('startup and accent persist', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const start = byTestId('settings-startup');
    start.checked = true;
    start.dispatchEvent(new Event('change'));
    await vi.waitFor(async () => expect((await preferences()).startup).toBe(true));
    allByTestId('settings-accent')[3].click();
    await vi.waitFor(async () => expect((await preferences()).accent).toBe('#FCD34D'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#FCD34D');
    expect(allByTestId('settings-accent')[3].getAttribute('aria-checked')).toBe('true');
  });

  it('a custom accent is tried live and kept once chosen', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const customAccentInput = byTestId('settings-accent-custom');
    customAccentInput.value = '#123456';
    customAccentInput.dispatchEvent(new Event('input'));
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#123456');
    await tick(20);
    expect((await preferences()) || {}).not.toHaveProperty('accent', '#123456');
    expect(customAccentInput.classList.contains('on')).toBe(true);
    customAccentInput.dispatchEvent(new Event('change'));
    await vi.waitFor(async () => expect((await preferences()).accent).toBe('#123456'));
  });

  it('card size (through its themed list) persists and redraws the cards', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    byTestId('select-settings-card-size').click();
    const items = allByTestId('menu-item');
    expect(items.map((x) => x.textContent)).toEqual([translate('settingsSizeDefault'), translate('settingsSizeSmall'), translate('settingsSizeLarge'), translate('settingsSizeList')]);
    expect(byTestId('settings')).not.toBe(null); // the list opens over Settings, which stays
    items[3].click();
    await waitFor(() => switcher.state.cardSize === 'list');
    expect(byTestId('settings-card-size').value).toBe('list');
    expect(document.activeElement).toBe(byTestId('select-settings-card-size'));
    expect(byTestId('card-thumb', cardOf('B'))).toBe(null); // list cards have no screenshot
    await vi.waitFor(async () => expect((await preferences()).cardSize).toBe('list'));
  });

  it('theme persists and switches the colours', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const themeSelect = byTestId('settings-theme');
    themeSelect.value = 'light';
    themeSelect.dispatchEvent(new Event('change'));
    expect(document.documentElement.classList.contains('light')).toBe(true);
    await vi.waitFor(async () => expect((await preferences()).theme).toBe('light'));
    themeSelect.value = 'dark';
    themeSelect.dispatchEvent(new Event('change'));
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });

  it('with no theme saved, "Match system" is the one chosen', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    expect(byTestId('settings-theme').value).toBe('system');
  });

  it('"all windows" persists and shows the other windows\' tabs', async () => {
    const switcher = await boot({ tabs: defaultTabs, beforeImport: () => { chrome._addTab({ windowId: 2, title: 'Far', url: 'https://far.example/' }); } });
    expect(switcher.state.tabs.map((x) => x.title)).not.toContain('Far');
    await open();
    const all = byTestId('settings-all-windows');
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    await waitFor(() => switcher.state.tabs.some((x) => x.title === 'Far'));
    expect((await preferences()).allWindows).toBe(true);
    expect(switcher.state.scope).toBe('all');
  });

  it('every switch shows its stored value and saves', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const want = { 'pinned-first': ['pinnedFirst', true], 'show-closed': ['showClosed', true], 'show-snoozed': ['showSnoozed', true], 'show-age': ['showAge', true], 'show-groups': ['showGroups', true], 'group-wrap': ['groupWrap', false], 'own-window': ['ownWindow', false], 'search-history': ['searchHistory', true], 'search-bookmarks': ['searchBookmarks', true] };
    for (const [id, [preferenceKey, on]] of Object.entries(want)) {
      const box = byTestId('settings-' + id);
      expect(box.checked, id).toBe(on);
      box.checked = !on;
      box.dispatchEvent(new Event('change'));
      await vi.waitFor(async () => expect((await preferences())[preferenceKey], id).toBe(!on));
    }
  });

  it('Show Recently closed / Show Snoozed off hide those sections at once', async () => {
    chrome._data.closed = [{ lastModified: Math.floor(Date.now() / 1000) - 60, tab: { sessionId: 'x1', url: 'https://gone.example/', title: 'Gone' } }];
    const snoozedTab = { id: 'z1', url: 'https://snooze.example/', title: 'Snz', at: Date.now() + 3600e3, windowId: 1, pinned: false, t: Date.now() };
    const switcher = await boot({ tabs: defaultTabs, beforeImport: () => chrome.storage.local.set({ snoozed: [snoozedTab] }) });
    expect(byTestId('closed-section').hidden).toBe(false);
    expect(byTestId('snoozed-section').hidden).toBe(false);
    await open();
    for (const id of ['show-closed', 'show-snoozed']) { const checkbox = byTestId('settings-' + id); checkbox.checked = false; checkbox.dispatchEvent(new Event('change')); }
    await waitFor(() => byTestId('closed-section').hidden && byTestId('snoozed-section').hidden);
    expect(switcher.state.entries.every((entry) => entry.kind === 'tab')).toBe(true);
  });

  it('Title lines: two by default; one takes html.lines2 away', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    expect(byTestId('settings-title-lines').value).toBe('2');
    byTestId('select-settings-title-lines').click();
    allByTestId('menu-item')[1].click();
    await vi.waitFor(async () => expect((await preferences()).titleLines).toBe(1));
    expect(document.documentElement.classList.contains('lines2')).toBe(false);
    expect(switcher.state.preferences.titleLines).toBe(1);
  });

  it('Search switches change the placeholder', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    const searchHistoryCheckbox = byTestId('settings-search-history');
    searchHistoryCheckbox.checked = false;
    searchHistoryCheckbox.dispatchEvent(new Event('change'));
    await waitFor(() => byTestId('search').placeholder === translate('searchPlaceholderNoHistory'));
  });

  it('a new language persists and redraws Settings, still open, on the same category, the focus on the language', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    tab('cards').click();
    tab('look').click();
    byTestId('select-settings-language').click();
    allByTestId('menu-item').find((x) => x.textContent === 'Русский').click();
    await waitFor(() => byTestId('settings-title')?.textContent === RU.settings);
    expect(allByTestId('settings')).toHaveLength(1);
    expect(allByTestId('settings-backdrop')).toHaveLength(1);
    expect(shownPanels()).toEqual(['look']);
    expect(byTestId('settings-tab-label', tab('keys')).textContent).toBe(RU.settingsGroupKeys);
    expect(document.activeElement).toBe(byTestId('select-settings-language'));
    expect(document.documentElement.lang).toBe('ru');
    expect(byTestId('new-tab-label').textContent).toBe(RU.newTab); // the page too
    expect((await preferences()).lang).toBe('ru');
    expect(byTestId('header').hasAttribute('inert')).toBe(true);
  });

  it('Ctrl+H over Settings: Settings closes and the history comes in its place, usable; Esc closes it', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    key('h', { code: 'KeyH', ctrlKey: true });
    await waitFor(() => switcher.historyOpen());
    expect(byTestId('settings')).toBe(null);
    expect(byTestId('settings-backdrop')).toBe(null);
    expect(byTestId('history-overlay').hasAttribute('inert')).toBe(false);
    key('Escape', { target: byTestId('history-search') });
    expect(switcher.historyOpen()).toBe(false);
    expect(switcher.state.done).toBe(false);
  });

  it('Ctrl+Shift+O over Settings: Settings closes and the bookmarks come in its place, usable; Esc closes them', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    key('O', { code: 'KeyO', ctrlKey: true, shiftKey: true });
    await waitFor(() => switcher.bookmarksOpen());
    expect(byTestId('settings')).toBe(null);
    expect(byTestId('settings-backdrop')).toBe(null);
    expect(byTestId('bookmarks-overlay').hasAttribute('inert')).toBe(false);
    key('Escape', { target: byTestId('bookmarks-search') });
    expect(switcher.bookmarksOpen()).toBe(false);
    expect(switcher.state.done).toBe(false);
  });

  it('"Take the tour" closes Settings and starts the tour again', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await open();
    expect(byTestId('settings-tour').textContent).toBe(translate('settingsTour'));
    byTestId('settings-tour').click();
    expect(byTestId('settings')).toBe(null);
    expect(switcher.state.modal).toBe('tour');
    expect(byTestId('tour-step-of').textContent).toMatch(/^1 \/ \d+$/);
  });

  it('Private windows: says whether Chrome lets Windowful tabs in them, and opens its extension page to change it', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    byTestId('settings-tab-behave').click();
    await waitFor(() => !byTestId('settings-private-windows-status').hidden);
    expect(byTestId('settings-private-windows-status').textContent).toBe('Off: Chrome keeps Windowful tabs out of private windows.');
    expect(byTestId('settings-private-windows').getAttribute('aria-labelledby')).toBe(byTestId('settings-private-windows-title').id);
    expect(byTestId('settings-private-windows-note').textContent).toContain('“Allow in Incognito”');
    byTestId('settings-private-windows-open').click();
    await waitFor(() => chrome.tabs.create.mock.calls.length);
    expect(chrome.tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'chrome://extensions/?id=' + chrome.runtime.id }));
  });
});

describe('Settings -> Shortcuts', () => {
  const open = async () => {
    byTestId('settings-button').click();
    await waitFor(() => byTestId('settings'));
    byTestId('settings-tab-keys').click();
    await waitFor(() => allByTestId('settings-command').length);
    return byTestId('settings-panel-keys');
  };
  const rows = () => allByTestId('settings-command');
  const keysOf = (row) => allByTestId('settings-command-key', row).map((keyElement) => keyElement.textContent);
  const commands = (shortcuts) => Object.entries(shortcuts).map(([name, shortcut]) => ({ name, description: '', shortcut }));

  it('lists every command of manifest.json with the key Chrome has for it; an unassigned one says "Not set"', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    expect(switcher.COMMANDS.map((command) => command.name)).toEqual(Object.keys(MANIFEST.commands));
    chrome.commands.getAll.mockImplementation(async () => commands({ 'open-switcher': 'Alt+Q', 'open-switcher-reverse': '', 'open-switcher-stay': 'Alt+E', 'open-palette': 'Ctrl+Shift+Y', 'toggle-picture-in-picture': '', 'insert-snippet': '' }));
    const pane = await open();
    expect(byTestId('settings-keys-chrome-title', pane).textContent).toBe(translate('settingsKeysChrome'));
    expect(byTestId('settings-keys-chrome-note', pane).textContent).toBe(translate('settingsKeysChromeNote'));
    expect(allByTestId('settings-command-name').map((x) => x.textContent)).toEqual([translate('settingsKeyPrevious'), translate('settingsKeyNext'), translate('settingsKeyStay'), translate('settingsKeyPalette'), translate('menuHighlight'), translate('menuHighlightsPanel'), translate('pictureInPicture'), translate('settingsKeySnippet')]);
    expect(allByTestId('settings-command-description').map((x) => x.textContent)).toEqual([translate('commandOpen'), translate('commandReverse'), translate('commandStay'), translate('commandPalette'), translate('commandHighlight'), translate('commandHighlightsPanel'), translate('commandPictureInPicture'), translate('commandSnippet')]);
    const [previousRow, next, stay, palette, highlight, , picture, snippet] = rows();
    expect(keysOf(previousRow)).toEqual(['Alt', 'Q']);
    expect(keysOf(stay)).toEqual(['Alt', 'E']);
    expect(keysOf(palette)).toEqual(['Ctrl', 'Shift', 'Y']);
    expect(keysOf(next)).toEqual([]);
    expect(byTestId('settings-command-unset', next).textContent).toBe(translate('settingsKeysUnset'));
    expect(byTestId('settings-command-unset-note', next).textContent).toBe(translate('settingsKeysUnsetNote', { key: 'Alt+W' }));
    expect(byTestId('settings-command-unset-note', highlight).textContent).toBe(translate('settingsKeysUnsetNote', { key: 'Alt+Shift+H' })); // (no key suggested: the page's own Alt+Shift+H)
    expect(byTestId('settings-command-unset', previousRow)).toBe(null);
    // Picture in picture has no key of its own, nor an in-page Alt fallback: only Chrome's page sets one.
    expect(byTestId('settings-command-unset', picture).textContent).toBe(translate('settingsKeysUnset'));
    expect(byTestId('settings-command-unset-note', picture)).toBe(null);
    expect(byTestId('settings-command-unset-note', snippet).textContent).toBe(translate('settingsKeysUnsetNote', { key: 'Alt+Shift+Space' }));
    expect(allByTestId('settings-command-change').map((button) => button.getAttribute('aria-label'))).toEqual(
      [translate('settingsKeyPrevious'), translate('settingsKeyNext'), translate('settingsKeyStay'), translate('settingsKeyPalette'), translate('menuHighlight'), translate('menuHighlightsPanel'), translate('pictureInPicture'), translate('settingsKeySnippet')].map((name) => translate('settingsKeysChangeAria', { name })));
  });

  it('Chrome\'s Mac form ("⌥Q") gets one keycap per key; a failed read shows them all as not set', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    expect(switcher.keyCaps('⌥Q')).toEqual(['⌥', 'Q']);
    expect(switcher.keyCaps('Ctrl+Shift+Y')).toEqual(['Ctrl', 'Shift', 'Y']);
    chrome.commands.getAll.mockImplementation(async () => { throw new Error('no'); });
    await open();
    expect(allByTestId('settings-command-unset')).toHaveLength(8);
  });

  it('"Change" on a row and "Change in Chrome" open Chrome\'s shortcuts page', async () => {
    for (const testid of ['settings-command-change', 'settings-keys-change-all']) {
      await boot({ tabs: defaultTabs });
      await open();
      byTestId(testid).click();
      await waitFor(() => closedMessage());
      expect(chrome.tabs.create, testid).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts', windowId: 1, active: true });
      chrome.runtime.sendMessage.mockClear();
      chrome.tabs.create.mockClear();
    }
  });

  it('reads the keys again when the window gets the focus back (from Chrome\'s page), only while open', async () => {
    await boot({ tabs: defaultTabs });
    chrome.commands.getAll.mockImplementation(async () => commands({ 'open-switcher': '', 'open-switcher-reverse': 'Alt+W', 'open-switcher-stay': 'Alt+E', 'open-palette': 'Alt+R', 'toggle-picture-in-picture': 'Alt+Shift+P', 'insert-snippet': 'Alt+S' }));
    await open();
    expect(byTestId('settings-command-unset', rows()[0])).not.toBe(null);
    chrome.commands.getAll.mockImplementation(async () => commands({ 'open-switcher': 'Alt+Z', 'open-switcher-reverse': 'Alt+W', 'open-switcher-stay': 'Alt+E', 'open-palette': 'Alt+R', 'highlight-selection': 'Alt+Shift+H', 'highlights-panel': 'Alt+Shift+L', 'toggle-picture-in-picture': 'Alt+Shift+P', 'insert-snippet': 'Alt+S' }));
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => keysOf(rows()[0]).join('+') === 'Alt+Z');
    expect(allByTestId('settings-command-unset')).toHaveLength(0);
    key('Escape');
    const calls = chrome.commands.getAll.mock.calls.length;
    window.dispatchEvent(new Event('focus'));
    await tick(10);
    expect(chrome.commands.getAll.mock.calls.length).toBe(calls);
  });

  it('"Inside Windowful tabs" lists the keys inside the switcher, as the ⓘ card does', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    const pane = await open();
    const inside = byTestId('settings-keys-inside', pane);
    expect(byTestId('settings-keys-inside-title', inside).textContent).toBe(translate('settingsKeysInside'));
    expect(allByTestId('keys-group-title', inside).map((x) => x.textContent)).toEqual(switcher.shortcutGroups().map(([, name]) => name));
    const keys = allByTestId('keys-key', inside).map((x) => x.textContent);
    for (const keyCombo of ['Alt+Q', 'Enter', 'Ctrl+Z', 'Esc']) expect(keys, keyCombo).toContain(keyCombo);
    expect(new Set(allByTestId('keys-group-title', inside).map((x) => x.id)).size).toBe(switcher.shortcutGroups().length);
    expect(allByTestId('keys-group-title', inside).every((x) => x.id.startsWith('skg-'))).toBe(true);
  });

  it('the page tools’ shortcuts: each tool’s, recorded with the next Ctrl+Alt and a letter; one taken moves; Delete leaves none; Reset', async () => {
    await boot({ tabs: defaultTabs });
    const pane = await open();
    const change = (tool) => allByTestId('settings-page-tool-key', pane).find((element) => element.dataset.tool === tool);
    expect(allByTestId('settings-page-tool-key-name', pane).map((x) => x.textContent)).toContain(translate('pageToolUrlParameters'));
    expect(change('qr').textContent).toBe('Ctrl+Alt+Q');
    expect(change('scan').textContent).toBe('Ctrl+Alt+Shift+Q');
    change('url-parameters').focus();
    change('url-parameters').click();
    expect(change('url-parameters').getAttribute('aria-pressed')).toBe('true');
    expect(change('url-parameters').textContent).toBe(translate('settingsPageToolKeyPress'));
    key('q', { altKey: true }); // (no Ctrl: not one, still waiting)
    expect(toastText()).toBe(translate('settingsPageToolKeyInvalid', { keys: 'Ctrl+Alt' }));
    expect(change('url-parameters').getAttribute('aria-pressed')).toBe('true');
    key('q', { ctrlKey: true, altKey: true });
    await vi.waitFor(async () => expect((await preferences()).pageToolKeys).toEqual({ 'url-parameters': 'Control+Alt+Q', qr: '' }));
    expect(toastText()).toBe(translate('settingsPageToolKeyMoved', { key: 'Ctrl+Alt+Q', name: translate('pageToolUrlParameters'), other: translate('pageToolQr') }));
    expect(change('url-parameters').textContent).toBe('Ctrl+Alt+Q');
    expect(change('qr').textContent).toBe(translate('settingsPageToolKeyNone'));
    change('outline').focus();
    change('outline').click();
    key('Escape'); // (gives up; Settings stay)
    expect(byTestId('settings')).not.toBe(null);
    expect(change('outline').textContent).toBe('Ctrl+Alt+O');
    change('outline').click();
    key('Delete');
    await vi.waitFor(async () => expect((await preferences()).pageToolKeys).toEqual({ 'url-parameters': 'Control+Alt+Q', qr: '', outline: '' }));
    expect(toastText()).toBe(translate('settingsPageToolKeyRemoved', { name: translate('pageToolOutline') }));
    byTestId('settings-page-tool-keys-reset', pane).click();
    await vi.waitFor(async () => expect((await preferences()).pageToolKeys).toEqual({}));
    expect(change('qr').textContent).toBe('Ctrl+Alt+Q');
    expect(toastText()).toBe(translate('settingsPageToolKeysRestored'));
  });
});

describe('the toolbar-icon tip', () => {
  it('shows at most three times, counting in preferences.iconTips', async () => {
    let switcher = await boot({ tabs: defaultTabs, context: { via: 'icon' }, preferences: { iconTips: 2 } });
    await switcher.healthCheck();
    expect(toastText()).toBe(translate('iconTip', { key: 'Alt+Q' }));
    await vi.waitFor(async () => expect((await preferences()).iconTips).toBe(3));
    switcher = await boot({ tabs: defaultTabs, context: { via: 'icon' } });
    switcher.toast('');
    await switcher.healthCheck();
    expect(toastText()).not.toBe(translate('iconTip', { key: 'Alt+Q' }));
  });

  it('not when its right-click menu opened Windowful tabs to show something: the tip would take the place of what that says', async () => {
    const switcher = await boot({ tabs: defaultTabs, context: { via: 'icon', show: 'duplicates' } });
    await switcher.healthCheck();
    expect(toastText()).toBe(translate('duplicatesNoneOpen'));
    expect(switcher.state.preferences.iconTips).toBe(0); // (not counted: it didn’t show)
  });
});

describe('the shortcuts card (ⓘ)', () => {
  const openKeys = async () => { byTestId('keys-button').click(); return waitFor(() => byTestId('keys-popover')); };

  it('opens below ⓘ with the focus in it, lists every shortcut in groups, and closes with ⓘ again', async () => {
    await boot({ tabs: defaultTabs });
    const popover = await openKeys();
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(popover.getAttribute('aria-modal')).toBe('true');
    expect(byTestId('keys-button').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(byTestId('keys-close'));
    expect(allByTestId('keys-group-title').map((x) => x.textContent)).toEqual([translate('keysGroupOpen'), translate('keysGroupMove'), translate('keysGroupAction'), translate('keysGroupSearch'), translate('keysGroupPalette'), translate('keysGroupViews'), translate('keysGroupWorkspaces'), translate('keysGroupPage'), translate('keysGroupPageTools'), translate('keysGroupEscape')]);
    const keys = allByTestId('keys-key').map((x) => x.textContent);
    for (const keyCombo of ['Alt+Q', 'Alt+W', 'Alt+E', 'Alt+Tab', 'Alt+1', 'Ctrl+←', 'Enter', 'Shift+Enter', 'Space', 'Del', 'Ctrl+Z', 'Alt+S', 'Alt+P', 'Shift+F10', 'Ctrl+Space', 'Ctrl+F', 'Esc', 'Ctrl+Alt+Q', 'Ctrl+Alt+Shift+C', 'Ctrl+Alt+U']) expect(keys, keyCombo).toContain(keyCombo);
    for (const phrase of [translate('keyboardClick', { key: 'Shift' }), translate('keyboardClick', { key: 'Ctrl' }), translate('keyboardClickBox', { key: 'Shift' }), translate('keyboardRight'), translate('keyboardMiddle'), translate('keyboardLetGo', { key: 'Alt' }), translate('keyboardWheel', { key: 'Alt' })]) expect(keys, phrase).toContain(phrase);
    const actions = allByTestId('keys-action').map((x) => x.textContent);
    expect(actions).toContain(translate('keyPreviousTab'));
    expect(actions).toContain(translate('keyNextTab'));
    expect(actions).toContain(translate('keyEscape'));
    expect(actions).toContain(translate('pageToolUrlParameters'));
    expect(byTestId('keys-settings-note', popover).textContent).toBe(translate('keysInSettings')); // where the keys that open Windowful tabs change
    byTestId('keys-button').click();
    await tick(20);
    expect(byTestId('keys-popover')).toBe(null);
    expect(byTestId('keys-button').getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps Tab inside, and Esc, its × or a press outside close it, with the focus back on ⓘ', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    await openKeys();
    expect(document.activeElement).toBe(byTestId('keys-close'));
    // Its × and its list, which the keyboard scrolls (it is longer than the card); Tab goes round them.
    expect(switcher.tabbables(byTestId('keys-popover'))).toEqual([byTestId('keys-close'), byTestId('keys-body')]);
    byTestId('keys-body').focus();
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId('keys-close'));
    key('Escape');
    expect(byTestId('keys-popover')).toBe(null);
    expect(document.activeElement).toBe(byTestId('keys-button'));
    expect(switcher.state.done).toBe(false);
    await openKeys();
    byTestId('keys-close').click();
    expect(byTestId('keys-popover')).toBe(null);
    await openKeys();
    await tick();
    byTestId('scroller').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(byTestId('keys-popover')).toBe(null);
    expect(document.activeElement).toBe(byTestId('keys-button'));
  });

  it('the wheel scrolls its list (whatever scrolls takes the wheel: nothing to list by hand), and only there', async () => {
    await boot({ tabs: defaultTabs });
    await openKeys();
    const body = scrollable(byTestId('keys-body'), { height: 600 });
    const action = allByTestId('keys-action')[0];
    expect(wheel(action, { deltaY: 100 }).defaultPrevented).toBe(false);
    expect(wheel(byTestId('keys-close'), { deltaY: 100 }).defaultPrevented).toBe(true); // (its head doesn’t scroll)
    expect(wheel(action, { deltaY: -100 }).defaultPrevented).toBe(true); // (at its top: up would scroll the page)
    body.scrollTop = 500;
    expect(wheel(action, { deltaY: 100 }).defaultPrevented).toBe(true); // (at its end)
    expect(wheel(action, { deltaY: 100, shiftKey: true }).defaultPrevented).toBe(true); // (Shift: sideways, and it doesn’t scroll sideways)
    expect(wheel(action, { deltaY: -100 }).defaultPrevented).toBe(false);
  });

  it('names the keys as on this keyboard (not a Mac here: Alt, Ctrl)', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    expect(switcher.IS_MAC).toBe(false);
    const keys = switcher.shortcutGroups().flatMap(([, , rows]) => rows.flatMap(([keyCombo]) => keyCombo));
    expect(keys).toContain('Alt+Q');
    expect(keys).not.toContain('⌥Q');
  });
});

describe('Recently closed: Show more', () => {
  const closed = (count) => Array.from({ length: count }, (value, i) => ({ lastModified: Math.floor(Date.now() / 1000) - 60 - i, tab: { sessionId: 's' + i, url: `https://gone${i}.example/`, title: 'Gone ' + i } }));

  it('shows the first few; "Show more" (a button, reachable by Tab) shows up to the search limit, "Show fewer" goes back', async () => {
    chrome._data.closed = closed(14);
    const switcher = await boot({ tabs: defaultTabs });
    const closedCount = () => switcher.state.entries.filter((entry) => entry.kind === 'closed').length;
    expect(closedCount()).toBe(8);
    const more = byTestId('closed-more');
    expect(more.hidden).toBe(false);
    expect(more.tagName).toBe('BUTTON');
    expect(more.textContent).toBe(translate('closedMore'));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    expect(closedCount()).toBe(14);
    expect(byTestId('closed-more').textContent).toBe(translate('closedFewer'));
    expect(byTestId('closed-more').getAttribute('aria-expanded')).toBe('true');
    byTestId('closed-more').click();
    expect(closedCount()).toBe(8);
  });

  it('is not offered when everything already shows', async () => {
    chrome._data.closed = closed(3);
    await boot({ tabs: defaultTabs });
    expect(byTestId('closed-more').hidden).toBe(true);
  });
});

describe('one dialog at a time, keys that do what they show, colours by name', () => {
  it('Ctrl+H over Backup & Restore: the history comes in its place', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    byTestId('backup-button').click();
    await waitFor(() => switcher.backupOpen());
    key('h', { ctrlKey: true, code: 'KeyH' });
    await waitFor(() => switcher.historyOpen());
    expect(switcher.backupOpen()).toBe(false);
    expect(byTestId('history-overlay').hasAttribute('inert')).toBe(false);
  });

  it('the archive: Enter on its focused × closes it, and does not open (and un-archive) the selected page', async () => {
    const folder = chrome._addBookmark({ parentId: '2', title: 'Tabs Archive' });
    chrome._addBookmark({ parentId: folder.id, title: 'Old one', url: 'https://old.example/' });
    const switcher = await boot({ tabs: defaultTabs });
    byTestId('archive-button').click();
    await waitFor(() => switcher.archiveOpen());
    byTestId('archive-close').focus();
    const event = key('Enter');
    await tick(50);
    expect(event.defaultPrevented).toBe(false); // (Chrome then clicks the button)
    expect(chrome._findBookmark(folder.id).children).toHaveLength(1);
    expect(chrome._data.tabs.some((tab) => tab.url === 'https://old.example/')).toBe(false);
  });

  it('accent colours: named in words, one Tab stop, → chooses the next', async () => {
    await boot({ tabs: defaultTabs });
    byTestId('settings-button').click();
    await waitFor(() => byTestId('settings'));
    byTestId('settings-tab-look').click();
    const swatches = allByTestId('settings-accent');
    expect(swatches.map((swatch) => swatch.getAttribute('aria-label'))).toEqual(['Sky blue', 'Teal', 'Green', 'Yellow', 'Orange', 'Red', 'Pink', 'Lavender']);
    expect(swatches.filter((swatch) => swatch.tabIndex === 0)).toHaveLength(1);
    swatches[0].focus();
    key('ArrowRight', { target: swatches[0] });
    expect(document.activeElement).toBe(swatches[1]);
    expect(swatches[1].getAttribute('aria-checked')).toBe('true');
    expect(swatches[1].tabIndex).toBe(0);
  });
});
