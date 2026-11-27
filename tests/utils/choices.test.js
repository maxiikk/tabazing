// The search learns which result was chosen for what was typed.
import { describe, it, expect } from 'vitest';
import { typedKey, getChoices, noteChoice, choiceWeights, clearChoices, CHOICE_LIMITS } from '../../utils/choices.js';
import { KEY } from '../../utils/constants.js';

const DAY = 864e5;

describe('noteChoice and getChoices', () => {
  it('keep, per text typed (folded), how often and when each result was chosen; a count grows up to the most', async () => {
    expect(typedKey('  Pipe   Line ')).toBe('pipe line');
    expect(typedKey('Καρτέλα')).toBe('καρτελα');
    await noteChoice('Pipe', 'https://ci.example/1', 1000);
    await noteChoice('pipe', 'https://ci.example/1', 2000);
    const choices = await getChoices();
    expect(choices.pipe['https://ci.example/1']).toEqual({ c: 1.9, t: 2000 });
    for (let i = 0; i < 40; i++) await noteChoice('pipe', 'https://ci.example/1', 3000 + i);
    expect((await getChoices()).pipe['https://ci.example/1'].c).toBeLessThanOrEqual(CHOICE_LIMITS.COUNT);
    expect(await noteChoice('   ', 'x')).toBe(null);
  });

  it('at most a few results per text, and the texts chosen from longest ago go first', async () => {
    for (let i = 0; i < CHOICE_LIMITS.PER_TYPED + 3; i++) await noteChoice('docs', 'page' + i, 1000 + i);
    expect(Object.keys((await getChoices()).docs)).toHaveLength(CHOICE_LIMITS.PER_TYPED);
    expect((await getChoices()).docs.page0).toBeUndefined();
  });

  it('what isn’t a choice is dropped when read; clearChoices forgets them all', async () => {
    await chrome.storage.local.set({ [KEY.CHOICES]: { ok: { a: { c: 1, t: 5 }, b: { c: 'x', t: 5 }, d: { c: 1, t: -1 } }, bad: 'no', ['x'.repeat(100)]: { a: { c: 1, t: 1 } } } });
    expect(await getChoices()).toEqual({ ok: { a: { c: 1, t: 5 } } });
    await clearChoices();
    expect(await getChoices()).toEqual({});
  });
});

describe('choiceWeights', () => {
  it('a choice made for this text, or for a longer one starting with it (less); fading by half every two weeks', () => {
    const now = 100 * DAY;
    const choices = { pipeline: { a: { c: 2, t: now } }, pi: { b: { c: 1, t: now - 14 * DAY } }, other: { c: { c: 5, t: now } } };
    const weights = choiceWeights(choices, 'pi', now);
    expect(weights.b).toBeCloseTo(0.5); // exactly "pi", two weeks ago
    expect(weights.a).toBeCloseTo(1.2); // for "pipeline", which starts with "pi"
    expect(weights.c).toBeUndefined();
    expect(choiceWeights(choices, 'pipelines', now)).toEqual({}); // (a choice for a shorter text doesn't count)
    expect(choiceWeights(choices, '', now)).toEqual({});
  });
});
