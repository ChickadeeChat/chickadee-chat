import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId, ServerMessage } from '@chickadee/shared';
import { SHARED_FOLDER_RATE_LIMIT } from '../config';
import { resetState, spaceConnections, spaceOwners, spaceSharedFoldersOff, type Connection } from '../state';
import { handleSeedModeration, handleSetSpaceSharedFolders } from './moderation';
import { relaySharedFolderMessage } from './sharedFolder';

const SPACE = 'space-1';
const REV = '0123456789abcdef';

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
  }
  removeAllListeners(): void {}
  of<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.sent.filter((m) => m.type === type) as Extract<ServerMessage, { type: T }>[];
  }
}

function join(id: string, space = SPACE, room: string | null = null): Connection & { fake: FakeSocket } {
  const fake = new FakeSocket();
  const conn = {
    socket: fake as unknown as WebSocket,
    peer: { id, userId: `user-${id}`, displayName: id } as Peer,
    space,
    room,
    fake,
  };
  const conns = spaceConnections.get(space) ?? new Map<PeerId, Connection>();
  conns.set(id, conn);
  spaceConnections.set(space, conns);
  return conn;
}

type RelayMessage = Parameters<typeof relaySharedFolderMessage>[1];
const request = (to: string, extra: Record<string, unknown> = {}): RelayMessage =>
  ({ type: 'shared-folder-fetch-request', to, requestId: 'req-1', ...extra }) as RelayMessage;
const signal = (to: string): RelayMessage =>
  ({ type: 'shared-folder-fetch-signal', to, requestId: 'req-1', sdp: { type: 'offer', sdp: 'v=0' } }) as RelayMessage;

afterEach(() => resetState());

describe('relaySharedFolderMessage', () => {
  it('relays a conditional catalog request across rooms, stamped with the sender', () => {
    const host = join('host', SPACE, 'space-1:general');
    const viewer = join('viewer', SPACE, 'space-1:gaming');
    relaySharedFolderMessage(viewer, request('host', { rev: REV }));
    expect(host.fake.sent).toEqual([{ type: 'shared-folder-fetch-request', from: 'viewer', requestId: 'req-1', rev: REV }]);
  });

  it('strips a malformed revision rather than dropping the request', () => {
    const host = join('host');
    const viewer = join('viewer');
    relaySharedFolderMessage(viewer, request('host', { rev: 'not a digest' }));
    expect(host.fake.sent).toEqual([{ type: 'shared-folder-fetch-request', from: 'viewer', requestId: 'req-1' }]);
  });

  it('relays a download request with its refs intact', () => {
    const host = join('host');
    const viewer = join('viewer');
    const files = [
      { path: 'Mods/textures/grass.png', size: 3 },
      { path: 'readme.txt', size: 0 },
    ];
    relaySharedFolderMessage(viewer, request('host', { files }));
    expect(host.fake.of('shared-folder-fetch-request')[0].files).toEqual(files);
  });

  it('drops a download request whole when any ref is bad, so no index can shift', () => {
    const host = join('host');
    const viewer = join('viewer');
    const ok = { path: 'ok.txt', size: 1 };
    for (const bad of [
      { path: '../escape.txt', size: 1 },
      { path: `a${String.fromCharCode(92)}b.txt`, size: 1 },
      { path: 'size.txt', size: -1 },
      { path: 'size.txt', size: 1.5 },
      null,
    ]) {
      relaySharedFolderMessage(viewer, request('host', { files: [ok, bad] }));
    }
    relaySharedFolderMessage(viewer, request('host', { files: [] }));
    relaySharedFolderMessage(viewer, request('host', { files: Array.from({ length: 257 }, () => ok) }));
    expect(host.fake.sent).toEqual([]);
  });

  it('never relays to itself, to an unknown peer, or into another Space', () => {
    const elsewhere = join('host', 'space-2');
    const viewer = join('viewer');
    relaySharedFolderMessage(viewer, request('host'));
    relaySharedFolderMessage(viewer, request('viewer'));
    relaySharedFolderMessage(viewer, request('ghost'));
    expect(elsewhere.fake.sent).toEqual([]);
    expect(viewer.fake.sent).toEqual([]);
  });

  it('relays a signal verbatim and clamps a cancel reason', () => {
    const host = join('host');
    const viewer = join('viewer');
    relaySharedFolderMessage(host, signal('viewer'));
    relaySharedFolderMessage(host, {
      type: 'shared-folder-fetch-cancel',
      to: 'viewer',
      requestId: 'req-1',
      reason: 'x'.repeat(500),
    });
    expect(viewer.fake.of('shared-folder-fetch-signal')[0]).toEqual({
      type: 'shared-folder-fetch-signal',
      from: 'host',
      requestId: 'req-1',
      sdp: { type: 'offer', sdp: 'v=0' },
    });
    expect(viewer.fake.of('shared-folder-fetch-cancel')[0].reason).toHaveLength(120);
  });

  it('relays a notice with no request id, as a strict boolean', () => {
    const host = join('host');
    const viewer = join('viewer');
    relaySharedFolderMessage(host, { type: 'shared-folder-notice', to: 'viewer', shared: true });
    relaySharedFolderMessage(host, { type: 'shared-folder-notice', to: 'viewer', shared: 'yes' as never });
    expect(viewer.fake.sent).toEqual([
      { type: 'shared-folder-notice', from: 'host', shared: true },
      { type: 'shared-folder-notice', from: 'host', shared: false },
    ]);
  });

  it('relays nothing at all while the owner has shared folders off', () => {
    const host = join('host');
    const viewer = join('viewer');
    spaceSharedFoldersOff.set(SPACE, true);
    relaySharedFolderMessage(viewer, request('host'));
    relaySharedFolderMessage(viewer, signal('host'));
    relaySharedFolderMessage(host, { type: 'shared-folder-notice', to: 'viewer', shared: true });
    expect(host.fake.sent).toEqual([]);
    expect(viewer.fake.sent).toEqual([]);
  });

  it('drops requests past the window without closing the socket, and never charges a signal', () => {
    const host = join('host');
    const viewer = join('viewer');
    for (let i = 0; i < SHARED_FOLDER_RATE_LIMIT + 5; i += 1) relaySharedFolderMessage(viewer, request('host'));
    expect(host.fake.of('shared-folder-fetch-request')).toHaveLength(SHARED_FOLDER_RATE_LIMIT);
    relaySharedFolderMessage(viewer, signal('host'));
    expect(host.fake.of('shared-folder-fetch-signal')).toHaveLength(1);
    expect(viewer.fake.closed).toBe(false);
  });
});

describe('handleSetSpaceSharedFolders', () => {
  it('lets only the owner switch shared folders off, broadcasting each change once', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = join('owner');
    const member = join('member');

    handleSetSpaceSharedFolders(member, true);
    expect(spaceSharedFoldersOff.has(SPACE)).toBe(false);

    handleSetSpaceSharedFolders(owner, true);
    handleSetSpaceSharedFolders(owner, true);
    expect(member.fake.of('space-shared-folders-state')).toEqual([
      { type: 'space-shared-folders-state', spaceId: SPACE, off: true },
    ]);
  });

  it("restores the switch from the owner's seed only when the server holds no record", () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = join('owner');
    const member = join('member');

    handleSeedModeration(member, [], false, [], undefined, true);
    expect(spaceSharedFoldersOff.has(SPACE)).toBe(false);

    handleSeedModeration(owner, [], false, [], undefined, true);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(true);
    expect(member.fake.of('space-shared-folders-state')).toHaveLength(1);

    handleSeedModeration(owner, [], false, [], undefined, false);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(true);
  });
});
