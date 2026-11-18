import { mergeImportedSpaces, spaceJoinFieldsOf, type SpaceInfo, type SpaceJoinFields } from '@chickadee/shared';
import { readSetting, store, writeSetting } from './settings';

/**
 * The Space record: this client's copy of every Space it knows, which IS the
 * `spaces` setting. There is no second copy to fall behind it, and one write
 * path, `patchSpace`.
 */

/** A change to one Space's record. A field set to `undefined` is removed. */
export type SpacePatch = Partial<Omit<SpaceInfo, 'id'>>;

export function readSpace(spaceId: string | null): SpaceInfo | undefined {
  return spaceId ? readSetting('spaces').find((s) => s.id === spaceId) : undefined;
}

/** Whether we own this Space, from the `ownerId` every member mirrors, so it holds for a Space we aren't connected to. */
export function ownsSpace(space: SpaceInfo | undefined): boolean {
  const userId = store.getUserId();
  return !!userId && space?.ownerId === userId;
}

/** The active Space and who we are in it, read now. */
export function readActiveSpace() {
  const space = readSpace(readSetting('activeSpaceId'));
  return { space, rooms: space?.rooms ?? [], userId: store.getUserId(), isOwner: ownsSpace(space) };
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

/**
 * Reads the store when called, never a render's copy, so patches made back to
 * back or across an await compose. Writes nothing when every field already
 * holds its value: each write sends every Space's banner to main to be
 * rewritten to disk, and a rejoin repeats what the record already holds.
 * Returns whether it wrote.
 */
export function patchSpace(spaceId: string, patch: SpacePatch): boolean {
  const spaces = readSetting('spaces');
  const current = spaces.find((s) => s.id === spaceId);
  if (!current || Object.entries(patch).every(([key, value]) => same(current[key as keyof SpacePatch], value))) return false;
  const next: SpaceInfo = { ...current, ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === undefined) Reflect.deleteProperty(next, key);
  writeSetting('spaces', spaces.map((s) => (s === current ? next : s)));
  return true;
}

export const spaceJoinFields = (spaceId: string): SpaceJoinFields => spaceJoinFieldsOf(readSpace(spaceId), readSetting('movedFromSpaces'));

/**
 * Restores Spaces from a settings backup: a union by id, the local record
 * winning, since it is fresher.
 */
export function importSpaces(imported: SpaceInfo[]): void {
  writeSetting('spaces', mergeImportedSpaces(readSetting('spaces'), imported));
}
