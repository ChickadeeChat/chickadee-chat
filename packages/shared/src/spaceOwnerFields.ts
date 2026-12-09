import type { NonMirrorMessage } from './peerMirrors';
import type { ClientMessage, ServerMessage } from './protocol';
import { SEALED_BANNER_MAX_LEN, SEALED_NOTE_MAX_LEN, SEALED_TEXT_MAX_LEN, sanitizeSealedBox, wireCap } from './sanitize';
import type { SpaceInfo, SpaceOwnerField } from './settings';

/** How a server holding no record of the Space gets the field back: on any member's `join`, or only on the owner's `seed-moderation`. */
export type OwnerFieldRestore = 'join' | 'owner-seed';

interface OwnerFieldRow {
  readonly key: 'spaceNameBox' | 'bannerBox' | 'uiAccentBox' | 'noteBox';
  readonly restore: OwnerFieldRestore;
  /** False: a null box is never sent, kept or welcomed, so a blank cannot overwrite a name someone holds. */
  readonly clearable: boolean;
  readonly parse: (value: unknown) => string | null;
  readonly setType: NonMirrorMessage['type'];
  readonly stateType: ServerMessage['type'];
  /** The client's message for a box; null when there is nothing to send. */
  readonly set: (spaceId: string, box: string | null) => NonMirrorMessage | null;
  /** The server's confirmation of a box; null when it is not one to announce. */
  readonly state: (spaceId: string, box: string | null, by: string) => ServerMessage | null;
}

/** One row per owner field, in `SpaceOwnerField` order: the one place its wire key, caps, messages and restore path are described. */
export const SPACE_OWNER_FIELDS = {
  name: {
    key: 'spaceNameBox',
    restore: 'owner-seed',
    clearable: false,
    parse: (v) => sanitizeSealedBox(v, wireCap(SEALED_TEXT_MAX_LEN)),
    setType: 'rename-space',
    stateType: 'space-renamed',
    set: (spaceId, box) => (box ? { type: 'rename-space', spaceId, box } : null),
    state: (spaceId, box) => (box ? { type: 'space-renamed', spaceId, box } : null),
  },
  bannerDataUrl: {
    key: 'bannerBox',
    restore: 'join',
    clearable: true,
    parse: (v) => sanitizeSealedBox(v, SEALED_BANNER_MAX_LEN),
    setType: 'set-banner',
    stateType: 'banner-state',
    set: (_spaceId, box) => ({ type: 'set-banner', box }),
    state: (spaceId, box, by) => ({ type: 'banner-state', spaceId, box, updatedBy: by }),
  },
  uiAccentColor: {
    key: 'uiAccentBox',
    restore: 'join',
    clearable: true,
    parse: (v) => sanitizeSealedBox(v, wireCap(SEALED_TEXT_MAX_LEN)),
    setType: 'set-space-ui-accent',
    stateType: 'space-ui-accent-state',
    set: (_spaceId, box) => ({ type: 'set-space-ui-accent', box }),
    state: (spaceId, box, by) => ({ type: 'space-ui-accent-state', spaceId, box, updatedBy: by }),
  },
  note: {
    key: 'noteBox',
    restore: 'owner-seed',
    clearable: true,
    parse: (v) => sanitizeSealedBox(v, wireCap(SEALED_NOTE_MAX_LEN)),
    setType: 'set-space-note',
    stateType: 'space-note-state',
    set: (_spaceId, box) => ({ type: 'set-space-note', box }),
    state: (spaceId, box, by) => ({ type: 'space-note-state', spaceId, box, updatedBy: by }),
  },
} as const satisfies Record<SpaceOwnerField, OwnerFieldRow>;

type Rows = typeof SPACE_OWNER_FIELDS;

export const OWNER_FIELDS = Object.keys(SPACE_OWNER_FIELDS) as SpaceOwnerField[];

/** The wire keys of the fields restored the given way. */
export type OwnerFieldKey<R extends OwnerFieldRestore = OwnerFieldRestore> = {
  [F in SpaceOwnerField]: Rows[F]['restore'] extends R ? Rows[F]['key'] : never;
}[SpaceOwnerField];

/** The record's boxes restored the given way, by wire key, each only when held. */
export function ownerBoxesFor<R extends OwnerFieldRestore>(boxes: SpaceInfo['boxes'], restore: R): { [K in OwnerFieldKey<R>]?: string } {
  const out: Record<string, string> = {};
  for (const field of OWNER_FIELDS) {
    const row = SPACE_OWNER_FIELDS[field];
    const box = boxes?.[field];
    if (row.restore === restore && box) out[row.key] = box;
  }
  return out as { [K in OwnerFieldKey<R>]?: string };
}

/** The owner field a state message confirms, with its box. */
export function ownerStateOf(msg: ServerMessage): { field: SpaceOwnerField; spaceId: string; box: string | null } | null {
  const field = OWNER_FIELDS.find((f) => SPACE_OWNER_FIELDS[f].stateType === msg.type);
  return field && 'spaceId' in msg && 'box' in msg ? { field, spaceId: msg.spaceId, box: msg.box } : null;
}

/** The owner field a set message writes, with its box. */
export function ownerSetOf(msg: ClientMessage): { field: SpaceOwnerField; box: string | null } | null {
  const field = OWNER_FIELDS.find((f) => SPACE_OWNER_FIELDS[f].setType === msg.type);
  return field && 'box' in msg ? { field, box: msg.box } : null;
}
