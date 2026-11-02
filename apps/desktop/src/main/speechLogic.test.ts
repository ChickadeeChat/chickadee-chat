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
    expect(sanitizeRenderArgs('a', 0, 'Leo')).toEqual(['a', 1, 'Leo']);
    expect(sanitizeRenderArgs('a', 99999, 'Leo')).toEqual(['a', 1000, 'Leo']);
    expect(sanitizeRenderArgs('a', 4.6, 'Leo')).toEqual(['a', 5, 'Leo']);
  });

  it('rejects anything malformed', () => {
    expect(sanitizeRenderArgs('', 1, 'Leo')).toBeNull();
    expect(sanitizeRenderArgs('a'.repeat(601), 1, 'Leo')).toBeNull();
    expect(sanitizeRenderArgs('a', NaN, 'Leo')).toBeNull();
    expect(sanitizeRenderArgs('a', '1', 'Leo')).toBeNull();
    expect(sanitizeRenderArgs('a', 1, 'v'.repeat(33))).toBeNull();
    expect(sanitizeRenderArgs('a', 1, 3)).toBeNull();
  });
});
