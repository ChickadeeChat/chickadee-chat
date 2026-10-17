import type { SoundboardIconName } from '@chickadee/shared';
import { subscribeCurrentRoom } from './currentRoom';
import { planFloat, type FloatPlan, type Rect } from './floatReactions';

/** Every kind shares ONE set of keyframes: they are told apart by glyph, size and color at the render site. */
export type FloatKind = 'reaction' | 'note' | 'stop';

export interface FloatParticle {
  id: number;
  kind: FloatKind;
  glyph: string;
  /** Tint for the glyph: the sender's accent, or red for Stop. Reactions leave it unset; emoji carry their own color. */
  color?: string;
  /** Notes only: the clip's own icon, drawn in place of `glyph`. */
  icon?: SoundboardIconName;
  /** Horizontal spawn point, as a % of the app shell's width. */
  x: number;
  /** Spawn height above the shell's bottom edge, in px. */
  bottom: number;
  /** How far to rise, in px: sized to the space above the spawn point. */
  rise: number;
  /** Sway amplitude in px; the sign picks the initial drift direction. */
  sway: number;
  /** Total rotation over the rise, in degrees. */
  spin: number;
  /** Lifetime in ms: drives both the CSS animation and the removal timer. */
  duration: number;
}

/**
 * Drop-oldest. Lifetimes are long enough that a full room reacting at once would
 * pile up unbounded animated layers: the one thing here that actually costs.
 * Deliberately ONE budget across every kind: what is bounded is compositor
 * layers, and those don't care why a particle exists.
 */
const MAX_FLOATS = 30;

let floats: readonly FloatParticle[] = [];
let nextId = 0;
let visible = true;
// Pending removals, so a room change can cancel them.
const timers = new Set<ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

export function readFloats(): readonly FloatParticle[] {
  return floats;
}

export function subscribeFloats(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: readonly FloatParticle[]): void {
  floats = next;
  for (const listener of listeners) listener();
}

function readRect(el: Element | null | undefined): Rect | null {
  if (!el) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * ONE DOM read per particle, never per frame; the decisions are the pure
 * `planFloat`. Anchors to the sender's AVATAR, not their tile: tiles can run the
 * full height of the stage, which would spawn the particle at the very top with
 * nowhere to travel. Falls back to the tile box when the avatar isn't mounted.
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
 * Reactions and soundboard notes both spawn through here: one list, one
 * MAX_FLOATS budget, one render site. Deliberately owns NO feature policy: a
 * caller decides whether its own particles are enabled and passes an
 * already-resolved color. `fromId` is the sender's tile anchor: a peer session
 * id, or 'self'.
 */
export function spawn(glyph: string, fromId: string, kind: FloatKind, color?: string, icon?: SoundboardIconName): void {
  // Purely decorative: don't build the DOM for a minimized window.
  if (!visible) return;

  const id = (nextId += 1);
  const { x, bottom, rise } = measureFloat(fromId);
  const float: FloatParticle = {
    id,
    kind,
    glyph,
    color,
    icon,
    x,
    bottom,
    rise,
    sway: (10 + Math.random() * 14) * (Math.random() < 0.5 ? -1 : 1),
    spin: Math.random() * 16 - 8,
    duration: 2900 + Math.random() * 600,
  };
  write([...floats, float].slice(-MAX_FLOATS));

  const timer = setTimeout(() => {
    timers.delete(timer);
    write(floats.filter((i) => i.id !== id));
  }, float.duration);
  timers.add(timer);
}

window.chickadee?.onWindowVisibilityChange?.((v) => {
  visible = v;
});

// Particle lifetimes outlive a quick room hop, so their pending removals are
// cancelled with them rather than firing against the next room's list.
subscribeCurrentRoom(() => {
  for (const t of timers) clearTimeout(t);
  timers.clear();
  if (floats.length > 0) write([]);
});
