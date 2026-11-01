import { canModerate, type ModAction } from '@chickadee/shared';

export interface PersonContext {
  self: boolean;
  /** `appearsOnline` to us: a live entry, and not Invisible outside our room. */
  shown: boolean;
  /** The target's room while online; null in the lobby or offline. */
  roomId: string | null;
  currentRoomId: string | null;
  isOwner: boolean;
  isModerator: boolean;
  targetIsOwner: boolean;
  /** Chat and whispers on, and a reachable whisper key. */
  whisperable: boolean;
  /** Their shared folder is open to us over a direct link. */
  browsable: boolean;
  /** A live session of theirs may open a direct link to us (`linkVerdict`); files and folders travel over one. */
  linkable: boolean;
  /** `incomingFiles !== 'nobody'`. */
  acceptsFiles: boolean;
  /** `sharedFolderEnabled`. */
  sharing: boolean;
}

/** Who we can reach of them, as the USERS row reads it, so the menu and the row cannot disagree. */
export type PersonReach = Pick<PersonContext, 'whisperable' | 'browsable' | 'linkable'>;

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
  const inMyRoom = ctx.currentRoomId != null && ctx.roomId === ctx.currentRoomId;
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
    kickRoom: mod('kick-room') && ctx.shown && ctx.roomId != null,
    sendFile: !ctx.self && ctx.shown && ctx.linkable,
    browseFolder: !ctx.self && ctx.browsable,
    // Trust is a personal preference, never offered for yourself and only while it could matter.
    trustSender: !ctx.self && ctx.acceptsFiles,
    trustViewer: !ctx.self && ctx.sharing,
    kickSpace: mod('kick-space') && ctx.shown,
    ban: mod('ban'),
  };
}
