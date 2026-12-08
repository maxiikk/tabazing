import { describe, it, expect, beforeEach } from 'vitest';
import { modules, layOut, contextFor, summarize } from '../../helpers/accessibility-checks.js';

const bypass = modules.bypass;
beforeEach(() => { document.body.innerHTML = ''; layOut(); });
const links = (count) => Array.from({ length: count }, (_, i) => `<a href="/page${i}" data-box="${i * 50},0,40,20">Link ${i}</a>`).join('');

describe('skip links (WCAG 2.4.1)', () => {
  it('finds a skip link whose target is missing or hidden', async () => {
    document.body.innerHTML = '<a id="missing" href="#nowhere" data-box="0,0,100,20">Skip</a><a id="hidden" href="#content" data-box="0,20,100,20">Skip</a>'
      + '<div id="content">Not drawn</div>';
    const result = await bypass.run(contextFor());
    expect(summarize(result)).toEqual([
      ['skip-link-broken', 'missing', 'fail', ['detailTargetMissing']],
      ['skip-link-broken', 'hidden', 'fail', ['detailTargetHidden']],
    ]);
    expect(result.findings[0].details[0].values.target).toBe('#nowhere');
  });

  it('finds a skip link that stays off the screen when focused, and passes one that shows', async () => {
    document.body.innerHTML = '<a id="away" href="#main" data-box="-9999,0,100,20">Skip</a><a id="shows" href="#main" data-box="0,0,100,20">Skip to content</a>'
      + `<main id="main" data-box="0,40,800,600">${links(2)}</main>`;
    const result = await bypass.run(contextFor());
    expect(summarize(result)).toEqual([['skip-link-hidden', 'away', 'fail', []]]);
    expect(result.checked).toEqual(['skip-link-broken', 'skip-link-hidden']);
  });

  it('asks for a way past many stops before the main content when there is no skip link', async () => {
    document.body.innerHTML = `<nav>${links(12)}</nav><main data-box="0,40,800,600"><h1>Title</h1></main>`;
    const result = await bypass.run(contextFor());
    expect(summarize(result)).toEqual([['skip-link-missing', null, 'review', ['detailStopsBeforeMain']]]);
    expect(result.findings[0].details[0].values.count).toBe(12);
  });

  it('asks nothing of a page with few stops before its content', async () => {
    document.body.innerHTML = `<nav>${links(3)}</nav><main data-box="0,40,800,600"><h1>Title</h1></main>`;
    expect(await bypass.run(contextFor())).toEqual({ findings: [], checked: [] });
  });

  it('takes a single-page app’s routes (#/, #!) for pages, not skip links', async () => {
    document.body.innerHTML = '<a href="#/home" data-box="0,0,40,20">Home</a><a href="#!/about" data-box="50,0,40,20">About</a><main data-box="0,40,800,600"><h1>Title</h1></main>';
    expect(await bypass.run(contextFor())).toEqual({ findings: [], checked: [] });
  });
});
