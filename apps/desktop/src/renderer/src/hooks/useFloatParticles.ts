import { useCallback, useEffect, useRef, useState } from 'react';
import { planFloat, type FloatPlan, type Rect } from '../lib/floatReactions';

/**
 * What a particle represents. Both kinds share the same motion — they're told
 * apart by glyph, size and color at the render site, not by new keyframes.
 * `reaction` = a chat emoji; `note` = a soundboard clip someone triggered.
 */
export type FloatKind = 'reaction' | 'note';

export interface FloatParticle {
  id: number;
  kind: FloatKind;
  /** The emoji or note character to draw. */
  glyph: string;
  /** Tint for the glyph — the sender's accent. Only notes use it; emoji carry their own color. */
  color?: string;
  /** Horizontal spawn point, as a % of the app shell's width. */
  x: number;
  /** Spawn height above the shell's bottom edge, in px. */
  bottom: number;
  /** How far to rise, in px — sized to the space above the spawn point. */
  rise: number;
  /** Sway amplitude in px; the sign picks the initial drift direction. */
  sway: number;
  /** Total rotation over the rise, in degrees. */
  spin: number;
  /** Lifetime in ms — drives both the CSS animation and the removal timer. */
  duration: number;
}

interface UseFloatParticlesArgs {
  /** Current room id; particles are ephemeral and clear when it changes. */
  roomId: string | null;
  /**
   * Whether the window is actually on screen. Particles are purely decorative,
   * so while minimized we skip spawning the DOM for them entirely.
   */
  isVisible: boolean;
}

export interface FloatParticles {
  floats: FloatParticle[];
  /** `fromId` is the sender's tile anchor — a peer session id, or 'self'. */
  spawn: (glyph: string, fromId: string, kind: FloatKind, color?: string) => void;
}

/**
 * Cap on simultaneously-live float particles (drop-oldest). Lifetimes are long
 * enough that a full room reacting at once would otherwise pile up an unbounded
 * number of animated layers — the one thing here that actually costs. It is
 * deliberately ONE budget shared across every kind: what's being bounded is
 * animated compositor layers, and those don't care why a particle exists.
 */
const MAX_FLOATS = 30;

function readRect(el: Element | null | undefined): Rect | null {
  if (!el) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * Read the layout a particle spawns against, once per particle — never per
 * frame. The decisions themselves are the pure `planFloat`; this is only the
 * DOM read feeding it. `fromId` is a peer session id, or 'self'.
 *
 * Anchors to the sender's AVATAR rather than their tile: tiles can run the full
 * height of the stage, which would leave a tile-anchored particle spawning at
 * the very top with nowhere to travel. Falls back to the tile box if the avatar
 * isn't mounted (it's swapped between two positions as the camera toggles).
 */
function measureFloat(fromId: string): FloatPlan {
  const tile = document.querySelector(`[data-peer-id="${CSS.escape(fromId)}"]`);
  const anchor = tile?.querySelector('[data-reaction-anchor]') ?? tile;
  return planFloat(
    readRect(document.querySelector('.app')),
    readRect(anchor),
    readRect(document.querySelector('.main')),
    Math.random(),
    Math.random(),
  );
}

/**
 * The shell's floating-particle layer: chat reactions and soundboard notes both
 * spawn through here, so there is one list, one MAX_FLOATS budget and one
 * render site rather than a per-feature copy of the same machinery.
 *
 * Deliberately owns no feature policy — a caller decides whether its own
 * particles are enabled at all (reactions honor `reactionsEnabled`, notes ride
 * the soundboard toggles) and passes an already-resolved color. All this hook
 * guarantees is that spawning is cheap, bounded, and cancelled on a room hop.
 */
export function useFloatParticles({ roomId, isVisible }: UseFloatParticlesArgs): FloatParticles {
  const [floats, setFloats] = useState<FloatParticle[]>([]);

  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;
  const idRef = useRef(0);
  // Pending removals, so a room change or unmount can cancel them.
  const floatTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());

  const spawn = useCallback((glyph: string, fromId: string, kind: FloatKind, color?: string) => {
    // Nothing to see while minimized — don't build the DOM for it at all.
    if (!visibleRef.current) return;

    const id = (idRef.current += 1);
    const { x, bottom, rise } = measureFloat(fromId);
    const float: FloatParticle = {
      id,
      kind,
      glyph,
      color,
      x,
      bottom,
      rise,
      sway: (10 + Math.random() * 14) * (Math.random() < 0.5 ? -1 : 1),
      spin: Math.random() * 16 - 8,
      duration: 2900 + Math.random() * 600,
    };
    // Drop-oldest keeps the live layer count bounded under a flurry.
    setFloats((f) => [...f, float].slice(-MAX_FLOATS));

    const timer = setTimeout(() => {
      floatTimersRef.current.delete(timer);
      setFloats((f) => f.filter((i) => i.id !== id));
    }, float.duration);
    floatTimersRef.current.add(timer);
  }, []);

  // Clear on room change. Particle lifetimes outlive a quick room hop, so their
  // pending removals have to be cancelled with them rather than firing against
  // the next room's list.
  useEffect(() => {
    setFloats([]);
    const timers = floatTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, [roomId]);

  return { floats, spawn };
}
