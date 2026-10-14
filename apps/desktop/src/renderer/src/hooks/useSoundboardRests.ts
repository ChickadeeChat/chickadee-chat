import { useEffect, useState } from 'react';
import type { RestListener } from '../lib/soundboardTriggers';

/**
 * key -> when it may be pressed again; BOARD_REST covers every clip. Written
 * ONLY from the gates' own pushes, never inferred from a click, so it cannot
 * drift from what the gates will actually accept. Undefined subscribes to nothing.
 */
export function useSoundboardRests(subscribeRests: ((listener: RestListener) => () => void) | undefined): Record<string, number> {
  const [restUntil, setRestUntil] = useState<Record<string, number>>({});

  // Three greyouts, one look. The bucket genuinely blocks every tile, so it greys
  // every tile; the repeat gate blocks one clip, so it greys one; STOP_REST greys
  // only the Stop button. All arrive
  // from the gates themselves (see subscribeRests), which is what makes a tile
  // grey for exactly as long as pressing it would be refused — including rests
  // this panel never saw start, from a hotkey, a MIDI pad or a peer.
  useEffect(
    () =>
      subscribeRests?.((key, untilMs) =>
        setRestUntil((prev) => {
          const at = Date.now();
          // Pruned on write, like the gate's own map: nothing else revisits the
          // entry of a clip that is never pressed again.
          const next: Record<string, number> = {};
          for (const [k, until] of Object.entries(prev)) if (until > at) next[k] = until;
          next[key] = untilMs;
          return next;
        }),
      ),
    [subscribeRests],
  );

  // Nothing ticks: this wakes once, at the SOONEST deadline, purely to drop the
  // rest that just lapsed and let its tiles render enabled again.
  useEffect(() => {
    const at = Date.now();
    const future = Object.values(restUntil).filter((until) => until > at);
    if (future.length === 0) return;
    const id = setTimeout(() => {
      const t = Date.now();
      setRestUntil((prev) => {
        const next: Record<string, number> = {};
        for (const [k, until] of Object.entries(prev)) if (until > t) next[k] = until;
        // A fresh object even when nothing lapsed, so this effect always re-runs
        // and re-arms. Normally unreachable (the timer is set to the soonest
        // deadline), but a backwards clock jump would otherwise strand the
        // greyout with no timer left to clear it. One spare render beats that.
        return Object.keys(next).length === Object.keys(prev).length ? { ...prev } : next;
      });
    }, Math.min(...future) - at);
    return () => clearTimeout(id);
  }, [restUntil]);

  return restUntil;
}
