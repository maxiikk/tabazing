import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const keyboard = modules.keyboard;
beforeEach(() => { document.body.innerHTML = ''; layOut(); });

describe('keyboard-unreachable (WCAG 2.1.1)', () => {
  it('lists what looks clickable but Tab never reaches, saying why it looks so', async () => {
    document.body.innerHTML = '<div id="handler" onclick="go()" data-box="0,0,80,30">Open</div>'
      + '<span id="role" role="button" data-box="0,40,80,30">Save</span>'
      + '<div id="cursor" style="cursor: pointer" data-box="0,80,80,30">More</div>'
      + '<div id="minus" role="button" tabindex="-1" data-box="0,120,80,30">Minus</div>';
    const result = await keyboard.run(contextFor());
    expect(summarize(result).filter(([rule]) => rule === 'keyboard-unreachable')).toEqual([
      ['keyboard-unreachable', 'handler', 'fail', ['detailLooksClickable']],
      ['keyboard-unreachable', 'role', 'fail', ['detailLooksClickable']],
      ['keyboard-unreachable', 'cursor', 'fail', ['detailLooksClickable']],
      ['keyboard-unreachable', 'minus', 'fail', ['detailLooksClickable']],
    ]);
    expect(result.findings.map((finding) => finding.details[0].values.why)).toEqual(['onclick', 'role="button"', 'cursor: pointer', 'role="button"']);
    expect(result.checked).toContain('keyboard-unreachable');
  });

  it('leaves alone what the keyboard reaches: tabbable, a control inside, a composite widget’s other items, hidden or tiny ones', async () => {
    document.body.innerHTML = '<div role="button" tabindex="0" data-box="0,0,80,30">Reached</div>'
      + '<div onclick="go()" data-box="0,40,80,30"><button data-box="0,40,40,30">Inside</button></div>'
      + '<div role="tablist" data-box="0,80,200,30"><span role="tab" tabindex="0" data-box="0,80,80,30">One</span><span role="tab" tabindex="-1" data-box="90,80,80,30">Two</span></div>'
      + '<div onclick="go()">Not drawn</div><div onclick="go()" data-box="0,120,2,2"></div><div inert><div onclick="go()" data-box="0,130,80,30">Inert</div></div>';
    const result = await keyboard.run(contextFor());
    expect(result.findings.filter((finding) => finding.rule === 'keyboard-unreachable')).toEqual([]);
  });
});

describe('keyboard-trap (WCAG 2.1.2)', () => {
  it('finds focus that Tab and Shift+Tab can’t move on, left to check by hand in an editor', async () => {
    document.body.innerHTML = '<input id="trap" data-box="0,0,100,20"><textarea id="editor" data-box="0,30,100,40"></textarea><button id="after" data-box="0,80,50,20">After</button>';
    for (const id of ['trap', 'editor']) document.getElementById(id).addEventListener('keydown', (event) => { if (event.key === 'Tab') event.preventDefault(); });
    const result = await keyboard.run(contextFor());
    expect(summarize(result)).toEqual([
      ['keyboard-trap', 'trap', 'fail', ['detailTabCancelled']],
      ['keyboard-trap', 'editor', 'review', ['detailTabCancelled']],
    ]);
  });

  it('finds focus pulled back when it moves on', async () => {
    document.body.innerHTML = '<input id="sticky" data-box="0,0,100,20"><button id="next" data-box="0,30,50,20">Next</button>';
    const sticky = document.getElementById('sticky');
    sticky.addEventListener('blur', () => setTimeout(() => sticky.focus()), { once: true });
    const result = await keyboard.run(contextFor());
    expect(summarize(result)).toEqual([['keyboard-trap', 'sticky', 'fail', ['detailFocusPulledBack']]]);
  });

  it('leaves modal dialogs to the dialog check, and puts focus back', async () => {
    document.body.innerHTML = '<button id="start" data-box="0,0,50,20">Start</button><div role="dialog" aria-modal="true" data-box="0,30,300,200"><input id="inside" data-box="0,40,100,20"></div>';
    document.getElementById('inside').addEventListener('keydown', (event) => event.preventDefault());
    document.getElementById('start').focus();
    const result = await keyboard.run(contextFor());
    expect(result.findings).toEqual([]);
    expect(result.checked).toEqual(['keyboard-unreachable', 'keyboard-trap']);
    expect(document.activeElement.id).toBe('start');
  });
});
