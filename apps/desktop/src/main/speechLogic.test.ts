import { CHAT_MAX_LEN } from '@chickadee/shared';
import { describe, expect, it } from 'vitest';
import { sanitizePrepareText, sanitizeRenderArgs } from './speechLogic';

describe('sanitizePrepareText', () => {
  it('slices to the chat limit and rejects blank or non-string text', () => {
    expect(sanitizePrepareText('x'.repeat(CHAT_MAX_LEN + 5))).toHaveLength(CHAT_MAX_LEN);
    expect(sanitizePrepareText('  ')).toBeNull();
    expect(sanitizePrepareText(7)).toBeNull();
  });
});

describe('sanitizeRenderArgs', () => {
  it('clamps and rounds the length', () => {
    expect(sanitizeRenderArgs('a', 0, 'Leo', 1)).toEqual(['a', 1, 'Leo', 1]);
    expect(sanitizeRenderArgs('a', 99999, 'Leo', 1)).toEqual(['a', 1000, 'Leo', 1]);
    expect(sanitizeRenderArgs('a', 4.6, 'Leo', 1)).toEqual(['a', 5, 'Leo', 1]);
  });

  it('clamps the rate to the setting range and defaults a bad one to 1', () => {
    expect(sanitizeRenderArgs('a', 1, 'Leo', 5)?.[3]).toBe(1.3);
    expect(sanitizeRenderArgs('a', 1, 'Leo', 0.1)?.[3]).toBe(0.8);
    expect(sanitizeRenderArgs('a', 1, 'Leo', 1.1)?.[3]).toBe(1.1);
    expect(sanitizeRenderArgs('a', 1, 'Leo', NaN)?.[3]).toBe(1);
    expect(sanitizeRenderArgs('a', 1, 'Leo', '1.2')?.[3]).toBe(1);
    expect(sanitizeRenderArgs('a', 1, 'Leo', undefined)?.[3]).toBe(1);
  });

  it('rejects anything malformed', () => {
    expect(sanitizeRenderArgs('', 1, 'Leo', 1)).toBeNull();
    expect(sanitizeRenderArgs('a'.repeat(601), 1, 'Leo', 1)).toBeNull();
    expect(sanitizeRenderArgs('a', NaN, 'Leo', 1)).toBeNull();
    expect(sanitizeRenderArgs('a', '1', 'Leo', 1)).toBeNull();
    expect(sanitizeRenderArgs('a', 1, 'v'.repeat(33), 1)).toBeNull();
    expect(sanitizeRenderArgs('a', 1, 3, 1)).toBeNull();
  });
});
