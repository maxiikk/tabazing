// The colours a page uses, for the colour dialog's "Page palette": the background runs this in the page (chrome.scripting.
// executeScript({ func: pageColors })), so it must stay self-contained: no imports, no outside variables.

/**
 * The colours of the elements on screen, each weighed by how much of the page it covers: backgrounds by their area,
 * text by its length (times its size), borders by their length: [{ color: CSS text as computed, weight }].
 */
export function pageColors() {
  const weights = new Map();
  const add = (color, weight) => {
    if (!color || weight <= 0 || /^rgba\(.*,\s*0\)$/.test(color) || color === 'transparent') return;
    weights.set(color, (weights.get(color) || 0) + weight);
  };
  const width = innerWidth, height = innerHeight;
  const elements = document.body ? [document.documentElement, ...document.body.querySelectorAll('*')] : [document.documentElement];
  let looked = 0;
  for (const element of elements) {
    if (looked > 4000) break;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.right < 0 || box.top > height || box.left > width) continue;
    looked++;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const visible = (Math.min(box.right, width) - Math.max(box.left, 0)) * (Math.min(box.bottom, height) - Math.max(box.top, 0));
    add(style.backgroundColor, visible);
    const ownText = [...element.childNodes].reduce((length, node) => length + (node.nodeType === 3 ? node.textContent.trim().length : 0), 0);
    if (ownText) add(style.color, ownText * parseFloat(style.fontSize || '16') * 4);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const thickness = parseFloat(style['border' + side + 'Width']);
      if (thickness > 0 && style['border' + side + 'Style'] !== 'none') add(style['border' + side + 'Color'], thickness * (side === 'Top' || side === 'Bottom' ? box.width : box.height));
    }
    if (element instanceof SVGElement) { add(style.fill, visible / 4); }
  }
  return [...weights].map(([color, weight]) => ({ color, weight: Math.round(weight) }));
}
