import { generateKeyPairSync, sign } from 'node:crypto';
import type { WebSocket } from 'ws';
import { parseClientMessage, type Room, type ServerMessage } from '@chickadee/shared';
import { spaceConnections, type Connection } from '../state';
import { dispatchClientMessage } from './dispatch';
import { handleJoin } from './room';

/**
 * Test support: one message as a socket session handles it, raw JSON through
 * parse and on to its handler, so a test can send what a client could.
 */
export function deliver(conn: Connection, raw: object): void {
  const msg = parseClientMessage(JSON.stringify(raw));
  if (msg && msg.type !== 'ping' && msg.type !== 'check-space' && msg.type !== 'host-addresses' && msg.type !== 'join') dispatchClientMessage(conn, msg);
}

export function deliverJoin(socket: WebSocket, raw: object): Connection | null {
  const msg = parseClientMessage(JSON.stringify(raw));
  return msg?.type === 'join' ? handleJoin(socket, msg) : null;
}

/** A ws stand-in: records what the server sends it and the code it was closed with. */
export class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  closedWith: number | null = null;
  get closed(): boolean {
    return this.closedWith !== null;
  }
  send(payload: string): void {
    this.sent.push(JSON.parse(payload) as ServerMessage);
  }
  close(code = 1000): void {
    this.closedWith = code;
    this.readyState = 3;
  }
  terminate(): void {
    this.closedWith = 1006;
    this.readyState = 3;
  }
  has(type: ServerMessage['type']): boolean {
    return this.sent.some((m) => m.type === type);
  }
  first<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    return this.of(type)[0];
  }
  of<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.sent.filter((m) => m.type === type) as Extract<ServerMessage, { type: T }>[];
  }
}

export const TEST_SPACE = 'space-1';
/** A chat box in shape alone: the server never opens one. */
export const TEST_BOX = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eg==';
/** A sealed name in shape alone, distinct per member, so a test can tell whose box the server stamped. */
export const nameBoxOf = (name: string): string => btoa(`name:${name}`.padEnd(30, '.'));
export const TEST_ROOMS: Room[] = [
  { id: 'general', box: TEST_BOX },
  { id: 'lounge', box: TEST_BOX },
];

export type Member = Connection & { fake: FakeSocket };

/** A real identity key pair, for what a test has to sign. */
export function testIdentity(): { userId: string; sign: (message: string) => string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    userId: privateKey.export({ format: 'jwk' }).x!,
    sign: (message) => sign(null, Buffer.from(message), privateKey).toString('base64url'),
  };
}

/**
 * `user-<name>` (or `userId`) joined for real, through parse and handleJoin, into
 * a bare room id. The join's traffic is cleared from every socket in its Space,
 * so a test sees only what its own actions send.
 */
export function member(name: string, room: string | null = 'general', space = TEST_SPACE, userId = `user-${name}`): Member {
  const fake = new FakeSocket();
  const conn = deliverJoin(fake as unknown as WebSocket, {
    type: 'join',
    spaceId: space,
    room,
    nameBox: nameBoxOf(name),
    userId,
    rooms: TEST_ROOMS,
  });
  if (!conn) throw new Error(`member(${name}) was refused`);
  for (const other of spaceConnections.get(space)?.values() ?? []) {
    (other.socket as unknown as FakeSocket).sent.length = 0;
  }
  return Object.assign(conn, { fake });
}
