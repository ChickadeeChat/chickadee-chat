/**
 * The 12 customizable local-SFX slots (one per Settings → Sound Effects
 * toggle-group row). Shared between main (file storage/validation) and the
 * renderer (cue→slot mapping) so the literal id list can't drift between them.
 *
 * `join` and `leave` are deliberately separate slots (they were one `joinLeave`
 * slot until presence events got their own treatment): sharing one slot made a
 * custom file play identically in both directions, destroying the only thing
 * that distinguished an arrival from a departure. main/customSfx.ts renames a
 * legacy `joinLeave.mp3` onto the `join` slot on startup.
 */
export const CUSTOM_SFX_SLOTS = [
  'join',
  'leave',
  'mute',
  'muteOther',
  'transmit',
  'chat',
  'deafen',
  'moderation',
  'spotlight',
  'screenShare',
  'transfer',
  'connection',
] as const;

export type CustomSfxSlot = (typeof CUSTOM_SFX_SLOTS)[number];
