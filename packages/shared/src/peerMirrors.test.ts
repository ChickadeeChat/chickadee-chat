import { describe, it, expect } from 'vitest';
import { MAX_SINK_SUBSCRIPTIONS } from './capacity';
import { PEER_MIRRORS, isPeerMirror, type PeerMirrorType } from './peerMirrors';
import { MAX_VOICE_PREF_LEN } from './sanitize';

/** The table is consumed through casts on both sides, so exercise it untyped the same way. */
function wire(type: PeerMirrorType, msg: Record<string, unknown>): Record<string, unknown> {
  return (PEER_MIRRORS[type].wire as (m: unknown) => Record<string, unknown>)(msg);
}

function patch(type: PeerMirrorType, payload: Record<string, unknown>): Record<string, unknown> {
  return (PEER_MIRRORS[type].patch as (p: unknown) => Record<string, unknown>)(payload);
}

const ALL_TYPES = Object.keys(PEER_MIRRORS) as PeerMirrorType[];

describe('PEER_MIRRORS', () => {
  it('every entry declares a scope, a wire shaper and a patch', () => {
    expect(ALL_TYPES).toHaveLength(11);
    for (const type of ALL_TYPES) {
      const spec = PEER_MIRRORS[type];
      expect(['room', 'space-full', 'space-delta']).toContain(spec.scope);
      expect(typeof spec.wire).toBe('function');
      expect(typeof spec.patch).toBe('function');
    }
  });

  it('wire drops properties the message did not declare', () => {
    // The relay fans this out room- or space-wide, so anything a client smuggles
    // onto the parsed object must not survive into the broadcast.
    const smuggled = { evil: 'x'.repeat(5000), __proto__: { polluted: true } };
    for (const type of ALL_TYPES) {
      const out = wire(type, { ...smuggled, muted: true, speaking: true, on: true, streamId: 's', deafened: true, status: 'online', customStatus: null, avatarDataUrl: null, voicePreference: 'uk-female', accentColor: '#ff6700', clips: [], wantsVideo: true, subscriptions: [] });
      expect(Object.keys(out)).not.toContain('evil');
      expect(Object.keys(out)).not.toContain('polluted');
    }
  });

  it('isPeerMirror accepts every table entry and rejects a non-mirror', () => {
    for (const type of ALL_TYPES) expect(isPeerMirror({ type })).toBe(true);
    expect(isPeerMirror({ type: 'chat' })).toBe(false);
    expect(isPeerMirror({ type: 'offer' })).toBe(false);
    expect(isPeerMirror({ type: 'space-peer-status' })).toBe(false);
  });

  it('clamps a voice preference past the length cap', () => {
    const out = wire('voice-state', { voicePreference: 'v'.repeat(MAX_VOICE_PREF_LEN + 50) });
    expect((out.voicePreference as string).length).toBe(MAX_VOICE_PREF_LEN);
  });

  it('coerces non-boolean flags rather than relaying them', () => {
    expect(wire('mic-state', { muted: 'yes' }).muted).toBe(true);
    expect(wire('cam-state', { on: 0 }).on).toBe(false);
  });

  it('caps sink subscriptions and drops non-string entries', () => {
    const subs = [...Array(MAX_SINK_SUBSCRIPTIONS + 10).keys()].map(String);
    const out = wire('sink-state', { wantsVideo: true, subscriptions: [...subs, 42, null, ''] });
    expect((out.subscriptions as string[]).length).toBe(MAX_SINK_SUBSCRIPTIONS);
    expect((out.subscriptions as string[]).every((s) => typeof s === 'string' && s.length > 0)).toBe(true);
  });

  it('survives a subscriptions field that is not an array', () => {
    expect(wire('sink-state', { wantsVideo: true, subscriptions: 'not-an-array' }).subscriptions).toEqual([]);
  });

  it('patch renames the four fields whose wire and Peer names differ', () => {
    expect(patch('cam-state', { on: true })).toEqual({ cameraOn: true });
    expect(patch('screen-state', { streamId: 'abc' })).toEqual({ screenStreamId: 'abc' });
    expect(patch('soundboard-manifest-state', { clips: [] })).toEqual({ soundboardClips: [] });
    expect(patch('sink-state', { wantsVideo: false, subscriptions: ['u1'] })).toEqual({
      wantsVideo: false,
      videoSubscriptions: ['u1'],
    });
  });

  it('status fans out as a delta, avatar and accent as a full presence update', () => {
    expect(PEER_MIRRORS['status-state'].scope).toBe('space-delta');
    expect(PEER_MIRRORS['avatar-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['accent-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['soundboard-manifest-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['mic-state'].scope).toBe('room');
  });
});
