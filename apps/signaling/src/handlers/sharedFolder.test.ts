import { afterEach, describe, expect, it } from 'vitest';
import { SHARED_FOLDER_RATE_LIMIT } from '../config';
import { resetState, spaceOwners, spaceSharedFoldersOff } from '../state';
import { TEST_SPACE, deliver, member } from './deliver';
import { handleSeedModeration, handleSetSpaceSharedFolders } from './moderation';

const SPACE = TEST_SPACE;
const REV = '0123456789abcdef';

const request = (to: string, extra: Record<string, unknown> = {}) => ({ type: 'shared-folder-fetch-request', to, requestId: 'req-1', ...extra });
const signal = (to: string) => ({ type: 'shared-folder-fetch-signal', to, requestId: 'req-1', sdp: { type: 'offer', sdp: 'v=0' } });

afterEach(() => resetState());

describe('the shared-folder relay', () => {
  it('relays a conditional catalog request across rooms, stamped with the sender', () => {
    const host = member('host', 'general');
    const viewer = member('viewer', 'gaming');
    deliver(viewer, request(host.peer.id, { rev: REV }));
    expect(host.fake.sent).toEqual([{ type: 'shared-folder-fetch-request', from: viewer.peer.id, requestId: 'req-1', rev: REV }]);
  });

  it('strips a malformed revision rather than dropping the request', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    deliver(viewer, request(host.peer.id, { rev: 'not a digest' }));
    expect(host.fake.sent).toEqual([{ type: 'shared-folder-fetch-request', from: viewer.peer.id, requestId: 'req-1' }]);
  });

  it('relays a download request with its refs intact', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    const files = [
      { path: 'Mods/textures/grass.png', size: 3 },
      { path: 'readme.txt', size: 0 },
    ];
    deliver(viewer, request(host.peer.id, { files }));
    expect(host.fake.of('shared-folder-fetch-request')[0].files).toEqual(files);
  });

  it('drops a download request whole when any ref is bad, so no index can shift', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    const ok = { path: 'ok.txt', size: 1 };
    for (const bad of [
      { path: '../escape.txt', size: 1 },
      { path: `a${String.fromCharCode(92)}b.txt`, size: 1 },
      { path: 'size.txt', size: -1 },
      { path: 'size.txt', size: 1.5 },
      null,
    ]) {
      deliver(viewer, request(host.peer.id, { files: [ok, bad] }));
    }
    deliver(viewer, request(host.peer.id, { files: [] }));
    deliver(viewer, request(host.peer.id, { files: Array.from({ length: 257 }, () => ok) }));
    expect(host.fake.sent).toEqual([]);
  });

  it('never relays to itself, to an unknown peer, or into another Space', () => {
    const elsewhere = member('host', null, 'space-2');
    const viewer = member('viewer', null);
    deliver(viewer, request(elsewhere.peer.id));
    deliver(viewer, request(viewer.peer.id));
    deliver(viewer, request('ghost'));
    expect(elsewhere.fake.sent).toEqual([]);
    expect(viewer.fake.sent).toEqual([]);
  });

  it('relays a signal verbatim and clamps a cancel reason', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    deliver(host, signal(viewer.peer.id));
    deliver(host, {
      type: 'shared-folder-fetch-cancel',
      to: viewer.peer.id,
      requestId: 'req-1',
      reason: 'x'.repeat(500),
    });
    expect(viewer.fake.of('shared-folder-fetch-signal')[0]).toEqual({
      type: 'shared-folder-fetch-signal',
      from: host.peer.id,
      requestId: 'req-1',
      sdp: { type: 'offer', sdp: 'v=0' },
    });
    expect(viewer.fake.of('shared-folder-fetch-cancel')[0].reason).toHaveLength(120);
  });

  it('relays a notice with no request id, as a strict boolean', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    deliver(host, { type: 'shared-folder-notice', to: viewer.peer.id, shared: true });
    deliver(host, { type: 'shared-folder-notice', to: viewer.peer.id, shared: 'yes' });
    expect(viewer.fake.sent).toEqual([
      { type: 'shared-folder-notice', from: host.peer.id, shared: true },
      { type: 'shared-folder-notice', from: host.peer.id, shared: false },
    ]);
  });

  it('relays nothing at all while the owner has shared folders off', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    spaceSharedFoldersOff.set(SPACE, true);
    deliver(viewer, request(host.peer.id));
    deliver(viewer, signal(host.peer.id));
    deliver(host, { type: 'shared-folder-notice', to: viewer.peer.id, shared: true });
    expect(host.fake.sent).toEqual([]);
    expect(viewer.fake.sent).toEqual([]);
  });

  it('drops requests past the window without closing the socket, and never charges a signal', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    for (let i = 0; i < SHARED_FOLDER_RATE_LIMIT + 5; i += 1) deliver(viewer, request(host.peer.id));
    expect(host.fake.of('shared-folder-fetch-request')).toHaveLength(SHARED_FOLDER_RATE_LIMIT);
    deliver(viewer, signal(host.peer.id));
    expect(host.fake.of('shared-folder-fetch-signal')).toHaveLength(1);
    expect(viewer.fake.closed).toBe(false);
  });
});

describe('handleSetSpaceSharedFolders', () => {
  it('lets only the owner switch shared folders off, broadcasting each change once', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', null);
    const guest = member('guest', null);

    handleSetSpaceSharedFolders(guest, true);
    expect(spaceSharedFoldersOff.has(SPACE)).toBe(false);

    handleSetSpaceSharedFolders(owner, true);
    handleSetSpaceSharedFolders(owner, true);
    expect(guest.fake.of('space-shared-folders-state')).toEqual([
      { type: 'space-shared-folders-state', spaceId: SPACE, off: true },
    ]);
  });

  it("restores the switch from the owner's seed only when the server holds no record", () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', null);
    const guest = member('guest', null);

    handleSeedModeration(guest, [], false, [], undefined, true);
    expect(spaceSharedFoldersOff.has(SPACE)).toBe(false);

    handleSeedModeration(owner, [], false, [], undefined, true);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(true);
    expect(guest.fake.of('space-shared-folders-state')).toHaveLength(1);

    handleSeedModeration(owner, [], false, [], undefined, false);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(true);
  });
});
