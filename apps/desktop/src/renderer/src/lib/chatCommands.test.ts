import { describe, expect, it } from 'vitest';
import { matchCommands, meAction } from './chatCommands';

describe('matchCommands', () => {
  it('lists every command for a bare slash, minus the whisper ones without whispers', () => {
    expect(matchCommands('/', true)).toEqual(['w', 'r', 'me', 'clear']);
    expect(matchCommands('/', false)).toEqual(['me', 'clear']);
  });

  it('prefix-matches the partial name', () => {
    expect(matchCommands('/m', true)).toEqual(['me']);
    expect(matchCommands('/cl', true)).toEqual(['clear']);
  });

  it('is null for anything else', () => {
    expect(matchCommands('/x', true)).toBeNull();
    expect(matchCommands('hi /', true)).toBeNull();
    expect(matchCommands('/me waves', true)).toBeNull();
  });
});

describe('meAction', () => {
  it('returns the action text', () => {
    expect(meAction('/me waves')).toBe('waves');
    expect(meAction('/ME  a b')).toBe('a b');
  });

  it('is null for a bare, longer or embedded command', () => {
    expect(meAction('/me')).toBeNull();
    expect(meAction('/mew')).toBeNull();
    expect(meAction('x /me y')).toBeNull();
  });
});
