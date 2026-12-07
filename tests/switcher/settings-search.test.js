// Settings' search box (switcher.js settingsSearch and around): what it finds (words, other words for a setting, any
// language, accents and case aside), what it marks and hides, its keys, and "Settings › …" in the command palette.
import { describe, it, expect } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import EL from '../../dictionaries/el.json';

const defaultTabs = [{ title: 'A', url: 'https://a.example/' }, { title: 'B', url: 'https://b.example/' }];
const open = async () => { byTestId('settings-button').click(); await waitFor(() => byTestId('settings')); await tick(); return byTestId('settings'); };
const box = () => byTestId('settings-search');
const search = (text) => {
  box().focus();
  box().value = text;
  box().dispatchEvent(new Event('input', { bubbles: true }));
};
// Shown: in the page and not left out by the search (nor in a hidden category).
const shown = (testid) => {
  const element = byTestId(testid);
  return !!element && !element.closest('.search-miss, [hidden]');
};
const marked = () => allByTestId('settings-search-mark').map((mark) => mark.textContent);

describe('Settings’ search box', () => {
  it('finds a setting by its name, from every category, marks the words and hides the rest', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    expect(document.activeElement).not.toBe(box());
    search('theme');
    expect(shown('settings-theme-label')).toBe(true);
    expect(shown('settings-all-windows-label')).toBe(false);
    expect(shown('settings-panel-look')).toBe(true);
    expect(shown('settings-panel-search')).toBe(false);
    expect(marked().map((text) => text.toLowerCase())).toContain('theme');
    expect(byTestId('settings-search-empty').hidden).toBe(true);
    search('');
    expect(marked()).toEqual([]);
    expect(byTestId('settings').querySelectorAll('.search-miss')).toHaveLength(0);
    expect(shown('settings-theme-label')).toBe(true);
    expect(shown('settings-panel-search')).toBe(false); // (the category chosen only)
  });

  it('finds it by other words for it too: "dark" the theme, "hotkey" the shortcuts, "weather" and "location" the weather', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    search('dark');
    expect(shown('settings-theme-label')).toBe(true);
    expect(shown('settings-lite-label')).toBe(false);
    search('hotkey');
    expect(shown('settings-panel-keys')).toBe(true);
    expect(shown('settings-panel-look')).toBe(false);
    for (const word of ['weather', 'location']) {
      search(word);
      expect(shown('settings-weather'), word).toBe(true);
      expect(shown('settings-theme-label'), word).toBe(false);
    }
  });

  it('in Greek, without accents or in capitals, and in English too', async () => {
    await boot({ tabs: defaultTabs, preferences: { lang: 'el' } });
    await open();
    expect(EL.settingsTheme).toBe('Θέμα');
    for (const word of ['θεμα', 'ΘΕΜΑ', 'σκουρο', 'dark']) {
      search(word);
      expect(shown('settings-theme-label'), word).toBe(true);
      expect(shown('settings-all-windows-label'), word).toBe(false);
    }
    search('θεμα');
    expect(marked()).toContain('Θέμα');
  });

  it('nothing found: says so, with a button that empties the box', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    search('zzqqxx');
    expect(byTestId('settings-search-empty').hidden).toBe(false);
    expect(byTestId('settings-search-none').textContent).toBe(translate('settingsSearchNone', { query: 'zzqqxx' }));
    expect(byTestId('settings-search-none').textContent).toBe('No settings match “zzqqxx”');
    byTestId('settings-search-clear').click();
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
    expect(byTestId('settings-search-empty').hidden).toBe(true);
  });

  it('/ and Ctrl+F go to the box; Esc empties it, then closes Settings', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    byTestId('settings-close').focus();
    key('/');
    expect(document.activeElement).toBe(box());
    byTestId('settings-close').focus();
    key('f', { ctrlKey: true });
    expect(document.activeElement).toBe(box());
    search('theme');
    key('Escape');
    expect(box().value).toBe('');
    expect(byTestId('settings')).not.toBe(null);
    key('Escape');
    await waitFor(() => !byTestId('settings'));
  });

  it('↓ from the box goes through what is found, ↑ from the first back to the box', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    search('dark');
    key('ArrowDown');
    const first = document.activeElement;
    expect(first).not.toBe(box());
    expect(first.closest('.search-miss, [hidden]')).toBe(null);
    expect(byTestId('settings-theme-label').closest('.settings-field, label').contains(first) || first.closest('[data-testid="settings-panel-look"]')).toBeTruthy();
    key('ArrowUp');
    expect(document.activeElement).toBe(box());
  });

  it('a choice found is one stop too: ↓ goes on from it, it doesn’t open', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    search('colour');
    key('ArrowDown');
    const first = document.activeElement;
    expect(first.dataset.testid).toMatch(/^select-/); // (a choice)
    key('ArrowDown');
    expect(first.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(first);
    expect(document.activeElement).not.toBe(box());
  });

  it('a category chosen empties the box', async () => {
    await boot({ tabs: defaultTabs });
    await open();
    search('theme');
    byTestId('settings-tab-search').click();
    expect(box().value).toBe('');
    expect(shown('settings-panel-search')).toBe(true);
    expect(shown('settings-panel-look')).toBe(false);
  });
});

describe('Settings in the command palette', () => {
  it('two letters typed offer “Settings › Theme”, which opens Settings on it, flashing', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.openPalette({ from: 'switcher', text: 'theme' });
    const id = 'setting:settings-theme-label';
    await waitFor(() => switcher.state.palette && switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id === id), { timeout: 3000 });
    const row = allByTestId('palette-row-action').find((element) => element.dataset.action === id);
    expect(byTestId('dropdown-title', row).textContent).toBe(translate('paletteSettingTitle', { name: translate('settingsTheme') }));
    switcher.state.palette.highlighted = switcher.state.palette.items.findIndex((item) => item.kind === 'action' && item.action.id === id);
    switcher.paletteHighlight();
    key('Enter');
    await waitFor(() => byTestId('settings'));
    await waitFor(() => byTestId('settings-theme-label').closest('.settings-flash'));
    expect(shown('settings-panel-look')).toBe(true);
  });

  it('by another word for it (“dark”), and not with one letter typed', async () => {
    const switcher = await boot({ tabs: defaultTabs });
    switcher.openPalette({ from: 'switcher', text: 'dark' });
    await waitFor(() => switcher.state.palette && switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id === 'setting:settings-theme-label'), { timeout: 3000 });
    const input = byTestId('palette-input');
    input.value = 't';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(60);
    expect(switcher.state.palette.items.some((item) => item.kind === 'action' && item.action.id.startsWith('setting:'))).toBe(false);
  });
});
