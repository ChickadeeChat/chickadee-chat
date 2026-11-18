import { describe, it, expect } from 'vitest';
import { MAX_SINK_SUBSCRIPTIONS } from './capacity';
import { PEER_MIRRORS, isPeerMirror, isSpaceDelta, spaceDelta, type PeerMirrorType } from './peerMirrors';
import type { SpaceDeltaType } from './protocol';
import { SEALED_AVATAR_MAX_LEN, SEALED_TEXT_MAX_LEN, wireCap } from './sanitize';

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
    expect(ALL_TYPES).toHaveLength(15);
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
      const out = wire(type, { ...smuggled, muted: true, speaking: true, on: true, streamId: 's', deafened: true, box: '', avatarDataUrl: null, voicePreference: 'female', accentColor: '#ff6700', clips: [], shared: true, off: true, wantsVideo: true, subscriptions: [] });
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

  it('isPeerMirror rejects a type named after an inherited Object key', () => {
    for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(isPeerMirror({ type }), type).toBe(false);
    }
  });

  it('relays a sealed box past its cap as none', () => {
    expect(wire('voice-state', { box: 'v'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4) }).box).toBe('');
    expect(wire('avatar-state', { box: 'v'.repeat(SEALED_AVATAR_MAX_LEN + 4) }).box).toBe('');
  });

  it('coerces non-boolean flags rather than relaying them', () => {
    expect(wire('mic-state', { muted: 'yes' }).muted).toBe(true);
    expect(wire('cam-state', { on: 0 }).on).toBe(false);
    expect(wire('shared-folder-state', { shared: 'yes' }).shared).toBe(true);
    expect(wire('whisper-state', { off: 1 }).off).toBe(true);
    const key = `${'A'.repeat(43)}=.${'B'.repeat(43)}=.${'s'.repeat(86)}`;
    expect(wire('whisper-state', { off: false, key }).key).toBe(key);
    expect(wire('whisper-state', { off: false, key: 'junk' }).key).toBe('');
    expect(wire('whisper-state', { off: false }).key).toBe('');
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

  it('patch renames the fields whose wire and Peer names differ', () => {
    expect(patch('cam-state', { on: true })).toEqual({ cameraOn: true });
    expect(patch('screen-state', { streamId: 'abc' })).toEqual({ screenStreamId: 'abc' });
    expect(patch('soundboard-manifest-state', { box: '' })).toEqual({ soundboardBox: '' });
    expect(patch('shared-folder-state', { shared: true })).toEqual({ sharedFolder: true });
    expect(patch('whisper-state', { off: true, key: 'k' })).toEqual({ whispersOff: true, whisperKey: 'k' });
    expect(patch('sink-state', { wantsVideo: false, subscriptions: ['u1'] })).toEqual({
      wantsVideo: false,
      videoSubscriptions: ['u1'],
    });
  });

  it('status and the soundboard manifest fan out as deltas, avatar, accent and name as a full presence update', () => {
    // The two deltas are the ones whose trigger is frequent and touches one
    // field: an idle timer, and every library edit.
    expect(PEER_MIRRORS['status-state'].scope).toBe('space-delta');
    expect(PEER_MIRRORS['soundboard-manifest-state'].scope).toBe('space-delta');
    expect(PEER_MIRRORS['shared-folder-state'].scope).toBe('space-delta');
    expect(PEER_MIRRORS['whisper-state'].scope).toBe('space-delta');
    expect(PEER_MIRRORS['avatar-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['accent-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['name-state'].scope).toBe('space-full');
    expect(PEER_MIRRORS['mic-state'].scope).toBe('room');
  });

  // Sent after each join instead, such a mirror would fan out across the Space
  // again on every reconnect, and avatar and accent re-fan the whole Peer.
  it('the join carries every mirror that reaches the whole Space', () => {
    for (const type of ALL_TYPES) {
      if (PEER_MIRRORS[type].scope !== 'room') expect(PEER_MIRRORS[type].join, type).toBeDefined();
    }
  });

  /**
   * The anti-drift guard for the hazard that made this table worth generalizing:
   * the server held ONE hardcoded delta message, so a second row switched to
   * 'space-delta' would have fanned out the first one's fields: typechecking
   * cleanly and passing every test that existed.
   */
  it('a delta type exists on exactly the space-delta rows', () => {
    for (const type of ALL_TYPES) {
      const spec = PEER_MIRRORS[type];
      expect(spec.delta !== undefined, type).toBe(spec.scope === 'space-delta');
    }
  });

  it('every delta message type is named by exactly one row', () => {
    const named = {
      'space-peer-status': true,
      'space-peer-soundboard': true,
      'space-peer-shared-folder': true,
      'space-peer-whispers': true,
      'space-peer-host': true,
    } satisfies Record<SpaceDeltaType, true>;
    const rows = ALL_TYPES.map((type) => PEER_MIRRORS[type].delta).filter((d) => d !== undefined);
    expect([...rows].sort()).toEqual(Object.keys(named).sort());
    for (const type of Object.keys(named)) expect(isSpaceDelta({ type })).toBe(true);
    expect(isSpaceDelta({ type: 'space-peer-update' })).toBe(false);
    expect(isSpaceDelta({ type: 'toString' })).toBe(false);
  });

  it('spaceDelta is null for a row that does not fan out as a delta', () => {
    expect(spaceDelta({ type: 'mic-state', muted: true }, 'u1')).toBeNull();
    expect(spaceDelta({ type: 'avatar-state', box: '' }, 'u1')).toBeNull();
  });
});
