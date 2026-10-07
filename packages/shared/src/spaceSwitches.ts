import type { ModAction } from './moderation';
import type { SpaceInfo } from './settings';

/**
 * Each Space switch, named by the Space record field that saves it, and the
 * action that may set it. Off by default; on restricts the Space. The name is
 * the same on the wire, in the record and in the server's map.
 */
export const SPACE_SWITCHES = {
  locked: 'lock-space',
  sharedFoldersOff: 'shared-folders',
  spaceChatOff: 'space-chat',
} as const satisfies Record<string, ModAction>;

export type SpaceSwitch = keyof typeof SPACE_SWITCHES;
/** Only the switches a side holds a record of; an absent one means "no record", not off. */
export type SpaceSwitches = Partial<Record<SpaceSwitch, boolean>>;

export const SPACE_SWITCH_NAMES = Object.keys(SPACE_SWITCHES) as SpaceSwitch[];

// Every switch must be an optional boolean field of the Space record it is saved on.
true satisfies Pick<SpaceInfo, SpaceSwitch> extends SpaceSwitches ? true : never;
