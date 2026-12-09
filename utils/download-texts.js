// What the download manager says, shared by its page (download-list.js) and the switcher (utils/download-indicator.js):
// a download's status line, a gallery crawl's, and the names of its settings and their choices.
import { translate } from './translations.js';
import { uiLang } from './i18n.js';
import { formatBytes, formatDuration } from './media-files.js';
import { secondsLeft, reasonOf } from './download-manager.js';

/** Bytes as people read them ("3.2 MB"; "3.2 MB/s" `perSecond`), in `lang`. */
export const formatSize = (count, lang, perSecond = false) => formatBytes(count, lang, perSecond);

/**
 * What a Download gallery… crawl (utils/gallery-crawl.js) has done so far, as one line: the pages read and the files found
 * (a pattern: the addresses checked or listed), then once it ended why. `found`: how many files (a job listed without them).
 */
export function galleryProgressText(job) {
  const count = Number.isFinite(job.found) ? job.found : (job.items || []).length;
  const done = job.mode === 'pattern'
    ? (job.options && job.options.check ? translate('galleryChecked', { checked: job.checked || 0, total: job.total || 0, count }) : translate('galleryListed', { count }))
    : translate('galleryProgress', { pages: job.pages || 0, count, errors: job.errors || 0 });
  return job.status === 'running' ? done : `${done} · ${translate('galleryStatus', { status: job.status === 'done' ? job.reason || 'end' : job.status })}`;
}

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
  downloadToastEvents: 'downloadSettingToastEvents', downloadToastScope: 'downloadSettingToastScope', downloadAutoResume: 'downloadSettingAutoResume',
  downloadRetryLimit: 'downloadSettingRetryLimit', downloadQueueLimit: 'downloadSettingQueueLimit', downloadWindow: 'downloadSettingWindow',
  downloadWindowFrom: 'downloadSettingWindowFrom', downloadWindowTo: 'downloadSettingWindowTo', downloadTurbo: 'downloadSettingTurbo',
  downloadTurboConnections: 'downloadSettingTurboConnections', downloadTurboMinSize: 'downloadSettingTurboMinSize', downloadSpeedLimit: 'downloadSettingSpeedLimit',
  downloadFolders: 'downloadSettingFolders', downloadAfter: 'downloadSettingAfter', downloadQueueDone: 'downloadSettingQueueDone',
  downloadAudioLanguage: 'downloadSettingAudioLanguage', downloadSubtitleLanguages: 'downloadSettingSubtitleLanguages', downloadMaxHeight: 'downloadSettingMaxHeight',
  downloadRecordStart: 'downloadSettingRecordStart', downloadRecordMinutes: 'downloadSettingRecordMinutes', downloadRecordSize: 'downloadSettingRecordSize',
};
export const SETTING_NOTE_LABELS = {
  downloadPreviews: 'downloadSettingPreviewsNote', downloadAutoOpen: 'downloadSettingAutoOpenNote', downloadForgetDays: 'downloadSettingForgetNote', downloadHideBrowserBar: 'downloadSettingHideBarNote',
  downloadAutoResume: 'downloadSettingAutoResumeNote', downloadQueueLimit: 'downloadSettingQueueNote', downloadTurbo: 'downloadSettingTurboNote',
  downloadFolders: 'downloadSettingFoldersNote', downloadAfter: 'downloadSettingAfterNote', downloadMaxHeight: 'downloadSettingStreamsNote',
  downloadRecordSize: 'downloadSettingRecordNote',
};
export const SECTION_LABELS = {
  display: 'downloadSettingsDisplay', toolbar: 'downloadSettingsToolbar', notes: 'downloadSettingsNotes', finished: 'downloadSettingsFinished',
  resume: 'downloadSettingsResume', queue: 'downloadSettingsQueue', turbo: 'downloadSettingsTurbo', folders: 'downloadSettingsFolders', streams: 'downloadSettingsStreams', list: 'downloadSettingsList',
};

/** A language's name in the interface's language ("German"; "Deutsch" when it is German). */
export function languageName(code) {
  try { return new Intl.DisplayNames([uiLang()], { type: 'language' }).of(code) || code; } catch { return code; }
}

/** One choice of a setting, in words. */
export function choiceText(key, value) {
  if (key === 'downloadColumns' || key === 'downloadSort') return translate('managerField', { field: value });
  if (key === 'downloadGroup') return value === 'none' ? translate('managerChoice', { choice: 'none' }) : translate('managerField', { field: value });
  if (key === 'downloadAutoOpen') return translate('managerType', { type: value });
  if (key === 'downloadForgetDays') return translate('downloadForgetChoice', { count: value });
  if (key === 'downloadToastEvents') return translate('downloadToastEventChoice', { event: value });
  if (key === 'downloadToastScope') return translate('downloadToastScopeChoice', { scope: value });
  if (key === 'downloadRetryLimit') return translate('downloadRetryChoice', { count: value });
  if (key === 'downloadQueueLimit') return value ? translate('downloadQueueChoice', { count: value }) : translate('downloadNoLimit');
  if (key === 'downloadTurboConnections') return translate('downloadConnectionsChoice', { count: value });
  if (key === 'downloadTurboMinSize') return value ? formatSize(value * 1000 * 1000, uiLang()) : translate('downloadAnySize');
  if (key === 'downloadSpeedLimit') return value ? formatSize(value * 1000, uiLang(), true) : translate('downloadNoLimit');
  if (key === 'downloadFolders') return translate('downloadFoldersChoice', { mode: value });
  if (key === 'downloadAfter') return translate('downloadAfterChoice', { action: value });
  if (key === 'downloadQueueDone') return translate('downloadQueueDoneChoice', { action: value });
  if (key === 'downloadAudioLanguage' || key === 'downloadSubtitleLanguages') return value === '' || value === 'ui' ? translate('downloadLanguageChoice', { choice: value || 'stream' }) : languageName(value);
  if (key === 'downloadMaxHeight') return value ? `${value}p` : translate('downloadsQualityBest');
  if (key === 'downloadRecordStart') return translate('downloadRecordStartChoice', { start: value });
  if (key === 'downloadRecordMinutes') return value ? new Intl.NumberFormat(uiLang(), { style: 'unit', unit: value < 60 ? 'minute' : 'hour', unitDisplay: 'long' }).format(value < 60 ? value : value / 60) : translate('downloadUntilStopped');
  if (key === 'downloadRecordSize') return value ? formatSize(value * 1000 * 1000, uiLang()) : translate('downloadNoLimit');
  return translate('managerChoice', { choice: value }); // the view, the density, the direction
}
