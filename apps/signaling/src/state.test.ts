import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId } from '@chickadee/shared';
import { CHAT_REPLAY_MAX } from '@chickadee/shared';
import { MAX_STICKY_SPACE_CHATS, MAX_STICKY_SPACES } from './config';
import {
  SPACE_EXISTENCE_GRACE_MS,
  endRoomSession,
  resetState,
  rememberBanner,
  rememberRoomChat,
  rememberSpaceChat,
  replayOf,
  roomChat,
  spaceChat,
  spaceChatOff,
  roomModeratorId,
  rooms,
  scheduleSpaceCleanup,
  spaceBans,
  spaceConnections,
  spaceFallbacks,
  spaceGraceTimers,
  spaceIdentities,
  spaceLocks,
  spaceNames,
  spaceOwners,
  spaceUiAccents,
  spaces,
  syncRoomModerator,
  touchStickySpace,
  type Connection,
} from './state';

const socket = (): WebSocket => {
  const sent: string[] = [];
  return { readyState: 1, OPEN: 1, send: (p: string) => sent.push(p), sentPayloads: sent } as unknown as WebSocket;
};

const conn = (id: string): Connection => ({
  socket: socket(),
  peer: { id, userId: `user-${id}` } as Peer,
  space: 'space-1',
  room: 'space-1:general',
});

const line = (mid: string, at = 0) => ({ userId: 'user-a', mid, name: 'A', text: 'hi', at });

/** Put `ids` in a room in insertion order — the order moderator derivation reads. */
function seedRoom(roomId: string, ids: string[]): void {
  const members = new Map<PeerId, Connection>();
  for (const id of ids) members.set(id, conn(id));
  rooms.set(roomId, members);
}

afterEach(() => {
  resetState();
  vi.useRealTimers();
});

describe('roomModeratorId', () => {
  it('is the first (longest-present) member of the room', () => {
    seedRoom('space-1:general', ['a', 'b', 'c']);
    expect(roomModeratorId('space-1:general')).toBe('a');
  });

  it('is null for no room, an unknown room, and an empty one', () => {
    expect(roomModeratorId(null)).toBeNull();
    expect(roomModeratorId('space-1:nope')).toBeNull();
    rooms.set('space-1:empty', new Map());
    expect(roomModeratorId('space-1:empty')).toBeNull();
  });

  it('a later joiner never displaces the holder', () => {
    seedRoom('space-1:general', ['a']);
    expect(roomModeratorId('space-1:general')).toBe('a');
    rooms.get('space-1:general')!.set('b', conn('b'));
    expect(roomModeratorId('space-1:general')).toBe('a');
  });

  it('the role passes to the next-longest-present when the holder leaves', () => {
    seedRoom('space-1:general', ['a', 'b']);
    rooms.get('space-1:general')!.delete('a');
    expect(roomModeratorId('space-1:general')).toBe('b');
  });
});

describe('syncRoomModerator', () => {
  const broadcastsFrom = (roomId: string): string[] =>
    [...(rooms.get(roomId)?.values() ?? [])].flatMap(
      (c) => (c.socket as unknown as { sentPayloads: string[] }).sentPayloads,
    );

  it('broadcasts moderator-state when the holder changed', () => {
    seedRoom('space-1:general', ['a', 'b']);
    rooms.get('space-1:general')!.delete('a');
    syncRoomModerator('space-1:general', 'a');
    const msgs = broadcastsFrom('space-1:general').map((p) => JSON.parse(p));
    expect(msgs).toContainEqual({ type: 'moderator-state', holderId: 'b' });
  });

  it('says nothing when the holder is unchanged', () => {
    seedRoom('space-1:general', ['a', 'b']);
    syncRoomModerator('space-1:general', 'a');
    expect(broadcastsFrom('space-1:general')).toEqual([]);
  });

  it('says nothing for an emptied room — its next joiner learns the role from welcome', () => {
    rooms.set('space-1:general', new Map());
    expect(() => syncRoomModerator('space-1:general', 'a')).not.toThrow();
    expect(broadcastsFrom('space-1:general')).toEqual([]);
  });
});

describe('scheduleSpaceCleanup', () => {
  it('drops an empty Space once the grace window closes', () => {
    vi.useFakeTimers();
    spaceConnections.set('space-1', new Map());

    scheduleSpaceCleanup('space-1');
    expect(spaceConnections.has('space-1')).toBe(true); // still inside the grace window

    vi.advanceTimersByTime(SPACE_EXISTENCE_GRACE_MS + 1);
    expect(spaceConnections.has('space-1')).toBe(false);
  });

  it('keeps a Space someone rejoined during the grace window', () => {
    vi.useFakeTimers();
    spaceConnections.set('space-1', new Map());

    scheduleSpaceCleanup('space-1');
    spaceConnections.get('space-1')!.set('a', conn('a')); // the rejoin

    vi.advanceTimersByTime(SPACE_EXISTENCE_GRACE_MS + 1);
    expect(spaceConnections.has('space-1')).toBe(true);
  });

  it('a second call does not re-arm the timer', () => {
    vi.useFakeTimers();
    spaceConnections.set('space-1', new Map());
    scheduleSpaceCleanup('space-1');
    const first = spaceGraceTimers.get('space-1');
    scheduleSpaceCleanup('space-1');
    expect(spaceGraceTimers.get('space-1')).toBe(first);
  });

  it('sticky state survives the cleanup — that is what sticky means', () => {
    vi.useFakeTimers();
    spaceConnections.set('space-1', new Map());
    spaceOwners.set('space-1', 'user-a');
    spaceBans.set('space-1', new Map([['user-b', 'Bob']]));
    // The room list too: it carries each room's saved settings, which a stale
    // local copy would otherwise re-seed over the next time the Space fills.
    spaces.set('space-1', [{ id: 'quiet', label: 'Quiet', icon: 'i', featuresOff: ['chat'] }]);

    scheduleSpaceCleanup('space-1');
    vi.advanceTimersByTime(SPACE_EXISTENCE_GRACE_MS + 1);

    expect(spaceOwners.get('space-1')).toBe('user-a');
    expect(spaceBans.get('space-1')?.has('user-b')).toBe(true);
    expect(spaces.get('space-1')?.[0]?.featuresOff).toEqual(['chat']);
  });
});

describe('touchStickySpace', () => {
  it('evicts every sticky map for the same Space, not just some of them', () => {
    // One idle Space carrying a full set of sticky state, then enough newer
    // Spaces to push it past the cap.
    spaceOwners.set('old', 'user-a');
    spaceIdentities.set('old', new Map([['user-a', 'token']]));
    spaceBans.set('old', new Map([['user-b', 'Bob']]));
    spaceLocks.set('old', true);
    spaceFallbacks.set('old', ['ws://backup']);
    spaceUiAccents.set('old', '#ff6700');
    spaceNames.set('old', 'Old Space');
    spaces.set('old', [{ id: 'general', label: 'General', icon: 'i' }]);
    rememberBanner('old', { dataUrl: 'data:image/webp;base64,AA', setBy: 'user-a' });
    spaceChatOff.set('old', true);
    rememberSpaceChat('old', line('m1'));
    touchStickySpace('old');

    for (let i = 0; i < MAX_STICKY_SPACES; i++) touchStickySpace(`new-${i}`);

    for (const [label, present] of [
      ['owners', spaceOwners.has('old')],
      ['identities', spaceIdentities.has('old')],
      ['bans', spaceBans.has('old')],
      ['locks', spaceLocks.has('old')],
      ['fallbacks', spaceFallbacks.has('old')],
      ['uiAccents', spaceUiAccents.has('old')],
      ['names', spaceNames.has('old')],
      ['rooms', spaces.has('old')],
      ['chat switch', spaceChatOff.has('old')],
      ['chat', spaceChat.has('old')],
    ] as const) {
      expect(present, `${label} should have been evicted`).toBe(false);
    }
  });

  it('never evicts a Space that still has connections, however stale', () => {
    spaceOwners.set('busy', 'user-a');
    spaceConnections.set('busy', new Map([['a', conn('a')]]));
    touchStickySpace('busy');

    for (let i = 0; i < MAX_STICKY_SPACES + 5; i++) touchStickySpace(`new-${i}`);

    expect(spaceOwners.get('busy')).toBe('user-a');
  });

  it('a re-touch refreshes recency, so the next-oldest goes instead', () => {
    spaceOwners.set('first', 'user-a');
    spaceOwners.set('second', 'user-b');
    touchStickySpace('first');
    touchStickySpace('second');
    touchStickySpace('first'); // first is now the most recent of the two

    for (let i = 0; i < MAX_STICKY_SPACES - 1; i++) touchStickySpace(`new-${i}`);

    expect(spaceOwners.has('second')).toBe(false);
    expect(spaceOwners.get('first')).toBe('user-a');
  });
});

describe('chat catch-up buffers', () => {
  it('keeps the newest CHAT_REPLAY_MAX lines, oldest first, with their age', () => {
    for (let i = 0; i < CHAT_REPLAY_MAX + 3; i++) rememberRoomChat('space-1:general', line(`m${i}`, 1000 + i));
    const replay = replayOf(roomChat.get('space-1:general'), 2000);
    expect(replay).toHaveLength(CHAT_REPLAY_MAX);
    expect(replay[0]).toEqual({ userId: 'user-a', mid: 'm3', name: 'A', text: 'hi', ago: 997 });
    expect(replay.at(-1)?.mid).toBe(`m${CHAT_REPLAY_MAX + 2}`);
  });

  it("ends a room's buffer with its session, and a Space's only past its own cap", () => {
    rememberRoomChat('space-1:general', line('m1'));
    rememberSpaceChat('space-1', line('m2'));
    endRoomSession('space-1', 'space-1:general');
    expect(roomChat.has('space-1:general')).toBe(false);
    expect(spaceChat.has('space-1')).toBe(true);

    spaceConnections.set('live', new Map([['a', conn('a')]]));
    rememberSpaceChat('live', line('m3'));
    for (let i = 0; i < MAX_STICKY_SPACE_CHATS; i++) rememberSpaceChat(`new-${i}`, line('m'));
    expect(spaceChat.has('space-1')).toBe(false);
    expect(spaceChat.has('live')).toBe(true);
  });
});

describe('resetState', () => {
  it('clears sticky state, which scheduleSpaceCleanup deliberately does not', () => {
    spaceOwners.set('space-1', 'user-a');
    spaceIdentities.set('space-1', new Map([['user-a', 'token']]));
    spaceBans.set('space-1', new Map());
    spaceLocks.set('space-1', true);
    spaceFallbacks.set('space-1', ['ws://backup']);
    spaceNames.set('space-1', 'Space One');
    spaceUiAccents.set('space-1', '#ff6700');
    spaces.set('space-1', []);
    rememberBanner('space-1', { dataUrl: null, setBy: 'user-a' });
    rememberSpaceChat('space-1', line('m1'));
    rememberRoomChat('space-1:general', line('m2'));

    resetState();

    expect(spaceChat.size).toBe(0);
    expect(roomChat.size).toBe(0);

    expect(spaceOwners.size).toBe(0);
    expect(spaceIdentities.size).toBe(0);
    expect(spaceBans.size).toBe(0);
    expect(spaceLocks.size).toBe(0);
    expect(spaceFallbacks.size).toBe(0);
    expect(spaceNames.size).toBe(0);
    expect(spaceUiAccents.size).toBe(0);
    expect(spaces.size).toBe(0);
  });

  it('cancels armed grace timers, so one cannot fire against the next run', () => {
    vi.useFakeTimers();
    spaceConnections.set('space-1', new Map());
    scheduleSpaceCleanup('space-1');
    expect(spaceGraceTimers.size).toBe(1);

    resetState();
    expect(spaceGraceTimers.size).toBe(0);

    // The next run's Space shares the id; the old timer must not tear it down.
    spaceConnections.set('space-1', new Map());
    vi.advanceTimersByTime(SPACE_EXISTENCE_GRACE_MS + 1);
    expect(spaceConnections.has('space-1')).toBe(true);
  });
});
