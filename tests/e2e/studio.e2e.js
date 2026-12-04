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

describe('combineMedia in Chrome', () => {
  it('two clips of the same kind are joined without re-encoding; a smaller one is fitted into the first’s picture: the lengths add up', async () => {
    const result = await downloads.evaluate(async () => {
      const { convert, studioEdit } = window;
      const [first, second, small] = await Promise.all([window.makeVideo(2, 320, 240), window.makeVideo(3, 320, 240), window.makeVideo(2, 240, 180)]);
      const source = await convert.probeMedia(first);
      const edit = studioEdit.exportEdit(studioEdit.defaultEdit(), source);
      const copied = await convert.combineMedia([{ blob: first, start: 0, end: 2 }, { blob: second, start: 0, end: 3 }], edit, {});
      const fitted = await convert.combineMedia([{ blob: first, start: 0, end: 2 }, { blob: small, start: 0.5, end: 2 }], edit, { size: 'first', fit: 'contain', exact: true });
      return {
        copied: { plan: copied.plan, probe: await convert.probeMedia(copied.blob) },
        fitted: { plan: fitted.plan, probe: await convert.probeMedia(fitted.blob) },
      };
    });
    expect(result.copied.plan).toMatchObject({ video: 'copy' });
    expect(Math.abs(result.copied.probe.duration - 5)).toBeLessThan(0.2);
    expect(result.copied.probe).toMatchObject({ width: 320, height: 240, hasAudio: true });
    expect(result.fitted.plan).toMatchObject({ video: 'encode', width: 320, height: 240 });
    expect(Math.abs(result.fitted.probe.duration - 3.5)).toBeLessThan(0.2);
    expect(result.fitted.probe).toMatchObject({ width: 320, height: 240, hasAudio: true });
  }, 180_000);

  it('music replacing the clip’s sound: the clip’s loud tone gone, the quiet music there, as long as the picture', async () => {
    const result = await downloads.evaluate(async () => {
      const { convert, studioEdit } = window;
      const [clip, music] = await Promise.all([window.makeVideo(4, 320, 240), window.makeSound(1.5, 0.02)]);
      const source = await convert.probeMedia(clip);
      const edit = studioEdit.exportEdit(studioEdit.defaultEdit(), source);
      const options = (mode) => ({ music: { blob: music, mode, soundVolume: 1, musicVolume: 1, loop: true, fadeOut: 0 } });
      const replaced = await convert.combineMedia([{ blob: clip, start: 0, end: 4 }], edit, options('replace'));
      const mixed = await convert.combineMedia([{ blob: clip, start: 0, end: 4 }], edit, options('mix'));
      return {
        clip: await window.measure(clip), music: await window.measure(music),
        replaced: { probe: await convert.probeMedia(replaced.blob), loudness: await window.measure(replaced.blob) },
        mixed: await window.measure(mixed.blob),
      };
    });
    expect(Math.abs(result.replaced.probe.duration - 4)).toBeLessThan(0.2);
    expect(result.replaced.probe.hasVideo).toBe(true);
    expect(result.replaced.loudness.integrated).toBeLessThan(result.clip.integrated - 15);
    expect(Math.abs(result.replaced.loudness.integrated - result.music.integrated)).toBeLessThan(1.5); // (looped: the music all along)
    expect(Math.abs(result.mixed.integrated - result.clip.integrated)).toBeLessThan(1);
  }, 180_000);
});

// What the pages save, read back in the page: a GIF's frames and size, a PNG's or a ZIP's.
function fileFacts() {
  window.gifFacts = (bytes) => {
    const header = String.fromCharCode(...bytes.slice(0, 6));
    const width = bytes[6] | (bytes[7] << 8), height = bytes[8] | (bytes[9] << 8);
    let at = 13, frames = 0, loops = false;
    const table = (packed) => ((packed & 0x80) ? 3 * (1 << ((packed & 7) + 1)) : 0);
    at += table(bytes[10]);
    const skipBlocks = () => { while (bytes[at]) at += bytes[at] + 1; at++; };
    while (at < bytes.length) {
      const block = bytes[at++];
      if (block === 0x3b) break;
      if (block === 0x21) {
        const label = bytes[at++];
        if (label === 0xff && String.fromCharCode(...bytes.slice(at + 1, at + 12)) === 'NETSCAPE2.0') loops = true;
        skipBlocks();
      } else if (block === 0x2c) {
        frames++;
        const packed = bytes[at + 8];
        at += 9 + table(packed) + 1;
        skipBlocks();
      } else return { header, width, height, frames: -1 };
    }
    return { header, width, height, frames, loops };
  };
  window.zipCount = (bytes) => {
    for (let at = bytes.length - 22; at >= 0; at--) if (bytes[at] === 0x50 && bytes[at + 1] === 0x4b && bytes[at + 2] === 5 && bytes[at + 3] === 6) return bytes[at + 10] | (bytes[at + 11] << 8);
    return -1;
  };
  window.pictureSize = async (blob) => { const bitmap = await createImageBitmap(blob); const size = { width: bitmap.width, height: bitmap.height }; bitmap.close(); return size; };
  window.saved = [];
  chrome.downloads.download = async (options) => { window.saved.push({ filename: options.filename, blob: await (await fetch(options.url)).blob() }); return 1; };
}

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

  it('the GIF maker, the frame grabber (S, every second in a ZIP) and the contact sheet save what was asked, without errors', async () => {
    const studio = await browser.newPage();
    const errors = [];
    studio.on('pageerror', (error) => errors.push(error.message));
    studio.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await studio.setViewport({ width: 1280, height: 800 });
    await studio.goto(`chrome-extension://${extension.id}/markup/studio.html`);
    await studio.evaluate(MODULES);
    await studio.evaluate(makers);
    await studio.evaluate(fileFacts);
    await studio.evaluate("import('/studio.js').then((page) => { window.page = page; })");
    await studio.evaluate(async () => { await window.page.loadFile(await window.makeVideo(4, 320, 240), 'Noise', ''); });
    await studio.waitForFunction(() => window.page.state.thumbnails.size > 0, { timeout: 30_000 });
    const lastSaved = (count) => studio.waitForFunction((wanted) => window.saved.length >= wanted, { timeout: 60_000 }, count);

    // A GIF of the cut: 2 s at 10 frames a second, 160 wide, looped forever.
    const planned = await studio.evaluate(() => {
      const { page } = window;
      page.setCut(1, 3);
      Object.assign(page.state.edit, { gifRate: 10, gifWidth: 'custom', gifCustomWidth: 160, gifLoops: 0, gifColors: 64 });
      page.refresh();
      const plan = page.gifPlan(false);
      page.makeGif();
      return { count: plan.count, ...plan.size };
    });
    expect(planned).toEqual({ count: 20, width: 160, height: 120 });
    await studio.waitForFunction(() => !document.querySelector('[data-testid="studio-gif-save"]').disabled, { timeout: 60_000 });
    await studio.evaluate(() => document.querySelector('[data-testid="studio-gif-save"]').click());
    await lastSaved(1);
    const made = await studio.evaluate(async () => ({ filename: window.saved[0].filename, ...window.gifFacts(new Uint8Array(await window.saved[0].blob.arrayBuffer())) }));
    expect(made).toEqual({ filename: 'Noise.gif', header: 'GIF89a', width: 160, height: 120, frames: 20, loops: true });

    // S: the frame at the playhead, a PNG at full size.
    await studio.evaluate(() => { window.page.seek(2); document.activeElement?.blur(); });
    await studio.keyboard.press('s');
    await lastSaved(2);
    const frame = await studio.evaluate(async () => ({ filename: window.saved[1].filename, type: window.saved[1].blob.type, ...(await window.pictureSize(window.saved[1].blob)) }));
    expect(frame).toMatchObject({ type: 'image/png', width: 320, height: 240 });
    expect(frame.filename).toMatch(/^Noise.*\.png$/);

    // Every second of the cut in one ZIP, then a contact sheet of 3 × 2.
    await studio.waitForFunction(() => !document.querySelector('[data-testid="studio-frames-zip"]').disabled);
    await studio.evaluate(() => { Object.assign(window.page.state.edit, { frameEvery: 1 }); window.page.refresh(); window.page.saveEveryFrames(); });
    await lastSaved(3);
    const zip = await studio.evaluate(async () => ({ filename: window.saved[2].filename, count: window.zipCount(new Uint8Array(await window.saved[2].blob.arrayBuffer())) }));
    expect(zip.filename).toMatch(/\.zip$/);
    expect(zip.count).toBe(2);
    await studio.waitForFunction(() => !document.querySelector('[data-testid="studio-sheet-save"]').disabled);
    const layout = await studio.evaluate(() => {
      Object.assign(window.page.state.edit, { sheetColumns: 3, sheetRows: 2, sheetWidth: 900 });
      window.page.refresh();
      window.page.saveContactSheet();
      const { width, height, cells } = window.page.sheetLayout();
      return { width, height, cells: cells.length };
    });
    await lastSaved(4);
    const sheet = await studio.evaluate(async () => ({ filename: window.saved[3].filename, ...(await window.pictureSize(window.saved[3].blob)) }));
    expect(layout.cells).toBe(6);
    expect(sheet).toMatchObject({ width: layout.width, height: layout.height });
    expect(sheet.filename).toMatch(/\.png$/);
    expect(errors).toEqual([]);
    await studio.close();
  }, 180_000);
});

describe('the image tools page', () => {
  it('a JPEG turned by its EXIF and a PNG, converted to WebP: upright, their metadata left out, saved under their names', async () => {
    const images = await browser.newPage();
    const errors = [];
    images.on('pageerror', (error) => errors.push(error.message));
    images.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await images.setViewport({ width: 1280, height: 800 });
    await images.goto(`chrome-extension://${extension.id}/markup/images.html`);
    await images.evaluate(fileFacts);
    await images.evaluate("import('/images.js').then((page) => { window.page = page; })");
    const result = await images.evaluate(async () => {
      const { page } = window;
      // A 300 × 200 JPEG whose EXIF says "turn it 90°" (orientation 6), with a place (GPS) in it.
      const canvas = new OffscreenCanvas(300, 200);
      const context = canvas.getContext('2d');
      context.fillStyle = '#c33';
      context.fillRect(0, 0, 300, 200);
      const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
      const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 2, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0, 0, 0, 0, 0,
        1, 0, 1, 0, 2, 0, 2, 0, 0, 0, 0x4e, 0, 0, 0, 0, 0, 0, 0];
      const exif = [...new TextEncoder().encode('Exif'), 0, 0, ...tiff];
      const segment = [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif];
      const turned = new Blob([jpeg.slice(0, 2), new Uint8Array(segment), jpeg.slice(2)], { type: 'image/jpeg' });
      canvas.width = 64; canvas.height = 64;
      const png = await canvas.convertToBlob({ type: 'image/png' });
      page.addImages([{ blob: turned, name: 'Holiday', extension: 'jpg' }, { blob: png, name: 'Logo', extension: 'png' }]);
      for (let i = 0; i < 300 && page.state.items.some((item) => !item.width); i++) await new Promise((done) => setTimeout(done, 20));
      const measured = page.state.items.map(({ width, height }) => ({ width, height }));
      page.changeSetting(() => Object.assign(page.settings, { format: 'webp', quality: 80, output: 'files', strip: true, pattern: '{name}' }));
      await page.saveAll();
      const saved = [];
      for (const { filename, blob } of window.saved) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const text = String.fromCharCode(...bytes.slice(0, 4), ...bytes.slice(8, 12));
        saved.push({ filename, signature: text, exif: new TextDecoder('latin1').decode(bytes).includes('Exif'), ...(await window.pictureSize(blob)) });
      }
      saved.sort((a, b) => a.filename.localeCompare(b.filename));
      return { measured, saved, writable: page.state.writable };
    });
    expect(result.writable).toContain('webp');
    expect(result.measured).toEqual([{ width: 200, height: 300 }, { width: 64, height: 64 }]);
    expect(result.saved).toEqual([
      { filename: 'Holiday.webp', signature: 'RIFFWEBP', exif: false, width: 200, height: 300 },
      { filename: 'Logo.webp', signature: 'RIFFWEBP', exif: false, width: 64, height: 64 },
    ]);
    expect(errors).toEqual([]);
    await images.close();
  }, 120_000);
});
