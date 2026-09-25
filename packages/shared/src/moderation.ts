import type { Room } from './protocol';

export type ModAction =
  | 'kick-room'
  | 'kick-space'
  | 'ban'
  | 'unban'
  | 'lock-room'
  | 'lock-space'
  | 'transfer'
  | 'set-fallbacks'
  | 'shared-folders'
  | 'mute-soundboard';

const OWNER_ONLY_ACTIONS: ReadonlySet<ModAction> = new Set([
  'kick-space',
  'ban',
  'unban',
  'lock-space',
  'transfer',
  // Owner-only because this list decides which servers every member's client
  // connects to when the primary is unreachable.
  'set-fallbacks',
  'shared-folders',
]);
/** Aimed at a specific user, vs. a room/space toggle. */
const TARGETED_ACTIONS: ReadonlySet<ModAction> = new Set(['kick-room', 'kick-space', 'ban', 'mute-soundboard']);

/**
 * The single authority matrix every moderation handler opens with, and the one
 * the client's menus ask before offering a command. Owner: everything, but
 * never against themselves. Moderator: kick-room, lock-room and
 * mute-soundboard, confined to their own room, never against the owner or
 * themselves. `unban`/`transfer`/locks are untargeted; handlers enforce operand
 * validity separately.
 */
export function canModerate(
  action: ModAction,
  ctx: {
    isOwner: boolean;
    isModerator: boolean;
    /** The target is in the actor's room; for a lock, the room it names is the actor's. */
    inActorRoom: boolean;
    targetIsOwner: boolean;
    targetIsSelf: boolean;
  },
): boolean {
  if (!ctx.isOwner && !ctx.isModerator) return false;
  if (OWNER_ONLY_ACTIONS.has(action) && !ctx.isOwner) return false;
  if (TARGETED_ACTIONS.has(action) && ctx.targetIsSelf) return false;
  // Moderator-grade: room-confined, and the owner is untouchable.
  return ctx.isOwner || (ctx.inActorRoom && !ctx.targetIsOwner);
}

/** The owner manages every room; a member only rooms they created, so an unstamped room is the owner's alone. */
export function canManageRoom(room: Room, actor: { isOwner: boolean; userId: string }): boolean {
  return actor.isOwner || (!!actor.userId && room.createdBy === actor.userId);
}
