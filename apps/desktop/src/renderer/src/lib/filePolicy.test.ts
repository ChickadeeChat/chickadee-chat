import { describe, expect, it } from 'vitest';
import { declinesOffer, normalizeUploadLimitMbps, uploadBytesPerSec } from './filePolicy';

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

describe('uploadBytesPerSec', () => {
  it('converts Mbps to bytes per second', () => {
    expect(uploadBytesPerSec(5, 'always', false)).toBe(625_000);
  });

  it('binds only while in a room by default', () => {
    expect(uploadBytesPerSec(5, 'room', false)).toBeNull();
    expect(uploadBytesPerSec(5, 'room', true)).toBe(625_000);
  });

  it('never caps at Unlimited', () => {
    expect(uploadBytesPerSec(0, 'always', true)).toBeNull();
  });

  it('reads an off-table value as the default rather than capping at it', () => {
    expect(normalizeUploadLimitMbps(7)).toBe(5);
    expect(normalizeUploadLimitMbps(Number.NaN)).toBe(5);
    expect(uploadBytesPerSec(7, 'always', false)).toBe(625_000);
  });
});
