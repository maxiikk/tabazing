// native-host/: the update helper's two hosts (host.ps1 for Windows, host.py for macOS and Linux) speak the browsers'
// native messaging framing (a 4-byte little-endian length, then UTF-8 JSON), answer only their three commands, only
// for a caller install.*' config allows, and only about the folder in that config. Each runs for real when its runtime
// is there (powershell on Windows, python3 / python elsewhere), with a config in dist/ that names this checkout.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../../scripts/firefox.js';

const CALLER = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/';
const VERSION = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')).version;

const frame = (message) => {
  const body = Buffer.from(typeof message === 'string' ? message : JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
};
function unframe(bytes) {
  const answers = [];
  for (let at = 0; at + 4 <= bytes.length;) {
    const length = bytes.readUInt32LE(at);
    answers.push(JSON.parse(bytes.subarray(at + 4, at + 4 + length).toString('utf8')));
    at += 4 + length;
  }
  return answers;
}

const available = (command, args) => { try { return spawnSync(command, args, { timeout: 20000 }).status === 0; } catch { return false; } };
const PYTHON = ['python3', 'python'].find((command) => available(command, ['-c', 'import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)']));
const HOSTS = [
  { name: 'host.ps1', runtime: process.platform === 'win32' && available('powershell', ['-NoProfile', '-Command', 'exit 0']),
    start: (folder, caller) => ['powershell', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(folder, 'host.ps1'), caller]] },
  { name: 'host.py', runtime: !!PYTHON, start: (folder, caller) => [PYTHON, [join(folder, 'host.py'), caller]] },
];

/** Sends the bytes to a host run from `folder`, as `caller`; its answers once it ends. */
function talk(host, folder, bytes, caller = CALLER) {
  const [command, args] = host.start(folder, caller);
  return new Promise((resolve, reject) => {
    // (git looks no higher than the scratch folder: its "not a checkout" sits inside this one)
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_CEILING_DIRECTORIES: SCRATCH } });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', () => resolve(unframe(Buffer.concat(chunks))));
    child.stdin.end(bytes);
  });
}

const SCRATCH = join(ROOT, 'dist', 'native-host-test');
const folderFor = (name, repository) => {
  const folder = join(SCRATCH, name);
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(ROOT, 'native-host', 'host.ps1'), join(folder, 'host.ps1'));
  copyFileSync(join(ROOT, 'native-host', 'host.py'), join(folder, 'host.py'));
  writeFileSync(join(folder, 'config.json'), JSON.stringify({ repository, allowed: [CALLER, 'tabazing@maxiikk.github.io'] }));
  return folder;
};

beforeAll(() => {
  folderFor('checkout', ROOT);
  folderFor('elsewhere', join(SCRATCH, 'not-a-checkout'));
  mkdirSync(join(SCRATCH, 'not-a-checkout'), { recursive: true });
  writeFileSync(join(SCRATCH, 'not-a-checkout', 'manifest.json'), '{"version":"1.2.3"}');
});
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

describe.each(HOSTS)('native-host/$name', (host) => {
  const run = host.runtime ? it : it.skip;

  run('answers each framed message in turn, as UTF-8 JSON behind a little-endian length', async () => {
    const answers = await talk(host, join(SCRATCH, 'checkout'), Buffer.concat([frame({ command: 'version' }), frame({ command: 'status' })]));
    expect(answers).toHaveLength(2);
    expect(answers[0]).toMatchObject({ ok: true, version: VERSION, helper: '1' });
    expect(answers[1]).toMatchObject({ ok: true, version: VERSION });
    expect(answers[1].branch).toBeTruthy();
    expect(answers[1].before).toMatch(/^[0-9a-f]{40}$/);
  }, 60000);

  run('knows only status, pull and version: anything else is refused, never run', async () => {
    const answers = await talk(host, join(SCRATCH, 'checkout'), Buffer.concat([
      frame({ command: 'exec', args: ['git', 'reset', '--hard'] }), frame({ command: 'Status' }), frame('"pull"'), frame('not json'), frame({ command: 'version', repository: 'C:/elsewhere' }),
    ]));
    expect(answers.map((answer) => answer.error || 'ok')).toEqual(['unknown-command', 'unknown-command', 'unknown-command', 'unknown-command', 'ok']);
    expect(answers[4].repository).toBe(ROOT); // (the folder is the installed one, whatever a message names)
  }, 60000);

  run('answers a caller the config doesn’t allow with forbidden', async () => {
    const answers = await talk(host, join(SCRATCH, 'checkout'), frame({ command: 'version' }), 'chrome-extension://someoneelseentirelysomeoneelseen/');
    expect(answers).toEqual([expect.objectContaining({ ok: false, error: 'forbidden' })]);
  }, 60000);

  run('says not-git-repo for a folder that isn’t a git checkout (before pulling anything)', async () => {
    const answers = await talk(host, join(SCRATCH, 'elsewhere'), Buffer.concat([frame({ command: 'pull' }), frame({ command: 'version' })]));
    expect(answers[0]).toMatchObject({ ok: false, error: expect.stringMatching(/^(not-git-repo|git-missing)$/) });
    expect(answers[1]).toMatchObject({ ok: true, version: '1.2.3' });
  }, 60000);

  run('refuses a message longer than 64 KB and stops', async () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(70 * 1024);
    const answers = await talk(host, join(SCRATCH, 'checkout'), Buffer.concat([header, Buffer.alloc(16)]));
    expect(answers).toEqual([expect.objectContaining({ ok: false, error: 'failed' })]);
  }, 60000);

  run('ends quietly on a cut-off message', async () => {
    expect(await talk(host, join(SCRATCH, 'checkout'), frame({ command: 'version' }).subarray(0, 9))).toEqual([]);
  }, 60000);
});
