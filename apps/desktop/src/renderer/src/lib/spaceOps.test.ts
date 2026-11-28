import { describe, expect, it } from 'vitest';
import { generateSpaceId, isGeneratedSpaceId, moveById, randomId } from './spaceOps';

describe('generateSpaceId', () => {
  it('is 16 random characters, naming nothing', () => {
    expect(generateSpaceId()).toMatch(/^[a-z0-9]{16}$/);
    expect(generateSpaceId()).not.toBe(generateSpaceId());
  });

  it('draws only from lowercase letters and digits, at any length', () => {
    expect(randomId(40)).toMatch(/^[a-z0-9]{40}$/);
  });
});

describe('isGeneratedSpaceId', () => {
  it('takes a new id, a longer key-derived one and the name-slug shape older Spaces keep, and nothing else', () => {
    expect(isGeneratedSpaceId(generateSpaceId())).toBe(true);
    expect(isGeneratedSpaceId('a'.repeat(64))).toBe(true);
    expect(isGeneratedSpaceId('a'.repeat(65))).toBe(false);
    expect(isGeneratedSpaceId('a'.repeat(15))).toBe(false);
    expect(isGeneratedSpaceId('midnight-lounge-7f8a3')).toBe(true);
    expect(isGeneratedSpaceId('Midnight')).toBe(false);
    expect(isGeneratedSpaceId(42)).toBe(false);
  });
});

describe('moveById', () => {
  const rooms = ['a', 'b', 'c'].map((id) => ({ id, label: id, icon: 'chat' }));
  const ids = (list: typeof rooms): string => list.map((r) => r.id).join('');

  it('moves up, down and to the end', () => {
    expect(ids(moveById(rooms, 'c', 'a'))).toBe('cab');
    expect(ids(moveById(rooms, 'a', 'c'))).toBe('bac');
    expect(ids(moveById(rooms, 'a', null))).toBe('bca');
  });

  it('returns the same array for a no-op or an unknown id', () => {
    expect(moveById(rooms, 'b', 'c')).toBe(rooms);
    expect(moveById(rooms, 'c', null)).toBe(rooms);
    expect(moveById(rooms, 'zzz', 'a')).toBe(rooms);
    expect(moveById(rooms, 'b', 'b')).toBe(rooms);
  });
});
