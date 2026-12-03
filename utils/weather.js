// The weather in the switcher's header (switcher.js: the weather button and its card): the place chosen, the units, the
// forecast as Open-Meteo gives it (utils/lookups.js forecastAt) made into what the card draws, and which of Meteocons'
// pictures (Bas Milius, MIT: utils/vendor/weather-icons/, written by scripts/vendor.js) shows each sky. Nothing here
// fetches or touches storage: scripts/vendor.js reads the list of pictures from it too.

// Where the weather comes in °F and mph (the United States, Liberia, Myanmar); °C and km/h everywhere else.
export const IMPERIAL_COUNTRIES = new Set(['US', 'LR', 'MM']);
// Settings -> Look -> Weather -> Units: by the region of the browser's language, or always one of the two.
export const WEATHER_UNITS = Object.freeze(['auto', 'metric', 'imperial']);
export const WEATHER_FRESH_MILLISECONDS = 15 * 60 * 1000; // the forecast kept is read again after this long
export const HOURS_SHOWN = 24;
export const DAYS_SHOWN = 7;

// The sky a WMO weather code (Open-Meteo's weather_code) shows, by day or by night: one of Meteocons' pictures.
export function weatherIcon(code, isDay = true) {
  const time = isDay ? 'day' : 'night';
  if (code === 0) return `clear-${time}`;
  if (code === 1 || code === 2) return `partly-cloudy-${time}`;
  if (code === 3) return `overcast-${time}`;
  if (code === 45 || code === 48) return `fog-${time}`;
  if (code >= 51 && code <= 55) return 'drizzle';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'sleet';
  if (code >= 61 && code <= 65) return 'rain';
  if ((code >= 71 && code <= 75) || code === 77) return 'snow';
  if (code >= 80 && code <= 82) return `partly-cloudy-${time}-rain`;
  if (code === 85 || code === 86) return `partly-cloudy-${time}-snow`;
  if (code === 95) return `thunderstorms-${time}-rain`;
  if (code === 96 || code === 99) return 'hail';
  return 'not-available';
}
// Every picture used: the skies above, and the card's details.
export const WEATHER_ICONS = Object.freeze([
  ...['clear', 'partly-cloudy', 'overcast', 'fog', 'partly-cloudy-%-rain', 'partly-cloudy-%-snow', 'thunderstorms-%-rain']
    .flatMap((name) => ['day', 'night'].map((time) => (name.includes('%') ? name.replace('%', time) : `${name}-${time}`))),
  'drizzle', 'sleet', 'rain', 'snow', 'hail', 'not-available',
  'humidity', 'wind', 'umbrella', 'uv-index', 'sunrise', 'sunset', 'thermometer',
]);

// A place as it is kept (Settings' weatherPlace) and sent to the background: { name, region, country, countryCode,
// latitude, longitude (4 decimals: about 10 m), timezone }, or null when it isn't one.
export function cleanPlace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { latitude, longitude } = raw;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const text = (value, most) => (typeof value === 'string' ? value.trim().slice(0, most) : '');
  const name = text(raw.name, 80);
  if (!name) return null;
  const round = (degrees) => Math.round(degrees * 1e4) / 1e4;
  return {
    name, region: text(raw.region, 80), country: text(raw.country, 80),
    countryCode: typeof raw.countryCode === 'string' && /^[A-Z]{2}$/.test(raw.countryCode) ? raw.countryCode : '',
    latitude: round(latitude), longitude: round(longitude), timezone: text(raw.timezone, 64),
  };
}
// A place Open-Meteo's geocoding found, as kept.
export const placeFromGeocoding = (result) => (result ? cleanPlace({
  name: result.name, region: result.admin1, country: result.country, countryCode: result.country_code,
  latitude: result.latitude, longitude: result.longitude, timezone: result.timezone,
}) : null);
export const placeKey = (place) => `${place.latitude},${place.longitude}`;
export const samePlace = (first, second) => !!first && !!second && placeKey(first) === placeKey(second);
// "Paris, Île-de-France, France" (a part said twice once: "Singapore, Singapore" is "Singapore").
export const placeLabel = (place) => [place.name, place.region, place.country].filter((part, i, parts) => part && parts.indexOf(part) === i).join(', ');
// Where it is below its name: "Île-de-France, France".
export const placeWhere = (place) => [place.region, place.country].filter((part, i, parts) => part && part !== place.name && parts.indexOf(part) === i).join(', ');

// 'metric' or 'imperial': the setting, or (auto) by the region of the browser's language ('US', 'GR'...).
export const unitsFor = (choice, region) => (choice === 'metric' || choice === 'imperial' ? choice : IMPERIAL_COUNTRIES.has(region) ? 'imperial' : 'metric');

// The UV index's band, as the WHO names them.
export function uvLevel(index) {
  if (!Number.isFinite(index)) return null;
  if (index < 3) return 'low';
  if (index < 6) return 'moderate';
  if (index < 8) return 'high';
  if (index < 11) return 'veryHigh';
  return 'extreme';
}

// Open-Meteo gives the place's own clock without a zone ("2026-12-03T17:00"): read as if it were UTC, and written back
// with timeZone 'UTC', it says the place's time, whatever the computer's zone.
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const placeClock = (localTime) => Date.parse(LOCAL_DATE.test(localTime) ? localTime + 'T00:00Z' : localTime + 'Z');

// The forecast Open-Meteo answered (forecastQuery's), as it is kept and drawn:
//   { timezone, current: { time, temperature, feelsLike, humidity, code, isDay, wind, windDirection },
//     hours: [{ time, temperature, code, isDay, rain }] (the next 24, this one first),
//     days: [{ date, code, high, low, rain, sunrise, sunset, uv }] (7, today first) }
// A value it doesn't have is null; an answer without the weather now throws.
export function parseForecast(data) {
  const current = data && data.current;
  if (!current || !Number.isFinite(current.temperature_2m) || !LOCAL_TIME.test(current.time)) throw new Error('unexpected answer');
  const number = (value) => (Number.isFinite(value) ? value : null);
  const cell = (table, name, i) => (Array.isArray(table[name]) ? table[name][i] : undefined);
  const hourly = data.hourly && Array.isArray(data.hourly.time) ? data.hourly : { time: [] };
  const hours = hourly.time.map((time, i) => ({
    time, temperature: number(cell(hourly, 'temperature_2m', i)), code: number(cell(hourly, 'weather_code', i)),
    isDay: cell(hourly, 'is_day', i) !== 0, rain: number(cell(hourly, 'precipitation_probability', i)),
  })).filter((entry) => LOCAL_TIME.test(entry.time) && entry.temperature !== null).slice(0, HOURS_SHOWN);
  const daily = data.daily && Array.isArray(data.daily.time) ? data.daily : { time: [] };
  const clock = (value) => (typeof value === 'string' && LOCAL_TIME.test(value) ? value : null);
  const days = daily.time.map((date, i) => ({
    date, code: number(cell(daily, 'weather_code', i)), high: number(cell(daily, 'temperature_2m_max', i)), low: number(cell(daily, 'temperature_2m_min', i)),
    rain: number(cell(daily, 'precipitation_probability_max', i)), sunrise: clock(cell(daily, 'sunrise', i)), sunset: clock(cell(daily, 'sunset', i)),
    uv: number(cell(daily, 'uv_index_max', i)),
  })).filter((entry) => LOCAL_DATE.test(entry.date) && entry.high !== null && entry.low !== null).slice(0, DAYS_SHOWN);
  return {
    timezone: typeof data.timezone === 'string' ? data.timezone.slice(0, 64) : 'UTC',
    current: {
      time: current.time, temperature: current.temperature_2m, feelsLike: number(current.apparent_temperature), humidity: number(current.relative_humidity_2m),
      code: number(current.weather_code), isDay: current.is_day !== 0, wind: number(current.wind_speed_10m), windDirection: number(current.wind_direction_10m),
    },
    hours, days,
  };
}

// The forecast's question: the weather now, the next 24 hours and the next 7 days at the place, in the place's time.
export function forecastQuery(place, units) {
  const query = new URLSearchParams({
    latitude: String(place.latitude), longitude: String(place.longitude),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day',
    hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max',
    timezone: 'auto', forecast_days: String(DAYS_SHOWN), forecast_hours: String(HOURS_SHOWN),
  });
  if (units === 'imperial') { query.set('temperature_unit', 'fahrenheit'); query.set('wind_speed_unit', 'mph'); }
  return query.toString();
}
