import { describe, it, expect } from 'vitest';
import { deriveWants, classifyPeerStreams, planRehome, stageWatcherNames } from './meshLogic';

describe('planRehome', () => {
  const link = (over: Partial<Parameters<typeof planRehome>[0][number]> = {}) => ({ id: 'old', userId: 'u', caps: ['rehome'], connected: true, ...over });
  const peer = (over: { id?: string; userId?: string; caps?: string[] } = {}) => ({ id: 'new', userId: 'u', caps: ['rehome'], ...over });

  it('keeps a connected rehome link whose peer reappears under a new id', () => {
    expect(planRehome([link()], [peer()])).toEqual({ keep: [['old', 'new']], carry: [] });
  });

  it('rebuilds a peer under the same id, one without the cap on either side, and one not connected', () => {
    expect(planRehome([link()], [peer({ id: 'old' })])).toEqual({ keep: [], carry: [] });
    expect(planRehome([link({ caps: [] })], [peer()])).toEqual({ keep: [], carry: [] });
    expect(planRehome([link()], [peer({ caps: [] })])).toEqual({ keep: [], carry: [] });
    expect(planRehome([link({ connected: false })], [peer()])).toEqual({ keep: [], carry: [] });
  });

  it('keeps a peer under its unchanged id only when its server marks drops and it carries them', () => {
    const stayed = peer({ id: 'old', caps: ['rehome', 'carry'] });
    expect(planRehome([link()], [stayed], true)).toEqual({ keep: [['old', 'old']], carry: [] });
    expect(planRehome([link()], [stayed])).toEqual({ keep: [], carry: [] });
    expect(planRehome([link()], [peer({ id: 'old' })], true)).toEqual({ keep: [], carry: [] });
    expect(planRehome([link({ connected: false })], [stayed], true)).toEqual({ keep: [], carry: [] });
  });

  it('carries a connected rehome link whose peer is absent', () => {
    expect(planRehome([link()], [])).toEqual({ keep: [], carry: ['old'] });
    expect(planRehome([link({ connected: false })], [])).toEqual({ keep: [], carry: [] });
  });
});

describe('deriveWants', () => {
  it('wants nothing when not subscribed to us', () => {
    expect(deriveWants(['someone-else'], true, 'me')).toEqual({ video: false, screenAudio: false });
    expect(deriveWants(undefined, true, 'me')).toEqual({ video: false, screenAudio: false });
    expect(deriveWants([], true, 'me')).toEqual({ video: false, screenAudio: false });
  });

  it('wants screen audio when subscribed, video only when also rendering', () => {
    expect(deriveWants(['me'], true, 'me')).toEqual({ video: true, screenAudio: true });
    expect(deriveWants(['me'], false, 'me')).toEqual({ video: false, screenAudio: true });
  });
});

describe('stageWatcherNames', () => {
  const peer = (displayName: string, videoSubscriptions: string[] | undefined, wantsVideo: boolean) => ({
    displayName,
    videoSubscriptions,
    wantsVideo,
  });

  it('counts only viewers who receive video', () => {
    const peers = [
      peer('viewer', ['me'], true),
      peer('docked', ['me'], false),
      peer('other', ['someone-else'], true),
      peer('none', undefined, true),
    ];
    expect(stageWatcherNames(peers, 'me')).toEqual(['viewer']);
  });
});

describe('classifyPeerStreams', () => {
  it('matches the announced screen id; the other is camera', () => {
    expect(classifyPeerStreams(['cam1', 'scr1'], 'scr1')).toEqual({
      cameraStreamId: 'cam1',
      screenStreamId: 'scr1',
    });
  });

  it('treats everything as camera when no screen id is announced', () => {
    expect(classifyPeerStreams(['cam1'], undefined)).toEqual({
      cameraStreamId: 'cam1',
      screenStreamId: null,
    });
  });

  it('handles a screen-only peer', () => {
    expect(classifyPeerStreams(['scr1'], 'scr1')).toEqual({
      cameraStreamId: null,
      screenStreamId: 'scr1',
    });
  });

  it('returns nulls for no streams', () => {
    expect(classifyPeerStreams([], 'scr1')).toEqual({ cameraStreamId: null, screenStreamId: null });
  });

  it('last non-screen id wins (matches the original loop assignment)', () => {
    expect(classifyPeerStreams(['cam1', 'scr1', 'cam2'], 'scr1')).toEqual({
      cameraStreamId: 'cam2',
      screenStreamId: 'scr1',
    });
  });
});
