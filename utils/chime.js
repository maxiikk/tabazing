// The chime a finished download plays (Settings -> Downloads: "Play a sound"): two soft notes, made with Web Audio (no sound
// file to fetch). Chrome's background can't play sound, so it plays in a page of its own (chime.js in markup/chime.html, an
// offscreen document); Firefox's background plays it itself (utils/download-watch.js).
const NOTES = [[880, 0], [1318.5, 0.12]]; // A5, then E6 a moment later: [frequency, start in seconds]
const LENGTH = 0.5; // each note's fade, in seconds

/** Plays it; resolves once it has. */
export function playChime(AudioContextType = globalThis.AudioContext) {
  if (!AudioContextType) return Promise.resolve();
  const audio = new AudioContextType();
  const start = audio.currentTime + 0.02;
  for (const [frequency, offset] of NOTES) {
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.18, start + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + LENGTH);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start + offset);
    oscillator.stop(start + offset + LENGTH + 0.05);
  }
  const seconds = NOTES[NOTES.length - 1][1] + LENGTH + 0.1;
  return new Promise((resolve) => setTimeout(() => { audio.close().catch(() => {}); resolve(); }, seconds * 1000));
}
