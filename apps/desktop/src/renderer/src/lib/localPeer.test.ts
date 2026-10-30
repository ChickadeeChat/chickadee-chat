import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, SoundboardClipMeta } from '@chickadee/shared';
import { createLocalPeer } from './localPeer';

const clip = (c: string): SoundboardClipMeta => ({
  hash: c.repeat(64),
  name: c,
  durationMs: 1000,
  sizeBytes: 1000,
  group: 'Party',
});

function setup() {
  const sent: ClientMessage[] = [];
  const peer = createLocalPeer((message) => void sent.push(message));
  /** What reached the wire since the last call. */
  const taken = (): ClientMessage[] => sent.splice(0);
  const wait = (ms: number): void => void vi.advanceTimersByTime(ms);
  return { peer, taken, wait };
}

/** A manifest's box stands for its clips: the Local Peer compares the box it is given. */
const manifest = (...clips: SoundboardClipMeta[]) => ({ box: clips.map((c) => c.hash).join('') });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createLocalPeer', () => {
  it('sends a mirror when it changes, and nothing for a repeat', () => {
    const { peer, taken } = setup();
    peer.set('shared-folder-state', { shared: true });
    peer.set('shared-folder-state', { shared: true });
    peer.set('shared-folder-state', { shared: false });
    expect(taken()).toEqual([
      { type: 'shared-folder-state', shared: true },
      { type: 'shared-folder-state', shared: false },
    ]);
  });

  it('builds the join from the latest value of every mirror it carries, and only those', () => {
    const { peer } = setup();
    peer.set('shared-folder-state', { shared: false });
    peer.set('shared-folder-state', { shared: true });
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    peer.set('mic-state', { muted: true });
    expect(peer.open().joinFields).toEqual({ sharedFolder: true, soundboardBox: manifest(clip('a')).box });
  });

  // The server builds a fresh socket's Peer with defaults for everything its
  // join does not carry, so each of those has to follow the join, every time.
  it('replays every mirror the join does not carry, and none it does, on every socket', () => {
    const { peer, taken } = setup();
    peer.set('mic-state', { muted: true });
    peer.set('cam-state', { on: false });
    peer.set('avatar-state', { box: '' });
    taken();

    const first = peer.open();
    expect(first.replay).toEqual([
      { type: 'mic-state', muted: true },
      { type: 'cam-state', on: false },
    ]);
    expect(peer.open().replay).toEqual(first.replay);
  });

  it('holds the manifest back, then sends a burst of changes as one message with the last value', () => {
    const { peer, taken, wait } = setup();
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    peer.set('soundboard-manifest-state', manifest(clip('a'), clip('b')));
    expect(taken()).toEqual([]);
    wait(300);
    expect(taken()).toEqual([{ type: 'soundboard-manifest-state', ...manifest(clip('a'), clip('b')) }]);
  });

  it('sends nothing for a manifest change undone before it went out', () => {
    const { peer, taken, wait } = setup();
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    wait(300);
    taken();

    peer.set('soundboard-manifest-state', manifest(clip('a'), clip('b')));
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    wait(300);
    expect(taken()).toEqual([]);
  });

  it('sends the manifest again for a change made after the last one went out', () => {
    const { peer, taken, wait } = setup();
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    wait(300);
    peer.set('soundboard-manifest-state', manifest(clip('b')));
    wait(300);
    expect(taken().map((m) => m.type)).toEqual(['soundboard-manifest-state', 'soundboard-manifest-state']);
  });

  // An unrelated library edit derives the same manifest again; it must not keep
  // pushing back a change that is already waiting to go out.
  it('does not restart the wait for a manifest that has not changed', () => {
    const { peer, taken, wait } = setup();
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    wait(200);
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    wait(100);
    expect(taken()).toHaveLength(1);
  });

  // A reconnect landing inside the wait: the join reads the latest value at once,
  // so the socket already holds it when the held-back send comes due.
  it('sends nothing held back once a join has carried it', () => {
    const { peer, taken, wait } = setup();
    peer.set('soundboard-manifest-state', manifest(clip('a')));
    expect(peer.open().joinFields).toEqual({ soundboardBox: manifest(clip('a')).box });
    wait(300);
    expect(taken()).toEqual([]);
  });
});
