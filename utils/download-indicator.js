// The switcher's download indicator: a button in its header, shown only while the browser downloads something (and Settings
// -> Downloads -> "a ring in the switcher" is on), with a ring of how far they are and how many. A press opens a small card
// of the running downloads and the last finished ones (pause, resume, cancel, open, show in its folder) and a way to the
// download manager page. It reads chrome.downloads itself (in Firefox through the background: utils/api-bridge.js); the
// switcher hands it the parts of its own it draws with.
import { translate } from './translations.js';
import { IS_FIREFOX } from './browser.js';
import { describeDownload, summarize, createSpeedTracker, fractionOf, extensionOf, ACTIVE_STATES } from './download-manager.js';
import { statusLine } from './download-texts.js';

const POLL_MILLISECONDS = 1000; // how often the bytes are read again while one runs (onChanged doesn't say them)
const RECENT_LIMIT = 6; // the finished ones the card lists under the running ones

/**
 * host: { button, ring (the circle that fills), count, app (where the card goes), makeElement, svgOf, icons ({ pause, play,
 * close, goto, folder, download }), closePops, dropFrom, openManager (opens the manager page, says when it can't), toast
 * (text), enabled () -> whether the setting is on, lang () -> the language numbers are written in, ownProfile (item) -> whether
 * a download is listed (private windows' and the others' kept apart; all when not given) }.
 * Returns { refresh, toggle }.
 */
export function createDownloadIndicator(host) {
  const { button, ring, count, makeElement } = host;
  const ownProfile = host.ownProfile || (() => true); // (a private window's downloads only in one, the others' only outside)
  const speeds = createSpeedTracker();
  let active = []; // the running, paused and held-back downloads, as describeDownload makes them
  let timer = 0;
  let popover = null;
  let reading = null;

  const changed = () => { refresh(); };
  if (chrome.downloads) {
    chrome.downloads.onChanged.addListener(changed);
    chrome.downloads.onCreated.addListener(changed);
  }

  async function read() {
    if (!chrome.downloads) return;
    const items = await chrome.downloads.search({ state: 'in_progress' }).catch(() => []);
    const now = Date.now();
    active = items.filter(ownProfile).map((item) => describeDownload(item)).filter((record) => ACTIVE_STATES.includes(record.state));
    for (const record of active) speeds.sample(record.id, record.received, now);
    for (const id of speeds.ids()) if (!active.some((record) => record.id === id)) speeds.forget(id);
  }
  /** Reads the downloads again and redraws the button (and the card while open). */
  async function refresh() {
    if (!reading) reading = read().finally(() => { reading = null; });
    await reading;
    paint();
    if (popover) await drawList();
    schedule();
  }
  // Read again in a second while the button shows one running, or the card is open.
  function schedule() {
    clearTimeout(timer);
    timer = 0;
    if (popover || (host.enabled() && active.some((record) => record.state === 'running'))) timer = setTimeout(refresh, POLL_MILLISECONDS);
  }
  function paint() {
    const summary = summarize(active, { speedOf: speeds.speed });
    button.hidden = !popover && !(host.enabled() && summary.active > 0);
    button.classList.toggle('unknown', summary.fraction < 0);
    count.textContent = summary.active ? String(summary.active) : '';
    const percent = summary.fraction < 0 ? 0 : Math.round(summary.fraction * 100);
    ring.setAttribute('stroke-dasharray', `${percent} 100`);
    const label = summary.fraction < 0 ? translate('downloadIndicator', { count: summary.active }) : translate('downloadIndicatorProgress', { count: summary.active, percent });
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  // ---- the card
  function toggle() {
    if (popover) return close();
    host.closePops();
    open();
  }
  function open() {
    popover = makeElement('div', 'popover download-indicator-popover', null, 'download-indicator-popover');
    popover.id = 'download-indicator-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-labelledby', 'download-indicator-heading');
    popover.addEventListener('click', (event) => event.stopPropagation());
    popover.addEventListener('keydown', listKey);
    const head = makeElement('div', 'download-indicator-head', null, 'download-indicator-head');
    const heading = makeElement('h2', '', translate('downloadHeading'), 'download-indicator-heading');
    heading.id = 'download-indicator-heading';
    head.append(heading);
    const list = makeElement('ul', 'download-indicator-list', null, 'download-indicator-list');
    list.setAttribute('aria-labelledby', heading.id);
    const manager = makeElement('button', 'button download-indicator-manager', translate('downloadsManager'), 'download-indicator-manager');
    manager.type = 'button';
    manager.prepend(host.svgOf(host.icons.download));
    manager.addEventListener('click', () => host.openManager());
    popover.append(head, list, manager);
    const element = popover;
    const outside = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && !element.contains(target) && !button.contains(target)) close();
    };
    popover.close = () => close(false);
    popover._outside = outside;
    host.app.append(popover);
    host.dropFrom(popover, button.getBoundingClientRect(), { fit: true });
    button.setAttribute('aria-expanded', 'true');
    setTimeout(() => { if (element.isConnected) document.addEventListener('mousedown', outside, true); }, 0);
    drawList().then(() => {
      if (popover !== element) return;
      host.dropFrom(element, button.getBoundingClientRect(), { fit: true });
      (element.querySelector('.download-indicator-row button') || manager).focus({ preventScroll: true });
    });
    schedule();
  }
  function close(refocus = true) {
    if (!popover) return;
    const element = popover;
    popover = null;
    document.removeEventListener('mousedown', element._outside, true);
    element.remove();
    button.setAttribute('aria-expanded', 'false');
    paint();
    schedule();
    if (refocus && !button.hidden) button.focus({ preventScroll: true });
  }
  // ↑ ↓ move between the rows' first buttons; Esc closes the card.
  function listKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return close(); }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const firsts = [...popover.querySelectorAll('.download-indicator-row')].map((row) => row.querySelector('button')).filter(Boolean);
    firsts.push(popover.querySelector('.download-indicator-manager'));
    const row = event.target.closest && event.target.closest('.download-indicator-row');
    const at = row ? firsts.indexOf(row.querySelector('button')) : firsts.indexOf(event.target);
    event.preventDefault();
    event.stopPropagation();
    firsts[(at + (event.key === 'ArrowDown' ? 1 : -1) + firsts.length) % firsts.length].focus();
  }
  async function drawList() {
    const element = popover;
    if (!element) return;
    const recent = chrome.downloads ? await chrome.downloads.search({ orderBy: ['-startTime'], limit: RECENT_LIMIT + active.length }).catch(() => []) : [];
    if (popover !== element) return;
    const ended = recent.filter(ownProfile).map((item) => describeDownload(item)).filter((record) => !ACTIVE_STATES.includes(record.state)).slice(0, RECENT_LIMIT);
    const records = [...active, ...ended];
    const list = element.querySelector('.download-indicator-list');
    const focused = document.activeElement && list.contains(document.activeElement) ? document.activeElement : null;
    const keep = focused ? { id: focused.closest('.download-indicator-row').dataset.downloadId, action: focused.dataset.action } : null;
    list.replaceChildren(...records.map(rowOf));
    if (!records.length) list.append(makeElement('li', 'download-indicator-empty', translate('managerEmpty'), 'download-indicator-empty'));
    if (keep) {
      const again = list.querySelector(`.download-indicator-row[data-download-id="${keep.id}"] button[data-action="${keep.action}"]`) || list.querySelector('.download-indicator-row button');
      if (again) again.focus({ preventScroll: true });
    }
  }
  function rowOf(record) {
    const row = makeElement('li', 'download-indicator-row', null, 'download-indicator-row');
    row.dataset.downloadId = record.id;
    row.dataset.state = record.state;
    const icon = makeElement('span', 'download-indicator-type', (extensionOf(record.name) || '').slice(0, 4).toUpperCase(), 'download-indicator-type');
    icon.dataset.type = record.type;
    icon.setAttribute('aria-hidden', 'true');
    const text = makeElement('div', 'download-indicator-text', null, 'download-indicator-text');
    const name = makeElement('span', 'download-indicator-name', record.name, 'download-indicator-name');
    name.id = 'download-indicator-name-' + record.id;
    name.title = record.name;
    const status = makeElement('span', 'download-indicator-status', statusLine(record, speeds.speed(record.id), host.lang()), 'download-indicator-status');
    text.append(name, status);
    if (ACTIVE_STATES.includes(record.state)) {
      const bar = makeElement('span', 'download-indicator-bar', null, 'download-indicator-bar');
      const fraction = fractionOf(record);
      bar.classList.toggle('unknown', fraction < 0);
      bar.style.setProperty('--progress', String(Math.max(0, fraction)));
      text.append(bar);
    }
    const actions = makeElement('span', 'download-indicator-actions', null, 'download-indicator-actions');
    for (const action of actionsOf(record)) actions.append(actionButton(record, action));
    row.append(icon, text, actions);
    return row;
  }
  // What a row offers: pause or resume and cancel while it runs; open and show in its folder once done (Firefox: only show,
  // its downloads.open wants a press in the page that calls it, and the call goes through the background there).
  function actionsOf(record) {
    if (record.state === 'running') return ['pause', 'cancel'];
    if (record.state === 'paused') return ['resume', 'cancel'];
    if (record.state === 'dangerous') return ['cancel'];
    if (record.state === 'done') return IS_FIREFOX ? ['show'] : ['open', 'show'];
    return [];
  }
  const ACTIONS = {
    pause: { icon: 'pause', label: 'downloadPause', run: (id) => chrome.downloads.pause(id) },
    resume: { icon: 'play', label: 'downloadResume', run: (id) => chrome.downloads.resume(id) },
    cancel: { icon: 'close', label: 'cancel', run: (id) => chrome.downloads.cancel(id) },
    open: { icon: 'goto', label: 'managerOpen', run: (id) => chrome.downloads.open(id) },
    show: { icon: 'folder', label: 'downloadShowFile', run: (id) => chrome.downloads.show(id) },
  };
  function actionButton(record, action) {
    const { icon, label, run } = ACTIONS[action];
    const actionElement = makeElement('button', 'download-indicator-action', null, 'download-indicator-' + action);
    actionElement.type = 'button';
    actionElement.dataset.action = action;
    actionElement.title = translate(label);
    actionElement.setAttribute('aria-label', translate(label));
    actionElement.setAttribute('aria-describedby', 'download-indicator-name-' + record.id); // (which download it acts on)
    actionElement.append(host.svgOf(host.icons[icon]));
    actionElement.addEventListener('click', async () => {
      try { await run(record.id); } catch { host.toast(translate('actionFailed')); }
      refresh();
    });
    return actionElement;
  }

  return { refresh, toggle };
}
