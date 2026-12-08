import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const forms = modules.forms;
beforeEach(() => { document.body.innerHTML = ''; layOut(); });

describe('identify input purpose (WCAG 1.3.5)', () => {
  it('guesses what a field asks for from its type, name, label or placeholder', () => {
    document.body.innerHTML = '<input id="a" type="email"><input id="b" name="fname"><label for="c">Last name</label><input id="c">'
      + '<input id="d" placeholder="Postal code"><input id="e" name="q" placeholder="Search"><input id="f" name="coupon"><input id="g" name="favourite">';
    const purpose = (id) => forms.purposeOf(document.getElementById(id));
    expect(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(purpose)).toEqual(['email', 'given-name', 'family-name', 'postal-code', null, null, null]);
  });

  it('finds fields about the person without an autocomplete token, not with one', async () => {
    document.body.innerHTML = '<input id="email" name="email" data-box="0,0,200,30"><input id="phone" name="phone" autocomplete="on" data-box="0,40,200,30">'
      + '<input id="named" name="email2" autocomplete="email" data-box="0,80,200,30"><input id="hidden-field" name="email3">'
      + '<input id="other" name="comment" data-box="0,120,200,30">';
    const result = await forms.run(contextFor());
    expect(summarize(result)).toEqual([
      ['autocomplete-missing', 'email', 'fail', ['detailAutocomplete']],
      ['autocomplete-missing', 'phone', 'fail', ['detailAutocomplete']],
    ]);
    expect(result.findings.map((finding) => finding.details[0].values.token)).toEqual(['email', 'tel']);
    expect(result.checked).toEqual(['autocomplete-missing']);
  });
});
