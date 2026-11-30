import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId, ServerMessage } from '@chickadee/shared';
import { CHAT_REPLAY_MAX } from '@chickadee/shared';
import { MAX_STICKY_SPACE_CHATS, MAX_STICKY_SPACES, STICKY_IDLE_EVICT_MS } from './config';
import {
  broadcastSpace,
  endRoomSession,
  serverInfo,
  hasStickyRoomFor,
  isKnownSpace,
  resetState,
  rememberBanner,
  rememberRoomChat,
  rememberSpaceChat,
  replayOf,
  roomChat,
  spaceChat,
  roomModeratorId,
  rooms,
  spaceBans,
  spaceConnections,
  spaceFallbacks,
  spaceSwitches,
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

/** Put `ids` in a room in insertion order: the order moderator derivation reads. */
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

  it('says nothing for an emptied room: its next joiner learns the role from welcome', () => {
    rooms.set('space-1:general', new Map());
    expect(() => syncRoomModerator('space-1:general', 'a')).not.toThrow();
    expect(broadcastsFrom('space-1:general')).toEqual([]);
  });
});

describe('isKnownSpace', () => {
  it('knows a Space once a join touches it, connected or not', () => {
    expect(isKnownSpace('space-1')).toBe(false);
    touchStickySpace('space-1');
    expect(isKnownSpace('space-1')).toBe(true);
  });
});

describe('touchStickySpace', () => {
  const PAST_IDLE = STICKY_IDLE_EVICT_MS + 1;

  it('evicts every sticky map of a Space unjoined past STICKY_IDLE_EVICT_MS', () => {
    spaceOwners.set('old', 'user-a');
    spaceBans.set('old', new Map([['user-b', 'Bob']]));
    spaceSwitches.set('old', { locked: true, spaceChatOff: true });
    spaceFallbacks.set('old', ['ws://backup']);
    spaceUiAccents.set('old', '#ff6700');
    spaceNames.set('old', 'Old Space');
    spaces.set('old', [{ id: 'general', box: 'box' }]);
    rememberBanner('old', { dataUrl: 'data:image/webp;base64,AA', setBy: 'user-a' });
    rememberSpaceChat('old', line('m1'));
    touchStickySpace('old', 0);

    for (let i = 0; i < MAX_STICKY_SPACES; i++) touchStickySpace(`new-${i}`, PAST_IDLE);

    for (const [label, present] of [
      ['owners', spaceOwners.has('old')],
      ['bans', spaceBans.has('old')],
      ['switches', spaceSwitches.has('old')],
      ['fallbacks', spaceFallbacks.has('old')],
      ['uiAccents', spaceUiAccents.has('old')],
      ['names', spaceNames.has('old')],
      ['rooms', spaces.has('old')],
      ['chat', spaceChat.has('old')],
      ['known', isKnownSpace('old')],
    ] as const) {
      expect(present, `${label} should have been evicted`).toBe(false);
    }
  });

  it('refuses room for a new Space when the table is full and none is idle past STICKY_IDLE_EVICT_MS', () => {
    for (let i = 0; i < MAX_STICKY_SPACES; i++) touchStickySpace(`s-${i}`, 0);
    expect(hasStickyRoomFor('fresh', STICKY_IDLE_EVICT_MS)).toBe(false);
    expect(hasStickyRoomFor('s-0', STICKY_IDLE_EVICT_MS)).toBe(true);
    expect(hasStickyRoomFor('fresh', PAST_IDLE)).toBe(true);
  });

  it('never evicts a Space that still has connections, however stale', () => {
    spaceOwners.set('busy', 'user-a');
    spaceConnections.set('busy', new Map([['a', conn('a')]]));
    touchStickySpace('busy', 0);

    for (let i = 0; i < MAX_STICKY_SPACES + 5; i++) touchStickySpace(`new-${i}`, PAST_IDLE);

    expect(spaceOwners.get('busy')).toBe('user-a');
  });

  it('a re-touch refreshes recency, so the next-oldest goes instead', () => {
    spaceOwners.set('first', 'user-a');
    spaceOwners.set('second', 'user-b');
    touchStickySpace('first', 0);
    touchStickySpace('second', 0);
    touchStickySpace('first', 1); // first is now the most recent of the two

    for (let i = 0; i < MAX_STICKY_SPACES - 1; i++) touchStickySpace(`new-${i}`, PAST_IDLE + 1);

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

describe('broadcastSpace', () => {
  const states = [
    { type: 'owner-state', spaceId: 's', ownerId: null },
    { type: 'ledger-state', spaceId: 's', ledger: null },
    { type: 'space-fallbacks-state', spaceId: 's', urls: [] },
    { type: 'rooms-updated', spaceId: 's', rooms: [], rev: 1 },
    { type: 'space-renamed', spaceId: 's', box: 'b' },
    { type: 'banner-state', spaceId: 's', box: null, updatedBy: 'u' },
    { type: 'space-ui-accent-state', spaceId: 's', box: null, updatedBy: 'u' },
  ] as unknown as ServerMessage[];
  const quiet = [
    { type: 'room-lock-state', spaceId: 's', room: 'r', locked: true },
    { type: 'space-chat', spaceId: 's' },
    { type: 'space-peer-update', spaceId: 's' },
  ] as unknown as ServerMessage[];

  afterEach(() => {
    serverInfo.changed = () => {};
  });

  it('tells the embedder a Space state changed, even with nobody connected', () => {
    const changed = vi.fn();
    serverInfo.changed = changed;
    for (const message of states) broadcastSpace('s', message);
    expect(changed).toHaveBeenCalledTimes(states.length);
    expect(changed).toHaveBeenCalledWith('s');
  });

  it('says nothing for chat, presence or a room lock', () => {
    const changed = vi.fn();
    serverInfo.changed = changed;
    for (const message of quiet) broadcastSpace('s', message);
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('resetState', () => {
  it('clears sticky state, which an emptied Space keeps', () => {
    spaceOwners.set('space-1', 'user-a');
    spaceBans.set('space-1', new Map());
    spaceSwitches.set('space-1', { locked: true });
    spaceFallbacks.set('space-1', ['ws://backup']);
    spaceNames.set('space-1', 'Space One');
    spaceUiAccents.set('space-1', '#ff6700');
    spaces.set('space-1', []);
    rememberBanner('space-1', { dataUrl: null, setBy: 'user-a' });
    rememberSpaceChat('space-1', line('m1'));
    rememberRoomChat('space-1:general', line('m2'));
    touchStickySpace('space-1');

    resetState();

    expect(isKnownSpace('space-1')).toBe(false);

    expect(spaceChat.size).toBe(0);
    expect(roomChat.size).toBe(0);

    expect(spaceOwners.size).toBe(0);
    expect(spaceBans.size).toBe(0);
    expect(spaceSwitches.size).toBe(0);
    expect(spaceFallbacks.size).toBe(0);
    expect(spaceNames.size).toBe(0);
    expect(spaceUiAccents.size).toBe(0);
    expect(spaces.size).toBe(0);
  });
});
