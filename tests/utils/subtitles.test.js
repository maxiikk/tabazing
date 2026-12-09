import { describe, it, expect } from 'vitest';
import {
  subtitleFormat, clockTime, formatClock, cleanCueText, parseVtt, parseSrt, parseTtml, parseSubtitles, mergeCues, shiftCues, toSrt, toVtt,
  convertSubtitles, joinVttParts,
} from '../../utils/subtitles.js';

const VTT = `WEBVTT
Kind: captions

STYLE
::cue { color: yellow }

NOTE a comment --> with an arrow

intro
00:00:01.000 --> 00:00:02.500 align:start position:10%
<v Anna>Hello <i>there</i></v>

00:02.500 --> 00:04.000
<c.yellow>Second</c> &amp; <b>bold</b>
`;

const SRT = `1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n<font color="#ff0">Two</font>\r\nlines\r\n`;

const TTML = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000" ttp:frameRate="25">
  <head><styling><style xml:id="it" tts:fontStyle="italic"/></styling></head>
  <body><div>
    <p begin="10000000t" end="25000000t">First<br/>line two</p>
    <p begin="00:00:03:00" dur="1s"><span tts:fontWeight="bold">Bold</span> and <span style="it">slanted</span></p>
    <p begin="5s" end="6.5s">Tom &amp; Jerry</p>
  </div></body>
</tt>`;

describe('subtitle formats', () => {
  it('tells them apart', () => {
    expect(subtitleFormat(VTT)).toBe('vtt');
    expect(subtitleFormat(SRT)).toBe('srt');
    expect(subtitleFormat(TTML)).toBe('ttml');
    expect(subtitleFormat('<html></html>')).toBe('');
  });

  it('reads and writes clock times', () => {
    expect(clockTime('01:02:03.456')).toBeCloseTo(3723.456);
    expect(clockTime('02:03.5')).toBeCloseTo(123.5);
    expect(clockTime('00:00:01,2')).toBeCloseTo(1.2);
    expect(clockTime('nope')).toBeNaN();
    expect(formatClock(3723.456)).toBe('01:02:03.456');
    expect(formatClock(1.2, ',')).toBe('00:00:01,200');
    expect(formatClock(-1)).toBe('00:00:00.000');
  });
});

describe('reading', () => {
  it('reads WebVTT, skipping notes and styles', () => {
    const { cues, map } = parseVtt(VTT);
    expect(map).toBeNull();
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ start: 1, end: 2.5, settings: 'align:start position:10%' });
    expect(cues[1]).toMatchObject({ start: 2.5, end: 4 });
  });

  it('reads SubRip with Windows line ends', () => {
    const cues = parseSrt(SRT);
    expect(cues).toHaveLength(2);
    expect(cues[1]).toMatchObject({ start: 3, end: 4, text: '<font color="#ff0">Two</font>\nlines' });
  });

  it('reads TTML: ticks, frames, durations, line breaks and styled spans', () => {
    const cues = parseTtml(TTML);
    expect(cues.map((cue) => [cue.start, cue.end])).toEqual([[1, 2.5], [3, 4], [5, 6.5]]);
    expect(cues[0].text).toBe('First\nline two');
    expect(cues[1].text).toBe('<b>Bold</b> and <i>slanted</i>');
    expect(parseSubtitles(TTML).cues[2].text).toBe('Tom & Jerry');
  });

  it('keeps <i>, <b>, <u> or strips all styling', () => {
    expect(cleanCueText('<v Anna>Hello <i>there</i></v>')).toBe('Hello <i>there</i>');
    expect(cleanCueText('<c.yellow>Hi</c> <00:00:01.000><B>you</B>')).toBe('Hi <b>you</b>');
    expect(cleanCueText('<i>Hello</i> <font color="red">red</font>', { keepStyling: false })).toBe('Hello red');
    expect(cleanCueText('a &lt;b&gt; &amp; c')).toBe('a <b> & c');
  });
});

describe('tidying up', () => {
  it('merges repeated cues that overlap or follow on, and cues on the same moments', () => {
    const merged = mergeCues([
      { start: 2, end: 3, text: 'Same' },
      { start: 0, end: 1, text: 'A' },
      { start: 2.9, end: 4, text: 'Same' },
      { start: 4.02, end: 5, text: 'Same' },
      { start: 0, end: 1, text: 'B' },
      { start: 0, end: 1, text: 'A' },
      { start: 7, end: 8, text: 'Same' },
    ]);
    expect(merged).toEqual([
      { start: 0, end: 1, text: 'A\nB' },
      { start: 2, end: 5, text: 'Same' },
      { start: 7, end: 8, text: 'Same' },
    ]);
  });

  it('keeps overlapping cues that say different things', () => {
    expect(mergeCues([{ start: 0, end: 2, text: 'One' }, { start: 1, end: 3, text: 'Two' }])).toHaveLength(2);
  });

  it('shifts cues, letting go of those before the start', () => {
    const cues = [{ start: 0.2, end: 0.4, text: 'gone' }, { start: 0.4, end: 1, text: 'cut' }, { start: 2, end: 3, text: 'kept' }];
    expect(shiftCues(cues, -500)).toEqual([{ start: 0, end: 0.5, text: 'cut' }, { start: 1.5, end: 2.5, text: 'kept' }]);
    expect(shiftCues(cues, 1000)[0]).toEqual({ start: 1.2, end: 1.4, text: 'gone' });
  });
});

describe('writing and converting', () => {
  it('writes SubRip and WebVTT', () => {
    const cues = [{ start: 1, end: 2.5, text: '<i>Hi</i> & bye', settings: 'line:0' }];
    expect(toSrt(cues)).toBe('1\n00:00:01,000 --> 00:00:02,500\n<i>Hi</i> & bye\n');
    expect(toVtt(cues)).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<i>Hi</i> &amp; bye\n');
    expect(toVtt(cues, { keepSettings: true })).toContain('00:00:02.500 line:0\n');
  });

  it('converts WebVTT to SRT, SRT to WebVTT and TTML to both', () => {
    expect(convertSubtitles(VTT, { to: 'srt' })).toBe('1\n00:00:01,000 --> 00:00:02,500\nHello <i>there</i>\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond & <b>bold</b>\n');
    expect(convertSubtitles(VTT, { to: 'srt', keepStyling: false })).toContain('Hello there\n');
    const vtt = convertSubtitles(SRT, { to: 'vtt' });
    expect(vtt.startsWith('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<i>Hello</i>\n')).toBe(true);
    expect(vtt).toContain('Two\nlines');
    expect(convertSubtitles(TTML, { to: 'srt', shift: 250 })).toContain('00:00:01,250 --> 00:00:02,750\nFirst\nline two');
    expect(convertSubtitles(TTML, { to: 'vtt' })).toContain('Tom &amp; Jerry');
    expect(() => convertSubtitles('hello')).toThrow('not subtitles');
  });
});

describe('segmented WebVTT', () => {
  it('places each part by its X-TIMESTAMP-MAP and drops the repeats across parts', () => {
    const part = (mpegts, local, body) => `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${mpegts},LOCAL:${local}\n\n${body}`;
    const joined = joinVttParts([
      part(900000, '00:00:00.000', '00:00:00.500 --> 00:00:01.000\nOne\n\n00:00:05.500 --> 00:00:06.500\nAcross\n'),
      part(900000, '00:00:00.000', '00:00:05.500 --> 00:00:06.500\nAcross\n\n00:00:07.000 --> 00:00:08.000\nTwo\n'),
      part(1440000, '00:00:00.000', '00:00:03.000 --> 00:00:04.000\nThree\n'), // (its cues start from its own 0: 16 s - 10 s = 6 s on)
    ]);
    expect(joined).toBe('WEBVTT\n\n00:00:00.500 --> 00:00:01.000\nOne\n\n00:00:05.500 --> 00:00:06.500\nAcross\n\n00:00:07.000 --> 00:00:08.000\nTwo\n\n00:00:09.000 --> 00:00:10.000\nThree\n');
  });

  it('places the parts against a given video start, and across the 33-bit clock wrap', () => {
    const near = 2 ** 33 - 90000;
    const joined = joinVttParts([
      `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${near},LOCAL:00:00:00.000\n\n00:00:00.000 --> 00:00:00.500\nBefore\n`,
      'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:90000,LOCAL:00:00:00.000\n\n00:00:00.000 --> 00:00:00.500\nAfter\n',
    ], { base: near / 90000 });
    expect(joined).toContain('00:00:00.000 --> 00:00:00.500\nBefore');
    expect(joined).toContain('00:00:02.000 --> 00:00:02.500\nAfter');
  });
});
