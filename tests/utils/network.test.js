import { describe, it, expect } from 'vitest';
import {
  createRecord, headerValue, nameOf, kindOf, statusClass, parseStatusLine, speedOf, formatSize, formatDuration, formatSpeed, parseSize,
  parseFilter, matchesFilter, siteOf, isThirdParty, sortRecords, toggleSort, waterfallRange, waterfallSegments, timingPhases,
  timingFromResourceEntry, initiatorText, quoteBash, quoteCmd, quotePowerShell, curlCommand, powerShellCommand, fetchCode, harLog,
  recordsFromHar, pairsText, recordsText, parseCookies, parseSetCookie, responseCookies, queryParameters, payloadOf, errorKind,
  viewOf, prettyText, highlight, jsonPath, parseServerTiming, recordForHookEntry, recordForTiming, applyTiming, responseBodyOf, replayOf,
} from '../../utils/network.js';

const record = (fields = {}, details = {}) => Object.assign(createRecord({ requestId: '1', url: 'https://www.example.com/api/items?page=2', method: 'GET', type: 'xmlhttprequest', timeStamp: 1000, ...details }), fields);
const headers = (object) => Object.entries(object).map(([name, value]) => ({ name, value }));

describe('records', () => {
  it('reads a request body: form fields and raw bytes', () => {
    expect(createRecord({ requestId: 1, url: 'https://a.com/', requestBody: { formData: { q: ['a b'], tag: ['x', 'y'] } } }).requestBody)
      .toEqual({ text: 'q=a%20b&tag=x&tag=y', form: [['q', 'a b'], ['tag', 'x'], ['tag', 'y']] });
    const raw = createRecord({ requestId: 1, url: 'https://a.com/', requestBody: { raw: [{ bytes: new TextEncoder().encode('{"a":1}').buffer }] } }).requestBody;
    expect(raw).toEqual({ text: '{"a":1}', form: null });
  });

  it('finds headers in any case, joining several', () => {
    const list = headers({ 'Set-Cookie': 'a=1', 'set-cookie': 'b=2', Accept: 'x' });
    expect(headerValue(list, 'set-cookie')).toBe('a=1\nb=2');
    expect(headerValue(list, 'ACCEPT')).toBe('x');
    expect(headerValue(list, 'missing')).toBe('');
  });

  it('names a request by the last part of its path, with its query', () => {
    expect(nameOf('https://example.com/a/b%20c.js?v=1')).toEqual({ name: 'b c.js?v=1', path: '/a/b c.js?v=1', host: 'example.com' });
    expect(nameOf('https://example.com/').name).toBe('example.com');
  });

  it('tells the kind from the type and the media type', () => {
    expect(kindOf(record())).toBe('fetch');
    expect(kindOf(record({ resourceType: 'main_frame' }))).toBe('document');
    expect(kindOf(record({ url: 'https://a.com/app.wasm', resourceType: 'other' }))).toBe('wasm');
    expect(kindOf(record({ resourceType: 'other', responseHeaders: headers({ 'Content-Type': 'video/mp4' }) }))).toBe('media');
  });

  it('classes statuses, so they are told apart by more than their colour', () => {
    expect(statusClass(record())).toBe('pending');
    expect(statusClass(record({ status: 200 }))).toBe('success');
    expect(statusClass(record({ status: 200, fromCache: true }))).toBe('cached');
    expect(statusClass(record({ status: 304 }))).toBe('cached');
    expect(statusClass(record({ status: 301 }))).toBe('redirect');
    expect(statusClass(record({ status: 404 }))).toBe('client');
    expect(statusClass(record({ status: 503 }))).toBe('server');
    expect(statusClass(record({ error: 'net::ERR_FAILED' }))).toBe('failed');
    expect(parseStatusLine('HTTP/1.1 404 Not Found')).toEqual({ protocol: 'http/1.1', text: 'Not Found' });
  });
});

describe('sizes, times and speed', () => {
  it('formats sizes in decimal or binary units', () => {
    expect(formatSize(1500)).toBe('1.5 kB');
    expect(formatSize(2048, 'binary')).toBe('2 KiB');
    expect(formatSize(5 * 1024 * 1024, 'binary')).toBe('5 MiB');
    expect(formatSize(null)).toBe('—');
  });

  it('formats times as milliseconds or seconds', () => {
    expect(formatDuration(250)).toBe('250 ms');
    expect(formatDuration(1500)).toMatch(/^1\.5 s/);
    expect(formatDuration(250, 'seconds')).toMatch(/^0\.25 s/);
    expect(formatDuration(2500, 'milliseconds')).toBe('2,500 ms');
    expect(formatDuration(undefined)).toBe('—');
  });

  it('measures speed from sending to the end', () => {
    const done = record({ sendTime: 1000, endTime: 2000, transferSize: 2_000_000 });
    expect(speedOf(done)).toBe(2_000_000);
    expect(formatSpeed(speedOf(done))).toBe('2 MB/s');
    expect(formatSpeed(1536, 'binary')).toBe('1.5 KiB/s');
    expect(speedOf(record({ transferSize: 10 }))).toBeNull();
  });

  it('reads sizes as DevTools does (k = 1024)', () => {
    expect(parseSize('100k')).toBe(102400);
    expect(parseSize('1.5M')).toBe(1.5 * 1024 * 1024);
    expect(parseSize('2048')).toBe(2048);
    expect(parseSize('big')).toBeNaN();
  });
});

describe('filter syntax', () => {
  it('splits words, keys, negations, quotes and regular expressions', () => {
    const parts = parseFilter('-method:POST "a b" /api\\/v\\d/ status-code:404 unknown:x');
    expect(parts.map(({ key, value, negate }) => ({ key, value, negate }))).toEqual([
      { key: 'method', value: 'POST', negate: true },
      { key: '', value: 'a b', negate: false },
      { key: '', value: 'api\\/v\\d', negate: false },
      { key: 'status-code', value: '404', negate: false },
      { key: '', value: 'unknown:x', negate: false },
    ]);
    expect(parts[2].regex).toBeInstanceOf(RegExp);
    expect(parseFilter('/[/')[0].invalid).toBe(true);
  });

  const api = record({ status: 404, ip: '93.184.216.34', transferSize: 2000, responseHeaders: headers({ 'Content-Type': 'application/json; charset=utf-8', 'X-Trace': '1' }) },
    { url: 'https://api.example.com/v2/items', method: 'POST' });
  const matches = (text, options) => matchesFilter(api, parseFilter(text), options);

  it('matches each key', () => {
    expect(matches('status-code:404')).toBe(true);
    expect(matches('status-code:4xx')).toBe(true);
    expect(matches('status-code:200')).toBe(false);
    expect(matches('method:post')).toBe(true);
    expect(matches('domain:*.example.com')).toBe(true);
    expect(matches('domain:example.org')).toBe(false);
    expect(matches('larger-than:1k')).toBe(true);
    expect(matches('larger-than:100k')).toBe(false);
    expect(matches('smaller-than:1M')).toBe(true);
    expect(matches('mime-type:application/json')).toBe(true);
    expect(matches('has-response-header:x-trace')).toBe(true);
    expect(matches('remote-address:93.184')).toBe(true);
    expect(matches('is:from-cache')).toBe(false);
    expect(matches('is:running')).toBe(true);
    expect(matches('scheme:https')).toBe(true);
    expect(matches('resource-type:fetch')).toBe(true);
  });

  it('negates with -, takes a regular expression, needs every part', () => {
    expect(matches('-method:POST')).toBe(false);
    expect(matches('-is:from-cache')).toBe(true);
    expect(matches('/v\\d\\/items$/')).toBe(true);
    expect(matches('/^http:/')).toBe(false);
    expect(matches('items method:GET')).toBe(false);
    expect(matches('ITEMS')).toBe(true);
  });

  it('applies the chips and the checkboxes', () => {
    expect(matches('', { kinds: new Set(['fetch']) })).toBe(true);
    expect(matches('', { kinds: new Set(['image', 'script']) })).toBe(false);
    expect(matches('', { errorsOnly: true })).toBe(true);
    expect(matchesFilter(record({ status: 200 }), [], { errorsOnly: true })).toBe(false);
    expect(matches('', { thirdPartyOnly: true, pageUrl: 'https://www.example.com/' })).toBe(false);
    expect(matches('', { thirdPartyOnly: true, pageUrl: 'https://other.org/' })).toBe(true);
    expect(matchesFilter(record({}, { url: 'data:image/png;base64,AA' }), [], { hideData: true })).toBe(false);
    expect(matchesFilter(record({}, { initiator: 'chrome-extension://abc' }), [], { hideExtensions: true })).toBe(false);
  });

  it('tells sites apart', () => {
    expect(siteOf('a.b.example.co.uk')).toBe('example.co.uk');
    expect(siteOf('cdn.example.com')).toBe('example.com');
    expect(isThirdParty(record({ thirdParty: true }), 'https://www.example.com')).toBe(true);
    expect(isThirdParty(record(), 'https://shop.example.com')).toBe(false);
  });
});

describe('sorting', () => {
  const list = [
    record({ id: 'a', method: 'POST', status: 200, startTime: 3 }),
    record({ id: 'b', method: 'GET', status: 404, startTime: 2 }),
    record({ id: 'c', method: 'GET', status: 200, startTime: 1 }),
    record({ id: 'd', method: 'GET', status: 0, startTime: 4 }),
  ];
  const ids = (records) => records.map((item) => item.id).join('');

  it('sorts by start by default, then by keys in turn, unknown values last', () => {
    expect(ids(sortRecords(list))).toBe('cbad');
    expect(ids(sortRecords(list, [{ column: 'status', descending: false }]))).toBe('cabd');
    expect(ids(sortRecords(list, [{ column: 'status', descending: true }]))).toBe('bcad');
    expect(ids(sortRecords(list, [{ column: 'method', descending: false }, { column: 'status', descending: true }]))).toBe('bcda');
  });

  it('toggles the keys: a click alone, then Shift to add', () => {
    let keys = toggleSort([], 'status');
    expect(keys).toEqual([{ column: 'status', descending: false }]);
    keys = toggleSort(keys, 'status');
    expect(keys).toEqual([{ column: 'status', descending: true }]);
    keys = toggleSort(keys, 'method', true);
    expect(keys).toEqual([{ column: 'status', descending: true }, { column: 'method', descending: false }]);
    keys = toggleSort(keys, 'method', true);
    expect(keys[1]).toEqual({ column: 'method', descending: true });
    expect(toggleSort(keys, 'time')).toEqual([{ column: 'time', descending: false }]);
  });
});

describe('waterfall', () => {
  const done = record({ sendTime: 1010, responseTime: 1100, endTime: 1200, status: 200, finished: true });

  it('spans from the first start to the last end and the markers', () => {
    expect(waterfallRange([done, record({ startTime: 1100, endTime: 1500, finished: true })])).toEqual({ start: 1000, end: 1500 });
    expect(waterfallRange([done], 0, [1600])).toEqual({ start: 1000, end: 1600 });
    expect(waterfallRange([])).toEqual({ start: 0, end: 1 });
  });

  it('splits a request into phases and places them', () => {
    expect(timingPhases(done)).toEqual([{ phase: 'blocked', duration: 10 }, { phase: 'wait', duration: 90 }, { phase: 'receive', duration: 100 }]);
    expect(waterfallSegments(done, { start: 1000, end: 1200 })).toEqual([
      { phase: 'blocked', from: 0, to: 0.05 }, { phase: 'wait', from: 0.05, to: 0.5 }, { phase: 'receive', from: 0.5, to: 1 },
    ]);
  });

  it('reads the detailed phases from Resource Timing, unless hidden', () => {
    const timing = timingFromResourceEntry({ startTime: 10, fetchStart: 12, domainLookupStart: 15, domainLookupEnd: 25, connectStart: 25, secureConnectionStart: 35, connectEnd: 55, requestStart: 56, responseStart: 156, responseEnd: 206 });
    expect(timing).toEqual({ blocked: 5, dns: 10, connect: 10, ssl: 20, send: 0, wait: 100, receive: 50 });
    expect(timingFromResourceEntry({ startTime: 10, requestStart: 0, responseStart: 0 })).toBeNull();
    const applied = applyTiming(record(), { name: '', startTime: 10, requestStart: 56, responseStart: 156, responseEnd: 206, nextHopProtocol: 'h2', transferSize: 0, decodedBodySize: 900 });
    expect(applied).toMatchObject({ protocol: 'h2', resourceSize: 900, transferSize: 0, cache: 'cache', timed: true });
  });

  it('matches timing entries and hook entries to records', () => {
    const first = record({ id: 'a', startTime: 1000 }), second = record({ id: 'b', startTime: 3000 });
    expect(recordForTiming([first, second], { name: first.url, startTime: 2900 }, 0).id).toBe('b');
    expect(recordForTiming([first], { name: first.url, startTime: 9000 }, 0)).toBeNull();
    expect(recordForHookEntry([first, second], { url: first.url, method: 'GET', time: 1200 }).id).toBe('a');
    expect(recordForHookEntry([first], { url: first.url, method: 'POST', time: 1000 })).toBeNull();
  });
});

describe('copying as commands', () => {
  it('quotes for each shell', () => {
    expect(quoteBash('a b')).toBe("'a b'");
    expect(quoteBash("it's\n")).toBe("$'it\\'s\\n'");
    expect(quoteCmd('a&b')).toBe('^"a^&b^"');
    expect(quoteCmd('%PATH%')).toBe('^"^%^PATH^%^"');
    expect(quotePowerShell("it's")).toBe("'it''s'");
  });

  const get = record({ requestHeaders: headers({ ':authority': 'www.example.com', Accept: '*/*', Cookie: 'a=1', 'Accept-Encoding': 'gzip', 'User-Agent': 'UA', Referer: 'https://www.example.com/' }) });
  const post = record({ requestHeaders: headers({ 'Content-Type': 'application/json' }), requestBody: { text: '{"name":"O\'Brien"}', form: null } }, { method: 'POST' });

  it('writes cURL for bash and cmd', () => {
    expect(curlCommand(get)).toBe([
      "curl 'https://www.example.com/api/items?page=2'", "-H 'Accept: */*'", "-b 'a=1'", "-H 'User-Agent: UA'", "-H 'Referer: https://www.example.com/'", '--compressed',
    ].join(' \\\n  '));
    expect(curlCommand(post)).toBe(`curl 'https://www.example.com/api/items?page=2' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw $'{"name":"O\\'Brien"}'`);
    expect(curlCommand(record({}, { method: 'DELETE' }))).toContain("-X 'DELETE'");
    expect(curlCommand(get, 'cmd')).toMatch(/^curl \^"https:\/\/www\.example\.com\/api\/items\?page=2\^" \^\n {2}-H \^"Accept: \*\/\*\^"/);
  });

  it('writes PowerShell', () => {
    expect(powerShellCommand(post)).toBe([
      "Invoke-WebRequest -UseBasicParsing -Uri 'https://www.example.com/api/items?page=2'", "-Method 'POST'", "-ContentType 'application/json'", `-Body '{"name":"O''Brien"}'`,
    ].join(' `\n'));
    expect(powerShellCommand(get)).toContain("-UserAgent 'UA'");
    expect(powerShellCommand(get)).toContain("-Headers @{\n  'Accept' = '*/*'\n  'Cookie' = 'a=1'");
  });

  it('writes fetch for a page (without what it can’t set) and for Node.js', () => {
    const browser = JSON.parse(fetchCode(get).replace(/^fetch\("[^"]+", /, '').replace(/\);$/, ''));
    expect(browser).toEqual({ headers: { accept: '*/*' }, referrer: 'https://www.example.com/', body: null, method: 'GET', mode: 'cors', credentials: 'include' });
    const node = JSON.parse(fetchCode(post, 'node').replace(/^fetch\("[^"]+", /, '').replace(/\);$/, ''));
    expect(node).toEqual({ headers: { 'content-type': 'application/json' }, body: '{"name":"O\'Brien"}', method: 'POST' });
  });

  it('names the initiator by its script’s place', () => {
    expect(initiatorText(record({ stack: 'at load (https://www.example.com/js/app.js:12:5)\nat x' }))).toBe('app.js:12');
    expect(initiatorText(record({ initiator: 'https://www.example.com' }))).toBe('https://www.example.com');
  });
});

describe('HAR', () => {
  const full = record({
    sendTime: 1010, responseTime: 1100, endTime: 1200, status: 201, statusText: 'Created', protocol: 'h2', ip: '1.2.3.4', finished: true,
    requestHeaders: headers({ 'Content-Type': 'application/json', Cookie: 'sid=abc' }),
    responseHeaders: headers({ 'Content-Type': 'application/json', 'Set-Cookie': 'token=1; Path=/; HttpOnly; SameSite=Lax' }),
    requestBody: { text: '{"a":1}', form: null }, responseBody: { text: '{"ok":true}', encoding: '', mimeType: 'application/json' },
    transferSize: 300, resourceSize: 11, priority: 'High', initiator: 'https://www.example.com',
    messages: [{ direction: 'send', time: 1500, data: 'hi', binary: false }],
  }, { method: 'POST' });

  it('writes a HAR 1.2 log', () => {
    const har = harLog([full], { page: { url: 'https://www.example.com/', title: 'Example', startTime: 900, contentLoaded: 1400, loaded: 1900 }, version: '9.9.9' });
    expect(har.log.version).toBe('1.2');
    expect(har.log.creator).toEqual({ name: 'Windowful tabs', version: '9.9.9' });
    expect(har.log.pages[0].pageTimings).toEqual({ onContentLoad: 500, onLoad: 1000 });
    const [entry] = har.log.entries;
    expect(entry.time).toBe(200);
    expect(entry.timings).toEqual({ blocked: 10, dns: -1, connect: -1, ssl: -1, send: 0, wait: 90, receive: 100 });
    expect(entry.request.queryString).toEqual([{ name: 'page', value: '2' }]);
    expect(entry.request.cookies).toEqual([{ name: 'sid', value: 'abc' }]);
    expect(entry.request.postData).toEqual({ mimeType: 'application/json', text: '{"a":1}' });
    expect(entry.response.cookies).toEqual([{ name: 'token', value: '1', path: '/', httpOnly: true, secure: false, sameSite: 'Lax' }]);
    expect(entry.response.content).toEqual({ size: 11, mimeType: 'application/json', text: '{"ok":true}' });
    expect(entry).toMatchObject({ serverIPAddress: '1.2.3.4', pageref: 'page_1', _priority: 'High', _resourceType: 'fetch' });
  });

  it('reads back what it wrote', () => {
    const [back] = recordsFromHar(JSON.stringify(harLog([full])));
    expect(back).toMatchObject({
      url: full.url, method: 'POST', status: 201, statusText: 'Created', protocol: 'h2', ip: '1.2.3.4', startTime: 1000, endTime: 1200,
      requestHeaders: full.requestHeaders, responseHeaders: full.responseHeaders, requestBody: { text: '{"a":1}', form: null },
      responseBody: { text: '{"ok":true}', encoding: '' }, resourceSize: 11, transferSize: 300, priority: 'High', imported: true, finished: true,
      messages: [{ direction: 'send', time: 1500, data: 'hi', binary: false }],
    });
    expect(kindOf(back)).toBe('fetch');
    expect(timingPhases(back)).toEqual(timingPhases(full));
  });

  it('refuses what isn’t HAR', () => {
    expect(() => recordsFromHar('nope')).toThrow('not-har');
    expect(() => recordsFromHar({ log: {} })).toThrow('not-har');
  });
});

describe('properties as text', () => {
  const pairs = [{ name: 'a', value: '1' }, { name: 'a', value: '2' }, { name: 'b', value: 'x|y' }];

  it('copies selected headers as lines, JSON or a table', () => {
    expect(pairsText(pairs)).toBe('a: 1\na: 2\nb: x|y');
    expect(JSON.parse(pairsText(pairs, 'json'))).toEqual({ a: ['1', '2'], b: 'x|y' });
    expect(pairsText(pairs, 'table')).toBe('| Name | Value |\n| --- | --- |\n| a | 1 |\n| a | 2 |\n| b | x\\|y |');
  });

  it('copies several requests’ properties', () => {
    const rows = [[{ name: 'Status', value: '200' }, { name: 'Time', value: '5 ms' }], [{ name: 'Status', value: '404' }, { name: 'Time', value: '9 ms' }]];
    expect(recordsText(rows)).toBe('Status: 200\nTime: 5 ms\n\nStatus: 404\nTime: 9 ms');
    expect(JSON.parse(recordsText(rows, 'json'))).toEqual([{ Status: '200', Time: '5 ms' }, { Status: '404', Time: '9 ms' }]);
    expect(recordsText(rows, 'table')).toBe('| Status | Time |\n| --- | --- |\n| 200 | 5 ms |\n| 404 | 9 ms |');
  });
});

describe('cookies and payloads', () => {
  it('parses cookies and Set-Cookie lines', () => {
    expect(parseCookies('a=1; b = x=y')).toEqual([{ name: 'a', value: '1' }, { name: 'b', value: 'x=y' }]);
    expect(parseSetCookie('id=7; Domain=.example.com; Max-Age=60; Secure; SameSite=None; Partitioned')).toMatchObject({
      name: 'id', value: '7', domain: '.example.com', maxAge: '60', secure: true, httpOnly: false, sameSite: 'None', partitioned: true,
    });
    expect(responseCookies(record({ responseHeaders: headers({ 'set-cookie': 'a=1\nb=2' }) })).map((cookie) => cookie.name)).toEqual(['a', 'b']);
  });

  it('shows what a request sent', () => {
    expect(queryParameters('https://a.com/?x=1&y=a%20b')).toEqual([{ name: 'x', value: '1' }, { name: 'y', value: 'a b' }]);
    expect(payloadOf(record())).toBeNull();
    expect(payloadOf(record({ requestBody: { text: '{"a":[1]}', form: null } }))).toMatchObject({ kind: 'json', json: { a: [1] } });
    expect(payloadOf(record({ requestBody: { text: 'a=1&b=2', form: null }, requestHeaders: headers({ 'Content-Type': 'application/x-www-form-urlencoded' }) })).params)
      .toEqual([{ name: 'a', value: '1' }, { name: 'b', value: '2' }]);
    expect(payloadOf(record({ requestBody: { text: 'hello', form: null } }))).toEqual({ kind: 'text', text: 'hello' });
  });
});

describe('errors', () => {
  it('explains net::ERR_ codes and Firefox’s', () => {
    expect(errorKind('net::ERR_NAME_NOT_RESOLVED')).toBe('nameNotResolved');
    expect(errorKind('NS_ERROR_UNKNOWN_HOST')).toBe('nameNotResolved');
    expect(errorKind('net::ERR_CONNECTION_REFUSED')).toBe('refused');
    expect(errorKind('net::ERR_CERT_DATE_INVALID')).toBe('certificate');
    expect(errorKind('net::ERR_BLOCKED_BY_CLIENT')).toBe('blockedByClient');
    expect(errorKind('net::ERR_ABORTED')).toBe('aborted');
    expect(errorKind('net::ERR_TOO_MANY_REDIRECTS')).toBe('tooManyRedirects');
    expect(errorKind('net::ERR_SOMETHING_NEW')).toBe('other');
    expect(errorKind('')).toBe('');
  });
});

describe('the response viewers', () => {
  it('chooses a viewer by media type or extension', () => {
    expect(viewOf('application/problem+json')).toBe('json');
    expect(viewOf('text/javascript')).toBe('javascript');
    expect(viewOf('image/svg+xml')).toBe('image');
    expect(viewOf('application/octet-stream')).toBe('binary');
    expect(viewOf('', 'https://a.com/x.woff2')).toBe('font');
  });

  it('pretty-prints and colours', () => {
    expect(prettyText('{"a":[1]}', 'json')).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(prettyText('a{color:red;margin:0}', 'css')).toBe('a {\n  color:red;\n  margin:0\n}');
    expect(highlight('{"a":1}', 'json')).toEqual([
      { text: '{', kind: 'punctuation' }, { text: '"a"', kind: 'property' }, { text: ':', kind: 'punctuation' }, { text: '1', kind: 'number' }, { text: '}', kind: 'punctuation' },
    ]);
    expect(jsonPath(['a', 0, 'b c'])).toBe('$.a[0]["b c"]');
  });

  it('reads Server-Timing', () => {
    expect(parseServerTiming('db;dur=53.2;desc="Database", cache;desc=hit')).toEqual([
      { name: 'db', duration: 53.2, description: 'Database' }, { name: 'cache', duration: null, description: 'hit' },
    ]);
  });

  it('keeps text bodies as text and binary ones as Base64', () => {
    expect(responseBodyOf(new TextEncoder().encode('{"a":1}'), 'application/json; charset=utf-8')).toEqual({ text: '{"a":1}', encoding: '', mimeType: 'application/json', truncated: false });
    expect(responseBodyOf(new Uint8Array([137, 80]), 'image/png')).toMatchObject({ text: btoa(String.fromCharCode(137, 80)), encoding: 'base64' });
  });
});

describe('replay', () => {
  it('sends again what a page may send', () => {
    const get = record({ requestHeaders: headers({ ':path': '/', Accept: 'x', Cookie: 'a=1', 'X-Token': 't', 'Sec-Fetch-Mode': 'cors' }) });
    expect(replayOf(get)).toEqual({ url: get.url, method: 'GET', headers: [['Accept', 'x'], ['X-Token', 't']], body: null, form: null });
    const form = record({ requestHeaders: headers({ 'Content-Type': 'multipart/form-data; boundary=x' }), requestBody: { text: 'f=1', form: [['f', '1']] } }, { method: 'POST' });
    expect(replayOf(form)).toMatchObject({ headers: [], body: null, form: [['f', '1']] });
    const json = record({ requestHeaders: headers({ 'Content-Type': 'application/json' }), requestBody: { text: '{}', form: null } }, { method: 'PUT' });
    expect(replayOf(json)).toMatchObject({ headers: [['Content-Type', 'application/json']], body: '{}', form: null });
  });
});
