// Broken links (a page tool): which of a page's links lead nowhere. The page's links are gathered in it (its top frame),
// each address is asked for here, in the background, one question at a time from the switcher's dialog (it decides how many
// at once, and stops when it closes): a HEAD request, a GET where the site won't answer HEAD, sent without the browser's
// cookies, so that nothing is done as the user. Links to a part of the page itself (#part) are checked in the page, and so
// are its pictures that failed to load. Links found can be outlined on the page, and scrolled to.
export const LINK_CHECK_LINKS_MAX = 500;
export const LINK_CHECK_TIMEOUT_MILLISECONDS = 10000;
const URL_MAX = 4096, TEXT_MAX = 200;
const MARK = Symbol.for('tabazing.linkMarks');

/**
 * Runs in the page (its top frame): its links to other pages ({ url, text, count }, one per address, the #part left off),
 * those to a part of the page that isn't there ({ url, text }), its pictures that didn't load ({ url, text }) and how many
 * links aren't web links (mail, phone, scripts). Self-contained.
 */
export function collectPageLinks(linksMax, textMax) {
  const words = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, textMax);
  const page = location.href.split('#')[0];
  const links = new Map(), fragments = [], images = [];
  let other = 0, total = 0;
  for (const element of document.querySelectorAll('a[href], area[href]')) {
    let url;
    try { url = new URL(element.getAttribute('href'), document.baseURI); } catch { continue; }
    if (!/^https?:$/.test(url.protocol)) { other++; continue; }
    const image = element.querySelector && element.querySelector('img[alt]');
    const text = words(element.innerText || element.getAttribute('aria-label') || element.title || (image && image.alt) || element.getAttribute('alt'));
    const address = url.href.split('#')[0];
    if (address === page) {
      const part = url.hash.slice(1);
      // (#, a route of a page that draws itself: #/inbox, #!/inbox, a text fragment: #:~:text=)
      if (!part || /^[/!:]/.test(part) || part === 'top') continue;
      let id = part;
      try { id = decodeURIComponent(part); } catch {}
      if (!document.getElementById(id) && !document.getElementsByName(id).length && !fragments.some((fragment) => fragment.url === url.href)) fragments.push({ url: url.href, text });
      continue;
    }
    total++;
    const known = links.get(address);
    if (known) { known.count++; if (!known.text) known.text = text; } else if (links.size < linksMax) links.set(address, { url: address, text, count: 1 });
  }
  for (const image of document.images) {
    const source = image.currentSrc || image.src;
    if (image.complete && image.naturalWidth === 0 && /^https?:/i.test(source) && !images.some((found) => found.url === source)) images.push({ url: source, text: words(image.alt || image.title) });
  }
  return { page: location.href, title: document.title, links: [...links.values()], total, fragments: fragments.slice(0, linksMax), images: images.slice(0, linksMax), other };
}

/**
 * Runs in the page (its top frame): outline the links to `urls` and pictures from them (none: take the outlines off), and
 * scroll to the first of `focus`'s. Their own outline comes back as it was. Resolves to how many are outlined.
 */
export function markPageLinks(urls, focus, markKey) {
  const key = Symbol.for(markKey);
  const marked = window[key] || [];
  for (const { element, outline, offset } of marked) { element.style.outline = outline; element.style.outlineOffset = offset; }
  window[key] = [];
  if (!urls.length) return 0;
  const wanted = new Set(urls);
  const addressOf = (element) => {
    if (element instanceof HTMLImageElement) return element.currentSrc || element.src;
    try { const url = new URL(element.getAttribute('href'), document.baseURI); return wanted.has(url.href) ? url.href : url.href.split('#')[0]; } catch { return ''; }
  };
  let first = null;
  for (const element of document.querySelectorAll('a[href], area[href], img')) {
    const address = addressOf(element);
    if (!wanted.has(address)) continue;
    window[key].push({ element, outline: element.style.outline, offset: element.style.outlineOffset });
    element.style.outline = '3px solid #e5484d';
    element.style.outlineOffset = '2px';
    if (!first && address === focus) first = element;
  }
  if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return window[key].length;
}

/**
 * What an address answers ({ ok, status, redirected, url: where it ended, error }), asked without cookies: a HEAD request, a
 * GET when the site won't take HEAD (or answers it with an error a GET may not get), nothing read past the headers.
 */
export async function checkLink(address, timeout = LINK_CHECK_TIMEOUT_MILLISECONDS) {
  let url;
  try { url = new URL(address); } catch { return { ok: false, status: null, error: 'invalid' }; }
  if (!/^https?:$/.test(url.protocol) || address.length > URL_MAX) return { ok: false, status: null, error: 'invalid' };
  const ask = async (method) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url.href, { method, credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: controller.signal });
      if (method === 'GET' && response.body) response.body.cancel().catch(() => {});
      return { ok: response.ok, status: response.status, redirected: response.redirected, url: response.url || url.href, error: '' };
    } catch (error) {
      return { ok: false, status: null, redirected: false, url: url.href, error: controller.signal.aborted ? 'timeout' : 'network' };
    } finally { clearTimeout(timer); }
  };
  const head = await ask('HEAD');
  if (head.ok || head.error === 'timeout') return head;
  const get = await ask('GET');
  return get.status !== null || head.status === null ? get : head;
}
/** How a link's answer is listed: 'broken', 'restricted' (asks to sign in, refused, too many questions), 'redirected' or 'fine'. */
export function linkVerdict(result) {
  if (!result || result.status === null || result.status === undefined) return 'broken';
  if ([401, 403, 407, 429].includes(result.status)) return 'restricted';
  if (result.status >= 400 || result.status === 0) return 'broken';
  return result.redirected ? 'redirected' : 'fine';
}

const isWebPage = (tab) => !!tab && /^(https?|file):/i.test(tab.url || '');
const inPage = (tab, func, args) => chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func, args })
  .then(([injection] = []) => (injection ? injection.result : undefined), () => undefined);

/**
 * The switcher's questions: { action: 'collect', tabId } (the page's links), { action: 'check', url } (one address's answer),
 * { action: 'mark', tabId, urls, focus } (outlined on the page; no urls: none).
 */
export async function linkCheckAction(message) {
  if (message.action === 'check') {
    if (typeof message.url !== 'string') return { ok: false };
    const result = await checkLink(message.url);
    return { ...result, verdict: linkVerdict(result) };
  }
  const tab = Number.isInteger(message.tabId) ? await chrome.tabs.get(message.tabId).catch(() => null) : null;
  if (!isWebPage(tab)) return { ok: false };
  if (message.action === 'collect') {
    const found = await inPage(tab, collectPageLinks, [LINK_CHECK_LINKS_MAX, TEXT_MAX]);
    return found ? { ok: true, ...found } : { ok: false };
  }
  if (message.action === 'mark') {
    const urls = Array.isArray(message.urls) ? message.urls.filter((url) => typeof url === 'string' && url.length <= URL_MAX).slice(0, LINK_CHECK_LINKS_MAX) : [];
    const focus = typeof message.focus === 'string' ? message.focus : '';
    const count = await inPage(tab, markPageLinks, [urls, focus, MARK.description]);
    return { ok: Number.isInteger(count), count: count || 0 };
  }
  return { ok: false };
}
