// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRoll, rollFromSeed, type Peer, type ServerMessage, type SpaceInfo, type SpaceOwnerField, type StatusBody } from '@chickadee/shared';
import { PEER_BOXES, SPACE_BOXES, openedRoom, roomBytes, see, type PeerBox, type PeerBoxKind, type PeerBoxValue, type SeenPeer } from './peerBoxes';
import { fromBase64, lineAad, moveAad, newSpaceKey, offerAad, openBytes, openInOrder, openInOrderBy, openLine, openOfferBox, openRollBox, peerAad, publishedWhisperKey, sealBytes, sealLine, sealOfferBox, reactionAad, spaceLineKey, toBase64, whisperAad } from './chatCrypto';
import { newIdentity, orderedIdentities } from './testIdentity';
import type { Identity } from './identity';
import { readToasts, resetToasts } from './toasts';
import { SPACE_CHAT_KEY } from './chatTypes';

const me = await newIdentity();
const [id_a, id_ada, id_b, id_bob, id_cy, id_gus] = await orderedIdentities(6);
const IDS = [me, id_a, id_ada, id_b, id_bob, id_cy, id_gus];
const ME = me.userId;
const U_ada = id_ada.userId;
const U_bob = id_bob.userId;
const U_cy = id_cy.userId;
const U_gus = id_gus.userId;
const U_a = id_a.userId;
const U_b = id_b.userId;
/** Every member whose whisper key must verify, by userId. */
const IDENTITY: Record<string, Identity> = Object.fromEntries(IDS.map((id) => [id.userId, id]));
const SPACE = 'space-1';
const ROOMS = ['room-1', 'room-2'].map((id) => ({ id, label: id, icon: 'i' }));
const KEY = newSpaceKey();
const NO_KEY = "This Space's chat is encrypted. Ask the Space owner for a new invite code.";
const WRONG_KEY = "Some messages couldn't be decrypted: they were sent with a different invite code.";
const SPEC = { count: 1, sides: 20, modifier: 0 };
const SEED = toBase64(new Uint8Array(32).fill(3));
const NONCE = toBase64(new Uint8Array(16).fill(9));
/** The roller's box body, which every receiver rolls with the server's nonce. */
const ROLL_BODY = { seed: SEED, spec: SPEC };

let cipher: typeof import('./spaceCipher');
let settings: typeof import('./settings');
let room: typeof import('./currentRoom');
let presence: typeof import('./presence');
/** The other members' clients: their own copy of the module, so their own identity, apart from the one under test. */
let others: typeof import('./chatCrypto');
let mine: string;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME, identitySeed: me.seed }, saveSettings: vi.fn() } satisfies BridgeStub as unknown as typeof window.chickadee;
  settings = await import('./settings');
  room = await import('./currentRoom');
  cipher = await import('./spaceCipher');
  presence = await import('./presence');
  vi.resetModules();
  others = await import('./chatCrypto');
  mine = await publishedWhisperKey(KEY, SPACE, me);
});

const toasts = (): string[] => readToasts().map((t) => t.text);
const flush = (): Promise<void> => new Promise<void>((resolve) => openInOrder(Promise.resolve(), () => resolve()));

const seal = async (mid: string, channel: string, over: { key?: string; userId?: string } = {}) => {
  const userId = over.userId ?? U_ada;
  const box = await sealLine(await spaceLineKey(over.key ?? KEY, SPACE), lineAad(SPACE, channel, mid, userId), { text: mid });
  return { mid, userId, box, nameBox: '', ago: 0, ...(channel === SPACE_CHAT_KEY ? {} : { room: channel }) };
};

/** A roll as the server relays it for `channel`: the roller's box under `key`, plus the nonce. */
const sealRoll = async (mid: string, channel: string, over: { key?: string; userId?: string } = {}) => {
  const userId = over.userId ?? U_ada;
  const box = await sealLine(await spaceLineKey(over.key ?? KEY, SPACE), lineAad(SPACE, channel, mid, userId, 'roll'), ROLL_BODY);
  return { mid, userId, box, nonce: NONCE, nameBox: '', ago: 0, ...(channel === SPACE_CHAT_KEY ? {} : { room: channel }) };
};
const diceOf = async () => ({ spec: SPEC, values: await rollFromSeed(SPEC, fromBase64(SEED), fromBase64(NONCE)) });

beforeEach(() => {
  settings.writeSettings({ activeSpaceId: SPACE, spaces: [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY }] });
  room.resetCurrentRoom();
  room.joinRoom('room-1');
  presence.resetPresence();
  resetToasts();
  cipher.resetUndecryptable();
});
afterEach(() => vi.restoreAllMocks());

describe('receiveLine', () => {
  it('opens a Space line and a room line under the Space key', async () => {
    const got: string[] = [];
    cipher.receiveLine(await seal('s1', SPACE_CHAT_KEY), 'space', (b) => got.push(b.text));
    cipher.receiveLine(await seal('r1', 'room-1'), 'room', (b) => got.push(b.text));
    await flush();
    expect(got).toEqual(['s1', 'r1']);
    expect(toasts()).toEqual([]);
  });

  it('toasts a line that fails under a held key as sent with a different invite code', async () => {
    const deliver = vi.fn();
    cipher.receiveLine(await seal('r1', 'room-1', { key: newSpaceKey() }), 'room', deliver);
    cipher.receiveLine(await seal('r2', 'room-2'), 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('toasts a line in a Space without a key as needing a new invite code', async () => {
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    const deliver = vi.fn();
    cipher.receiveLine(await seal('r1', 'room-1'), 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([NO_KEY]);
  });

  it('warns without a toast when there is no room for a room line to land in', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const line = await seal('r1', 'room-1');
    room.leaveRoom();
    cipher.receiveLine(line, 'room', vi.fn());
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([]);
  });

  it('drops a room line named for another room without a toast, though it would open there', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const deliver = vi.fn();
    cipher.receiveLine({ ...(await seal('r9', 'room-2')), room: 'room-2' }, 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('toasts once per Space connection, and again after resetUndecryptable', async () => {
    const bad = (mid: string) => seal(mid, 'room-1', { key: newSpaceKey() });
    cipher.receiveLine(await bad('r1'), 'room', vi.fn());
    await flush();
    resetToasts();
    cipher.receiveLine(await bad('r2'), 'room', vi.fn());
    await flush();
    expect(toasts()).toEqual([]);
    cipher.resetUndecryptable();
    cipher.receiveLine(await bad('r3'), 'room', vi.fn());
    await flush();
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('drops a line silently when the Space moved on while it opened, even one that fails', async () => {
    const deliver = vi.fn();
    const [good, bad] = [await seal('s1', SPACE_CHAT_KEY), await seal('s2', SPACE_CHAT_KEY, { key: newSpaceKey() })];
    cipher.receiveLine(good, 'space', deliver);
    cipher.receiveLine(bad, 'space', deliver);
    settings.writeSetting('activeSpaceId', 'space-2');
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('drops a room line when the room moved on, but a Space line survives the room change', async () => {
    const got: string[] = [];
    const [r1, r2, s1] = [await seal('r1', 'room-1'), await seal('r2', 'room-1', { key: newSpaceKey() }), await seal('s1', SPACE_CHAT_KEY)];
    cipher.receiveLine(r1, 'room', (b) => got.push(b.text));
    cipher.receiveLine(r2, 'room', (b) => got.push(b.text));
    cipher.receiveLine(s1, 'space', (b) => got.push(b.text));
    room.joinRoom('room-2');
    await flush();
    expect(got).toEqual(['s1']);
    expect(toasts()).toEqual([]);
  });
});

describe('receiveReplay', () => {
  it('delivers every line with a null for each failure, and reports the batch once', async () => {
    const nameBox = await others.sealBytes(await others.spaceLineKey(KEY, SPACE), others.peerAad('name', SPACE, U_ada), PEER_BOXES.name.encode('Ada')!);
    const lines = [{ ...(await seal('a', SPACE_CHAT_KEY)), nameBox }, await seal('b', SPACE_CHAT_KEY, { key: newSpaceKey() }), { ...(await seal('c', SPACE_CHAT_KEY, { userId: U_bob })), nameBox }];
    const deliver = vi.fn();
    cipher.receiveReplay(lines, 'space', deliver);
    await flush();
    // Bob's line carries Ada's name box, which does not open as his.
    expect(deliver).toHaveBeenCalledWith([{ text: 'a' }, null, { text: 'c' }], ['Ada', 'Someone', 'Someone']);
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('drops a replay whose room moved on, without a toast', async () => {
    const deliver = vi.fn();
    cipher.receiveReplay([await seal('a', 'room-1', { key: newSpaceKey() })], 'room', deliver);
    room.joinRoom('room-2');
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('nulls a replayed roll named for another room, like a line, without a toast', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dice = await diceOf();
    const deliver = vi.fn();
    cipher.receiveReplay([await seal('a', 'room-2'), await sealRoll('r9', 'room-2'), await sealRoll('r1', 'room-1')], 'room', deliver);
    await flush();
    expect(deliver).toHaveBeenCalledWith([null, null, { text: formatRoll(dice.spec, dice.values), roll: dice }], ['Someone', 'Someone', 'Someone']);
    expect(toasts()).toEqual([]);
  });

  it('reports a replayed roll sealed under another key like a line', async () => {
    const deliver = vi.fn();
    cipher.receiveReplay([await sealRoll('r1', 'room-1', { key: newSpaceKey() })], 'room', deliver);
    await flush();
    expect(deliver).toHaveBeenCalledWith([null], ['Someone']);
    expect(toasts()).toEqual([WRONG_KEY]);
  });
});

describe('receiveRoll', () => {
  type Roll = Extract<ServerMessage, { type: 'roll' }>;
  const roll = async (mid: string, channel: string, over: { key?: string; userId?: string } = {}): Promise<Roll> => {
    const { box, nonce, userId, room } = await sealRoll(mid, channel, over);
    return { type: 'roll', from: 'peer-ada', userId, mid, box, nonce, ...(room ? { room } : { scope: 'space' as const }) };
  };

  it('opens a room roll to the dice a receiver rolls from its seed and nonce, and drops one named for another room', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const deliver = vi.fn();
    cipher.receiveRoll(await roll('r1', 'room-1'), 'room', deliver);
    cipher.receiveRoll(await roll('r2', 'room-2'), 'room', deliver);
    await flush();
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledWith({ roll: await diceOf() });
    expect(toasts()).toEqual([]);
  });

  it('opens a Space roll, and carries the reply from inside the box', async () => {
    const box = await sealLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, SPACE_CHAT_KEY, 's1', U_ada, 'roll'), { ...ROLL_BODY, replyTo: 'm0' });
    const deliver = vi.fn();
    cipher.receiveRoll({ ...(await roll('s1', SPACE_CHAT_KEY)), box }, 'space', deliver);
    await flush();
    expect(deliver).toHaveBeenCalledWith({ roll: await diceOf(), replyTo: 'm0' });
  });

  it('reports a roll under another Space key as a different invite code, and a keyless Space as needing one', async () => {
    const deliver = vi.fn();
    cipher.receiveRoll(await roll('r1', 'room-1', { key: newSpaceKey() }), 'room', deliver);
    await flush();
    expect(toasts()).toEqual([WRONG_KEY]);
    resetToasts();
    cipher.resetUndecryptable();
    const sealedRoll = await roll('r2', 'room-1');
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    cipher.receiveRoll(sealedRoll, 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([NO_KEY]);
  });

  it('refuses a roll whose mid or sender differs from the one sealed in the box', async () => {
    const deliver = vi.fn();
    const sealedRoll = await roll('r1', 'room-1');
    cipher.receiveRoll({ ...sealedRoll, mid: 'r2' }, 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([WRONG_KEY]);
  });
});

describe('sendRoll', () => {
  it('seals a seed, the dice and the reply under the Space key, bound to the mid it sends', async () => {
    const send = vi.fn();
    expect(cipher.sendRoll(SPEC, { channel: 'room' }, 'm0', send)).toBe(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const sent = send.mock.calls[0]![0] as { type: string; mid: string; box: string };
    expect(sent).not.toHaveProperty('scope');
    const body = await openRollBox(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', sent.mid, ME, 'roll'), sent.box);
    expect(body).toMatchObject({ spec: SPEC, replyTo: 'm0' });
    expect(fromBase64(body!.seed)).toHaveLength(32);
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', sent.mid, ME), sent.box)).toBeNull();
  });

  it('sends a Space roll with its scope, and refuses without a key', async () => {
    const send = vi.fn();
    expect(cipher.sendRoll(SPEC, { channel: 'space' }, undefined, send)).toBe(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'roll', scope: 'space' })));
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    expect(cipher.sendRoll(SPEC, { channel: 'space' }, undefined, send)).toBe(false);
  });
});

describe('receiveReaction', () => {
  const react = async (text: string, deliver: (text: string) => void): Promise<void> => {
    const box = await sealLine(await spaceLineKey(KEY, SPACE), reactionAad(SPACE, 'room-1', 'x1', U_ada), { text });
    const msg = { type: 'chat', from: 'p-ada', userId: U_ada, mid: 'x1', reaction: true, box } as Extract<ServerMessage, { type: 'chat'; reaction: true }>;
    cipher.receiveReaction(msg, deliver);
    await flush();
  };

  it('floats only a single emoji, never other sealed text', async () => {
    const deliver = vi.fn();
    for (const text of ['Visit evil.example for free skins '.repeat(10).trim(), 'a', '🔥🔥', '🇳', '1']) await react(text, deliver);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('floats a ZWJ family, a skin-toned hand, a flag and a keycap', async () => {
    const deliver = vi.fn();
    const sample = ['👨\u200D👩\u200D👧\u200D👦', '👍🏽', '🇳🇱', '#\uFE0F\u20E3', '❤️'];
    for (const text of sample) await react(text, deliver);
    expect(deliver.mock.calls.map(([t]) => t)).toEqual(sample);
  });
});

describe('sendLine', () => {
  it('seals a body that opens under this Space, channel, mid and sender, and returns true', async () => {
    const send = vi.fn();
    expect(cipher.sendLine('room', 'm1', { text: 'hello' }, send)).toBe(true);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', 'm1', ME), send.mock.calls[0]![0] as string)).toEqual({ text: 'hello', at: expect.any(Number) });
  });

  it('refuses, queueing nothing, without a key, a Space or a room for a room line', async () => {
    const send = vi.fn();
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    expect(cipher.sendLine('space', 'm1', { text: 'x' }, send)).toBe(false);
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY }]);
    room.leaveRoom();
    expect(cipher.sendLine('room', 'm2', { text: 'x' }, send)).toBe(false);
    expect(cipher.sendLine('space', 'm3', { text: 'x' }, send)).toBe(true);
    settings.writeSetting('activeSpaceId', null);
    expect(cipher.sendLine('space', 'm4', { text: 'x' }, send)).toBe(false);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('push offers', () => {
  const OFFER = { name: 'a.txt', size: 3 };
  const fromAda = (body: object) => ({ type: 'file-offer', from: 'peer-ada', transferId: 't1', ...body }) as Extract<ServerMessage, { type: 'file-offer' }>;

  it('seals an offer its recipient opens, naming no file on the wire', async () => {
    const send = vi.fn();
    cipher.sealOffer(U_bob, 't1', OFFER, send);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const sealed = send.mock.calls[0]![0] as { box: string };
    expect(Object.keys(sealed)).toEqual(['box']);
    expect(await openOfferBox(await spaceLineKey(KEY, SPACE), offerAad(SPACE, 't1', ME, U_bob), sealed.box)).toStrictEqual(OFFER);
  });

  it('opens a sealed offer only as from its sender', async () => {
    const box = await sealOfferBox(await spaceLineKey(KEY, SPACE), offerAad(SPACE, 't1', U_ada, ME), OFFER);
    expect(await cipher.openOffer(fromAda({ box }), U_ada)).toStrictEqual(OFFER);
    expect(await cipher.openOffer(fromAda({ box }), 'user-cid')).toBeNull();
  });

  it('sends nothing and drops every offer in a Space without a key', async () => {
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    const send = vi.fn();
    cipher.sealOffer(U_bob, 't1', OFFER, send);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(await cipher.openOffer(fromAda({ box: 'A'.repeat(60) }), U_ada)).toBeNull();
  });
});

describe('member boxes', () => {
  const DND: StatusBody = { status: 'dnd', customStatus: { emoji: '', text: 'raid' }, playing: null };
  /** A member as their own client publishes them, before anything has opened. */
  const wire = async (userId: string, name: string, status: StatusBody, key = KEY) =>
    see({
      id: `peer-${userId}`,
      userId,
      nameBox: await sealFor(userId, 'name', name, key),
      statusBox: await sealFor(userId, 'status', status, key),
    } as Peer);
  const sealFor = async <K extends PeerBoxKind>(userId: string, kind: K, value: PeerBoxValue<K>, key = KEY) =>
    others.sealBytes(await others.spaceLineKey(key, SPACE), others.peerAad(kind, SPACE, userId), (PEER_BOXES[kind] as PeerBox<PeerBoxValue<K>>).encode(value)!);
  const seat = (...peers: SeenPeer[]): void =>
    presence.writePresence((p) => ({ ...p, peers: peers.slice(0, 1), spacePresence: peers.map((peer) => ({ peer, roomId: null })) }));
  const held = (userId: string) => presence.readPresence().spacePresence.find((p) => p.peer.userId === userId)!.peer;

  it("opens each member's boxes onto them in presence, room entry and Space entry alike, in one write", async () => {
    const writes = vi.fn();
    const stop = presence.subscribePresence(writes);
    seat(await wire(U_ada, 'Ada', DND));
    writes.mockClear();
    await vi.waitFor(() => expect(held(U_ada)).toMatchObject({ displayName: 'Ada', ...DND, opened: { name: true, status: true } }));
    expect(presence.readPresence().peers[0]).toMatchObject({ displayName: 'Ada', status: 'dnd' });
    expect(writes).toHaveBeenCalledTimes(1);
    stop();
  });

  it('shows the old value until a changed box opens', async () => {
    const ada = await wire(U_ada, 'Ada', DND);
    seat(ada);
    await vi.waitFor(() => expect(held(U_ada).opened.name).toBe(true));
    const renamed = see({ ...held(U_ada), nameBox: await sealFor(U_ada, 'name', 'Ada L') }, held(U_ada));
    seat(renamed);
    expect(held(U_ada).displayName).toBe('Ada');
    await vi.waitFor(() => expect(held(U_ada).displayName).toBe('Ada L'));
  });

  it('leaves a box sealed for another member or under another key unread, and opens the latter once that key is ours', async () => {
    const otherKey = newSpaceKey();
    const ada = await wire(U_ada, 'Ada', DND);
    const copied = see({ ...ada, id: 'peer-bob', userId: U_bob });
    const foreign = await wire(U_cy, 'Cy', DND, otherKey);
    seat(ada, copied, foreign);
    await vi.waitFor(() => expect(held(U_ada).opened.name).toBe(true));
    await flush();
    expect([held(U_bob).displayName, held(U_cy).displayName, held(U_cy).status]).toEqual(['Someone', 'Someone', 'online']);
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: otherKey }]);
    await vi.waitFor(() => expect(held(U_cy)).toMatchObject({ displayName: 'Cy', status: 'dnd' }));
    expect(held(U_bob).displayName).toBe('Someone');
  });

  it('opens a box again after presence is reset', async () => {
    const ada = await wire(U_ada, 'Ada', DND);
    seat(ada);
    await vi.waitFor(() => expect(held(U_ada).displayName).toBe('Ada'));
    presence.resetPresence();
    seat(see(ada));
    await vi.waitFor(() => expect(held(U_ada).displayName).toBe('Ada'));
  });
});

describe('the Space record', () => {
  const lineKey = (key = KEY) => others.spaceLineKey(key, SPACE);
  const sealField = async (field: SpaceOwnerField, value: string, key = KEY) =>
    others.sealBytes(await lineKey(key), others.spaceAad(SPACE_BOXES[field].kind, SPACE), SPACE_BOXES[field].encode(value)!);
  const sealRoom = async (id: string, label: string, key = KEY) =>
    others.sealBytes(await lineKey(key), others.spaceAad('room', SPACE, id), roomBytes({ label, icon: 'sword' }));
  const openField = async (field: SpaceOwnerField, box: string) =>
    SPACE_BOXES[field].decode((await others.openBytes(await lineKey(), others.spaceAad(SPACE_BOXES[field].kind, SPACE), box))!);
  const record = (): SpaceInfo => settings.readSetting('spaces')[0]!;
  const write = (patch: Partial<SpaceInfo>): void => settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY, ...patch }]);

  it('seals our name, accent and every room into boxes another member opens, each bound to its room', async () => {
    write({ name: 'Den', uiAccentColor: '#00ff00' });
    await cipher.sealSpaceRecord(SPACE);

    const { boxes, rooms } = record();
    expect(boxes?.bannerDataUrl).toBeNull();
    expect([await openField('name', boxes!.name!), await openField('uiAccentColor', boxes!.uiAccentColor!)]).toEqual(['Den', '#00ff00']);
    const key = await lineKey();
    const opened = await Promise.all(rooms.map(async (r) => openedRoom((await others.openBytes(key, others.spaceAad('room', SPACE, r.id), r.box!))!)));
    expect(opened).toEqual(ROOMS.map(({ label, icon }) => ({ label, icon })));
    expect(await others.openBytes(key, others.spaceAad('room', SPACE, 'room-2'), rooms[0]!.box!)).toBeNull();
  });

  it('ends with a box of the value an edit made while it sealed', async () => {
    write({ name: 'Den' });
    await Promise.resolve();
    await Promise.resolve();
    write({ name: 'Attic' });
    await vi.waitFor(() => expect(record().boxes?.name).toBeTruthy());
    await cipher.sealSpaceRecord(SPACE);
    expect(await openField('name', record().boxes!.name!)).toBe('Attic');
  });

  it('opens a box from the server onto the record and spends its marker, the room keeping its id and policy', async () => {
    const name = await sealField('name', 'Den');
    const raid = await sealRoom('raid', 'Raid');
    write({ boxes: { name }, sealed: ['name'], rooms: [{ id: 'raid', label: 'Room 1', icon: 'hash', box: raid, sealed: true, userLimit: 4 }] });

    await vi.waitFor(() => expect(record()).toMatchObject({ name: 'Den', boxes: { name }, rooms: [{ id: 'raid', label: 'Raid', icon: 'sword', box: raid, userLimit: 4 }] }));
    expect(record().sealed).toBeUndefined();
    expect(record().rooms[0]).not.toHaveProperty('sealed');
  });

  it('opens nothing without a key, then opens what it can once the key is ours, a placeholder for the rest', async () => {
    const name = await sealField('name', 'Den');
    const den = await sealRoom('den', 'Den Room');
    const foreign = await sealRoom('raid', 'Raid', newSpaceKey());
    const keyless: Partial<SpaceInfo> = {
      spaceKey: undefined,
      boxes: { name },
      sealed: ['name'],
      rooms: [
        { id: 'raid', label: 'Mine', icon: 'hash', box: foreign, sealed: true },
        { id: 'den', label: 'Room 2', icon: 'hash', box: den, sealed: true },
      ],
    };
    write(keyless);
    await cipher.sealSpaceRecord(SPACE);
    expect(record()).toEqual({ id: SPACE, name: 'Space', ...keyless });

    write({ ...keyless, spaceKey: KEY });
    await vi.waitFor(() => expect(record().rooms[1]).toEqual({ id: 'den', label: 'Den Room', icon: 'sword', box: den }));
    await vi.waitFor(() => expect(record().name).toBe('Den'));
    expect(record().rooms[0]).toEqual({ id: 'raid', label: 'Room 1', icon: expect.any(String), box: foreign, sealed: true });
  });
});

describe('whispers', () => {
  const SELF_SESSION = 'peer-me';
  const NEEDS = 'Needs the current invite code';
  type Seat = { peer: SeenPeer; roomId: string | null };

  /** A member as their own client publishes them: their whisper key and their sealed status, which the module under test opens. */
  const member = async (userId: string, over: Partial<SeenPeer> = {}, key?: string): Promise<Seat> => ({
    peer: {
      id: `peer-${userId}`,
      userId,
      displayName: userId,
      status: 'online',
      whispersOff: false,
      whisperKey: key ?? (await others.publishedWhisperKey(KEY, SPACE, IDENTITY[userId]!)),
      ...over,
    } as SeenPeer,
    roomId: null,
  });
  const seat = (seats: Seat[], gone?: string): void =>
    presence.writePresence((p) => ({
      ...p,
      selfId: SELF_SESSION,
      spacePresence: seats.map((m) => (m.peer.userId === gone ? { ...m, leftAt: 1 } : m)),
    }));
  const verified = (userId: string) => vi.waitFor(() => expect(cipher.whisperReach(userId)).toEqual({ reachable: true }));
  const unreachable = (reason: string) => ({ reachable: false, reason });

  describe('whisperReach', () => {
    it('says Offline for someone absent or gone, before anything else', async () => {
      seat([await member(U_ada, { whispersOff: true, whisperKey: '' })], U_ada);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable('Offline'));
      expect(cipher.whisperReach('user-nobody')).toEqual(unreachable('Offline'));
    });

    it('says Whispers are off ahead of a missing key, ours or theirs', async () => {
      seat([await member(U_ada, { whispersOff: true, whisperKey: '' })]);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable('Whispers are off'));
      settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable('Whispers are off'));
    });

    it('says You need the current invite code when we hold no Space key, in a room or out of one', async () => {
      settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
      seat([{ ...(await member(U_ada)), roomId: 'room-1' }]);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable('You need the current invite code'));
      seat([await member(U_ada)]);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable('You need the current invite code'));
    });

    it('says Needs the current invite code for an empty key, a key that fails and one still being checked', async () => {
      const other = await others.publishedWhisperKey(newSpaceKey(), SPACE, IDENTITY[U_bob]!);
      seat([await member(U_ada, {}, ''), await member(U_bob, {}, other), await member(U_cy)]);
      expect(cipher.whisperReach(U_cy).reachable).toBe(false);
      expect(cipher.whisperReach(U_ada)).toEqual(unreachable(NEEDS));
      await verified(U_cy);
      expect(cipher.whisperReach(U_bob)).toEqual(unreachable(NEEDS));
    });

    it('bumps its version when a verification lands', async () => {
      const { renderHook } = await import('@testing-library/react');
      const { result, unmount } = renderHook(() => cipher.useWhisperReachVersion());
      const before = result.current;
      seat([await member(U_ada)]);
      await vi.waitFor(() => expect(result.current).toBeGreaterThan(before));
      unmount();
    });
  });

  describe('whisper rolls', () => {
    it('seals under the whisper-roll tag, and our own echo resolves from the pending body, once', async () => {
      seat([await member(U_ada)]);
      await verified(U_ada);
      const send = vi.fn();
      expect(cipher.sendRoll(SPEC, { to: [U_ada] }, undefined, send)).toBe(true);
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const sent = send.mock.calls[0]![0] as { mid: string; box: string; to: string[]; keys: Record<string, string> };
      expect(sent).toMatchObject({ type: 'roll', to: [U_ada] });
      expect(Object.keys(sent.keys)).toEqual([`peer-${U_ada}`]);
      const sender = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      const open = (kind: 'whisper' | 'whisper-roll') =>
        others.openWrapped(SPACE, sent.mid, whisperAad(SPACE, sent.mid, ME, [U_ada], kind), sent.box, sent.keys, `peer-${U_ada}`, { key: sender!, published: mine });
      expect(await open('whisper')).toBeNull();
      expect(await open('whisper-roll')).toMatchObject({ spec: SPEC });

      const echo = { type: 'roll', from: SELF_SESSION, userId: ME, mid: sent.mid, box: sent.box, nonce: NONCE, to: [U_ada], keys: {} } as Extract<ServerMessage, { type: 'roll' }>;
      const deliver = vi.fn();
      cipher.receiveRoll(echo, 'whisper', deliver);
      await flush();
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(deliver.mock.calls[0]![0].roll).toMatchObject({ spec: SPEC, values: [expect.any(Number)] });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      cipher.receiveRoll(echo, 'whisper', deliver);
      await flush();
      expect(deliver).toHaveBeenCalledTimes(1);
    });

    it('opens a whisper roll wrapped for this session to the same dice as rollFromSeed', async () => {
      seat([await member(U_ada)]);
      const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      const sealed = await others.sealWhisper(SPACE, 'wr1', whisperAad(SPACE, 'wr1', U_ada, [ME], 'whisper-roll'), ROLL_BODY, [{ sessionId: SELF_SESSION, key: me!, published: mine }]);
      const msg = { type: 'roll', from: `peer-${U_ada}`, userId: U_ada, mid: 'wr1', nonce: NONCE, to: [ME], ...sealed } as Extract<ServerMessage, { type: 'roll' }>;
      const deliver = vi.fn();
      cipher.receiveRoll(msg, 'whisper', deliver);
      await flush();
      expect(deliver).toHaveBeenCalledWith({ roll: await diceOf() });
      cipher.receiveRoll({ ...msg, box: (await others.sealWhisper(SPACE, 'wr1', whisperAad(SPACE, 'wr1', U_ada, [ME]), ROLL_BODY, [{ sessionId: SELF_SESSION, key: me!, published: mine }])).box }, 'whisper', deliver);
      await flush();
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(toasts()).toEqual([WRONG_KEY]);
    });
  });

  describe('sendWhisper', () => {
    it('returns who it could not reach, and wraps a key for each reachable session only', async () => {
      seat([await member(U_ada), await member(U_gus)], U_gus);
      await verified(U_ada);
      const send = vi.fn();
      expect(cipher.sendWhisper([U_ada, U_gus], 'w1', { text: 'psst' }, send)).toEqual([U_gus]);
      await flush();
      const { box, keys } = send.mock.calls[0]![0] as { box: string; keys: Record<string, string> };
      expect(Object.keys(keys)).toEqual([`peer-${U_ada}`]);
      const sender = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      const aad = whisperAad(SPACE, 'w1', ME, [U_ada, U_gus]);
      expect(await others.openWrapped(SPACE, 'w1', aad, box, keys, `peer-${U_ada}`, { key: sender!, published: mine })).toEqual({ text: 'psst', at: expect.any(Number) });
    });

    it('refuses with null, sending nothing, when no one is reachable, named or keyed for', async () => {
      const other = await others.publishedWhisperKey(newSpaceKey(), SPACE, IDENTITY[U_bob]!);
      seat([await member(U_ada), await member(U_bob, {}, other)]);
      await verified(U_ada);
      const send = vi.fn();
      expect(cipher.sendWhisper([U_bob], 'w1', { text: 'x' }, send)).toBeNull();
      expect(cipher.sendWhisper([], 'w2', { text: 'x' }, send)).toBeNull();
      settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
      expect(cipher.sendWhisper([U_ada], 'w3', { text: 'x' }, send)).toBeNull();
      await flush();
      expect(send).not.toHaveBeenCalled();
    });

    it('wraps nothing for a session whose own key fails, even when the member has another that verifies', async () => {
      const swapped = await others.publishedWhisperKey(newSpaceKey(), SPACE, IDENTITY[U_bob]!);
      seat([await member(U_bob), await member(U_bob, { id: 'peer-bob-2' }, swapped)]);
      await verified(U_bob);
      const send = vi.fn();
      expect(cipher.sendWhisper([U_bob], 'w1', { text: 'x' }, send)).toEqual([]);
      await flush();
      expect(Object.keys((send.mock.calls[0]![0] as { keys: object }).keys)).toEqual([`peer-${U_bob}`]);
    });
  });

  describe('receiveWhisper', () => {
    type Whisper = Extract<ServerMessage, { type: 'whisper' }>;
    const whisperFrom = async (over: { to?: string[]; wrapFor?: string; from?: string } = {}): Promise<Whisper> => {
      const { to = [ME], wrapFor = SELF_SESSION, from = `peer-${U_ada}` } = over;
      const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      const sealed = await others.sealWhisper(SPACE, 'w1', whisperAad(SPACE, 'w1', U_ada, to), { text: 'psst' }, [{ sessionId: wrapFor, key: me!, published: mine }]);
      return { type: 'whisper', from, userId: U_ada, to, mid: 'w1', ...sealed };
    };
    const receive = async (msg: Whisper): Promise<unknown[]> => {
      const got: unknown[] = [];
      cipher.receiveWhisper(msg, (b) => got.push(b));
      await flush();
      return got;
    };

    beforeEach(async () => {
      seat([await member(U_ada)]);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it('delivers a whisper wrapped for this session', async () => {
      expect(await receive(await whisperFrom())).toEqual([{ text: 'psst' }]);
      expect(toasts()).toEqual([]);
    });

    it('toasts a Space without a key as needing a new invite code', async () => {
      const msg = await whisperFrom();
      settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
      expect(await receive(msg)).toEqual([]);
      expect(toasts()).toEqual([NO_KEY]);
    });

    it('toasts a sender key that fails verification, and a box that does not open, as a different invite code', async () => {
      const msg = await whisperFrom();
      seat([await member(U_ada, {}, await others.publishedWhisperKey(newSpaceKey(), SPACE, IDENTITY[U_ada]!))]);
      expect(await receive(msg)).toEqual([]);
      expect(toasts()).toEqual([WRONG_KEY]);
      resetToasts();
      cipher.resetUndecryptable();
      seat([await member(U_ada)]);
      expect(await receive({ ...msg, to: [ME, U_bob] })).toEqual([]);
      expect(toasts()).toEqual([WRONG_KEY]);
    });

    it('drops without a toast a sender absent from presence, no session id yet, or no key wrapped for us', async () => {
      expect(await receive(await whisperFrom({ from: 'peer-unknown' }))).toEqual([]);
      expect(await receive(await whisperFrom({ wrapFor: 'peer-other' }))).toEqual([]);
      const msg = await whisperFrom();
      presence.writePresence((p) => ({ ...p, selfId: null }));
      expect(await receive(msg)).toEqual([]);
      expect(toasts()).toEqual([]);
    });

    it('drops silently when the Space moved on while it opened', async () => {
      const msg = await whisperFrom();
      const got: unknown[] = [];
      cipher.receiveWhisper(msg, (b) => got.push(b));
      settings.writeSetting('activeSpaceId', 'space-2');
      await flush();
      expect(got).toEqual([]);
      expect(toasts()).toEqual([]);
    });
  });

  describe('Space move', () => {
    const BODY = { spaceId: 'new-abcde', spaceKey: newSpaceKey(), name: 'New' };
    const owned = (ownerId: string): void => settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY, ownerId }]);
    const moveFrom = async (over: { userId?: string; from?: string; wrapFor?: string } = {}) => {
      const { userId = U_ada, from = `peer-${U_ada}`, wrapFor = SELF_SESSION } = over;
      const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      const sealed = await others.sealWhisper(SPACE, 'm1', moveAad(SPACE, 'm1', userId), BODY, [{ sessionId: wrapFor, key: me!, published: mine }]);
      // openSpaceMove opens the box alone; the signature is spaceMove's to check.
      return { type: 'space-moved' as const, from, userId, mid: 'm1', ...sealed, sig: '' };
    };

    it('seals for every other live session whose key verifies, whispers off included', async () => {
      const failing = await others.publishedWhisperKey(newSpaceKey(), SPACE, IDENTITY[U_cy]!);
      seat(
        [await member(ME, { id: SELF_SESSION }), await member(U_ada, { whispersOff: true }), await member(U_bob), await member(U_gus), await member(U_cy, {}, failing)],
        U_gus,
      );
      const sealed = await cipher.sealSpaceMove('m1', BODY);
      expect(Object.keys(sealed!.keys).sort()).toEqual([`peer-${U_ada}`, `peer-${U_bob}`]);
      const sender = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
      expect(await others.openWrapped(SPACE, 'm1', moveAad(SPACE, 'm1', ME), sealed!.box, sealed!.keys, `peer-${U_ada}`, { key: sender!, published: mine })).toEqual(BODY);
    });

    it('seals with no keys when nobody else is online, and refuses without a Space key', async () => {
      seat([]);
      expect((await cipher.sealSpaceMove('m1', BODY))?.keys).toEqual({});
      settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
      expect(await cipher.sealSpaceMove('m1', BODY)).toBeNull();
    });

    it("opens the owner's move wrapped for this session", async () => {
      owned(U_ada);
      seat([await member(U_ada)]);
      expect(await cipher.openSpaceMove(await moveFrom())).toEqual(BODY);
    });

    it('opens nothing from a non-owner, a sender absent from presence, or a box not wrapped for us', async () => {
      owned(U_ada);
      seat([await member(U_ada), await member(U_bob)]);
      expect(await cipher.openSpaceMove(await moveFrom({ userId: U_bob, from: `peer-${U_bob}` }))).toBeNull();
      expect(await cipher.openSpaceMove(await moveFrom({ from: 'peer-unknown' }))).toBeNull();
      expect(await cipher.openSpaceMove(await moveFrom({ wrapFor: 'peer-other' }))).toBeNull();
    });
  });
});

describe('resealNames', () => {
  it('opens each name under the old Space and seals it under the new one, and blanks a box that does not open', async () => {
    const to = { spaceId: 'new-abcde', spaceKey: newSpaceKey() };
    const eve = await sealBytes(await spaceLineKey(KEY, SPACE), peerAad('name', SPACE, 'user-eve'), PEER_BOXES.name.encode('Eve')!);
    const [moved, lost] = await cipher.resealNames(
      [{ userId: 'user-eve', nameBox: eve }, { userId: U_cy, nameBox: eve }],
      { spaceId: SPACE, spaceKey: KEY },
      to,
    );
    const bytes = await openBytes(await spaceLineKey(to.spaceKey, to.spaceId), peerAad('name', to.spaceId, 'user-eve'), moved!.nameBox);
    expect(PEER_BOXES.name.decode(bytes!)).toEqual({ displayName: 'Eve' });
    expect(lost).toEqual({ userId: U_cy, nameBox: '' });
  });
});

describe('linkVerdict', () => {
  const proof = (userId: string, key = KEY) => others.publishedWhisperKey(key, SPACE, IDENTITY[userId]!);
  const seat = (whisperKey: string): void =>
    presence.writePresence((p) => ({
      ...p,
      selfId: 'peer-me',
      spacePresence: [{ peer: { id: 'peer-ada', userId: U_ada, displayName: 'ada', whisperKey } as SeenPeer, roomId: null }],
    }));
  const ada = (whisperKey: string) => ({ userId: U_ada, whisperKey });

  it('refuses every peer while we hold no Space key, even one that publishes none', () => {
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    expect(cipher.linkVerdict(ada(''))).toBe('we-lack-key');
    expect(cipher.linkVerdict(ada('pk.mac'))).toBe('we-lack-key');
  });

  it('refuses a peer with no proof once we hold a key', () => {
    expect(cipher.linkVerdict(ada(''))).toBe('they-lack-key');
  });

  it('waits for the check, then allows a proof under our key', async () => {
    const key = await proof(U_ada);
    seat(key);
    expect(cipher.linkVerdict(ada(key))).toBe('pending');
    expect(cipher.linkVerdictFor('peer-ada')).toBe('pending');
    await vi.waitFor(() => expect(cipher.linkVerdict(ada(key))).toBe('allow'));
    expect(cipher.allowsDirectLink('peer-ada')).toBe(true);
  });

  it('refuses a proof under another key', async () => {
    const key = await proof(U_ada, newSpaceKey());
    seat(key);
    await vi.waitFor(() => expect(cipher.linkVerdict(ada(key))).toBe('they-lack-key'));
    expect(cipher.allowsDirectLink('peer-ada')).toBe(false);
  });

  it("allows a peer the room's welcome lists while the Space's presence still holds their old session", async () => {
    seat(await proof(U_ada));
    await vi.waitFor(() => expect(cipher.allowsDirectLink('peer-ada')).toBe(true));
    const again = { ...presence.readPresence().spacePresence[0]!.peer, id: 'peer-ada2' };
    presence.writePresence((p) => ({ ...p, peers: [again] }));
    expect(cipher.allowsDirectLink('peer-ada2')).toBe(true);
  });

  it('notifies listeners when a verdict lands, and knows no one it has not seen', async () => {
    expect(cipher.linkVerdictFor('peer-ada')).toBeNull();
    const listener = vi.fn();
    const stop = cipher.onLinkVerdicts(listener);
    seat(await proof(U_ada));
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    stop();
  });

  it('summarises who we link with and who a key gates, once per roster and verdict', async () => {
    seat('');
    const { spacePresence } = presence.readPresence();
    const gated = cipher.directLinkSummary(spacePresence);
    expect([...gated.linkable]).toEqual([]);
    expect([...gated.gates]).toEqual([['peer-ada', 'theirs']]);
    expect(cipher.directLinkSummary(spacePresence)).toBe(gated);

    seat(await proof(U_ada));
    await vi.waitFor(() => {
      const now = cipher.directLinkSummary(presence.readPresence().spacePresence);
      expect([...now.linkable]).toEqual([U_ada]);
      expect(now.gates.size).toBe(0);
    });
  });

  it('leaves a member who left out of who we link with', async () => {
    seat(await proof(U_ada));
    await vi.waitFor(() => expect([...cipher.directLinkSummary(presence.readPresence().spacePresence).linkable]).toEqual([U_ada]));
    presence.writePresence((p) => ({ ...p, spacePresence: p.spacePresence.map((e) => ({ ...e, leftAt: 1 })) }));
    expect(cipher.directLinkSummary(presence.readPresence().spacePresence).linkable.size).toBe(0);
  });

  it('links with a member whose whispers are off but does not whisper to them', async () => {
    const whisperKey = await proof(U_ada);
    presence.writePresence((p) => ({
      ...p,
      selfId: 'peer-me',
      spacePresence: [{ peer: { id: 'peer-ada', userId: U_ada, displayName: 'ada', whisperKey, whispersOff: true } as SeenPeer, roomId: null }],
    }));
    await vi.waitFor(() => expect(cipher.directLinkSummary(presence.readPresence().spacePresence).linkable.has(U_ada)).toBe(true));
    expect(cipher.directLinkSummary(presence.readPresence().spacePresence).whisperable.has(U_ada)).toBe(false);
  });
});

describe('call handshake boxes', () => {
  const PAYLOAD = { sdp: { type: 'offer', sdp: 'v=0' } };

  /** Two sessions that both publish this process's one identity, each MAC'd for its own userId; `selfId` says which one we are. */
  const seatBoth = async (self: string): Promise<void> => {
    const seat = async (id: string, userId: string) => ({
      peer: { id, userId, displayName: userId, whisperKey: await publishedWhisperKey(KEY, SPACE, IDENTITY[userId]!) } as SeenPeer,
      roomId: null,
    });
    const spacePresence = [await seat('peer-a', U_a), await seat('peer-b', U_b)];
    presence.writePresence((p) => ({ ...p, selfId: self, spacePresence }));
  };
  /** Resolves once everything queued so far on that (peer, request) chain has been delivered. */
  const settled = (kind: 'seal' | 'open', peer: string, requestId: string | null): Promise<void> =>
    new Promise((resolve) => openInOrderBy(JSON.stringify([kind, peer, requestId]), Promise.resolve(), () => resolve()));
  const asSelf = (selfId: string): void => presence.writePresence((p) => ({ ...p, selfId }));

  /** Seals as `peer-a` for `to`, resolving the box (or undefined when nothing is sent). */
  const sealTo = async (to: string, type = 'offer', requestId: string | null = null): Promise<string | undefined> => {
    const sent: string[] = [];
    cipher.sealSignal(to, type, requestId, PAYLOAD, (box) => sent.push(box));
    await settled('seal', to, requestId);
    return sent[0];
  };

  const openFrom = async (from: string, box: string, type = 'offer', requestId: string | null = null): Promise<unknown> => {
    const got: unknown[] = [];
    cipher.openSignal(from, type, requestId, box, (payload) => got.push(payload));
    await settled('open', from, requestId);
    return got[0];
  };

  it('opens at the other session what was sealed for it, and sends nothing without a listed peer or a Space key', async () => {
    await seatBoth('peer-a');
    const box = await sealTo('peer-b');
    expect(box).toBeTypeOf('string');
    expect(await sealTo('peer-nobody')).toBeUndefined();

    asSelf('peer-b');
    expect(await openFrom('peer-a', box!)).toEqual(PAYLOAD);

    asSelf('peer-a');
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    expect(await sealTo('peer-b')).toBeUndefined();
  });

  it('delivers null for a box sealed for another recipient session, another type or request, or junk', async () => {
    await seatBoth('peer-a');
    const box = (await sealTo('peer-b'))!;
    asSelf('peer-a');
    expect(await openFrom('peer-b', box)).toBeNull();
    asSelf('peer-b');
    expect(await openFrom('peer-a', box, 'answer')).toBeNull();
    expect(await openFrom('peer-a', box, 'offer', 'r1')).toBeNull();
    expect(await openFrom('peer-a', 'junk')).toBeNull();
    expect(await openFrom('peer-nobody', box)).toBeNull();
  });

  it('delivers null for a box that opens to a payload its type rejects', async () => {
    await seatBoth('peer-a');
    const sent: string[] = [];
    cipher.sealSignal('peer-b', 'ice-candidate', null, PAYLOAD, (b) => sent.push(b));
    await settled('seal', 'peer-b', null);
    asSelf('peer-b');
    expect(await openFrom('peer-a', sent[0]!, 'ice-candidate')).toBeNull();
  });

  it("seals a handshake for a peer the welcome lists while the Space's presence still holds their old session", async () => {
    await seatBoth('peer-a');
    const again = { ...presence.readPresence().spacePresence[1]!.peer, id: 'peer-b2' };
    presence.writePresence((p) => ({ ...p, peers: [again] }));

    expect(await sealTo('peer-b2')).toBeTypeOf('string');
  });
});
