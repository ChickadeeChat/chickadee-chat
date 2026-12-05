import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_MAX_LEN,
  MAX_BATCH_FILES,
  MAX_CHAT_ID_LEN,
  MAX_CHAT_REV,
  MAX_FILE_NAME_LEN,
  MAX_CUSTOM_STATUS_UNITS,
  MAX_PLAYING_UNITS,
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_AVATAR_DATA_URL_LEN,
  MAX_BANNER_DATA_URL_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_FILE_SIZE_BYTES,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
  MAX_SOUNDBOARD_DURATION_MS,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  MAX_SPACE_NOTE_LEN,
  SEALED_NOTE_MAX_LEN,
  SEALED_AVATAR_MAX_LEN,
  SEALED_BANNER_MAX_LEN,
  SEALED_MAX_LEN,
  SEALED_OFFER_MAX_LEN,
  SEALED_ROOM_MAX_LEN,
  SEALED_SOUNDBOARD_MAX_LEN,
  SEALED_STATUS_MAX_LEN,
  SEALED_TEXT_MAX_LEN,
  SOUNDBOARD_ICON_NAMES,
  isSpaceKey,
  sanitizeSealedBox,
  sanitizeWhisperKey,
  type ChatBody,
  type VoicePreference,
} from '@chickadee/shared';
import {
  fromBase64,
  handshakeAad,
  lineAad,
  newSpaceKey,
  offerAad,
  openInOrder,
  openInOrderBy,
  openLine,
  openBytes,
  openOfferBox,
  peerAad,
  reactionAad,
  sealBytes,
  sealLine,
  sealOfferBox,
  spaceAad,
  spaceLineKey,
  toBase64,
  verifiedWhisperKey,
  whisperAad,
  wrapAad,
} from './chatCrypto';
import { newIdentity } from './testIdentity';
import { PEER_BOXES, PEER_BOX_KINDS, SPACE_BOXES, openedRoom, roomBytes, type PeerBox, type PeerBoxKind, type PeerBoxValue } from './peerBoxes';

const SPACE = 'friday-night-x7k2p';
const aad = lineAad(SPACE, '__space__', 'ua:1', 'user-ada');
const body: ChatBody = { text: 'hello 🔥', replyTo: 'ub:7' };

async function sealed(spaceKey = newSpaceKey()) {
  const key = await spaceLineKey(spaceKey, SPACE);
  return { spaceKey, key, box: await sealLine(key, aad, body) };
}

describe('newSpaceKey', () => {
  it('is 32 random bytes as 43 base64url characters', () => {
    const key = newSpaceKey();
    expect(isSpaceKey(key)).toBe(true);
    expect(newSpaceKey()).not.toBe(key);
  });
});

describe('sealLine / openLine', () => {
  it('round-trips a body, and a box passes the relay shape the server checks', async () => {
    const { key, box } = await sealed();
    expect(sanitizeSealedBox(box)).toBe(box);
    expect(await openLine(key, aad, box)).toStrictEqual(body);
  });

  it('seals the same body to a different box each time', async () => {
    const { key, box } = await sealed();
    expect(await sealLine(key, aad, body)).not.toBe(box);
  });

  it('memoizes the derived key per Space and key', async () => {
    const spaceKey = newSpaceKey();
    expect(spaceLineKey(spaceKey, SPACE)).toBe(spaceLineKey(spaceKey, SPACE));
    expect(spaceLineKey(spaceKey, SPACE)).not.toBe(spaceLineKey(spaceKey, 'other'));
  });

  it('opens to null when the box was tampered with', async () => {
    const { key, box } = await sealed();
    const bytes = fromBase64(box);
    for (const at of [0, 12, bytes.length - 1]) {
      const bad = bytes.slice();
      bad[at] ^= 1;
      expect(await openLine(key, aad, toBase64(bad)), `byte ${at}`).toBeNull();
    }
    expect(await openLine(key, aad, toBase64(bytes.subarray(0, bytes.length - 1)))).toBeNull();
  });

  it('opens to null under another channel, mid, sender or Space in the AAD', async () => {
    const { key, box } = await sealed();
    for (const wrong of [
      lineAad(SPACE, 'general', 'ua:1', 'user-ada'),
      lineAad(SPACE, '__space__', 'ua:2', 'user-ada'),
      lineAad(SPACE, '__space__', 'ua:1', 'user-eve'),
      lineAad('other-space', '__space__', 'ua:1', 'user-ada'),
    ]) {
      expect(await openLine(key, wrong, box)).toBeNull();
    }
  });

  it("opens to null under another Space's key or another Space's derivation", async () => {
    const { spaceKey, box } = await sealed();
    expect(await openLine(await spaceLineKey(newSpaceKey(), SPACE), aad, box)).toBeNull();
    expect(await openLine(await spaceLineKey(spaceKey, 'other-space'), aad, box)).toBeNull();
  });

  it('opens to null for junk, and for a body that fails the line rules', async () => {
    const { key } = await sealed();
    for (const junk of ['', '!!!', 'AAAA', 'A'.repeat(60)]) expect(await openLine(key, aad, junk)).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, { text: '   ' }))).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, 'not a body' as unknown as ChatBody))).toBeNull();
    expect(await openLine(key, aad, await sealLine(key, aad, { text: 'x'.repeat(CHAT_MAX_LEN + 20) }))).toStrictEqual({ text: 'x'.repeat(CHAT_MAX_LEN) });
  });
});

describe('the sealed size bound', () => {
  it('holds the worst body a line may carry', async () => {
    const worst = (n: number) => {
      // Control characters escape to six bytes in JSON, more than any other character the rules let through.
      const candidates = ['\u0001', '"', '\\', '€'];
      const cost = (c: string) => Buffer.byteLength(JSON.stringify(c.repeat(n)));
      return candidates.reduce((a, b) => (cost(b) > cost(a) ? b : a)).repeat(n);
    };
    const worstBody: ChatBody = {
      text: worst(CHAT_MAX_LEN),
      replyTo: worst(MAX_CHAT_ID_LEN),
      image: { hash: 'a'.repeat(64), mime: 'image/webp', width: 4096, height: 4096, sizeBytes: 1024 * 1024 },
      rev: MAX_CHAT_REV,
      voiced: true,
      at: Number.MAX_SAFE_INTEGER,
    };
    const key = await spaceLineKey(newSpaceKey(), SPACE);
    const box = await sealLine(key, aad, worstBody);
    expect(box.length).toBeLessThanOrEqual(SEALED_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_MAX_LEN - 100);
    expect(sanitizeSealedBox(box)).toBe(box);
  });
});

describe('member boxes', () => {
  const DND = { status: 'dnd' as const, customStatus: { emoji: '', text: 'raid' }, playing: { name: 'Hades', leads: true } };
  const AVATAR = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';
  const seal = async <K extends PeerBoxKind>(kind: K, value: PeerBoxValue<K>, spaceKey: string, userId = 'user-ada') =>
    sealBytes(await spaceLineKey(spaceKey, SPACE), peerAad(kind, SPACE, userId), (PEER_BOXES[kind] as PeerBox<PeerBoxValue<K>>).encode(value)!);
  const open = async (kind: PeerBoxKind, box: string, spaceKey: string, userId = 'user-ada', spaceId = SPACE) => {
    const bytes = await openBytes(await spaceLineKey(spaceKey, spaceId), peerAad(kind, spaceId, userId), box);
    return bytes && PEER_BOXES[kind].decode(bytes);
  };

  it('opens each kind to its field', async () => {
    const key = newSpaceKey();
    expect(await open('name', await seal('name', 'Ada', key), key)).toEqual({ displayName: 'Ada' });
    expect(await open('avatar', await seal('avatar', AVATAR, key), key)).toEqual({ avatarDataUrl: AVATAR });
    expect(await open('accent', await seal('accent', '#3366ff', key), key)).toEqual({ accentColor: '#3366ff' });
    expect(await open('voice', await seal('voice', 'female', key), key)).toEqual({ voicePreference: 'female' });
    expect(await open('status', await seal('status', DND, key), key)).toEqual(DND);
  });

  it('opens only as its own kind, for its own member and Space, under its own key', async () => {
    const key = newSpaceKey();
    const box = await seal('name', 'Ada', key);
    expect(await open('voice', box, key)).toBeNull();
    expect(await open('name', box, key, 'user-bob')).toBeNull();
    expect(await open('name', box, key, 'user-ada', 'other-space')).toBeNull();
    expect(await open('name', box, newSpaceKey())).toBeNull();
  });

  it('opens a voice box only to a voice group, so no peer can name a voice pack voice', async () => {
    const key = newSpaceKey();
    for (const voice of ['Rose', 'Custom', 'constructor']) {
      expect(await open('voice', await seal('voice', voice as VoicePreference, key), key)).toBeNull();
    }
  });

  it('seals nothing for an empty text field', () => {
    expect(PEER_BOXES.name.encode('')).toBeNull();
    expect(PEER_BOXES.accent.encode('')).toBeNull();
    expect(PEER_BOXES.avatar.encode(null)).toBeNull();
  });

  it('pads every text box to one length, so a box says nothing of its text', async () => {
    const key = newSpaceKey();
    const lone = String.fromCharCode(0xd800);
    const lengths = await Promise.all(['A', 'Ada Lovelace', lone.repeat(64)].map(async (name) => (await seal('name', name, key)).length));
    expect(lengths).toEqual([SEALED_TEXT_MAX_LEN, SEALED_TEXT_MAX_LEN, SEALED_TEXT_MAX_LEN]);
    expect(sanitizeSealedBox(await seal('name', 'Ada', key), SEALED_TEXT_MAX_LEN)).not.toBeNull();
  });

  it('fits a worst-case avatar in SEALED_AVATAR_MAX_LEN', async () => {
    const prefix = 'data:image/png;base64,';
    const worst = prefix + 'A'.repeat(Math.floor((MAX_AVATAR_DATA_URL_LEN - prefix.length) / 4) * 4);
    const box = await seal('avatar', worst, newSpaceKey());
    expect(box.length).toBeLessThanOrEqual(SEALED_AVATAR_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_AVATAR_MAX_LEN - 100);
  });

  it('fits a worst-case status in SEALED_STATUS_MAX_LEN', async () => {
    // A lone surrogate escapes to six bytes of JSON, the most any code unit costs.
    const lone = String.fromCharCode(0xd800);
    const box = await seal(
      'status',
      {
        status: 'online',
        customStatus: { emoji: lone.repeat(64), text: lone.repeat(MAX_CUSTOM_STATUS_UNITS) },
        playing: { name: lone.repeat(MAX_PLAYING_UNITS), leads: false },
      },
      newSpaceKey(),
    );
    expect(box.length).toBeLessThanOrEqual(SEALED_STATUS_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_STATUS_MAX_LEN - 100);
    expect(sanitizeSealedBox(box, SEALED_STATUS_MAX_LEN)).toBe(box);
  });

  it('opens a clip manifest to its clips, and seals nothing for none', async () => {
    const key = newSpaceKey();
    const clips = [{ hash: 'a'.repeat(64), name: 'Horn', durationMs: 1000, sizeBytes: 1000, group: 'Party', icon: 'bell' as const, color: '#3366ff' }];
    expect(await open('soundboard', await seal('soundboard', clips, key), key)).toEqual({ soundboardClips: clips });
    expect(PEER_BOXES.soundboard.encode([])).toBeNull();
  });

  it('fits a worst-case clip manifest in SEALED_SOUNDBOARD_MAX_LEN', async () => {
    const lone = String.fromCharCode(0xd800);
    const icon = SOUNDBOARD_ICON_NAMES.reduce((a, b) => (b.length > a.length ? b : a));
    const clips = Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => ({
      hash: i.toString(16).padStart(64, '0'),
      name: lone.repeat(MAX_SOUNDBOARD_CLIP_NAME_LEN),
      durationMs: MAX_SOUNDBOARD_DURATION_MS - Number.EPSILON * 4096,
      sizeBytes: MAX_SOUNDBOARD_CLIP_SIZE_BYTES,
      group: lone.repeat(MAX_SOUNDBOARD_GROUP_NAME_LEN),
      icon,
      color: '#ffffff',
    }));
    const box = await seal('soundboard', clips, newSpaceKey());
    expect(box.length).toBeLessThanOrEqual(SEALED_SOUNDBOARD_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_SOUNDBOARD_MAX_LEN - 2000);
  });

  it('round-trips a banner-sized buffer through base64', () => {
    const bytes = new Uint8Array(300 * 1024).map((_, i) => (i * 131) & 255);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe('AAD domain separation', () => {
  // Every box sealed under the Space line key: a new AAD builder under that key gets a line here.
  const tags = [
    lineAad(SPACE, '__space__', 'm', 'u'),
    lineAad(SPACE, '__space__', 'm', 'u', 'roll'),
    reactionAad(SPACE, 'r', 'm', 'u'),
    offerAad(SPACE, 't', 'u', 'v'),
    ...PEER_BOX_KINDS.map((kind) => peerAad(kind, SPACE, 'u')),
    ...Object.values(SPACE_BOXES).map(({ kind }) => spaceAad(kind, SPACE)),
    spaceAad('room', SPACE, 'r'),
  ].map((aad) => (JSON.parse(aad) as unknown[])[0]);

  it('tags every kind sealed under the Space line key with a tag no other kind uses', () => {
    expect(new Set(tags).size).toBe(tags.length);
  });
});

describe('Space boxes', () => {
  const lone = String.fromCharCode(0xd800);
  const sealRoom = async (label: string, icon: string, spaceKey: string, roomId = 'raid') =>
    sealBytes(await spaceLineKey(spaceKey, SPACE), spaceAad('room', SPACE, roomId), roomBytes({ label, icon }));

  it('opens each owner field and a room only for its own Space and room', async () => {
    const spaceKey = newSpaceKey();
    const key = await spaceLineKey(spaceKey, SPACE);
    const name = await sealBytes(key, spaceAad('space-name', SPACE), SPACE_BOXES.name.encode('Den')!);
    expect(SPACE_BOXES.name.decode((await openBytes(key, spaceAad('space-name', SPACE), name))!)).toBe('Den');
    expect(await openBytes(key, spaceAad('space-accent', SPACE), name)).toBeNull();
    expect(await openBytes(key, spaceAad('space-name', 'other-space'), name)).toBeNull();

    const room = await sealRoom('Raid', 'sword', spaceKey);
    expect(openedRoom((await openBytes(key, spaceAad('room', SPACE, 'raid'), room))!)).toEqual({ label: 'Raid', icon: 'sword' });
    expect(await openBytes(key, spaceAad('room', SPACE, 'general'), room)).toBeNull();
  });

  it('pads every room box to SEALED_ROOM_MAX_LEN, the worst label and icon whole inside it', async () => {
    const spaceKey = newSpaceKey();
    const worst = await sealRoom(lone.repeat(MAX_DISPLAY_NAME_LEN), 'a'.repeat(MAX_ID_LEN), spaceKey);
    expect([(await sealRoom('R', 'hash', spaceKey)).length, worst.length]).toEqual([SEALED_ROOM_MAX_LEN, SEALED_ROOM_MAX_LEN]);
    expect(sanitizeSealedBox(worst, SEALED_ROOM_MAX_LEN)).toBe(worst);
    const opened = openedRoom((await openBytes(await spaceLineKey(spaceKey, SPACE), spaceAad('room', SPACE, 'raid'), worst))!);
    expect(opened?.icon).toBe('a'.repeat(MAX_ID_LEN));
  });

  it('pads every note box to SEALED_NOTE_MAX_LEN, the worst note whole inside it', async () => {
    const key = await spaceLineKey(newSpaceKey(), SPACE);
    const sealNote = async (note: string) => sealBytes(key, spaceAad('space-note', SPACE), SPACE_BOXES.note.encode(note)!);
    const worst = await sealNote(lone.repeat(MAX_SPACE_NOTE_LEN));
    expect([(await sealNote('Port 7777')).length, worst.length]).toEqual([SEALED_NOTE_MAX_LEN, SEALED_NOTE_MAX_LEN]);
    expect(SPACE_BOXES.note.decode((await openBytes(key, spaceAad('space-note', SPACE), worst))!)).toHaveLength(MAX_SPACE_NOTE_LEN);
    expect(SPACE_BOXES.note.encode(null)).toBeNull();
  });

  it('fits a worst-case banner in SEALED_BANNER_MAX_LEN', async () => {
    const prefix = 'data:image/png;base64,';
    const worst = prefix + 'A'.repeat(Math.floor((MAX_BANNER_DATA_URL_LEN - prefix.length) / 4) * 4);
    const box = await sealBytes(await spaceLineKey(newSpaceKey(), SPACE), spaceAad('space-banner', SPACE), SPACE_BOXES.bannerDataUrl.encode(worst)!);
    expect(box.length).toBeLessThanOrEqual(SEALED_BANNER_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_BANNER_MAX_LEN - 100);
  });
});

describe('push offers', () => {
  const OFFER = { name: 'a.mp4', size: 30, files: [{ name: 'a.mp4', size: 10 }, { name: 'b.mp4', size: 20 }] };
  const offerKey = () => spaceLineKey(newSpaceKey(), SPACE);

  it('opens only for its own Space, transfer, sender and recipient', async () => {
    const key = await offerKey();
    const box = await sealOfferBox(key, offerAad(SPACE, 't1', 'user-ada', 'user-bob'), OFFER);
    expect(await openOfferBox(key, offerAad(SPACE, 't1', 'user-ada', 'user-bob'), box)).toStrictEqual(OFFER);
    expect(await openOfferBox(key, offerAad('other-space', 't1', 'user-ada', 'user-bob'), box)).toBeNull();
    expect(await openOfferBox(key, offerAad(SPACE, 't2', 'user-ada', 'user-bob'), box)).toBeNull();
    expect(await openOfferBox(key, offerAad(SPACE, 't1', 'user-cid', 'user-bob'), box)).toBeNull();
    expect(await openOfferBox(key, offerAad(SPACE, 't1', 'user-ada', 'user-cid'), box)).toBeNull();
  });

  it('opens to null for a sealed offer that fails the offer rules, and for junk', async () => {
    const key = await offerKey();
    const at = offerAad(SPACE, 't1', 'user-ada', 'user-bob');
    expect(await openOfferBox(key, at, await sealOfferBox(key, at, { name: 'a.mp4', size: -1 }))).toBeNull();
    expect(await openOfferBox(key, at, await sealOfferBox(key, at, null as unknown as typeof OFFER))).toBeNull();
    expect(await openOfferBox(key, at, 'A'.repeat(60))).toBeNull();
  });

  it('holds the worst offer a batch may carry inside its bound', async () => {
    const name = '\u0001'.repeat(MAX_FILE_NAME_LEN);
    const files = Array.from({ length: MAX_BATCH_FILES }, () => ({ name, size: MAX_FILE_SIZE_BYTES }));
    const box = await sealOfferBox(await offerKey(), offerAad(SPACE, 't1', 'user-ada', 'user-bob'), { name, size: MAX_BATCH_FILES * MAX_FILE_SIZE_BYTES, files });
    expect(box.length).toBeLessThanOrEqual(SEALED_OFFER_MAX_LEN);
    expect(box.length).toBeGreaterThan(SEALED_OFFER_MAX_LEN - 100);
    expect(sanitizeSealedBox(box, SEALED_OFFER_MAX_LEN)).toBe(box);
  });
});

describe('openInOrder', () => {
  const settle = () => new Promise<void>((resolve) => openInOrder(Promise.resolve(), () => resolve()));
  const later = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

  it('delivers in call order when a later open finishes first', async () => {
    const seen: string[] = [];
    openInOrder(later('first', 30), (v) => seen.push(v));
    openInOrder(Promise.resolve('second'), (v) => seen.push(v));
    openInOrder(later('third', 5), (v) => seen.push(v));
    await settle();
    expect(seen).toEqual(['first', 'second', 'third']);
  });

  it('survives a rejected open and a throwing delivery', async () => {
    const seen: string[] = [];
    const errors = console.error;
    console.error = () => {};
    try {
      openInOrder(Promise.reject(new Error('open failed')), (v) => seen.push(`bad:${String(v)}`));
      openInOrder(Promise.resolve('b'), () => {
        throw new Error('deliver failed');
      });
      openInOrder(Promise.resolve('c'), (v) => seen.push(v));
      await settle();
    } finally {
      console.error = errors;
    }
    expect(seen).toEqual(['c']);
  });
});

describe('openInOrderBy', () => {
  const later = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
  const settle = (key: string) => new Promise<void>((resolve) => openInOrderBy(key, Promise.resolve(), () => resolve()));

  it('delivers in call order per key when later work resolves first', async () => {
    const seen: string[] = [];
    openInOrderBy('k', later('first', 30), (v) => seen.push(v));
    openInOrderBy('k', Promise.resolve('second'), (v) => seen.push(v));
    await settle('k');
    expect(seen).toEqual(['first', 'second']);
  });

  it('skips only a rejected work own delivery and keeps the chain alive', async () => {
    const seen: string[] = [];
    const errors = console.error;
    console.error = () => {};
    try {
      openInOrderBy('k', Promise.reject(new Error('x')), (v) => seen.push(`bad:${String(v)}`));
      openInOrderBy('k', Promise.resolve('b'), (v) => seen.push(v));
      await settle('k');
    } finally {
      console.error = errors;
    }
    expect(seen).toEqual(['b']);
  });

  it('does not make one key wait on another', async () => {
    const seen: string[] = [];
    openInOrderBy('slow', later('slow', 40), (v) => seen.push(v));
    openInOrderBy('fast', Promise.resolve('fast'), (v) => seen.push(v));
    await settle('fast');
    expect(seen).toEqual(['fast']);
    await settle('slow');
    expect(seen).toEqual(['fast', 'slow']);
  });

  it('starts a fresh chain once a key has settled', async () => {
    const order: string[] = [];
    openInOrderBy('k', later(1, 10), () => order.push('a'));
    openInOrderBy('k', Promise.resolve(2), () => order.push('b'));
    await later(null, 40);
    expect(order).toEqual(['a', 'b']);
    // A fresh call after the chain settled starts a new chain and still delivers.
    openInOrderBy('k', Promise.resolve(3), () => order.push('c'));
    await later(null, 5);
    expect(order).toEqual(['a', 'b', 'c']);
  });
});

describe('the runtime', () => {
  it('derives a shared secret with X25519', async () => {
    const a = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    const b = await crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    const ab = await crypto.subtle.deriveBits({ name: 'X25519', public: b.publicKey }, a.privateKey, 256);
    const ba = await crypto.subtle.deriveBits({ name: 'X25519', public: a.publicKey }, b.privateKey, 256);
    expect(ab.byteLength).toBe(32);
    expect(new Uint8Array(ab)).toEqual(new Uint8Array(ba));
  });
});

describe('whispers', () => {
  type Crypto = typeof import('./chatCrypto');
  const SPACE_KEY = newSpaceKey();

  /** One client: its own copy of the module, so its own X25519 identity, as a separate app run has. */
  async function client(_name: string, sessionId: string, spaceKey = SPACE_KEY, identity?: Awaited<ReturnType<typeof newIdentity>>) {
    vi.resetModules();
    const c: Crypto = await import('./chatCrypto');
    const me = identity ?? (await newIdentity());
    return { c, me, userId: me.userId, sessionId, published: await c.publishedWhisperKey(spaceKey, SPACE, me), spaceKey };
  }
  type Client = Awaited<ReturnType<typeof client>>;

  /** `viewer` reading `other` out of presence, as a client does. */
  async function peerOf(viewer: Client, other: Client) {
    const key = await viewer.c.verifiedWhisperKey(viewer.spaceKey, SPACE, other.userId, other.published);
    return key && { key, published: other.published };
  }

  const body: ChatBody = { text: 'psst', replyTo: 'm0' };
  const to = ['user-bob', 'user-cy'];
  const aad = whisperAad(SPACE, 'w1', 'user-ada', to);

  async function setup() {
    const ada = await client('user-ada', 'sess-ada');
    const bob = await client('user-bob', 'sess-bob');
    const cy = await client('user-cy', 'sess-cy');
    const eve = await client('user-eve', 'sess-eve');
    const recipients = await Promise.all(
      [bob, cy].map(async (r) => ({ sessionId: r.sessionId, ...(await peerOf(ada, r))! })),
    );
    const sealedBy = await ada.c.sealWhisper(SPACE, 'w1', aad, body, recipients);
    return { ada, bob, cy, eve, ...sealedBy };
  }

  const openAs = async (who: Client, from: Client, args: { aad?: string; mid?: string; box: string; keys: Record<string, string>; session?: string }) =>
    who.c.openWrapped(SPACE, args.mid ?? 'w1', args.aad ?? aad, args.box, args.keys, args.session ?? who.sessionId, (await peerOf(who, from))!);

  it('confirms a Space key by any member whose whisper key it verifies, and has no answer without one', async () => {
    const ada = await client('user-ada', 'sess-ada');
    const wrong = await client('user-bob', 'sess-bob', newSpaceKey());
    const members = [{ userId: wrong.userId, whisperKey: wrong.published }, { userId: ada.userId, whisperKey: ada.published }];
    expect(await ada.c.keyMatchesMembers(SPACE_KEY, SPACE, members)).toBe(true);
    expect(await ada.c.keyMatchesMembers(newSpaceKey(), SPACE, members)).toBe(false);
    expect(await ada.c.keyMatchesMembers(SPACE_KEY, SPACE, [{ userId: 'user-cy', whisperKey: '' }])).toBeNull();
  });

  it('is published as 32 bytes and a 32-byte MAC in the shape the wire accepts', async () => {
    const { published } = await client('user-ada', 'sess-ada');
    expect(sanitizeWhisperKey(published)).toBe(published);
  });

  it('opens at each recipient session, which has the sender as its published key', async () => {
    const { ada, bob, cy, box, keys } = await setup();
    expect(Object.keys(keys).sort()).toEqual(['sess-bob', 'sess-cy']);
    expect(await openAs(bob, ada, { box, keys })).toStrictEqual(body);
    expect(await openAs(cy, ada, { box, keys })).toStrictEqual(body);
  });

  it('does not open for a session it was not wrapped for', async () => {
    const { ada, eve, box, keys } = await setup();
    expect(await openAs(eve, ada, { box, keys })).toBeNull();
    expect(await openAs(eve, ada, { box, keys, session: 'sess-bob' })).toBeNull();
  });

  describe('a call handshake', () => {
    const payload = { sdp: { type: 'offer', sdp: 'v=0' } };
    const hAad = handshakeAad(SPACE, 'offer', '', 'sess-ada', 'sess-bob');

    async function sealedToBob(over?: Client) {
      const ada = await client('user-ada', 'sess-ada');
      const bob = over ?? (await client('user-bob', 'sess-bob'));
      const box = await ada.c.sealHandshake(SPACE, (await peerOf(ada, bob))!, hAad, payload);
      return { ada, bob, box };
    }

    it('opens at the other end under the same AAD', async () => {
      const { ada, bob, box } = await sealedToBob();
      expect(await bob.c.openHandshake(SPACE, (await peerOf(bob, ada))!, hAad, box)).toStrictEqual(payload);
    });

    it('does not open with any AAD element changed', async () => {
      const { ada, bob, box } = await sealedToBob();
      const them = (await peerOf(bob, ada))!;
      const variants = [
        handshakeAad(SPACE, 'answer', '', 'sess-ada', 'sess-bob'),
        handshakeAad(SPACE, 'offer', 'r1', 'sess-ada', 'sess-bob'),
        handshakeAad(SPACE, 'offer', '', 'sess-bob', 'sess-ada'),
        handshakeAad(SPACE, 'offer', '', 'sess-ada', 'sess-cy'),
        handshakeAad('other-space', 'offer', '', 'sess-ada', 'sess-bob'),
      ];
      for (const v of variants) expect(await bob.c.openHandshake(SPACE, them, v, box), v).toBeNull();
    });

    it('does not open under the whisper-wrap purpose, whatever the AAD', async () => {
      const ada = await client('user-ada', 'sess-ada');
      const bob = await client('user-bob', 'sess-bob');
      const wrapAd = wrapAad(SPACE, 'w1', 'sess-bob');
      const asHandshake = await ada.c.sealHandshake(SPACE, (await peerOf(ada, bob))!, wrapAd, { x: 1 });
      expect(await bob.c.openWrapped(SPACE, 'w1', aad, body.text, { 'sess-bob': asHandshake }, 'sess-bob', (await peerOf(bob, ada))!)).toBeNull();
      const wrapped = await ada.c.sealWhisper(SPACE, 'w1', aad, body, [{ sessionId: 'sess-bob', ...(await peerOf(ada, bob))! }]);
      expect(await bob.c.openHandshake(SPACE, (await peerOf(bob, ada))!, wrapAd, wrapped.keys['sess-bob']!)).toBeNull();
    });

    it('does not open for a third party, and junk is null', async () => {
      const { ada, box } = await sealedToBob();
      const eve = await client('user-eve', 'sess-eve');
      expect(await eve.c.openHandshake(SPACE, (await peerOf(eve, ada))!, hAad, box)).toBeNull();
      expect(await ada.c.openHandshake(SPACE, (await peerOf(ada, eve))!, hAad, 'not a box')).toBeNull();
    });
  });

  it('opens at every session of a member, each wrapped on its own', async () => {
    const ada = await client('user-ada', 'sess-ada');
    const bob = await client('user-bob', 'sess-bob');
    const peer = (await peerOf(ada, bob))!;
    const { box, keys } = await ada.c.sealWhisper(SPACE, 'w1', aad, body, [{ sessionId: 's1', ...peer }, { sessionId: 's2', ...peer }]);
    expect(keys.s1).not.toBe(keys.s2);
    expect(await openAs(bob, ada, { box, keys, session: 's1' })).toStrictEqual(body);
    expect(await openAs(bob, ada, { box, keys, session: 's2' })).toStrictEqual(body);
    expect(await openAs(bob, ada, { box, keys, session: 's3' })).toBeNull();
  });

  it('opens to null when the sender, mid, recipients or a wrapped key were changed', async () => {
    const { ada, bob, cy, box, keys } = await setup();
    expect(await openAs(bob, ada, { box, keys, aad: whisperAad(SPACE, 'w1', 'user-eve', to) })).toBeNull();
    expect(await openAs(bob, ada, { box, keys, aad: whisperAad(SPACE, 'w2', 'user-ada', to) })).toBeNull();
    expect(await openAs(bob, ada, { box, keys, aad: whisperAad(SPACE, 'w1', 'user-ada', ['user-bob']) })).toBeNull();
    expect(await openAs(bob, ada, { box, keys, mid: 'w2' })).toBeNull();
    expect(await openAs(bob, ada, { box, keys: { 'sess-bob': keys['sess-cy']! } })).toBeNull();
    expect(await openAs(cy, ada, { box, keys: { 'sess-cy': keys['sess-bob']! } })).toBeNull();
    const bytes = fromBase64(box);
    bytes[bytes.length - 1] ^= 1;
    expect(await openAs(bob, ada, { box: toBase64(bytes), keys })).toBeNull();
  });

  it('reads the recipients in either order', () => {
    expect(whisperAad(SPACE, 'w1', 'user-ada', ['user-cy', 'user-bob'])).toBe(aad);
  });

  it('refuses a key MAC\'d under another Space key, for another userId, or tampered with', async () => {
    const { ada, bob } = await setup();
    const other = await client('user-ada', 'sess-ada', newSpaceKey(), ada.me);
    const verify = (userId: string, published: string, spaceId = SPACE) => bob.c.verifiedWhisperKey(bob.spaceKey, spaceId, userId, published);
    expect(await verify(ada.userId, other.published)).toBeNull();
    expect(await verify(bob.userId, ada.published)).toBeNull();
    expect(await verify(ada.userId, ada.published, 'other-space')).toBeNull();
    const [pub, mac, signature] = ada.published.split('.') as [string, string, string];
    expect(await verify(ada.userId, `${bob.published.split('.')[0]}.${mac}.${signature}`)).toBeNull();
    expect(await verify(ada.userId, `${pub}`)).toBeNull();
    expect(await verify(ada.userId, `${pub}.${mac}`)).toBeNull();
    expect(await verify(ada.userId, `${pub}.${pub}.${mac}`)).toBeNull();
    expect(await verify(ada.userId, `${pub}.${mac}.${bob.published.split('.')[2]}`)).toBeNull();
    expect(await verify(ada.userId, ada.published)).not.toBeNull();
    expect(await verify(ada.userId, `${ada.published}.later`)).not.toBeNull();
  });

  it("refuses a whisper key another holder of the Space key made for a member's userId", async () => {
    const spaceKey = newSpaceKey();
    const spaceId = 'space-1';
    const ada = await newIdentity();
    const mallory = await newIdentity();
    const text = new TextEncoder();
    const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
    const pub = toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
    const base = await crypto.subtle.importKey('raw', fromBase64(spaceKey.replaceAll('-', '+').replaceAll('_', '/')), 'HKDF', false, ['deriveKey']);
    const macKey = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(`chickadee/whisper-key-mac/v1:${spaceId}`) },
      base,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    );
    const mac = toBase64(new Uint8Array(await crypto.subtle.sign('HMAC', macKey, text.encode(JSON.stringify([ada.userId, pub])))));
    const signed = (who: typeof ada) => who.sign(JSON.stringify(['chickadee/whisper-key/v1', spaceId, ada.userId, pub]));
    expect(await verifiedWhisperKey(spaceKey, spaceId, ada.userId, `${pub}.${mac}`)).toBeNull();
    expect(await verifiedWhisperKey(spaceKey, spaceId, ada.userId, `${pub}.${mac}.${await signed(mallory)}`)).toBeNull();
    expect(await verifiedWhisperKey(spaceKey, spaceId, ada.userId, `${pub}.${mac}.${await signed(ada)}`)).not.toBeNull();
  });
});
