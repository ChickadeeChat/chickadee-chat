// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ledgerStatement, moveStatement, type ServerMessage, type SpaceInfo } from '@chickadee/shared';
import { signedBy } from './identity';
import { PEER_BOXES, type SeenPeer } from './peerBoxes';
import type { OutboxMessage } from './outbox';
import { newIdentity } from './testIdentity';

// The settings store reads window.chickadee at module load, so the bridge is stubbed before the dynamic imports.
let move: typeof import('./spaceMove');
let settings: typeof import('./settings');
let room: typeof import('./currentRoom');
let presence: typeof import('./presence');
let modals: typeof import('./modals');
let toasts: typeof import('./toasts');
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;
let crypto_: typeof import('./chatCrypto');
/** The owner's client: its own copy of the module, so its own identity, apart from the one under test. */
let others: typeof import('./chatCrypto');

const [me, owner, ada] = await Promise.all([newIdentity(), newIdentity(), newIdentity()]);
const ME = me.userId;
const OWNER = owner.userId;
const SELF_SESSION = 'peer-me';
const OLD = 'friday-abcde';
const ROOMS = [{ id: 'general', label: 'General', icon: 'hash' }];
const BEFORE: SpaceInfo = { id: 'before-aaaaa', name: 'Before', rooms: [] };
const AFTER: SpaceInfo = { id: 'after-bbbbb', name: 'After', rooms: [] };

let KEY: string;
let BODY: { spaceId: string; spaceKey: string; name: string };
let mine: string;
let eveBox: string;
let OLD_SPACE: SpaceInfo;

const clearHistory = vi.fn();
const sent: OutboxMessage[] = [];
let stop: () => void;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME, identitySeed: me.seed }, saveSettings: vi.fn(), chatHistory: { clear: clearHistory } } satisfies BridgeStub as unknown as typeof window.chickadee;
  move = await import('./spaceMove');
  settings = await import('./settings');
  room = await import('./currentRoom');
  presence = await import('./presence');
  modals = await import('./modals');
  toasts = await import('./toasts');
  ({ subscribeOutbox } = await import('./outbox'));
  crypto_ = await import('./chatCrypto');
  vi.resetModules();
  others = await import('./chatCrypto');

  KEY = crypto_.newSpaceKey();
  BODY = { spaceId: 'fresh-start-vwxyz', spaceKey: crypto_.newSpaceKey(), name: 'Fresh Start' };
  mine = await crypto_.publishedWhisperKey(KEY, OLD, me);
  eveBox = await crypto_.sealBytes(await crypto_.spaceLineKey(KEY, OLD), crypto_.peerAad('name', OLD, 'user-eve'), PEER_BOXES.name.encode('Eve')!);
  OLD_SPACE = {
    id: OLD,
    name: 'Friday',
    rooms: ROOMS,
    spaceKey: KEY,
    ownerId: OWNER,
    pending: ['name'],
    locked: true,
    sharedFoldersOff: true,
    bannedUsers: [{ userId: 'user-eve', nameBox: eveBox }],
    bannerDataUrl: 'data:image/webp;base64,AAA',
  };
});

/** A member as their own client publishes them: their whisper key, which the module under test verifies. */
const seatOwner = async (): Promise<void> => {
  const peer = { id: 'peer-owner', userId: OWNER, displayName: OWNER, status: 'online', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, OLD, owner) } as SeenPeer;
  presence.writePresence((p) => ({ ...p, status: 'connected', selfId: SELF_SESSION, spacePresence: [{ peer, roomId: null }] }));
};

beforeEach(async () => {
  settings.writeSettings({
    spaces: [BEFORE, OLD_SPACE, AFTER],
    activeSpaceId: OLD,
    movedFromSpaces: [],
    sharedFolderSpaces: { [OLD]: 'trusted' },
    whisperThreadPrefs: { [`${OLD}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } },
  });
  presence.resetPresence();
  await seatOwner();
  room.resetCurrentRoom();
  room.joinRoom('general');
  modals.resetModals();
  toasts.resetToasts();
  clearHistory.mockClear();
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

/** The owner's move as the server relays it: sealed by the owner's client, wrapped for this session, and signed. */
const moveFrom = async (body: object, userId = OWNER, sig?: string): Promise<Extract<ServerMessage, { type: 'space-moved' }>> => {
  const me = await others.verifiedWhisperKey(KEY, OLD, ME, mine);
  const sealed = await others.sealWhisper(OLD, 'm1', others.moveAad(OLD, 'm1', userId), body, [{ sessionId: SELF_SESSION, key: me!, published: mine }]);
  return { type: 'space-moved', from: 'peer-owner', userId, mid: 'm1', ...sealed, sig: sig ?? (await owner.sign(moveStatement(OLD))) };
};

const dropped = (): void => expect(console.warn).toHaveBeenCalled();
const moved = (): void => expect(toasts.readToasts().map((t) => t.text)).toEqual(['Space moved to Fresh Start']);

describe('receiveSpaceMove', () => {
  it('opens the owner\'s sealed move and replaces the Space in place, keeping the room and every carried field', async () => {
    modals.openModal({ kind: 'spaceSettings', spaceId: OLD });
    await move.receiveSpaceMove(await moveFrom(BODY));
    moved();

    const { pending: _p, locked: _l, bannedUsers: _b, ...carried } = OLD_SPACE;
    const spaces = settings.readSetting('spaces');
    expect(spaces.map((s) => s.id)).toEqual([BEFORE.id, BODY.spaceId, AFTER.id]);
    expect(spaces[1]).toMatchObject({ ...carried, id: BODY.spaceId, name: BODY.name, spaceKey: BODY.spaceKey });
    expect(settings.readSetting('activeSpaceId')).toBe(BODY.spaceId);
    expect(room.readCurrentRoom()).toBe('general');
    expect(settings.readSetting('sharedFolderSpaces')).toEqual({ [BODY.spaceId]: 'trusted' });
    expect(settings.readSetting('whisperThreadPrefs')).toEqual({ [`${BODY.spaceId}\0a|b`]: { muted: true }, [`${AFTER.id}\0a|b`]: { name: 'kept' } });
    expect(move.spaceMovedFrom(BODY.spaceId)).toBe(OLD);
    expect(move.movedAway(OLD)).toBe(true);
    expect(settings.readSetting('movedFromSpaces')).toEqual([{ spaceId: OLD, ownerId: OWNER, sig: expect.any(String) }]);
    expect(clearHistory).not.toHaveBeenCalled();
    expect(modals.readOpenModal()).toEqual({ kind: 'spaceSettings', spaceId: BODY.spaceId });
  });

  it('keeps the hand-overs its record holds with the mark, and starts the new Space without them', async () => {
    const ownerChain = [{ gen: 1, ownerId: OWNER, sig: 's'.repeat(86) }];
    settings.writeSetting('spaces', [BEFORE, { ...OLD_SPACE, ownerChain }, AFTER]);
    await move.receiveSpaceMove(await moveFrom(BODY));
    moved();
    expect(settings.readSetting('movedFromSpaces')).toEqual([{ spaceId: OLD, ownerId: OWNER, sig: expect.any(String), ownerChain }]);
    expect(settings.readSetting('spaces')[1]!.ownerChain).toBeUndefined();
  });

  it('seals the banned users\' names again under the new Space id and key', async () => {
    await move.receiveSpaceMove(await moveFrom(BODY));
    moved();

    const [eve] = settings.readSetting('spaces')[1]!.bannedUsers!;
    const bytes = await crypto_.openBytes(await crypto_.spaceLineKey(BODY.spaceKey, BODY.spaceId), crypto_.peerAad('name', BODY.spaceId, 'user-eve'), eve!.nameBox);
    expect(eve!.userId).toBe('user-eve');
    expect(PEER_BOXES.name.decode(bytes!)).toEqual({ displayName: 'Eve' });
  });

  it('drops a body the owner could not have minted, or one naming a Space we already hold', async () => {
    for (const body of [
      {},
      { ...BODY, spaceId: OLD },
      { ...BODY, spaceId: 'Not An Id' },
      { ...BODY, spaceKey: 'short' },
      { ...BODY, name: '   ' },
    ]) {
      vi.mocked(console.warn).mockClear();
      await move.receiveSpaceMove(await moveFrom(body));
      dropped();
      expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    }
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it('refuses a move naming a Space we already hold', async () => {
    // Refused after its names re-seal, which warns nothing: only the move's own promise says it is done.
    await move.receiveSpaceMove(await moveFrom({ ...BODY, spaceId: AFTER.id }));
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it("drops a move the owner's signature does not cover", async () => {
    for (const sig of [await ada.sign(moveStatement(OLD)), await owner.sign(moveStatement(AFTER.id)), '']) {
      vi.mocked(console.warn).mockClear();
      await move.receiveSpaceMove(await moveFrom(BODY, OWNER, sig));
      dropped();
    }
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    expect(settings.readSetting('movedFromSpaces')).toEqual([]);
  });

  it('drops a move from a non-owner', async () => {
    await move.receiveSpaceMove(await moveFrom(BODY, 'user-bob'));
    dropped();
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });

  it('drops a move whose Space was left while it opened', async () => {
    const msg = await moveFrom(BODY);
    const pending = move.receiveSpaceMove(msg);
    settings.writeSetting('activeSpaceId', AFTER.id);
    await pending;
    dropped();
    expect(settings.readSetting('spaces').map((s) => s.id)).toEqual([BEFORE.id, OLD, AFTER.id]);
  });
});

describe('moveSpace', () => {
  const own = (): void => settings.writeSetting('spaces', [BEFORE, { ...OLD_SPACE, ownerId: ME }, AFTER]);

  it('sends the sealed move, then moves the owner under the new name', async () => {
    own();
    const adaPeer = { id: 'peer-ada', userId: ada.userId, displayName: 'ada', status: 'online', whispersOff: false, whisperKey: await others.publishedWhisperKey(KEY, OLD, ada) } as SeenPeer;
    presence.writePresence((p) => ({ ...p, spacePresence: [{ peer: adaPeer, roomId: null }] }));
    await move.moveSpace('  Fresh Start  ');

    expect(sent).toEqual([{ type: 'move-space', mid: expect.any(String), box: expect.any(String), keys: { 'peer-ada': expect.any(String) }, sig: expect.any(String) }]);
    const { sig } = sent[0] as { sig: string };
    expect(await signedBy(ME, moveStatement(OLD), sig)).toBe(true);
    expect(settings.readSetting('movedFromSpaces')).toEqual([{ spaceId: OLD, ownerId: ME, sig }]);
    const next = settings.readSetting('spaces')[1]!;
    expect(next).toMatchObject({ name: 'Fresh Start', ownerId: ME });
    expect(next.id).toMatch(/^[a-z0-9]{16}$/);
    expect(next.boxes).toBeDefined();
    expect(settings.readSetting('activeSpaceId')).toBe(next.id);
    expect(clearHistory).not.toHaveBeenCalled();
  });

  it('signs the backup grants into a ledger for the new id, leaving the lock behind', async () => {
    const hosts = [{ userId: ME, fp: 'm'.repeat(43) }, { userId: ada.userId, fp: 'a'.repeat(43) }];
    settings.writeSetting('spaces', [BEFORE, { ...OLD_SPACE, ownerId: ME, ledger: { gen: 0, rev: 5, hosts, bans: [], switches: { locked: true }, sig: 's'.repeat(86) } }, AFTER]);
    await move.moveSpace('Fresh Start');
    const next = settings.readSetting('spaces')[1]!;
    expect(next.ledger).toMatchObject({ gen: 0, hosts, switches: { locked: false } });
    expect(await signedBy(ME, ledgerStatement(next.id, next.ledger!), next.ledger!.sig)).toBe(true);
  });

  it('does nothing for a non-owner, a Space not live, or a blank name', async () => {
    await move.moveSpace('Fresh Start');
    own();
    await move.moveSpace(' ');
    presence.writePresence((p) => ({ ...p, status: 'connecting' }));
    await move.moveSpace('Fresh Start');
    expect(sent).toEqual([]);
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
  });

  it('sends nothing when the Space stopped being live while it sealed', async () => {
    own();
    const pending = move.moveSpace('Fresh Start');
    presence.writePresence((p) => ({ ...p, status: 'connecting' }));
    await pending;
    expect(sent).toEqual([]);
    expect(settings.readSetting('activeSpaceId')).toBe(OLD);
  });
});
