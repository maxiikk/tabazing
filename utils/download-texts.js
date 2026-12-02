// What the download manager says, shared by its page (download-list.js) and the switcher (utils/download-indicator.js):
// a download's status line, and the names of its settings and their choices.
import { translate } from './translations.js';
import { formatBytes, formatDuration } from './media-files.js';
import { secondsLeft, reasonOf } from './download-manager.js';

/** Bytes as people read them ("3.2 MB"; "3.2 MB/s" `perSecond`), in `lang`. */
export const formatSize = (count, lang, perSecond = false) => formatBytes(count, lang, perSecond);

/**
 * A download's status line: while it runs how much of how much, how fast and how long it has left; paused, held back as
 * dangerous, done (its size), its file missing, why it failed, cancelled.
 */
export function statusLine(record, speed, lang) {
  const progress = record.total
    ? translate('downloadProgress', { loaded: formatSize(record.received, lang), total: formatSize(record.total, lang) })
    : formatSize(record.received, lang);
  if (record.state === 'running') {
    const parts = [progress];
    if (speed > 0) parts.push(formatSize(speed, lang, true));
    const left = secondsLeft(record, speed);
    if (left !== null) parts.push(translate('downloadTimeLeft', { time: formatDuration(left) }));
    return parts.join(' · ');
  }
  if (record.state === 'paused') return `${translate('downloadPaused')} · ${progress}`;
  if (record.state === 'dangerous') return translate('managerDangerous');
  if (record.state === 'failed') return translate('managerReason', { reason: reasonOf(record.item) });
  if (record.state === 'done') return `${translate('managerState', { state: 'done' })} · ${formatSize(record.size, lang)}`;
  return translate('managerState', { state: record.state });
}

// Settings -> Downloads (and the page's own Settings): each setting's name, the note under some, each section's heading.
export const SETTING_LABELS = {
  downloadView: 'downloadSettingView', downloadDensity: 'downloadSettingDensity', downloadColumns: 'downloadSettingColumns', downloadSort: 'downloadSettingSort',
  downloadSortDirection: 'downloadSettingDirection', downloadGroup: 'downloadSettingGroup', downloadPreviews: 'downloadSettingPreviews', downloadBadge: 'downloadSettingBadge',
  downloadRing: 'downloadSettingRing', downloadIndicator: 'downloadSettingIndicator', downloadSound: 'downloadSettingSound', downloadToast: 'downloadSettingToast',
  downloadAutoOpen: 'downloadSettingAutoOpen', downloadForgetDays: 'downloadSettingForget', downloadConfirmDelete: 'downloadSettingConfirmDelete', downloadHideBrowserBar: 'downloadSettingHideBar',
};
export const SETTING_NOTE_LABELS = {
  downloadPreviews: 'downloadSettingPreviewsNote', downloadAutoOpen: 'downloadSettingAutoOpenNote', downloadForgetDays: 'downloadSettingForgetNote', downloadHideBrowserBar: 'downloadSettingHideBarNote',
};
export const SECTION_LABELS = { display: 'downloadSettingsDisplay', toolbar: 'downloadSettingsToolbar', finished: 'downloadSettingsFinished', list: 'downloadSettingsList' };

/** One choice of a setting, in words. */
export function choiceText(key, value) {
  if (key === 'downloadColumns' || key === 'downloadSort') return translate('managerField', { field: value });
  if (key === 'downloadGroup') return value === 'none' ? translate('managerChoice', { choice: 'none' }) : translate('managerField', { field: value });
  if (key === 'downloadAutoOpen') return translate('managerType', { type: value });
  if (key === 'downloadForgetDays') return translate('downloadForgetChoice', { count: value });
  return translate('managerChoice', { choice: value }); // the view, the density, the direction
}
