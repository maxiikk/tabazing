// site-code.js (the Site CSS & JS page tool), a classic script: its source runs in the jsdom window after
// utils/site-code-match.js, utils/vendor/acorn.js, utils/code-editor.js and site-css.js, as the background injects them, and
// is told what to do as the background tells it (run(setup)). The rules live in a stand-in for the background.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const SOURCES = ['utils/site-code-match.js', 'utils/vendor/acorn.js', 'utils/code-editor.js', 'site-css.js'].map(read);
const SOURCE = read('site-code.js');
const PAGE = 'http://localhost:3000';
const TEMPLATES = {
  title: 'Site CSS & JS', saved: 'Saved “{name}”', deleted: 'Deleted “{name}”', toggleRule: 'Turn “{name}” on or off', undo: 'Undo', matchesHere: 'Applies to this page',
  notHere: 'Doesn’t apply to this page', tryYes: 'Applies', tryNo: 'Doesn’t apply', regexProblem: 'Not a regular expression: {message}', problemLine: 'Line {line}: {message}',
  runtimeErrorLine: 'Line {line}: {message}', runtimeError: '{message}', setupTitle: 'Allow scripts', switchTitle: 'Turn on “Allow User Scripts”', ran: 'Ran on this page',
  runReload: 'Reload the page to run it', findCount: '{current} of {total}', findNone: 'No matches', saveFailed: 'Couldn’t save', hiddenAt: 'Hidden {time}',
};
const TEXTS = {
  ...Object.fromEntries([...new Set([...SOURCE.matchAll(/\btexts\.(\w+)/g)].map(([, name]) => name))].map((name) => [name, TEMPLATES[name] || name])),
  scopes: { site: 'This site', page: 'This page', pattern: 'Match pattern', regex: 'Regular expression' },
  targetHints: {}, targetProblems: { site: 'Not a site', page: 'Not a page', pattern: 'Not a match pattern', regex: 'Write a regular expression', scope: '?' },
  runAtOptions: {}, worldOptions: {}, worldHints: { USER_SCRIPT: 'Isolated', MAIN: 'The page’s own' },
  cssProblems: { brace: 'A closing brace with no opening one', block: 'A block isn’t closed', property: 'Unknown property “{name}”' },
};
const RULE = (id, name, fields = {}) => ({ id, name, enabled: true, scope: 'site', target: PAGE, css: '', js: '', runAt: 'document_idle', world: 'USER_SCRIPT', created: 1, updated: 1, url: '', ...fields });

let root; // the panel's closed shadow root
let stored; // the stand-in background's rules
let status;
let hiddenStored; // the stand-in background's elements kept hidden on the site
const find = (testid, within = root) => within.querySelector(`[data-testid="${testid}"]`);
const findAll = (testid, within = root) => [...within.querySelectorAll(`[data-testid="${testid}"]`)];
const settle = async (milliseconds = 50) => { await vi.advanceTimersByTimeAsync(milliseconds); };
const focused = () => root.activeElement;
const keyDown = async (key, target = focused(), more = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  await settle();
  return event;
};
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 })); await settle(); };
const type = async (input, value, milliseconds = 50) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true, composed: true })); await settle(milliseconds); };
const choose = async (selectElement, value) => { selectElement.value = value; selectElement.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
const toast = () => (find('site-code-toast').classList.contains('shown') ? find('site-code-toast-text').textContent : '');
const api = () => window.__tabazingSiteCode;
const styles = () => window.__tabazingSiteCss;
const asked = (action) => chrome.runtime.sendMessage.mock.calls.map(([message]) => message).filter((message) => message.action === action);
const names = () => findAll('site-code-rule-name-text').map((element) => element.textContent);
const editor = (language) => find(`site-code-${language}-editor-input`);

function load() {
  const attach = Element.prototype.attachShadow;
  root = null;
  const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (options) { root = attach.call(this, options); return root; });
  try { for (const source of SOURCES) new Function(source).call(globalThis); new Function(SOURCE)(); } finally { spy.mockRestore(); }
}
async function run(setup = {}) {
  if (!api()) load();
  api().run({ texts: TEXTS, rules: [...stored], hidden: [...hiddenStored], status, errors: {}, dir: 'ltr', lang: 'en', editId: '', command: '', ...setup });
  await settle(100);
}
// The background's part: it keeps the rules and answers with them.
async function background(message) {
  const answer = (extra = {}) => ({ rules: [...stored], hidden: [...hiddenStored], status, errors: {}, ...extra });
  const index = stored.findIndex((rule) => rule.id === (message.id || (message.rule && message.rule.id)));
  switch (message.action) {
    case 'save': {
      const rule = RULE(message.rule.id || `rule${stored.length + 1}`, message.rule.name || 'localhost:3000', message.rule);
      if (index >= 0) stored[index] = rule; else stored.push(rule);
      return answer({ rule });
    }
    case 'toggle': stored[index] = { ...stored[index], enabled: message.enabled }; return answer({ rule: stored[index] });
    case 'remove': return answer({ removed: { rule: stored.splice(index, 1)[0], index } });
    case 'restore': stored.splice(message.index, 0, message.rule); return answer({ rule: message.rule });
    case 'hidden-toggle': hiddenStored = hiddenStored.map((rule) => (rule.id === message.id ? { ...rule, enabled: message.enabled } : rule)); return answer();
    case 'hidden-remove': hiddenStored = hiddenStored.filter((rule) => rule.id !== message.id); return answer();
    case 'hidden-edit': {
      if (message.selector.includes('main')) return answer({ ok: false });
      hiddenStored = hiddenStored.map((rule) => (rule.id === message.id ? { ...rule, selector: message.selector } : rule));
      return answer({ hiddenRule: hiddenStored.find((rule) => rule.id === message.id) });
    }
    case 'hidden-remove-site': hiddenStored = []; return answer();
    case 'run': return { ok: status.canRunNow, reason: status.canRunNow ? undefined : 'reload', ...answer() };
    default: return answer();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => setTimeout(() => callback(performance.now()), 16));
  chrome.runtime.sendMessage.mockImplementation(background);
  stored = [RULE('first1', 'Bigger text', { css: 'body { font-size: 20px }' }), RULE('second2', 'Hide ads', { css: '.ad { display: none }', js: 'console.log(1)' })];
  status = { permission: true, usable: true, needsSwitch: true, canRunNow: true };
  hiddenStored = [];
  document.body.innerHTML = '<p data-testid="text">Hello</p><input data-testid="page-input">';
});
afterEach(() => {
  api()?.stop();
  styles()?.stop();
  for (const name of ['__tabazingSiteCode', '__tabazingSiteCss', '__tabazingSiteCodeMatch', '__tabazingCodeEditor', 'acorn']) delete globalThis[name];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the list of the page’s rules', () => {
  it('opens on them, the first focused; ↓ ↑ Home End move, Space turns one off, Delete deletes it with an Undo', async () => {
    stored.push(RULE('third3', 'Third'));
    await run();
    expect(find('site-code-title').textContent).toBe('Site CSS & JS');
    expect(names()).toEqual(['Bigger text', 'Hide ads', 'Third']);
    expect(findAll('site-code-rule-badge-js')).toHaveLength(1);
    expect(focused()).toBe(findAll('site-code-rule-main')[0]);
    await keyDown('ArrowDown');
    expect(focused()).toBe(findAll('site-code-rule-main')[1]);
    await keyDown('End');
    expect(focused()).toBe(findAll('site-code-rule-main')[2]);
    await keyDown('Home');
    await keyDown(' ');
    expect(asked('toggle')).toEqual([expect.objectContaining({ id: 'first1', enabled: false })]);
    expect(findAll('site-code-rule-toggle')[0].checked).toBe(false);
    await keyDown('Delete');
    expect(names()).toEqual(['Hide ads', 'Third']);
    expect(toast()).toBe('Deleted “Bigger text”');
    await click(find('site-code-toast-undo'));
    expect(asked('restore')).toEqual([expect.objectContaining({ index: 0 })]);
    expect(names()).toEqual(['Bigger text', 'Hide ads', 'Third']);
  });

  it('keys pressed in the panel don’t reach the page; Esc closes it, the focus back where it was', async () => {
    const pageInput = document.querySelector('[data-testid="page-input"]');
    pageInput.focus();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    await run();
    await keyDown('ArrowDown');
    expect(heard).not.toHaveBeenCalled();
    await keyDown('Escape');
    expect(api().opened).toBe(false);
    expect(document.activeElement).toBe(pageInput);
    document.removeEventListener('keydown', heard);
  });
});

describe('the elements kept hidden on the site', () => {
  const HIDDEN = (id, selector, fields = {}) => ({ id, scope: 'site', target: PAGE, selector, label: { tag: 'div', text: 'Cookie banner' }, enabled: true, created: Date.UTC(2025, 0, 2, 10, 30), ...fields });
  const rows = () => findAll('site-code-hidden-rule');

  it('aren’t shown when there are none', async () => {
    await run();
    expect(find('site-code-hidden').hidden).toBe(true);
  });

  it('show each one’s selector, what it was, its scope, when it was hidden, and whether it is on this page', async () => {
    document.body.innerHTML += '<div id="banner">Cookie banner</div>';
    hiddenStored = [HIDDEN('one1', '#banner'), HIDDEN('two2', '.gone', { scope: 'page', target: `${PAGE}/` }), HIDDEN('three3', '.elsewhere', { scope: 'page', target: `${PAGE}/other` })];
    await run();
    expect(find('site-code-hidden').hidden).toBe(false);
    expect(find('site-code-hidden-title').textContent).toBe('hiddenTitle');
    expect(findAll('site-code-hidden-selector').map((element) => element.textContent)).toEqual(['#banner', '.gone', '.elsewhere']);
    expect(find('site-code-hidden-label', rows()[0]).textContent).toBe('<div> “Cookie banner”');
    expect(find('site-code-hidden-at', rows()[0]).textContent).toMatch(/2025/);
    // (found here: no mark; a rule for this page that finds nothing: marked; a rule for another page: not looked for)
    expect(rows().map((row) => !!find('site-code-hidden-not-found', row))).toEqual([false, true, false]);
  });

  it('turn off, are removed one by one or all at once, the background told', async () => {
    hiddenStored = [HIDDEN('one1', '#banner'), HIDDEN('two2', '.ad')];
    await run();
    const toggle = find('site-code-hidden-toggle', rows()[0]);
    expect(toggle.getAttribute('aria-label')).toBe('hiddenToggle');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(asked('hidden-toggle')).toEqual([expect.objectContaining({ id: 'one1', enabled: false })]);
    expect(rows()[0].classList.contains('off')).toBe(true);
    await click(find('site-code-hidden-remove', rows()[1]));
    expect(asked('hidden-remove')).toEqual([expect.objectContaining({ id: 'two2' })]);
    expect(rows()).toHaveLength(1);
    await click(find('site-code-hidden-remove-all'));
    expect(asked('hidden-remove-site')).toHaveLength(1);
    expect(find('site-code-hidden').hidden).toBe(true);
  });

  it('have their selector edited in place: Enter saves, Esc cancels, one that isn’t valid is refused', async () => {
    hiddenStored = [HIDDEN('one1', '#banner')];
    await run();
    await click(find('site-code-hidden-edit'));
    const input = find('site-code-hidden-selector-input');
    expect(focused()).toBe(input);
    await type(input, 'div[');
    await keyDown('Enter', input);
    expect(asked('hidden-edit')).toHaveLength(0);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(toast()).toBe('hiddenBadSelector');
    await type(input, 'main .banner');
    await keyDown('Enter', input);
    expect(asked('hidden-edit')).toHaveLength(1);
    expect(find('site-code-hidden-selector-input')).toBe(input);
    await type(input, '.banner');
    await keyDown('Enter', input);
    expect(asked('hidden-edit').at(-1)).toEqual(expect.objectContaining({ id: 'one1', selector: '.banner' }));
    expect(find('site-code-hidden-selector').textContent).toBe('.banner');
    expect(focused()).toBe(find('site-code-hidden-edit'));
    await click(find('site-code-hidden-edit'));
    await keyDown('Escape', find('site-code-hidden-selector-input'));
    expect(find('site-code-hidden-selector-input')).toBeNull();
    expect(api().opened).toBe(true);
  });
});

describe('editing a rule', () => {
  it('a new one applies to this site; whether it applies to this page and to a link tried shows as it is written', async () => {
    await run({ command: 'new' });
    expect(find('site-code-target').value).toBe(PAGE);
    expect(find('site-code-matches').dataset.state).toBe('yes');
    await choose(find('site-code-scope'), 'regex');
    await type(find('site-code-target'), '([a-');
    expect(find('site-code-matches').dataset.state).toBe('bad');
    expect(find('site-code-matches-text').textContent).toMatch(/^Not a regular expression: /);
    await type(find('site-code-target'), '/shop');
    expect(find('site-code-matches').dataset.state).toBe('no');
    await click(find('site-code-try-toggle'));
    await type(find('site-code-try-input'), 'localhost:3000/shop/1');
    expect(find('site-code-try-status').dataset.state).toBe('yes');
  });

  it('CSS shows on the page as it is typed, and goes when the change is discarded', async () => {
    await run({ command: 'new' });
    await type(editor('css'), 'p { color: red }', 300);
    expect(styles().applied()).toEqual(['draft']);
    await click(find('site-code-back'));
    expect(find('site-code-confirm').hidden).toBe(false); // (it asks first: not saved)
    await click(find('site-code-confirm-discard'));
    expect(styles().applied()).toEqual([]);
    expect(names()).toEqual(['Bigger text', 'Hide ads']);
  });

  it('Ctrl+S saves it (named after its site when it has no name) and says so', async () => {
    await run({ command: 'new' });
    await type(find('site-code-name'), 'Readable');
    await type(editor('css'), 'p { line-height: 1.6 }');
    editor('css').focus();
    const event = await keyDown('s', editor('css'), { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(asked('save')).toEqual([expect.objectContaining({ rule: expect.objectContaining({ name: 'Readable', scope: 'site', target: PAGE, css: 'p { line-height: 1.6 }', enabled: true }) })]);
    expect(toast()).toBe('Saved “Readable”');
    expect(find('site-code-delete').hidden).toBe(false);
  });

  it('JS: a syntax error is listed with its line, and its line marked; clicking it goes there', async () => {
    await run({ editId: 'second2' });
    await click(find('site-code-tab-js'));
    await type(editor('js'), 'const a = 1;\nconst = 2;', 400);
    const problems = findAll('site-code-problem-text').map((element) => element.textContent);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^Line 2: Unexpected token/);
    expect(findAll('site-code-js-editor-error-line').map((element) => element.dataset.line)).toEqual(['2']);
    await click(find('site-code-problem'));
    expect(editor('js').selectionStart).toBe('const a = 1;\n'.length + 6);
  });

  it('scripts not allowed yet: the JS tab says how, and its button asks; Run now waits until they are', async () => {
    status = { permission: false, usable: false, needsSwitch: true, canRunNow: false };
    await run({ editId: 'second2' });
    await click(find('site-code-tab-js'));
    expect(find('site-code-setup').hidden).toBe(false);
    expect(find('site-code-setup-title').textContent).toBe('Allow scripts');
    expect(find('site-code-run').hidden).toBe(true);
    await click(find('site-code-setup-button'));
    expect(asked('setup')).toHaveLength(1);
  });

  it('Run now runs the script as it is in the editor; where it can’t at once, it offers a reload', async () => {
    await run({ editId: 'second2' });
    await click(find('site-code-tab-js'));
    expect(find('site-code-setup').hidden).toBe(true);
    await type(editor('js'), 'document.title = "x"');
    await click(find('site-code-run'));
    expect(asked('run')).toEqual([expect.objectContaining({ js: 'document.title = "x"', rule: expect.objectContaining({ id: 'second2' }) })]);
    expect(toast()).toBe('Ran on this page');
    status = { ...status, canRunNow: false };
    await run({ editId: 'second2' });
    await click(find('site-code-confirm-discard'));
    await click(find('site-code-tab-js'));
    expect(find('site-code-run').disabled).toBe(true);
  });

  it('an error the script threw on this page shows in its editor, with its line', async () => {
    await run({ editId: 'second2' });
    chrome.runtime.onMessage._emit({ type: 'tabazing:site-code', action: 'error', error: { rule: 'second2', message: 'x is not defined', line: 3, column: 1 } });
    await settle();
    expect(find('site-code-failed').hidden).toBe(false);
    expect(find('site-code-failed-message').textContent).toBe('Line 3: x is not defined');
  });
});

describe('the code editor', () => {
  const at = (input, start, end = start) => { input.focus(); input.setSelectionRange(start, end); };

  it('Tab indents and Shift+Tab outdents the selected lines; brackets close as they are typed; Enter between them indents', async () => {
    await run({ command: 'new' });
    const input = editor('css');
    await type(input, 'a\nb');
    at(input, 0, 3);
    await keyDown('Tab', input);
    expect(input.value).toBe('  a\n  b');
    await keyDown('Tab', input, { shiftKey: true });
    expect(input.value).toBe('a\nb');
    at(input, 3);
    await keyDown('{', input);
    expect(input.value).toBe('a\nb{}');
    await keyDown('Enter', input);
    expect(input.value).toBe('a\nb{\n  \n}');
    expect(input.selectionStart).toBe('a\nb{\n  '.length);
  });

  it('Ctrl+/ comments lines in and out; Ctrl+F finds, counting', async () => {
    await run({ command: 'new' });
    await click(find('site-code-tab-js'));
    const input = editor('js');
    await type(input, 'run();\nrun();');
    at(input, 0, input.value.length);
    await keyDown('/', input, { ctrlKey: true });
    expect(input.value).toBe('// run();\n// run();');
    await keyDown('/', input, { ctrlKey: true });
    expect(input.value).toBe('run();\nrun();');
    at(input, 0);
    await keyDown('f', input, { ctrlKey: true });
    const findInput = find('site-code-js-editor-find-input');
    expect(find('site-code-js-editor-find').hidden).toBe(false);
    await type(findInput, 'run');
    expect(find('site-code-js-editor-find-count').textContent).toBe('1 of 2');
    await keyDown('Enter', findInput);
    expect(find('site-code-js-editor-find-count').textContent).toBe('2 of 2');
    await keyDown('Escape', findInput);
    expect(find('site-code-js-editor-find').hidden).toBe(true);
  });

  it('marks CSS that isn’t closed; the code is always left to right, in a right-to-left page', async () => {
    await run({ command: 'new', dir: 'rtl' });
    expect(find('site-code-root').dir).toBe('rtl');
    expect(find('site-code-css-editor').dir).toBe('ltr');
    await type(editor('css'), 'p { color: red', 400);
    expect(findAll('site-code-problem-text').map((element) => element.textContent)).toEqual(['Line 1: A block isn’t closed']);
  });
});
