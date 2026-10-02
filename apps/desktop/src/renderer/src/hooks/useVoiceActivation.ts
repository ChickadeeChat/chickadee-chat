import { useEffect } from 'react';
import { subscribeMicLevel, useMicAnalyser } from '../lib/micLevel';
import { readSetting } from '../lib/settings';

const ATTACK_MS = 5; // open near-instantly once the level crosses the threshold
const HYSTERESIS = 0.7; // close at threshold * HYSTERESIS

interface UseVoiceActivationOpts {
  /** Run the gate only when in voice mode, in a room, and not paused/muted. */
  active: boolean;
  /** The gate's open/closed edges. It feeds the voice gate, which owns the mic. */
  onVoiceChange: (open: boolean) => void;
}

/**
 * Two timings smooth the transitions, both expressed as timestamp deltas inside
 * the mic level loop in lib/micLevel.ts (no setTimeout — nothing to leak):
 *   - Attack: open once the level has been above the threshold for ATTACK_MS;
 *     the short window rejects single-frame transients like clicks.
 *   - Release: stay open until the level has been below the CLOSE threshold for
 *     `vadReleaseMs` continuously, so brief pauses don't clip speech.
 *
 * Hysteresis (close threshold < open threshold) avoids chattering near the line.
 * onVoiceChange fires only on real edges, so the gate can take it raw.
 */
export function useVoiceActivation({
  active,
  onVoiceChange,
}: UseVoiceActivationOpts): void {
  const analyser = useMicAnalyser();
  useEffect(() => {
    if (!active || !analyser) return;

    let open = false;
    let aboveSince = 0; // when the level first rose above the open threshold (0 = below)
    let belowSince = 0; // when the level first fell below the close threshold (0 = above)

    // Start closed; the gate opens on the first detected speech.
    onVoiceChange(false);

    return subscribeMicLevel((rms) => {
      const now = performance.now(); // setInterval gives no timestamp; the gate math is now-based
      // Read per tick, so a dragged slider applies without restarting the loop or rendering anything.
      const onLevel = readSetting('vadThreshold');
      const offLevel = onLevel * HYSTERESIS;

      if (!open) {
        // Attack: open once we've been above threshold for ATTACK_MS.
        if (rms > onLevel) {
          if (aboveSince === 0) aboveSince = now;
          if (now - aboveSince >= ATTACK_MS) {
            open = true;
            belowSince = 0;
            onVoiceChange(true);
          }
        } else {
          aboveSince = 0;
        }
      } else {
        // Release/hangover: hold open until below threshold for `vadReleaseMs` straight.
        if (rms > offLevel) {
          belowSince = 0; // speech resumes → cancel the pending close
        } else {
          if (belowSince === 0) belowSince = now;
          if (now - belowSince >= readSetting('vadReleaseMs')) {
            open = false;
            aboveSince = 0;
            onVoiceChange(false);
          }
        }
      }
    });
  }, [active, analyser, onVoiceChange]);
}
