// Pure decision logic for inbound soundboard triggers (the style of
// sfxTriggers.ts) — hooks.useSoundboardPlayback owns the active-voice count
// and the per-peer timestamp map, and calls into these before playing anything.

/** Hard cap on simultaneous soundboard voices — spam/abuse guard, not a UX choice. */
export const MAX_CONCURRENT_SOUNDBOARD_VOICES = 6;
/** Minimum spacing between accepted triggers from the same peer. */
export const MIN_TRIGGER_GAP_MS_PER_PEER = 250;

/**
 * Minimum spacing between this user's OWN accepted triggers, whatever set them
 * off. Matches the popover's visual cooldown so the two read as one rule.
 */
export const MIN_LOCAL_TRIGGER_GAP_MS = 1000;

/** Concurrency cap: a newest trigger is dropped (not queued) once at the cap. */
export function canPlayTrigger(activeVoices: number, max: number = MAX_CONCURRENT_SOUNDBOARD_VOICES): boolean {
  return activeVoices < max;
}

/**
 * Rate gate for LOCAL triggers, enforced in useSoundboardPlayback.triggerClip
 * rather than in any one piece of UI.
 *
 * The popover's own `cooldown` state used to be the only thing stopping a user
 * flooding the room, which held exactly as long as the popover was the only
 * caller. Hotkeys and MIDI pads are two more, and neither renders a tile to
 * grey out — so the gate has to live at the shared choke point. The popover's
 * state stays, but as presentation only.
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
 * Drop timestamps too old to gate anything, keeping the map bounded by "peers
 * who triggered in the last MIN_TRIGGER_GAP_MS_PER_PEER" rather than by every
 * session id ever seen. Keys are per-CONNECTION peer ids, reminted on every
 * reconnect, so without this the map grows for the lifetime of the app.
 *
 * Behaviour-preserving by construction: an entry this drops is one
 * `shouldAcceptTrigger` would already have accepted past.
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
 * Local mute gate: usePeerVolumes has no separate mute flag — silence is just
 * volume <= 0 (see its pvMuted convention) — so a peer silenced that way
 * should be inaudible everywhere, including their soundboard triggers, not
 * just their mic.
 */
export function isSenderMuted(fromPeerId: string, volumes: Record<string, number>): boolean {
  return (volumes[fromPeerId] ?? 1) <= 0;
}

/** The slice of a Peer this module needs — id plus the hashes they currently advertise. */
export interface TriggerSourcePeer {
  id: string;
  soundboardClips: { hash: string }[];
}

/**
 * Authorization gate for a CUSTOM inbound trigger: the clip must be one the
 * sender currently advertises. Without it, `clipId` is an unchecked key into
 * the local content-addressed cache, so any peer who once learned a hash could
 * make this device play it forever — including clips in a category the owner
 * has since set Inactive (documented as unplayable even by their owner) and
 * clips synced from an unrelated third party. Since a retracted category stops
 * appearing in the manifest, checking against the live manifest is exactly what
 * makes retraction take effect on this path.
 *
 * Presets never reach here: they're bundled assets with no manifest entry, so
 * the caller only applies this to `source === 'custom'`.
 */
export function isTriggerAdvertised(
  fromPeerId: string,
  clipId: string,
  peers: readonly TriggerSourcePeer[],
): boolean {
  const sender = peers.find((p) => p.id === fromPeerId);
  return !!sender && sender.soundboardClips.some((c) => c.hash === clipId);
}
