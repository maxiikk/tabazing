// Page errors (a page tool), in the page's own JavaScript world (classic script, "world": "MAIN"; registered for every
// page's top frame only while Page errors collects, and put into the pages open as it is turned on): what goes wrong
// there — errors thrown and promises rejected with nothing to catch them, console.error calls, Content-Security-Policy
// refusals — gathered for a second, then said in one DOM event that error-relay.js (the isolated world) passes on to the
// background. The page's requests that fail are seen by the background itself (webRequest).
//
// Security: the page sees and can fake all of this (same world). That only changes what Page errors lists for this tab;
// the background checks every report and keeps it for this tab only. console.error still does all it did: what it is
// given goes on to the page's own console.error, unchanged.
//
// Idempotent: a second copy of the same version does nothing; a newer one retires the older and takes over.
(() => {
  const KEY = Symbol.for('tabazing.pageErrors');
  const VERSION = 1;
  const previous = window[KEY];
  if (previous && previous.version >= VERSION) return;
  if (previous && typeof previous.retire === 'function') previous.retire();
  const EVENT = 'tabazing:page-errors'; // error-relay.js listens for this
  const BATCH_MAX = 50; // a second's errors past this are left out (a page throwing in a loop)
  const WAIT_MILLISECONDS = 1000;
  const TEXT_MAX = 1000, STACK_MAX = 4000;
  let queue = [], timer = 0, retired = false;

  const cut = (value, max) => (value.length > max ? value.slice(0, max - 1) + '…' : value);
  // What console.error was given, as the console would show it in a line (an error by its stack's first line).
  function describe(value) {
    try {
      if (typeof value === 'string') return value;
      if (value instanceof Error) return value.name + ': ' + value.message;
      if (value && typeof value === 'object') {
        if (value instanceof Node) return '<' + String(value.nodeName).toLowerCase() + '>';
        const json = JSON.stringify(value);
        return json === undefined ? String(value) : cut(json, 300);
      }
      return String(value);
    } catch { return Object.prototype.toString.call(value); }
  }
  // The stack an error has, or where console.error was called from (the lines naming this script left out).
  function stackOf(value) {
    try {
      if (value instanceof Error && typeof value.stack === 'string') return cut(value.stack, STACK_MAX);
      if (value === undefined) {
        const lines = String(new Error().stack || '').split('\n').filter((line) => !/error-hook\.js/.test(line));
        return cut(lines.filter((line) => /\S/.test(line) && !/^Error$/.test(line.trim())).join('\n'), STACK_MAX);
      }
    } catch {}
    return '';
  }
  function push(entry) {
    if (retired || queue.length >= BATCH_MAX) return;
    queue.push({ ...entry, message: cut(String(entry.message || ''), TEXT_MAX) });
    if (!timer) timer = setTimeout(flush, WAIT_MILLISECONDS);
  }
  function flush() {
    timer = 0;
    if (!queue.length) return;
    const batch = queue;
    queue = [];
    try { document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify(batch) })); } catch {}
  }

  // An error thrown with nothing to catch it (a resource that failed to load is the background's: it sees the request).
  function onError(event) {
    if (!(event instanceof ErrorEvent)) return;
    const error = event.error;
    push({ kind: 'error', message: event.message || describe(error), source: event.filename || '', line: event.lineno || null, column: event.colno || null, stack: stackOf(error) });
  }
  function onRejection(event) {
    const reason = event.reason;
    push({ kind: 'rejection', message: reason instanceof Error ? reason.name + ': ' + reason.message : describe(reason), stack: stackOf(reason), source: '' });
  }
  function onViolation(event) {
    const blocked = event.blockedURI || 'inline';
    push({ kind: 'csp', message: `${event.effectiveDirective || event.violatedDirective}: ${blocked}`, source: event.sourceFile || '', line: event.lineNumber || null, column: event.columnNumber || null });
  }
  const original = console.error;
  const wrapped = function (...values) {
    try {
      const error = values.find((value) => value instanceof Error);
      push({ kind: 'console', message: values.map(describe).join(' '), stack: error ? stackOf(error) : stackOf(undefined), source: '' });
    } catch {}
    return original.apply(this, values);
  };
  console.error = wrapped;
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection, true);
  document.addEventListener('securitypolicyviolation', onViolation, true);

  function retire() {
    retired = true;
    clearTimeout(timer);
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection, true);
    document.removeEventListener('securitypolicyviolation', onViolation, true);
    if (console.error === wrapped) console.error = original;
    if (window[KEY] && window[KEY].retire === retire) delete window[KEY];
  }
  Object.defineProperty(window, KEY, { value: { version: VERSION, retire }, configurable: true });
})();
