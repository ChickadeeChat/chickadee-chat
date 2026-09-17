/**
 * A token bucket in virtual-time form: every take reserves its bytes on one
 * clock, so any number of concurrent senders sharing a bucket stay under the
 * rate together. Credit is capped at `burstMs`, so an idle bucket cannot bank
 * a flood.
 */
export interface TokenBucket {
  /** Ms to wait before sending `bytes`; a null rate is unlimited and clears any debt. */
  take: (bytes: number, bytesPerSec: number | null, now: number) => number;
}

export function createTokenBucket(burstMs = 250): TokenBucket {
  let clearAt = -Infinity;
  return {
    take(bytes, bytesPerSec, now) {
      if (bytesPerSec === null) {
        clearAt = now;
        return 0;
      }
      clearAt = Math.max(clearAt, now - burstMs) + (bytes / bytesPerSec) * 1000;
      return Math.max(0, clearAt - now);
    },
  };
}
