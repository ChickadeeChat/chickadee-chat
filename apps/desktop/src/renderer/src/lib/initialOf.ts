/** The first code point, so an emoji name is not cut mid surrogate pair. */
export function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}
