import { describe, expect, it } from 'vitest';
import {
  MAX_CONCURRENT_SOUNDBOARD_VOICES,
  MIN_TRIGGER_GAP_MS_PER_PEER,
  canPlayTrigger,
  canTriggerLocally,
  isSenderMuted,
  isTriggerAdvertised,
  shouldAcceptTrigger,
} from './soundboardTriggers';

describe('canPlayTrigger', () => {
  it('allows play under the default cap', () => {
    expect(canPlayTrigger(0)).toBe(true);
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES - 1)).toBe(true);
  });

  it('blocks at and above the default cap', () => {
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES)).toBe(false);
    expect(canPlayTrigger(MAX_CONCURRENT_SOUNDBOARD_VOICES + 1)).toBe(false);
  });

  it('honors a custom cap', () => {
    expect(canPlayTrigger(1, 2)).toBe(true);
    expect(canPlayTrigger(2, 2)).toBe(false);
  });
});

describe('shouldAcceptTrigger', () => {
  it('accepts a peer with no prior trigger', () => {
    expect(shouldAcceptTrigger('peer-a', 1000, {})).toBe(true);
  });

  it('rejects a repeat trigger inside the cooldown window', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-a', 1000 + MIN_TRIGGER_GAP_MS_PER_PEER - 1, lastAt)).toBe(false);
  });

  it('accepts once the cooldown window has fully elapsed', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-a', 1000 + MIN_TRIGGER_GAP_MS_PER_PEER, lastAt)).toBe(true);
  });

  it('tracks peers independently', () => {
    const lastAt = { 'peer-a': 1000 };
    expect(shouldAcceptTrigger('peer-b', 1000, lastAt)).toBe(true);
  });
});

describe('isSenderMuted', () => {
  it('treats an unknown peer as unmuted (default volume 1)', () => {
    expect(isSenderMuted('peer-a', {})).toBe(false);
  });

  it('treats volume 0 as muted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': 0 })).toBe(true);
  });

  it('treats a negative volume as muted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': -1 })).toBe(true);
  });

  it('treats any positive volume as unmuted', () => {
    expect(isSenderMuted('peer-a', { 'peer-a': 0.01 })).toBe(false);
    expect(isSenderMuted('peer-a', { 'peer-a': 2 })).toBe(false);
  });

  it('tracks peers independently', () => {
    const volumes = { 'peer-a': 0 };
    expect(isSenderMuted('peer-b', volumes)).toBe(false);
  });
});

describe('isTriggerAdvertised', () => {
  const peers = [
    { id: 'peer-a', soundboardClips: [{ hash: 'hash-1' }, { hash: 'hash-2' }] },
    { id: 'peer-b', soundboardClips: [{ hash: 'hash-3' }] },
  ];

  it('accepts a clip the sender currently advertises', () => {
    expect(isTriggerAdvertised('peer-a', 'hash-1', peers)).toBe(true);
    expect(isTriggerAdvertised('peer-a', 'hash-2', peers)).toBe(true);
  });

  it('rejects a hash the sender does not advertise, even if another peer does', () => {
    // The retraction case: hash-3 is real and very likely cached locally
    // (peer-b shares it), but peer-a has no claim to it.
    expect(isTriggerAdvertised('peer-a', 'hash-3', peers)).toBe(false);
  });

  it('rejects a hash nobody advertises', () => {
    // e.g. a clip whose owner set its category Inactive, or one synced from a
    // third party — cached locally, but no longer triggerable by anyone.
    expect(isTriggerAdvertised('peer-a', 'retracted-hash', peers)).toBe(false);
  });

  it('rejects an unknown sender', () => {
    expect(isTriggerAdvertised('peer-ghost', 'hash-1', peers)).toBe(false);
  });

  it('rejects a sender advertising nothing', () => {
    expect(isTriggerAdvertised('peer-c', 'hash-1', [{ id: 'peer-c', soundboardClips: [] }])).toBe(false);
  });

  it('rejects against an empty peer list', () => {
    expect(isTriggerAdvertised('peer-a', 'hash-1', [])).toBe(false);
  });
});

describe('canTriggerLocally', () => {
  it('always allows the very first trigger', () => {
    expect(canTriggerLocally(1_000, null)).toBe(true);
  });

  it('blocks a second trigger inside the gap', () => {
    expect(canTriggerLocally(1_500, 1_000, 1_000)).toBe(false);
  });

  it('allows again exactly at the gap boundary', () => {
    expect(canTriggerLocally(2_000, 1_000, 1_000)).toBe(true);
  });

  // The popover's own cooldown is presentation only; hotkeys and MIDI reach
  // triggerClip without rendering any tile, so this is the real guard.
  it('applies regardless of what set the trigger off', () => {
    expect(canTriggerLocally(1_100, 1_000, 1_000)).toBe(false);
    expect(canTriggerLocally(2_100, 1_000, 1_000)).toBe(true);
  });
});
