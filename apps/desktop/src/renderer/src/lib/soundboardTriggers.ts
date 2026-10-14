// Soundboard trigger decisions (the style of sfxTriggers.ts): the pure gates,
// and createTriggerGate, which holds their state and the one order every press
// is asked in. hooks/useSoundboardPlayback only wires it to signaling and the
// player, which counts the voices.
import { clipRef, type SoundboardClipSource } from './soundboardRefs';

/** Hard cap on simultaneous soundboard voices — spam/abuse guard, not a UX choice. */
export const MAX_CONCURRENT_SOUNDBOARD_VOICES = 6;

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
 * A flat gap bounds burst rate and nothing else: the 1s one this replaced made
 * 60 clips/minute, forever, fully compliant behaviour. A bucket bounds volume
 * over time instead, and the escalating cooldown falls out of it — drain the
 * burst and the next trigger waits `refillMs` — with no penalty level, no decay
 * timer and nothing remembering the offence.
 *
 * The BURST is what makes rapid-fire fun and it is self-limiting; the REFILL is
 * what decides whether someone can keep it up all night, so strictness belongs
 * there. At 4s this was 15/min sustained per person, i.e. a clip a second
 * room-wide in a four-person room, indefinitely. 10s is 6/min: four back to
 * back whenever you want, then one every ten seconds.
 *
 * The FLOOR shapes that burst and nothing else — it cannot change the sustained
 * rate, which is the refill's alone. 800ms rather than the original 400 because
 * the case a short floor protected no longer exists: hammering ONE clip is
 * forbidden outright by the repeat gate below, so this only governs how fast
 * you cycle through different clips, and at 400 that read as a machine gun.
 * Four clips now span 2.4s instead of 1.2s. Still about a beat, so a two-sound
 * combo survives; at 1000 it starts to read as a pause between them.
 */
export const LOCAL_TRIGGER_POLICY: RatePolicy = { floorMs: 800, burst: 4, refillMs: 10_000 };

/**
 * Deliberately MORE lenient than the local policy, and the ordering is
 * load-bearing in both halves. The floor: a sender allowed to fire faster than
 * its listeners accept would play clips audible to itself and to nobody else,
 * so 800 > 250 leaves jitter headroom. The rate: 7.5/min against the sender's
 * 6/min, so ordinary clock drift can never drop a compliant peer's trigger.
 * Any strictness beyond that buys nothing here — this gate exists for a
 * modified client, which the burst bounds either way.
 */
export const PEER_TRIGGER_POLICY: RatePolicy = { floorMs: 250, burst: 6, refillMs: 8_000 };

/** Concurrency cap: a newest trigger is dropped (not queued) once at the cap. */
export function canPlayTrigger(activeVoices: number, max: number = MAX_CONCURRENT_SOUNDBOARD_VOICES): boolean {
  return activeVoices < max;
}

/**
 * The one rate gate, shared by the local and inbound paths. `ok` is whether
 * this trigger fired; `waitMs` is how long until the NEXT one will be
 * permitted, which holds either way and is what the panel greys its tiles for
 * — so the UI can never claim a cooldown the gate does not enforce, and a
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

/**
 * Repeat gate: the same CLIP, whoever fired it. The bucket above bounds how
 * much sound arrives; this bounds how much of it is the same sound, which is
 * the half people actually complain about. Sender-agnostic on purpose — a
 * per-sender window is defeated outright by two people alternating one airhorn.
 *
 * Local sits above inbound for the reason the two floors are asymmetric: a
 * listener stamps its entry a network hop LATER than the sender did, so its
 * elapsed time is the smaller of the two, and equal windows would drop a
 * compliant sender's clip into a room that cannot hear it.
 */
export const CLIP_REPEAT_INBOUND_MS = 5_000;
export const CLIP_REPEAT_LOCAL_MS = 6_000;

/**
 * `ok` is whether this clip may sound now; `waitMs` is how long until it may,
 * which holds either way so the panel can grey exactly the tile that is resting
 * — the same contract `takeToken` has for the whole board. Reads only: a slot
 * is stamped once every other gate has passed too.
 */
export function checkClipSlot(
  lastPlayed: ReadonlyMap<string, number>,
  ref: string,
  now: number,
  windowMs: number,
): { ok: boolean; waitMs: number } {
  const last = lastPlayed.get(ref);
  if (last !== undefined && now - last < windowMs) {
    return { ok: false, waitMs: Math.ceil(windowMs - (now - last)) };
  }
  return { ok: true, waitMs: windowMs };
}

/**
 * Mutates (the `prunePendingTriggers` idiom, not `takeToken`'s returned state)
 * because one map is shared by the inbound and local paths: the whole point is
 * that a peer's press and yours consume the same slot.
 */
export function stampClipSlot(lastPlayed: Map<string, number>, ref: string, now: number): void {
  // Pruned on write, like prunePendingTriggers: nothing else ever revisits the
  // entry of a clip that is never fired again. Keyed off the LONGER window, so
  // the inbound path can't drop an entry the local path still owes a wait on.
  for (const [key, at] of lastPlayed) {
    if (now - at >= CLIP_REPEAT_LOCAL_MS) lastPlayed.delete(key);
  }
  lastPlayed.set(ref, now);
}

/**
 * How long a trigger naming a clip this device has not synced yet stays
 * eligible to play once the bytes land. Sync is a background pull, so a peer
 * can press a sound before this device holds it — `playClip` then reads an
 * empty cache and the trigger is silent, note and all.
 *
 * Long enough to cover the ordinary case (someone adds a clip and immediately
 * fires it; that syncs in a few seconds), short enough that the sound still
 * reads as belonging to the press rather than arriving out of nowhere. A cold
 * first join can queue far more than this window, and those stay silent by
 * design — a clip landing a minute late is worse than one that never played.
 */
export const PENDING_TRIGGER_TTL_MS = 10_000;

export interface PendingTrigger {
  /** Session id of the presser — the float note's anchor. */
  fromPeerId: string;
  /**
   * Stable id of the presser, captured at press time rather than resolved at
   * replay: the mute gate keys on it, and a peer who reconnects inside the TTL
   * has a new session id that no longer resolves to them.
   */
  fromUserId: string;
  at: number;
}

/**
 * Keyed by clip hash, so a repeat press just refreshes the wait. Pruned on
 * write for the same reason `pruneRateStates` is: nothing else ever revisits
 * an entry whose clip never arrives.
 */
export function prunePendingTriggers(
  pending: Map<string, PendingTrigger>,
  now: number,
  ttlMs: number = PENDING_TRIGGER_TTL_MS,
): void {
  for (const [clipId, entry] of pending) {
    if (now - entry.at >= ttlMs) pending.delete(clipId);
  }
}

/**
 * Claim the trigger waiting on `clipId`. Always consumes the entry — an expired
 * one is spent, not retained — so one late press can never play twice.
 */
export function takePendingTrigger(
  pending: Map<string, PendingTrigger>,
  clipId: string,
  now: number,
  ttlMs: number = PENDING_TRIGGER_TTL_MS,
): PendingTrigger | null {
  const entry = pending.get(clipId);
  if (!entry) return null;
  pending.delete(clipId);
  return now - entry.at < ttlMs ? entry : null;
}

/**
 * Local mute gate, keyed on the sender's STABLE userId and backed by its own
 * setting rather than by `peerVolumes`. It used to read the voice map, which
 * made silencing someone's sounds and silencing their voice the same act — the
 * one thing people asked to separate.
 *
 * Audio only: a muted peer's clips keep syncing and their tiles stay pressable,
 * because this gates the SENDER and pressing their tile makes that sender you.
 */
export function isSenderMuted(fromUserId: string, mutedUserIds: readonly string[]): boolean {
  return mutedUserIds.includes(fromUserId);
}

/** The slice of a Peer this module needs — the hashes they currently advertise. */
export interface TriggerSourcePeer {
  id: string;
  soundboardClips: { hash: string }[];
}

/**
 * Authorization gate for a CUSTOM inbound trigger: the clip must be one
 * SOMEONE in the room currently advertises — any peer's live manifest, or this
 * device's own active clips. Without a gate, `clipId` is an unchecked key into
 * the local content-addressed cache, so any peer who once learned a hash could
 * make this device play it forever — including clips in a group the owner
 * has since set Inactive (documented as unplayable even by their owner) and
 * clips synced from an unrelated third party. Since a retracted group stops
 * appearing in every manifest, checking against the live manifests is exactly
 * what makes retraction take effect on this path.
 *
 * **It is deliberately NOT bound to the SENDER's own manifest**, which is what
 * it checked originally and which silently broke the feature's main use case.
 * The trigger panel offers every peer's synced clips as tiles
 * (`collectPeerGroups` — that is the entire point of syncing the bytes),
 * so pressing one broadcasts a hash the presser does not own; every other
 * client then dropped it, and because this gate sits ahead of the float-note
 * spawn, the trigger vanished with no sound AND no visual. Only a clip's owner
 * firing their own clip was ever heard room-wide. Owner-binding also buys
 * nothing: a hash advertised by anyone present is already fetchable and
 * playable by everyone present, so the sender's identity adds no authority the
 * room does not collectively grant.
 *
 * `ownHashes` is required because the room roster excludes self (the server
 * snapshots peers BEFORE adding the newcomer), so without it a peer firing
 * THIS user's own clip would be dropped on this machine alone — the same bug,
 * one seat over. Pass the same active-own-clip set that gates serving.
 *
 * Presets never reach here: they're bundled assets with no manifest entry, so
 * the caller only applies this to `source === 'custom'`.
 */
export function isTriggerAdvertised(
  clipId: string,
  peers: readonly TriggerSourcePeer[],
  ownHashes: ReadonlySet<string>,
): boolean {
  return ownHashes.has(clipId) || peers.some((p) => p.soundboardClips.some((c) => c.hash === clipId));
}

/** The board-wide rest (our own token bucket), keyed apart from any clip's own ref. */
export const BOARD_REST = 'board';
/** The Stop button's rest, beside BOARD_REST. */
export const STOP_REST = 'stop';

/**
 * Our own Stop: three back to back, then one every 5 s, so a held key or pad
 * cannot keep the room silent. A peer's stop is bounded by the server's window
 * alone, since all a stop can do is make the room quieter.
 */
export const STOP_POLICY: RatePolicy = { floorMs: 500, burst: 3, refillMs: 5_000 };

/** `(key, untilMs)`: `BOARD_REST` for our bucket, `STOP_REST` for our Stop, a `clipRef` for the repeat gate. */
export type RestListener = (key: string, untilMs: number) => void;

/** What the gate reads from outside, fresh for every press. */
export interface TriggerConditions {
  enabled: boolean;
  /** Custom clips specifically; presets are unaffected. */
  customEnabled: boolean;
  /**
   * Server-side moderation: this client is muted in its room, or the room's
   * soundboard is off. Our own presses only, and checked here rather than left
   * to the relay because our playback is optimistic: dropped only at the
   * server, this user would hear every clip and the room would hear none.
   */
  blocked: boolean;
  /** Stable userIds whose presses this client drops (soundboardMutedUsers). */
  mutedUserIds: readonly string[];
  peers: readonly TriggerSourcePeer[];
  /** This device's own active clips, which the roster (it excludes self) cannot vouch for. */
  ownHashes: ReadonlySet<string>;
  /** The player's `activeVoices()`. */
  voices: number;
}

export interface TriggerGate {
  /** Our own press: a tile, a key or a MIDI pad. */
  local(source: SoundboardClipSource, clipId: string, conditions: TriggerConditions, now: number): boolean;
  /** A peer's press, from the sender's stable userId. */
  inbound(
    source: SoundboardClipSource,
    clipId: string,
    fromUserId: string,
    conditions: TriggerConditions,
    now: number,
  ): boolean;
  /** An admitted custom press whose bytes this device does not hold yet. See PENDING_TRIGGER_TTL_MS. */
  hold(clipId: string, fromPeerId: string, fromUserId: string, now: number): void;
  /** The press held for `hash`, if it is still due and the gate still admits it. Spent either way. */
  replay(hash: string, conditions: TriggerConditions, now: number): PendingTrigger | null;
  /** Our own Stop, spending STOP_POLICY's bucket; an admitted one drops every held press, as `dropHeld`. */
  stop(now: number): boolean;
  /** A stop silences the presses still waiting for their bytes too. */
  dropHeld(): void;
  /**
   * Every rest the gates start, after every rest still running as of `now`, so
   * a panel opened mid-rest greys the right tiles. See useSoundboardPlayback's
   * `subscribeRests`.
   */
  subscribeRests(listener: RestListener, now?: number): () => void;
}

/**
 * Every soundboard press asks this gate, in one order: switches, retraction,
 * mute, the voice cap, the repeat gate, the bucket. The bucket's token and the
 * repeat slot are committed together, and only once every gate has passed, so a
 * refused press rests nothing and costs the sender nothing.
 *
 * Which gate applies to which path is deliberate. The voice cap and the repeat
 * gate apply to every path: rapid-clicking your own tiles shouldn't stack sound
 * any more than a spammy peer, and the repeat map is SHARED so a clip a peer
 * just fired is resting for you too. Retraction and mute are for other people's
 * presses: a peer this user has muted should be inaudible whoever pressed. A
 * replay skips the repeat gate and the bucket its press already passed.
 *
 * The gates live here rather than in the panel because hotkeys and MIDI pads
 * have no tile to grey, and without them a held pad would flood the room. The
 * state lives here rather than in React, which would re-render the whole tree
 * twice per press.
 */
export function createTriggerGate(): TriggerGate {
  const lastPlayed = new Map<string, number>();
  let localRate: RateState | undefined;
  let stopRate: RateState | undefined;
  // Keyed on the stable userId, never a session id: the server remints one on
  // every socket, so a session-keyed bucket is refilled at will by reconnecting.
  const peerRates: Record<string, RateState> = {};
  const pending = new Map<string, PendingTrigger>();
  const listeners = new Set<RestListener>();
  const emit = (key: string, untilMs: number): void => {
    for (const listener of listeners) listener(key, untilMs);
  };

  function admit(
    path: 'local' | 'inbound' | 'replay',
    source: SoundboardClipSource,
    clipId: string,
    fromUserId: string,
    c: TriggerConditions,
    now: number,
  ): boolean {
    const local = path === 'local';
    if (!c.enabled || (local && c.blocked)) return false;
    if (source === 'custom' && !c.customEnabled) return false;
    if (!local && source === 'custom' && !isTriggerAdvertised(clipId, c.peers, c.ownHashes)) return false;
    if (!local && isSenderMuted(fromUserId, c.mutedUserIds)) return false;
    if (!canPlayTrigger(c.voices)) return false;
    if (path === 'replay') return true;

    const ref = clipRef(source, clipId);
    // Ours on the longer window, so a press we accept is one every listener accepts too.
    const slot = checkClipSlot(lastPlayed, ref, now, local ? CLIP_REPEAT_LOCAL_MS : CLIP_REPEAT_INBOUND_MS);
    const policy = local ? LOCAL_TRIGGER_POLICY : PEER_TRIGGER_POLICY;
    const rate = takeToken(local ? localRate : peerRates[fromUserId], now, policy);
    if (!slot.ok || !rate.ok) {
      // Ours still reports its rests, so a panel that drifted (a hotkey spent
      // the token) corrects itself rather than showing a tile that is not pressable.
      if (local && !slot.ok) emit(ref, now + slot.waitMs);
      if (local && !rate.ok) emit(BOARD_REST, now + rate.waitMs);
      return false;
    }

    stampClipSlot(lastPlayed, ref, now);
    if (local) {
      localRate = rate.state;
      emit(BOARD_REST, now + rate.waitMs);
    } else {
      pruneRateStates(peerRates, now, policy);
      peerRates[fromUserId] = rate.state;
    }
    // A peer's press rests the clip for our own press too, on OUR window: the
    // rest promises when our press is accepted, measured from this same stamp.
    emit(ref, now + CLIP_REPEAT_LOCAL_MS);
    return true;
  }

  return {
    local: (source, clipId, conditions, now) => admit('local', source, clipId, '', conditions, now),
    inbound: (source, clipId, fromUserId, conditions, now) =>
      admit('inbound', source, clipId, fromUserId, conditions, now),
    hold(clipId, fromPeerId, fromUserId, now) {
      prunePendingTriggers(pending, now);
      pending.set(clipId, { fromPeerId, fromUserId, at: now });
    },
    replay(hash, conditions, now) {
      const press = takePendingTrigger(pending, hash, now);
      return press && admit('replay', 'custom', hash, press.fromUserId, conditions, now) ? press : null;
    },
    stop(now) {
      const rate = takeToken(stopRate, now, STOP_POLICY);
      emit(STOP_REST, now + rate.waitMs);
      if (!rate.ok) return false;
      stopRate = rate.state;
      pending.clear();
      return true;
    },
    dropHeld() {
      pending.clear();
    },
    subscribeRests(listener, now = Date.now()) {
      listeners.add(listener);
      for (const [ref, at] of lastPlayed) {
        if (at + CLIP_REPEAT_LOCAL_MS > now) listener(ref, at + CLIP_REPEAT_LOCAL_MS);
      }
      const board = takeToken(localRate, now, LOCAL_TRIGGER_POLICY);
      if (!board.ok) listener(BOARD_REST, now + board.waitMs);
      const stop = takeToken(stopRate, now, STOP_POLICY);
      if (!stop.ok) listener(STOP_REST, now + stop.waitMs);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
