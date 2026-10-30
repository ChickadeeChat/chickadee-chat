// Pure Space/room-list helpers shared by useSpaces, the space-rename flow and room and Space reordering.

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `length` unpredictable characters, the whole of a new id: a name in an id would be readable by any server. */
export function randomId(length: number): string {
  // 32-bit draws, so the modulo's bias toward the first characters is negligible.
  return Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => ID_CHARS[n % ID_CHARS.length]).join('');
}

export const generateSpaceId = (): string => randomId(16);

/** Whether `value` has the shape `generateSpaceId` makes, or the name-slug shape Spaces made before it keep. */
export const isGeneratedSpaceId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[a-z0-9]{16}|[a-z0-9-]{1,64}-[a-z0-9]{5})$/.test(value);

/** Moves item `id` before `beforeId` (null = end); the SAME array when nothing would change. */
export function moveById<T extends { id: string }>(items: T[], id: string, beforeId: string | null): T[] {
  const moving = items.find((r) => r.id === id);
  if (!moving || beforeId === id) return items;
  const rest = items.filter((r) => r.id !== id);
  const at = beforeId === null ? -1 : rest.findIndex((r) => r.id === beforeId);
  const next = at < 0 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)];
  return next.every((r, i) => r === items[i]) ? items : next;
}
