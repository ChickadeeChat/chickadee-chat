// Pure decision logic for inbound soundboard triggers (the style of
// sfxTriggers.ts) — hooks.useSoundboardPlayback owns the active-voice count
// and the per-peer timestamp map, and calls into these before playing anything.

/** Hard cap on simultaneous soundboard voices — spam/abuse guard, not a UX choice. */
export const MAX_CONCURRENT_SOUNDBOARD_VOICES = 6;
/** Minimum spacing between accepted triggers from the same peer. */
export const MIN_TRIGGER_GAP_MS_PER_PEER = 250;

/**
 * Minimum spacing between this user's OWN accepted triggers, whatever set them
 * off. Matches the panel's visual cooldown so the two read as one rule.
 */
export const MIN_LOCAL_TRIGGER_GAP_MS = 1000;

/** Concurrency cap: a newest trigger is dropped (not queued) once at the cap. */
export function canPlayTrigger(activeVoices: number, max: number = MAX_CONCURRENT_SOUNDBOARD_VOICES): boolean {
  return activeVoices < max;
}

/**
 * Enforced in useSoundboardPlayback.triggerClip, not in any one piece of UI: the
 * panel's own `cooldown` held only while the panel was the sole caller, and
 * hotkeys and MIDI pads render no tile to grey out. The panel's state stays, as
 * presentation only.
 */
export function canTriggerLocally(now: number, lastTriggerAt: number | null, gapMs: number = MIN_LOCAL_TRIGGER_GAP_MS): boolean {
  return lastTriggerAt === null || now - lastTriggerAt >= gapMs;
}

/**
 * Receiver-side per-peer cooldown — defense in depth independent of whatever
 * cooldown the sender's own UI claims to enforce, since a modified client
 * could ignore its own.
 */
export function shouldAcceptTrigger(
  fromPeerId: string,
  now: number,
  lastTriggerAtByPeer: Record<string, number>,
): boolean {
  const last = lastTriggerAtByPeer[fromPeerId];
  return last === undefined || now - last >= MIN_TRIGGER_GAP_MS_PER_PEER;
}

/**
 * Keys are per-CONNECTION peer ids, reminted on every reconnect, so without this
 * the map grows for the lifetime of the app. Behaviour-preserving by
 * construction: an entry this drops is one `shouldAcceptTrigger` would already
 * have accepted past.
 */
export function pruneTriggerTimes(
  lastTriggerAtByPeer: Record<string, number>,
  now: number,
  gapMs: number = MIN_TRIGGER_GAP_MS_PER_PEER,
): void {
  for (const peerId of Object.keys(lastTriggerAtByPeer)) {
    if (now - lastTriggerAtByPeer[peerId] >= gapMs) delete lastTriggerAtByPeer[peerId];
  }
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
  /** Session id of the presser — the float note's anchor and the mute-gate key. */
  fromPeerId: string;
  at: number;
}

/**
 * Keyed by clip hash, so a repeat press just refreshes the wait. Pruned on
 * write for the same reason `pruneTriggerTimes` is: nothing else ever revisits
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
 * Local mute gate: usePeerVolumes has no separate mute flag — silence is just
 * volume <= 0 (see its pvMuted convention) — so a peer silenced that way
 * should be inaudible everywhere, including their soundboard triggers, not
 * just their mic.
 */
export function isSenderMuted(fromPeerId: string, volumes: Record<string, number>): boolean {
  return (volumes[fromPeerId] ?? 1) <= 0;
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
 * make this device play it forever — including clips in a category the owner
 * has since set Inactive (documented as unplayable even by their owner) and
 * clips synced from an unrelated third party. Since a retracted category stops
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
