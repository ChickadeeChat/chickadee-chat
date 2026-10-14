import { describe, it, expect } from 'vitest';
import { ownStageKind, stageView, type StageKind } from './stage';

const peers = [{ id: 'p1', userId: 'u1' }];
const base = {
  spotlightHolderId: 'p1' as string | null,
  spotlightKind: 'screen' as StageKind | null,
  selfId: 'me',
  peers,
  subscribedUserIds: ['u1'] as string[],
  local: { screen: false, camera: false },
  holderMedia: { screen: false, cameraVideo: false },
};

describe('stageView', () => {
  it('is the grid with no holder or no kind', () => {
    expect(stageView({ ...base, spotlightHolderId: null })).toBeNull();
    expect(stageView({ ...base, spotlightKind: null })).toBeNull();
  });

  it.each(['screen', 'camera'] as const)('shows our own %s stream when we hold it', (kind) => {
    const view = stageView({
      ...base,
      spotlightHolderId: 'me',
      spotlightKind: kind,
      local: { screen: true, camera: true },
    });
    expect(view).toEqual({ self: true, peerId: null, userId: null, kind, show: 'stream' });
  });

  it.each(['screen', 'camera'] as const)('drops to the grid when we hold the %s stage without its stream', (kind) => {
    expect(stageView({ ...base, spotlightHolderId: 'me', spotlightKind: kind })).toBeNull();
  });

  it('only looks at the stream of the held kind', () => {
    expect(
      stageView({ ...base, spotlightHolderId: 'me', spotlightKind: 'screen', local: { screen: false, camera: true } }),
    ).toBeNull();
    expect(
      stageView({ ...base, spotlightHolderId: 'me', spotlightKind: 'camera', local: { screen: true, camera: false } }),
    ).toBeNull();
  });

  it.each(['screen', 'camera'] as const)('offers Watch for an unsubscribed peer %s, whatever media exists', (kind) => {
    const view = stageView({
      ...base,
      spotlightKind: kind,
      subscribedUserIds: [],
      holderMedia: { screen: true, cameraVideo: true },
    });
    expect(view).toEqual({ self: false, peerId: 'p1', userId: 'u1', kind, show: 'watch' });
  });

  it('streams a subscribed peer screen once it has arrived, waits before', () => {
    expect(stageView({ ...base, holderMedia: { screen: true, cameraVideo: false } })?.show).toBe('stream');
    expect(stageView({ ...base, holderMedia: { screen: false, cameraVideo: true } })?.show).toBe('waiting');
  });

  it('streams a subscribed peer camera once its video has arrived, waits before', () => {
    const camera = { ...base, spotlightKind: 'camera' as const };
    expect(stageView({ ...camera, holderMedia: { screen: false, cameraVideo: true } })?.show).toBe('stream');
    expect(stageView({ ...camera, holderMedia: { screen: true, cameraVideo: false } })?.show).toBe('waiting');
  });

  it('is the grid when the holder is not in the room', () => {
    expect(stageView({ ...base, spotlightHolderId: 'gone' })).toBeNull();
    expect(stageView({ ...base, peers: [] })).toBeNull();
  });

  it('does not take us for the holder while our id is unknown', () => {
    expect(stageView({ ...base, selfId: null })?.self).toBe(false);
  });
});

describe('ownStageKind', () => {
  it('is the spotlight kind only when we hold it', () => {
    expect(ownStageKind('me', 'camera', 'me')).toBe('camera');
    expect(ownStageKind('me', null, 'me')).toBeNull();
    expect(ownStageKind('p1', 'screen', 'me')).toBeNull();
    expect(ownStageKind(null, 'screen', null)).toBeNull();
  });
});
