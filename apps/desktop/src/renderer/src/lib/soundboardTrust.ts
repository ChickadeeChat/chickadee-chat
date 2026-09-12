/**
 * Whether custom soundboard clips from `peerUserId` should be auto-downloaded
 * in the background. Resolved decision: fully automatic, gated only by
 * whether custom sounds are enabled at all — clips are tiny (~120KB at the 10s
 * ceiling, 96kbps mono), inert,
 * and playback spam is already independently guarded (concurrency cap,
 * per-peer rate limit), so gating sync itself would mostly just silently break
 * the feature for untrusted peers. Kept as an explicit seam, not inlined at
 * the call site: if that decision is ever revisited, swapping in the
 * existing file-transfer trust list (autoAcceptEnabled/autoAcceptUsers) is a
 * one-line change here, not a redesign of useSoundboardSync.
 *
 * `soundboardMutedUsers` deliberately does NOT come through here, despite
 * fitting the signature: a mute is audio-only, so a muted peer's tiles stay
 * pressable by you, and the fetch planner's deps would never re-plan on unmute.
 */
export function shouldAutoSyncFrom(
  _peerUserId: string,
  opts: { soundboardCustomEnabled: boolean },
): boolean {
  return opts.soundboardCustomEnabled;
}
