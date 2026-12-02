// The "Time’s up" page (markup/limit.html). background.js sends a site's tabs here when its daily limit is reached, or
// while focus mode blocks it (?reason=limit|focus&site=<the rule>&url=<the page's address>). It says why and how long,
// and can let the site through: a few more minutes, the limit ignored today, or focus ended (asked first). The
// background then takes the tab back to its address.
import { MESSAGE } from './utils/constants.js';
import { localizePage, loadLang, uiLang } from './utils/i18n.js';
import { translate } from './utils/translations.js';
import { ybit } from './utils/ybit.js';
import { applyAccent } from './utils/accent.js';
import { getPreferences } from './utils/store.js';
import { formatDuration, formatClock, MORE_MINUTES, MINUTE_MILLISECONDS } from './utils/usage.js';

const parameters = new URLSearchParams(location.search);
const reason = parameters.get('reason') === 'focus' ? 'focus' : 'limit';
const site = parameters.get('site') || '';
const element = (id) => document.getElementById(id);

await loadLang();
applyAccent((await getPreferences().catch(() => ({}))).accent);
localizePage();
document.title = translate('limitPageTitle', { reason, site });
element('main').dataset.reason = reason;
element('ybit').append(ybit(reason === 'focus' ? 'happy' : 'blink', 3));
element('site').textContent = site;
element('limit-heading').textContent = translate('limitHeading', { reason });

const ask = (action) => chrome.runtime.sendMessage({ type: MESSAGE.USAGE, action, site }).catch(() => null);
const duration = (milliseconds) => formatDuration(milliseconds, uiLang());
const fill = (fraction) => element('arc').setAttribute('stroke-dasharray', Math.round(Math.min(1, Math.max(0, fraction)) * 100) + ' 100');

let countdown = 0;
function showFocus(state) {
  clearInterval(countdown);
  const { focusStart: start, focusEnd: end } = state;
  element('end-focus').hidden = !end;
  element('text').textContent = translate('focusBlockedText', { site });
  element('small').textContent = translate('focusLeftLabel');
  const tick = () => {
    const left = Math.max(0, end - Date.now());
    element('big').textContent = formatClock(left);
    fill(end > start ? 1 - left / (end - start) : 1);
    if (!left) clearInterval(countdown); // (the background lets the site through)
  };
  tick();
  if (end > Date.now()) countdown = setInterval(tick, 1000);
}
function showLimit(state) {
  const limit = state.minutes * MINUTE_MILLISECONDS;
  element('big').textContent = duration(state.spent);
  element('small').textContent = limit ? translate('limitOf', { limit: duration(limit) }) : '';
  element('text').textContent = translate('limitSpentText', { spent: duration(state.spent), site });
  fill(limit ? state.spent / limit : 1);
  const more = element('more');
  more.hidden = !state.moreLeft;
  more.textContent = translate('limitMore', { minutes: MORE_MINUTES });
  element('ignore').hidden = !state.minutes;
}
async function refresh() {
  const state = await ask('limit-state');
  if (!state || !state.ok) return;
  if (reason === 'focus') showFocus(state);
  else showLimit(state);
}

// Let the site through (the background takes the tab back), or say it can't be anymore.
async function letThrough(action, button) {
  button.disabled = true;
  const answer = await ask(action);
  if (!answer || !answer.ok) { button.disabled = false; await refresh(); }
}
element('more').addEventListener('click', (event) => letThrough('limit-more', event.currentTarget));
element('ignore').addEventListener('click', (event) => letThrough('limit-ignore', event.currentTarget));
const confirming = (open) => {
  element('confirm').hidden = !open;
  element('actions').hidden = open;
  element(open ? 'confirm-keep' : 'end-focus').focus();
};
element('end-focus').addEventListener('click', () => confirming(true));
element('confirm-keep').addEventListener('click', () => confirming(false));
element('confirm-end').addEventListener('click', (event) => letThrough('focus-end', event.currentTarget));
element('confirm').addEventListener('keydown', (event) => { if (event.key === 'Escape') confirming(false); });
element('close').addEventListener('click', async () => {
  const tab = await chrome.tabs.getCurrent().catch(() => null);
  if (tab) chrome.tabs.remove(tab.id).catch(() => {});
  else window.close();
});
await refresh();
