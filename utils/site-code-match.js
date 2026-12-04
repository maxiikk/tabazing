// Where a Site CSS & JS rule applies, and the addresses it is for (classic script, no imports: the editor in a page reads it
// as globalThis.__tabazingSiteCodeMatch, the background and the manager page import it for that). A rule applies to:
//   'site'     a site: its origin ('https://shop.example.com', with a port when it has one; 'file://': every file);
//   'page'     one page: its address without the #part ('https://example.com/app?tab=2');
//   'pattern'  a match pattern, as extensions write them ('https://*.example.com/app/*', '*://example.com/*', '<all_urls>');
//   'regex'    a regular expression, tested against the address without its #part.
// Each is a regular expression in the end (`matchSource`): site-css.js and the scripts' guard test the page's address with it.
// The browser is told the hosts it is for (`hostPatterns`: what scripting and userScripts register a script with), so nothing
// is put in pages of other sites; a regular expression whose host can't be read from it is registered for every site, and
// only its guard decides.
(() => {
  const SCOPES = Object.freeze(['site', 'page', 'pattern', 'regex']);
  const BROAD = Object.freeze(['*://*/*', 'file:///*']);
  const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const withoutHash = (url) => String(url || '').replace(/#.*$/s, '');
  const parse = (url) => { try { return new URL(url); } catch { return null; } };

  /** A page's site: 'https://host[:port]' (lower case), 'file://', else '' (not a web page or a file). */
  function originOf(url) {
    const parsed = parse(url);
    if (!parsed) return '';
    if (parsed.protocol === 'file:') return 'file://';
    return /^https?:$/.test(parsed.protocol) ? parsed.origin.toLowerCase() : '';
  }
  /** A site as written ('example.com', 'https://example.com/', 'http://localhost:3000/x'): its origin, else ''. */
  function cleanSite(value) {
    const text = String(value || '').trim();
    if (/^file:\/*$/i.test(text)) return 'file://';
    return originOf(/^[a-z][\w+.-]*:/i.test(text) ? text : 'https://' + text);
  }
  /** A page as written: its address without the #part (http, https or file), else ''. */
  function cleanPage(value) {
    const text = String(value || '').trim();
    const parsed = parse(/^[a-z][\w+.-]*:/i.test(text) ? text : 'https://' + text);
    return parsed && /^(https?|file):$/.test(parsed.protocol) ? withoutHash(parsed.href) : '';
  }

  // A match pattern's parts: { scheme, host, port, path }, else null. The host may be '*', or start with '*.'.
  function patternParts(pattern) {
    const text = String(pattern || '').trim();
    if (text === '<all_urls>') return { scheme: 'all', host: '*', port: '', path: '/*' };
    const found = /^(\*|https?|file):\/\/([^/]*)(\/.*)$/.exec(text);
    if (!found) return null;
    const [, scheme, authority, path] = found;
    if (scheme === 'file') return authority ? null : { scheme, host: '', port: '', path };
    const hostFound = /^(\*|(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::(\d{1,5}|\*))?$/i.exec(authority);
    if (!hostFound) return null;
    return { scheme, host: hostFound[1].toLowerCase(), port: hostFound[2] || '', path };
  }
  const isPattern = (pattern) => !!patternParts(pattern);
  // A match pattern as a regular expression over a whole address (without its #part).
  function patternSource(pattern) {
    const parts = patternParts(pattern);
    if (!parts) return '';
    const path = parts.path.split('*').map(escape).join('.*');
    if (parts.scheme === 'all') return '^(?:https?|file)://.*$';
    if (parts.scheme === 'file') return `^file://${path}$`;
    const scheme = parts.scheme === '*' ? 'https?' : parts.scheme;
    const host = parts.host === '*' ? '[^/:]+' : parts.host.startsWith('*.') ? `(?:[^/:]+\\.)?${escape(parts.host.slice(2))}` : escape(parts.host);
    const port = parts.port === '*' ? '(?::\\d+)?' : parts.port ? `:${parts.port}` : '(?::\\d+)?';
    return `^${scheme}://${host}${port}${path}$`;
  }
  const regexError = (source) => { try { new RegExp(source); return ''; } catch (error) { return String(error && error.message || error); } };

  /** Whether a rule's `target` is one its scope can use: '' when it is, else what is wrong ('site', 'page', 'pattern', or the regular expression's error). */
  function targetProblem(scope, target) {
    const text = String(target || '').trim();
    if (scope === 'site') return cleanSite(text) ? '' : 'site';
    if (scope === 'page') return cleanPage(text) ? '' : 'page';
    if (scope === 'pattern') return isPattern(text) ? '' : 'pattern';
    if (scope === 'regex') return text ? regexError(text) : 'regex';
    return 'scope';
  }
  /** A target as kept: a site's origin, a page's address, a pattern or an expression trimmed; '' when it isn't one. */
  function cleanTarget(scope, target) {
    const text = String(target || '').trim();
    if (scope === 'site') return cleanSite(text);
    if (scope === 'page') return cleanPage(text);
    return targetProblem(scope, text) ? '' : text;
  }
  /** What a rule made on `url` starts with for each scope: its site, the page, a pattern of its site, an expression of it. */
  function defaultTarget(scope, url) {
    const origin = originOf(url);
    if (scope === 'page') return cleanPage(url);
    if (scope === 'pattern') {
      if (origin === 'file://') return 'file:///*';
      const parsed = parse(url);
      return parsed ? `${parsed.protocol}//${parsed.hostname}/*` : '';
    }
    if (scope === 'regex') return origin === 'file://' ? '^file:///' : origin ? `^${escape(origin)}/` : '';
    return origin;
  }

  /** The regular expression (its source) a rule tests a page's address with (without the #part), else '' (no valid target). */
  function matchSource(rule) {
    const scope = rule && rule.scope, target = cleanTarget(scope, rule && rule.target);
    if (!target) return '';
    if (scope === 'site') return target === 'file://' ? '^file://' : `^${escape(target)}(?:[/?]|$)`;
    if (scope === 'page') return `^${escape(target)}$`;
    if (scope === 'pattern') return patternSource(target);
    return target;
  }
  const compiled = new Map();
  /** Whether a rule applies to the page at `url`. */
  function ruleMatches(rule, url) {
    const source = matchSource(rule);
    if (!source) return false;
    let expression = compiled.get(source);
    if (!expression) {
      try { expression = new RegExp(source); } catch { return false; }
      if (compiled.size > 500) compiled.clear();
      compiled.set(source, expression);
    }
    return expression.test(withoutHash(url));
  }
  /** Whether a page's address is one a rule can be about at all (a web page or a file). */
  const canHaveRules = (url) => !!originOf(url);

  // The host a regular expression names at its start ('^https://(www\.)?example\.com/' -> { scheme: '*' or 'https', host }), else null.
  function regexHost(source) {
    const found = /^\^(https\??|http|\(\?:https\?\)|\(https\?\)):\\?\/\\?\/((?:[a-z0-9-]+|\\\.)+)(?=\\?\/|:|\$|\(\?:\[\/\?\]|\[\/\?\]|$)/i.exec(String(source || ''));
    if (!found) return null;
    const host = found[2].replace(/\\\./g, '.').toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return null;
    return { scheme: /^http$/i.test(found[1]) ? 'http' : /^https$/i.test(found[1]) ? 'https' : '*', host };
  }
  /**
   * The match patterns the browser is told a rule is for (it puts the rule's scripts in those pages only; the rule's own
   * expression then decides): its site's host, any port; a pattern itself, without a port; every site when a regular
   * expression doesn't say its host.
   */
  function hostPatterns(rule) {
    const scope = rule && rule.scope, target = cleanTarget(scope, rule && rule.target);
    if (!target) return [];
    if (scope === 'site' || scope === 'page') {
      if (target === 'file://' || target.startsWith('file:')) return ['file:///*'];
      const parsed = parse(target);
      return parsed ? [`${parsed.protocol}//${parsed.hostname}/*`] : [];
    }
    if (scope === 'pattern') {
      const parts = patternParts(target);
      if (parts.scheme === 'all') return [...BROAD];
      if (parts.scheme === 'file') return ['file:///*'];
      return [`${parts.scheme}://${parts.host}/*`];
    }
    const host = regexHost(target);
    if (/^\^file:/i.test(target)) return ['file:///*'];
    return host ? [`${host.scheme}://${host.host}/*`] : [...BROAD];
  }
  /** Whether a rule's scripts are put in every site's pages (a regular expression whose host isn't plain at its start). */
  const isBroad = (rule) => rule && rule.scope === 'regex' && hostPatterns(rule).length === BROAD.length && hostPatterns(rule).every((pattern, index) => pattern === BROAD[index]);
  /** What a rule is grouped under in the list: its host ('example.com'), 'file://', or '' (every site, or an expression). */
  function siteLabel(rule) {
    const patterns = hostPatterns(rule);
    if (!patterns.length || isBroad(rule) || (rule.scope === 'pattern' && rule.target.trim() === '<all_urls>')) return '';
    if (patterns[0] === 'file:///*') return 'file://';
    const found = /^[^:]+:\/\/(\*\.)?([^/]+)\//.exec(patterns[0]);
    return found ? (found[2] === '*' ? '' : found[2]) : '';
  }
  /** An address that a rule applies to, to open it at (its page, its site's home; '' when there is none to guess). */
  function openableUrl(rule) {
    const scope = rule && rule.scope, target = cleanTarget(scope, rule && rule.target);
    if (!target) return '';
    if (scope === 'page') return target;
    if (scope === 'site') return target === 'file://' ? '' : target + '/';
    const site = siteLabel(rule);
    if (!site || site === 'file://' || site.includes('*')) return '';
    const parts = scope === 'pattern' ? patternParts(target) : null;
    const path = parts && parts.path && !parts.path.includes('*') ? parts.path : '/';
    return `${parts && parts.scheme === 'http' ? 'http' : 'https'}://${site}${path}`;
  }

  globalThis.__tabazingSiteCodeMatch = Object.freeze({
    SCOPES, BROAD, originOf, cleanSite, cleanPage, isPattern, patternSource, targetProblem, cleanTarget, defaultTarget, matchSource, ruleMatches, canHaveRules,
    hostPatterns, isBroad, siteLabel, openableUrl, withoutHash,
  });
})();
