import { describe, expect, it } from 'vitest';
import type { Peer, SpacePresence } from '@chickadee/shared';
import {
  CATALOG_REQUESTS_PER_MINUTE,
  audienceFor,
  authorizeRequester,
  noticeTargets,
  pickedUserIds,
  takeCatalogSlot,
  type RateWindow,
} from './sharedFolderPolicy';

describe('audienceFor', () => {
  it('reads a Space the user set, and Off for anything else', () => {
    const spaces = { a: 'everyone', b: 'picked', c: 'friends', d: 1 };
    expect(audienceFor(spaces, 'a')).toBe('everyone');
    expect(audienceFor(spaces, 'b')).toBe('picked');
    for (const id of ['c', 'd', 'missing', 'toString']) expect(audienceFor(spaces, id), id).toBeUndefined();
    expect(audienceFor(spaces, null)).toBeUndefined();
    for (const bad of [null, undefined, 'everyone', 7]) expect(audienceFor(bad, 'a')).toBeUndefined();
  });
});

describe('pickedUserIds', () => {
  it('keeps the ids of well-formed entries only', () => {
    expect([...pickedUserIds([{ userId: 'u1', displayName: 'A' }, { userId: 2 }, null, 'u3', { userId: 'u4' }])]).toEqual(['u1', 'u4']);
    expect(pickedUserIds('u1').size).toBe(0);
  });
});

describe('authorizeRequester', () => {
  const base = { live: true, spaceOff: false, audience: 'everyone' as const, picked: new Set<string>(), requesterUserId: 'u1' };

  it('admits anyone in an Everyone Space', () => {
    expect(authorizeRequester(base)).toBe('ok');
  });

  it('admits only picked people in a Picked Space', () => {
    expect(authorizeRequester({ ...base, audience: 'picked' })).toBe('denied');
    expect(authorizeRequester({ ...base, audience: 'picked', picked: new Set(['u1']) })).toBe('ok');
  });

  it('says off, not denied, whenever sharing itself is off here', () => {
    expect(authorizeRequester({ ...base, live: false })).toBe('off');
    expect(authorizeRequester({ ...base, spaceOff: true, picked: new Set(['u1']) })).toBe('off');
    expect(authorizeRequester({ ...base, audience: undefined })).toBe('off');
  });
});

const presence = (id: string, userId: string, leftAt?: number): SpacePresence =>
  ({ peer: { id, userId } as Peer, roomId: null, ...(leftAt === undefined ? {} : { leftAt }) }) as SpacePresence;

describe('noticeTargets', () => {
  it('names the online picked members by session, never yourself or anyone offline', () => {
    const list = [presence('s3', 'u3'), presence('s1', 'u1'), presence('s2', 'u2', 5), presence('me-s', 'me'), presence('s4', 'u4')];
    const targets = noticeTargets(list, 'me', new Set(['u1', 'u2', 'u3', 'me']));
    expect(targets.sessionIds).toEqual(['s1', 's3']);
    expect(targets.key).toBe('s1,s3');
  });

  it('keeps the same key however the presence list is ordered', () => {
    const picked = new Set(['u1', 'u3']);
    const a = noticeTargets([presence('s1', 'u1'), presence('s3', 'u3')], 'me', picked);
    const b = noticeTargets([presence('s3', 'u3'), presence('s1', 'u1')], 'me', picked);
    expect(a.key).toBe(b.key);
  });

  it('changes the key when a picked member reconnects under a new session', () => {
    const picked = new Set(['u1']);
    expect(noticeTargets([presence('s1', 'u1')], 'me', picked).key).not.toBe(
      noticeTargets([presence('s9', 'u1')], 'me', picked).key,
    );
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
