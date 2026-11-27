// The themes (Settings -> Theme, the palette), and the settings that change how things look: animations, the numbers on the
// first cards, the media player, the window list.
import { describe, it, expect } from 'vitest';
import { boot as quietBoot } from '../helpers/quiet-boot.js';
import { byTestId, allByTestId } from '../helpers/switcher-ui.js';
import { translate } from '../../utils/translations.js';
import { THEMES, getPreferences } from '../../utils/store.js';

const tab = (title, url, more = {}) => ({ title, url, ...more });
const TABS = () => [tab('Start', 'https://start.example/'), tab('Two', 'https://two.example/'), tab('Three', 'https://three.example/')];
const html = () => document.documentElement.classList;

describe('themes', () => {
  it('each dark one has html.theme-<name> over the dark colours; paper is a light one with its own; dark and light none of their own', async () => {
    const switcher = await quietBoot({ tabs: TABS() });
    for (const theme of ['midnight', 'ocean', 'forest', 'contrast']) {
      switcher.applyTheme(theme);
      expect(html().contains('theme-' + theme), theme).toBe(true);
      expect(html().contains('light'), theme).toBe(false);
      expect([...html()].filter((name) => name.startsWith('theme-'))).toEqual(['theme-' + theme]);
    }
    switcher.applyTheme('paper');
    expect(html().contains('light')).toBe(true);
    expect(html().contains('theme-paper')).toBe(true);
    switcher.applyTheme('dark');
    expect([...html()].filter((name) => name.startsWith('theme-'))).toEqual([]);
    switcher.applyTheme('neon'); // (not one: as the system)
    expect(switcher.themePreference).toBe('system');
  });

  it('Settings offers every theme, and the palette each one not in use, which keeps it', async () => {
    const switcher = await quietBoot({ tabs: TABS(), preferences: { theme: 'ocean' } });
    expect(html().contains('theme-ocean')).toBe(true);
    await switcher.openSettings();
    expect([...byTestId('settings-theme').options].map((option) => option.value)).toEqual(THEMES);
    const ids = switcher.paletteActions().map((action) => action.id);
    expect(ids).toEqual(expect.arrayContaining(['theme-midnight', 'theme-forest', 'theme-paper', 'theme-contrast', 'theme-dark', 'theme-light', 'theme-system']));
    expect(ids).not.toContain('theme-ocean');
    const midnight = switcher.paletteActions().find((action) => action.id === 'theme-midnight');
    expect(midnight.title()).toBe(translate('paletteThemeNamed', { name: translate('settingsThemeMidnight') }));
    midnight.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await getPreferences()).theme).toBe('midnight');
    expect(html().contains('theme-midnight')).toBe(true);
  });
});

describe('the settings of how things look', () => {
  it('animations off: html.still; the numbers off: html.no-numbers (the cards keep them for Alt+1-9)', async () => {
    await quietBoot({ tabs: TABS(), preferences: { animations: false, showNumbers: false } });
    expect(html().contains('still')).toBe(true);
    expect(html().contains('no-numbers')).toBe(true);
    expect(allByTestId('card-number').length).toBeGreaterThan(0);
  });

  it('turned on and off in Settings, at once', async () => {
    const switcher = await quietBoot({ tabs: TABS() });
    expect(html().contains('still')).toBe(false);
    await switcher.openSettings();
    byTestId('settings-animations').click();
    byTestId('settings-show-numbers').click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(html().contains('still')).toBe(true);
    expect(html().contains('no-numbers')).toBe(true);
    expect(await getPreferences()).toMatchObject({ animations: false, showNumbers: false });
  });

  it('the media player and the window list stay hidden when turned off', async () => {
    const switcher = await quietBoot({ tabs: TABS(), preferences: { showPlayer: false, showWindowList: false, allWindows: true } });
    switcher.state.media = [{ tabId: switcher.state.tabs[1].id, title: 'Song', playing: true, site: 'two.example' }];
    switcher.renderPlayer();
    expect(byTestId('player').hidden).toBe(true);
    chrome._addWindow({ id: 2 });
    chrome._addTab({ windowId: 2, title: 'Elsewhere', url: 'https://elsewhere.example/' });
    await switcher.reload();
    expect(byTestId('windows').hidden).toBe(true);
  });
});
