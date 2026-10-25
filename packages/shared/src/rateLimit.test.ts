import { describe, expect, it } from 'vitest';
import { pruneRateStates, takeToken, type RatePolicy, type RateState } from './rateLimit';

const POLICY: RatePolicy = { floorMs: 400, burst: 4, refillMs: 4_000 };

/** Fires `count` presses as fast as the floor allows, from rest. */
function drain(count: number, policy: RatePolicy = POLICY): { state: RateState | undefined; last: ReturnType<typeof takeToken> } {
  let state: RateState | undefined;
  let now = 0;
  let last = takeToken(state, now, policy);
  for (let i = 0; i < count; i += 1) {
    last = takeToken(state, now, policy);
    state = last.state;
    now += policy.floorMs;
  }
  return { state, last };
}

describe('takeToken', () => {
  it('fires the first trigger from rest', () => {
    expect(takeToken(undefined, 0, POLICY).ok).toBe(true);
  });

  it('spends one token per accepted trigger', () => {
    expect(drain(1).state?.tokens).toBe(POLICY.burst - 1);
  });

  it('lets the whole burst through back-to-back at the floor', () => {
    let state: RateState | undefined;
    for (let i = 0; i < POLICY.burst; i += 1) {
      const r = takeToken(state, i * POLICY.floorMs, POLICY);
      expect(r.ok).toBe(true);
      state = r.state;
    }
  });

  it('blocks inside the floor even with tokens to spare', () => {
    const first = takeToken(undefined, 0, POLICY);
    const second = takeToken(first.state, POLICY.floorMs - 1, POLICY);
    expect(second.ok).toBe(false);
    expect(second.waitMs).toBe(1);
    expect(first.state.tokens).toBeGreaterThan(1);
  });

  // The whole point of the bucket: a flat gap bounds the burst and nothing
  // else, so sustained spam stayed free forever.
  it('makes the wait jump from the floor to the refill once the burst is drained', () => {
    const { state } = drain(POLICY.burst);
    const blocked = takeToken(state, POLICY.burst * POLICY.floorMs, POLICY);
    expect(blocked.ok).toBe(false);
    expect(blocked.waitMs).toBeGreaterThan(POLICY.floorMs * 4);
  });

  it('reports the next wait on an ACCEPTED trigger too, so a greyout can tell the truth', () => {
    expect(takeToken(undefined, 0, POLICY).waitMs).toBe(POLICY.floorMs);
    // The press that drains the burst is the one that starts costing a refill.
    expect(drain(POLICY.burst).last.waitMs).toBeGreaterThan(POLICY.floorMs);
  });

  it('honours its own reported wait exactly', () => {
    const { state, last } = drain(POLICY.burst);
    const at = (POLICY.burst - 1) * POLICY.floorMs;
    expect(takeToken(state, at + last.waitMs - 1, POLICY).ok).toBe(false);
    expect(takeToken(state, at + last.waitMs, POLICY).ok).toBe(true);
  });

  it('refills gradually rather than all at once', () => {
    const { state } = drain(POLICY.burst);
    const at = (POLICY.burst - 1) * POLICY.floorMs;
    const partial = takeToken(state, at + POLICY.refillMs, POLICY);
    expect(partial.ok).toBe(true);
    expect(partial.state.tokens).toBeLessThan(POLICY.burst - 1);
  });

  it('never refills past the burst, however long the quiet stretch', () => {
    const { state } = drain(POLICY.burst);
    const rested = takeToken(state, 10 * POLICY.burst * POLICY.refillMs, POLICY);
    expect(rested.state.tokens).toBe(POLICY.burst - 1);
  });

  it('leaves the state untouched when it rejects, so mashing costs nothing', () => {
    const first = takeToken(undefined, 0, POLICY);
    const blocked = takeToken(first.state, POLICY.floorMs - 1, POLICY);
    expect(blocked.state).toBe(first.state);
  });
});

describe('pruneRateStates', () => {
  it('drops a bucket back at capacity, which gates nothing a fresh one would not', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: 0 } };
    pruneRateStates(states, POLICY.burst * POLICY.refillMs, POLICY);
    expect(states).toEqual({});
  });

  it('keeps a bucket still holding a debt', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: 0 } };
    pruneRateStates(states, POLICY.refillMs, POLICY);
    expect(states).toEqual({ 'user-a': { tokens: 0, at: 0 } });
  });

  it('keeps a full bucket still inside its floor', () => {
    const states: Record<string, RateState> = { 'user-a': { tokens: POLICY.burst, at: 0 } };
    pruneRateStates(states, POLICY.floorMs - 1, POLICY);
    expect(states).toEqual({ 'user-a': { tokens: POLICY.burst, at: 0 } });
  });

  it('collects a backlog of rested peers while sparing the live one', () => {
    const rested = POLICY.burst * POLICY.refillMs;
    const states: Record<string, RateState> = {
      'user-a': { tokens: 0, at: 0 },
      'user-b': { tokens: 1, at: 10 },
      'user-c': { tokens: 0, at: rested },
    };
    pruneRateStates(states, rested, POLICY);
    expect(Object.keys(states)).toEqual(['user-c']);
  });

  it('never drops an entry takeToken would still reject on', () => {
    const now = 5_000;
    const states: Record<string, RateState> = { 'user-a': { tokens: 0, at: now - POLICY.floorMs } };
    expect(takeToken(states['user-a'], now, POLICY).ok).toBe(false);
    pruneRateStates(states, now, POLICY);
    expect(takeToken(states['user-a'], now, POLICY).ok).toBe(false);
  });
});
