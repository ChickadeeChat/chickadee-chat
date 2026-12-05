import { afterEach, describe, expect, it } from 'vitest';
import { SHARED_FOLDER_RATE_LIMIT } from '../config';
import { resetState, spaceSwitches } from '../state';
import { TEST_BOX as BOX, TEST_SPACE, deliver, member } from './sessionFakes';

const SPACE = TEST_SPACE;
const REV = '0123456789abcdef';

const request = (to: string, extra: Record<string, unknown> = {}) => ({ type: 'shared-folder-fetch-request', to, requestId: 'req-1', box: BOX, ...extra });
const signal = (to: string) => ({ type: 'shared-folder-fetch-signal', to, requestId: 'req-1', box: BOX });

afterEach(() => resetState());

describe('the shared-folder relay', () => {
  it('relays a request across rooms as its sealed box alone, stamped with the sender', () => {
    const host = member('host', 'general');
    const viewer = member('viewer', 'lounge');
    deliver(viewer, request(host.peer.id, { rev: REV, files: [{ path: 'Mods/a.txt', size: 3 }] }));
    expect(host.fake.sent).toEqual([{ type: 'shared-folder-fetch-request', from: viewer.peer.id, requestId: 'req-1', box: BOX }]);
  });

  it('drops a request that names what it asks for in the clear, or whose box is not one', () => {
    const host = member('host', null);
    const viewer = member('viewer', null);
    deliver(viewer, request(host.peer.id, { box: undefined, rev: REV }));
    deliver(viewer, request(host.peer.id, { box: undefined, files: [{ path: 'Mods/a.txt', size: 3 }] }));
    deliver(viewer, request(host.peer.id, { box: 'not base64!' }));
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
      box: BOX,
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
    spaceSwitches.set(SPACE, { sharedFoldersOff: true });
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
