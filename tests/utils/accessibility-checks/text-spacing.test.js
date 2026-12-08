import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const textSpacing = modules['text-spacing'];
beforeEach(() => { document.head.innerHTML = ''; document.body.innerHTML = ''; layOut(); });

/** jsdom lays nothing out: the box's content is `tall` pixels high while the bookmarklet's spacing is on, else `short`. */
function measured(element, { short, tall, height = 40 }) {
  const spaced = () => [...document.querySelectorAll('style')].some((style) => style.textContent === textSpacing.SPACING);
  Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => height });
  Object.defineProperty(element, 'scrollHeight', { configurable: true, get: () => (spaced() ? tall : short) });
}

describe('text spacing (WCAG 1.4.12) and reflow (1.4.10, 1.4.4)', () => {
  it('finds a box that cuts its text off only with the bookmarklet’s spacing, and takes the spacing away again', async () => {
    document.body.innerHTML = '<div id="cut" style="overflow-x: hidden; overflow-y: hidden" data-box="0,0,200,40">Some text</div><div id="roomy" style="overflow-x: hidden; overflow-y: hidden" data-box="0,50,200,40">More text</div>'
      + '<div id="already" style="overflow-x: hidden; overflow-y: hidden" data-box="0,100,200,40">Cut already</div>';
    measured(document.getElementById('cut'), { short: 40, tall: 70 });
    measured(document.getElementById('roomy'), { short: 20, tall: 35 });
    measured(document.getElementById('already'), { short: 80, tall: 81 });
    const result = await textSpacing.run(contextFor());
    expect(summarize(result)).toEqual([['text-spacing', 'cut', 'fail', []], ['reflow', null, 'review', []]]);
    expect(document.querySelectorAll('style')).toHaveLength(0);
    expect(result.checked).toEqual(['reflow', 'text-spacing']);
  });

  it('says when the page already scrolls sideways', async () => {
    Object.defineProperty(document.documentElement, 'scrollWidth', { configurable: true, get: () => 3000 });
    try {
      const result = await textSpacing.run(contextFor());
      expect(summarize(result)).toEqual([['reflow', null, 'review', ['detailScrollsSideways']]]);
    } finally { delete document.documentElement.scrollWidth; }
  });
});
