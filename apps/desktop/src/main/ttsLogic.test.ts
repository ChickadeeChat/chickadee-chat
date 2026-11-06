import { describe, expect, it } from 'vitest';
import { sanitizeSynthesizeArgs } from './ttsLogic';

describe('sanitizeSynthesizeArgs', () => {
  it('passes well-formed arguments through', () => {
    expect(sanitizeSynthesizeArgs('hello', 'voice-1', 0.85, 1.5)).toEqual(['hello', 'voice-1', 0.85, 1.5]);
  });

  it('has nothing to say for empty or non-string text', () => {
    expect(sanitizeSynthesizeArgs('', '', 1, 1)).toBeNull();
    expect(sanitizeSynthesizeArgs('   ', '', 1, 1)).toBeNull();
    expect(sanitizeSynthesizeArgs(42, '', 1, 1)).toBeNull();
  });

  it('caps the text length', () => {
    expect(sanitizeSynthesizeArgs('a'.repeat(1000), '', 1, 1)?.[0]).toHaveLength(400);
  });

  it('falls back to the default voice for a malformed id', () => {
    expect(sanitizeSynthesizeArgs('hi', 7, 1, 1)?.[1]).toBe('');
    expect(sanitizeSynthesizeArgs('hi', 'x'.repeat(257), 1, 1)?.[1]).toBe('');
  });

  it('clamps pitch and treats a non-number as normal pitch', () => {
    expect(sanitizeSynthesizeArgs('hi', '', 9, 1)?.[2]).toBe(1.5);
    expect(sanitizeSynthesizeArgs('hi', '', 0, 1)?.[2]).toBe(0.5);
    expect(sanitizeSynthesizeArgs('hi', '', Number.NaN, 1)?.[2]).toBe(1);
    expect(sanitizeSynthesizeArgs('hi', '', '2', 1)?.[2]).toBe(1);
  });

  it("clamps the rate to the setting's range and treats a non-number as normal speed", () => {
    expect(sanitizeSynthesizeArgs('hi', '', 1, 6)?.[3]).toBe(2);
    expect(sanitizeSynthesizeArgs('hi', '', 1, 0.1)?.[3]).toBe(0.5);
    expect(sanitizeSynthesizeArgs('hi', '', 1, Number.NaN)?.[3]).toBe(1);
    expect(sanitizeSynthesizeArgs('hi', '', 1, undefined)?.[3]).toBe(1);
  });
});
