// The offscreen page the background opens to play the chime of a finished download (Chrome's background can't play sound):
// it plays once as it opens, and the background closes it (utils/download-watch.js).
import { playChime } from './utils/chime.js';

playChime();
