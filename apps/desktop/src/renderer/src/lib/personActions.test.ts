import { describe, expect, it } from 'vitest';
import { personActions, type PersonActions, type PersonContext } from './personActions';

const base: PersonContext = {
  self: false,
  shown: true,
  roomId: 'r1',
  currentRoomId: 'r1',
  isOwner: false,
  isModerator: false,
  targetIsOwner: false,
  whisperable: true,
  browsable: false,
  linkable: true,
  acceptsFiles: true,
  sharing: true,
};

const none: PersonActions = {
  whisper: false,
  localMute: false,
  modMute: false,
  kickRoom: false,
  sendFile: false,
  browseFolder: false,
  trustSender: false,
  trustViewer: false,
  kickSpace: false,
  ban: false,
};

const actions = (over: Partial<PersonContext>): PersonActions => personActions({ ...base, ...over });

describe('personActions', () => {
  it('offers nothing for yourself', () => {
    expect(actions({ self: true, isOwner: true, browsable: true })).toEqual(none);
  });

  it('offers neither files nor a folder to someone we cannot link to', () => {
    const got = actions({ linkable: false, browsable: true });
    expect(got.sendFile).toBe(false);
    expect(got.browseFolder).toBe(false);
  });

  it('offers a plain member the personal items only', () => {
    expect(actions({})).toEqual({ ...none, whisper: true, localMute: true, sendFile: true, trustSender: true, trustViewer: true });
  });

  it('gates whisper, browse and the trust items on their inputs', () => {
    expect(actions({ whisperable: false }).whisper).toBe(false);
    expect(actions({ browsable: true }).browseFolder).toBe(true);
    expect(actions({ acceptsFiles: false }).trustSender).toBe(false);
    expect(actions({ sharing: false }).trustViewer).toBe(false);
  });

  it('offers an offline member only the local mute, the trust items and the ban', () => {
    const a = actions({ isOwner: true, shown: false, roomId: null, whisperable: false });
    expect(a).toEqual({ ...none, localMute: true, trustSender: true, trustViewer: true, ban: true });
  });

  it('offers nothing but a ban for an invisible member outside your room', () => {
    expect(actions({ isOwner: true, shown: false, roomId: 'r2' })).toMatchObject({ sendFile: false, kickSpace: false, kickRoom: false, ban: true });
    expect(actions({ isOwner: true, shown: false, roomId: null })).toMatchObject({ sendFile: false, kickSpace: false });
  });

  it('treats an invisible member in your room like anyone else', () => {
    expect(actions({ isOwner: true, shown: true })).toMatchObject({ sendFile: true, kickSpace: true, kickRoom: true });
  });

  it('lets the owner act on a member in their room', () => {
    expect(actions({ isOwner: true })).toMatchObject({ modMute: true, kickRoom: true, kickSpace: true, ban: true });
  });

  it('keeps the soundboard mute to the owner\'s own room, but allows the room kick elsewhere', () => {
    expect(actions({ isOwner: true, roomId: 'r2' })).toMatchObject({ modMute: false, kickRoom: true, kickSpace: true, ban: true });
  });

  it('treats a member in the lobby as in no room', () => {
    expect(actions({ isOwner: true, roomId: null })).toMatchObject({ modMute: false, kickRoom: false, kickSpace: true });
  });

  it('puts nobody in your room while you are in the lobby', () => {
    const a = actions({ isOwner: true, currentRoomId: null });
    expect(a.modMute).toBe(false);
    expect(a.kickRoom).toBe(true);
  });

  it('confines a moderator to their own room and to moderator-grade actions', () => {
    expect(actions({ isModerator: true })).toMatchObject({ modMute: true, kickRoom: true, kickSpace: false, ban: false });
    expect(actions({ isModerator: true, roomId: 'r2' })).toMatchObject({ modMute: false, kickRoom: false });
  });

  it('never lets a moderator act on the owner', () => {
    expect(actions({ isModerator: true, targetIsOwner: true })).toMatchObject({ modMute: false, kickRoom: false });
  });
});
