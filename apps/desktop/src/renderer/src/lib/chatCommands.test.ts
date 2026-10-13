import { describe, expect, it } from 'vitest';
import { matchCommands, meAction } from './chatCommands';

const both = { whisper: true, soundboard: true };
const neither = { whisper: false, soundboard: false };

describe('matchCommands', () => {
  it('lists every command for a bare slash, minus the whisper ones without whispers', () => {
    expect(matchCommands('/', both)).toEqual(['w', 'r', 'me', 'clear', 'sb']);
    expect(matchCommands('/', neither)).toEqual(['me', 'clear']);
  });

  it('lists sb only with a soundboard', () => {
    expect(matchCommands('/', { whisper: true, soundboard: false })).toEqual(['w', 'r', 'me', 'clear']);
    expect(matchCommands('/s', { whisper: false, soundboard: true })).toEqual(['sb']);
    expect(matchCommands('/s', neither)).toBeNull();
  });

  it('prefix-matches the partial name', () => {
    expect(matchCommands('/m', both)).toEqual(['me']);
    expect(matchCommands('/cl', both)).toEqual(['clear']);
  });

  it('is null for anything else', () => {
    expect(matchCommands('/x', both)).toBeNull();
    expect(matchCommands('hi /', both)).toBeNull();
    expect(matchCommands('/me waves', both)).toBeNull();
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
