// Pure Space/room-list helpers shared by useSpaces, the space-rename flow and room reordering.

import type { Room } from '@chickadee/shared';

const SUFFIX_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Slugify a Space name + a 5-char unpredictable suffix into a shareable, collision-resistant id. */
export function generateSpaceId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'space';
  // 32-bit draws, so the modulo's bias toward the first characters is negligible.
  const suffix = Array.from(crypto.getRandomValues(new Uint32Array(5)), (n) => SUFFIX_CHARS[n % SUFFIX_CHARS.length]).join('');
  return `${slug}-${suffix}`;
}

/** Whether `value` has the shape `generateSpaceId` makes. */
export const isGeneratedSpaceId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,64}-[a-z0-9]{5}$/.test(value);

/** Reconstruct a display name from an invite code (drops the random suffix). */
export function parseSpaceName(code: string): string {
  const parsed = code
    .split('-')
    .slice(0, -1)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return parsed || 'Joined Space';
}

/** Moves room `id` before `beforeId` (null = end); the SAME array when nothing would change. */
export function moveRoom(rooms: Room[], id: string, beforeId: string | null): Room[] {
  const moving = rooms.find((r) => r.id === id);
  if (!moving || beforeId === id) return rooms;
  const rest = rooms.filter((r) => r.id !== id);
  const at = beforeId === null ? -1 : rest.findIndex((r) => r.id === beforeId);
  const next = at < 0 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)];
  return next.every((r, i) => r === rooms[i]) ? rooms : next;
}
