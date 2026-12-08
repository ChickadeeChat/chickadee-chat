import { describe, expect, it } from 'vitest';
import { wireCap, SEALED_ROOM_MAX_LEN } from './sanitize';
import {
  sanitizeRoomFeatures,
  withRoomFeature,
  MAX_ROOMS,
  sanitizeRoomList,
  MAX_SPACE_FALLBACKS,
  sanitizeSignalingEndpoints,
  MAX_SPACE_NOTE_LEN,
  sanitizeSpaceNote,
} from './spaceSanitize';
import { MAX_SIGNALING_URL_LEN } from './signalingEndpoints';

describe('sanitizeSpaceNote', () => {
  it('keeps line breaks, and drops other controls, bidi overrides, trailing spaces and blank runs', () => {
    expect(sanitizeSpaceNote(' Port 7777\r\n\r\n\r\n\tPass: \u202Eabc\u0007 \n')).toBe('Port 7777\n\n Pass: abc');
  });

  it('cuts whole graphemes past MAX_SPACE_NOTE_LEN units, and is null when nothing is left', () => {
    expect(sanitizeSpaceNote('a'.repeat(MAX_SPACE_NOTE_LEN + 10))).toHaveLength(MAX_SPACE_NOTE_LEN);
    expect(sanitizeSpaceNote('a'.repeat(MAX_SPACE_NOTE_LEN - 1) + '\u{1F1F3}\u{1F1F1}')).toBe('a'.repeat(MAX_SPACE_NOTE_LEN - 1));
    expect(sanitizeSpaceNote(' \n\t ')).toBeNull();
    expect(sanitizeSpaceNote(42)).toBeNull();
  });
});

describe('withRoomFeature', () => {
  it('switches one feature off in canonical order, and back on, with nothing off as undefined', () => {
    expect(withRoomFeature(['reactions'], 'soundboard', false)).toEqual(['soundboard', 'reactions']);
    expect(withRoomFeature(['soundboard', 'reactions'], 'soundboard', false)).toEqual(['soundboard', 'reactions']);
    expect(withRoomFeature(['chat', 'reactions'], 'chat', true)).toEqual(['reactions']);
    expect(withRoomFeature(['chat'], 'chat', true)).toBeUndefined();
    expect(withRoomFeature(undefined, 'reactions', true)).toBeUndefined();
  });
});

describe('sanitizeRoomFeatures', () => {
  it('keeps known features in one canonical order, once each', () => {
    expect(sanitizeRoomFeatures(['reactions', 'soundboard', 'reactions'])).toEqual(['soundboard', 'reactions']);
  });

  it('drops anything else, and reads a non-array as nothing switched off', () => {
    expect(sanitizeRoomFeatures(['chat', 'camera', 7, null])).toEqual(['chat']);
    expect(sanitizeRoomFeatures('chat')).toEqual([]);
    expect(sanitizeRoomFeatures(undefined)).toEqual([]);
  });
});

describe('sanitizeSignalingEndpoints', () => {
  it('normalizes and preserves order', () => {
    expect(sanitizeSignalingEndpoints(['wss://a.example.com', 'b.example.com:8080'])).toEqual([
      'wss://a.example.com',
      'ws://b.example.com:8080',
    ]);
  });

  it("rejects non-WebSocket schemes: these URLs go straight to every member's WebSocket constructor", () => {
    expect(sanitizeSignalingEndpoints(['http://evil.example.com', 'javascript:alert(1)', 'file:///etc/passwd'])).toEqual([]);
  });

  it('keeps the usable entries when only some are bad', () => {
    expect(sanitizeSignalingEndpoints(['http://bad', 'ws://good:1'])).toEqual(['ws://good:1']);
  });

  it('de-duplicates entries differing only in canonical form', () => {
    expect(sanitizeSignalingEndpoints(['ws://a:1', 'WS://A:1/'])).toEqual(['ws://a:1']);
  });

  it('caps the list', () => {
    const many = Array.from({ length: MAX_SPACE_FALLBACKS + 3 }, (_, i) => `ws://h${i}:1`);
    expect(sanitizeSignalingEndpoints(many)).toHaveLength(MAX_SPACE_FALLBACKS);
  });

  // Frozen with v1.0: every installed parser and embedded server cuts a Space's list to it.
  it('holds four hosts of three addresses each', () => {
    expect(MAX_SPACE_FALLBACKS).toBe(12);
  });

  it('drops an over-long URL before parsing it', () => {
    const huge = 'ws://' + 'a'.repeat(MAX_SIGNALING_URL_LEN) + '.example.com';
    expect(sanitizeSignalingEndpoints([huge, 'ws://ok:1'])).toEqual(['ws://ok:1']);
  });

  it('returns an empty list for non-array and non-string input', () => {
    expect(sanitizeSignalingEndpoints(undefined)).toEqual([]);
    expect(sanitizeSignalingEndpoints('ws://a:1')).toEqual([]);
    expect(sanitizeSignalingEndpoints([null, 42, {}, []])).toEqual([]);
  });
});

describe('sanitizeRoomList', () => {
  const BOX = 'QUJD'.repeat(12);

  it('passes a normal list through, its label and icon only in the box', () => {
    expect(sanitizeRoomList([{ id: 'lounge', box: BOX, label: 'Lounge', icon: 'sofa' }])).toEqual([{ id: 'lounge', box: BOX }]);
  });

  it('returns [] for non-arrays and drops malformed entries', () => {
    expect(sanitizeRoomList(undefined)).toEqual([]);
    expect(sanitizeRoomList('rooms')).toEqual([]);
    expect(sanitizeRoomList([null, 42, {}, { id: '' }, { id: 'a' }])).toEqual([]);
  });

  it('drops a room without a box or with one past the cap, clamps the id, de-dupes by id, keeps createdBy', () => {
    const [a, b] = sanitizeRoomList([
      { id: 'a', box: BOX, createdBy: 'uid-1' },
      { id: 'x'.repeat(500), box: BOX },
      { id: 'a', box: BOX },
      { id: 'c', box: 'not base64!' },
      { id: 'd', box: 'A'.repeat(wireCap(SEALED_ROOM_MAX_LEN) + 4) },
    ]);
    expect(a).toEqual({ id: 'a', box: BOX, createdBy: 'uid-1' });
    expect(b!.id).toHaveLength(128);
    expect(sanitizeRoomList([{ id: 'a', box: BOX }, { id: 'a', box: BOX }, { id: 'c', box: 'not base64!' }])).toHaveLength(1);
  });

  it("drops a room whose id holds the server's room-key separator", () => {
    expect(sanitizeRoomList([{ id: 'b', box: BOX }, { id: 'b:c', box: BOX }]).map((r) => r.id)).toEqual(['b']);
  });

  it("drops a room whose id takes the client's reserved `__` prefix", () => {
    expect(sanitizeRoomList([{ id: '__space__', box: BOX }, { id: '_a', box: BOX }]).map((r) => r.id)).toEqual(['_a']);
  });

  it('caps the list at MAX_ROOMS', () => {
    const flood = Array.from({ length: MAX_ROOMS + 10 }, (_, i) => ({ id: `r${i}`, box: BOX }));
    expect(sanitizeRoomList(flood)).toHaveLength(MAX_ROOMS);
  });

  it('keeps a valid user limit and strips a malformed one without dropping the room', () => {
    const rooms = sanitizeRoomList([
      { id: 'duo', box: BOX, userLimit: 2 },
      { id: 'big', box: BOX, userLimit: 99 },
      { id: 'odd', box: BOX, userLimit: '3' },
    ]);
    expect(rooms.map((r) => r.userLimit)).toEqual([2, undefined, undefined]);
    expect(rooms[1]).not.toHaveProperty('userLimit');
  });

  it('keeps switched-off features in canonical order, and omits the key when none remain', () => {
    const [quiet, loud] = sanitizeRoomList([
      { id: 'quiet', box: BOX, featuresOff: ['reactions', 'bogus', 'chat'] },
      { id: 'loud', box: BOX, featuresOff: ['bogus'] },
    ]);
    expect(quiet!.featuresOff).toEqual(['chat', 'reactions']);
    expect(loud).not.toHaveProperty('featuresOff');
  });
});
