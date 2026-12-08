import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const targetSize = modules['target-size'];
beforeEach(() => { document.body.innerHTML = ''; layOut(); });

describe('target size (enhanced) (WCAG 2.5.5)', () => {
  it('finds targets under 44 by 44 pixels, saying how big they are', async () => {
    document.body.innerHTML = '<button id="small" data-box="0,0,20,20">x</button><button id="big" data-box="0,40,48,48">Save</button>'
      + '<a id="wide" href="/" style="display: block" data-box="0,100,200,30">Home</a>';
    const result = await targetSize.run(contextFor());
    expect(summarize(result)).toEqual([
      ['target-size-enhanced', 'small', 'fail', ['detailTargetSize']],
      ['target-size-enhanced', 'wide', 'fail', ['detailTargetSize']],
    ]);
    expect(result.findings[0].details[0].values).toEqual({ width: 20, height: 20, expected: 44 });
    expect(result.checked).toEqual(['target-size-enhanced']);
  });

  it('leaves out links in a sentence, text fields, the browser’s own checkboxes, and counts a label', async () => {
    document.body.innerHTML = '<p>Read <a id="inline" href="/terms" style="display: inline" data-box="40,0,40,16">the terms</a> first.</p><input id="field" data-box="0,40,200,20">'
      + '<input type="checkbox" id="native" data-box="0,80,13,13">'
      + '<input type="checkbox" id="styled" style="appearance: none" data-box="0,120,20,20"><label for="styled" data-box="0,110,200,44">Remember me</label>';
    expect(await targetSize.run(contextFor())).toEqual({ findings: [], checked: ['target-size-enhanced'] });
  });
});
