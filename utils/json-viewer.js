// The JSON viewer's rules, without a page: which documents are JSON, reading them (numbers kept exactly as written), where
// invalid JSON goes wrong, the paths of values in JavaScript / JSONPath / jq form, what a string looks like (a link, a colour, a
// date), the tree's rows as they are shown (folded, filtered to search matches), where each row sits on screen and the search.
// A classic script: json-viewer.js (in pages) reads it from globalThis.__tabazingJsonRules, tests import it for that.
(() => {
  // application/json, text/json, application/x-json and the +json kinds (application/ld+json, application/problem+json, …).
  // hotkey.js holds a copy of it (it can't import): tests/utils/json-viewer.test.js checks they agree.
  const JSON_TYPE = /^(?:application|text)\/(?:[\w.-]+\+)?(?:x-)?json$/i;
  const isJsonType = (contentType) => JSON_TYPE.test(String(contentType || '').trim());
  // text/plain is a JSON document only when all of it is an object or an array.
  const looksLikeJson = (text) => /^\s*[[{]/.test(String(text).slice(0, 4096));

  // How many children a container shows before a "Show more" row, and how many each "Show more" adds.
  const CHILD_STEP = 100000;
  // Expanding everything stops at the level whose rows would pass this many (it says so).
  const ROW_BUDGET = 200000;
  // A string longer than this shows its start and a button for the rest.
  const LONG_STRING = 300;
  // Search stops after this many matches (it says "10,000+").
  const MATCH_LIMIT = 10000;

  const isRaw = (value) => typeof JSON.isRawJSON === 'function' && JSON.isRawJSON(value);
  const isContainer = (value) => value !== null && typeof value === 'object' && !isRaw(value);
  /** 'object', 'array', 'string', 'number' (raw numbers too), 'boolean' or 'null'. */
  function kindOf(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (isRaw(value)) return 'number';
    return typeof value === 'object' ? 'object' : typeof value;
  }
  // A number as the source wrote it, when it was kept (see parseJson), else as JavaScript writes it.
  const numberText = (value) => (isRaw(value) ? value.rawJSON : String(value));
  /** A primitive as it reads in the tree and is copied as a value (strings without their quotes). */
  const valueText = (value) => (typeof value === 'string' ? value : value === null ? 'null' : kindOf(value) === 'number' ? numberText(value) : String(value));

  // A number whose significant digits are more than a double holds, and which JavaScript would write otherwise
  // (12345678901234567890 → 12345678901234567000), is kept as written.
  const loses = (source, value) => source.replace(/[eE].*$/, '').replace(/\D/g, '').replace(/^0+/, '').length > 15 && String(value) !== source;
  /**
   * The text read as JSON: { ok: true, value } or { ok: false, error } (see findJsonError). Numbers that a double can't hold
   * exactly stay as written (JSON.rawJSON, so JSON.stringify writes them back the same) where the browser gives a reviver the
   * source of what it read (Chrome 114+, Firefox 135+); elsewhere they are read as JavaScript reads them.
   */
  function parseJson(text) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return { ok: false, error: findJsonError(text) };
    }
    if (/\d{16}/.test(text) && typeof JSON.rawJSON === 'function') {
      try {
        value = JSON.parse(text, (key, item, context) => (typeof item === 'number' && context && typeof context.source === 'string' && loses(context.source, item) ? JSON.rawJSON(context.source) : item));
      } catch { /* (the plain reading stands) */ }
    }
    return { ok: true, value };
  }

  /**
   * Where a text stops being JSON: { offset, line, column, found } (1-based line and column; found is the character met,
   * '' at the end of the text), or null when it is JSON.
   */
  function findJsonError(text) {
    const source = String(text);
    let i = 0;
    const fail = () => {
      const before = source.slice(0, i);
      const line = (before.match(/\n/g) || []).length + 1;
      const word = /[A-Za-z_$][\w$]{0,30}/y; // (a bare word is shown whole: “undefined”, not “u”)
      word.lastIndex = i;
      const found = i >= source.length ? '' : (word.exec(source) || [String.fromCodePoint(source.codePointAt(i))])[0];
      return { offset: i, line, column: i - before.lastIndexOf('\n'), found };
    };
    const space = () => { while (i < source.length && ' \t\n\r'.includes(source[i])) i++; };
    // Each reader leaves i where the text goes wrong when it does.
    const string = () => {
      i++;
      while (i < source.length) {
        const char = source[i];
        if (char === '"') { i++; return true; }
        if (char === '\\') {
          const next = source[i + 1];
          if (next === 'u') {
            let digits = 0;
            while (digits < 4 && /[0-9a-fA-F]/.test(source[i + 2 + digits] || '')) digits++;
            if (digits < 4) { i += 2 + digits; return false; }
            i += 6;
            continue;
          }
          if (next === undefined || !'"\\/bfnrt'.includes(next)) { i++; return false; }
          i += 2;
          continue;
        }
        if (char < ' ') return false;
        i++;
      }
      return false;
    };
    const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    const number = () => {
      NUMBER.lastIndex = i;
      const match = NUMBER.exec(source);
      if (!match) { if (source[i] === '-') i++; return false; }
      i += match[0].length;
      return !/[\d.eE]/.test(source[i] || ''); // ("01", "1." and "1e" go wrong at the character after the number read)
    };
    const word = () => {
      for (const literal of ['true', 'false', 'null']) if (source.startsWith(literal, i)) { i += literal.length; return true; }
      return false;
    };
    const scalar = () => {
      const char = source[i];
      if (char === '"') return string();
      if (char === '-' || (char >= '0' && char <= '9')) return number();
      return word();
    };
    // Objects and arrays without recursion, so a deep document can't overflow the stack.
    const stack = [];
    let expect = 'value'; // or 'value-or-close' (after "["), 'key-or-close' (after "{"), 'key' (after "," in an object), 'after' (a value)
    for (;;) {
      space();
      const char = source[i];
      if (expect === 'value' || expect === 'value-or-close') {
        if (expect === 'value-or-close' && char === ']') { i++; stack.pop(); expect = 'after'; continue; }
        if (char === '{' || char === '[') { stack.push(char); i++; expect = char === '{' ? 'key-or-close' : 'value-or-close'; continue; }
        if (!scalar()) return fail();
        expect = 'after';
        continue;
      }
      if (expect === 'key' || expect === 'key-or-close') {
        if (expect === 'key-or-close' && char === '}') { i++; stack.pop(); expect = 'after'; continue; }
        if (char !== '"' || !string()) return fail();
        space();
        if (source[i] !== ':') return fail();
        i++;
        expect = 'value';
        continue;
      }
      if (!stack.length) return i < source.length ? fail() : null;
      const open = stack[stack.length - 1];
      if (char === ',') { i++; expect = open === '{' ? 'key' : 'value'; continue; }
      if (char !== (open === '{' ? '}' : ']')) return fail();
      i++;
      stack.pop();
    }
  }

  const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
  const JQ_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
  /**
   * A path ([key or index, …] from the root) in the form asked: 'js' (data.items[3]["a b"], '' for the root), 'jsonpath'
   * ($.data.items[3]['a b']) or 'jq' (.data.items[3]."a b", "." for the root).
   */
  function formatPath(path, form) {
    if (form === 'jsonpath') {
      return '$' + path.map((part) => (typeof part === 'number' ? `[${part}]` : IDENTIFIER.test(part) ? `.${part}` : `['${part.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`)).join('');
    }
    if (form === 'jq') {
      if (!path.length) return '.';
      return path.map((part, index) => (typeof part === 'number' ? (index ? `[${part}]` : `.[${part}]`) : JQ_IDENTIFIER.test(part) ? `.${part}` : `.${JSON.stringify(part)}`)).join('');
    }
    return path.map((part, index) => (typeof part === 'number' ? `[${part}]` : IDENTIFIER.test(part) ? (index ? `.${part}` : part) : `[${JSON.stringify(part)}]`)).join('');
  }

  // Strings that are shown as links: absolute http(s) addresses without spaces.
  const isLink = (text) => typeof text === 'string' && text.length < 4096 && /^https?:\/\/[^\s"<>]+$/i.test(text) && (() => { try { return !!new URL(text); } catch { return false; } })();
  // Strings that are shown with a swatch: hex colours and the CSS colour functions (the page asks CSS whether it really is one).
  const COLOR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([\d\s.,%/+-]+\)|(?:color)\([\w\s.,%/+-]+\))$/i;
  const isColor = (text) => typeof text === 'string' && text.length < 80 && COLOR.test(text.trim());
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
  /**
   * The moment a value most likely means, for a hint: an ISO date or time, or a number of seconds (10 digits) or
   * milliseconds (13 digits) since 1970. Null for anything else.
   */
  function dateOf(value) {
    if (typeof value === 'string') {
      if (!ISO_DATE.test(value)) return null;
      const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'));
      return Number.isNaN(date.getTime()) ? null : date;
    }
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
      const digits = String(value).length;
      if (digits === 10) return new Date(value * 1000);
      if (digits === 13) return new Date(value);
    }
    return null;
  }

  // A number of bytes as people read it (1.4 MB), in the language given.
  function formatBytes(bytes, lang) {
    const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'];
    let size = bytes, unit = 0;
    while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
    try {
      // (bytes in full, as "25 byte" is how the short form reads in English)
      return new Intl.NumberFormat(lang, { style: 'unit', unit: units[unit], unitDisplay: unit ? 'short' : 'long', maximumFractionDigits: unit ? 1 : 0 }).format(size);
    } catch {
      return `${Math.round(size * 10) / 10} ${['B', 'kB', 'MB', 'GB'][unit]}`;
    }
  }

  // ----- The tree: nodes made as they are first shown, and the rows of what is open. -----

  /** A value's node: its key (a string, an array index, or null for the root), its parent, its place among its siblings and its depth. */
  function createNode(value, key = null, parent = null, index = 0) {
    const kind = kindOf(value);
    const keys = kind === 'object' ? Object.keys(value) : null;
    return {
      value, key, parent, kind, keys, index,
      depth: parent ? parent.depth + 1 : 0,
      count: kind === 'array' ? value.length : keys ? keys.length : 0,
      pathKey: parent ? `${parent.pathKey}\u0001${key}` : '',
      expanded: false,
      shown: CHILD_STEP, // children shown before the "Show more" row
      children: null,
      wide: false, // a long string shown whole
    };
  }
  // A container's child nodes, made up to the number it shows.
  function childrenOf(node) {
    const children = node.children || (node.children = []);
    const target = Math.min(node.shown, node.count);
    for (let i = children.length; i < target; i++) children.push(createNode(node.keys ? node.value[node.keys[i]] : node.value[i], node.keys ? node.keys[i] : i, node, i));
    return children.length > target ? children.slice(0, target) : children;
  }
  const expandable = (node) => (node.kind === 'object' || node.kind === 'array') && node.count > 0;
  /** A node's path from the root: [key or index, …]. */
  function pathOf(node) {
    const path = [];
    for (let at = node; at && at.parent; at = at.parent) path.push(at.key);
    return path.reverse();
  }
  /** Whether a path names this node ('\u0001'-joined, as node.pathKey). */
  const pathKeyOf = (path) => path.map((part) => `\u0001${part}`).join('');

  /**
   * The rows shown: { node, type } with type 'item' (a value, or a folded container), 'open' and 'close' (an unfolded
   * container's two brackets) or 'more' (a container's "Show more"). With a filter ({ keep, matched }: sets of path keys,
   * the matches and the containers they are in), only those show, and everything inside a match.
   */
  function flatten(root, filter = null, rows = []) {
    const stack = [{ node: root, inside: false }];
    while (stack.length) {
      const entry = stack.pop();
      if (entry.close) { rows.push({ node: entry.node, type: entry.type }); continue; }
      const { node } = entry;
      let inside = entry.inside;
      if (filter && !inside) {
        if (filter.matched.has(node.pathKey)) inside = true;
        else if (!filter.keep.has(node.pathKey)) continue;
      }
      if (!node.expanded || !expandable(node)) { rows.push({ node, type: 'item' }); continue; }
      rows.push({ node, type: 'open' });
      stack.push({ node, close: true, type: 'close' });
      if (node.shown < node.count) stack.push({ node, close: true, type: 'more' });
      const children = childrenOf(node);
      for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], inside });
    }
    return rows;
  }

  /** Every node made so far, in no particular order (root first). */
  function eachMade(root, visit) {
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      visit(node);
      if (node.children) for (const child of node.children) if (child.children) stack.push(child); else visit(child);
    }
  }
  /**
   * Unfold the containers less deep than the level (the root is level 0: level 1 shows the root's children) and fold the
   * rest, level by level until the rows would pass the budget. Says { complete } and the level reached.
   */
  function expandToLevel(root, level, budget = ROW_BUDGET) {
    eachMade(root, (node) => { node.expanded = false; });
    let rows = 1, depth = 0;
    let current = [root];
    while (current.length && depth < level) {
      const added = current.reduce((sum, node) => sum + Math.min(node.shown, node.count) + 1 + (node.shown < node.count ? 1 : 0), 0);
      if (rows + added > budget && depth > 0) return { complete: false, level: depth };
      rows += added;
      const next = [];
      for (const node of current) {
        node.expanded = true;
        for (const child of childrenOf(node)) if (expandable(child)) next.push(child);
      }
      current = next;
      depth++;
    }
    return { complete: !current.length || depth >= level, level: depth };
  }

  /** Unfold the containers on the way to a path (showing more of a long one if it must), and give its node, or null. */
  function revealPath(root, path) {
    let node = root;
    for (const part of path) {
      if (!expandable(node)) return null;
      const index = node.keys ? node.keys.indexOf(String(part)) : part;
      if (index < 0 || index >= node.count) return null;
      node.expanded = true;
      if (index >= node.shown) node.shown = (Math.floor(index / CHILD_STEP) + 1) * CHILD_STEP;
      node = childrenOf(node)[index];
    }
    return node;
  }

  /**
   * Where rows sit: each is `row` pixels high, plus what `extraOf(row)` gives it (a long string shown whole). Gives
   * top(index), heightOf(index), the row at a height (indexAt) and the whole height.
   */
  function layout(rows, row, extraOf = null) {
    const talls = [], extras = [0]; // the tall rows' indexes, and the extra height above each (extras[k]: of the first k)
    if (extraOf) rows.forEach((entry, index) => { const extra = extraOf(entry); if (extra > 0) { talls.push(index); extras.push(extras[extras.length - 1] + extra); } });
    const tallsBefore = (index) => { let low = 0, high = talls.length; while (low < high) { const middle = (low + high) >> 1; if (talls[middle] < index) low = middle + 1; else high = middle; } return low; };
    const top = (index) => index * row + extras[tallsBefore(index)];
    return {
      top,
      height: rows.length * row + extras[extras.length - 1],
      heightOf: (index) => { const before = tallsBefore(index); return talls[before] === index ? row + extras[before + 1] - extras[before] : row; },
      indexAt(y) {
        let low = 0, high = Math.max(0, rows.length - 1);
        while (low < high) { const middle = (low + high + 1) >> 1; if (top(middle) <= y) low = middle; else high = middle - 1; }
        return low;
      },
    };
  }

  /**
   * The search, as steps: yields each match ({ path, key, value }: whether its key and/or its value matched, case
   * aside), and null now and then between them so the caller can stop to keep the page responsive. Values are matched as
   * they read (strings without quotes, numbers as written).
   */
  function* searchJson(root, query) {
    const needle = String(query).toLowerCase();
    if (!needle) return;
    const hits = (text) => text.toLowerCase().includes(needle);
    if (!isContainer(root)) { if (hits(valueText(root))) yield { path: [], key: false, value: true }; return; }
    const frameOf = (value) => { const keys = Array.isArray(value) ? null : Object.keys(value); return { value, keys, index: -1, length: keys ? keys.length : value.length }; };
    const path = [];
    const stack = [frameOf(root)];
    let visited = 0;
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (++frame.index >= frame.length) { stack.pop(); continue; }
      const key = frame.keys ? frame.keys[frame.index] : frame.index;
      const child = frame.value[key];
      path.length = stack.length - 1;
      path.push(key);
      if (++visited % 2048 === 0) yield null;
      const keyHit = !!frame.keys && hits(key);
      const container = isContainer(child);
      const valueHit = !container && hits(valueText(child));
      if (keyHit || valueHit) yield { path: path.slice(), key: keyHit, value: valueHit };
      if (container) stack.push(frameOf(child));
    }
  }
  /** The path keys a filter keeps for these matches: each match, and every container on the way to one. */
  function filterOf(matches) {
    const matched = new Set(), keep = new Set(['']);
    for (const match of matches) {
      let key = '';
      for (const part of match.path) { keep.add(key); key += `\u0001${part}`; }
      matched.add(key);
    }
    return { matched, keep };
  }

  globalThis.__tabazingJsonRules = Object.freeze({
    JSON_TYPE, CHILD_STEP, ROW_BUDGET, LONG_STRING, MATCH_LIMIT,
    isJsonType, looksLikeJson, parseJson, findJsonError,
    isRaw, isContainer, kindOf, valueText,
    formatPath, isLink, isColor, dateOf, formatBytes,
    createNode, childrenOf, expandable, pathOf, pathKeyOf, flatten, eachMade, expandToLevel, revealPath, layout,
    searchJson, filterOf,
  });
})();
