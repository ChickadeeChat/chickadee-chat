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
});
