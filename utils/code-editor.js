// A code editor for Site CSS & JS (classic script, no imports → globalThis.__tabazingCodeEditor), small enough to put in a
// page with the editor panel (site-code.js): a <textarea> (so typing, undo, IME, spell checking off and screen readers work as
// in any text field) over a highlighted copy of its text, with line numbers, Tab / Shift+Tab indenting, brackets and quotes
// closed as they are typed, Ctrl+/ commenting lines in and out, Ctrl+S saving, Ctrl+F finding, and the code's errors marked
// (JS: utils/vendor/acorn.js parses it, as the page can't be asked to; CSS: a scan for what isn't closed, and the browser's
// CSS.supports for each property and value). The code is always left to right, in a page of any direction.
(() => {
  if (globalThis.__tabazingCodeEditor) return;

  const INDENT = '  ';
  const HIGHLIGHT_MAX = 120_000; // characters highlighted at most (longer code is shown plain)
  const CHECK_MILLISECONDS = 350;
  const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  const CLOSERS = new Set([')', ']', '}']);

  // ---------------------------------------------------------------- highlighting: [start, end, kind] ranges
  const JS_KEYWORDS = new Set(('async await break case catch class const continue debugger default delete do else export extends finally for from function '
    + 'get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield').split(' '));
  const JS_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
  const JS_NUMBER = /0[xX][\da-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y;
  const JS_NAME = /[A-Za-z_$\u00a0-\uffff][\w$\u00a0-\uffff]*/y;
  const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

  function toEnd(code, from, close) {
    const at = code.indexOf(close, from);
    return at < 0 ? code.length : at + close.length;
  }
  function quoted(code, from, quote, multiline) {
    let i = from + 1;
    while (i < code.length) {
      const char = code[i];
      if (char === '\\') { i += 2; continue; }
      if (char === quote) return i + 1;
      if (char === '\n' && !multiline) return i;
      i++;
    }
    return code.length;
  }
  function tokensJs(code) {
    const out = [];
    let i = 0, previous = ''; // the last token that wasn't a space or a comment ('' at the start)
    while (i < code.length) {
      const char = code[i], next = code[i + 1];
      let end = i + 1, kind = '';
      if (char === '/' && next === '/') { end = toEnd(code, i, '\n'); if (code[end - 1] === '\n') end--; kind = 'comment'; }
      else if (char === '/' && next === '*') { end = toEnd(code, i + 2, '*/'); kind = 'comment'; }
      else if (char === '"' || char === "'") { end = quoted(code, i, char, false); kind = 'string'; }
      else if (char === '`') { end = quoted(code, i, char, true); kind = 'string'; }
      else if (char === '/' && (!previous || REGEX_AFTER.has(previous) || /^[^\w$)\]}]$/.test(previous))) {
        let j = i + 1, inClass = false;
        for (; j < code.length && code[j] !== '\n'; j++) {
          if (code[j] === '\\') { j++; continue; }
          if (code[j] === '[') inClass = true; else if (code[j] === ']') inClass = false;
          else if (code[j] === '/' && !inClass) break;
        }
        if (code[j] === '/') { end = j + 1; while (/[a-z]/i.test(code[end] || '')) end++; kind = 'regex'; } else kind = 'punctuation';
      } else if (/\s/.test(char)) { end = i + 1; while (end < code.length && /\s/.test(code[end])) end++; }
      else if (/\d/.test(char) || (char === '.' && /\d/.test(next || ''))) { JS_NUMBER.lastIndex = i; const found = JS_NUMBER.exec(code); end = found && found[0] ? i + found[0].length : i + 1; kind = 'number'; }
      else if ((JS_NAME.lastIndex = i, JS_NAME.test(code))) {
        end = JS_NAME.lastIndex;
        const word = code.slice(i, end);
        const before = code.slice(0, i).trimEnd().slice(-1);
        if (before === '.' && !(code[i - 1] === '.' && code[i - 2] === '.')) kind = /^\s*\(/.test(code.slice(end, end + 40)) ? 'function' : 'property';
        else if (JS_KEYWORDS.has(word)) kind = 'keyword';
        else if (JS_LITERALS.has(word)) kind = 'literal';
        else if (/^\s*(=\s*(async\s*)?(\([^)]*\)|\w+)\s*=>|\()/.test(code.slice(end, end + 80))) kind = 'function';
        else if (/^[A-Z]/.test(word)) kind = 'type';
        previous = word;
      } else kind = 'punctuation';
      if (kind === 'punctuation') previous = char;
      else if (kind === 'string' || kind === 'number' || kind === 'regex') previous = 'x';
      if (kind) out.push([i, end, kind]);
      i = end;
    }
    return out;
  }
  // Where each CSS statement inside a block ends: '{' (a rule: its prelude is a selector) or ';' / '}' (a declaration).
  function tokensCss(code) {
    const out = [];
    let i = 0, depth = 0, statement = null; // statement: 'selector', 'property', 'value' or null (not started)
    const statementKind = (from) => {
      let j = from;
      while (j < code.length) {
        const char = code[j];
        if (char === '/' && code[j + 1] === '*') { j = toEnd(code, j + 2, '*/'); continue; }
        if (char === '"' || char === "'") { j = quoted(code, j, char, false); continue; }
        if (char === '{') return 'selector';
        if (char === ';' || char === '}') return depth > 0 ? 'property' : 'selector';
        j++;
      }
      return depth > 0 ? 'property' : 'selector';
    };
    while (i < code.length) {
      const char = code[i], next = code[i + 1];
      let end = i + 1, kind = '';
      if (char === '/' && next === '*') { end = toEnd(code, i + 2, '*/'); kind = 'comment'; }
      else if (/\s/.test(char)) { while (end < code.length && /\s/.test(code[end])) end++; }
      else {
        if (!statement && !'{};'.includes(char)) statement = statementKind(i);
        if (char === '"' || char === "'") { end = quoted(code, i, char, false); kind = 'string'; }
        else if (char === '{') { depth++; statement = null; kind = 'punctuation'; }
        else if (char === '}') { depth = Math.max(0, depth - 1); statement = null; kind = 'punctuation'; }
        else if (char === ';') { statement = null; kind = 'punctuation'; }
        else if (char === ':' && statement === 'property') { statement = 'value'; kind = 'punctuation'; }
        else if (char === '@') { const found = /@[\w-]+/y; found.lastIndex = i; end = found.test(code) ? found.lastIndex : i + 1; kind = 'atrule'; }
        else if (statement === 'value') {
          const found = /#[\da-fA-F]{3,8}\b|!\s*important\b|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?(?:%|[a-zA-Z]+)?|[\w-]+(?=\()|[\w-]+|[(),/]/y;
          found.lastIndex = i;
          const text = found.exec(code);
          if (text && text[0]) {
            end = i + text[0].length;
            const word = text[0];
            kind = word[0] === '#' ? 'color' : word[0] === '!' ? 'keyword' : /^[-+.\d]/.test(word) && /\d/.test(word) ? 'number' : code[end] === '(' ? 'function' : /^[(),/]$/.test(word) ? 'punctuation' : 'value';
          }
        } else if (statement === 'property') {
          const found = /[\w-]+/y;
          found.lastIndex = i;
          if (found.test(code)) { end = found.lastIndex; kind = 'property'; }
        } else {
          const found = /[^\s{};,"'/]+/y;
          found.lastIndex = i;
          if (found.test(code)) end = found.lastIndex;
          kind = 'selector';
        }
      }
      if (kind) out.push([i, end, kind]);
      i = end;
    }
    return out;
  }
  const tokensOf = (code, language) => (code.length > HIGHLIGHT_MAX ? [] : language === 'css' ? tokensCss(code) : tokensJs(code));

  // ---------------------------------------------------------------- checking
  const lineColumn = (code, offset) => {
    const before = code.slice(0, offset);
    const line = before.split('\n').length;
    return { line, column: offset - before.lastIndexOf('\n') };
  };
  /**
   * JS's syntax errors (the code as the body of an async function, as it runs): [{ line, column, offset, kind: 'syntax',
   * message (the parser's, in English) }], none when acorn isn't there.
   */
  function checkJs(code) {
    const acorn = globalThis.acorn;
    if (!acorn || typeof acorn.parse !== 'function' || !code.trim()) return [];
    try {
      acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true, allowHashBang: true });
      return [];
    } catch (error) {
      if (!error || !error.loc) return [];
      const offset = Number.isInteger(error.pos) ? error.pos : 0;
      return [{ line: error.loc.line, column: error.loc.column + 1, offset, kind: 'syntax', message: String(error.message || '').replace(/\s*\(\d+:\d+\)$/, '') }];
    }
  }
  const DECLARATION_AT_RULES = /^@(font-face|page|property|counter-style|font-feature-values|font-palette-values|view-transition|position-try|-?\w*-?viewport)\b/i;
  /**
   * CSS's problems: [{ line, column, offset, kind, name }] — kind 'comment' / 'string' (not closed), 'brace' (a } with no {),
   * 'block' (a { not closed), 'colon' (a declaration without one), 'property' (a property the browser doesn't know; name is
   * it), 'value' (a value it doesn't take for that property; name is the property).
   */
  function checkCss(code) {
    const problems = [];
    const at = (offset, kind, name = '') => { problems.push({ ...lineColumn(code, offset), offset, kind, name }); };
    const supports = globalThis.CSS && typeof globalThis.CSS.supports === 'function' ? globalThis.CSS.supports.bind(globalThis.CSS) : null;
    const stack = []; // the open blocks' preludes
    let start = 0, text = '';
    const declaration = (end) => {
      const raw = text.trim();
      text = '';
      if (!raw || !stack.length) return;
      const parent = stack[stack.length - 1];
      if (stack.some((prelude) => DECLARATION_AT_RULES.test(prelude)) || /^@/.test(parent)) return; // (descriptors; or rules in @media, @supports…)
      const offset = start + (code.slice(start, end).length - code.slice(start, end).trimStart().length);
      const colon = raw.indexOf(':');
      if (colon < 0) { if (!/^@/.test(raw)) at(offset, 'colon', raw.slice(0, 40)); return; }
      const name = raw.slice(0, colon).trim(), value = raw.slice(colon + 1).replace(/!\s*important\s*$/i, '').trim();
      if (!supports || /^--/.test(name) || /^-\w/.test(name) || !/^[a-z-]+$/i.test(name) || !value) return;
      if (supports(name, value)) return;
      at(offset, supports(name, 'inherit') ? 'value' : 'property', name);
    };
    let i = 0;
    while (i < code.length) {
      const char = code[i];
      if (char === '/' && code[i + 1] === '*') {
        const close = code.indexOf('*/', i + 2);
        if (close < 0) { at(i, 'comment'); break; }
        text += ' ';
        i = close + 2;
        continue;
      }
      if (char === '"' || char === "'") {
        const end = quoted(code, i, char, false);
        if (code[end - 1] !== char || end === i + 1) { at(i, 'string'); }
        if (!text.trim()) start = i;
        text += code.slice(i, end);
        i = end;
        continue;
      }
      if (char === '{') { stack.push(text.trim()); text = ''; i++; start = i; continue; }
      if (char === ';') { declaration(i); i++; start = i; continue; }
      if (char === '}') {
        if (!stack.length) at(i, 'brace');
        else { declaration(i); stack.pop(); }
        text = '';
        i++;
        start = i;
        continue;
      }
      if (!text.trim() && !/\s/.test(char)) start = i;
      text += char;
      i++;
    }
    if (stack.length) at(code.length, 'block');
    return problems.slice(0, 50);
  }

  // ---------------------------------------------------------------- the style
  const STYLE = `
    .code-editor { --code-line: 20px; --code-pad: 10px; position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); min-height: 160px; height: 100%;
      border: 1px solid var(--line); border-radius: 11px; background: var(--code-background); overflow: hidden; direction: ltr; text-align: start; unicode-bidi: isolate;
      --code-background: #fbfcfd; --code-gutter: #f1f4f7; --code-text: #1e2a36; --code-muted: #8a97a5; --code-comment: #6b7a89; --code-keyword: #a626a4; --code-string: #3c8a2e;
      --code-number: #b35d00; --code-function: #2563eb; --code-property: #0e7490; --code-type: #b45309; --code-regex: #c2410c; --code-selector: #9d174d; --code-at: #7c3aed;
      --code-color: #be185d; --code-find: rgba(250, 204, 21, .45); --code-find-current: rgba(249, 115, 22, .55); --code-error: #dc2626; --code-error-soft: rgba(220, 38, 38, .1);
      --code-selection: rgba(37, 99, 235, .22); }
    @media (prefers-color-scheme: dark) { .code-editor { --code-background: #0f151c; --code-gutter: #141c25; --code-text: #e3e9ef; --code-muted: #5f6f80; --code-comment: #7d8b99;
      --code-keyword: #d7a2f5; --code-string: #a5d98b; --code-number: #f6b26b; --code-function: #7fb4ff; --code-property: #67d4e8; --code-type: #f5c77e; --code-regex: #fb9a6c;
      --code-selector: #f49ac1; --code-at: #c4a8ff; --code-color: #f9a8d4; --code-find: rgba(250, 204, 21, .3); --code-find-current: rgba(249, 115, 22, .5); --code-error: #f87171;
      --code-error-soft: rgba(248, 113, 113, .14); --code-selection: rgba(96, 165, 250, .3); } }
    .code-editor:focus-within { border-color: color-mix(in srgb, var(--accent) 60%, transparent); box-shadow: 0 0 0 3px var(--accent-soft); }
    .code-gutter { position: relative; overflow: hidden; background: var(--code-gutter); border-inline-end: 1px solid var(--line); min-width: 40px; user-select: none; }
    .code-gutter-lines { margin: 0; padding: var(--code-pad) 8px var(--code-pad) 10px; font: 12px/var(--code-line) ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace;
      color: var(--code-muted); text-align: end; white-space: pre; will-change: transform; }
    .code-gutter-mark { position: absolute; inset-inline: 0; height: var(--code-line); background: var(--code-error-soft); box-shadow: inset 3px 0 0 var(--code-error); }
    .code-area { position: relative; overflow: hidden; min-height: 0; }
    .code-layer { position: absolute; inset-block-start: 0; inset-inline-start: 0; min-width: 100%; will-change: transform; pointer-events: none; }
    .code-highlight, .code-input { margin: 0; padding: var(--code-pad) 14px var(--code-pad) 10px; border: 0; font: 12.5px/var(--code-line) ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace;
      letter-spacing: 0; tab-size: 2; -moz-tab-size: 2; white-space: pre; word-wrap: normal; overflow-wrap: normal; font-variant-ligatures: none; text-transform: none; text-indent: 0; }
    .code-highlight { color: var(--code-text); min-height: 100%; }
    .code-input { position: absolute; inset: 0; width: 100%; height: 100%; resize: none; background: transparent; color: transparent; caret-color: var(--code-text);
      -webkit-text-fill-color: transparent; outline: none; overflow: auto; scrollbar-width: thin; z-index: 1; }
    .code-input::selection { background: var(--code-selection); color: transparent; -webkit-text-fill-color: transparent; }
    .code-input.plain { color: var(--code-text); -webkit-text-fill-color: currentColor; }
    .code-input::placeholder { color: var(--code-muted); -webkit-text-fill-color: var(--code-muted); }
    .code-line-mark { position: absolute; inset-inline: 0; height: var(--code-line); background: var(--code-error-soft); }
    .token-comment { color: var(--code-comment); font-style: italic; }
    .token-keyword { color: var(--code-keyword); }
    .token-literal, .token-number { color: var(--code-number); }
    .token-string { color: var(--code-string); }
    .token-regex { color: var(--code-regex); }
    .token-function { color: var(--code-function); }
    .token-property { color: var(--code-property); }
    .token-type { color: var(--code-type); }
    .token-selector { color: var(--code-selector); }
    .token-atrule { color: var(--code-at); }
    .token-color { color: var(--code-color); }
    .token-value { color: var(--code-text); }
    .token-punctuation { color: var(--code-muted); }
    .mark-find { background: var(--code-find); border-radius: 2px; }
    .mark-find-current { background: var(--code-find-current); border-radius: 2px; }
    .mark-error { text-decoration: underline wavy var(--code-error); text-decoration-skip-ink: none; text-underline-offset: 3px; }
    .code-find { position: absolute; inset-block-start: 6px; inset-inline-end: 10px; z-index: 2; display: flex; align-items: center; gap: 2px; padding: 4px; border-radius: 10px; border: 1px solid var(--line);
      background: var(--surface, #fff); box-shadow: 0 6px 20px rgba(15, 23, 42, .18); font: 12px/1.3 system-ui, sans-serif; color: var(--text); }
    .code-find-input { all: unset; box-sizing: border-box; width: 150px; height: 26px; padding: 0 8px; border-radius: 7px; background: var(--raised); font: 12px ui-monospace, Consolas, monospace; color: var(--text); }
    .code-find-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
    .code-find-count { min-width: 52px; padding: 0 6px; color: var(--muted); text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .code-find-count.none { color: var(--danger); }
    .code-find-button { all: unset; width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center; color: var(--muted); cursor: pointer; }
    .code-find-button:hover { background: var(--line); color: var(--text); }
    .code-find-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
    .code-find-button svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  `;

  // ---------------------------------------------------------------- the editor
  const SVG = 'http://www.w3.org/2000/svg';
  const FIND_ICONS = { previous: 'M4 10l4-4 4 4', next: 'M4 6l4 4 4-4', close: 'M4.5 4.5l7 7M11.5 4.5l-7 7' };
  const lineStart = (value, offset) => value.lastIndexOf('\n', offset - 1) + 1;
  const lineEnd = (value, offset) => { const at = value.indexOf('\n', offset); return at < 0 ? value.length : at; };

  /**
   * An editor: { element, input (its textarea), value, language, setLanguage, setProblems, problems(), focus, find, destroy }.
   * options: { language ('css' | 'js'), value, label (what it is called, for screen readers), placeholder, texts ({ find,
   * previous, next, close, count(current, total), none }), onInput(value), onSave(), onCheck(problems), testid (prefix:
   * 'code-editor') }. `document` is the one it is made in.
   */
  function create(options = {}) {
    const doc = options.document || document;
    const prefix = options.testid || 'code-editor';
    const texts = options.texts || {};
    let language = options.language === 'css' ? 'css' : 'js';
    let problems = [];
    let checkTimer = 0, frame = 0;
    let escaped = false; // Esc was pressed: Tab leaves the editor (until another key)
    const make = (tag, className, testid) => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (testid) element.dataset.testid = testid;
      return element;
    };
    const element = make('div', 'code-editor', prefix);
    element.dir = 'ltr';
    const gutter = make('div', 'code-gutter', `${prefix}-gutter`);
    gutter.setAttribute('aria-hidden', 'true');
    const gutterLines = make('pre', 'code-gutter-lines', `${prefix}-lines`);
    gutter.append(gutterLines);
    const area = make('div', 'code-area', `${prefix}-area`);
    const layer = make('div', 'code-layer', `${prefix}-layer`);
    layer.setAttribute('aria-hidden', 'true');
    const highlight = make('pre', 'code-highlight', `${prefix}-highlight`);
    layer.append(highlight);
    const input = make('textarea', 'code-input', `${prefix}-input`);
    input.spellcheck = false;
    input.wrap = 'off';
    input.dir = 'ltr';
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('aria-multiline', 'true');
    if (options.label) input.setAttribute('aria-label', options.label);
    if (options.placeholder) input.placeholder = options.placeholder;
    input.value = typeof options.value === 'string' ? options.value : '';
    area.append(layer, input);

    const findBar = make('div', 'code-find', `${prefix}-find`);
    findBar.hidden = true;
    findBar.setAttribute('role', 'search');
    const findInput = make('input', 'code-find-input', `${prefix}-find-input`);
    findInput.type = 'text';
    findInput.spellcheck = false;
    findInput.autocomplete = 'off';
    const findCount = make('span', 'code-find-count', `${prefix}-find-count`);
    findCount.setAttribute('aria-live', 'polite');
    const findButton = (name, label, action) => {
      const button = make('button', 'code-find-button', `${prefix}-find-${name}`);
      button.type = 'button';
      if (label) { button.setAttribute('aria-label', label); button.title = label; }
      const svg = doc.createElementNS(SVG, 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      const path = doc.createElementNS(SVG, 'path');
      path.setAttribute('d', FIND_ICONS[name]);
      svg.append(path);
      button.append(svg);
      button.addEventListener('click', action);
      return button;
    };
    if (texts.find) { findInput.setAttribute('aria-label', texts.find); findInput.placeholder = texts.find; }
    findBar.append(findInput, findCount, findButton('previous', texts.previous, () => findStep(-1)), findButton('next', texts.next, () => findStep(1)), findButton('close', texts.close, () => closeFind()));
    element.append(gutter, area, findBar);

    // -- drawing
    let findMatches = [], findIndex = -1;
    function marks() {
      const list = [];
      findMatches.forEach(([start, end], index) => list.push([start, end, index === findIndex ? 'mark-find-current' : 'mark-find']));
      for (const problem of problems) {
        const value = input.value;
        const start = Math.min(problem.offset ?? 0, value.length);
        let end = start;
        while (end < value.length && !/[\s;{}()]/.test(value[end])) end++;
        if (end === start) end = Math.min(value.length, start + 1);
        if (end > start) list.push([start, end, 'mark-error']);
      }
      return list;
    }
    function render() {
      frame = 0;
      const value = input.value;
      const tokens = tokensOf(value, language);
      input.classList.toggle('plain', value.length > HIGHLIGHT_MAX);
      const ranges = marks();
      const cuts = new Set([0, value.length]);
      for (const [start, end] of tokens) { cuts.add(start); cuts.add(end); }
      for (const [start, end] of ranges) { cuts.add(start); cuts.add(end); }
      const points = [...cuts].sort((a, b) => a - b);
      const fragment = doc.createDocumentFragment();
      let tokenIndex = 0;
      for (let p = 0; p < points.length - 1; p++) {
        const start = points[p], end = points[p + 1];
        if (end <= start) continue;
        while (tokenIndex < tokens.length && tokens[tokenIndex][1] <= start) tokenIndex++;
        const token = tokens[tokenIndex] && tokens[tokenIndex][0] <= start ? tokens[tokenIndex] : null;
        const classes = [];
        if (token) classes.push(`token-${token[2]}`);
        for (const [markStart, markEnd, kind] of ranges) if (markStart <= start && markEnd >= end) classes.push(kind);
        const text = value.slice(start, end);
        if (!classes.length) { fragment.append(text); continue; }
        const span = doc.createElement('span');
        span.className = classes.join(' ');
        span.textContent = text;
        fragment.append(span);
      }
      fragment.append('\n ');
      highlight.replaceChildren(fragment);
      const lines = value.split('\n').length;
      gutterLines.textContent = Array.from({ length: lines }, (unused, index) => index + 1).join('\n');
      for (const mark of gutter.querySelectorAll('.code-gutter-mark')) mark.remove();
      for (const mark of layer.querySelectorAll('.code-line-mark')) mark.remove();
      for (const problem of problems) {
        const top = `calc(var(--code-pad) + ${problem.line - 1} * var(--code-line))`;
        const gutterMark = make('div', 'code-gutter-mark', `${prefix}-error-line`);
        gutterMark.style.top = top;
        gutterMark.dataset.line = String(problem.line);
        gutter.append(gutterMark);
        const lineMark = make('div', 'code-line-mark', `${prefix}-error-mark`);
        lineMark.style.top = top;
        layer.prepend(lineMark);
      }
      sync();
    }
    const draw = () => { if (!frame) frame = (globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 0)))(render); };
    function sync() {
      layer.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
      gutterLines.style.transform = `translateY(${-input.scrollTop}px)`;
      for (const mark of gutter.querySelectorAll('.code-gutter-mark')) mark.style.translate = `0 ${-input.scrollTop}px`;
    }
    function check() {
      clearTimeout(checkTimer);
      problems = language === 'css' ? checkCss(input.value) : checkJs(input.value);
      draw();
      if (typeof options.onCheck === 'function') options.onCheck(problems.slice());
      return problems;
    }
    const checkSoon = () => { clearTimeout(checkTimer); checkTimer = setTimeout(check, CHECK_MILLISECONDS); };
    function changed() {
      if (!findBar.hidden) findAll(false);
      draw();
      checkSoon();
      if (typeof options.onInput === 'function') options.onInput(input.value);
    }

    // -- editing (as typing does, so Ctrl+Z takes it back)
    function replace(start, end, text, selectStart = start + text.length, selectEnd = selectStart) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(start, end);
      let done = false;
      try { done = doc.execCommand('insertText', false, text); } catch { done = false; }
      if (!done || input.value.slice(start, start + text.length) !== text) {
        input.setRangeText(text, start, end, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      input.setSelectionRange(selectStart, selectEnd);
    }
    // The lines the selection is on: [first line's start, last line's end].
    const selectedLines = () => {
      const value = input.value;
      let end = input.selectionEnd;
      if (end > input.selectionStart && value[end - 1] === '\n') end--;
      return [lineStart(value, input.selectionStart), lineEnd(value, end)];
    };
    function indent(outdent) {
      const value = input.value, { selectionStart, selectionEnd } = input;
      if (!outdent && selectionStart === selectionEnd) { replace(selectionStart, selectionEnd, INDENT); return; }
      if (!outdent && !value.slice(selectionStart, selectionEnd).includes('\n')) { replace(selectionStart, selectionEnd, INDENT); return; }
      const [start, end] = selectedLines();
      const lines = value.slice(start, end).split('\n');
      let firstShift = 0, total = 0;
      const next = lines.map((line, index) => {
        if (!outdent) { if (index === 0) firstShift = INDENT.length; total += INDENT.length; return line ? INDENT + line : line; }
        const remove = line.startsWith(INDENT) ? INDENT.length : line.startsWith('\t') || line.startsWith(' ') ? 1 : 0;
        if (index === 0) firstShift = -remove;
        total -= remove;
        return line.slice(remove);
      }).join('\n');
      if (next === value.slice(start, end)) return;
      const multiline = lines.length > 1;
      replace(start, end, next, multiline ? start : Math.max(start, selectionStart + firstShift), multiline ? start + next.length : Math.max(start, selectionEnd + total));
    }
    function newline() {
      const value = input.value, { selectionStart, selectionEnd } = input;
      const current = value.slice(lineStart(value, selectionStart), selectionStart);
      const spaces = /^[\t ]*/.exec(current)[0];
      const before = value.slice(0, selectionStart).trimEnd().slice(-1), after = value[selectionEnd];
      if ('{[('.includes(before) && before && after === PAIRS[before]) {
        const text = `\n${spaces}${INDENT}\n${spaces}`;
        replace(selectionStart, selectionEnd, text, selectionStart + spaces.length + INDENT.length + 1);
        return;
      }
      replace(selectionStart, selectionEnd, `\n${spaces}${'{[('.includes(before) && before ? INDENT : ''}`);
    }
    function toggleComment() {
      const value = input.value;
      if (language === 'css') {
        let { selectionStart: start, selectionEnd: end } = input;
        if (start === end) [start, end] = selectedLines();
        const text = value.slice(start, end);
        const inner = /^(\s*)\/\*\s?([\s\S]*?)\s?\*\/(\s*)$/.exec(text);
        const next = inner ? inner[1] + inner[2] + inner[3] : `/* ${text} */`;
        replace(start, end, next, start, start + next.length);
        return;
      }
      const [start, end] = selectedLines();
      const lines = value.slice(start, end).split('\n');
      const filled = lines.filter((line) => line.trim());
      const commented = filled.length > 0 && filled.every((line) => /^\s*\/\//.test(line));
      const margin = Math.min(...filled.map((line) => /^\s*/.exec(line)[0].length), Infinity);
      const next = lines.map((line) => {
        if (!line.trim()) return line;
        if (commented) return line.replace(/^(\s*)\/\/ ?/, '$1');
        return `${line.slice(0, margin === Infinity ? 0 : margin)}// ${line.slice(margin === Infinity ? 0 : margin)}`;
      }).join('\n');
      const single = lines.length === 1 && input.selectionStart === input.selectionEnd;
      const shift = next.length - (end - start);
      replace(start, end, next, single ? Math.max(start, input.selectionStart + shift) : start, single ? Math.max(start, input.selectionStart + shift) : start + next.length);
    }
    function typePair(char) {
      const value = input.value, { selectionStart, selectionEnd } = input;
      const next = value[selectionEnd] || '';
      if ((CLOSERS.has(char) || char === '"' || char === "'" || char === '`') && selectionStart === selectionEnd && next === char) {
        input.setSelectionRange(selectionStart + 1, selectionStart + 1); // (over the one closed for it)
        return true;
      }
      if (!PAIRS[char] || CLOSERS.has(char)) return false;
      if (selectionStart !== selectionEnd) {
        const text = value.slice(selectionStart, selectionEnd);
        replace(selectionStart, selectionEnd, char + text + PAIRS[char], selectionStart + 1, selectionEnd + 1);
        return true;
      }
      const previous = value[selectionStart - 1] || '';
      if (char === PAIRS[char] && /[\w$\\]/.test(previous)) return false; // (an apostrophe in a word, an escaped quote)
      if (next && /[\w$]/.test(next)) return false;
      replace(selectionStart, selectionEnd, char + PAIRS[char], selectionStart + 1);
      return true;
    }
    function backspace() {
      const value = input.value, { selectionStart, selectionEnd } = input;
      if (selectionStart !== selectionEnd || !selectionStart) return false;
      const before = value[selectionStart - 1], after = value[selectionStart];
      if (PAIRS[before] && PAIRS[before] === after) { replace(selectionStart - 1, selectionStart + 1, ''); return true; }
      const line = value.slice(lineStart(value, selectionStart), selectionStart);
      if (line && /^ +$/.test(line) && line.length % INDENT.length === 0) { replace(selectionStart - INDENT.length, selectionStart, ''); return true; }
      return false;
    }
    input.addEventListener('keydown', (event) => {
      const command = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        if (!findBar.hidden) { event.preventDefault(); closeFind(); return; }
        if (!escaped) { escaped = true; event.preventDefault(); return; } // (Tab leaves the editor now; Esc again goes on to the panel)
        return;
      }
      if (event.key === 'Tab' && !command && !event.altKey) {
        if (escaped) return;
        event.preventDefault();
        indent(event.shiftKey);
        return;
      }
      escaped = false;
      if (command && (event.key === 's' || event.key === 'S')) { event.preventDefault(); if (typeof options.onSave === 'function') options.onSave(); return; }
      if (command && (event.key === 'f' || event.key === 'F')) { event.preventDefault(); openFind(); return; }
      if (command && (event.key === '/' || event.code === 'Slash')) { event.preventDefault(); toggleComment(); return; }
      if (command || event.altKey) return;
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); newline(); return; }
      if (event.key === 'Backspace') { if (backspace()) event.preventDefault(); return; }
      if (event.key.length === 1 && typePair(event.key)) event.preventDefault();
    });
    input.addEventListener('input', changed);
    input.addEventListener('scroll', sync);
    input.addEventListener('blur', () => { escaped = false; });

    // -- finding
    function findAll(move = true) {
      const query = findInput.value;
      const value = input.value;
      findMatches = [];
      if (query) {
        const lower = value.toLowerCase(), needle = query.toLowerCase();
        for (let at = lower.indexOf(needle); at >= 0 && findMatches.length < 5000; at = lower.indexOf(needle, at + needle.length)) findMatches.push([at, at + needle.length]);
      }
      if (move || findIndex >= findMatches.length) {
        const caret = input.selectionStart;
        findIndex = findMatches.length ? Math.max(0, findMatches.findIndex(([start]) => start >= caret)) : -1;
      }
      showCount();
      draw();
    }
    function showCount() {
      const none = !!findInput.value && !findMatches.length;
      findCount.classList.toggle('none', none);
      findCount.textContent = !findInput.value ? '' : none ? (texts.none || '0') : typeof texts.count === 'function' ? texts.count(findIndex + 1, findMatches.length) : `${findIndex + 1}/${findMatches.length}`;
    }
    function reveal() {
      const match = findMatches[findIndex];
      if (!match) return;
      input.setSelectionRange(match[0], match[1]);
      const { line } = lineColumn(input.value, match[0]);
      const lineHeight = 20;
      const top = (line - 1) * lineHeight;
      if (top < input.scrollTop || top > input.scrollTop + input.clientHeight - lineHeight * 2) input.scrollTop = Math.max(0, top - input.clientHeight / 3);
      sync();
    }
    function findStep(direction) {
      if (!findMatches.length) return;
      findIndex = (findIndex + direction + findMatches.length) % findMatches.length;
      showCount();
      draw();
      reveal();
    }
    function openFind() {
      findBar.hidden = false;
      const selected = input.value.slice(input.selectionStart, input.selectionEnd);
      if (selected && !selected.includes('\n')) findInput.value = selected;
      findInput.focus();
      findInput.select();
      findAll(true);
    }
    function closeFind() {
      findBar.hidden = true;
      findMatches = [];
      findIndex = -1;
      draw();
      const match = input.selectionStart;
      input.focus({ preventScroll: true });
      input.setSelectionRange(match, input.selectionEnd);
    }
    findInput.addEventListener('input', () => { findAll(true); reveal(); });
    findInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); findStep(event.shiftKey ? -1 : 1); }
      else if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
      else if ((event.ctrlKey || event.metaKey) && (event.key === 'f' || event.key === 'F')) { event.preventDefault(); findInput.select(); }
    });

    render();
    check();
    return {
      element, input,
      get value() { return input.value; },
      set value(text) { input.value = typeof text === 'string' ? text : ''; input.scrollTop = 0; input.scrollLeft = 0; if (!findBar.hidden) findAll(false); render(); check(); },
      get language() { return language; },
      setLanguage(next) { language = next === 'css' ? 'css' : 'js'; render(); check(); },
      /** Check the code now (else it is checked a moment after typing stops). */
      check,
      problems: () => problems.slice(),
      /** Put the caret at a line (and column), shown. */
      goTo(line, column = 1) {
        const lines = input.value.split('\n');
        const index = Math.max(0, Math.min(lines.length - 1, line - 1));
        const offset = lines.slice(0, index).reduce((sum, text) => sum + text.length + 1, 0) + Math.max(0, Math.min(lines[index].length, column - 1));
        input.focus({ preventScroll: true });
        input.setSelectionRange(offset, offset);
        input.scrollTop = Math.max(0, index * 20 - input.clientHeight / 3);
        sync();
      },
      focus: () => input.focus({ preventScroll: true }),
      find: openFind,
      destroy() { clearTimeout(checkTimer); element.remove(); },
    };
  }

  globalThis.__tabazingCodeEditor = Object.freeze({ create, STYLE, checkCss, checkJs, tokensJs, tokensCss });
})();
