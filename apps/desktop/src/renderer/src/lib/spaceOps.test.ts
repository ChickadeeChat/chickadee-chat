import { describe, expect, it } from 'vitest';
import { generateSpaceId, moveRoom, parseSpaceName } from './spaceOps';

describe('generateSpaceId', () => {
  it('slugifies the name and appends a 5-char suffix', () => {
    expect(generateSpaceId('Midnight Lounge!!')).toMatch(/^midnight-lounge-[a-z0-9]{1,5}$/);
  });

  it('falls back to "space" for names with no usable characters', () => {
    expect(generateSpaceId('!!!')).toMatch(/^space-[a-z0-9]{1,5}$/);
  });

  it('strips leading/trailing separators (whitespace included)', () => {
    expect(generateSpaceId('  My Space  ')).toMatch(/^my-space-[a-z0-9]{1,5}$/);
  });
});

describe('parseSpaceName', () => {
  it('title-cases the code words, dropping the random suffix', () => {
    expect(parseSpaceName('midnight-lounge-7f8a3')).toBe('Midnight Lounge');
  });

  it('falls back for codes without a name part', () => {
    expect(parseSpaceName('7f8a3')).toBe('Joined Space');
  });
});

describe('moveRoom', () => {
  const rooms = ['a', 'b', 'c'].map((id) => ({ id, label: id, icon: 'chat' }));
  const ids = (list: typeof rooms): string => list.map((r) => r.id).join('');

  it('moves up, down and to the end', () => {
    expect(ids(moveRoom(rooms, 'c', 'a'))).toBe('cab');
    expect(ids(moveRoom(rooms, 'a', 'c'))).toBe('bac');
    expect(ids(moveRoom(rooms, 'a', null))).toBe('bca');
  });

  it('returns the same array for a no-op or an unknown id', () => {
    expect(moveRoom(rooms, 'b', 'c')).toBe(rooms);
    expect(moveRoom(rooms, 'c', null)).toBe(rooms);
    expect(moveRoom(rooms, 'zzz', 'a')).toBe(rooms);
    expect(moveRoom(rooms, 'b', 'b')).toBe(rooms);
  });
});
