// The notes a download leaves on the page you are on (background.js shows them through download-toast.js): which of the
// download's moments are said (Settings -> Downloads: started, finished, failed, interrupted and waiting to resume, resumed,
// planned), for which downloads (the extension's own, or all of them), and a burst of them said together ("5 downloads
// finished") rather than one note each. Pure.

import { TOAST_EVENT_CHOICES as TOAST_EVENTS } from './download-manager.js';

export const TOAST_BURST_MILLISECONDS = 1200; // the moments that come within this of each other are said together

/** Whether this moment ({ kind, own }: `own`, a download the extension started) is said, as the settings are. */
export function wantsToast(preferences, event) {
  if (!preferences || !preferences.downloadToast || !event || !TOAST_EVENTS.includes(event.kind)) return false;
  if (!(preferences.downloadToastEvents || []).includes(event.kind)) return false;
  return preferences.downloadToastScope === 'all' || !!event.own;
}

/**
 * A burst of moments ([{ kind, id, name, tabId?, canResume?, path? }], in the order they came) as the notes to show:
 * [{ kind, count, ids, names, last }] in TOAST_EVENTS' order. A download's moment said once (its last one of a kind); one
 * that started and also ended in the burst only ends; one that was interrupted and resumed in it only resumed.
 */
export function groupToastEvents(events) {
  const latest = new Map(); // `${kind}:${id}` -> the event
  for (const event of events) if (event && TOAST_EVENTS.includes(event.kind)) latest.set(`${event.kind}:${event.id}`, event);
  const has = (kind, id) => latest.has(`${kind}:${id}`);
  const kept = [...latest.values()].filter((event) => {
    if (event.kind === 'started') return !has('finished', event.id) && !has('failed', event.id);
    if (event.kind === 'interrupted') return !has('resumed', event.id) && !has('finished', event.id) && !has('failed', event.id);
    return true;
  });
  return TOAST_EVENTS.map((kind) => {
    const list = kept.filter((event) => event.kind === kind);
    if (!list.length) return null;
    return { kind, count: list.length, ids: list.map((event) => event.id), names: list.map((event) => event.name || ''), last: list[list.length - 1] };
  }).filter(Boolean);
}
