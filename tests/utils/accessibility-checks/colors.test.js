import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const colors = modules.colors;
beforeEach(() => { document.body.innerHTML = ''; layOut(); });

describe('non-text contrast of fields (WCAG 1.4.11)', () => {
  it('finds a field whose edge hardly stands out, passes clear ones, and skips disabled ones', async () => {
    const border = (color) => `border-style: solid; border-width: 1px; border-color: ${color}; background-color: rgb(255, 255, 255)`;
    document.body.innerHTML = `<div style="background-color: rgb(255, 255, 255)">`
      + `<input id="faint" style="${border('rgb(238, 238, 238)')}" data-box="0,0,200,30">`
      + `<input id="clear" style="${border('rgb(118, 118, 118)')}" data-box="0,40,200,30">`
      + `<input id="filled" style="border-style: none; background-color: rgb(0, 0, 0)" data-box="0,80,200,30">`
      + `<input id="off" disabled style="${border('rgb(238, 238, 238)')}" data-box="0,120,200,30"></div>`;
    const result = await colors.run(contextFor());
    expect(summarize(result)).toEqual([['non-text-contrast', 'faint', 'fail', ['detailEdgeContrast']]]);
    expect(result.findings[0].details[0].values).toMatchObject({ expected: 3, color: '#eeeeee', against: '#ffffff' });
    expect(result.checked).toEqual(['non-text-contrast']);
  });

  it('can’t tell over an image', () => {
    document.body.innerHTML = '<div style="background-image: url(x.png)"><input id="field" data-box="0,0,200,30"></div>';
    expect(colors.edgeOf(document.getElementById('field'))).toBeNull();
  });
});

describe('the colour vision preview', () => {
  it('has a filter for each kind of colour blindness, as feColorMatrix values', () => {
    expect(Object.keys(colors.VISION)).toEqual(['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia']);
    expect(colors.matrixValues(colors.VISION.achromatopsia)).toBe('0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0.2126 0.7152 0.0722 0 0 0 0 0 1 0');
  });
});
