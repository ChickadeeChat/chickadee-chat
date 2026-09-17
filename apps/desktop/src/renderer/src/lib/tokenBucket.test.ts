import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPacer, createTokenBucket } from './tokenBucket';

// 100 KB/s throughout, so a 25 KB take costs 250 ms of budget.
const RATE = 100_000;

describe('createTokenBucket', () => {
  it('lets the burst through, then paces to the rate', () => {
    const bucket = createTokenBucket(250);
    expect(bucket.take(25_000, RATE, 1000)).toBe(0);
    expect(bucket.take(25_000, RATE, 1000)).toBe(250);
    expect(bucket.take(25_000, RATE, 1000)).toBe(500);
  });

  it('keeps senders sharing one bucket under the rate together', () => {
    const bucket = createTokenBucket(250);
    let wait = 0;
    for (let i = 0; i < 4; i += 1) wait = bucket.take(50_000, RATE, 1000);
    // 200 KB at 100 KB/s is 2 s, less the 250 ms of banked credit.
    expect(wait).toBe(1750);
  });

  it('banks no more than the burst while idle', () => {
    const bucket = createTokenBucket(250);
    bucket.take(25_000, RATE, 0);
    expect(bucket.take(50_000, RATE, 100_000)).toBe(250);
  });

  it('never waits when unlimited, and forgives the debt it had', () => {
    const bucket = createTokenBucket(250);
    expect(bucket.take(1_000_000, RATE, 0)).toBe(9750);
    expect(bucket.take(1_000_000, null, 0)).toBe(0);
    expect(bucket.take(10_000, RATE, 0)).toBe(100);
  });
});

describe('createPacer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds a take until the rate allows it, and follows the rate as it changes', async () => {
    let rate: number | null = RATE;
    const pace = createPacer(() => rate);
    let done = 0;
    const take = (bytes: number): void => {
      void pace(bytes).then(() => {
        done += 1;
      });
    };
    take(25_000);
    take(25_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toBe(2);

    rate = null;
    take(1_000_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(3);
  });
});
