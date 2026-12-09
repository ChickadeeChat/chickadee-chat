import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type AddressInfo } from 'node:net';
import type { WebSocket } from 'ws';
import type { ServerMessage, SpaceOwnerField } from '@chickadee/shared';
import { resetState, serverInfo, spaceBanners, spaceNames, spaceNotes, spaceOwners, spaceUiAccents } from './state';
import { startSignalingServer, type RunningSignalingServer } from './server';
import { FakeSocket, TEST_BOX, TEST_ROOMS, TEST_SPACE as SPACE, deliver, deliverJoin, member, nameBoxOf, type Member } from './handlers/sessionFakes';

type Case = {
  set: (box: string | null) => object;
  state: ServerMessage['type'];
  key: 'spaceNameBox' | 'bannerBox' | 'uiAccentBox' | 'noteBox';
  restore: 'join' | 'owner-seed';
  clearable: boolean;
  /** Whether the setter itself receives the state message. */
  sender: boolean;
  held: () => string | null | undefined;
  expected: (box: string | null) => object;
};

const CASES = {
  name: {
    set: (box) => ({ type: 'rename-space', spaceId: SPACE, box }),
    state: 'space-renamed',
    key: 'spaceNameBox',
    restore: 'owner-seed',
    clearable: false,
    sender: false, // a rename skips its sender today
    held: () => spaceNames.get(SPACE),
    expected: (box) => ({ type: 'space-renamed', spaceId: SPACE, box }),
  },
  bannerDataUrl: {
    set: (box) => ({ type: 'set-banner', box }),
    state: 'banner-state',
    key: 'bannerBox',
    restore: 'join',
    clearable: true,
    sender: true,
    held: () => spaceBanners.get(SPACE),
    expected: (box) => ({ type: 'banner-state', spaceId: SPACE, box, updatedBy: 'user-ada' }),
  },
  uiAccentColor: {
    set: (box) => ({ type: 'set-space-ui-accent', box }),
    state: 'space-ui-accent-state',
    key: 'uiAccentBox',
    restore: 'join',
    clearable: true,
    sender: true,
    held: () => spaceUiAccents.get(SPACE),
    expected: (box) => ({ type: 'space-ui-accent-state', spaceId: SPACE, box, updatedBy: 'user-ada' }),
  },
  note: {
    set: (box) => ({ type: 'set-space-note', box }),
    state: 'space-note-state',
    key: 'noteBox',
    restore: 'owner-seed',
    clearable: true,
    sender: true,
    held: () => spaceNotes.get(SPACE),
    expected: (box) => ({ type: 'space-note-state', spaceId: SPACE, box, updatedBy: 'user-ada' }),
  },
} satisfies Record<SpaceOwnerField, Case>;

const BOX2 = nameBoxOf('second');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function owner(): Member {
  spaceOwners.set(SPACE, 'user-ada');
  return member('ada');
}

function join(extra: object = {}): FakeSocket {
  const fake = new FakeSocket();
  deliverJoin(fake as unknown as WebSocket, { type: 'join', spaceId: SPACE, room: 'general', nameBox: nameBoxOf('joiner'), userId: 'user-joiner', rooms: TEST_ROOMS, ...extra });
  return fake;
}

const welcomeOf = (fake: FakeSocket) => fake.first('welcome') as unknown as Record<string, unknown>;

let server: RunningSignalingServer | undefined;
afterEach(async () => {
  serverInfo.backup = () => false;
  await server?.close();
  server = undefined;
  resetState();
});

describe.each(Object.entries(CASES) as [SpaceOwnerField, Case][])('owner field %s', (_field, c) => {
  it('stores the owner\'s set and tells the others, the sender too where it does', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(ada, c.set(TEST_BOX));
    expect(c.held()).toBe(TEST_BOX);
    expect(bob.fake.of(c.state)).toEqual([c.expected(TEST_BOX)]);
    expect(ada.fake.of(c.state)).toEqual(c.sender ? [c.expected(TEST_BOX)] : []);
  });

  it('ignores a non-owner\'s set', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(bob, c.set(TEST_BOX));
    expect(c.held()).toBeUndefined();
    expect(ada.fake.has(c.state) || bob.fake.has(c.state)).toBe(false);
  });

  it('ignores the owner\'s set on a backup host', () => {
    serverInfo.backup = (id) => id === SPACE;
    const ada = owner();
    const bob = member('bob');
    deliver(ada, c.set(TEST_BOX));
    expect(c.held()).toBeUndefined();
    expect(ada.fake.has(c.state) || bob.fake.has(c.state)).toBe(false);
  });

  it('welcomes a fresh joiner with the box, and with a record of none by its kind', () => {
    const ada = owner();
    const bare = welcomeOf(join({ userId: 'user-first' }));
    if (c.restore === 'join') expect(bare[c.key]).toBeNull();
    else expect(c.key in bare).toBe(false);
    deliver(ada, c.set(TEST_BOX));
    expect(welcomeOf(join({ userId: 'user-second' }))[c.key]).toBe(TEST_BOX);
  });

  if (c.clearable) {
    it('clears on a null box, broadcasts it and welcomes with null', () => {
      const ada = owner();
      const bob = member('bob');
      deliver(ada, c.set(TEST_BOX));
      bob.fake.sent.length = 0;
      deliver(ada, c.set(null));
      expect(c.held()).toBeNull();
      expect(bob.fake.of(c.state)).toEqual([c.expected(null)]);
      expect(welcomeOf(join())[c.key]).toBeNull();
    });
  } else {
    it('cannot be cleared: a set with no box changes nothing and tells nobody', () => {
      const ada = owner();
      const bob = member('bob');
      deliver(ada, c.set(TEST_BOX));
      ada.fake.sent.length = 0;
      bob.fake.sent.length = 0;
      deliver(ada, c.set(null));
      expect(c.held()).toBe(TEST_BOX);
      expect(ada.fake.has(c.state) || bob.fake.has(c.state)).toBe(false);
    });
  }

  it('is snapshotted, forgotten and seeded back by the in-app server', async () => {
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;
    deliver(owner(), c.set(TEST_BOX));
    expect(server.snapshot(SPACE)![c.key]).toBe(TEST_BOX);
    server.forget(SPACE);
    expect(server.snapshot(SPACE)![c.key]).toBeUndefined();
    server.seed([{ id: SPACE, ownerId: 'user-ada', rooms: [], fallbackUrls: [], [c.key]: TEST_BOX }]);
    expect(server.snapshot(SPACE)![c.key]).toBe(TEST_BOX);
  });

  if (c.restore === 'join') {
    it('is adopted silently from a join where the server holds no record, and the first copy stays', () => {
      const ada = owner();
      const bob = member('bob');
      const first = join({ userId: 'user-first', [c.key]: TEST_BOX });
      expect(c.held()).toBe(TEST_BOX);
      expect(welcomeOf(first)[c.key]).toBe(TEST_BOX);
      const second = join({ userId: 'user-second', [c.key]: BOX2 });
      expect(c.held()).toBe(TEST_BOX);
      expect(welcomeOf(second)[c.key]).toBe(TEST_BOX);
      for (const fake of [ada.fake, bob.fake, first, second]) expect(fake.has(c.state)).toBe(false);
    });
  } else {
    it('is adopted from the owner\'s seed only, announced to the Space, and the first copy stays', () => {
      const ada = owner();
      const bob = member('bob');
      const seed = (box: string) => ({ type: 'seed-moderation', fallbackUrls: [], [c.key]: box });
      deliver(bob, seed(TEST_BOX));
      expect(c.held()).toBeUndefined();
      expect(ada.fake.has(c.state) || bob.fake.has(c.state)).toBe(false);
      deliver(ada, seed(TEST_BOX));
      expect(c.held()).toBe(TEST_BOX);
      expect(bob.fake.of(c.state)).toEqual([c.expected(TEST_BOX)]);
      deliver(ada, seed(BOX2));
      expect(c.held()).toBe(TEST_BOX);
      expect(bob.fake.of(c.state)).toHaveLength(1);
    });
  }
});
