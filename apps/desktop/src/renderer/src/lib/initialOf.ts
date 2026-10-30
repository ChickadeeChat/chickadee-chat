import { SOMEONE } from './peerBoxes';

/** The first code point, so an emoji name is not cut mid surrogate pair; '?' for a name that has not opened. */
export function initialOf(name: string): string {
  if (name === SOMEONE) return '?';
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}
