// Joining clips in the Media studio (studio.js; utils/convert.js combineMedia does it) in numbers: how the clips become
// one file — copied as they are when they all share their codecs, size and frame rate, else drawn again at one size
// (letterboxed or filled) and frame rate —, how the sound of the clips and the music added are mixed, and the sound
// brought to one sample rate and number of channels as it streams.
import { qualityVideoBitrate, qualityAudioBitrate, estimateBytes } from './studio-size.js';

export const MUSIC_MODES = Object.freeze(['mix', 'replace']);
export const MERGE_SIZES = Object.freeze(['first', 'largest']);
export const MERGE_FITS = Object.freeze(['contain', 'cover']);
const even = (value) => Math.max(2, Math.round(value / 2) * 2);

/** A clip's length in seconds: from its `start` to its `end`. */
export const clipLength = (clip) => Math.max(0, clip.end - clip.start);
/** The joined clips' length. */
export const mergeDuration = (clips) => clips.reduce((sum, clip) => sum + clipLength(clip), 0);

/**
 * How clips are joined. `clips`: [{ hasVideo, hasAudio, videoCodec, videoConfig (its decoder's setup as text, when known),
 * width, height, frameRate, audioCodec, sampleRate, channels }], the first one the file open (its picture after the
 * studio's crop, turn and resize: `picture`). `options`: { kind ('video' or 'audio': what is written), picture, size
 * ('first': the first clip's picture, 'largest': the largest clip's), pictureChanges (the first clip is cropped, turned,
 * resized…), soundChanges, exact (cut exactly), mute (the clips' sound left out), music (sound added), videoCodecs and
 * audioCodecs (what the format holds) }.
 * → { video: 'copy' | 'encode' | 'none', audio: 'copy' | 'encode' | 'none', why ('' when copied, else 'edits', 'differ'
 *   or 'format'), width, height, frameRate, sampleRate, channels }
 */
export function mergePlan(clips, options) {
  const { kind = 'video', picture = null, size = 'first', pictureChanges = false, soundChanges = false, exact = false, mute = false, music = false, videoCodecs = [], audioCodecs = [] } = options;
  const pictures = clips.filter((clip) => clip.hasVideo);
  const sounds = clips.filter((clip) => clip.hasAudio);
  const plan = { video: 'none', audio: 'none', why: '', width: 0, height: 0, frameRate: 0, sampleRate: 48000, channels: 2 };
  if (kind === 'video' && pictures.length) {
    const firstPicture = clips[0].hasVideo && picture ? picture : { width: pictures[0].width, height: pictures[0].height };
    const largest = pictures.reduce((best, clip) => (clip.width * clip.height > best.width * best.height ? clip : best), firstPicture);
    const chosen = size === 'largest' ? largest : firstPicture;
    Object.assign(plan, { width: even(chosen.width), height: even(chosen.height), frameRate: Math.min(60, Math.round((pictures[0].frameRate || 30) * 100) / 100) });
    const first = pictures[0];
    const same = pictures.length === clips.length && pictures.every((clip) => clip.videoCodec === first.videoCodec && clip.width === first.width && clip.height === first.height
      && Math.abs((clip.frameRate || 30) - (first.frameRate || 30)) <= (first.frameRate || 30) * 0.02 && (clip.videoConfig || '') === (first.videoConfig || ''));
    const keepsSize = plan.width === even(first.width) && plan.height === even(first.height);
    const why = pictureChanges || exact ? 'edits' : !same || !keepsSize ? 'differ' : !videoCodecs.includes(first.videoCodec) ? 'format' : '';
    plan.video = why ? 'encode' : 'copy';
    plan.why = why;
  }
  if ((sounds.length && !mute) || music) {
    const first = sounds[0];
    if (first) Object.assign(plan, { sampleRate: first.sampleRate || 48000, channels: Math.min(2, first.channels || 2) });
    const same = !!first && sounds.length === clips.length && sounds.every((clip) => clip.audioCodec === first.audioCodec && clip.sampleRate === first.sampleRate && clip.channels === first.channels);
    const why = music || soundChanges || exact || mute ? 'edits' : !same ? 'differ' : !audioCodecs.includes(first.audioCodec) ? 'format' : '';
    plan.audio = why ? 'encode' : 'copy';
    if (!plan.why) plan.why = why;
  }
  return plan;
}

/** About how big the joined file comes out: copied clips weigh their share of their file, encoded ones what their bitrates give. */
export function mergeEstimate(clips, plan, { quality = 'high', videoCodec = 'avc', audioCodec = 'aac' } = {}) {
  const duration = mergeDuration(clips);
  if (plan.video !== 'encode' && plan.audio !== 'encode') {
    return Math.round(clips.reduce((sum, clip) => sum + (clip.size || 0) * (clip.duration > 0 ? clipLength(clip) / clip.duration : 1), 0));
  }
  const videoBitrate = plan.video === 'none' ? 0 : qualityVideoBitrate(videoCodec, plan.width, plan.height, quality);
  const audioBitrate = plan.audio === 'none' ? 0 : qualityAudioBitrate(audioCodec, plan.channels, quality);
  return estimateBytes(duration, videoBitrate, audioBitrate);
}

/**
 * The gains at `time` seconds into the joined file (of `duration`): { sound (the clips'), music }. `volumes` 0…2 (1: as
 * it is); 'replace' leaves the clips' sound out; the music fades out over its last `fadeOut` seconds.
 */
export function mixGains({ mode = 'mix', soundVolume = 1, musicVolume = 1, fadeOut = 0, duration = 0 }, time) {
  const fade = fadeOut > 0 ? Math.min(1, Math.max(0, (duration - time) / fadeOut)) : 1;
  return { sound: mode === 'replace' ? 0 : soundVolume, music: musicVolume * fade };
}

/** Where the music is `time` seconds into the joined file: looped round, or -1 once it has ended (not looped). */
export function musicPosition(time, musicDuration, loop) {
  if (!(musicDuration > 0)) return -1;
  if (time < musicDuration) return time;
  return loop ? time % musicDuration : -1;
}

/** Sound planes as `count` channels: one made of all (their average), one copied to two, or the first ones. */
export function mapChannels(planes, count) {
  if (planes.length === count || !planes.length) return planes;
  if (count === 1) {
    const mixed = new Float32Array(planes[0].length);
    for (const plane of planes) for (let i = 0; i < mixed.length; i++) mixed[i] += plane[i] / planes.length;
    return [mixed];
  }
  return Array.from({ length: count }, (_, channel) => planes[Math.min(channel, planes.length - 1)]);
}

/** A stream of sound planes from one sample rate to another (linear: each sample read between the two around it). */
export class Resampler {
  constructor(from, to) {
    this.step = from / to;
    this.position = 0; // where the next sample is read: 0 the last sample of the piece before
    this.tail = null;
  }
  push(planes) {
    if (this.step === 1 || !planes.length || !planes[0].length) return planes;
    const prefix = this.tail ? 1 : 0;
    const length = planes[0].length + prefix;
    const count = this.position > length - 1 ? 0 : Math.floor((length - 1 - this.position) / this.step) + 1;
    const output = planes.map((plane, channel) => {
      const read = (index) => (index < prefix ? this.tail[channel] : plane[index - prefix]);
      const out = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const at = this.position + i * this.step, index = Math.floor(at), fraction = at - index;
        out[i] = index + 1 < length ? read(index) * (1 - fraction) + read(index + 1) * fraction : read(index);
      }
      return out;
    });
    this.position = this.position + count * this.step - (length - 1);
    this.tail = planes.map((plane) => plane[plane.length - 1]);
    return output;
  }
}

/** Where a picture of `width`×`height` goes in a box: all of it inside ('contain', bars around) or filling it ('cover', its edges cut). */
export function fitRect(width, height, boxWidth, boxHeight, fit = 'contain') {
  const scale = fit === 'cover' ? Math.max(boxWidth / width, boxHeight / height) : Math.min(boxWidth / width, boxHeight / height);
  const fittedWidth = width * scale, fittedHeight = height * scale;
  return { x: (boxWidth - fittedWidth) / 2, y: (boxHeight - fittedHeight) / 2, width: fittedWidth, height: fittedHeight };
}
