import { describe, expect, it } from 'vitest';
import {
  POST_ROOM_CHANGE_SUPPRESS_MS,
  ROSTER_SETTLE_MS,
  decideLocalRoomCue,
  decideLocalSpaceCue,
  decideMuteCue,
  decidePeerCameraCue,
  decideScreenShareCue,
  decideSpotlightCue,
  decideTransmitCue,
  decideHealthCue,
} from './sfxTriggers';

describe('decideHealthCue', () => {
  it('warns on a recovery attempt, says lost for a dead or unreachable pair, and restored on ok', () => {
    expect(decideHealthCue('recovering')).toBe('connection-warn');
    expect(decideHealthCue('failed')).toBe('connection-lost');
    expect(decideHealthCue('unreachable')).toBe('connection-lost');
    expect(decideHealthCue('ok')).toBe('connection-restored');
  });
});

const base = {
  roomId: 'general' as string | null,
  prevRoomId: 'general' as string | null,
};

describe('decideLocalRoomCue', () => {
  it('plays join when entering a room and stamps the room change', () => {
    const d = decideLocalRoomCue({ ...base, prevRoomId: null });
    expect(d).toEqual({ cue: 'join', roomChanged: true });
  });

  it('plays leave when exiting to no room', () => {
    const d = decideLocalRoomCue({ ...base, roomId: null, prevRoomId: 'general' });
    expect(d.cue).toBe('leave');
    expect(d.roomChanged).toBe(true);
  });

  it('a room switch counts as a join into the new room', () => {
    expect(decideLocalRoomCue({ ...base, roomId: 'lounge' }).cue).toBe('join');
  });

  it('suppresses leave cue when suppressRoomLeave is true', () => {
    const d = decideLocalRoomCue({ ...base, roomId: null, prevRoomId: 'general', suppressRoomLeave: true });
    expect(d).toEqual({ cue: null, roomChanged: true });
  });

  it('stays silent when the room did not change', () => {
    expect(decideLocalRoomCue(base)).toEqual({ cue: null, roomChanged: false });
  });
});

describe('decideLocalSpaceCue', () => {
  it('is silent on cold app launch when restoring saved Space', () => {
    expect(decideLocalSpaceCue({ spaceId: 's1', prevSpaceId: null, initialized: false })).toEqual({
      cue: null,
      spaceChanged: false,
    });
  });

  it('plays space-join when joining a Space from none', () => {
    expect(decideLocalSpaceCue({ spaceId: 's1', prevSpaceId: null, initialized: true })).toEqual({
      cue: 'space-join',
      spaceChanged: true,
    });
  });

  it('plays space-join when switching directly from one Space to another', () => {
    expect(decideLocalSpaceCue({ spaceId: 's2', prevSpaceId: 's1', initialized: true })).toEqual({
      cue: 'space-join',
      spaceChanged: true,
    });
  });

  it('plays space-leave when leaving a Space to no Space', () => {
    expect(decideLocalSpaceCue({ spaceId: null, prevSpaceId: 's1', initialized: true })).toEqual({
      cue: 'space-leave',
      spaceChanged: true,
    });
  });

  it('stays silent when the Space did not change', () => {
    expect(decideLocalSpaceCue({ spaceId: 's1', prevSpaceId: 's1', initialized: true })).toEqual({
      cue: null,
      spaceChanged: false,
    });
  });
});

const muteCtx = {
  inputMode: 'voice' as const,
  msSinceRoomChange: POST_ROOM_CHANGE_SUPPRESS_MS + 1,
};

describe('decideMuteCue', () => {
  it('maps the intent edge to mute/unmute', () => {
    expect(decideMuteCue(false, muteCtx)).toBe('mute');
    expect(decideMuteCue(true, muteCtx)).toBe('unmute');
  });

  it('is silent in PTT mode and right after a room change', () => {
    expect(decideMuteCue(false, { ...muteCtx, inputMode: 'ptt' })).toBeNull();
    expect(decideMuteCue(false, { ...muteCtx, msSinceRoomChange: 500 })).toBeNull();
  });
});

const txCtx = {
  inRoom: true,
  inputMode: 'voice' as const,
  micButtonOn: true,
  msSinceRoomChange: POST_ROOM_CHANGE_SUPPRESS_MS + 1,
};

describe('decideTransmitCue', () => {
  it('maps the gate edge to open/close', () => {
    expect(decideTransmitCue(true, txCtx)).toBe('transmit-open');
    expect(decideTransmitCue(false, txCtx)).toBe('transmit-close');
  });

  it('suppresses gate-close cues caused by a manual mute in voice mode', () => {
    expect(decideTransmitCue(false, { ...txCtx, micButtonOn: false })).toBeNull();
  });

  it('plays in PTT mode regardless of the mute intent', () => {
    expect(decideTransmitCue(true, { ...txCtx, inputMode: 'ptt', micButtonOn: false })).toBe('transmit-open');
  });

  it('is silent out of room, or right after a room change', () => {
    expect(decideTransmitCue(true, { ...txCtx, inRoom: false })).toBeNull();
    expect(decideTransmitCue(true, { ...txCtx, msSinceRoomChange: 100 })).toBeNull();
  });
});

const screenBase = {
  inRoom: true,
  sharingIds: '',
  prevSharingIds: '',
  now: 100_000,
  lastRoomChangeAt: 0,
};

describe('decideScreenShareCue', () => {
  it('plays start/stop on a count change', () => {
    expect(decideScreenShareCue({ ...screenBase, sharingIds: 'p1', prevSharingIds: '' })).toBe('screen-share-start');
    expect(decideScreenShareCue({ ...screenBase, sharingIds: '', prevSharingIds: 'p1' })).toBe('screen-share-stop');
  });

  it('is silent when the count is unchanged (a swap)', () => {
    expect(decideScreenShareCue({ ...screenBase, sharingIds: 'p2', prevSharingIds: 'p1' })).toBeNull();
  });

  it('is silent out of room, or inside the roster-settle window', () => {
    expect(decideScreenShareCue({ ...screenBase, sharingIds: 'p1', inRoom: false })).toBeNull();
    expect(
      decideScreenShareCue({ ...screenBase, sharingIds: 'p1', lastRoomChangeAt: screenBase.now - ROSTER_SETTLE_MS + 50 }),
    ).toBeNull();
  });
});

const spotlightBase = {
  prevHolderId: null as string | null,
  prevKind: null as 'screen' | 'camera' | null,
  holderId: null as string | null,
  kind: null as 'screen' | 'camera' | null,
  inRoom: true,
  now: 100_000,
  lastRoomChangeAt: 0,
};

describe('decideSpotlightCue', () => {
  it('plays a claim cue when a peer camera-spotlights', () => {
    expect(decideSpotlightCue({ ...spotlightBase, holderId: 'p1', kind: 'camera' })).toBe('spotlight-claim');
  });

  it('plays a lose cue when the camera holder releases or is taken over', () => {
    const held = { ...spotlightBase, prevHolderId: 'p1', prevKind: 'camera' as const };
    expect(decideSpotlightCue({ ...held, holderId: null, kind: null })).toBe('spotlight-lose');
    expect(decideSpotlightCue({ ...held, holderId: 'p2', kind: 'camera' })).toBe('spotlight-claim');
  });

  it('is silent for screen-kind changes (screen-share cue covers those)', () => {
    expect(decideSpotlightCue({ ...spotlightBase, holderId: 'p1', kind: 'screen' })).toBeNull();
    const held = { ...spotlightBase, prevHolderId: 'p1', prevKind: 'screen' as const };
    expect(decideSpotlightCue({ ...held, holderId: null, kind: null })).toBeNull();
  });

  it('is silent out of room, or inside the roster-settle window', () => {
    const held = { ...spotlightBase, prevHolderId: 'p1', prevKind: 'camera' as const };
    expect(decideSpotlightCue({ ...held, inRoom: false })).toBeNull();
    const settling = { lastRoomChangeAt: spotlightBase.now - ROSTER_SETTLE_MS + 50 };
    expect(decideSpotlightCue({ ...held, ...settling })).toBeNull();
    expect(decideSpotlightCue({ ...spotlightBase, ...settling, holderId: 'p1', kind: 'camera' })).toBeNull();
  });

  it('is silent when unchanged', () => {
    const held = { ...spotlightBase, prevHolderId: 'p1', prevKind: 'camera' as const, holderId: 'p1', kind: 'camera' as const };
    expect(decideSpotlightCue(held)).toBeNull();
  });
});

const cameraBase = {
  inRoom: true,
  cameras: 'p1+,p2-',
  prevCameras: 'p1-,p2-',
  cameraHolderId: null as string | null,
  formerCameraHolderId: null as string | null,
  stageChangedAt: 0,
  now: 100_000,
  lastRoomChangeAt: 0,
};

describe('decidePeerCameraCue', () => {
  it('plays on and off for a peer who stays in the room', () => {
    expect(decidePeerCameraCue(cameraBase)).toBe('peer-camera-on');
    expect(decidePeerCameraCue({ ...cameraBase, cameras: 'p1-,p2-', prevCameras: 'p1+,p2-' })).toBe('peer-camera-off');
  });

  it('is silent for an arrival or departure with the camera on', () => {
    expect(decidePeerCameraCue({ ...cameraBase, cameras: 'p1-,p2-,p3+', prevCameras: 'p1-,p2-' })).toBeNull();
    expect(decidePeerCameraCue({ ...cameraBase, cameras: 'p1-', prevCameras: 'p1-,p2+' })).toBeNull();
  });

  it('is silent when no camera flipped', () => {
    expect(decidePeerCameraCue({ ...cameraBase, prevCameras: cameraBase.cameras })).toBeNull();
  });

  it('is silent out of room, or inside the roster-settle window', () => {
    expect(decidePeerCameraCue({ ...cameraBase, inRoom: false })).toBeNull();
    expect(decidePeerCameraCue({ ...cameraBase, lastRoomChangeAt: cameraBase.now - ROSTER_SETTLE_MS + 50 })).toBeNull();
  });

  it('leaves the camera stage holder to the spotlight cue, and its former holder for the settle window', () => {
    const off = { ...cameraBase, cameras: 'p1-,p2-', prevCameras: 'p1+,p2-' };
    expect(decidePeerCameraCue({ ...off, cameraHolderId: 'p1' })).toBeNull();
    expect(decidePeerCameraCue({ ...off, formerCameraHolderId: 'p1', stageChangedAt: off.now - 200 })).toBeNull();
    expect(decidePeerCameraCue({ ...off, formerCameraHolderId: 'p1', stageChangedAt: off.now - ROSTER_SETTLE_MS - 1 })).toBe('peer-camera-off');
  });
});
