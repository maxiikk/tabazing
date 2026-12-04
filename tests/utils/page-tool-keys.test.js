import { describe, it, expect } from 'vitest';
import { PAGE_TOOL_IDS, PAGE_TOOL_KEY_DEFAULTS, pageToolCombo, cleanPageToolKeys, pageToolKeys, withPageToolKey, pageToolKeyLabel } from '../../utils/page-tool-keys.js';

describe('the page tools’ shortcuts', () => {
  it('every tool has a default, each its own, none of the keys left out (T, L, D, Z) nor Shift+R', () => {
    expect(Object.keys(PAGE_TOOL_KEY_DEFAULTS)).toEqual([...PAGE_TOOL_IDS]);
    const combos = Object.values(PAGE_TOOL_KEY_DEFAULTS);
    expect(new Set(combos).size).toBe(combos.length);
    for (const combo of combos) expect(combo, combo).toMatch(/^Control\+Alt\+(Shift\+)?[A-SU-Y]$/);
    expect(combos.filter((combo) => /\+[LD]$/.test(combo) || combo === 'Control+Alt+Shift+R')).toEqual([]);
  });

  it('pageToolCombo: Ctrl+Alt with a letter by its place on the keyboard, Shift or not; nothing else', () => {
    expect(pageToolCombo({ ctrlKey: true, altKey: true, code: 'KeyQ', key: 'q' })).toBe('Control+Alt+Q');
    expect(pageToolCombo({ ctrlKey: true, altKey: true, shiftKey: true, code: 'KeyY', key: 'Z' })).toBe('Control+Alt+Shift+Y'); // (a German keyboard's Z: the place counts)
    expect(pageToolCombo({ ctrlKey: true, altKey: true, metaKey: true, code: 'KeyQ' })).toBe('');
    expect(pageToolCombo({ altKey: true, code: 'KeyQ' })).toBe('');
    expect(pageToolCombo({ ctrlKey: true, altKey: true, code: 'Digit1' })).toBe('');
  });
  it('pageToolCombo: AltGr (Ctrl+Alt on Windows with a layout that has it) counts as Ctrl+Alt, except on a Mac (Option)', () => {
    const altGraph = (init) => new KeyboardEvent('keydown', { modifierAltGraph: true, ...init });
    expect(pageToolCombo(altGraph({ code: 'KeyN', key: 'ν' }))).toBe('Control+Alt+N');
    expect(pageToolCombo(altGraph({ code: 'KeyN', key: 'ν', shiftKey: true }))).toBe('Control+Alt+Shift+N');
    expect(pageToolCombo(altGraph({ code: 'KeyN', key: '˜' }), true)).toBe('');
  });

  it('cleanPageToolKeys keeps known tools with a valid shortcut or none', () => {
    expect(cleanPageToolKeys({ qr: 'Control+Alt+X', outline: '', scan: 'Alt+Q', junk: 'Control+Alt+Y', layout: 3 })).toEqual({ qr: 'Control+Alt+X', outline: '' });
    for (const raw of [null, 'x', ['qr']]) expect(cleanPageToolKeys(raw)).toEqual({});
  });

  it('pageToolKeys: the defaults, with what you changed; a shortcut you gave wins over a default, and over a later tool’s', () => {
    expect(pageToolKeys({})).toEqual({ ...PAGE_TOOL_KEY_DEFAULTS });
    const keys = pageToolKeys({ 'url-parameters': 'Control+Alt+Q', outline: '', layout: 'Control+Alt+Y', 'broken-links': 'Control+Alt+Y' });
    expect(keys).toMatchObject({ 'url-parameters': 'Control+Alt+Q', qr: '', outline: '', layout: 'Control+Alt+Y', 'broken-links': '', scan: 'Control+Alt+Shift+Q' });
  });

  it('withPageToolKey: gives a tool a shortcut (the tool that had it has none), and keeps only what differs from the defaults', () => {
    expect(withPageToolKey({}, 'url-parameters', 'Control+Alt+Q')).toEqual({ 'url-parameters': 'Control+Alt+Q', qr: '' });
    expect(withPageToolKey({ outline: '' }, 'outline', '')).toEqual({ outline: '' });
    expect(withPageToolKey({ qr: 'Control+Alt+Shift+X' }, 'qr', 'Control+Alt+Q')).toEqual({});
    expect(withPageToolKey({}, 'qr', '')).toEqual({ qr: '' });
  });

  it('pageToolKeyLabel: as written on a key, Mac or not', () => {
    expect(pageToolKeyLabel('Control+Alt+Shift+Q', false)).toBe('Ctrl+Alt+Shift+Q');
    expect(pageToolKeyLabel('Control+Alt+Shift+Q', true)).toBe('⌃⌥⇧Q');
    expect(pageToolKeyLabel('Control+Alt+C', true)).toBe('⌃⌥C');
    expect(pageToolKeyLabel('', false)).toBe('');
  });
});
