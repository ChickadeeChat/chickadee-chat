/**
 * Custom-status helpers: the pure expiry math. No DOM, no refs, no store:
 * everything here takes plain values so it stays unit-testable (same split as
 * `stage`/`presenceEvents`), and pure modules like `emojiData` import it. The
 * one writer is `customStatusWriter.ts`.
 */
import { sanitizeCustomStatus, type CustomStatus, type Playing } from '@chickadee/shared';

export const EXPIRY_CHOICES = ['30m', '4h', 'today', 'never'] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number];

export const EXPIRY_LABELS: Record<ExpiryChoice, string> = {
  '30m': '30m',
  '4h': '4h',
  today: 'Today',
  never: 'Never',
};

/**
 * Turn an expiry preset into an absolute epoch-ms deadline (null = never).
 *
 * `'today'` is the LOCAL end of day, not "now + 24h": "clear it today" means
 * midnight tonight, and at 23:50 that is ten minutes away, not tomorrow night.
 */
export function resolveExpiryTimestamp(choice: ExpiryChoice, now: number): number | null {
  switch (choice) {
    case '30m':
      return now + 30 * 60_000;
    case '4h':
      return now + 4 * 60 * 60_000;
    case 'today': {
      const end = new Date(now);
      end.setHours(23, 59, 59, 999);
      return end.getTime();
    }
    case 'never':
      return null;
  }
}

/**
 * Which preset chip to pre-select when re-opening the editor on an existing
 * deadline. A timestamp can't be reverse-mapped to the preset that produced it
 * (we deliberately don't persist when the status was set), so this picks the
 * preset landing CLOSEST to the stored deadline. It only decides which chip
 * looks selected, the real remaining time is shown as a countdown beside it,
 * so an approximation here is honest rather than misleading.
 */
export function nearestExpiryChoice(expiresAt: number | null, now: number): ExpiryChoice {
  if (expiresAt === null) return 'never';
  let best: ExpiryChoice = '30m';
  let bestDelta = Infinity;
  for (const choice of EXPIRY_CHOICES) {
    const candidate = resolveExpiryTimestamp(choice, now);
    if (candidate === null) continue;
    const delta = Math.abs(candidate - expiresAt);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = choice;
    }
  }
  return best;
}

/**
 * Short remaining-time label for a deadline ('3h' / '24m' / '<1m'), or '' when
 * there is no deadline or it has already passed.
 *
 * Shown ONLY on the local user's own row: the deadline is a client-only
 * timestamp, so no peer could render this even if we wanted them to.
 */
export function formatStatusExpiry(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return '';
  const remaining = expiresAt - now;
  if (remaining <= 0) return '';
  const minutes = Math.floor(remaining / 60_000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}

/** Whether a deadline has already passed (null = never expires). */
export function isStatusExpired(expiresAt: number | null, now: number): boolean {
  return expiresAt !== null && expiresAt <= now;
}

/**
 * The status line and the one it hides, for a tooltip: whichever of the game and the custom status came
 * last takes the line. A game's line has no emoji, since it is drawn with the gamepad icon.
 */
export function statusLineOf(
  custom: CustomStatus | null | undefined,
  playing: Playing | null | undefined,
): { emoji: string; text: string; game: boolean; other: string } {
  const own = formatStatusLine(custom?.emoji ?? '', custom?.text ?? '');
  if (playing && (playing.leads || !custom)) return { emoji: '', text: `Playing ${playing.name}`, game: true, other: own };
  return { emoji: custom?.emoji ?? '', text: custom?.text ?? '', game: false, other: playing ? `Playing ${playing.name}` : '' };
}

/** One-line rendering of a status for a sidebar row or tile ('🎮 ranked' / '🎮' / 'brb'). */
export function formatStatusLine(emoji: string, text: string): string {
  if (emoji && text) return `${emoji} ${text}`;
  return emoji || text;
}

const EMOJI_START = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u;
const segmenter = new Intl.Segmenter();

/** The emoji grapheme the text opens with, and the rest, or null when it opens with anything else. */
export function leadingEmoji(text: string): { emoji: string; rest: string } | null {
  const first = segmenter.segment(text)[Symbol.iterator]().next().value?.segment;
  return first && EMOJI_START.test(first) ? { emoji: first, rest: text.slice(first.length) } : null;
}

/** The status a `/status <rest>` line sets, or null (clear) when nothing is left after sanitizing. */
export function parseStatusCommand(rest: string): CustomStatus | null {
  const trimmed = rest.trim();
  const lead = leadingEmoji(trimmed);
  return sanitizeCustomStatus(lead ? { emoji: lead.emoji, text: lead.rest.trim() } : { emoji: '', text: trimmed });
}
