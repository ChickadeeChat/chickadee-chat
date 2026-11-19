import type { SpaceInfo } from './settings';

/**
 * Each Space switch, named by the Space record field that saves it; only the owner sets one, in the ledger. Off by
 * default; on restricts the Space. The name is the same on the wire, in the record and in the server's map, and this
 * order is the one the ledger signs.
 */
export const SPACE_SWITCH_NAMES = ['locked', 'sharedFoldersOff', 'spaceChatOff'] as const;

export type SpaceSwitch = (typeof SPACE_SWITCH_NAMES)[number];
/** Only the switches a side holds a record of; an absent one means "no record", not off. */
export type SpaceSwitches = Partial<Record<SpaceSwitch, boolean>>;

/** Known switches with a boolean value only; anything else is no record, never off. */
export function sanitizeSpaceSwitches(value: unknown): SpaceSwitches {
  const m = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(SPACE_SWITCH_NAMES.filter((name) => typeof m[name] === 'boolean').map((name) => [name, m[name]]));
}

// Every switch must be an optional boolean field of the Space record it is saved on.
true satisfies Pick<SpaceInfo, SpaceSwitch> extends SpaceSwitches ? true : never;
