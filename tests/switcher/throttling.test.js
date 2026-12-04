// A throttled tab in the switcher (switcher.js throttleBadge, stopThrottling, the page tools' tile): the gauge on its card
// says which preset slows it and stops it on a click; the Request rules tile says so too. Elements by data-testid only.
import { describe, it, expect } from 'vitest';
import { tick, waitFor } from '../helpers/switcher.js';
import { boot, byTestId, allByTestId, cardOf, tabByTitle, toastText } from '../helpers/quiet-boot.js';
import { translate } from '../../utils/translations.js';
import { KEY, MESSAGE } from '../../utils/constants.js';

const TABS = [{ title: 'Slow', url: 'https://shop.example/' }, { title: 'Fast', url: 'https://docs.example/' }];

async function throttledSwitcher(answer = { ok: true }) {
  const sent = [];
  const switcher = await boot({
    tabs: TABS,
    beforeImport: async () => {
      chrome.runtime.sendMessage.mockImplementation(async (message) => {
        if (message && message.type === MESSAGE.REQUEST_RULES) { sent.push(message); return answer; }
        return undefined;
      });
    },
  });
  const slow = tabByTitle(switcher, 'Slow');
  await chrome.storage.session.set({ [KEY.THROTTLING]: { [slow.id]: { preset: 'slow-3g', latency: 2000, download: 400, upload: 400 } } });
  await waitFor(() => byTestId('card-throttle', cardOf('Slow')));
  return { switcher, slow, sent };
}

describe('a throttled tab', () => {
  it('has a gauge on its card naming the preset, only that card; a click stops it and the gauge goes', async () => {
    const { slow, sent } = await throttledSwitcher();
    const badge = byTestId('card-throttle', cardOf('Slow'));
    expect(badge.title).toBe(translate('throttleCardStop', { preset: translate('throttleSlow3g') }));
    expect(byTestId('card-throttle', cardOf('Fast'))).toBeNull();
    badge.click();
    await waitFor(() => !byTestId('card-throttle', cardOf('Slow')));
    expect(sent).toEqual([{ type: MESSAGE.REQUEST_RULES, action: 'unthrottle', tabId: slow.id }]);
    expect(toastText()).toBe(translate('throttleStopped'));
  });

  it('keeps its gauge when the background can’t stop it, and says so', async () => {
    await throttledSwitcher({ ok: false });
    byTestId('card-throttle', cardOf('Slow')).click();
    await tick(5);
    expect(toastText()).toBe(translate('actionFailed'));
    expect(byTestId('card-throttle', cardOf('Slow'))).not.toBeNull();
  });

  it('loses its gauge once the background says it is no longer throttled', async () => {
    await throttledSwitcher();
    await chrome.storage.session.set({ [KEY.THROTTLING]: {} });
    await waitFor(() => allByTestId('card-throttle').length === 0);
  });
});
