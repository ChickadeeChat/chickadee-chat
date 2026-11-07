/**
 * Shared between main (file storage/validation) and the renderer (cue->slot
 * mapping) so the literal id list can't drift between them.
 *
 * `join` and `leave` are deliberately separate slots: sharing one made a custom
 * file play identically in both directions, destroying the only thing that
 * distinguished an arrival from a departure.
 */
export const CUSTOM_SFX_SLOTS = [
  'join',
  'leave',
  'spaceJoin',
  'spaceLeave',
  'mute',
  'muteOther',
  'transmit',
  'chat',
  'mention',
  'deafen',
  'moderation',
  'spotlight',
  'screenShare',
  'transfer',
  'sharedFolder',
  'watch',
  'camera',
  'peerCamera',
  'connection',
] as const;

export type CustomSfxSlot = (typeof CUSTOM_SFX_SLOTS)[number];
