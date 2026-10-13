import { describe, expect, it } from 'vitest';
import { matchCommands, meAction } from './chatCommands';

const both = { whisper: true, soundboard: true, react: true };
const neither = { whisper: false, soundboard: false, react: false };

describe('matchCommands', () => {
  it('lists every command for a bare slash, minus the whisper ones without whispers', () => {
    expect(matchCommands('/', both)).toEqual(['w', 'r', 'me', 'roll', 'clear', 'sb', 'react', 'away', 'dnd', 'online', 'status']);
    expect(matchCommands('/', neither)).toEqual(['me', 'roll', 'clear', 'away', 'dnd', 'online', 'status']);
  });

  it('lists sb only with a soundboard', () => {
    expect(matchCommands('/', { ...neither, whisper: true })).toEqual(['w', 'r', 'me', 'roll', 'clear', 'away', 'dnd', 'online', 'status']);
    expect(matchCommands('/s', { ...neither, soundboard: true })).toEqual(['sb', 'status']);
    expect(matchCommands('/sb', neither)).toBeNull();
  });

  it('lists react only where reactions can be sent, and the status commands always', () => {
    expect(matchCommands('/re', { ...neither, react: true })).toEqual(['react']);
    expect(matchCommands('/re', neither)).toBeNull();
    expect(matchCommands('/d', neither)).toEqual(['dnd']);
    expect(matchCommands('/o', neither)).toEqual(['online']);
  });

  it('prefix-matches the partial name', () => {
    expect(matchCommands('/m', both)).toEqual(['me']);
    expect(matchCommands('/cl', both)).toEqual(['clear']);
    expect(matchCommands('/ro', neither)).toEqual(['roll']);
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
