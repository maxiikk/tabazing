// The Media studio in real Chrome: utils/convert.js editMedia (WebCodecs) exporting what studio.js asks for, and the studio
// page itself opening a file, drawing its timeline and exporting through the download manager page. The inputs are made in
// the pages with Mediabunny (a picture of coloured noise, which compresses badly, and tones); outputs are read back with
// probeMedia, and their loudness measured with utils/loudness.js's meter.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launch, sleep } from './helpers/harness.js';

let browser, extension, downloads;

// In an extension page: the modules, the input makers and `measure`, a file's integrated loudness.
const MODULES = "Promise.all(['/utils/vendor/mediabunny.js', '/utils/convert.js', '/utils/studio-edit.js', '/utils/loudness.js'].map((path) => import(path)))"
  + '.then(([mediabunny, convert, studioEdit, loudness]) => { Object.assign(window, { mediabunny, convert, studioEdit, loudness }); })';
async function makers() {
  const { Output, BufferTarget, Mp4OutputFormat, CanvasSource, AudioBufferSource, Input, BlobSource, ALL_FORMATS, AudioSampleSink } = window.mediabunny;
  const tone = (seconds, amplitude, frequency = 1000) => {
    const sound = new AudioBuffer({ length: 48_000 * seconds, sampleRate: 48_000, numberOfChannels: 2 });
    for (let channel = 0; channel < 2; channel++) sound.getChannelData(channel).forEach((_, i, samples) => { samples[i] = Math.sin((2 * Math.PI * frequency * i) / 48_000) * amplitude; });
    return sound;
  };
  window.makeVideo = async (seconds, width, height) => {
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 4_000_000, keyFrameInterval: 1 });
    const audio = new AudioBufferSource({ codec: 'aac', bitrate: 128_000 });
    output.addVideoTrack(video, { frameRate: 30 });
    output.addAudioTrack(audio);
    await output.start();
    const noise = context.createImageData(width, height);
    for (let i = 0; i < seconds * 30; i++) {
      for (let j = 0; j < noise.data.length; j += 4) {
        const shade = (Math.random() * 255) | 0;
        noise.data[j] = shade; noise.data[j + 1] = (shade + i * 7) & 255; noise.data[j + 2] = 255 - shade; noise.data[j + 3] = 255;
      }
      context.putImageData(noise, 0, 0);
      await video.add(i / 30, 1 / 30);
    }
    await audio.add(tone(seconds, 0.2, 440));
    await output.finalize();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  };
  window.makeSound = async (seconds, amplitude) => {
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const audio = new AudioBufferSource({ codec: 'aac', bitrate: 192_000 });
    output.addAudioTrack(audio);
    await output.start();
    await audio.add(tone(seconds, amplitude));
    await output.finalize();
    return new Blob([output.target.buffer], { type: 'audio/mp4' });
  };
  window.measure = async (blob) => {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    const track = await input.getPrimaryAudioTrack();
    const meter = new window.loudness.LoudnessMeter(await track.getSampleRate(), await track.getNumberOfChannels());
    for await (const sample of new AudioSampleSink(track).samples()) {
      const planes = [];
      for (let plane = 0; plane < sample.numberOfChannels; plane++) {
        const data = new Float32Array(sample.allocationSize({ planeIndex: plane, format: 'f32-planar' }) / 4);
        sample.copyTo(data, { planeIndex: plane, format: 'f32-planar' });
        planes.push(data);
      }
      meter.push(planes);
      sample.close();
    }
    input.dispose();
    return meter.result();
  };
}

beforeAll(async () => {
  ({ browser, extension } = await launch());
  downloads = await browser.newPage();
  await downloads.goto(`chrome-extension://${extension.id}/markup/download.html`);
  await downloads.evaluate(MODULES);
  await downloads.evaluate(makers);
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe('editMedia in Chrome', () => {
  it('a trimmed, square-cropped clip compressed to a size: its length, picture and size as asked', async () => {
    const result = await downloads.evaluate(async () => {
      const { convert, studioEdit } = window;
      const blob = await window.makeVideo(6, 640, 360);
      const source = await convert.probeMedia(blob);
      const edit = {
        ...studioEdit.defaultEdit(), start: 1, end: 4, cut: 'exact', aspect: '1:1', crop: { left: 140, top: 0, width: 360, height: 360 },
        compress: 'custom', customMegabytes: 0.2,
      };
      const done = studioEdit.exportEdit(edit, source);
      const progress = [];
      const exported = await convert.editMedia(blob, done, { source, onProgress: (fraction) => progress.push(fraction) });
      const output = await convert.probeMedia(exported.blob);
      return { source, done, output, size: exported.size, attempts: exported.attempts, plan: exported.plan, progress };
    });
    expect(result.source.size).toBeGreaterThan(1_000_000);
    expect(result.done).toMatchObject({ to: 'mp4', trim: { start: 1, end: 4 }, exact: true, crop: { left: 140, top: 0, width: 360, height: 360 }, target: 200_000 });
    expect(Math.abs(result.output.duration - 3)).toBeLessThan(0.15);
    expect(result.output.width).toBe(result.output.height);
    expect(result.output.width).toBeLessThanOrEqual(360);
    expect(result.output.width % 2).toBe(0);
    expect(result.output.hasAudio).toBe(true);
    expect(result.size).toBeLessThanOrEqual(result.done.target);
    expect(result.progress.at(-1)).toBe(1);
  }, 120_000);

  it('a quiet tone normalized to −14 LUFS measures −14 LUFS; a fast cut copies without re-encoding', async () => {
    const result = await downloads.evaluate(async () => {
      const { convert, studioEdit } = window;
      const blob = await window.makeSound(8, 0.02);
      const source = await convert.probeMedia(blob);
      const before = await window.measure(blob);
      const normalized = await convert.editMedia(blob, studioEdit.exportEdit({ ...studioEdit.defaultEdit(), loudness: 'streaming', to: 'm4a' }, source), { source });
      const cut = await convert.editMedia(blob, studioEdit.exportEdit({ ...studioEdit.defaultEdit(), start: 2, end: 5 }, source), { source });
      return { before, after: await window.measure(normalized.blob), gain: normalized.gain, measured: normalized.loudness, cut: await convert.probeMedia(cut.blob) };
    });
    expect(result.before.integrated).toBeLessThan(-30);
    expect(result.measured.integrated).toBeCloseTo(result.before.integrated, 0);
    expect(Math.abs(result.after.integrated - -14)).toBeLessThan(1);
    expect(result.after.truePeak).toBeLessThan(-0.5);
    expect(Math.abs(result.cut.duration - 3)).toBeLessThan(0.1);
  }, 120_000);
});

describe('the studio page', () => {
  it('opens a file, draws its timeline, and exports a cut through the download manager page, without errors', async () => {
    // (the download page's save stood in for: nothing is written to the disk)
    await downloads.evaluate(() => {
      window.saved = [];
      chrome.downloads.download = async (options) => { window.saved.push({ filename: options.filename, size: (await (await fetch(options.url)).blob()).size }); return 1; };
    });
    const studio = await browser.newPage();
    const errors = [];
    studio.on('pageerror', (error) => errors.push(error.message));
    studio.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await studio.setViewport({ width: 1280, height: 800 });
    await studio.goto(`chrome-extension://${extension.id}/markup/studio.html`);
    await studio.evaluate(MODULES);
    await studio.evaluate(makers);
    await studio.evaluate("import('/studio.js').then((page) => { window.page = page; })");
    await studio.evaluate(async () => { await window.page.loadFile(await window.makeVideo(4, 320, 240), 'Noise', ''); });
    await studio.waitForFunction(() => window.page.state.thumbnails.size > 0 && window.page.state.waveform, { timeout: 30_000 });
    const shown = await studio.evaluate(() => ({
      editor: !document.querySelector('[data-testid="studio-editor"]').hidden,
      facts: document.querySelector('[data-testid="studio-file-facts"]').textContent,
      end: document.querySelector('[data-testid="studio-cut-end"]').value,
      summary: document.querySelector('[data-testid="studio-export-summary"]').textContent,
    }));
    expect(shown.editor).toBe(true);
    expect(shown.facts).toContain('320×240');
    expect(shown.end).toMatch(/^00:0[34]\.\d{3}$/);
    expect(shown.summary).toContain('240p');

    await studio.evaluate(() => {
      window.page.setCut(1, 3);
      document.querySelector('[data-testid="studio-export-name"]').value = 'Noise cut';
      document.querySelector('[data-testid="studio-export-button"]').click();
    });
    await studio.waitForFunction(() => !document.querySelector('[data-testid="studio-export-result"]').hidden, { timeout: 60_000 });
    const result = await studio.evaluate(() => ({
      text: document.querySelector('[data-testid="studio-export-result-text"]').textContent,
      show: !document.querySelector('[data-testid="studio-export-show"]').hidden,
    }));
    expect(result.show).toBe(true);
    expect(result.text).toContain('Noise cut.mp4');
    await sleep(200);
    const saved = await downloads.evaluate(() => window.saved);
    expect(saved).toEqual([{ filename: 'Noise cut.mp4', size: expect.any(Number) }]);
    expect(errors).toEqual([]);
  }, 120_000);
});
