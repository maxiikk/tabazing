// utils/weather.js: the header's weather without the network. Which picture each sky shows (and that each one is in
// utils/vendor/weather-icons/, moving and still), the place as it is kept, the units, the UV bands, the place's clock and
// Open-Meteo's answer made into what the card draws.
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { WEATHER_ICONS, weatherIcon, cleanPlace, placeFromGeocoding, placeKey, samePlace, placeLabel, placeWhere, unitsFor, uvLevel, placeClock, parseForecast, forecastQuery } from '../../utils/weather.js';

describe('weatherIcon', () => {
  it('a WMO code’s sky, by day or by night; an unknown code: not available', () => {
    expect([0, 2, 3, 48, 53, 57, 63, 75, 81, 86, 95, 99, 42].map((code) => weatherIcon(code, false))).toEqual([
      'clear-night', 'partly-cloudy-night', 'overcast-night', 'fog-night', 'drizzle', 'sleet', 'rain', 'snow',
      'partly-cloudy-night-rain', 'partly-cloudy-night-snow', 'thunderstorms-night-rain', 'hail', 'not-available',
    ]);
    expect(weatherIcon(0)).toBe('clear-day');
  });

  it('every picture it can name is vendored, moving and still', () => {
    for (let code = 0; code < 100; code++) for (const isDay of [true, false]) expect(WEATHER_ICONS).toContain(weatherIcon(code, isDay));
    for (const name of WEATHER_ICONS) {
      expect(existsSync(resolve(process.cwd(), `utils/vendor/weather-icons/${name}.svg`)), name).toBe(true);
      expect(existsSync(resolve(process.cwd(), `utils/vendor/weather-icons/still/${name}.svg`)), name).toBe(true);
    }
  });
});

describe('places', () => {
  const PARIS = { name: ' Paris ', region: 'Île-de-France', country: 'France', countryCode: 'FR', latitude: 48.853409, longitude: 2.348800, timezone: 'Europe/Paris', population: 2138551 };

  it('cleanPlace keeps a name and real coordinates (to about 10 m), nothing else', () => {
    expect(cleanPlace(PARIS)).toEqual({ name: 'Paris', region: 'Île-de-France', country: 'France', countryCode: 'FR', latitude: 48.8534, longitude: 2.3488, timezone: 'Europe/Paris' });
    expect(cleanPlace({ ...PARIS, countryCode: 'fr' }).countryCode).toBe('');
    for (const bad of [null, 'Paris', { ...PARIS, name: '  ' }, { ...PARIS, latitude: 91 }, { ...PARIS, longitude: -181 }, { ...PARIS, latitude: '48.8' }, { ...PARIS, longitude: NaN }]) expect(cleanPlace(bad)).toBeNull();
  });

  it('placeFromGeocoding reads Open-Meteo’s fields', () => {
    expect(placeFromGeocoding({ name: 'Athens', admin1: 'Attica', country: 'Greece', country_code: 'GR', latitude: 37.98376, longitude: 23.72784, timezone: 'Europe/Athens' }))
      .toEqual({ name: 'Athens', region: 'Attica', country: 'Greece', countryCode: 'GR', latitude: 37.9838, longitude: 23.7278, timezone: 'Europe/Athens' });
    expect(placeFromGeocoding(null)).toBeNull();
  });

  it('the same place is the same spot, whatever it is called', () => {
    const paris = cleanPlace(PARIS);
    expect(placeKey(paris)).toBe('48.8534,2.3488');
    expect(samePlace(paris, { ...paris, name: 'Lutèce' })).toBe(true);
    expect(samePlace(paris, { ...paris, latitude: 48.8535 })).toBe(false);
    expect(samePlace(paris, null)).toBe(false);
  });

  it('its label and where it is say a part once', () => {
    expect(placeLabel(cleanPlace(PARIS))).toBe('Paris, Île-de-France, France');
    expect(placeWhere(cleanPlace(PARIS))).toBe('Île-de-France, France');
    const singapore = { name: 'Singapore', region: 'Singapore', country: 'Singapore' };
    expect([placeLabel(singapore), placeWhere(singapore)]).toEqual(['Singapore', '']);
    expect(placeWhere({ name: 'Monaco', region: '', country: 'Monaco' })).toBe('');
  });
});

describe('units, UV, the place’s clock', () => {
  it('units: as chosen, else °F and mph only in the United States, Liberia and Myanmar', () => {
    expect([unitsFor('metric', 'US'), unitsFor('imperial', 'GR'), unitsFor('auto', 'US'), unitsFor('auto', 'LR'), unitsFor('auto', 'GB'), unitsFor('auto', '')])
      .toEqual(['metric', 'imperial', 'imperial', 'imperial', 'metric', 'metric']);
  });

  it('the UV index’s bands, as the WHO names them', () => {
    expect([0, 2.9, 3, 5.9, 6, 7.9, 8, 10.9, 11, null].map(uvLevel)).toEqual(['low', 'low', 'moderate', 'moderate', 'high', 'high', 'veryHigh', 'veryHigh', 'extreme', null]);
  });

  it('a time at the place, read as UTC, says the place’s time whatever the computer’s zone', () => {
    expect(new Date(placeClock('2026-12-03T17:05')).toISOString()).toBe('2026-12-03T17:05:00.000Z');
    expect(new Date(placeClock('2026-12-03')).toISOString()).toBe('2026-12-03T00:00:00.000Z');
  });
});

describe('the forecast', () => {
  const ANSWER = {
    timezone: 'Europe/Athens',
    current: { time: '2026-05-01T12:00', temperature_2m: 21.4, apparent_temperature: 20.9, relative_humidity_2m: 48, weather_code: 2, wind_speed_10m: 14.2, wind_direction_10m: 315, is_day: 1 },
    hourly: {
      time: ['2026-05-01T12:00', '2026-05-01T13:00', 'bad', '2026-05-01T14:00'],
      temperature_2m: [21.4, 22, 23, null], weather_code: [2, 3, 3, 61], precipitation_probability: [0, 15, 0, 80], is_day: [1, 1, 1, 0],
    },
    daily: {
      time: ['2026-05-01', '2026-05-02'], weather_code: [2, 61], temperature_2m_max: [24, 19.5], temperature_2m_min: [13, null],
      precipitation_probability_max: [15, 90], sunrise: ['2026-05-01T06:30', '2026-05-02T06:29'], sunset: ['2026-05-01T20:10', 'nope'], uv_index_max: [6.85, 2],
    },
  };

  it('Open-Meteo’s answer as the card draws it; an hour or a day it can’t place or without a temperature is left out', () => {
    expect(parseForecast(ANSWER)).toEqual({
      timezone: 'Europe/Athens',
      current: { time: '2026-05-01T12:00', temperature: 21.4, feelsLike: 20.9, humidity: 48, code: 2, isDay: true, wind: 14.2, windDirection: 315 },
      hours: [{ time: '2026-05-01T12:00', temperature: 21.4, code: 2, isDay: true, rain: 0 }, { time: '2026-05-01T13:00', temperature: 22, code: 3, isDay: true, rain: 15 }],
      days: [{ date: '2026-05-01', code: 2, high: 24, low: 13, rain: 15, sunrise: '2026-05-01T06:30', sunset: '2026-05-01T20:10', uv: 6.85 }],
    });
  });

  it('a value it doesn’t have is null; an answer without the weather now throws', () => {
    const forecast = parseForecast({ current: { time: '2026-05-01T12:00', temperature_2m: 5, is_day: 0 } });
    expect(forecast).toMatchObject({ timezone: 'UTC', current: { temperature: 5, feelsLike: null, humidity: null, code: null, isDay: false, wind: null }, hours: [], days: [] });
    for (const bad of [null, {}, { current: { time: '2026-05-01T12:00' } }, { current: { time: 'noon', temperature_2m: 5 } }]) expect(() => parseForecast(bad)).toThrow('unexpected answer');
  });

  it('the question: the place, now, 24 hours and 7 days in the place’s time; °F and mph for imperial', () => {
    const metric = new URLSearchParams(forecastQuery({ latitude: 37.9838, longitude: 23.7278 }, 'metric'));
    expect([metric.get('latitude'), metric.get('longitude'), metric.get('timezone'), metric.get('forecast_hours'), metric.get('forecast_days'), metric.get('temperature_unit')]).toEqual(['37.9838', '23.7278', 'auto', '24', '7', null]);
    expect(metric.get('daily').split(',')).toContain('uv_index_max');
    const imperial = new URLSearchParams(forecastQuery({ latitude: 1, longitude: 2 }, 'imperial'));
    expect([imperial.get('temperature_unit'), imperial.get('wind_speed_unit')]).toEqual(['fahrenheit', 'mph']);
  });
});
