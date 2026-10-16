import { canModerate, type ModAction } from '@chickadee/shared';

export interface PersonContext {
  self: boolean;
  /** A presence entry exists with `leftAt === undefined`. */
  online: boolean;
  /** The target's status is 'invisible'. */
  invisible: boolean;
  /** The target's room; null in the lobby or offline. */
  roomId: string | null;
  currentRoomId: string | null;
  isOwner: boolean;
  isModerator: boolean;
  targetIsOwner: boolean;
  /** `chatEnabled` and a reachable whisper key. */
  whisperable: boolean;
  browsable: boolean;
  /** `incomingFiles !== 'nobody'`. */
  acceptsFiles: boolean;
  /** `sharedFolderEnabled`. */
  sharing: boolean;
}

export interface PersonActions {
  whisper: boolean;
  localMute: boolean;
  modMute: boolean;
  kickRoom: boolean;
  sendFile: boolean;
  browseFolder: boolean;
  trustSender: boolean;
  trustViewer: boolean;
  kickSpace: boolean;
  ban: boolean;
}

/** What the user menu offers for one person: the shared `canModerate` matrix plus what the server would still refuse. */
export function personActions(ctx: PersonContext): PersonActions {
  const inMyRoom = ctx.online && ctx.currentRoomId != null && ctx.roomId === ctx.currentRoomId;
  // The `appearsOnline` rule: an invisible member shows to their own room only.
  const hidden = ctx.invisible && !inMyRoom;
  const mod = (action: ModAction): boolean =>
    canModerate(action, {
      isOwner: ctx.isOwner,
      isModerator: ctx.isModerator,
      inActorRoom: inMyRoom,
      targetIsOwner: ctx.targetIsOwner,
      targetIsSelf: ctx.self,
    });
  return {
    whisper: !ctx.self && ctx.whisperable,
    // Not moderation: anyone may silence anyone else for themselves.
    localMute: !ctx.self,
    // Our own room only, even for the owner: mute state reaches us for our room alone.
    modMute: mod('mute-soundboard') && inMyRoom,
    // The server refuses a kick of someone offline or in no room.
    kickRoom: mod('kick-room') && ctx.online && ctx.roomId != null && !hidden,
    sendFile: !ctx.self && ctx.online && !hidden,
    browseFolder: !ctx.self && ctx.browsable,
    // Trust is a personal preference, never offered for yourself and only while it could matter.
    trustSender: !ctx.self && ctx.acceptsFiles,
    trustViewer: !ctx.self && ctx.sharing,
    kickSpace: mod('kick-space') && ctx.online && !hidden,
    ban: mod('ban'),
  };
}
