import { describe, it, expect, beforeEach } from 'vitest';
import { common, layOut, contextFor } from '../../helpers/accessibility-checks.js';

beforeEach(() => { document.body.innerHTML = ''; document.body.removeAttribute('style'); layOut(); });

describe('colours', () => {
  it('reads the colours getComputedStyle gives, and nothing else', () => {
    expect(common.parseColor('rgb(255, 0, 10)')).toEqual({ r: 255, g: 0, b: 10, a: 1 });
    expect(common.parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(common.parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(common.parseColor('transparent').a).toBe(0);
    expect(common.parseColor('currentcolor')).toBeNull();
  });

  it('measures contrast as WCAG does', () => {
    const black = common.parseColor('#000'), white = common.parseColor('#fff');
    expect(common.contrastRatio(black, white)).toBeCloseTo(21, 5);
    expect(common.contrastRatio(common.parseColor('#767676'), white)).toBeCloseTo(4.54, 2);
    expect(common.hexOf(common.blend({ r: 0, g: 0, b: 0, a: 0.5 }, white))).toBe('#808080');
  });

  it('finds the colour behind an element through see-through layers, and none behind an image', () => {
    document.body.innerHTML = '<div id="outer" style="background-color: rgb(0, 0, 255)"><div id="inner" style="background-color: rgba(255, 255, 255, 0.5)"><span id="text">a</span></div></div>'
      + '<div style="background-image: url(x.png)"><span id="over-image">b</span></div>';
    expect(common.hexOf(common.backgroundOf(document.getElementById('text')))).toBe('#8080ff');
    expect(common.hexOf(common.backgroundOf(document.getElementById('inner'), { self: false }))).toBe('#0000ff');
    expect(common.backgroundOf(document.getElementById('over-image'))).toBeNull();
  });
});

describe('elements', () => {
  it('tells what looks clickable: a widget role, a click handler or the hand cursor, not native controls nor their parts', () => {
    document.body.innerHTML = '<div id="role" role="button"></div><div id="handler" onclick=""></div><div id="cursor" style="cursor: pointer"><span id="inside" style="cursor: pointer">x</span></div>'
      + '<button id="native"><span id="part" onclick="">x</span></button><div id="plain"></div>';
    const looks = (id) => common.looksInteractive(document.getElementById(id));
    expect(['role', 'handler', 'cursor', 'inside', 'native', 'part', 'plain'].map(looks)).toEqual([true, true, true, false, false, false, false]);
  });

  it('names elements as screen readers would, near enough', () => {
    document.body.innerHTML = '<span id="label">Close dialog</span><button id="labelled" aria-labelledby="label"></button><button id="aria" aria-label="Menu"></button>'
      + '<button id="image"><img alt="Search"></button><label for="field">Email</label><input id="field">';
    const name = (id) => common.nameOf(document.getElementById(id));
    expect(['labelled', 'aria', 'image', 'field'].map(name)).toEqual(['Close dialog', 'Menu', 'Search', 'Email']);
  });

  it('presses Tab as the page’s scripts hear it, and tells whether they cancelled it', () => {
    document.body.innerHTML = '<input id="field">';
    const field = document.getElementById('field');
    const heard = [];
    field.addEventListener('keydown', (event) => { heard.push(event.shiftKey); if (event.shiftKey) event.preventDefault(); });
    expect([common.pressTab(field), common.pressTab(field, true)]).toEqual([false, true]);
    expect(heard).toEqual([false, true]);
  });

  it('puts focus back where it was after a check moved it', async () => {
    document.body.innerHTML = '<button id="first" data-box="0,0,50,20">1</button><button id="second" data-box="0,30,50,20">2</button>';
    document.getElementById('first').focus();
    await common.keepingPage(async () => { common.focusOn(document.getElementById('second')); });
    expect(document.activeElement.id).toBe('first');
  });

  it('gives a check the tab order without the tool’s own elements, capped', () => {
    document.body.innerHTML = '<button id="b" data-box="0,0,50,20" tabindex="2">b</button><button id="a" data-box="0,0,50,20" tabindex="1">a</button>'
      + '<button id="c" data-box="0,0,50,20">c</button><button id="own" data-box="0,0,50,20">own</button><button id="hidden">no box</button>';
    const context = contextFor({ own: (element) => element.id === 'own', cap: 2 });
    expect(context.tabbables.map((element) => element.id)).toEqual(['a', 'b']);
    expect(context.capped).toBe(true);
  });
});
