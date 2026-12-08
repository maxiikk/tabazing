import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const focus = modules.focus;
// jsdom reads no pseudo-element's style: the check goes without, as it does where a browser can't either. And it keeps
// computed styles until the page changes, which focus alone doesn't: a mark on <html> tells it focus moved.
const computed = window.getComputedStyle;
const focusMoved = () => document.documentElement.toggleAttribute('data-focus-moved');
beforeEach(() => {
  document.head.innerHTML = ''; document.body.innerHTML = ''; layOut();
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => { if (pseudo) throw new Error(pseudo); return computed(element); });
  document.addEventListener('focusin', focusMoved);
  document.addEventListener('focusout', focusMoved);
});
afterEach(() => { document.removeEventListener('focusin', focusMoved); document.removeEventListener('focusout', focusMoved); });
const style = (css) => { const element = document.createElement('style'); element.textContent = css; document.head.append(element); };

describe('focus-visible (WCAG 2.4.7) and the indicator (1.4.11, 2.4.13)', () => {
  it('finds focus that changes nothing, a faint indicator and a thin one, and passes a clear one', async () => {
    style('button { outline-style: none; border-style: none; background-color: rgb(255, 255, 255); }'
      + '#faint:focus { outline-style: solid; outline-width: 3px; outline-color: rgb(238, 238, 238); }'
      + '#thin:focus { outline-style: solid; outline-width: 1px; outline-color: rgb(0, 0, 0); }'
      + '#clear:focus { outline-style: solid; outline-width: 3px; outline-color: rgb(0, 0, 0); }');
    document.body.innerHTML = '<button id="none" data-box="0,0,80,30">None</button><button id="faint" data-box="0,40,80,30">Faint</button>'
      + '<button id="thin" data-box="0,80,80,30">Thin</button><button id="clear" data-box="0,120,80,30">Clear</button>';
    const result = await focus.run(contextFor());
    expect(summarize(result)).toEqual([
      ['focus-visible', 'none', 'fail', []],
      ['focus-indicator-contrast', 'faint', 'fail', ['detailIndicatorContrast']],
      ['focus-appearance', 'thin', 'fail', ['detailIndicatorThin']],
    ]);
    expect(result.unseen.map((element) => element.id)).toEqual(['none']);
    expect(result.findings[1].details[0].values).toMatchObject({ expected: 3, color: '#eeeeee', against: '#ffffff' });
    expect(result.checked).toEqual(['focus-visible', 'focus-indicator-contrast', 'focus-appearance']);
  });

  it('counts a change of background, shadow or border as showing focus', () => {
    const resting = { self: { outlineStyle: 'none', outlineWidth: '0px', boxShadow: 'none', backgroundColor: 'rgb(255, 255, 255)' }, before: {}, after: {}, parent: {} };
    const shadow = { ...resting, self: { ...resting.self, boxShadow: 'rgb(0, 0, 255) 0px 0px 0px 3px' } };
    expect(focus.changed(resting, resting)).toBe(false);
    expect(focus.changed(resting, shadow)).toBe(true);
    expect(focus.changed({ ...resting, parent: { backgroundColor: 'rgb(255, 255, 255)' } }, { ...resting, parent: { backgroundColor: 'rgb(0, 0, 0)' } })).toBe(true);
    document.body.innerHTML = '<div style="background-color: rgb(255, 255, 255)"><button id="target">x</button></div>';
    const indicator = focus.indicatorOf(document.getElementById('target'), resting, shadow);
    expect(indicator).toMatchObject({ kind: 'shadow', thickness: 3 });
    expect(focus.measure(indicator)).toMatchObject({ color: '#0000ff', against: '#ffffff', thin: false });
  });

  it('can’t tell the browser’s own ring, and leaves it be', () => {
    const resting = { self: { outlineStyle: 'none', outlineWidth: '0px', outlineColor: '' }, before: {}, after: {}, parent: {} };
    const ring = { ...resting, self: { outlineStyle: 'auto', outlineWidth: '1px', outlineColor: '' } };
    document.body.innerHTML = '<button id="target">x</button>';
    expect(focus.changed(resting, ring)).toBe(true);
    expect(focus.indicatorOf(document.getElementById('target'), resting, ring)).toBeNull();
  });
});

describe('focus obscured (WCAG 2.4.11, 2.4.12)', () => {
  it('finds focus hidden wholly or in part by a fixed bar, and puts focus back', async () => {
    style('button:focus { outline-style: solid; outline-width: 2px; outline-color: rgb(0, 0, 0); }');
    document.body.innerHTML = '<header id="bar" style="position: fixed" data-box="0,0,1024,60"><span id="logo">Logo</span></header>'
      + '<button id="under" data-box="10,10,80,30">Under</button><button id="half" data-box="10,40,80,40">Half</button><button id="clear" data-box="10,200,80,30">Clear</button>';
    const bar = document.getElementById('logo');
    document.elementFromPoint = vi.fn((x, y) => (y < 60 ? bar : null));
    try {
      const result = await focus.run(contextFor());
      expect(summarize(result)).toEqual([
        ['focus-obscured', 'under', 'fail', ['detailHiddenBy']],
        ['focus-obscured-partly', 'half', 'fail', ['detailHiddenBy']],
      ]);
      expect(result.findings[0].details[0].values.selector).toBe('#bar');
      expect(result.checked).toContain('focus-obscured');
    } finally { delete document.elementFromPoint; }
    expect(document.activeElement).toBe(document.body);
  });
});
