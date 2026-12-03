// The weather in the header: the button (a quiet cloud until a place is chosen, then the sky and the temperature there),
// its card (the forecast now, by the hour and by the day, each list one Tab stop walked with the arrow keys; the units),
// the search for a place (↑ ↓ through what is found, each one's weather looked at first, Enter chooses; Esc clears, then
// goes back) and Settings -> Look -> Weather. The background's answers are stand-ins: what the switcher asks it for.
import { describe, it, expect } from 'vitest';
import { waitFor, tick, key } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId } from '../helpers/quiet-boot.js';
import { MESSAGE } from '../../utils/constants.js';
import { translate } from '../../utils/translations.js';

const ATHENS = { name: 'Athens', region: 'Attica', country: 'Greece', countryCode: 'GR', latitude: 37.9838, longitude: 23.7278, timezone: 'Europe/Athens' };
const PARIS = { name: 'Paris', region: 'Île-de-France', country: 'France', countryCode: 'FR', latitude: 48.8534, longitude: 2.3488, timezone: 'Europe/Paris' };
const PARIS_TEXAS = { name: 'Paris', region: 'Texas', country: 'United States', countryCode: 'US', latitude: 33.6609, longitude: -95.5555, timezone: 'America/Chicago' };
const forecastOf = (temperature) => ({
  timezone: 'Europe/Athens', fetched: Date.now(),
  current: { time: '2026-05-01T12:00', temperature, feelsLike: temperature - 1, humidity: 40, code: 1, isDay: true, wind: 12, windDirection: 90 },
  hours: ['12', '13', '14'].map((hour, i) => ({ time: `2026-05-01T${hour}:00`, temperature: temperature + i, code: 2, isDay: true, rain: i * 20 })),
  days: ['2026-05-01', '2026-05-02', '2026-05-03'].map((date, i) => ({ date, code: 3, high: temperature + 4 - i, low: temperature - 6 - i, rain: 30, sunrise: date + 'T06:30', sunset: date + 'T20:10', uv: 6 })),
});
const TEMPERATURE_AT = (place) => (place.name === 'Athens' ? 21 : place.region === 'Texas' ? 30 : 14);
const lookups = (what) => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message && message.type === MESSAGE.LOOKUP && message.what === what);

// The switcher, with the background answering the weather's questions (anything else as before).
async function bootWeather(preferences = {}, { kept } = {}) {
  return boot({
    preferences: { weatherUnits: 'metric', ...preferences },
    beforeImport: async () => {
      if (kept) await chrome.storage.local.set({ weather: kept });
      const before = chrome.runtime.sendMessage.getMockImplementation();
      chrome.runtime.sendMessage.mockImplementation(async (message, ...rest) => {
        if (message && message.type === MESSAGE.LOOKUP && message.what === 'forecast') return { ok: true, answer: forecastOf(TEMPERATURE_AT(message.place)) };
        if (message && message.type === MESSAGE.LOOKUP && message.what === 'places') return { ok: true, answer: /^par/i.test(message.query) ? [PARIS, PARIS_TEXAS] : [] };
        return before ? before(message, ...rest) : undefined;
      });
    },
  });
}
const weatherButton = () => byTestId('weather-button');
async function openCard() {
  weatherButton().click();
  return waitFor(() => byTestId('weather-popover'));
}
function typeIn(input, text) {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const stored = async () => (await chrome.storage.local.get('prefs')).prefs || {};

describe('the button', () => {
  it('no place chosen: a quiet cloud that opens the search, and nothing is fetched', async () => {
    await bootWeather();
    expect(weatherButton().hidden).toBe(false);
    expect(weatherButton().classList.contains('unset')).toBe(true);
    expect(weatherButton().getAttribute('aria-label')).toBe(translate('weatherChoosePlace'));
    expect(byTestId('weather-button-temperature').textContent).toBe('');
    expect(lookups('forecast')).toHaveLength(0);
    await openCard();
    expect(weatherButton().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(byTestId('weather-search-input'));
    expect(byTestId('weather-back').hidden).toBe(true); // (nothing to go back to)
  });

  it('a place chosen: the sky and the temperature there, said in its label', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent === '21°');
    expect(weatherButton().classList.contains('unset')).toBe(false);
    expect(weatherButton().getAttribute('aria-label')).toBe(translate('weatherButtonNow', { place: 'Athens', temperature: '21°', condition: translate('weatherCondition', { condition: 'mainlyClear' }) }));
    expect(byTestId('weather-button-icon').getAttribute('src')).toMatch(/weather-icons\/(still\/)?partly-cloudy-day\.svg$/);
    expect(lookups('forecast')[0]).toMatchObject({ place: ATHENS, units: 'metric', keep: true });
  });

  it('the forecast kept, fresh: drawn at once, not fetched again', async () => {
    await bootWeather({ weatherPlace: ATHENS }, { kept: { place: ATHENS, units: 'metric', t: Date.now() - 60e3, forecast: forecastOf(17) } });
    expect(byTestId('weather-button-temperature').textContent).toBe('17°');
    expect(lookups('forecast')).toHaveLength(0);
  });

  it('turned off: hidden, and nothing is fetched', async () => {
    await bootWeather({ weatherPlace: ATHENS, showWeather: false });
    expect(weatherButton().hidden).toBe(true);
    expect(lookups('forecast')).toHaveLength(0);
  });
});

describe('the card', () => {
  it('the forecast: now, its details, 3 hours, 3 days, where it comes from; the place’s name as its title', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    const card = byTestId('weather-popover');
    expect(card.getAttribute('role')).toBe('dialog');
    expect(byTestId('weather-heading', card).textContent).toBe('Athens');
    expect(byTestId('weather-where', card).textContent).toBe('Attica, Greece');
    expect(byTestId('weather-temperature', card).textContent).toBe('21°');
    expect(byTestId('weather-now-line-0', card).textContent).toBe(translate('weatherFeelsLike', { temperature: '20°' }));
    expect(['humidity', 'wind', 'rain', 'uv', 'sunrise', 'sunset'].every((id) => byTestId('weather-detail-' + id, card))).toBe(true);
    expect(allByTestId('weather-hour', card)).toHaveLength(3);
    expect(allByTestId('weather-day', card)).toHaveLength(3);
    expect(byTestId('weather-hour-time', allByTestId('weather-hour', card)[0]).textContent).toBe(translate('weatherNow'));
    expect(byTestId('weather-day-name', allByTestId('weather-day', card)[0]).textContent).toBe(translate('weatherToday'));
    expect(document.activeElement).toBe(byTestId('weather-change', card));
  });

  it('the hours are one Tab stop walked with ← → (Home, End); the days with ↑ ↓', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    const hours = allByTestId('weather-hour');
    expect(hours.map((hour) => hour.tabIndex)).toEqual([0, -1, -1]);
    hours[0].focus();
    key('ArrowRight');
    expect(document.activeElement).toBe(hours[1]);
    expect(hours.map((hour) => hour.tabIndex)).toEqual([-1, 0, -1]);
    key('End');
    expect(document.activeElement).toBe(hours[2]);
    key('Home');
    expect(document.activeElement).toBe(hours[0]);
    const days = allByTestId('weather-day');
    days[0].focus();
    key('ArrowDown');
    key('ArrowDown');
    expect(document.activeElement).toBe(days[2]);
    key('ArrowUp');
    expect(document.activeElement).toBe(days[1]);
    expect(byTestId('weather-popover')).toBeTruthy(); // (the switcher's own keys stay out of it)
  });

  it('the units: °F asks for it in imperial, kept in Settings', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    expect(byTestId('weather-units-metric').getAttribute('aria-pressed')).toBe('true');
    byTestId('weather-units-imperial').click();
    await waitFor(() => lookups('forecast').some((message) => message.units === 'imperial'));
    await waitFor(() => byTestId('weather-units-imperial').getAttribute('aria-pressed') === 'true');
    expect((await stored()).weatherUnits).toBe('imperial');
  });

  it('Esc closes it, the focus back on the button; a second press of the button closes it too', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    key('Escape');
    expect(byTestId('weather-popover')).toBeNull();
    expect(document.activeElement).toBe(weatherButton());
    expect(weatherButton().getAttribute('aria-expanded')).toBe('false');
    await openCard();
    weatherButton().click();
    expect(byTestId('weather-popover')).toBeNull();
  });
});

describe('the search', () => {
  it('finds places as they are typed, ↑ ↓ through them, each one’s weather looked at; Enter chooses it', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    byTestId('weather-change').click();
    const input = byTestId('weather-search-input');
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('role')).toBe('combobox');
    typeIn(input, 'Par');
    await waitFor(() => allByTestId('weather-place').length === 2, { timeout: 3000 });
    const places = allByTestId('weather-place');
    expect(places.map((place) => byTestId('weather-place-where', place).textContent)).toEqual(['Île-de-France, France', 'Texas, United States']);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(places[0].id);
    expect(byTestId('weather-search-status').textContent).toBe(translate('weatherPlacesFound', { count: 2 }));
    key('ArrowDown', { target: input });
    expect(input.getAttribute('aria-activedescendant')).toBe(places[1].id);
    expect(places[1].getAttribute('aria-selected')).toBe('true');
    await waitFor(() => byTestId('weather-preview-temperature') && byTestId('weather-preview-temperature').textContent === '30°');
    expect(byTestId('weather-preview-place').textContent).toBe('Paris, Texas, United States');
    key('ArrowDown', { target: input }); // (round to the first)
    expect(input.getAttribute('aria-activedescendant')).toBe(places[0].id);
    key('ArrowUp', { target: input });
    key('Enter', { target: input });
    await waitFor(async () => (await stored()).weatherPlace && (await stored()).weatherPlace.region === 'Texas');
    await waitFor(() => byTestId('weather-heading').textContent === 'Paris' && byTestId('weather-temperature'));
    expect(byTestId('weather-where').textContent).toBe('Texas, United States');
    await waitFor(() => byTestId('weather-button-temperature').textContent === '30°');
  });

  it('nothing found says so; Esc clears the text, then goes back to the forecast, then closes the card', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    byTestId('weather-change').click();
    const input = byTestId('weather-search-input');
    typeIn(input, 'Qwxzzy');
    key('Enter', { target: input }); // (faster than the search: now)
    await waitFor(() => byTestId('weather-search-status').textContent === translate('weatherNoPlaces', { query: 'Qwxzzy' }));
    expect(byTestId('weather-places').hidden).toBe(true);
    key('Escape', { target: input });
    expect(input.value).toBe('');
    expect(byTestId('weather-popover')).toBeTruthy();
    key('Escape', { target: input });
    expect(byTestId('weather-search-input')).toBeNull();
    expect(byTestId('weather-heading').textContent).toBe('Athens');
    key('Escape');
    expect(byTestId('weather-popover')).toBeNull();
  });

  it('the back button goes back to the forecast; a place not found again keeps the one chosen', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    await waitFor(() => byTestId('weather-button-temperature').textContent);
    await openCard();
    byTestId('weather-change').click();
    expect(byTestId('weather-back').hidden).toBe(false);
    byTestId('weather-back').click();
    expect(byTestId('weather-heading').textContent).toBe('Athens');
    expect((await stored()).weatherPlace).toMatchObject({ name: 'Athens' });
  });
});

describe('Settings -> Look -> Weather', () => {
  async function openSettings() {
    byTestId('settings-button').click();
    await waitFor(() => byTestId('settings'));
    await tick();
    return byTestId('settings');
  }

  it('shows the place, the units and the switch; turning it off hides the button', async () => {
    await bootWeather({ weatherPlace: ATHENS });
    const settings = await openSettings();
    expect(byTestId('settings-weather-place-name', settings).textContent).toBe('Athens, Attica, Greece');
    expect(byTestId('settings-weather-units', settings).value).toBe('metric');
    const units = byTestId('settings-weather-units', settings);
    units.value = 'imperial';
    units.dispatchEvent(new Event('change'));
    await waitFor(async () => (await stored()).weatherUnits === 'imperial');
    const show = byTestId('settings-show-weather', settings);
    expect(show.checked).toBe(true);
    show.click();
    await waitFor(() => weatherButton().hidden);
    expect(byTestId('settings-weather-choose', settings).disabled).toBe(true);
    expect((await stored()).showWeather).toBe(false);
  });

  it('“Choose a place” closes Settings and opens the search', async () => {
    await bootWeather();
    const settings = await openSettings();
    byTestId('settings-weather-choose', settings).click();
    await waitFor(() => byTestId('weather-search-input'));
    expect(byTestId('settings')).toBeNull();
    expect(document.activeElement).toBe(byTestId('weather-search-input'));
  });
});
