// Made-up media files for tests that run Mediabunny in Node: its muxers take packets as they are, so a few bytes stand
// for each frame (VP9 picture, 16-bit PCM sound) and the files are real containers a reader can open.
import { Output, BufferTarget, MkvOutputFormat, EncodedPacket, EncodedVideoPacketSource, EncodedAudioPacketSource } from '../../utils/vendor/mediabunny.js';

/** An MKV file with a picture track and/or a sound track: `count` packets of `step` seconds each from `start`. */
export async function madeUpMedia({ video = true, audio = true, start = 0, count = 10, step = 0.1, language = 'und' } = {}) {
  const output = new Output({ format: new MkvOutputFormat(), target: new BufferTarget() });
  const picture = video ? new EncodedVideoPacketSource('vp9') : null;
  const sound = audio ? new EncodedAudioPacketSource('pcm-s16') : null;
  if (picture) output.addVideoTrack(picture, { languageCode: language });
  if (sound) output.addAudioTrack(sound, { languageCode: language });
  await output.start();
  for (let i = 0; i < count; i++) {
    const timestamp = start + i * step;
    if (picture) {
      await picture.add(new EncodedPacket(new Uint8Array([0x82, 0x49, 0x83, i]), i === 0 ? 'key' : 'delta', timestamp, step),
        i === 0 ? { decoderConfig: { codec: 'vp09.00.10.08', codedWidth: 64, codedHeight: 64 } } : undefined);
    }
    if (sound) {
      await sound.add(new EncodedPacket(new Uint8Array(Math.round(8000 * step) * 2), 'key', timestamp, step),
        i === 0 ? { decoderConfig: { codec: 'pcm-s16', numberOfChannels: 1, sampleRate: 8000 } } : undefined);
    }
  }
  await output.finalize();
  return new Blob([output.target.buffer]);
}
