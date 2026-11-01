import { describe, expect, it } from 'vitest';
import { initialOf } from './initialOf';

describe('initialOf', () => {
  it('uppercases the first letter', () => expect(initialOf('alice')).toBe('A'));
  it('skips leading whitespace', () => expect(initialOf('  bob')).toBe('B'));
  it('falls back to ? when empty or blank', () => {
    expect(initialOf('')).toBe('?');
    expect(initialOf('   ')).toBe('?');
  });
  it('returns a whole emoji, not half a surrogate pair', () => expect(initialOf('😀 fun')).toBe('😀'));
  it('returns a whole joined emoji, not its first code point', () =>
    expect(initialOf('\u{1F468}\u200D\u{1F469}\u200D\u{1F467} fam')).toBe('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'));
  it('keeps a combining mark with its letter', () => expect(initialOf('e\u0301mile')).toBe('E\u0301'));
  it('leaves a letter whose uppercase is two letters as it is', () => expect(initialOf('ßen')).toBe('ß'));
});
