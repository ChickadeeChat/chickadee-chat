import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import { resetState, spaceBans, spaceLocks, spaceOwners, spaceConnections, rooms, roomLocks } from '../state';
import { handleJoin } from './room';

/**
 * Minimal stand-in for a ws socket: `send` records, `close` flips readyState so
 * a closed ghost stops receiving, and removeAllListeners is what the ghost
 * cleanup calls before closing.
 */
class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  closed = false;

  send(payload: string): void {
    this.sent.push(JSON.parse(payload) as ServerMessage);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  removeAllListeners(): void {}

  /** First message of a given type, for asserting on the reason. */
  first<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    return this.sent.find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  }
  has(type: ServerMessage['type']): boolean {
    return this.sent.some((m) => m.type === type);
  }
}

const socket = (): FakeSocket => new FakeSocket();
const asWs = (s: FakeSocket): WebSocket => s as unknown as WebSocket;

function joinMsg(over: Partial<Extract<ClientMessage, { type: 'join' }>> = {}): Extract<ClientMessage, { type: 'join' }> {
  return {
    type: 'join',
    spaceId: 'space-1',
    room: 'general',
    displayName: 'Ada',
    userId: 'user-ada',
    rooms: [{ id: 'general', name: 'General', type: 'hybrid' }],
    ...over,
  } as Extract<ClientMessage, { type: 'join' }>;
}

const join = (s: FakeSocket, over?: Partial<Extract<ClientMessage, { type: 'join' }>>) =>
  handleJoin(asWs(s), joinMsg(over));

afterEach(() => resetState());

describe('handleJoin — admission gates', () => {
  it('admits a fresh joiner and welcomes them', () => {
    const s = socket();
    const conn = join(s);
    expect(conn).not.toBeNull();
    expect(s.first('welcome')?.selfId).toBe(conn!.peer.id);
    expect(conn!.peer.userId).toBe('user-ada');
  });

  it('denies a banned userId', () => {
    spaceBans.set('space-1', new Map([['user-ada', 'Ada']]));
    const s = socket();
    expect(join(s)).toBeNull();
    expect(s.first('join-denied')?.reason).toBe('banned');
  });

  it('denies a newcomer to a locked space but admits its owner', () => {
    spaceLocks.set('space-1', true);
    const newcomer = socket();
    expect(join(newcomer, { userId: 'user-new' })).toBeNull();
    expect(newcomer.first('join-denied')?.reason).toBe('space-locked');

    spaceOwners.set('space-1', 'user-owner');
    const owner = socket();
    expect(join(owner, { userId: 'user-owner' })).not.toBeNull();
  });

  it('denies entry to a locked room, and the owner bypasses that lock', () => {
    join(socket()); // creates the room
    roomLocks.add('space-1:general');

    const blocked = socket();
    expect(join(blocked, { userId: 'user-bob' })).toBeNull();
    expect(blocked.first('join-denied')?.reason).toBe('room-locked');

    spaceOwners.set('space-1', 'user-owner');
    expect(join(socket(), { userId: 'user-owner' })).not.toBeNull();
  });

  it('rejects the ninth peer in a room with room-full', () => {
    for (let i = 0; i < 8; i++) {
      expect(join(socket(), { userId: `user-${i}` })).not.toBeNull();
    }
    const ninth = socket();
    expect(join(ninth, { userId: 'user-9' })).toBeNull();
    expect(ninth.first('room-full')?.room).toBe('general');
  });
});

// Tokens are opaque bearer secrets with a 16-char floor — anything shorter is
// sanitized to null and binds nothing, so realistic (UUID-length) values here
// are load-bearing, not decoration.
const ADA_TOKEN = '11111111-2222-3333-4444-555555555555';
const OTHER_TOKEN = '99999999-8888-7777-6666-555555555555';

describe('handleJoin — identity binding runs before ghost cleanup', () => {
  it('binds a userId to the token it first presents', () => {
    expect(join(socket(), { identityToken: ADA_TOKEN })).not.toBeNull();
    const impostor = socket();
    expect(join(impostor, { identityToken: OTHER_TOKEN })).toBeNull();
    expect(impostor.first('join-denied')?.reason).toBe('identity-conflict');
  });

  it('a token under the length floor is treated as absent, so it binds nothing', () => {
    expect(join(socket(), { identityToken: 'short' })).not.toBeNull();
    const other = socket();
    expect(join(other, { identityToken: 'also-short' })).not.toBeNull();
    expect(other.has('join-denied')).toBe(false);
  });

  /**
   * The invariant the gate ordering exists for: a rejected claim must not reach
   * the ghost cleanup, or an impostor could disconnect the real user at will
   * even though their own join is refused.
   */
  it('leaves the real connection open when an impostor is refused', () => {
    const real = socket();
    const conn = join(real, { identityToken: ADA_TOKEN });
    expect(conn).not.toBeNull();

    join(socket(), { identityToken: OTHER_TOKEN });

    expect(real.closed).toBe(false);
    expect(spaceConnections.get('space-1')?.has(conn!.peer.id)).toBe(true);
    expect(rooms.get('space-1:general')?.has(conn!.peer.id)).toBe(true);
  });

  it('a genuine reconnect presenting the right token evicts its own ghost', () => {
    const stale = socket();
    const first = join(stale, { identityToken: ADA_TOKEN })!;

    const fresh = socket();
    const second = join(fresh, { identityToken: ADA_TOKEN })!;

    expect(stale.closed).toBe(true);
    expect(second.peer.id).not.toBe(first.peer.id);
    const live = spaceConnections.get('space-1')!;
    expect(live.has(first.peer.id)).toBe(false);
    expect(live.has(second.peer.id)).toBe(true);
  });

  it('a tokenless client stays unbound, so it can rejoin tokenless', () => {
    expect(join(socket())).not.toBeNull();
    const again = socket();
    expect(join(again)).not.toBeNull();
    expect(again.has('join-denied')).toBe(false);
  });
});
