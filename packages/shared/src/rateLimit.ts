export interface RatePolicy {
  /** Hard floor between two accepted triggers, whatever the bucket still holds. */
  floorMs: number;
  /** Triggers available back-to-back from rest. */
  burst: number;
  /** Time to regain one token. */
  refillMs: number;
}

/** Tokens held AT `at`; what is available now is derived from the elapsed time. */
export interface RateState {
  tokens: number;
  at: number;
}

/**
 * The one rate gate, shared by the local and inbound paths. `ok` is whether
 * this trigger fired; `waitMs` is how long until the NEXT one will be
 * permitted, which holds either way and is what the panel greys its tiles for
 * so the UI can never claim a cooldown the gate does not enforce, and a
 * press that drains the burst greys for the refill rather than for the floor.
 *
 * A rejected call returns the state untouched: tokens accrue from `at`, which
 * only ever moves on an accepted trigger, so mashing a blocked button neither
 * costs nor delays anything.
 */
export function takeToken(
  state: RateState | undefined,
  now: number,
  policy: RatePolicy,
): { state: RateState; ok: boolean; waitMs: number } {
  // An absent state is one at rest: a full bucket whose floor has just elapsed,
  // so the first trigger takes the same path as every other one.
  const prev = state ?? { tokens: policy.burst, at: now - policy.floorMs };

  const sinceLast = now - prev.at;
  if (sinceLast < policy.floorMs) {
    return { state: prev, ok: false, waitMs: Math.ceil(policy.floorMs - sinceLast) };
  }

  const tokens = Math.min(policy.burst, prev.tokens + sinceLast / policy.refillMs);
  if (tokens < 1) return { state: prev, ok: false, waitMs: Math.ceil((1 - tokens) * policy.refillMs) };

  const next = { tokens: tokens - 1, at: now };
  return { state: next, ok: true, waitMs: Math.max(policy.floorMs, Math.ceil((1 - next.tokens) * policy.refillMs)) };
}

/**
 * Keys are stable `userId`s, so without this the map grows for the lifetime of
 * the app. Behaviour-preserving by construction: an entry this drops is one
 * that has refilled to capacity and cleared its floor, which `takeToken` treats
 * identically to the absent state it becomes.
 */
export function pruneRateStates(
  states: Record<string, RateState>,
  now: number,
  policy: RatePolicy,
): void {
  for (const key of Object.keys(states)) {
    const sinceLast = now - states[key].at;
    if (sinceLast >= policy.floorMs && states[key].tokens + sinceLast / policy.refillMs >= policy.burst) {
      delete states[key];
    }
  }
}
