// Pure: a link's ping and loss as the health tick samples them, and when they make it weak.

/** Ping at or above this, held, makes a link weak (ms). */
export const WEAK_RTT_MS = 300;
/** A share of the peer's audio lost at or above this, held, makes a link weak. */
export const WEAK_LOSS = 0.05;
/** Loss is counted over this many health ticks (2 s each)... */
export const LOSS_WINDOW_TICKS = 5;
/** ...and judged only on this many packets: a muted peer's DTX sends ~2.5 a second, where one loss reads as 4%. */
export const LOSS_MIN_PACKETS = 50;
/** Ticks a verdict must hold before the link's weak flag flips, so one bad sample never flashes the tile. */
export const WEAK_FLIP_TICKS = 3;

/** What a user menu shows: null where there is nothing to measure yet. */
export interface LinkReading {
  /** The selected candidate pair's round trip (ms). */
  rttMs: number | null;
  /** The share of the peer's audio lost on its way to us over the window. */
  loss: number | null;
}

export interface LinkQuality extends LinkReading {
  weak: boolean;
  /** Cumulative [received, lost] audio packets at each of the last ticks, oldest first. */
  window: (readonly [number, number])[];
  /** Consecutive ticks whose verdict disagreed with `weak`. */
  streak: number;
}

export const initialQuality = (): LinkQuality => ({ rttMs: null, loss: null, weak: false, window: [], streak: 0 });

/** One tick's sample. Counters below the last ones are a fresh pc (a relink), so the window starts over. */
export function sampleQuality(q: LinkQuality, rttMs: number | null, received: number, lost: number): LinkQuality {
  const last = q.window[q.window.length - 1];
  const window = last && received >= last[0] && lost >= last[1] ? [...q.window, [received, lost] as const].slice(-(LOSS_WINDOW_TICKS + 1)) : [[received, lost] as const];
  const [received0, lost0] = window[0]!;
  const counted = received - received0 + (lost - lost0);
  const loss = counted >= LOSS_MIN_PACKETS ? (lost - lost0) / counted : null;
  const verdict = (rttMs ?? 0) >= WEAK_RTT_MS || (loss ?? 0) >= WEAK_LOSS;
  const streak = verdict === q.weak ? 0 : q.streak + 1;
  const flip = streak >= WEAK_FLIP_TICKS;
  return { rttMs, loss, window, weak: flip ? verdict : q.weak, streak: flip ? 0 : streak };
}

/** "Ping 42 ms · Loss 0.4%", either half alone, or null with neither measured. */
export function formatLinkQuality(reading: LinkReading | undefined): string | null {
  if (!reading) return null;
  const { rttMs, loss } = reading;
  const pct = loss === null ? null : loss * 100;
  const parts = [
    ...(rttMs === null ? [] : [`Ping ${rttMs} ms`]),
    ...(pct === null ? [] : [`Loss ${pct === 0 ? '0' : pct < 1 ? pct.toFixed(1) : Math.round(pct)}%`]),
  ];
  return parts.length ? parts.join(' · ') : null;
}
