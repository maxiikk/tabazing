import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '../../utils/json-viewer.js';
const rules = globalThis.__tabazingJsonRules;

describe('isJsonType', () => {
  it('knows JSON and the +json kinds', () => {
    for (const type of ['application/json', 'text/json', 'application/x-json', 'application/ld+json', 'application/problem+json', 'application/vnd.api+json', 'APPLICATION/JSON']) expect(rules.isJsonType(type), type).toBe(true);
  });
  it('leaves other kinds alone', () => {
    for (const type of ['text/html', 'text/plain', 'application/javascript', 'application/jsonp', 'application/json5', 'image/svg+xml', '', undefined]) expect(rules.isJsonType(type), type).toBe(false);
  });
  it('hotkey.js checks the same kinds', () => {
    const source = readFileSync(resolve(process.cwd(), 'hotkey.js'), 'utf8');
    expect(source).toContain(String(rules.JSON_TYPE));
  });
});

describe('looksLikeJson', () => {
  it('wants an object or an array', () => {
    expect(rules.looksLikeJson('  {"a":1}')).toBe(true);
    expect(rules.looksLikeJson('\n[1,2]')).toBe(true);
    expect(rules.looksLikeJson('"text"')).toBe(false);
    expect(rules.looksLikeJson('hello {')).toBe(false);
    expect(rules.looksLikeJson('callback({"a":1})')).toBe(false);
  });
});

describe('parseJson', () => {
  it('reads JSON', () => {
    expect(rules.parseJson('{"a":[1,true,null,"x"]}')).toEqual({ ok: true, value: { a: [1, true, null, 'x'] } });
  });
  it('keeps the numbers a double can’t hold as they were written', () => {
    const { value } = rules.parseJson('{"id":12345678901234567890,"small":12,"float":1.5,"exact":9007199254740993}');
    expect(rules.kindOf(value.id)).toBe('number');
    expect(rules.valueText(value.id)).toBe('12345678901234567890');
    expect(rules.valueText(value.exact)).toBe('9007199254740993');
    expect(value.small).toBe(12);
    expect(value.float).toBe(1.5);
    expect(JSON.stringify(value)).toBe('{"id":12345678901234567890,"small":12,"float":1.5,"exact":9007199254740993}');
  });
  it('leaves long numbers that a double holds as numbers', () => {
    expect(rules.parseJson('[1234567890123456]').value[0]).toBe(1234567890123456);
  });
  it('gives where invalid JSON goes wrong', () => {
    const result = rules.parseJson('{\n  "a": 1,\n  "b": tru\n}');
    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({ line: 3, column: 8, found: 'tru' });
  });
});

describe('findJsonError', () => {
  const at = (text) => rules.findJsonError(text);
  it('says nothing about valid JSON', () => {
    for (const text of ['{}', '[]', ' 1 ', '"a"', 'null', '{"a":[1,{"b":[]},-2.5e3,"\\u00e9\\n"]}', '[[[[]]]]', '{"a":{}}']) {
      expect(at(text), text).toBeNull();
    }
  });
  it('agrees with JSON.parse on what is invalid', () => {
    for (const text of ['', '{', '[1,]', '{"a":1,}', '{a:1}', "{'a':1}", '[01]', '[1.]', '[1e]', '[-]', 'nul', 'nullx', '"\\x"', '"a', '[1 2]', '{"a" 1}', '{"a":1}}', '"\\u12g4"', '[1]x', '"a\tb"']) {
      expect(() => JSON.parse(text), text).toThrow();
      expect(at(text), text).not.toBeNull();
    }
  });
  it('points at the character that is wrong', () => {
    expect(at('[1,]')).toMatchObject({ offset: 3, line: 1, column: 4, found: ']' });
    expect(at('{"a":1,}')).toMatchObject({ offset: 7, found: '}' });
    expect(at('[01]')).toMatchObject({ offset: 2, found: '1' });
    expect(at('nulx')).toMatchObject({ offset: 0, found: 'nulx' });
    expect(at('{"a": undefined}')).toMatchObject({ offset: 6, found: 'undefined' });
    expect(at('{\n"a" 1}')).toMatchObject({ line: 2, column: 5, found: '1' });
    expect(at('[1')).toMatchObject({ offset: 2, found: '' });
    expect(at('"a')).toMatchObject({ offset: 2, found: '' });
    expect(at('["😀" x]')).toMatchObject({ found: 'x' });
  });
  it('handles a deep document without recursion', () => {
    const deep = '['.repeat(100000) + ']'.repeat(100000);
    expect(at(deep)).toBeNull();
    expect(at(deep + ',')).toMatchObject({ offset: 200000, found: ',' });
  });
});

describe('formatPath', () => {
  const path = ['data', 'items', 3, 'name'];
  it('writes JavaScript', () => {
    expect(rules.formatPath(path, 'js')).toBe('data.items[3].name');
    expect(rules.formatPath(['a b', 'c-d', 0, '$ok', '_x1'], 'js')).toBe('["a b"]["c-d"][0].$ok._x1');
    expect(rules.formatPath([2, 'x'], 'js')).toBe('[2].x');
    expect(rules.formatPath(['say "hi"'], 'js')).toBe('["say \\"hi\\""]');
    expect(rules.formatPath([], 'js')).toBe('');
  });
  it('writes JSONPath', () => {
    expect(rules.formatPath(path, 'jsonpath')).toBe('$.data.items[3].name');
    expect(rules.formatPath(['a b', "it's"], 'jsonpath')).toBe("$['a b']['it\\'s']");
    expect(rules.formatPath([], 'jsonpath')).toBe('$');
  });
  it('writes jq', () => {
    expect(rules.formatPath(path, 'jq')).toBe('.data.items[3].name');
    expect(rules.formatPath([3, 'a b', '$x'], 'jq')).toBe('.[3]."a b"."$x"');
    expect(rules.formatPath([], 'jq')).toBe('.');
  });
});

describe('what strings look like', () => {
  it('finds links', () => {
    expect(rules.isLink('https://example.com/a?b=1')).toBe(true);
    expect(rules.isLink('http://localhost:8080')).toBe(true);
    for (const text of ['example.com', 'ftp://x', 'https://a b', 'javascript:alert(1)', 'https://', 5]) expect(rules.isLink(text), String(text)).toBe(false);
  });
  it('finds colours', () => {
    for (const text of ['#fff', '#FFFA', '#a1b2c3', '#a1b2c3d4', 'rgb(1, 2, 3)', 'rgba(1 2 3 / 50%)', 'hsl(120deg 50% 50%)'.replace('deg', ''), 'oklch(0.7 0.1 200)']) expect(rules.isColor(text), text).toBe(true);
    for (const text of ['#ff', '#ggg', 'red', 'rgb(1,2', 'url(x)', '#12345']) expect(rules.isColor(text), text).toBe(false);
  });
  it('reads dates from ISO strings and epoch numbers', () => {
    expect(rules.dateOf('2024-05-06T07:08:09Z').toISOString()).toBe('2024-05-06T07:08:09.000Z');
    expect(rules.dateOf('2024-05-06T07:08:09.123456+02:00').toISOString()).toBe('2024-05-06T05:08:09.123Z');
    expect(rules.dateOf('2024-05-06')).toBeInstanceOf(Date);
    expect(rules.dateOf(1700000000).toISOString()).toBe('2023-11-14T22:13:20.000Z');
    expect(rules.dateOf(1700000000000).toISOString()).toBe('2023-11-14T22:13:20.000Z');
    for (const value of ['2024-13-45', 'May 6', 12345, 1.5, -1700000000, '1700000000']) expect(rules.dateOf(value), String(value)).toBeNull();
  });
  it('writes sizes', () => {
    expect(rules.formatBytes(500, 'en')).toBe('500 bytes');
    expect(rules.formatBytes(1536, 'en')).toBe('1.5 kB');
    expect(rules.formatBytes(5 * 1024 * 1024, 'en')).toBe('5 MB');
  });
});

describe('the tree', () => {
  const tree = (value) => rules.createNode(value);
  const shape = (rows) => rows.map(({ node, type }) => `${'  '.repeat(node.depth)}${type}:${node.key ?? '$'}`);

  it('shows a folded root as one row, and its children once unfolded', () => {
    const root = tree({ a: 1, b: [1, 2], c: {} });
    expect(shape(rules.flatten(root))).toEqual(['item:$']);
    root.expanded = true;
    expect(shape(rules.flatten(root))).toEqual(['open:$', '  item:a', '  item:b', '  item:c', 'close:$']);
    root.children[1].expanded = true;
    root.children[2].expanded = true; // (an empty container stays one row)
    expect(shape(rules.flatten(root))).toEqual(['open:$', '  item:a', '  open:b', '    item:0', '    item:1', '  close:b', '  item:c', 'close:$']);
  });
  it('makes nodes only as they are shown', () => {
    const root = tree([[1], [2]]);
    expect(root.children).toBeNull();
    root.expanded = true;
    rules.flatten(root);
    expect(root.children).toHaveLength(2);
    expect(root.children[0].children).toBeNull();
  });
  it('shows a long container in steps', () => {
    const root = tree(Array.from({ length: rules.CHILD_STEP + 5 }, (_, i) => i));
    root.expanded = true;
    const rows = rules.flatten(root);
    expect(rows).toHaveLength(rules.CHILD_STEP + 3);
    expect(rows.at(-2).type).toBe('more');
    root.shown += rules.CHILD_STEP;
    expect(rules.flatten(root)).toHaveLength(rules.CHILD_STEP + 5 + 2);
  });
  it('knows its nodes’ paths', () => {
    const root = tree({ data: { items: [{}, { name: 'x' }] } });
    const name = rules.revealPath(root, ['data', 'items', 1, 'name']);
    expect(name.value).toBe('x');
    expect(rules.pathOf(name)).toEqual(['data', 'items', 1, 'name']);
    expect(name.pathKey).toBe(rules.pathKeyOf(['data', 'items', 1, 'name']));
    expect(shape(rules.flatten(root))).toContain('        item:name');
    expect(rules.revealPath(root, ['data', 'nope'])).toBeNull();
  });
  it('reveals a child past the shown ones', () => {
    const root = tree(Array.from({ length: rules.CHILD_STEP + 10 }, (_, i) => i));
    const node = rules.revealPath(root, [rules.CHILD_STEP + 7]);
    expect(node.value).toBe(rules.CHILD_STEP + 7);
    expect(root.shown).toBe(rules.CHILD_STEP * 2);
  });
  it('unfolds to a level, and stops when the rows pass the budget', () => {
    const root = tree({ a: { b: { c: { d: 1 } } }, e: [1, 2, 3] });
    expect(rules.expandToLevel(root, 2)).toEqual({ complete: true, level: 2 });
    expect(shape(rules.flatten(root))).toEqual(['open:$', '  open:a', '    item:b', '  close:a', '  open:e', '    item:0', '    item:1', '    item:2', '  close:e', 'close:$']);
    expect(rules.expandToLevel(root, Infinity).complete).toBe(true);
    expect(rules.flatten(root)).toHaveLength(14);
    expect(rules.expandToLevel(root, 1)).toEqual({ complete: true, level: 1 });
    expect(rules.flatten(root)).toHaveLength(4);
    expect(rules.expandToLevel(root, Infinity, 6)).toEqual({ complete: false, level: 1 });
  });
  it('filters to the matches, the containers on their way and what is inside them', () => {
    const root = tree({ a: { x: 1, y: 2 }, b: { x: { deep: 1 } }, c: 3 });
    rules.expandToLevel(root, Infinity);
    const filter = rules.filterOf([{ path: ['a', 'y'] }, { path: ['b'] }]);
    expect(shape(rules.flatten(root, filter))).toEqual(['open:$', '  open:a', '    item:y', '  close:a', '  open:b', '    open:x', '      item:deep', '    close:x', '  close:b', 'close:$']);
  });
  it('places rows, tall ones too', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ extra: i === 2 ? 80 : i === 5 ? 40 : 0 }));
    const place = rules.layout(rows, 20, (row) => row.extra);
    expect(place.height).toBe(10 * 20 + 120);
    expect(place.top(2)).toBe(40);
    expect(place.top(3)).toBe(140);
    expect(place.top(6)).toBe(6 * 20 + 120);
    expect(place.heightOf(2)).toBe(100);
    expect(place.heightOf(5)).toBe(60);
    expect(place.heightOf(4)).toBe(20);
    expect(place.indexAt(0)).toBe(0);
    expect(place.indexAt(139)).toBe(2);
    expect(place.indexAt(140)).toBe(3);
    expect(place.indexAt(99999)).toBe(9);
    expect(rules.layout(rows, 20).height).toBe(200);
  });
});

describe('searchJson', () => {
  const matches = (value, query) => [...rules.searchJson(value, query)].filter(Boolean);
  it('finds keys and values, case aside', () => {
    const value = { Name: 'Ada', list: [{ name: 'Bob' }, 'nAme here', 42], n: null, flag: true };
    expect(matches(value, 'name')).toEqual([
      { path: ['Name'], key: true, value: false },
      { path: ['list', 0, 'name'], key: true, value: false },
      { path: ['list', 1], key: false, value: true },
    ]);
    expect(matches(value, '42')).toEqual([{ path: ['list', 2], key: false, value: true }]);
    expect(matches(value, 'null')).toEqual([{ path: ['n'], key: false, value: true }]);
    expect(matches(value, 'ag')).toEqual([{ path: ['flag'], key: true, value: false }]);
  });
  it('matches numbers as written', () => {
    const { value } = rules.parseJson('{"id":12345678901234567890}');
    expect(matches(value, '67890')).toEqual([{ path: ['id'], key: false, value: true }]);
  });
  it('matches a primitive root, and nothing for an empty query', () => {
    expect(matches('hello', 'ell')).toEqual([{ path: [], key: false, value: true }]);
    expect(matches({ a: 1 }, '')).toEqual([]);
  });
  it('pauses now and then on a big document', () => {
    const steps = [...rules.searchJson(Array.from({ length: 10000 }, (_, i) => i), 'zzz')];
    expect(steps.length).toBeGreaterThan(3);
    expect(steps.every((step) => step === null)).toBe(true);
  });
});
