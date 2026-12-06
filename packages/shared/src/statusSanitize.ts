/** Status and Playing input bounds + sanitizers, run on both sides of the wire. All pure. */
import type { StatusBody } from './protocol';
import { clampUnits } from './sanitize';
import { clampGraphemes, isSingleEmoji } from './text';

export const PRESENCE_STATUSES = ['online', 'away', 'dnd'] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export function sanitizeStatus(value: unknown): PresenceStatus {
  return PRESENCE_STATUSES.includes(value as PresenceStatus) ? (value as PresenceStatus) : 'online';
}

/**
 * At least one half is always present. `null` is the whole "no status" state:
 * both halves are always real strings, with '' meaning that half is unset.
 */
export interface CustomStatus {
  emoji: string;
  text: string;
}

/** What a member is playing, when they share it. */
export interface Playing {
  name: string;
  /** The game takes the status line: it started after the custom status was set. */
  leads: boolean;
}

/** A game added by hand to Playing status, matched on its exe's file name. */
export interface PlayingGame {
  path: string;
  name: string;
}

/**
 * In GRAPHEMES, not code units (see `clampGraphemes`). 60 fits a default-width
 * sidebar row without truncating, which a longer cap would clip in every layout here.
 */
export const MAX_CUSTOM_STATUS_LEN = 60;

/** Code units: a grapheme has no length bound of its own, and the sealed status box needs a worst case. */
export const MAX_CUSTOM_STATUS_UNITS = 480;

/** Graphemes of a game's name; its code units share the status box's worst case with the line's. */
export const MAX_PLAYING_LEN = 40;
export const MAX_PLAYING_UNITS = 160;

export const MAX_PLAYING_GAMES = 50;

/**
 * null when nothing survives, which is also how a client clears its status.
 *
 * `emoji` is STRIPPED rather than rejected on, the same rule as
 * `sanitizeSoundboardIcon`: a newer peer's unvalidatable glyph should cost them
 * the glyph, not their whole status line.
 */
export function sanitizeCustomStatus(value: unknown): CustomStatus | null {
  if (!value || typeof value !== 'object') return null;
  const text = clampUnits(clampGraphemes((value as { text?: unknown }).text, MAX_CUSTOM_STATUS_LEN), MAX_CUSTOM_STATUS_UNITS);
  const rawEmoji = (value as { emoji?: unknown }).emoji;
  // Length-guard before segmenting so a megabyte string is refused, not parsed.
  const emoji =
    typeof rawEmoji === 'string' && rawEmoji.length <= 64 && isSingleEmoji(rawEmoji.trim())
      ? rawEmoji.trim()
      : '';
  if (!text && !emoji) return null;
  return { emoji, text };
}

/** A game's name as a status shows it: '' when nothing survives. */
export function clampGameName(value: unknown): string {
  return clampUnits(clampGraphemes(value, MAX_PLAYING_LEN), MAX_PLAYING_UNITS);
}

export function sanitizePlaying(value: unknown): Playing | null {
  if (!value || typeof value !== 'object') return null;
  const name = clampGameName((value as { name?: unknown }).name);
  return name ? { name, leads: (value as { leads?: unknown }).leads === true } : null;
}

/** The exe's file name, lowercased: what Playing status matches a running program on. */
export const exeName = (path: string): string => path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1).toLowerCase();

/** Load and Import: named entries with a path, one per exe, at most MAX_PLAYING_GAMES. */
export function sanitizePlayingGames(value: unknown[]): PlayingGame[] {
  const seen = new Set<string>();
  const games: PlayingGame[] = [];
  for (const entry of value) {
    const { path, name } = (entry && typeof entry === 'object' ? entry : {}) as { path?: unknown; name?: unknown };
    const clean = clampGameName(name);
    if (typeof path !== 'string' || !path || path.length > 1024 || !clean || seen.has(exeName(path))) continue;
    seen.add(exeName(path));
    games.push({ path, name: clean });
    if (games.length === MAX_PLAYING_GAMES) break;
  }
  return games;
}

/** A status box's rules once opened: it is still peer input. */
export function sanitizeStatusBody(raw: unknown): StatusBody {
  const m = (raw && typeof raw === 'object' ? raw : {}) as { status?: unknown; customStatus?: unknown; playing?: unknown };
  return { status: sanitizeStatus(m.status), customStatus: sanitizeCustomStatus(m.customStatus), playing: sanitizePlaying(m.playing) };
}
