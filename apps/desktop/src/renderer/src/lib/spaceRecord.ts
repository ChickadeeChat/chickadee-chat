import { isSpaceKey, mergeImportedSpaces, type ClientMessage, type SpaceInfo } from '@chickadee/shared';
import { newSpaceKey } from './chatCrypto';
import { readSetting, writeSetting } from './settings';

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

/** An invite code is `<spaceId>#<spaceKey>`; a bare id (an older code) has no key. */
export function parseInviteCode(code: string): { spaceId: string; spaceKey?: string } {
  const trimmed = code.trim();
  const at = trimmed.indexOf('#');
  if (at < 0) return { spaceId: trimmed };
  const spaceKey = trimmed.slice(at + 1);
  return { spaceId: trimmed.slice(0, at), ...(isSpaceKey(spaceKey) ? { spaceKey } : {}) };
}

/** The key a code pasted into a joined Space's locked chat carries, or why it carries none. */
export function spaceKeyFromCode(code: string, spaceId: string): { spaceKey: string } | { error: string } {
  const parsed = parseInviteCode(code);
  if (parsed.spaceId !== spaceId) return { error: 'That code is for a different Space' };
  if (!parsed.spaceKey) return { error: 'That code has no key. Ask the Space owner for the full code' };
  return { spaceKey: parsed.spaceKey };
}

/**
 * What Copy Code puts on the clipboard. The owner mints the key of a Space that
 * has none here, since only they can start a code members can decrypt with; a
 * member without one copies the bare id rather than invent a key nobody else holds.
 */
export function inviteCode(space: SpaceInfo, userId: string): string {
  let key = space.spaceKey;
  if (!key && userId && space.ownerId === userId) {
    key = newSpaceKey();
    patchSpace(space.id, { spaceKey: key });
  }
  return key ? `${space.id}#${key}` : space.id;
}

/** The Space fields a join carries; a server holding no record of the Space seeds itself from them. */
export type SpaceJoinFields = Pick<Extract<ClientMessage, { type: 'join' }>, 'rooms' | 'ownerId' | 'bannerDataUrl' | 'uiAccentColor'>;

export function spaceJoinFields(spaceId: string): SpaceJoinFields {
  const space = readSpace(spaceId);
  return {
    rooms: space?.rooms ?? [],
    ownerId: space?.ownerId ?? null,
    bannerDataUrl: space?.bannerDataUrl ?? null,
    uiAccentColor: space?.uiAccentColor ?? null,
  };
}

/**
 * Restores Spaces from a settings backup: a union by id, the local record
 * winning, since it is fresher and holds this machine's identityToken.
 */
export function importSpaces(imported: SpaceInfo[]): void {
  writeSetting('spaces', mergeImportedSpaces(readSetting('spaces'), imported));
}

/**
 * This Space's identity token: the one it had if it was removed and added back,
 * otherwise minted and persisted on first use. Synchronous because the join
 * effect puts it on the wire in the same tick; a join sent before the token
 * landed would bind the userId to an empty one.
 */
export function ensureSpaceIdentityToken(spaceId: string): string {
  const held = readSpace(spaceId)?.identityToken;
  if (held) return held;
  const { [spaceId]: removed, ...stillRemoved } = readSetting('removedSpaceIdentityTokens');
  const token = removed ?? crypto.randomUUID();
  patchSpace(spaceId, { identityToken: token });
  // Only once the record holds it, so a crash in between can't lose the token.
  if (removed) writeSetting('removedSpaceIdentityTokens', stillRemoved);
  return token;
}
