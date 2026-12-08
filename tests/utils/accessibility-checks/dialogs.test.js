import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const dialogs = modules.dialogs;
beforeEach(() => { document.body.innerHTML = ''; layOut(); });

/** A dialog over the page: a button behind it, two inside; `attributes` on the dialog, `trap` to make Tab cycle inside. */
function page(attributes, { trap = false } = {}) {
  document.body.innerHTML = '<main><p>Page text</p><button id="behind" data-box="0,0,80,30">Behind</button></main>'
    + `<div id="dialog" ${attributes} data-box="100,100,400,300"><h2 id="title">Settings</h2><button id="first" data-box="110,150,80,30">First</button><button id="last" data-box="200,150,80,30">Last</button></div>`;
  const dialog = document.getElementById('dialog');
  if (trap) {
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const [first, last] = [document.getElementById('first'), document.getElementById('last')];
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    });
  }
  return dialog;
}
const run = (focusAtStart) => dialogs.run({ ...contextFor(), focusAtStart: focusAtStart && document.getElementById(focusAtStart) });

describe('modal dialogs (WCAG 2.4.3, 2.1.2, 4.1.2, the APG dialog pattern)', () => {
  it('finds a modal that focus isn’t in and Tab leaves, and lists it to check Esc and focus return by hand', async () => {
    page('role="dialog" aria-modal="true" aria-labelledby="title"');
    const result = await run('behind');
    expect(summarize(result)).toEqual([
      ['modal-focus-inside', 'dialog', 'fail', []],
      ['modal-focus-trap', 'dialog', 'fail', ['detailTabLeaves']],
      ['modal-review', 'dialog', 'review', []],
    ]);
    expect(result.checked).toEqual(expect.arrayContaining(['modal-focus-inside', 'modal-focus-trap', 'modal-background', 'modal-review']));
  });

  it('passes a modal that holds focus and keeps Tab inside', async () => {
    page('role="dialog" aria-modal="true" aria-labelledby="title"', { trap: true });
    expect(summarize(await run('first'))).toEqual([['modal-review', 'dialog', 'review', []]]);
  });

  it('finds the page behind a dialog that keeps focus left to screen readers without aria-modal', async () => {
    page('role="dialog" aria-labelledby="title"', { trap: true });
    expect(summarize(await run('first'))).toEqual([
      ['modal-background', 'dialog', 'fail', ['detailNotAriaModal']],
      ['modal-review', 'dialog', 'review', []],
    ]);
  });

  it('counts the page behind hidden when it is inert or aria-hidden', async () => {
    page('role="dialog" aria-labelledby="title"', { trap: true });
    document.querySelector('main').setAttribute('aria-hidden', 'true');
    expect(summarize(await run('first'))).toEqual([['modal-review', 'dialog', 'review', []]]);
  });

  it('finds a <dialog> without a name', async () => {
    page('open aria-modal="true"', { trap: true });
    document.getElementById('dialog').outerHTML = document.getElementById('dialog').outerHTML.replace(/^<div/, '<dialog').replace(/<\/div>$/, '</dialog>');
    const dialog = document.getElementById('dialog');
    dialog.querySelector('h2').removeAttribute('id');
    const result = await dialogs.run({ ...contextFor(), focusAtStart: document.getElementById('first') });
    expect(summarize(result).map(([rule]) => rule)).toContain('modal-name');
  });

  it('leaves alone a dialog that lets the page be used (not modal), and closed ones', async () => {
    page('role="dialog" aria-labelledby="title"');
    expect((await run('behind')).findings).toEqual([]);
    document.body.innerHTML = '<dialog id="closed" data-box="0,0,10,10"><button>x</button></dialog>';
    expect(dialogs.openDialogs(contextFor())).toEqual([]);
  });
});
