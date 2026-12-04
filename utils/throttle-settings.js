// Throttling's settings (Request rules, utils/throttling.js): the presets, what a tab's settings may be and the DevTools protocol
// commands that apply them. No browser API here, so every page can show them (the switcher's cards, the network inspector).

// Each preset's latency (ms) and speeds (kbit/s), as Chrome's developer tools have them; 'custom' the user's own.
export const THROTTLE_PRESETS = Object.freeze({
  offline: { offline: true, latency: 0, download: 0, upload: 0 },
  'slow-3g': { offline: false, latency: 2000, download: 400, upload: 400 },
  'fast-3g': { offline: false, latency: 563, download: 1440, upload: 675 },
  'slow-4g': { offline: false, latency: 150, download: 4000, upload: 1500 },
});
export const THROTTLE_PRESET_IDS = Object.freeze([...Object.keys(THROTTLE_PRESETS), 'custom']);
export const CPU_RATES = Object.freeze([1, 2, 4, 6, 20]); // how many times slower the processor runs (1: as it is)
export const LATENCY_MAX = 60_000;
export const SPEED_MAX = 1_000_000; // kbit/s

const whole = (value, max) => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(max, Math.round(Number(value)))) : 0);
/** Throttle settings as kept: { preset, offline, latency, download, upload (0: as fast as it goes), cache (off), cpu }. */
export function cleanThrottle(raw) {
  const given = raw && typeof raw === 'object' ? raw : {};
  const preset = THROTTLE_PRESET_IDS.includes(given.preset) ? given.preset : 'slow-3g';
  const values = preset === 'custom'
    ? { offline: false, latency: whole(given.latency, LATENCY_MAX), download: whole(given.download, SPEED_MAX), upload: whole(given.upload, SPEED_MAX) }
    : THROTTLE_PRESETS[preset];
  return { preset, ...values, cache: given.cache === true, cpu: CPU_RATES.includes(Number(given.cpu)) ? Number(given.cpu) : 1 };
}
const bytesPerSecond = (kilobits) => (kilobits > 0 ? Math.round(kilobits * 125) : -1); // (-1: not limited)
/** The DevTools protocol commands that throttle a tab as `settings` say: [[method, params]]. */
export function throttleCommands(settings) {
  return [
    ['Network.enable', {}],
    ['Network.emulateNetworkConditions', { offline: settings.offline, latency: settings.latency, downloadThroughput: bytesPerSecond(settings.download), uploadThroughput: bytesPerSecond(settings.upload) }],
    ['Network.setCacheDisabled', { cacheDisabled: settings.cache }],
    ['Emulation.setCPUThrottlingRate', { rate: settings.cpu }],
  ];
}

// The names the pages show for each preset, and for why a tab couldn’t be throttled (throttleTab's `reason`).
export const THROTTLE_PRESET_LABELS = { offline: 'throttleOffline', 'slow-3g': 'throttleSlow3g', 'fast-3g': 'throttleFast3g', 'slow-4g': 'throttleSlow4g', custom: 'throttleCustom' };
export const THROTTLE_PROBLEM_LABELS = { unavailable: 'throttleUnavailable', permission: 'throttlePermission', attach: 'throttleAttach', command: 'throttleCommand' };
