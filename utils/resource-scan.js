// What the media downloader's Links, Archives, SVGs and Icons kinds list, read from a page and its frames when one of those
// kinds is first opened (utils/media-downloads.js findResources; utils/page-resources.js sorts it out). Injected with
// chrome.scripting.executeScript: the function uses nothing from outside it, and only reads the page.

/**
 * Raw finds of this frame: { url, title, top, links: [{ url, text, download, type }], svgs: [{ url?, markup?, name, width,
 * height, source }], icons: [{ url, rel, sizes, type, color }], tiles: [{ url, name }], social: [{ url, name, width, height }],
 * manifest, truncated }. Capped (and cheap): links, SVGs and the elements whose styles are read.
 */
export function scanPageResources() {
  const LINK_LIMIT = 5000, SVG_LIMIT = 300, ELEMENT_LIMIT = 30000, STYLE_LIMIT = 3000, MARKUP_LIMIT = 60000, DESCENDANT_LIMIT = 500, TEXT_LIMIT = 200;
  const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
  const absolute = (value) => { try { return new URL(String(value).trim(), document.baseURI).href; } catch { return ''; } };
  const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT);
  const isSvgUrl = (url) => /^data:image\/svg\+xml/i.test(url) || /\.svgz?$/i.test(url.split(/[?#]/)[0]);
  let truncated = false;

  // Every element, those in open shadow roots too.
  const elements = [];
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (elements.length >= ELEMENT_LIMIT) { truncated = true; return; }
      elements.push(element);
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };
  walk(document);

  const links = [];
  const addLink = (value, text, extra = {}) => {
    if (links.length >= LINK_LIMIT) { truncated = true; return; }
    const url = absolute(value);
    if (!/^(https?|ftp):/i.test(url)) return;
    links.push({ url, text: clean(text), ...extra });
  };
  const svgs = [];
  const seenSvgs = new Set();
  const addSvg = (entry) => {
    const id = entry.url || entry.markup;
    if (!id) return;
    if (seenSvgs.has(id)) { const known = svgs.find((svg) => (svg.url || svg.markup) === id); if (known) known.count++; return; }
    if (svgs.length >= SVG_LIMIT) { truncated = true; return; }
    seenSvgs.add(id);
    svgs.push({ count: 1, ...entry });
  };
  const nameOf = (element) => clean(element.getAttribute('aria-label') || element.getAttribute('title') || (element.querySelector && element.querySelector(':scope > title') || {}).textContent
    || element.getAttribute('alt') || element.id || String(element.getAttribute('class') || '').split(/\s+/)[0]);

  // An inline <svg> as a file of its own: what it borrows from elsewhere in the page (<use href="#…"> symbols, gradients,
  // clip paths and filters named by url(#…)) copied into it, the colours its page's CSS gives it written on it, and its size.
  const serialize = (svg) => {
    const owner = svg.getRootNode && svg.getRootNode().getElementById ? svg.getRootNode() : document;
    const clone = svg.cloneNode(true);
    const wanted = [];
    const referencesIn = (node) => {
      for (const element of [node, ...node.querySelectorAll('*')].slice(0, DESCENDANT_LIMIT)) {
        const href = element.getAttribute('href') || element.getAttribute('xlink:href') || '';
        if (element.localName === 'use' && href.startsWith('#')) wanted.push(href.slice(1));
        for (const attribute of ['fill', 'stroke', 'clip-path', 'mask', 'filter', 'marker-start', 'marker-mid', 'marker-end']) {
          const match = /url\(\s*['"]?#([^'")\s]+)/.exec(element.getAttribute(attribute) || '');
          if (match) wanted.push(match[1]);
        }
      }
    };
    referencesIn(svg);
    const copied = [], seen = new Set();
    while (wanted.length && copied.length < 100) {
      const id = wanted.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      let inside = null;
      try { inside = svg.querySelector('#' + CSS.escape(id)); } catch {}
      if (inside) continue;
      const target = owner.getElementById(id);
      if (!target || target.contains(svg)) continue;
      copied.push(target.cloneNode(true));
      referencesIn(target);
    }
    // (the clone's elements are in the same order as the original's: each gets the colours the page's CSS gave it, where that
    // isn't what it would inherit anyway)
    const originals = [svg, ...svg.querySelectorAll('*')].slice(0, DESCENDANT_LIMIT);
    const copies = [clone, ...clone.querySelectorAll('*')];
    originals.forEach((original, index) => {
      const copy = copies[index];
      if (!copy) return;
      const style = getComputedStyle(original);
      const parent = original === svg ? null : getComputedStyle(original.parentElement);
      for (const property of ['fill', 'stroke', 'color', 'fill-opacity', 'stroke-width']) {
        const value = style.getPropertyValue(property);
        if (!value) continue;
        const usual = parent ? parent.getPropertyValue(property) === value
          : (property === 'fill' && value === 'rgb(0, 0, 0)') || (property === 'stroke' && value === 'none') || (property === 'fill-opacity' && value === '1') || (property === 'stroke-width' && value === '1px');
        if (usual && !original.hasAttribute(property)) continue;
        // (a style naming the page's CSS variables means nothing on its own: the value goes in it, which beats the attribute)
        if (/var\(/.test(copy.getAttribute('style') || '')) copy.style.setProperty(property, value);
        else copy.setAttribute(property, value);
      }
    });
    if (copied.length) {
      const definitions = document.createElementNS(SVG_NAMESPACE, 'defs');
      definitions.append(...copied);
      clone.prepend(definitions);
    }
    const box = svg.getBoundingClientRect();
    for (const [attribute, size] of [['width', box.width], ['height', box.height]]) {
      const own = clone.getAttribute(attribute) || '';
      if ((!own || /%|auto/.test(own)) && size > 0) clone.setAttribute(attribute, String(Math.round(size)));
    }
    // (as a namespace declaration: a plain attribute beside the one the page or the serializer writes would make two)
    clone.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns', SVG_NAMESPACE);
    let markup = new XMLSerializer().serializeToString(clone);
    if (/xlink:/.test(markup) && !/xmlns:xlink=/.test(markup)) markup = markup.replace(/^<svg/, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
    return { markup, width: Math.round(box.width), height: Math.round(box.height) };
  };

  let styled = 0;
  for (const element of elements) {
    const tag = element.localName;
    if ((tag === 'a' || tag === 'area') && element.hasAttribute('href')) {
      const image = element.querySelector && element.querySelector('img[alt]');
      addLink(element.getAttribute('href'), clean(element.textContent) || element.getAttribute('aria-label') || element.title || element.getAttribute('alt') || (image && image.alt), {
        download: element.hasAttribute('download') ? clean(element.getAttribute('download')) || true : false, type: clean(element.getAttribute('type')),
      });
    }
    for (const attribute of ['data-href', 'data-url', 'data-download', 'data-download-url', 'data-link']) {
      const value = element.getAttribute(attribute);
      if (value && /^(https?:\/\/|\/|\.\.?\/)/i.test(value.trim())) addLink(value, element.textContent || element.getAttribute('aria-label'), { data: true });
    }
    if (tag === 'svg' && element.namespaceURI === SVG_NAMESPACE && !(element.parentElement && element.parentElement.closest('svg'))) {
      const box = element.getBoundingClientRect();
      if (box.width > 0 || box.height > 0) {
        try {
          const { markup, width, height } = serialize(element);
          if (markup.length <= MARKUP_LIMIT) addSvg({ markup, name: nameOf(element), width, height, source: 'inline' });
          else truncated = true;
        } catch {}
      }
    } else if (tag === 'img') {
      const url = absolute(element.currentSrc || element.getAttribute('src') || '');
      if (isSvgUrl(url)) addSvg({ url, name: nameOf(element), width: element.naturalWidth || element.width || 0, height: element.naturalHeight || element.height || 0, source: 'image' });
    } else if (tag === 'object' || tag === 'embed') {
      const url = absolute(element.getAttribute(tag === 'object' ? 'data' : 'src') || '');
      if (url && (isSvgUrl(url) || /svg/i.test(element.getAttribute('type') || ''))) addSvg({ url, name: nameOf(element), width: element.clientWidth || 0, height: element.clientHeight || 0, source: 'object' });
    }
    if (styled < STYLE_LIMIT && element instanceof Element && element.namespaceURI !== SVG_NAMESPACE) {
      styled++;
      const style = getComputedStyle(element);
      for (const property of ['background-image', 'mask-image', '-webkit-mask-image', 'list-style-image', 'content']) {
        const value = style.getPropertyValue(property);
        if (!value || !value.includes('url(')) continue;
        for (const match of value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) {
          const url = absolute(match[2]);
          if (isSvgUrl(url)) addSvg({ url, name: nameOf(element), width: element.clientWidth || 0, height: element.clientHeight || 0, source: 'css' });
        }
      }
    }
  }

  const icons = [], tiles = [], social = [];
  let manifest = '';
  const top = window === window.top;
  if (top) {
    for (const link of document.querySelectorAll('link[rel][href]')) {
      const rel = String(link.getAttribute('rel') || '').toLowerCase().split(/\s+/);
      const url = absolute(link.getAttribute('href'));
      if (!url) continue;
      if (rel.includes('manifest')) { manifest = manifest || url; continue; }
      const role = rel.includes('mask-icon') ? 'mask-icon' : rel.some((token) => token.startsWith('apple-touch-icon')) ? 'apple-touch-icon' : rel.includes('icon') || rel.includes('fluid-icon') ? 'icon' : rel.includes('image_src') ? 'image_src' : '';
      if (!role) continue;
      if (role === 'image_src') { social.push({ url, name: 'image_src' }); continue; }
      icons.push({ url, rel: role, sizes: clean(link.getAttribute('sizes')), type: clean(link.getAttribute('type')), color: clean(link.getAttribute('color')) });
    }
    const metaContent = (selector) => { const meta = document.querySelector(selector); return meta ? clean(meta.getAttribute('content')) : ''; };
    for (const meta of document.querySelectorAll('meta[name], meta[property]')) {
      const name = String(meta.getAttribute('name') || meta.getAttribute('property') || '').toLowerCase();
      const content = String(meta.getAttribute('content') || '').trim();
      if (!content) continue;
      if (/^msapplication-(tileimage|square\d+x\d+logo|wide\d+x\d+logo)$/.test(name)) tiles.push({ url: absolute(content), name });
      else if (/^(og:image|og:image:url|og:image:secure_url)$/.test(name)) social.push({ url: absolute(content), name: 'og:image', width: Number(metaContent('meta[property="og:image:width"]')) || 0, height: Number(metaContent('meta[property="og:image:height"]')) || 0 });
      else if (/^twitter:image(:src)?$/.test(name)) social.push({ url: absolute(content), name: 'twitter:image' });
    }
  }
  return { url: location.href, title: document.title, top, links, svgs, icons, tiles, social, manifest, truncated };
}
