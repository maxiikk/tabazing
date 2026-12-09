// Subtitles for the media downloader: WebVTT, SubRip (SRT) and TTML / DFXP read into one list of cues, and written out
// as SRT or WebVTT. Their styling is kept (italic, bold, underline: what both formats show) or stripped, cues that say the
// same thing over the same moments are made one (rolling captions, a cue repeated in each part of a segmented stream),
// cues on the very same moments are made one with both texts, and the whole can be moved earlier or later (`shift`).
// A stream's WebVTT in parts (HLS) is joined here too, each part placed on the video's time by its X-TIMESTAMP-MAP.
// Pure: no chrome.*, no DOM.

/** Which format a subtitle text is in: 'vtt', 'srt', 'ttml' or ''. */
export function subtitleFormat(text) {
  const start = String(text || '').replace(/^\uFEFF/, '').trimStart();
  if (/^WEBVTT/.test(start)) return 'vtt';
  if (/^<(\?xml|tt[\s>:]|[\w-]+:tt[\s>])/i.test(start) || /<tt[\s>:]/i.test(start.slice(0, 2000))) return 'ttml';
  if (/^\d+\s*\r?\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(start)) return 'srt';
  return '';
}

// ------------------------------------------------------------------------------------------------------------ times
/** "01:02:03.456", "02:03.456" or "01:02:03,456" in seconds (NaN when it is none). */
export function clockTime(text) {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(String(text).trim());
  if (!match) return NaN;
  return (Number(match[1]) || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + (match[4] ? Number(match[4].padEnd(3, '0')) / 1000 : 0);
}
const pad = (number, width = 2) => String(number).padStart(width, '0');
/** Seconds as "HH:MM:SS.mmm" (`separator` ',' for SRT). */
export function formatClock(seconds, separator = '.') {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  return `${pad(Math.floor(milliseconds / 3600000))}:${pad(Math.floor(milliseconds / 60000) % 60)}:${pad(Math.floor(milliseconds / 1000) % 60)}${separator}${pad(milliseconds % 1000, 3)}`;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\u2019', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };
const decodeEntities = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
  if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  return ENTITIES[name.toLowerCase()] ?? all;
});
const encodeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------------------------------------------------------------------------------------------------- styling
// A cue's text is kept as plain text with only <i>, <b> and <u> (what SRT and WebVTT both show); everything else a
// format marks (voices, classes, colours, karaoke times, ruby) is let go, its text kept.
const KEPT_TAGS = /^(i|b|u)$/;
/** Cue markup (WebVTT or SRT) reduced to <i>, <b> and <u> (`keepStyling`) or to plain text. */
export function cleanCueText(text, { keepStyling = true } = {}) {
  const out = String(text).replace(/\r/g, '').replace(/<\/?([a-z]+)(?:[.\s][^>]*)?>|<\d[^>]*>/gi, (tag, name) => {
    const lower = (name || '').toLowerCase();
    if (keepStyling && KEPT_TAGS.test(lower)) return tag.startsWith('</') ? `</${lower}>` : `<${lower}>`;
    return '';
  });
  return decodeEntities(out).split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

// ------------------------------------------------------------------------------------------------------------ reading
/** WebVTT cues: [{ start, end, text, settings }] (seconds; the text as written, its markup kept), and its X-TIMESTAMP-MAP. */
export function parseVtt(text) {
  const blocks = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const cues = [];
  let map = null;
  const header = blocks[0] || '';
  const mapping = /X-TIMESTAMP-MAP=([^\n]+)/.exec(header);
  if (mapping) {
    const mpegts = /MPEGTS:(\d+)/.exec(mapping[1]), local = /LOCAL:([\d:.]+)/.exec(mapping[1]);
    map = { mpegts: mpegts ? Number(mpegts[1]) : 0, local: local ? clockTime(local[1]) || 0 : 0 };
  }
  for (const block of blocks) {
    const lines = block.split('\n');
    const index = lines.findIndex((line) => line.includes('-->'));
    if (index < 0 || /^(NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const match = /^\s*([\d:.,]+)\s+-->\s+([\d:.,]+)(.*)$/.exec(lines[index]);
    if (!match) continue;
    const start = clockTime(match[1]), end = clockTime(match[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    cues.push({ start, end, text: lines.slice(index + 1).join('\n').trim(), settings: match[3].trim() });
  }
  return { cues, map };
}

/** SubRip cues: [{ start, end, text }]. */
export function parseSrt(text) {
  const cues = [];
  for (const block of String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const index = lines.findIndex((line) => line.includes('-->'));
    if (index < 0) continue;
    const match = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(lines[index]);
    if (!match) continue;
    const start = clockTime(match[1]), end = clockTime(match[2]);
    if (Number.isFinite(start) && Number.isFinite(end)) cues.push({ start, end, text: lines.slice(index + 1).join('\n').trim(), settings: '' });
  }
  return cues;
}

const attributesOf = (text) => {
  const attributes = {};
  for (const match of String(text).matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attributes[match[1].replace(/^.*:/, '')] = match[3] ?? match[4];
  return attributes;
};
/** A TTML time expression in seconds: "00:00:01.5", "00:00:01:12" (frames), "1.5s", "1500ms", "2m", "90000t" (ticks). */
function ttmlTime(text, rates) {
  const value = String(text || '').trim();
  const offset = /^([\d.]+)(h|m|s|ms|f|t)$/.exec(value);
  if (offset) {
    const number = Number(offset[1]);
    return { h: number * 3600, m: number * 60, s: number, ms: number / 1000, f: number / rates.frameRate, t: number / rates.tickRate }[offset[2]];
  }
  const frames = /^(\d+):(\d{2}):(\d{2}):(\d+(?:\.\d+)?)$/.exec(value);
  if (frames) return Number(frames[1]) * 3600 + Number(frames[2]) * 60 + Number(frames[3]) + Number(frames[4]) / rates.frameRate;
  return clockTime(value);
}
/** TTML or DFXP cues: [{ start, end, text }], the text with <i>, <b> and <u> for the spans styled so, line breaks kept. */
export function parseTtml(text) {
  const source = String(text || '');
  const root = attributesOf((/<(?:[\w-]+:)?tt\b([^>]*)>/.exec(source) || [])[1] || '');
  const frameRate = Number(root.frameRate) * (root.frameRateMultiplier ? ratioOf(root.frameRateMultiplier) : 1) || 30;
  const rates = { frameRate, tickRate: Number(root.tickRate) || frameRate * (Number(root.subFrameRate) || 1) || 1 };
  // (styles named in <head>: a span or paragraph may take its italic or bold from one)
  const styles = new Map();
  for (const match of source.matchAll(/<(?:[\w-]+:)?style\b([^>]*?)\/?>/g)) {
    const attributes = attributesOf(match[1]);
    if (attributes.id) styles.set(attributes.id, attributes);
  }
  const looks = (attributes) => {
    const own = { ...(styles.get(attributes.style) || {}), ...attributes };
    return { italic: own.fontStyle === 'italic', bold: own.fontWeight === 'bold', underline: /underline/.test(own.textDecoration || '') };
  };
  const cues = [];
  for (const match of source.matchAll(/<((?:[\w-]+:)?p)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const attributes = attributesOf(match[2]);
    const start = ttmlTime(attributes.begin, rates);
    const end = attributes.end !== undefined ? ttmlTime(attributes.end, rates) : start + ttmlTime(attributes.dur || '0s', rates);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const wrap = (text, look) => {
      let out = text;
      if (look.underline) out = `<u>${out}</u>`;
      if (look.bold) out = `<b>${out}</b>`;
      if (look.italic) out = `<i>${out}</i>`;
      return out;
    };
    const inner = match[3]
      .replace(/<(?:[\w-]+:)?br\s*\/?>/g, '\n')
      .replace(/<((?:[\w-]+:)?span)\b([^>]*)>([\s\S]*?)<\/\1>/g, (all, name, spanAttributes, content) => wrap(content, looks(attributesOf(spanAttributes))))
      .replace(/<(?!\/?[ibu]>)[^>]+>/g, '')
      .replace(/[ \t]*\n[ \t]*/g, '\n').replace(/[ \t]+/g, ' ');
    cues.push({ start, end, text: wrap(inner.trim(), looks(attributes)), settings: '' });
  }
  return cues;
}
// (a frame rate multiplier: "1000 1001")
function ratioOf(text) {
  const [numerator, denominator] = String(text).trim().split(/\s+/).map(Number);
  return numerator && denominator ? numerator / denominator : 1;
}

/** Any of the formats read: { cues, format }; the cues' text reduced to <i>, <b>, <u> (or plain, without `keepStyling`). */
export function parseSubtitles(text, { keepStyling = true } = {}) {
  const format = subtitleFormat(text);
  const raw = format === 'vtt' ? parseVtt(text).cues : format === 'srt' ? parseSrt(text) : format === 'ttml' ? parseTtml(text) : [];
  const cues = raw.map((cue) => ({ ...cue, text: cleanCueText(cue.text, { keepStyling }) })).filter((cue) => cue.text && cue.end > cue.start);
  return { cues, format };
}

// ------------------------------------------------------------------------------------------------------ tidying up
const SAME_MOMENT = 0.001;
/**
 * The cues in time order, those saying the same thing that overlap or follow on (within `gap` seconds) made one, those on the
 * very same moments made one with both texts (each line once).
 */
export function mergeCues(cues, { gap = 0.05 } = {}) {
  const sorted = [...cues].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const cue of sorted) {
    const same = out.findLast((earlier) => earlier.text === cue.text && cue.start <= earlier.end + gap);
    if (same) { same.end = Math.max(same.end, cue.end); continue; }
    const together = out.findLast((earlier) => Math.abs(earlier.start - cue.start) < SAME_MOMENT && Math.abs(earlier.end - cue.end) < SAME_MOMENT);
    if (together) {
      const lines = together.text.split('\n');
      for (const line of cue.text.split('\n')) if (!lines.includes(line)) lines.push(line);
      together.text = lines.join('\n');
      continue;
    }
    out.push({ ...cue });
  }
  return out;
}

/** The cues moved by `milliseconds` (later when positive); those that would end before the start are let go. */
export function shiftCues(cues, milliseconds) {
  const by = (Number(milliseconds) || 0) / 1000;
  if (!by) return cues.map((cue) => ({ ...cue }));
  return cues.filter((cue) => cue.end + by > 0).map((cue) => ({ ...cue, start: Math.max(0, cue.start + by), end: cue.end + by }));
}

// ------------------------------------------------------------------------------------------------------------ writing
/** Cues as SubRip. */
export function toSrt(cues) {
  return cues.map((cue, index) => `${index + 1}\n${formatClock(cue.start, ',')} --> ${formatClock(cue.end, ',')}\n${cue.text}\n`).join('\n');
}
/** Cues as WebVTT (their settings kept with `keepSettings`); text other than <i>, <b>, <u> made safe. */
export function toVtt(cues, { keepSettings = false } = {}) {
  const body = cues.map((cue) => {
    const text = cue.text.split(/(<\/?[ibu]>)/).map((piece, index) => (index % 2 ? piece : encodeText(piece))).join('');
    return `${formatClock(cue.start)} --> ${formatClock(cue.end)}${keepSettings && cue.settings ? ` ${cue.settings}` : ''}\n${text.replace(/\n{2,}/g, '\n')}\n`;
  });
  return `WEBVTT\n\n${body.join('\n')}`;
}

/**
 * A subtitle text (WebVTT, SRT, TTML / DFXP) as `to` ('srt' or 'vtt'): styling kept or stripped (`keepStyling`), repeated and
 * same-moment cues merged, moved by `shift` milliseconds. Throws 'not subtitles' for a text it can't read.
 */
export function convertSubtitles(text, { to = 'srt', keepStyling = true, shift = 0 } = {}) {
  const { cues, format } = parseSubtitles(text, { keepStyling });
  if (!format) throw new Error('not subtitles');
  const ready = shiftCues(mergeCues(cues), shift);
  return to === 'vtt' ? toVtt(ready, { keepSettings: keepStyling }) : toSrt(ready);
}

const MPEGTS_WRAP = 2 ** 33;
/**
 * A stream's WebVTT parts (HLS segmented subtitles) as one WebVTT: each part's cues placed on the video's time by its
 * X-TIMESTAMP-MAP (MPEGTS, in 90 kHz ticks, is the video time of its LOCAL cue time; a part without one keeps its times),
 * less `base` (the video's first time, in seconds: the file's time 0; by default the first part's MPEGTS).
 */
export function joinVttParts(parts, { base, keepStyling = true } = {}) {
  const cues = [];
  let first = null, last = 0, wraps = 0;
  for (const text of parts) {
    const { cues: partCues, map } = parseVtt(text);
    let offset = 0;
    if (map) {
      if (map.mpegts + 90000 * 60 < last) wraps++; // (the 33-bit clock went round)
      last = map.mpegts;
      const mpegts = map.mpegts + wraps * MPEGTS_WRAP;
      if (first === null) first = mpegts;
      offset = mpegts / 90000 - map.local - (base ?? first / 90000);
    }
    for (const cue of partCues) cues.push({ ...cue, start: cue.start + offset, end: cue.end + offset, text: cleanCueText(cue.text, { keepStyling }) });
  }
  return toVtt(mergeCues(cues.filter((cue) => cue.text && cue.end > 0).map((cue) => ({ ...cue, start: Math.max(0, cue.start) }))), { keepSettings: keepStyling });
}
