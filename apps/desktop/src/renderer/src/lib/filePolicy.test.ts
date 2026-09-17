import { describe, expect, it } from 'vitest';
import { LIMIT_CHOICES_MBPS, declinesOffer, limitBytesPerSec, normalizeLimitMbps } from './filePolicy';

describe('declinesOffer', () => {
  it('Nobody declines every offer, trusted or not', () => {
    expect(declinesOffer('nobody', true)).toBe(true);
    expect(declinesOffer('nobody', false)).toBe(true);
  });

  it('Trusted senders declines only the untrusted', () => {
    expect(declinesOffer('trusted', true)).toBe(false);
    expect(declinesOffer('trusted', false)).toBe(true);
  });

  it('Everyone, or a value it does not know, declines no one', () => {
    expect(declinesOffer('everyone', false)).toBe(false);
    expect(declinesOffer('bogus' as never, false)).toBe(false);
  });
});

describe('limitBytesPerSec', () => {
  it('converts Mbps to bytes per second', () => {
    expect(limitBytesPerSec('upload', 5, 'always', false)).toBe(625_000);
    expect(limitBytesPerSec('download', 100, 'always', false)).toBe(12_500_000);
  });

  it('binds only while in a room by default, in both directions', () => {
    for (const direction of ['upload', 'download'] as const) {
      expect(limitBytesPerSec(direction, 25, 'room', false), direction).toBeNull();
      expect(limitBytesPerSec(direction, 25, 'room', true), direction).toBe(3_125_000);
    }
  });

  it('never limits at Unlimited', () => {
    expect(limitBytesPerSec('upload', 0, 'always', true)).toBeNull();
    expect(limitBytesPerSec('download', 0, 'always', true)).toBeNull();
  });

  it("reads a value off its own direction's table as that direction's default", () => {
    expect(normalizeLimitMbps('upload', 7)).toBe(5);
    expect(normalizeLimitMbps('upload', Number.NaN)).toBe(5);
    expect(normalizeLimitMbps('download', Number.NaN)).toBe(25);
    // Offered for downloads only, so an upload of 100 is not a choice anyone made.
    expect(normalizeLimitMbps('upload', 100)).toBe(5);
    expect(normalizeLimitMbps('download', 100)).toBe(100);
    expect(limitBytesPerSec('upload', 7, 'always', false)).toBe(625_000);
  });

  it('offers each default among its own choices', () => {
    expect(LIMIT_CHOICES_MBPS.upload).toContain(normalizeLimitMbps('upload', -1));
    expect(LIMIT_CHOICES_MBPS.download).toContain(normalizeLimitMbps('download', -1));
  });
});
