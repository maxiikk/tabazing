// utils/lookups.js: the only things Windowful tabs fetches. Exchange rates from open.er-api.com (kept, read again after six
// hours, the last ones when they can't be read now) and the weather from Open-Meteo (the place found, then the weather
// now there). fetch is a stand-in here: what is asked of it, and what it answers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { exchangeRates, weatherNow, weatherCondition, searchPlaces, forecastAt, keptForecast, RATES_URL } from '../../utils/lookups.js';

let answers;
beforeEach(() => {
  answers = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return { ok: next.ok !== false, status: next.status || 200, json: async () => next.body };
  }));
});
afterEach(() => vi.unstubAllGlobals());
const RATES = { result: 'success', time_last_update_unix: 1793000000, rates: { USD: 1, EUR: 0.92, GBP: 0.79, XXX: 'bad' } };

describe('exchangeRates', () => {
  it('reads today’s rates (per dollar), without cookies, and keeps them', async () => {
    answers.push({ body: RATES });
    expect(await exchangeRates(1_000)).toEqual({ rates: { USD: 1, EUR: 0.92, GBP: 0.79 }, updated: 1793000000000 });
    expect(fetch).toHaveBeenCalledWith(RATES_URL, expect.objectContaining({ credentials: 'omit' }));
    expect((await chrome.storage.local.get('rates')).rates).toMatchObject({ rates: { EUR: 0.92 }, t: 1_000 });
  });

  it('asks again only after six hours', async () => {
    answers.push({ body: RATES }, { body: { ...RATES, rates: { USD: 1, EUR: 0.95 } } });
    await exchangeRates(1_000);
    expect((await exchangeRates(1_000 + 5 * 3600e3)).rates.EUR).toBe(0.92);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await exchangeRates(1_000 + 7 * 3600e3)).rates.EUR).toBe(0.95);
  });

  it('offline: the last rates kept (stale); none kept: it fails', async () => {
    answers.push(new Error('offline'));
    await expect(exchangeRates(1_000)).rejects.toThrow('offline');
    answers.push({ body: RATES }, new Error('offline'));
    await exchangeRates(2_000);
    expect(await exchangeRates(2_000 + 7 * 3600e3)).toMatchObject({ rates: { EUR: 0.92 }, stale: true });
  });

  it('an answer that isn’t rates is refused', async () => {
    answers.push({ body: { result: 'error', 'error-type': 'quota' } });
    await expect(exchangeRates(1_000)).rejects.toThrow();
  });
});

describe('weatherNow', () => {
  const ATHENS = { results: [{ name: 'Athens', admin1: 'Attica', country: 'Greece', latitude: 37.98, longitude: 23.72 }] };
  const NOW = { current: { temperature_2m: 24.4, apparent_temperature: 25.1, relative_humidity_2m: 40, weather_code: 2, wind_speed_10m: 12.3, is_day: 1 } };

  it('finds the place, then the weather now there', async () => {
    answers.push({ body: ATHENS }, { body: NOW });
    expect(await weatherNow('Athens', 'el', 1)).toEqual({ found: true, place: 'Athens', region: 'Attica', country: 'Greece', temperature: 24.4, feelsLike: 25.1, humidity: 40, wind: 12.3, code: 2, isDay: true, units: 'metric' });
    const [geocoding, forecast] = fetch.mock.calls.map(([url]) => url);
    expect(geocoding).toBe('https://geocoding-api.open-meteo.com/v1/search?name=Athens&count=1&language=el&format=json');
    expect(forecast).toMatch(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=37\.98&longitude=23\.72&current=/);
    expect(forecast).not.toContain('fahrenheit');
  });

  it('in °F and mph where the place is in the United States; the place is sent as typed, encoded', async () => {
    answers.push({ body: { results: [{ name: 'New York', country_code: 'US', latitude: 40.7, longitude: -74 }] } }, { body: NOW });
    expect((await weatherNow('New York & co', 'en', 1)).units).toBe('imperial');
    expect(fetch.mock.calls[0][0]).toContain('name=New%20York%20%26%20co');
    expect(fetch.mock.calls[1][0]).toContain('&temperature_unit=fahrenheit&wind_speed_unit=mph');
  });

  it('no such place: found false (and no forecast is asked)', async () => {
    answers.push({ body: {} });
    expect(await weatherNow('Qwxzzy', 'en', 1)).toEqual({ found: false });
    expect(fetch).toHaveBeenCalledTimes(1); // (English, the language asked in, tried once)
  });

  it('a name not found in the language asked: in the one it is written in, then English (Θεσσαλονίκη is found in Greek)', async () => {
    answers.push({ body: {} }, { body: { results: [{ name: 'Θεσσαλονίκη', country: 'Ελλάδα', country_code: 'GR', latitude: 40.6, longitude: 22.9 }] } }, { body: NOW });
    expect(await weatherNow('Θεσσαλονίκη', 'en', 1)).toMatchObject({ found: true, place: 'Θεσσαλονίκη', units: 'metric' });
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('language'))).toEqual(['en', 'el', null]);
  });

  it('the same place again within fifteen minutes: as it was', async () => {
    answers.push({ body: ATHENS }, { body: NOW });
    await weatherNow('Paris', 'fr', 100);
    await weatherNow('paris', 'fr', 100 + 9 * 60e3);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('searchPlaces', () => {
  const result = (name, latitude, longitude, extra = {}) => ({ name, latitude, longitude, admin1: 'Region', country: 'Country', country_code: 'GR', timezone: 'Europe/Athens', ...extra });

  it('up to 8 places in the interface’s language, as utils/weather.js keeps them; the same spot once', async () => {
    answers.push({ body: { results: [result('Springfield', 39.80171, -89.64371, { country_code: 'US' }), result('Springfield', 39.80172, -89.64374), result('Broken', 'x', 0), result('Springfield', 37.21533, -93.29824)] } });
    const places = await searchPlaces('Springfield', 'de');
    expect(places.map((place) => [place.name, place.latitude, place.longitude, place.countryCode])).toEqual([['Springfield', 39.8017, -89.6437, 'US'], ['Springfield', 37.2153, -93.2982, 'GR']]);
    const url = new URL(fetch.mock.calls[0][0]);
    expect([url.origin + url.pathname, url.searchParams.get('name'), url.searchParams.get('count'), url.searchParams.get('language')]).toEqual(['https://geocoding-api.open-meteo.com/v1/search', 'Springfield', '8', 'de']);
  });

  it('none in the language asked: in the one it is written in, then English; none anywhere: []', async () => {
    answers.push({ body: {} }, { body: { results: [result('Θεσσαλονίκη', 40.64, 22.94)] } });
    expect((await searchPlaces('Θεσσαλονίκη', 'fr')).map((place) => place.name)).toEqual(['Θεσσαλονίκη']);
    answers.push({ body: {} }, { body: {} });
    expect(await searchPlaces('Qwxzzy', 'fr')).toEqual([]);
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('language'))).toEqual(['fr', 'el', 'fr', 'en']);
  });
});

describe('forecastAt / keptForecast', () => {
  let spot = 0;
  const place = () => ({ name: 'Somewhere', region: '', country: '', countryCode: '', latitude: 10 + ++spot, longitude: 20, timezone: '' }); // (a new one each test: the module keeps them)
  const ANSWER = (temperature) => ({
    timezone: 'Europe/Athens',
    current: { time: '2026-05-01T12:00', temperature_2m: temperature, apparent_temperature: temperature, relative_humidity_2m: 50, weather_code: 1, wind_speed_10m: 10, wind_direction_10m: 90, is_day: 1 },
    hourly: { time: ['2026-05-01T12:00'], temperature_2m: [temperature], weather_code: [1], precipitation_probability: [0], is_day: [1] },
    daily: { time: ['2026-05-01'], weather_code: [1], temperature_2m_max: [temperature + 3], temperature_2m_min: [temperature - 5], precipitation_probability_max: [10], sunrise: ['2026-05-01T06:30'], sunset: ['2026-05-01T20:10'], uv_index_max: [6.5] },
  });

  it('reads the forecast in the units asked, with when; the chosen place’s (keep) is kept for the next open', async () => {
    const here = place();
    answers.push({ body: ANSWER(20) });
    const forecast = await forecastAt(here, 'imperial', { keep: true }, 1_000);
    expect(forecast).toMatchObject({ fetched: 1_000, current: { temperature: 20, windDirection: 90 }, days: [{ high: 23, low: 15, uv: 6.5 }] });
    const url = new URL(fetch.mock.calls[0][0]);
    expect([url.searchParams.get('latitude'), url.searchParams.get('temperature_unit'), url.searchParams.get('wind_speed_unit'), url.searchParams.get('forecast_days')]).toEqual([String(here.latitude), 'fahrenheit', 'mph', '7']);
    expect(await keptForecast(here, 'imperial')).toMatchObject({ t: 1_000, forecast: { current: { temperature: 20 } } });
    expect(await keptForecast(here, 'metric')).toBeNull(); // (other units: not it)
    expect(await keptForecast({ ...here, latitude: here.latitude + 1 }, 'imperial')).toBeNull(); // (another place)
  });

  it('read again only once older than fifteen minutes, or when refreshed', async () => {
    const here = place();
    answers.push({ body: ANSWER(20) }, { body: ANSWER(21) }, { body: ANSWER(22) });
    await forecastAt(here, 'metric', { keep: true }, 1_000);
    expect((await forecastAt(here, 'metric', { keep: true }, 1_000 + 14 * 60e3)).current.temperature).toBe(20);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await forecastAt(here, 'metric', { keep: true, refresh: true }, 2_000)).current.temperature).toBe(21);
    expect((await forecastAt(here, 'metric', { keep: true }, 2_000 + 16 * 60e3)).current.temperature).toBe(22);
  });

  it('offline: the last one kept, stale; none kept: it fails', async () => {
    const here = place();
    answers.push(new Error('offline'));
    await expect(forecastAt(here, 'metric', { keep: true }, 1_000)).rejects.toThrow('offline');
    answers.push({ body: ANSWER(18) }, new Error('offline'));
    await forecastAt(here, 'metric', { keep: true }, 2_000);
    expect(await forecastAt(here, 'metric', { keep: true }, 2_000 + 20 * 60e3)).toMatchObject({ fetched: 2_000, stale: true, current: { temperature: 18 } });
  });

  it('the same forecast asked twice at once is fetched once; an answer without the weather now is refused', async () => {
    const here = place();
    answers.push({ body: ANSWER(20) });
    const [first, second] = await Promise.all([forecastAt(here, 'metric', {}, 1_000), forecastAt(here, 'metric', {}, 1_000)]);
    expect(first.current.temperature).toBe(20);
    expect(second.current.temperature).toBe(20);
    expect(fetch).toHaveBeenCalledTimes(1);
    answers.push({ body: { current: {} } });
    await expect(forecastAt(place(), 'metric', {}, 1_000)).rejects.toThrow('unexpected answer');
  });

  it('a kept forecast of another shape is not used', async () => {
    const here = place();
    await chrome.storage.local.set({ weather: { place: here, units: 'metric', t: 1, forecast: { current: null } } });
    expect(await keptForecast(here, 'metric')).toBeNull();
  });
});

describe('weatherCondition', () => {
  it('names the sky a WMO code means', () => {
    expect([0, 1, 2, 3, 45, 53, 56, 63, 67, 73, 77, 81, 86, 95, 99, 42].map(weatherCondition)).toEqual(['clear', 'mainlyClear', 'partlyCloudy', 'overcast', 'fog', 'drizzle', 'freezingDrizzle', 'rain', 'freezingRain', 'snow', 'snowGrains', 'showers', 'snowShowers', 'thunderstorm', 'thunderHail', 'unknown']);
  });
});
