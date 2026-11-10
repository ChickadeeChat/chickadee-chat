import { describe, expect, it } from 'vitest';
import { logTag } from './logTag';

describe('logTag', () => {
  it('gives one id the same short tag, another id another, and shows nothing of either', () => {
    const tag = logTag('friday-night-k2v9');

    expect(logTag('friday-night-k2v9')).toBe(tag);
    expect(logTag('friday-night-k2v8')).not.toBe(tag);
    expect(tag).toMatch(/^[\w-]{8}$/);
    expect(tag).not.toContain('friday');
  });
});
