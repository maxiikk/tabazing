import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The Media studio page: studio.js runs at import (top-level await) against its own markup. jsdom has no WebCodecs,
// IndexedDB or BroadcastChannel, so the conversion module and the hand-off to the download manager are stand-ins here.
const fakes = vi.hoisted(() => ({
  channel: { postMessage: () => {}, onmessage: null, close() {} },
  probeMedia: null, getFile: null, putFile: null, exportJob: null, keyFrameBefore: null, downloadBlob: null,
}));
vi.mock('../utils/convert.js', () => ({
  probeMedia: (...args) => fakes.probeMedia(...args),
  keyFrameBefore: (...args) => fakes.keyFrameBefore(...args),
  encodableCodecs: async () => ({ video: ['avc', 'vp9'], audio: ['aac', 'opus'] }),
  openMedia: () => ({ frames: async function* () {}, pictures: async function* (times) { for (let i = 0; i < times.length; i++) yield null; }, waveform: async () => null, dispose() {} }),
  containerCodecs: () => ({ video: ['avc'], audio: ['aac'] }),
}));
vi.mock('../utils/studio-handoff.js', () => ({
  getFile: (...args) => fakes.getFile(...args),
  putFile: (...args) => fakes.putFile(...args),
  exportJob: (...args) => fakes.exportJob(...args),
  putFiles: async () => 'kept-files',
  openImagesPage: async () => {},
  studioChannel: () => fakes.channel,
}));
vi.mock('../utils/download-names.js', async (original) => ({ ...(await original()), downloadBlob: (...args) => fakes.downloadBlob(...args) }));

const BODY = readFileSync(resolve(process.cwd(), 'markup/studio.html'), 'utf8')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const VIDEO = {
  extension: 'mp4', duration: 20, size: 30e6, hasVideo: true, hasAudio: true, width: 1920, height: 1080, frameRate: 25, videoCodec: 'avc',
  videoBitrate: 11e6, decodable: true, audioCodec: 'aac', sampleRate: 48000, channels: 2, audioBitrate: 128000,
};
const SOUND = { extension: 'mp3', duration: 60, size: 2e6, hasVideo: false, hasAudio: true, audioCodec: 'mp3', sampleRate: 44100, channels: 2, audioBitrate: 192000 };

const byTestId = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0)); };
const key = (target, name, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const type = (testid, value) => { const field = byTestId(testid); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
const video = () => byTestId('studio-video');

// Each import adds its listeners to the same document and window: the last page's are taken off before the next one.
const added = [];
for (const target of [document, window]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (...args) => { added.push([target, args]); add(...args); };
}

let studio, played;
async function open(query = '') {
  for (const [target, args] of added.splice(0)) target.removeEventListener(...args);
  document.body.innerHTML = BODY;
  history.replaceState(null, '', `/markup/studio.html${query}`);
  vi.resetModules();
  studio = await import('../studio.js');
  await flush();
}
async function openWith(source = VIDEO, name = 'clip') {
  await open();
  fakes.probeMedia = vi.fn(async () => ({ ...source }));
  await studio.loadFile(new Blob(['media']), name, '');
  await flush();
}

beforeEach(() => {
  played = 0;
  HTMLMediaElement.prototype.play = function () { played++; return Promise.resolve(); };
  HTMLCanvasElement.prototype.getContext = () => null;
  URL.createObjectURL ||= () => 'blob:studio';
  URL.revokeObjectURL ||= () => {};
  fakes.channel.postMessage = vi.fn();
  chrome.tabs.getCurrent = vi.fn(async () => ({ id: 7, windowId: 1 }));
  fakes.keyFrameBefore = vi.fn(async (blob, time) => Math.floor(time / 2) * 2);
  fakes.getFile = vi.fn(async () => null);
  fakes.putFile = vi.fn(async () => 'kept-1');
  fakes.exportJob = vi.fn(async () => 'job-1');
  fakes.downloadBlob = vi.fn(async () => 1);
  // (a canvas off the page that writes a picture of the type asked for)
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { Object.assign(this, { width, height }); }
    getContext() { return new Proxy({}, { get: (target, name) => (name in target ? target[name] : () => ({ width: 0 })), set: (target, name, value) => { target[name] = value; return true; } }); }
    async convertToBlob({ type = 'image/png' } = {}) { return new Blob(['picture'], { type }); }
  };
});

describe('opening a file', () => {
  it('starts on the drop page, its button focused, naming the tools; a chosen file opens the editor with its facts', async () => {
    await open();
    expect(byTestId('studio-start').hidden).toBe(false);
    expect(byTestId('studio-editor').hidden).toBe(true);
    expect(document.activeElement).toBe(byTestId('studio-choose'));
    expect(document.querySelectorAll('[data-testid="studio-feature"]').length).toBeGreaterThanOrEqual(5);

    fakes.probeMedia = vi.fn(async () => ({ ...VIDEO }));
    const input = byTestId('studio-file-input');
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['media'], 'Holiday.mp4', { type: 'video/mp4' })] });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(byTestId('studio-editor').hidden).toBe(false);
    expect(byTestId('studio-start').hidden).toBe(true);
    expect(byTestId('studio-file-name').textContent).toBe('Holiday');
    expect(byTestId('studio-file-facts').textContent).toContain('1920×1080');
    expect(document.title).toContain('Holiday');
    expect(byTestId('studio-cut-end').value).toBe('00:20.000');
  });

  it('a file it can’t read says so and stays on the start page', async () => {
    await open();
    fakes.probeMedia = vi.fn(async () => { throw new Error('nope'); });
    await studio.loadFile(new Blob(['x']), 'broken', '');
    expect(byTestId('studio-load-status').textContent).toContain('broken');
    expect(byTestId('studio-start').hidden).toBe(false);
  });

  it('?file= opens the file the download manager kept; ?pick= asks for it by name', async () => {
    fakes.getFile = vi.fn(async () => ({ blob: new Blob(['media']), name: 'Kept' }));
    fakes.probeMedia = vi.fn(async () => ({ ...VIDEO }));
    await open('?file=abc');
    expect(fakes.getFile).toHaveBeenCalledWith('abc');
    expect(byTestId('studio-file-name').textContent).toBe('Kept');
    expect(location.search).toBe('');

    await open('?pick=Talk.mp4');
    expect(byTestId('studio-pick').hidden).toBe(false);
    expect(byTestId('studio-pick').textContent).toContain('Talk.mp4');
  });

  it('a file sent over the channel is opened in this tab, which answers that it did', async () => {
    await open();
    fakes.getFile = vi.fn(async () => ({ blob: new Blob(['media']), name: 'Sent' }));
    fakes.probeMedia = vi.fn(async () => ({ ...VIDEO }));
    await fakes.channel.onmessage({ data: { type: 'open', key: 'k9' } });
    await flush();
    expect(fakes.channel.postMessage).toHaveBeenCalledWith({ type: 'opened', key: 'k9' });
    expect(byTestId('studio-file-name').textContent).toBe('Sent');
  });
});

describe('the trimmer', () => {
  it('I and O set the cut at the playhead; Space plays; ← / → step a frame, Shift a second', async () => {
    await openWith();
    studio.seek(5);
    key(document.body, 'i');
    expect(studio.state.edit.start).toBe(5);
    expect(byTestId('studio-cut-start').value).toBe('00:05.000');
    studio.seek(12);
    key(document.body, 'o');
    expect(studio.state.edit.end).toBe(12);
    expect(byTestId('studio-cut-length').textContent).toBe('00:07.000');

    key(document.body, ' ');
    expect(played).toBe(1);
    studio.seek(5);
    key(document.body, 'ArrowRight');
    expect(video().currentTime).toBeCloseTo(5.04, 5);
    key(document.body, 'ArrowLeft', { shiftKey: true });
    expect(video().currentTime).toBeCloseTo(4.04, 5);
  });

  it('keys typed in a field are the field’s, not the player’s', async () => {
    await openWith();
    studio.seek(5);
    key(byTestId('studio-cut-start'), 'i');
    expect(studio.state.edit.start).toBe(0);
  });

  it('the handles and the playhead are sliders: arrows a frame (Shift a second), Home / End, their values said', async () => {
    await openWith();
    const handleIn = byTestId('studio-handle-in'), handleOut = byTestId('studio-handle-out');
    expect(handleIn.getAttribute('role')).toBe('slider');
    key(handleIn, 'ArrowRight', { shiftKey: true });
    key(handleIn, 'ArrowRight');
    expect(studio.state.edit.start).toBeCloseTo(1.04, 5);
    expect(handleIn.getAttribute('aria-valuenow')).toBe('1.04');
    expect(handleIn.getAttribute('aria-valuetext')).toBe('00:01.040');
    key(handleOut, 'Home');
    expect(studio.state.edit.end).toBeCloseTo(1.08, 5); // kept a frame after the start
    key(handleOut, 'End');
    expect(studio.state.edit.end).toBe(20);
    const playhead = byTestId('studio-playhead');
    key(playhead, 'Home');
    key(playhead, 'ArrowRight', { shiftKey: true });
    expect(video().currentTime).toBe(1);
    expect(playhead.getAttribute('aria-valuenow')).toBe('1');
  });

  it('the time fields and the cut follow each other; a time it can’t read is marked, not taken', async () => {
    await openWith();
    type('studio-cut-start', '0:03.5');
    expect(studio.state.edit.start).toBe(3.5);
    expect(byTestId('studio-cut-start').value).toBe('00:03.500');
    expect(byTestId('studio-cut-length').textContent).toBe('00:16.500');
    type('studio-cut-end', 'soon');
    expect(byTestId('studio-cut-end').getAttribute('aria-invalid')).toBe('true');
    expect(studio.state.edit.end).toBe(20);
    studio.setCut(null, 9);
    expect(byTestId('studio-cut-end').value).toBe('00:09.000');
    expect(byTestId('studio-cut-end').getAttribute('aria-invalid')).toBe('false');
  });

  it('a fast cut says which key frame it starts at; Exact says it re-encodes', async () => {
    await openWith();
    studio.setCut(5, null);
    await new Promise((done) => setTimeout(done, 300));
    await flush();
    expect(fakes.keyFrameBefore).toHaveBeenCalledWith(expect.any(Blob), 5);
    expect(byTestId('studio-cut-note').textContent).toContain('00:04.000');
    const exact = [...byTestId('studio-cut-mode').querySelectorAll('[role="radio"]')][1];
    exact.click();
    expect(studio.state.edit.cut).toBe('exact');
    expect(exact.getAttribute('aria-checked')).toBe('true');
    expect(byTestId('studio-cut-note').textContent).not.toContain('00:04.000');
    byTestId('studio-cut-reset').click();
    expect(studio.state.edit).toMatchObject({ start: 0, end: 20, cut: 'fast' });
  });

  it('zooming narrows the view around the playhead and shows the scroll bar; fit shows it all again', async () => {
    await openWith();
    studio.seek(10);
    expect(byTestId('studio-scroll').hidden).toBe(true);
    byTestId('studio-zoom-in').click();
    expect(studio.state.view.span).toBe(10);
    expect(byTestId('studio-scroll').hidden).toBe(false);
    key(document.body, '+');
    expect(studio.state.view.span).toBe(5);
    byTestId('studio-zoom-fit').click();
    expect(studio.state.view).toEqual({ start: 0, span: 20 });
  });
});

describe('the tools', () => {
  it('each opens and closes from its head, says when it changes the file and resets', async () => {
    await openWith();
    const toggle = byTestId('studio-tool-motion-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(byTestId('studio-tool-motion-body').hidden).toBe(true);
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(byTestId('studio-tool-motion-changed').hidden).toBe(true);
    expect(byTestId('studio-tool-motion-reset').disabled).toBe(true);
    byTestId('studio-flip-horizontal').click();
    expect(studio.state.edit.flipHorizontal).toBe(true);
    expect(byTestId('studio-flip-horizontal').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('studio-tool-motion-changed').hidden).toBe(false);
    byTestId('studio-tool-motion-reset').click();
    expect(studio.state.edit.flipHorizontal).toBe(false);
    expect(byTestId('studio-tool-motion-changed').hidden).toBe(true);
  });

  it('↑ / ↓ move between the tools’ heads; ← / → move within a choice', async () => {
    await openWith();
    const heads = ['compress', 'crop', 'motion', 'sound', 'clips', 'music', 'gif', 'frames'].map((id) => byTestId(`studio-tool-${id}-toggle`));
    heads[0].focus();
    key(heads[0], 'ArrowDown');
    expect(document.activeElement).toBe(heads[1]);
    key(heads[1], 'End');
    expect(document.activeElement).toBe(heads[7]);
    key(heads[7], 'ArrowDown');
    expect(document.activeElement).toBe(heads[0]);

    const radios = [...byTestId('studio-compress').querySelectorAll('[role="radio"]')];
    radios[0].focus();
    key(radios[0], 'ArrowRight');
    expect(document.activeElement).toBe(radios[1]);
    expect(studio.state.edit.compress).toBe(radios[1].dataset.value);
  });

  it('a sound file has no picture tools', async () => {
    await openWith(SOUND, 'talk');
    expect(byTestId('studio-tool-crop')).toBeNull();
    expect(byTestId('studio-tool-sound')).not.toBeNull();
    expect(byTestId('studio-rotate-left')).toBeNull();
  });

  it('compressing to 25 MB plans the bitrates and the summary estimates the size', async () => {
    await openWith();
    const discord = [...byTestId('studio-compress').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'discord');
    discord.click();
    expect(studio.state.edit.compress).toBe('discord');
    expect(byTestId('studio-compress-plan').textContent).toMatch(/Mbit|kbit/);
    const estimate = studio.currentEstimate();
    expect(estimate.bytes).toBeLessThanOrEqual(25 * 1024 * 1024);
    expect(byTestId('studio-export-summary').textContent).toContain('00:20');
    expect(byTestId('studio-quality').hidden).toBe(true);
  });
});

describe('the crop', () => {
  it('a square aspect fits the largest centred square; arrows move it (Shift 10), Alt+arrows resize it', async () => {
    await openWith();
    byTestId('studio-tool-crop-toggle').click();
    const square = [...byTestId('studio-aspect').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === '1:1');
    square.click();
    expect(studio.state.edit.crop).toEqual({ left: 420, top: 0, width: 1080, height: 1080 });
    expect(byTestId('studio-crop').hidden).toBe(false);
    const crop = byTestId('studio-crop');
    key(crop, 'ArrowLeft');
    expect(studio.cropBox().left).toBe(419);
    key(crop, 'ArrowRight', { shiftKey: true });
    expect(studio.cropBox().left).toBe(429);
    key(crop, 'ArrowUp', { altKey: true, shiftKey: true });
    expect(studio.cropBox().height).toBe(1070);
    expect(studio.cropBox().width).toBe(1070); // the aspect stays square
    expect(byTestId('studio-crop-width').value).toBe('1070');
  });

  it('a custom output size keeps the ratio while locked', async () => {
    await openWith();
    byTestId('studio-tool-crop-toggle').click();
    const custom = [...byTestId('studio-size').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'custom');
    custom.click();
    expect(byTestId('studio-size-custom-row').hidden).toBe(false);
    type('studio-size-width', '1280');
    expect(studio.state.edit).toMatchObject({ customWidth: 1280, customHeight: 720 });
  });
});

describe('the export', () => {
  it('keeps the file for the download manager, starts the job and shows its progress; Cancel asks it to stop', async () => {
    await openWith();
    byTestId('studio-export-name').value = 'Holiday cut';
    byTestId('studio-export-button').click();
    await flush();
    expect(fakes.putFile).toHaveBeenCalledWith(expect.any(Blob), { name: 'clip', extension: 'mp4' });
    expect(fakes.exportJob).toHaveBeenCalledWith(expect.objectContaining({ key: 'kept-1', name: 'Holiday cut', extension: 'mp4', kind: 'video' }));
    expect(byTestId('studio-export-progress').hidden).toBe(false);
    expect(byTestId('studio-export-button').disabled).toBe(true);

    fakes.channel.onmessage({ data: { type: 'progress', job: 'job-1', fraction: 0.42 } });
    expect(byTestId('studio-export-bar').getAttribute('aria-valuenow')).toBe('42');
    byTestId('studio-export-cancel').click();
    expect(fakes.channel.postMessage).toHaveBeenCalledWith({ type: 'cancel', job: 'job-1' });

    fakes.channel.onmessage({ data: { type: 'exported', job: 'job-1', size: 5e6 } });
    expect(byTestId('studio-export-progress').hidden).toBe(true);
    expect(byTestId('studio-export-result-text').textContent).toContain('Holiday cut.mp4');
    expect(byTestId('studio-export-show').hidden).toBe(false);
    expect(byTestId('studio-export-button').disabled).toBe(false);
  });

  it('a failed export says why; messages about other jobs are ignored', async () => {
    await openWith();
    byTestId('studio-export-button').click();
    await flush();
    fakes.channel.onmessage({ data: { type: 'failed', job: 'other', error: 'not ours' } });
    expect(byTestId('studio-export-progress').hidden).toBe(false);
    fakes.channel.onmessage({ data: { type: 'failed', job: 'job-1', error: 'Disk full' } });
    expect(byTestId('studio-export-result-text').textContent).toContain('Disk full');
    expect(byTestId('studio-export-show').hidden).toBe(true);
  });
});

describe('the frame grabber', () => {
  it('S saves the frame at the playhead, named by its time, in the format chosen; a file without a picture has nothing to grab', async () => {
    await openWith();
    key(document.body, 's');
    await flush();
    expect(fakes.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'clip 0-00-00.000.png');
    expect(fakes.downloadBlob.mock.calls[0][0].type).toBe('image/png');
    expect(byTestId('studio-frames-task').textContent).toContain('clip 0-00-00.000.png');

    const webp = [...byTestId('studio-frame-format').querySelectorAll('[role="radio"]')].find((radio) => radio.dataset.value === 'webp');
    webp.click();
    expect(byTestId('studio-frame-quality-row').hidden).toBe(false);
    key(document.body, 's');
    await flush();
    expect(fakes.downloadBlob).toHaveBeenLastCalledWith(expect.any(Blob), 'clip 0-00-00.000.webp');

    await openWith(SOUND, 'talk');
    key(document.body, 's');
    await flush();
    expect(fakes.downloadBlob).toHaveBeenCalledTimes(2);
    expect(byTestId('studio-tool-frames')).toBeNull();
  });

  it('every N seconds says how many pictures go in the ZIP; the contact sheet fits its grid in the width', async () => {
    await openWith();
    type('studio-frames-every', '4');
    expect(studio.state.edit.frameEvery).toBe(4);
    expect(byTestId('studio-frames-every-count').textContent).toContain('5');
    const layout = studio.sheetLayout();
    expect(layout.cells).toHaveLength(studio.state.edit.sheetColumns * studio.state.edit.sheetRows);
    expect(layout.width).toBe(studio.state.edit.sheetWidth);
  });
});

describe('the GIF maker', () => {
  it('warns about a long cut, not a short one; its plan follows the rate and width', async () => {
    await openWith();
    expect(byTestId('studio-gif-long').textContent).toContain('15');
    studio.setCut(2, 6);
    expect(byTestId('studio-gif-long').textContent).toBe('');
    studio.state.edit.gifRate = 10;
    studio.state.edit.gifWidth = '480';
    const plan = studio.gifPlan(false);
    expect(plan.count).toBe(40);
    expect(plan.size).toEqual({ width: 480, height: 270 });
    expect(studio.gifPlan(true).frames.times.length).toBeLessThan(plan.count);
  });

  it('opening the tool starts its quick preview (settings changed while it was closed too), not before', async () => {
    const Worker = vi.fn(function Worker() { throw new Error('no workers here'); });
    vi.stubGlobal('Worker', Worker);
    await openWith();
    studio.setCut(1, 3);
    await new Promise((done) => setTimeout(done, 600));
    expect(Worker).not.toHaveBeenCalled();
    byTestId('studio-tool-gif-toggle').click();
    await new Promise((done) => setTimeout(done, 600));
    expect(Worker).toHaveBeenCalledTimes(1);
  });
});

describe('joining clips', () => {
  const clipNames = () => studio.state.clips.map((clip) => clip.name);
  const rows = () => [...document.querySelectorAll('[data-testid="studio-clip"]')];
  async function withClips() {
    await openWith();
    await studio.addClips([{ blob: new Blob(['second']), name: 'Second' }, { blob: new Blob(['third']), name: 'Third' }]);
    await flush();
  }

  it('the clips added are listed after the file; ↑ / ↓ go between them, Alt + ↑ / ↓ move one, Delete removes it', async () => {
    await withClips();
    expect(byTestId('studio-clip-first-name').textContent).toBe('clip');
    expect(rows().map((row) => byTestId('studio-clip-name', row).textContent)).toEqual(['Second', 'Third']);
    rows()[0].focus();
    key(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    key(rows()[1], 'ArrowUp', { altKey: true });
    expect(clipNames()).toEqual(['Third', 'Second']);
    expect(document.activeElement).toBe(rows()[0]);
    expect(byTestId('studio-clip-name', document.activeElement).textContent).toBe('Third');
    key(document.activeElement, 'Delete');
    expect(clipNames()).toEqual(['Second']);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('the buttons move and remove too; each clip has its own cut', async () => {
    await withClips();
    byTestId('studio-clip-down', rows()[0]).click();
    expect(clipNames()).toEqual(['Third', 'Second']);
    expect(byTestId('studio-clip-down', rows()[1]).disabled).toBe(true);
    const end = byTestId('studio-clip-end', rows()[0]);
    end.value = '00:05.000';
    end.dispatchEvent(new Event('change', { bubbles: true }));
    expect(studio.state.clips[0].end).toBe(5);
    byTestId('studio-clip-remove', rows()[1]).click();
    expect(clipNames()).toEqual(['Third']);
  });

  it('the export keeps every clip and sends how they are joined', async () => {
    await withClips();
    studio.state.clips[1].end = 4;
    byTestId('studio-export-button').click();
    await flush();
    expect(fakes.putFile).toHaveBeenCalledTimes(3);
    const { edit } = fakes.exportJob.mock.calls[0][0];
    expect(edit.combine.clips).toEqual([{ key: 'kept-1', start: 0, end: 20 }, { key: 'kept-1', start: 0, end: 4 }]);
    expect(edit.combine.music).toBeNull();
  });
});
