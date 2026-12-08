import { describe, expect, it } from 'vitest';
import { LOSS_MIN_PACKETS, LOSS_WINDOW_TICKS, WEAK_FLIP_TICKS, WEAK_RTT_MS, formatLinkQuality, initialQuality, sampleQuality, type LinkQuality } from './linkQualityPolicy';

/** Ticks at one ping, each adding `received` and `lost` to the cumulative counts. */
function ticks(q: LinkQuality, n: number, rttMs: number | null, received: number, lost = 0): LinkQuality {
  let next = q;
  for (let i = 0; i < n; i++) {
    const [r, l] = next.window[next.window.length - 1] ?? [0, 0];
    next = sampleQuality(next, rttMs, r + received, l + lost);
  }
  return next;
}

describe('sampleQuality: loss', () => {
  it('is the share lost over the window, judged only on enough packets', () => {
    const first = sampleQuality(initialQuality(), 40, 0, 0);
    expect(first.loss).toBeNull();
    expect(sampleQuality(first, 40, 98, 2).loss).toBeCloseTo(0.02);
    expect(sampleQuality(first, 40, LOSS_MIN_PACKETS - 2, 1).loss).toBeNull();
  });

  it('ages a burst out once the window has slid past it', () => {
    const burst = sampleQuality(sampleQuality(initialQuality(), 40, 0, 0), 40, 50, 50);
    expect(burst.loss).toBe(0.5);
    expect(ticks(burst, LOSS_WINDOW_TICKS - 1, 40, 100).loss).toBeGreaterThan(0);
    expect(ticks(burst, LOSS_WINDOW_TICKS, 40, 100).loss).toBe(0);
  });

  it('starts over on a fresh pc, whose counters restart below the last ones', () => {
    const before = ticks(initialQuality(), 3, 40, 500, 5);
    const fresh = sampleQuality(before, 40, 4, 0);
    expect(fresh.window).toEqual([[4, 0]]);
    expect(fresh.loss).toBeNull();
  });
});

describe('sampleQuality: weak', () => {
  it('flips only once the verdict has held WEAK_FLIP_TICKS ticks, both ways', () => {
    const slow = ticks(initialQuality(), WEAK_FLIP_TICKS - 1, WEAK_RTT_MS, 100);
    expect(slow.weak).toBe(false);
    const weak = ticks(slow, 1, WEAK_RTT_MS, 100);
    expect(weak.weak).toBe(true);
    expect(ticks(weak, WEAK_FLIP_TICKS - 1, 40, 100).weak).toBe(true);
    expect(ticks(weak, WEAK_FLIP_TICKS, 40, 100).weak).toBe(false);
  });

  it('restarts the count on a tick that agrees with the flag', () => {
    const almost = ticks(initialQuality(), WEAK_FLIP_TICKS - 1, WEAK_RTT_MS, 100);
    const reset = ticks(almost, 1, 40, 100);
    expect(ticks(reset, WEAK_FLIP_TICKS - 1, WEAK_RTT_MS, 100).weak).toBe(false);
  });

  it('turns weak on heavy loss at a low ping', () => {
    expect(ticks(initialQuality(), WEAK_FLIP_TICKS + 1, 40, 90, 10).weak).toBe(true);
  });
});

describe('formatLinkQuality', () => {
  it('shows ping and loss, either alone, or nothing with neither measured', () => {
    expect(formatLinkQuality({ rttMs: 42, loss: 0.004 })).toBe('Ping 42 ms · Loss 0.4%');
    expect(formatLinkQuality({ rttMs: 42, loss: 0 })).toBe('Ping 42 ms · Loss 0%');
    expect(formatLinkQuality({ rttMs: null, loss: 0.072 })).toBe('Loss 7%');
    expect(formatLinkQuality({ rttMs: 310, loss: null })).toBe('Ping 310 ms');
    expect(formatLinkQuality({ rttMs: null, loss: null })).toBeNull();
    expect(formatLinkQuality(undefined)).toBeNull();
  });
});
