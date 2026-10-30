import { describe, expect, it } from 'vitest';
import type { Peer, SpacePresence } from '@chickadee/shared';
import { statusKey } from './presence';
import {
  CATALOG_REQUESTS_PER_MINUTE,
  audienceFor,
  authorizeGrant,
  authorizeRequester,
  browsableUserIds,
  noticeTargets,
  shareHost,
  shareLabel,
  takeCatalogSlot,
  type RateWindow,
} from './sharedFolderPolicy';

describe('audienceFor', () => {
  it('reads a Space the user set, and Off for anything else', () => {
    const spaces = { a: 'everyone', b: 'trusted', c: 'picked', d: 1 };
    expect(audienceFor(spaces, 'a')).toBe('everyone');
    expect(audienceFor(spaces, 'b')).toBe('trusted');
    for (const id of ['c', 'd', 'missing', 'toString']) expect(audienceFor(spaces, id), id).toBeUndefined();
    expect(audienceFor(spaces, null)).toBeUndefined();
    for (const bad of [null, undefined, 'everyone', 7]) expect(audienceFor(bad, 'a')).toBeUndefined();
  });
});

describe('authorizeRequester', () => {
  const base = { live: true, spaceOff: false, audience: 'everyone' as const, trustedViewers: new Set<string>(), requesterUserId: 'u1' };

  it('admits anyone in an Everyone Space', () => {
    expect(authorizeRequester(base)).toBe('ok');
  });

  it('admits only its Trusted Folder Viewers in a Space set to them', () => {
    expect(authorizeRequester({ ...base, audience: 'trusted' })).toBe('denied');
    expect(authorizeRequester({ ...base, audience: 'trusted', trustedViewers: new Set(['u1']) })).toBe('ok');
  });

  it('says off, not denied, whenever sharing itself is off here', () => {
    expect(authorizeRequester({ ...base, live: false })).toBe('off');
    expect(authorizeRequester({ ...base, spaceOff: true, trustedViewers: new Set(['u1']) })).toBe('off');
    expect(authorizeRequester({ ...base, audience: undefined })).toBe('off');
  });
});

const presence = (id: string, userId: string, leftAt?: number): SpacePresence =>
  ({ peer: { id, userId } as Peer, roomId: null, ...(leftAt === undefined ? {} : { leftAt }) }) as SpacePresence;

describe('shareHost', () => {
  const host = (over: Partial<Parameters<typeof shareHost>[0]> = {}) =>
    shareHost({
      enabled: true,
      ready: true,
      spaceId: 's1',
      spaceName: 'Den',
      spaceOff: false,
      spaces: { s1: 'everyone', s2: 'trusted' },
      viewers: [
        { userId: 'u1', displayName: 'A' },
        { userId: 'u2', displayName: 'B' },
      ],
      ...over,
    });

  it("shares with this Space's audience only while live and not switched off", () => {
    expect(host().audience).toBe('everyone');
    expect(host({ spaceId: 's2' }).audience).toBe('trusted');
    for (const over of [{ enabled: false }, { ready: false }, { spaceOff: true }, { spaceId: 's3' }, { spaceId: null }]) {
      expect(host(over).audience, JSON.stringify(over)).toBeUndefined();
    }
  });

  it('says who it shares with', () => {
    expect(shareLabel(host())).toBe('Sharing your folder with everyone in Den');
    expect(shareLabel(host({ spaceName: undefined }))).toBe('Sharing your folder with everyone in this Space');
    expect(shareLabel(host({ spaceId: 's2' }))).toBe('Sharing your folder with 2 Trusted Folder Viewers');
    expect(shareLabel(host({ spaceId: 's2', viewers: [{ userId: 'u1', displayName: 'A' }] }))).toBe('Sharing your folder with 1 Trusted Folder Viewer');
    expect(shareLabel(host({ spaceOff: true }))).toBeUndefined();
  });

  it("judges a grant by its own Space's audience, and the owner switch only for this Space", () => {
    expect(authorizeGrant(host(), { userId: 'u9', spaceId: 's1' })).toBe('ok');
    expect(authorizeGrant(host(), { userId: 'u9', spaceId: 's2' })).toBe('denied');
    expect(authorizeGrant(host(), { userId: 'u1', spaceId: 's2' })).toBe('ok');
    expect(authorizeGrant(host({ spaceOff: true }), { userId: 'u9', spaceId: 's1' })).toBe('off');
    expect(authorizeGrant(host({ spaceOff: true }), { userId: 'u1', spaceId: 's2' })).toBe('ok');
    expect(authorizeGrant(host({ ready: false }), { userId: 'u1', spaceId: 's2' })).toBe('off');
  });
});

describe('noticeTargets', () => {
  it('names the online Trusted Folder Viewers by session, never yourself or anyone offline', () => {
    const list = [presence('s3', 'u3'), presence('s1', 'u1'), presence('s2', 'u2', 5), presence('me-s', 'me'), presence('s4', 'u4')];
    const targets = noticeTargets(list, 'me', new Set(['u1', 'u2', 'u3', 'me']));
    expect(targets.sessionIds).toEqual(['s1', 's3']);
    expect(targets.key).toBe('s1,s3');
  });

  it('keeps the same key however the presence list is ordered', () => {
    const viewers = new Set(['u1', 'u3']);
    const a = noticeTargets([presence('s1', 'u1'), presence('s3', 'u3')], 'me', viewers);
    const b = noticeTargets([presence('s3', 'u3'), presence('s1', 'u1')], 'me', viewers);
    expect(a.key).toBe(b.key);
  });

  it('changes the key when a viewer reconnects under a new session', () => {
    const viewers = new Set(['u1']);
    expect(noticeTargets([presence('s1', 'u1')], 'me', viewers).key).not.toBe(
      noticeTargets([presence('s9', 'u1')], 'me', viewers).key,
    );
  });
});

describe('browsableUserIds', () => {
  it('leaves out an invisible host outside our room, who appears offline', () => {
    const invisible = { peer: { id: 's2', userId: 'u2', statusBox: 'box-2', sharedFolder: true } as Peer, roomId: 'r1' } as SpacePresence;
    const shown = { peer: { id: 's1', userId: 'u1', statusBox: 'box-1', sharedFolder: true } as Peer, roomId: null } as SpacePresence;
    const statuses = new Map([
      [statusKey(invisible.peer), { status: 'invisible' as const, customStatus: null }],
      [statusKey(shown.peer), { status: 'online' as const, customStatus: null }],
    ]);
    expect([...browsableUserIds([shown, invisible], statuses, 'me', new Set(['s2']), false, null)]).toEqual(['u1']);
    expect([...browsableUserIds([shown, invisible], statuses, 'me', new Set(['s2']), false, 'r1')]).toEqual(['u1', 'u2']);
  });
});

describe('takeCatalogSlot', () => {
  it('charges each requester on their own window and refills it once it lapses', () => {
    const ledger = new Map<string, RateWindow>();
    for (let i = 0; i < CATALOG_REQUESTS_PER_MINUTE; i += 1) expect(takeCatalogSlot(ledger, 'u1', 1000)).toBe(true);
    expect(takeCatalogSlot(ledger, 'u1', 1000)).toBe(false);
    expect(takeCatalogSlot(ledger, 'u2', 1000)).toBe(true);
    expect(takeCatalogSlot(ledger, 'u1', 60_999)).toBe(false);
    expect(takeCatalogSlot(ledger, 'u1', 61_000)).toBe(true);
  });
});
