import { describe, expect, it } from 'vitest';
import { openedSignal, parseClientMessage, parseServerMessage } from './wire';
import { MAX_PEERS_HYBRID, MAX_SPACE_ROSTER } from './capacity';
import type { ClientMessage, Peer, Room, ServerMessage, SoundboardClipMeta, SpacePresence } from './protocol';
import {
  MAX_MOVED_FROM,
  SEALED_AVATAR_MAX_LEN,
  SEALED_MAX_LEN,
  SEALED_OFFER_MAX_LEN,
  SEALED_SIGNAL_MAX_LEN,
  SEALED_SOUNDBOARD_MAX_LEN,
  SEALED_STATUS_MAX_LEN,
  SEALED_TEXT_MAX_LEN,
  wireCap,
} from './sanitize';
import { CHAT_REPLAY_MAX, MAX_WHISPER_RECIPIENTS, type ChatImageMeta } from './chatSanitize';
import { MAX_ROOMS, MAX_SPACE_MOVE_SESSIONS } from './spaceSanitize';

// An opaque box in shape alone: the wire never opens one.
const BOX = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eg==';
// A published whisper key and a wrapped message key, in shape alone.
const WKEY = `${'A'.repeat(43)}=.${'B'.repeat(43)}=.${'s'.repeat(86)}`;
const WRAP = 'C'.repeat(80);
const KEYS = { 'session-bob': WRAP, 'session-cy': WRAP };
const SPEC = { count: 2, sides: 6, modifier: 3 };
const NONCE = 'AAAAAAAAAAAAAAAAAAAAAA==';
const RMID = 'f4db15cc-bb94-442b-9f11-3851dcc39fb3';
// An identity key and a signature, in shape alone: the wire checks shapes, never signatures.
const OWNER_KEY = 'o'.repeat(43);
const SIG = 's'.repeat(86);
const CHAIN = [{ gen: 3, ownerId: OWNER_KEY, sig: SIG }, { gen: 4, ownerId: 'b'.repeat(43), sig: SIG }];

describe('parseClientMessage / parseServerMessage', () => {
  it('parses a well-formed typed message', () => {
    expect(parseClientMessage('{"type":"ping"}')).toEqual({ type: 'ping' });
    expect(parseServerMessage('{"type":"pong"}')).toEqual({ type: 'pong' });
  });

  it('rejects malformed JSON', () => {
    expect(parseClientMessage('{nope')).toBeNull();
    expect(parseClientMessage('')).toBeNull();
  });

  it('rejects JSON without a string type discriminant', () => {
    expect(parseClientMessage('{"foo":1}')).toBeNull();
    expect(parseClientMessage('{"type":42}')).toBeNull();
    expect(parseClientMessage('"just a string"')).toBeNull();
    expect(parseClientMessage('null')).toBeNull();
    expect(parseClientMessage('[1,2]')).toBeNull();
  });
});

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
/** No one real message carries all of these types' optional fields: they exclude each other. */
type Exclusive = 'chat' | 'roll';
/** Each type's first sample carries every optional field, so the compiler insists on them. */
type Corpus = {
  readonly [T in ServerMessage['type']]: readonly [T extends Exclusive ? Of<T> : Required<Of<T>>, ...Of<T>[]];
};

const ADA = 'session-ada';
const SDP: RTCSessionDescriptionInit = { type: 'offer', sdp: 'v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1\r\ns=-\r\n' };
// What Chromium's RTCIceCandidate.toJSON() sends.
const CANDIDATE: RTCIceCandidateInit = {
  candidate: 'candidate:842163049 1 udp 1677729535 203.0.113.7 54321 typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag Wk2x network-cost 999',
  sdpMid: '0',
  sdpMLineIndex: 0,
  usernameFragment: 'Wk2x',
};
const CLIPS: SoundboardClipMeta[] = [
  { hash: 'a'.repeat(64), name: 'Air Horn', durationMs: 2000, sizeBytes: 40000, group: 'Party', icon: 'bell', color: '#ff6700' },
  { hash: 'b'.repeat(64), name: 'Ding', durationMs: 500, sizeBytes: 12000, group: 'Party' },
];
const PEER: Peer = {
  id: ADA,
  userId: 'user-ada',
  nameBox: BOX,
  muted: true,
  speaking: true,
  cameraOn: true,
  screenStreamId: 'stream-123',
  deafened: true,
  statusBox: BOX,
  avatarBox: BOX,
  voiceBox: BOX,
  accentBox: BOX,
  wantsVideo: false,
  videoSubscriptions: ['user-bob'],
  soundboardBox: BOX,
  sharedFolder: true,
  whispersOff: true,
  whisperKey: WKEY,
  caps: ['future-feature'],
  hostFp: 'f'.repeat(43),
};
const QUIET_PEER: Peer = {
  id: 'session-bob',
  userId: 'user-bob',
  nameBox: '',
  muted: false,
  speaking: false,
  cameraOn: false,
  screenStreamId: null,
  deafened: false,
  statusBox: '',
  avatarBox: '',
  voiceBox: '',
  accentBox: '',
  wantsVideo: true,
  videoSubscriptions: [],
  soundboardBox: '',
  sharedFolder: false,
  whispersOff: false,
  whisperKey: '',
  caps: [],
  hostFp: '',
};
const ONLINE: SpacePresence = { peer: PEER, roomId: 'general' };
const OFFLINE: SpacePresence = { peer: QUIET_PEER, roomId: null, leftAt: 1790515973076 };
const ROOMS: Room[] = [
  { id: 'general', box: BOX, createdBy: 'user-ada', userLimit: 4, featuresOff: ['soundboard', 'chat'] },
  { id: 'lounge', box: BOX },
];
const URLS = ['wss://backup-one.example.com', 'ws://lan.example.com:8080'];
const BANS = [{ userId: 'user-eve', nameBox: BOX }];
const LEDGER = { gen: 4, rev: 1_763_470_000_000, hosts: [{ userId: OWNER_KEY, fp: 'f'.repeat(43) }, { url: URLS[0] }], bans: BANS, switches: { locked: true, sharedFoldersOff: false, spaceChatOff: false }, sig: SIG };
const IMAGE: ChatImageMeta = { hash: 'e'.repeat(64), mime: 'image/webp', width: 800, height: 600, sizeBytes: 40000 };

const SERVER_SAMPLES: Corpus = {
  'space-presence': [{ type: 'space-presence', presence: [ONLINE, OFFLINE] }],
  'space-peer-update': [{ type: 'space-peer-update', presence: ONLINE }, { type: 'space-peer-update', presence: OFFLINE }],
  'space-peer-remove': [{ type: 'space-peer-remove', userId: 'user-bob' }],
  'space-peer-room': [
    { type: 'space-peer-room', userId: 'user-ada', roomId: null, leftAt: 1_700_000_000_000 },
    { type: 'space-peer-room', userId: 'user-ada', roomId: 'lounge' },
  ],
  'space-peer-status': [
    { type: 'space-peer-status', userId: 'user-ada', box: BOX },
    { type: 'space-peer-status', userId: 'user-ada', box: '' },
  ],
  'space-peer-soundboard': [{ type: 'space-peer-soundboard', userId: 'user-ada', box: BOX }],
  'space-peer-shared-folder': [{ type: 'space-peer-shared-folder', userId: 'user-ada', shared: true }],
  'space-peer-host': [{ type: 'space-peer-host', userId: 'user-ada', fp: 'f'.repeat(43) }, { type: 'space-peer-host', userId: 'user-ada', fp: '' }],
  'space-peer-whispers': [{ type: 'space-peer-whispers', userId: 'user-ada', off: true, key: WKEY }, { type: 'space-peer-whispers', userId: 'user-ada', off: false, key: '' }],
  welcome: [
    {
      type: 'welcome',
      selfId: 'session-me',
      peers: [PEER, QUIET_PEER],
      rooms: ROOMS,
      roomsRev: 3,
      spotlightHolderId: ADA,
      spotlightKind: 'screen',
      ownerId: 'user-ada',
      ownerChain: CHAIN,
      bannerBox: BOX,
      uiAccentBox: BOX,
      noteBox: BOX,
      moderatorId: ADA,
      mutedSoundboards: ['user-bob'],
      lockedRooms: ['lounge'],
      bannedUsers: BANS,
      fallbackSignalingUrls: URLS,
      spaceNameBox: BOX,
      spaceSwitches: { locked: true, sharedFoldersOff: true, spaceChatOff: false },
      ledger: LEDGER,
      recentSpaceChat: [
        { userId: 'user-ada', mid: 'ua:1', nameBox: BOX, box: BOX, ago: 120_000 },
        { userId: 'user-bob', mid: 'ub:8', nameBox: '', box: BOX, ago: 0 },
      ],
      recentRoomChat: [
        { userId: 'user-bob', mid: 'ub:9', room: 'general', nameBox: BOX, box: BOX, ago: 5_000 },
        { userId: 'user-ada', mid: RMID, room: 'general', nameBox: BOX, box: BOX, nonce: NONCE, ago: 4_000 },
      ],
      sealedRolls: true,
      spaceMove: true,
      rehome: true,
      carry: true,
      sourceUrl: 'https://github.com/ChickadeeChat/chickadee-chat',
    },
    {
      type: 'welcome',
      selfId: 'session-me',
      peers: [],
      rooms: [],
      spotlightHolderId: null,
      spotlightKind: null,
      ownerId: null,
      bannerBox: null,
      uiAccentBox: null,
      moderatorId: 'session-me',
      mutedSoundboards: [],
      lockedRooms: [],
      bannedUsers: [],
      fallbackSignalingUrls: [],
      spaceSwitches: {},
      ledger: null,
    },
    // A room switch: no Space fields, since absence means "no update".
    { type: 'welcome', selfId: 'session-me', peers: [PEER], rooms: ROOMS, spotlightHolderId: null, spotlightKind: null, moderatorId: 'session-me', mutedSoundboards: [] },
    // The lobby.
    { type: 'welcome', selfId: 'session-me', peers: [], rooms: ROOMS },
  ],
  'peer-joined': [{ type: 'peer-joined', peer: PEER }, { type: 'peer-joined', peer: QUIET_PEER }],
  'peer-left': [{ type: 'peer-left', peerId: ADA, dropped: true }, { type: 'peer-left', peerId: ADA }],
  'host-addresses-ack': [{ type: 'host-addresses-ack', spaceId: 'friday', accepted: true }, { type: 'host-addresses-ack', spaceId: 'friday', accepted: false }],
  'space-status': [{ type: 'space-status', spaceId: 'nope', exists: false, reason: 'wrong-secret' }, { type: 'space-status', spaceId: 'friday', exists: true }, { type: 'space-status', spaceId: 'nope', exists: false }],
  offer: [
    { type: 'offer', from: ADA, box: BOX },
  ],
  answer: [
    { type: 'answer', from: ADA, box: BOX },
  ],
  'ice-candidate': [
    { type: 'ice-candidate', from: ADA, box: BOX },
  ],
  relink: [{ type: 'relink', from: ADA }],
  'file-offer': [
    { type: 'file-offer', from: ADA, transferId: 'tr-2', box: 'A'.repeat(SEALED_OFFER_MAX_LEN) },
  ],
  'file-cancel': [
    { type: 'file-cancel', from: ADA, transferId: 'tr-1', reason: 'declined' },
    { type: 'file-cancel', from: ADA, transferId: 'tr-1' },
  ],
  'file-fetch-request': [{ type: 'file-fetch-request', from: ADA, requestId: 'req-1', transferId: 'tr-1' }],
  'file-fetch-signal': [
    { type: 'file-fetch-signal', from: ADA, requestId: 'req-1', box: BOX },
  ],
  'file-fetch-cancel': [
    { type: 'file-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'cancelled' },
    { type: 'file-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'mic-state': [{ type: 'mic-state', from: ADA, muted: true }],
  'speaking-state': [{ type: 'speaking-state', from: ADA, speaking: true }],
  'cam-state': [{ type: 'cam-state', from: ADA, on: true }],
  'screen-state': [{ type: 'screen-state', from: ADA, streamId: 'stream-123' }, { type: 'screen-state', from: ADA, streamId: null }],
  'deafen-state': [{ type: 'deafen-state', from: ADA, deafened: true }],
  'status-state': [
    { type: 'status-state', from: ADA, box: BOX },
    { type: 'status-state', from: ADA, box: '' },
  ],
  'avatar-state': [{ type: 'avatar-state', from: ADA, box: BOX }, { type: 'avatar-state', from: ADA, box: '' }],
  'voice-state': [{ type: 'voice-state', from: ADA, box: BOX }],
  'accent-state': [{ type: 'accent-state', from: ADA, box: BOX }, { type: 'accent-state', from: ADA, box: '' }],
  'name-state': [{ type: 'name-state', from: ADA, box: BOX }],
  'soundboard-manifest-state': [{ type: 'soundboard-manifest-state', from: ADA, box: BOX }],
  'soundboard-trigger': [
    { type: 'soundboard-trigger', from: ADA, source: 'preset', clipId: 'air-horn' },
    { type: 'soundboard-trigger', from: ADA, source: 'custom', clipId: 'a'.repeat(64) },
  ],
  'soundboard-stop': [{ type: 'soundboard-stop', from: ADA }],
  'soundboard-fetch-request': [{ type: 'soundboard-fetch-request', from: ADA, requestId: 'req-1', hashes: ['a'.repeat(64), 'b'.repeat(64)] }],
  'soundboard-fetch-signal': [
    { type: 'soundboard-fetch-signal', from: ADA, requestId: 'req-1', box: BOX },
  ],
  'soundboard-fetch-cancel': [
    { type: 'soundboard-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'unavailable' },
    { type: 'soundboard-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'chat-image-fetch-request': [{ type: 'chat-image-fetch-request', from: ADA, requestId: 'req-1', hashes: [IMAGE.hash] }],
  'chat-image-fetch-signal': [
    { type: 'chat-image-fetch-signal', from: ADA, requestId: 'req-1', box: BOX },
  ],
  'chat-image-fetch-cancel': [
    { type: 'chat-image-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'busy' },
    { type: 'chat-image-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'shared-folder-fetch-request': [
    { type: 'shared-folder-fetch-request', from: ADA, requestId: 'dl-1', box: BOX },
  ],
  'shared-folder-fetch-signal': [
    { type: 'shared-folder-fetch-signal', from: ADA, requestId: 'req-1', box: BOX },
  ],
  'shared-folder-fetch-cancel': [
    { type: 'shared-folder-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'unchanged' },
    { type: 'shared-folder-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'shared-folder-notice': [{ type: 'shared-folder-notice', from: ADA, shared: true }, { type: 'shared-folder-notice', from: ADA, shared: false }],
  'shared-folder-state': [{ type: 'shared-folder-state', from: ADA, shared: true }],
  'host-state': [{ type: 'host-state', from: ADA, fp: 'f'.repeat(43) }, { type: 'host-state', from: ADA, fp: '' }],
  'whisper-state': [{ type: 'whisper-state', from: ADA, off: true, key: WKEY }, { type: 'whisper-state', from: ADA, off: false, key: '' }],
  'sink-state': [
    { type: 'sink-state', from: ADA, subscriptions: ['user-bob'], wantsVideo: true },
    { type: 'sink-state', from: ADA, subscriptions: [], wantsVideo: false },
  ],
  'spotlight-state': [
    { type: 'spotlight-state', holderId: ADA, kind: 'screen' },
    { type: 'spotlight-state', holderId: ADA, kind: 'camera' },
    { type: 'spotlight-state', holderId: null, kind: null },
  ],
  'spotlight-busy': [{ type: 'spotlight-busy', holderId: ADA }],
  'rooms-updated': [{ type: 'rooms-updated', spaceId: 'friday', rooms: ROOMS, rev: 4 }],
  'space-renamed': [{ type: 'space-renamed', spaceId: 'friday', box: BOX }],
  'owner-state': [{ type: 'owner-state', spaceId: 'friday', ownerId: 'b'.repeat(43), ownerChain: CHAIN }, { type: 'owner-state', spaceId: 'friday', ownerId: null }],
  'banner-state': [
    { type: 'banner-state', spaceId: 'friday', box: BOX, updatedBy: 'user-ada' },
    { type: 'banner-state', spaceId: 'friday', box: null, updatedBy: 'user-ada' },
  ],
  'space-ui-accent-state': [
    { type: 'space-ui-accent-state', spaceId: 'friday', box: BOX, updatedBy: 'user-ada' },
    { type: 'space-ui-accent-state', spaceId: 'friday', box: null, updatedBy: 'user-ada' },
  ],
  'space-note-state': [
    { type: 'space-note-state', spaceId: 'friday', box: BOX, updatedBy: 'user-ada' },
    { type: 'space-note-state', spaceId: 'friday', box: null, updatedBy: 'user-ada' },
  ],
  'moderator-state': [{ type: 'moderator-state', holderId: ADA }, { type: 'moderator-state', holderId: null }],
  'room-lock-state': [{ type: 'room-lock-state', spaceId: 'friday', room: 'lounge', locked: true }],
  'space-switch-state': [
    { type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: true },
    { type: 'space-switch-state', spaceId: 'friday', name: 'spaceChatOff', on: false },
  ],
  'soundboard-mute-state': [{ type: 'soundboard-mute-state', room: 'general', userId: 'user-bob', muted: true }],
  'ban-state': [{ type: 'ban-state', spaceId: 'friday', bannedUsers: BANS }],
  rehome: [{ type: 'rehome', from: ADA }],
  'ledger-state': [{ type: 'ledger-state', spaceId: 'friday', ledger: LEDGER }, { type: 'ledger-state', spaceId: 'friday', ledger: { gen: 0, rev: 0, hosts: [], bans: [], switches: {}, sig: SIG } }],
  'space-fallbacks-state': [{ type: 'space-fallbacks-state', spaceId: 'friday', urls: URLS }],
  kicked: [
    { type: 'kicked', scope: 'room', room: 'general', reason: 'room-full' },
    { type: 'kicked', scope: 'room', room: 'general', reason: 'room-deleted' },
    { type: 'kicked', scope: 'space', spaceId: 'friday', reason: 'banned' },
  ],
  'join-denied': [
    { type: 'join-denied', spaceId: 'friday', reason: 'space-moved', ownerId: OWNER_KEY, ownerChain: CHAIN, sig: SIG },
    { type: 'join-denied', spaceId: 'friday', reason: 'identity-conflict' },
    { type: 'join-denied', spaceId: 'friday', reason: 'space-full' },
    { type: 'join-denied', spaceId: 'friday', reason: 'space-moved' },
  ],
  chat: [
    { type: 'chat', from: ADA, userId: 'user-ada', mid: 'ua:2', box: BOX, room: 'general' },
    { type: 'chat', from: ADA, userId: 'user-ada', mid: 'ua:3', reaction: true, box: BOX },
    { type: 'chat', from: ADA, userId: 'user-ada', mid: 'ua:4', box: BOX, scope: 'space' },
    { type: 'chat', from: ADA, userId: 'user-ada', mid: 'ua:2', box: BOX, room: 'general', edit: true },
  ],
  whisper: [
    { type: 'whisper', from: ADA, userId: 'user-ada', to: ['user-bob', 'user-cy'], mid: 'ua:5', box: BOX, keys: KEYS, edit: true },
    { type: 'whisper', from: ADA, userId: 'user-ada', to: ['user-bob'], mid: 'ua:6', box: BOX, keys: { 'session-bob': WRAP } },
  ],
  'space-moved': [{ type: 'space-moved', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, keys: { 'session-bob': WRAP }, sig: SIG }],
  roll: [
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, nonce: NONCE, room: 'general' },
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, nonce: NONCE, scope: 'space' },
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, nonce: NONCE, to: ['user-bob', 'user-cy'], keys: { 'session-bob': WRAP } },
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, nonce: NONCE, to: ['user-bob'], keys: {} },
  ],
  challenge: [{ type: 'challenge', nonce: 'n'.repeat(43) }],
  pong: [{ type: 'pong' }],
};

// Modeled on what a real server sends through the whole smoke test, so a
// builder that drops or rewrites a field the server really sends fails here.
describe('parseServerMessage passes every message the server sends unchanged', () => {
  for (const [type, samples] of Object.entries(SERVER_SAMPLES)) {
    it(type, () => {
      for (const sample of samples) expect(parseServerMessage(JSON.stringify(sample))).toStrictEqual(sample);
    });
  }
});

type ClientOf<T extends ClientMessage['type']> = Extract<ClientMessage, { type: T }>;
type ClientCorpus = {
  readonly [T in ClientMessage['type']]: readonly [T extends Exclusive ? ClientOf<T> : Required<ClientOf<T>>, ...ClientOf<T>[]];
};

const BOB = 'session-bob';

// Modeled on what the app sends: peerLink's localDescription and candidate.toJSON(),
// useSignaling's join, useRoomChat's line and reaction, useSpaceSync's seed.
const CLIENT_SAMPLES: ClientCorpus = {
  join: [
    {
      type: 'join',
      spaceId: 'friday',
      room: 'general',
      nameBox: BOX,
      userId: 'user-ada',
      rooms: ROOMS,
      statusBox: BOX,
      avatarBox: BOX,
      voiceBox: BOX,
      accentBox: BOX,
      secret: '',
      proof: 'p'.repeat(86),
      ownerId: 'user-ada',
      ownerChain: CHAIN,
      bannerBox: BOX,
      uiAccentBox: BOX,
      soundboardBox: BOX,
      sharedFolder: true,
      whispersOff: true,
      whisperKey: WKEY,
      protocol: 1,
      movedFrom: [{ spaceId: 'old-space-1', ownerId: OWNER_KEY, sig: SIG }],
      caps: ['future-feature'],
      hostFp: 'f'.repeat(43),
    },
    {
      type: 'join',
      spaceId: 'friday',
      room: null,
      nameBox: '',
      userId: 'user-bob',
      rooms: [],
      statusBox: '',
      avatarBox: '',
      voiceBox: '',
      accentBox: '',
      secret: 'hunter2-join-secret',
      proof: 'q'.repeat(86),
      ownerId: null,
      soundboardBox: '',
      sharedFolder: false,
      whispersOff: false,
      whisperKey: '',
      protocol: 0,
    },
  ],
  'join-room': [{ type: 'join-room', room: 'lounge' }, { type: 'join-room', room: null }],
  offer: [
    { type: 'offer', to: BOB, box: BOX },
  ],
  answer: [
    { type: 'answer', to: BOB, box: BOX },
  ],
  'ice-candidate': [
    { type: 'ice-candidate', to: BOB, box: BOX },
  ],
  relink: [{ type: 'relink', to: BOB }],
  'file-offer': [
    { type: 'file-offer', to: BOB, transferId: 'tr-2', box: 'A'.repeat(SEALED_OFFER_MAX_LEN) },
  ],
  'file-cancel': [
    { type: 'file-cancel', to: BOB, transferId: 'tr-1', reason: 'declined' },
    { type: 'file-cancel', to: BOB, transferId: 'tr-1' },
  ],
  'file-fetch-request': [{ type: 'file-fetch-request', to: BOB, requestId: 'req-1', transferId: 'tr-1' }],
  'file-fetch-signal': [
    { type: 'file-fetch-signal', to: BOB, requestId: 'req-1', box: BOX },
  ],
  'file-fetch-cancel': [
    { type: 'file-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'cancelled' },
    { type: 'file-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'mic-state': [{ type: 'mic-state', muted: true }],
  'speaking-state': [{ type: 'speaking-state', speaking: true }],
  'cam-state': [{ type: 'cam-state', on: true }],
  'screen-state': [{ type: 'screen-state', streamId: 'stream-123' }, { type: 'screen-state', streamId: null }],
  'deafen-state': [{ type: 'deafen-state', deafened: true }],
  'status-state': [
    { type: 'status-state', box: BOX },
    { type: 'status-state', box: '' },
  ],
  'avatar-state': [{ type: 'avatar-state', box: BOX }, { type: 'avatar-state', box: '' }],
  'voice-state': [{ type: 'voice-state', box: BOX }],
  'accent-state': [{ type: 'accent-state', box: BOX }, { type: 'accent-state', box: '' }],
  'name-state': [{ type: 'name-state', box: BOX }],
  'soundboard-manifest-state': [{ type: 'soundboard-manifest-state', box: BOX }],
  'soundboard-trigger': [
    { type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' },
    { type: 'soundboard-trigger', source: 'custom', clipId: 'a'.repeat(64) },
  ],
  'soundboard-stop': [{ type: 'soundboard-stop' }],
  'soundboard-fetch-request': [{ type: 'soundboard-fetch-request', to: BOB, requestId: 'req-1', hashes: ['a'.repeat(64), 'b'.repeat(64)] }],
  'soundboard-fetch-signal': [
    { type: 'soundboard-fetch-signal', to: BOB, requestId: 'req-1', box: BOX },
  ],
  'soundboard-fetch-cancel': [
    { type: 'soundboard-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'unavailable' },
    { type: 'soundboard-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'chat-image-fetch-request': [{ type: 'chat-image-fetch-request', to: BOB, requestId: 'req-1', hashes: [IMAGE.hash] }],
  'chat-image-fetch-signal': [
    { type: 'chat-image-fetch-signal', to: BOB, requestId: 'req-1', box: BOX },
  ],
  'chat-image-fetch-cancel': [
    { type: 'chat-image-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'busy' },
    { type: 'chat-image-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'shared-folder-fetch-request': [
    { type: 'shared-folder-fetch-request', to: BOB, requestId: 'dl-1', box: BOX },
  ],
  'shared-folder-fetch-signal': [
    { type: 'shared-folder-fetch-signal', to: BOB, requestId: 'req-1', box: BOX },
  ],
  'shared-folder-fetch-cancel': [
    { type: 'shared-folder-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'unchanged' },
    { type: 'shared-folder-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'shared-folder-notice': [{ type: 'shared-folder-notice', to: BOB, shared: true }, { type: 'shared-folder-notice', to: BOB, shared: false }],
  'shared-folder-state': [{ type: 'shared-folder-state', shared: true }],
  'host-state': [{ type: 'host-state', fp: 'f'.repeat(43) }, { type: 'host-state', fp: '' }],
  'whisper-state': [{ type: 'whisper-state', off: true, key: WKEY }, { type: 'whisper-state', off: false, key: '' }],
  'sink-state': [
    { type: 'sink-state', subscriptions: ['user-bob'], wantsVideo: true },
    { type: 'sink-state', subscriptions: [], wantsVideo: false },
  ],
  'claim-spotlight': [{ type: 'claim-spotlight', kind: 'camera', force: true }, { type: 'claim-spotlight', kind: 'screen' }],
  'release-spotlight': [{ type: 'release-spotlight' }],
  'update-rooms': [{ type: 'update-rooms', spaceId: 'friday', rooms: ROOMS, rev: 4 }],
  'rename-space': [{ type: 'rename-space', spaceId: 'friday', box: BOX }],
  'claim-ownership': [{ type: 'claim-ownership' }],
  'set-banner': [{ type: 'set-banner', box: BOX }, { type: 'set-banner', box: null }],
  'set-space-ui-accent': [{ type: 'set-space-ui-accent', box: BOX }, { type: 'set-space-ui-accent', box: null }],
  'set-space-note': [{ type: 'set-space-note', box: BOX }, { type: 'set-space-note', box: null }],
  'kick-user': [{ type: 'kick-user', userId: 'user-bob', scope: 'room' }, { type: 'kick-user', userId: 'user-bob', scope: 'space' }],
  'set-room-lock': [{ type: 'set-room-lock', room: 'general', locked: true }],
  'set-soundboard-mute': [{ type: 'set-soundboard-mute', userId: 'user-bob', muted: true }],
  'transfer-ownership': [{ type: 'transfer-ownership', toUserId: 'user-bob', sig: SIG }],
  'set-space-fallbacks': [{ type: 'set-space-fallbacks', urls: URLS }, { type: 'set-space-fallbacks', urls: [] }],
  'move-space': [
    { type: 'move-space', mid: RMID, box: BOX, keys: KEYS, sig: SIG },
    { type: 'move-space', mid: RMID, box: BOX, keys: {}, sig: SIG },
  ],
  'seed-moderation': [
    { type: 'seed-moderation', fallbackUrls: URLS, spaceNameBox: BOX, noteBox: BOX },
    { type: 'seed-moderation', fallbackUrls: [] },
  ],
  rehome: [{ type: 'rehome' }],
  'set-ledger': [{ type: 'set-ledger', ledger: LEDGER }],
  'seed-ledger': [{ type: 'seed-ledger', ledger: LEDGER }],
  'check-space': [{ type: 'check-space', spaceId: 'friday', secret: '' }],
  'host-addresses': [{ type: 'host-addresses', spaceId: 'friday', userId: OWNER_KEY, fp: 'f'.repeat(43), seq: 1_763_470_000_000, urls: [`wss://203.0.113.7:28080/?fp=${'f'.repeat(43)}`], sig: SIG }],
  chat: [
    { type: 'chat', mid: 'ua:2', box: BOX },
    { type: 'chat', mid: 'ua:3', reaction: true, box: BOX },
    { type: 'chat', mid: 'ua:5', box: BOX, scope: 'space' },
    { type: 'chat', mid: 'ua:5', box: BOX, scope: 'space', edit: true },
  ],
  whisper: [
    { type: 'whisper', to: ['user-bob', 'user-cy'], mid: 'ua:6', box: BOX, keys: KEYS, edit: true },
    { type: 'whisper', to: ['user-bob'], mid: 'ua:7', box: BOX, keys: { 'session-bob': WRAP } },
  ],
  roll: [
    { type: 'roll', mid: RMID, box: BOX },
    { type: 'roll', mid: RMID, box: BOX, scope: 'space' },
    { type: 'roll', mid: RMID, box: BOX, to: ['user-bob', 'user-cy'], keys: KEYS },
  ],
  ping: [{ type: 'ping' }],
};

describe('parseClientMessage passes every message the app sends unchanged', () => {
  for (const [type, samples] of Object.entries(CLIENT_SAMPLES)) {
    it(type, () => {
      for (const sample of samples) expect(parseClientMessage(JSON.stringify(sample))).toStrictEqual(sample);
    });
  }
});

const parse = (message: Record<string, unknown>) => parseServerMessage(JSON.stringify(message));

describe('parseServerMessage rebuilds each message field by field', () => {
  it('never lets a smuggled key through, at the top level or inside a peer', () => {
    for (const [type, samples] of Object.entries(SERVER_SAMPLES)) {
      for (const sample of samples) expect(parse({ ...sample, evil: 'x' }), type).toStrictEqual(sample);
    }
    expect(parse({ type: 'peer-joined', peer: { ...PEER, evil: 'x' } })).toStrictEqual({ type: 'peer-joined', peer: PEER });
    expect(parse({ type: 'space-peer-update', presence: { ...OFFLINE, evil: 'x' } })).toStrictEqual({ type: 'space-peer-update', presence: OFFLINE });
    const polluted = parseServerMessage('{"type":"mic-state","from":"a","muted":true,"__proto__":{"polluted":true}}');
    expect(Object.getPrototypeOf(polluted)).toBe(Object.prototype);
  });

  it('rebuilds a peer field by field, each by its mirror rule', () => {
    const junk = {
      id: ADA,
      userId: 'user-ada',
      nameBox: 42,
      muted: 'yes',
      speaking: 1,
      cameraOn: 0,
      screenStreamId: 7,
      deafened: null,
      statusBox: 'not base64!',
      avatarBox: 'data:image/png;base64,AAAA',
      voiceBox: 'v'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4),
      accentBox: 'red',
      wantsVideo: 0,
      videoSubscriptions: 'everyone',
      soundboardBox: CLIPS,
      sharedFolder: 'yes',
      whispersOff: 1,
      whisperKey: 'bad',
      caps: 'rehome',
      hostFp: 'not-a-fingerprint',
    };
    expect(parse({ type: 'peer-joined', peer: junk })).toStrictEqual({
      type: 'peer-joined',
      peer: {
        id: ADA,
        userId: 'user-ada',
        nameBox: '',
        muted: true,
        speaking: true,
        cameraOn: false,
        screenStreamId: null,
        deafened: false,
        statusBox: '',
        avatarBox: '',
        voiceBox: '',
        accentBox: '',
        wantsVideo: false,
        videoSubscriptions: [],
        soundboardBox: '',
        sharedFolder: true,
        whispersOff: true,
        whisperKey: '',
        caps: [],
        hostFp: '',
      },
    });
  });

  it('drops a peer it cannot identify and keeps the rest of the roster', () => {
    const msg = parse({ type: 'welcome', selfId: 'session-me', peers: [PEER, { id: 'x' }, { userId: 'y' }, null, 'junk'], rooms: [] });
    expect(msg).toStrictEqual({ type: 'welcome', selfId: 'session-me', peers: [PEER], rooms: [] });
    const presence = parse({ type: 'space-presence', presence: [ONLINE, { peer: { id: 'x' } }, 7, { ...OFFLINE, leftAt: 'yesterday' }] });
    expect(presence).toStrictEqual({ type: 'space-presence', presence: [ONLINE, { peer: QUIET_PEER, roomId: null }] });
  });

  // A hostile server could otherwise make one message cost the renderer a link, a row or a lookup per entry, unbounded.
  it("reads no more of a server's lists than a room, a Space or its rooms can hold", () => {
    const many = <T>(entry: T, n: number): T[] => Array(n).fill(entry);
    const welcome = parse({
      type: 'welcome',
      selfId: 'session-me',
      peers: many(PEER, MAX_PEERS_HYBRID + 1),
      rooms: [],
      mutedSoundboards: many('session-x', MAX_PEERS_HYBRID + 1),
      lockedRooms: many('lounge', MAX_ROOMS + 1),
    }) as Extract<ServerMessage, { type: 'welcome' }>;
    expect(welcome.peers).toHaveLength(MAX_PEERS_HYBRID);
    expect(welcome.mutedSoundboards).toHaveLength(MAX_PEERS_HYBRID);
    expect(welcome.lockedRooms).toHaveLength(MAX_ROOMS);
    const presence = parse({ type: 'space-presence', presence: many(ONLINE, MAX_SPACE_ROSTER + 1) }) as Extract<ServerMessage, { type: 'space-presence' }>;
    expect(presence.presence).toHaveLength(MAX_SPACE_ROSTER);
  });

  it('drops a message whose id or subject is unusable', () => {
    expect(parse({ type: 'welcome', peers: [], rooms: [] })).toBeNull();
    expect(parse({ type: 'peer-joined', peer: null })).toBeNull();
    expect(parse({ type: 'peer-left', peerId: 42 })).toBeNull();
    expect(parse({ type: 'space-peer-update', presence: { peer: {} } })).toBeNull();
    expect(parse({ type: 'space-peer-remove', userId: '' })).toBeNull();
    expect(parse({ type: 'space-peer-room', roomId: 'lounge' })).toBeNull();
    expect(parse({ type: 'space-peer-status', box: BOX })).toBeNull();
    expect(parse({ type: 'mic-state', muted: true })).toBeNull();
    expect(parse({ type: 'space-fallbacks-state', urls: [] })).toBeNull();
    expect(parse({ type: 'room-lock-state', spaceId: 'friday', locked: true })).toBeNull();
    expect(parse({ type: 'space-renamed', spaceId: 'friday', box: '  ' })).toBeNull();
    expect(parse({ type: 'space-renamed', spaceId: 'friday', newSpaceName: 'Friday' })).toBeNull();
  });

  it("clamps a welcome's Space fields and leaves an absent one absent", () => {
    const msg = parse({
      type: 'welcome',
      selfId: 'session-me',
      peers: 'everyone',
      rooms: [{ id: 'a', box: BOX, label: 'plain' }, { id: 'b', label: 'no box' }, 'junk'],
      ownerId: 42,
      bannerBox: 'https://tracker.example/b.png',
      uiAccentBox: 'red',
      mutedSoundboards: 'all',
      lockedRooms: [1, 'lounge'],
      bannedUsers: [{ userId: 'user-eve', nameBox: BOX }, { userId: 'user-mal', nameBox: 'x'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4) }, { userId: 7 }],
      fallbackSignalingUrls: [1, 'wss://ok.example', 'javascript:alert(1)'],
      spaceNameBox: '',
      spaceSwitches: { locked: 'yes', sharedFoldersOff: 1, spaceChatOff: true, everythingOff: true },
      recentSpaceChat: [
        { userId: 'user-ada', mid: 'm1', nameBox: 'Ada', name: 'Ada', box: BOX, text: 'plain', ago: -5, reaction: true, scope: 'space', from: ADA },
        { userId: 'user-ada', box: BOX, ago: 1 },
        { userId: 'user-ada', mid: 'm2', nameBox: BOX, text: 'no box', ago: 1.5 },
        { userId: 'user-ada', mid: 'm3', nameBox: BOX, box: 'not base64!', ago: 1.5 },
      ],
      recentRoomChat: Array.from({ length: CHAT_REPLAY_MAX + 5 }, (_, i) => ({ userId: 'user-bob', mid: `m${i}`, room: 'general', nameBox: BOX, box: BOX, ago: i })),
    });
    expect(msg).toStrictEqual({
      type: 'welcome',
      selfId: 'session-me',
      peers: [],
      rooms: [{ id: 'a', box: BOX }],
      ownerId: null,
      bannerBox: null,
      uiAccentBox: null,
      mutedSoundboards: [],
      lockedRooms: ['lounge'],
      bannedUsers: [{ userId: 'user-eve', nameBox: BOX }, { userId: 'user-mal', nameBox: '' }],
      fallbackSignalingUrls: ['wss://ok.example'],
      // A switch with a value that is not a boolean is no record, never off.
      spaceSwitches: { spaceChatOff: true },
      recentSpaceChat: [{ userId: 'user-ada', mid: 'm1', nameBox: '', box: BOX, ago: 0 }],
      recentRoomChat: Array.from({ length: CHAT_REPLAY_MAX }, (_, i) => ({ userId: 'user-bob', mid: `m${i + 5}`, room: 'general', nameBox: BOX, box: BOX, ago: i + 5 })),
    });
  });

  it('clamps each mirror by its PEER_MIRRORS rule', () => {
    expect(parse({ type: 'accent-state', from: ADA, box: BOX, accentColor: 'red' })).toStrictEqual({ type: 'accent-state', from: ADA, box: BOX });
    expect(parse({ type: 'name-state', from: ADA, box: 'A'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4), displayName: 'Ada' })).toStrictEqual({ type: 'name-state', from: ADA, box: '' });
    expect(parse({ type: 'name-state', from: ADA, box: { first: 'Ada' } })).toStrictEqual({ type: 'name-state', from: ADA, box: '' });
    expect(parse({ type: 'avatar-state', from: ADA, box: 'A'.repeat(SEALED_AVATAR_MAX_LEN + 4) })).toStrictEqual({ type: 'avatar-state', from: ADA, box: '' });
    expect(parse({ type: 'avatar-state', from: ADA, box: 'javascript:x' })).toStrictEqual({ type: 'avatar-state', from: ADA, box: '' });
    expect(parse({ type: 'status-state', from: ADA, status: 'online', customStatus: { emoji: '', text: 'brb' }, box: BOX })).toStrictEqual({ type: 'status-state', from: ADA, box: BOX });
    expect(parse({ type: 'status-state', from: ADA, box: 'A'.repeat(wireCap(SEALED_STATUS_MAX_LEN) + 4) })).toStrictEqual({ type: 'status-state', from: ADA, box: '' });
    expect(parse({ type: 'space-peer-status', userId: 'user-ada', box: 'not base64!' })).toStrictEqual({ type: 'space-peer-status', userId: 'user-ada', box: '' });
    expect(parse({ type: 'space-peer-soundboard', userId: 'user-ada', box: 'A'.repeat(SEALED_SOUNDBOARD_MAX_LEN + 4), clips: CLIPS })).toStrictEqual({ type: 'space-peer-soundboard', userId: 'user-ada', box: '' });
  });

  it('clamps the Space state it would otherwise persist', () => {
    expect(parse({ type: 'space-fallbacks-state', spaceId: 'friday', urls: 42 })).toStrictEqual({ type: 'space-fallbacks-state', spaceId: 'friday', urls: [] });
    expect(parse({ type: 'space-fallbacks-state', spaceId: 'friday', urls: [1, 'wss://ok.example', 'javascript:alert(1)'] })).toStrictEqual({
      type: 'space-fallbacks-state',
      spaceId: 'friday',
      urls: ['wss://ok.example'],
    });
    expect(parse({ type: 'rooms-updated', spaceId: 'friday', rooms: [{ id: 'a', box: BOX, label: ['x'] }, null] })).toStrictEqual({
      type: 'rooms-updated',
      spaceId: 'friday',
      rooms: [{ id: 'a', box: BOX }],
      rev: 0,
    });
    for (const rev of [-1, 1.5, '3', undefined]) {
      expect(parse({ type: 'rooms-updated', spaceId: 'friday', rooms: [], rev })).toStrictEqual({ type: 'rooms-updated', spaceId: 'friday', rooms: [], rev: 0 });
      if (rev !== undefined) expect(parse({ type: 'welcome', selfId: 'session-me', peers: [], rooms: [], roomsRev: rev })).toMatchObject({ roomsRev: 0 });
    }
    expect(parse({ type: 'space-renamed', spaceId: 'friday', box: BOX, newSpaceName: 'Friday' })).toStrictEqual({ type: 'space-renamed', spaceId: 'friday', box: BOX });
    expect(parse({ type: 'space-renamed', spaceId: 'friday', box: 'A'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4) })).toBeNull();
    expect(parse({ type: 'owner-state', spaceId: 'friday', ownerId: { id: 'x' } })).toStrictEqual({ type: 'owner-state', spaceId: 'friday', ownerId: null });
    expect(parse({ type: 'banner-state', spaceId: 'friday', box: 'https://x.example/b.png', updatedBy: 7 })).toStrictEqual({
      type: 'banner-state',
      spaceId: 'friday',
      box: null,
      updatedBy: '',
    });
    expect(parse({ type: 'space-ui-accent-state', spaceId: 'friday', box: 'A'.repeat(wireCap(SEALED_TEXT_MAX_LEN) + 4), updatedBy: 'user-ada' })).toStrictEqual({
      type: 'space-ui-accent-state',
      spaceId: 'friday',
      box: null,
      updatedBy: 'user-ada',
    });
    expect(parse({ type: 'ban-state', spaceId: 'friday', bannedUsers: 'everyone' })).toStrictEqual({ type: 'ban-state', spaceId: 'friday', bannedUsers: [] });
    expect(parse({ type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: 'yes' })).toStrictEqual({ type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: false });
    expect(parse({ type: 'space-switch-state', spaceId: 'friday', name: 'everythingOff', on: true })).toBeNull();
    expect(parse({ type: 'space-switch-state', spaceId: 'friday', name: 'toString', on: true })).toBeNull();
  });

  it('keeps a roll only with a sealed box and a full-length nonce, and its room unless it has a scope or recipients', () => {
    const roll = { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, room: 'general', box: BOX, nonce: NONCE };
    expect(parse({ ...roll, nonce: undefined })).toBeNull();
    expect(parse({ ...roll, nonce: 'AAAA' })).toBeNull();
    expect(parse({ ...roll, box: undefined })).toBeNull();
    expect(parse({ ...roll, room: undefined })).toBeNull();
    expect(parse({ ...roll, mid: undefined })).toBeNull();
    expect(parse({ ...roll, room: undefined, to: [] })).toBeNull();
    expect(parse({ ...roll, roll: { spec: SPEC, values: [4, 5] }, replyTo: 'ub:9', text: 'x' })).toStrictEqual(roll);
    expect(parse({ ...roll, room: undefined, to: ['user-bob'], keys: 'all' })).toStrictEqual({ type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, nonce: NONCE, to: ['user-bob'], keys: {} });
    expect(parse({ type: 'welcome', selfId: 'session-me', peers: [], rooms: [], sealedRolls: 'yes', recentRoomChat: [{ userId: 'u', mid: 'm', room: 'general', nameBox: BOX, box: BOX, nonce: 'short', ago: 1 }] }))
      .toStrictEqual({ type: 'welcome', selfId: 'session-me', peers: [], rooms: [], recentRoomChat: [] });
  });

  it('keeps a welcome sourceUrl only when it is an http(s) link', () => {
    const welcome = { type: 'welcome', selfId: 'session-me', peers: [], rooms: [] };
    expect(parse({ ...welcome, sourceUrl: 'https://example.com/src' })).toHaveProperty('sourceUrl', 'https://example.com/src');
    for (const sourceUrl of ['javascript:alert(1)', 42, null]) expect(parse({ ...welcome, sourceUrl })).not.toHaveProperty('sourceUrl');
  });

  it('rebuilds a chat line and a reaction as opaque boxes', () => {
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 42, mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: BOX })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', text: 'plain', mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 'not base64!', mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 'A'.repeat(wireCap(SEALED_MAX_LEN) + 4), mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: BOX, mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: BOX, mid: 'm1', room: 'general', text: 'x', replyTo: 'm0', image: IMAGE })).toStrictEqual({
      type: 'chat',
      from: ADA,
      userId: 'user-ada',
      mid: 'm1',
      box: BOX,
      room: 'general',
    });
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', text: '🔥', reaction: true, mid: 'm2', box: BOX, scope: 'space', room: 'general' })).toStrictEqual({
      type: 'chat',
      from: ADA,
      userId: 'user-ada',
      mid: 'm2',
      reaction: true,
      box: BOX,
    });
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', reaction: true, text: '🔥', mid: 'm3' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', reaction: true, box: BOX })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: BOX, mid: 'm5', scope: 'everyone', room: 'general' })).toStrictEqual({
      type: 'chat',
      from: ADA,
      userId: 'user-ada',
      mid: 'm5',
      box: BOX,
      room: 'general',
    });
  });

  it('drops a handshake or file offer that carries no box, whatever plain fields it has', () => {
    const plains = [
      { type: 'offer', sdp: SDP },
      { type: 'answer', sdp: { type: 'answer', sdp: 'v=0' } },
      { type: 'ice-candidate', candidate: CANDIDATE },
      { type: 'file-offer', transferId: 'tr-1', name: 'a.mp4', size: 1 },
      { type: 'file-offer', transferId: 'batch-1', name: 'a.mp4', size: 30, files: [{ name: 'a.mp4', size: 10 }, { name: 'b.mp4', size: 20 }] },
      ...['file', 'soundboard', 'chat-image', 'shared-folder'].map((family) => ({ type: `${family}-fetch-signal`, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE })),
    ];
    for (const plain of plains) {
      expect(parse({ ...plain, from: ADA }), `from ${plain.type}`).toBeNull();
      expect(parseClient({ ...plain, to: BOB }), `to ${plain.type}`).toBeNull();
    }
    expect(parse({ type: 'relink' })).toBeNull();
  });

  it('rebuilds the relays by the rules the server applies to them', () => {
    expect(parse({ type: 'file-offer', from: ADA, transferId: 'tr-1', box: 'A'.repeat(SEALED_OFFER_MAX_LEN + 4) })).toBeNull();
    // A box is the whole offer: plain fields beside it are not relayed.
    expect(parse({ type: 'file-offer', from: ADA, transferId: 'tr-1', box: 'A'.repeat(40), name: 'a.mp4', size: 1 })).toStrictEqual({ type: 'file-offer', from: ADA, transferId: 'tr-1', box: 'A'.repeat(40) });
    expect(parse({ type: 'file-cancel', from: ADA, transferId: 'tr-1', reason: '   ' })).toStrictEqual({ type: 'file-cancel', from: ADA, transferId: 'tr-1' });
    expect(parse({ type: 'soundboard-fetch-request', from: ADA, requestId: 'req-1', hashes: ['nope'] })).toBeNull();
    expect(parse({ type: 'chat-image-fetch-request', from: ADA, requestId: 'req-1', hashes: [IMAGE.hash, 'nope'] })).toStrictEqual({
      type: 'chat-image-fetch-request',
      from: ADA,
      requestId: 'req-1',
      hashes: [IMAGE.hash],
    });
    expect(parse({ type: 'shared-folder-fetch-request', from: ADA, requestId: 'dl-1', box: 'not base64!' })).toBeNull();
    expect(parse({ type: 'soundboard-trigger', from: ADA, source: 'remote', clipId: 'air-horn' })).toBeNull();
    expect(parse({ type: 'shared-folder-notice', from: ADA, shared: 'yes' })).toStrictEqual({ type: 'shared-folder-notice', from: ADA, shared: false });
  });

  it('drops a control message whose meaning is unknown', () => {
    expect(parse({ type: 'kicked', scope: 'room', room: 'general', reason: 'vanished' })).toBeNull();
    expect(parse({ type: 'kicked', scope: 'galaxy', spaceId: 'friday', reason: 'kicked' })).toBeNull();
    expect(parse({ type: 'join-denied', spaceId: 'friday', reason: 'vanished' })).toBeNull();
    expect(parse({ type: 'spotlight-busy', holderId: null })).toBeNull();
    expect(parse({ type: 'spotlight-state', holderId: ADA, kind: 'hologram' })).toStrictEqual({ type: 'spotlight-state', holderId: ADA, kind: 'screen' });
    expect(parse({ type: 'spotlight-state', holderId: null, kind: 'camera' })).toStrictEqual({ type: 'spotlight-state', holderId: null, kind: null });
  });

  it('drops a type it has no row for', () => {
    expect(parse({ type: 'teleport', to: 'mars' })).toBeNull();
    for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) expect(parse({ type }), type).toBeNull();
  });
});

const parseClient = (message: Record<string, unknown>) => parseClientMessage(JSON.stringify(message));

describe('parseClientMessage rebuilds each message field by field', () => {
  it('never lets a smuggled key through, at the top level or inside a field', () => {
    for (const [type, samples] of Object.entries(CLIENT_SAMPLES)) {
      for (const sample of samples) expect(parseClient({ ...sample, evil: 'x' }), type).toStrictEqual(sample);
    }
    const polluted = parseClientMessage('{"type":"mic-state","muted":true,"__proto__":{"polluted":true}}');
    expect(Object.getPrototypeOf(polluted)).toBe(Object.prototype);
  });

  it('drops a message whose target or id is unusable', () => {
    expect(parseClient({ type: 'offer', box: BOX })).toBeNull();
    expect(parseClient({ type: 'relink', to: 42 })).toBeNull();
    expect(parseClient({ type: 'file-cancel', to: BOB })).toBeNull();
    expect(parseClient({ type: 'soundboard-fetch-signal', to: BOB, box: BOX })).toBeNull();
    expect(parseClient({ type: 'shared-folder-notice', to: '  ', shared: true })).toBeNull();
    expect(parseClient({ type: 'kick-user', userId: '', scope: 'room' })).toBeNull();
    expect(parseClient({ type: 'set-room-lock', room: ['general'], locked: true })).toBeNull();
    expect(parseClient({ type: 'set-soundboard-mute', userId: 7, muted: true })).toBeNull();
    expect(parseClient({ type: 'transfer-ownership', toUserId: null })).toBeNull();
    expect(parseClient({ type: 'rename-space', spaceId: 'friday', newSpaceName: 'Friday' })).toBeNull();
  });

  // The server keys a room as `${spaceId}:${room}`, so one more `:` would let two ids share a key prefix.
  it("refuses a Space or room id holding the server's room-key separator", () => {
    const join = CLIENT_SAMPLES.join![0]!;
    expect(parseClient({ ...join, spaceId: 'friday:b' })).toBeNull();
    expect(parseClient({ ...join, room: 'b:c' })).toMatchObject({ room: null });
    expect(parseClient({ type: 'join-room', room: 'b:c' })).toStrictEqual({ type: 'join-room', room: null });
    expect(parseClient({ type: 'set-room-lock', room: 'b:c', locked: true })).toBeNull();
  });

  it('keeps a sealed handshake whole and drops one it cannot trust', () => {
    const plain = { sdp: SDP, candidate: CANDIDATE };
    expect(parse({ type: 'offer', from: ADA, box: BOX, ...plain })).toStrictEqual({ type: 'offer', from: ADA, box: BOX });
    expect(parseClient({ type: 'file-fetch-signal', to: BOB, requestId: 'req-1', box: BOX, ...plain })).toStrictEqual({ type: 'file-fetch-signal', to: BOB, requestId: 'req-1', box: BOX });
    const long = 'A'.repeat(SEALED_SIGNAL_MAX_LEN + 4);
    for (const box of [long, 'not base64!']) {
      expect(parse({ type: 'ice-candidate', from: ADA, box })).toBeNull();
      expect(parseClient({ type: 'ice-candidate', to: BOB, box })).toBeNull();
      expect(parse({ type: 'chat-image-fetch-signal', from: ADA, requestId: 'req-1', box, ...plain })).toBeNull();
      expect(parseClient({ type: 'chat-image-fetch-signal', to: BOB, requestId: 'req-1', box, ...plain })).toBeNull();
    }
    expect(parse({ type: 'offer', from: ADA, box: 'A'.repeat(SEALED_SIGNAL_MAX_LEN) })).not.toBeNull();
  });

  it('drops a relay its receiver could not use, as the server row would', () => {
    expect(parseClient({ type: 'file-offer', to: BOB, transferId: 'tr-1', box: 'not base64!' })).toBeNull();
    expect(parseClient({ type: 'soundboard-fetch-request', to: BOB, requestId: 'req-1', hashes: ['nope'] })).toBeNull();
    expect(parseClient({ type: 'shared-folder-fetch-request', to: BOB, requestId: 'dl-1', box: 'not base64!' })).toBeNull();
    expect(parseClient({ type: 'soundboard-trigger', source: 'remote', clipId: 'air-horn' })).toBeNull();
    expect(parseClient({ type: 'chat', box: 42, mid: 'm1' })).toBeNull();
  });

  it('clamps each command to the meaning its handler gives it', () => {
    expect(parseClient({ type: 'kick-user', userId: 'user-bob', scope: 'galaxy' })).toStrictEqual({ type: 'kick-user', userId: 'user-bob', scope: 'room' });
    expect(parseClient({ type: 'claim-spotlight', kind: 'hologram', force: 'yes' })).toStrictEqual({ type: 'claim-spotlight', kind: 'screen', force: true });
    expect(parseClient({ type: 'set-room-lock', room: 'general', locked: 'yes' })).toStrictEqual({ type: 'set-room-lock', room: 'general', locked: false });
    expect(parseClient({ type: 'set-banner', box: 'data:image/png;base64,AAAA' })).toStrictEqual({ type: 'set-banner', box: null });
    expect(parseClient({ type: 'set-space-ui-accent', box: 'red', uiAccentColor: '#ff0000' })).toStrictEqual({ type: 'set-space-ui-accent', box: null });
    expect(parseClient({ type: 'set-space-fallbacks', urls: [1, 'wss://ok.example', 'javascript:alert(1)'] })).toStrictEqual({
      type: 'set-space-fallbacks',
      urls: ['wss://ok.example'],
    });
    expect(parseClient({ type: 'update-rooms', spaceId: 7, rooms: [{ id: 'a', box: BOX, label: ['x'] }, { id: 'b', label: 'plain' }, null] })).toStrictEqual({
      type: 'update-rooms',
      spaceId: '',
      rooms: [{ id: 'a', box: BOX }],
      rev: 0,
    });
    for (const rev of [-1, 1.5, '3', undefined]) {
      expect(parseClient({ type: 'update-rooms', spaceId: 'friday', rooms: [], rev })).toStrictEqual({ type: 'update-rooms', spaceId: 'friday', rooms: [], rev: 0 });
    }
    expect(parseClient({ type: 'join-room', room: { id: 'general' } })).toStrictEqual({ type: 'join-room', room: null });
    expect(parseClient({ type: 'check-space', spaceId: { id: 'friday' }, secret: 7 })).toStrictEqual({ type: 'check-space', spaceId: '' });
    expect(
      parseClient({ type: 'seed-moderation', bannedUsers: 'everyone', switches: { locked: 'yes', spaceChatOff: false }, fallbackUrls: 42, spaceNameBox: '   ', spaceName: 'Plain' }),
    ).toStrictEqual({ type: 'seed-moderation', fallbackUrls: [] });
  });

  it('rebuilds a whisper as a sealed box, deduping and capping its recipients', () => {
    const many = Array.from({ length: MAX_WHISPER_RECIPIENTS + 3 }, (_, i) => `user-${i}`);
    const sealed = { mid: 'm1', box: BOX, keys: KEYS };
    expect(parseClient({ type: 'whisper', to: ['user-bob', 'user-bob', 7, ''], ...sealed, text: 'leak', reaction: true, scope: 'space' })).toStrictEqual({
      type: 'whisper',
      to: ['user-bob'],
      mid: 'm1',
      box: BOX,
      keys: KEYS,
    });
    expect(parseClient({ type: 'whisper', to: many, ...sealed })).toMatchObject({ to: many.slice(0, MAX_WHISPER_RECIPIENTS) });
    expect(parseClient({ type: 'whisper', to: [], ...sealed })).toBeNull();
    expect(parseClient({ type: 'whisper', to: 'user-bob', ...sealed })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], box: BOX, keys: KEYS })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], mid: 'm1', keys: KEYS })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], mid: 'm1', box: 'not base64!', keys: KEYS })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], mid: 'm1', box: BOX })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], mid: 'm1', box: BOX, keys: { 'session-bob': 'short', '': WRAP } })).toBeNull();
    expect(parseClient({ type: 'whisper', to: ['user-bob'], mid: 'm1', box: BOX, keys: { 'session-bob': WRAP, 'session-cy': 7 } })).toMatchObject({ keys: { 'session-bob': WRAP } });
  });

  it("rebuilds a Space move with a whole Space's keys, and an empty key map for an owner alone", () => {
    const sessions = Object.fromEntries(Array.from({ length: MAX_SPACE_MOVE_SESSIONS + 5 }, (_, i) => [`session-${i}`, WRAP]));
    expect(Object.keys((parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: sessions, sig: SIG }) as { keys: object }).keys)).toHaveLength(MAX_SPACE_MOVE_SESSIONS);
    expect(parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: 'all', spaceId: 'leak', sig: SIG })).toStrictEqual({ type: 'move-space', mid: 'm1', box: BOX, keys: {}, sig: SIG });
    expect(parseClient({ type: 'move-space', box: BOX, keys: KEYS, sig: SIG })).toBeNull();
    expect(parseClient({ type: 'move-space', mid: 'm1', keys: KEYS, sig: SIG })).toBeNull();
    expect(parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: KEYS })).toBeNull();
    expect(parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: KEYS, sig: 'short' })).toBeNull();
  });

  it("keeps a move denial's owner and signature only when each is usable, never dropping the denial", () => {
    const denial = { type: 'join-denied', spaceId: 'friday', reason: 'space-moved' };
    expect(parseServerMessage(JSON.stringify({ ...denial, ownerId: 'user-ada', sig: 'short' }))).toStrictEqual(denial);
    expect(parseServerMessage(JSON.stringify({ ...denial, ownerId: OWNER_KEY }))).toStrictEqual({ ...denial, ownerId: OWNER_KEY });
  });

  it('rebuilds a roll request as a sealed box, and never lets a bad `to` fall back to an open roll', () => {
    const sealed = { type: 'roll', mid: 'mine', box: BOX };
    expect(parseClient({ ...sealed, spec: SPEC, values: [6, 6], to: ['user-bob', 'user-bob'], keys: KEYS, scope: 'space' })).toStrictEqual({ ...sealed, to: ['user-bob'], keys: KEYS });
    expect(parseClient({ ...sealed, to: ['user-bob'] })).toBeNull();
    expect(parseClient({ ...sealed, to: [], keys: KEYS })).toBeNull();
    expect(parseClient({ ...sealed, to: 'user-bob', keys: KEYS })).toBeNull();
    expect(parseClient({ ...sealed, mid: undefined })).toBeNull();
    expect(parseClient({ ...sealed, box: undefined })).toBeNull();
    expect(parseClient({ type: 'roll', spec: SPEC })).toBeNull();
    expect(parseClient({ ...sealed, scope: 'room', keys: KEYS, replyTo: 'ub:9' })).toStrictEqual(sealed);
  });

  it('keeps a whisper key only in the shape the client publishes', () => {
    expect(parseClient({ type: 'whisper-state', off: false, key: WKEY })).toStrictEqual({ type: 'whisper-state', off: false, key: WKEY });
    expect(parseClient({ type: 'whisper-state', off: false, key: `${'A'.repeat(43)}=` })).toStrictEqual({ type: 'whisper-state', off: false, key: '' });
    expect(parseClient({ type: 'whisper-state', off: true })).toStrictEqual({ type: 'whisper-state', off: true, key: '' });
  });

  it('needs a line and a reaction to carry their mid, since the box is bound to it', () => {
    expect(parseClient({ type: 'chat', box: BOX, mid: 42 })).toBeNull();
    expect(parseClient({ type: 'chat', box: BOX })).toBeNull();
    expect(parseClient({ type: 'chat', box: BOX, mid: 'm1', text: 'plain', replyTo: 'm0', image: IMAGE })).toStrictEqual({ type: 'chat', mid: 'm1', box: BOX });
    expect(parseClient({ type: 'chat', box: BOX, mid: 'm1', scope: 'space' })).toStrictEqual({ type: 'chat', mid: 'm1', box: BOX, scope: 'space' });
    expect(parseClient({ type: 'chat', box: BOX, mid: 'm1', edit: 'yes' })).toStrictEqual({ type: 'chat', mid: 'm1', box: BOX });
    expect(parseClient({ type: 'chat', text: '🔥', reaction: true, mid: 'm2', box: BOX, scope: 'space' })).toStrictEqual({
      type: 'chat',
      mid: 'm2',
      reaction: true,
      box: BOX,
    });
    expect(parseClient({ type: 'chat', text: '🔥', reaction: true, mid: 'm2' })).toBeNull();
    expect(parseClient({ type: 'chat', reaction: true, box: BOX })).toBeNull();
  });

  it('keeps a join it can still answer, filling each Peer field by its rule', () => {
    expect(parseClient({ type: 'join', userId: 'user-ada' })).toBeNull();
    expect(parseClient({ type: 'join', spaceId: 'friday', userId: '  ' })).toBeNull();
    expect(parseClient({ type: 'join', spaceId: 'friday', userId: 'user-ada', proof: 'short', nameBox: 42, secret: 7, room: '', ownerId: 42 })).toStrictEqual({
      type: 'join',
      spaceId: 'friday',
      room: null,
      nameBox: '',
      userId: 'user-ada',
      rooms: [],
      statusBox: '',
      avatarBox: '',
      voiceBox: '',
      accentBox: '',
      proof: '',
      ownerId: null,
      soundboardBox: '',
      sharedFolder: false,
      whispersOff: false,
      whisperKey: '',
      protocol: 0,
    });
  });

  it('reads a join without a usable protocol version as 0, the builds from before the handshake', () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada' };
    expect(parseClient({ ...join, protocol: 3 })).toMatchObject({ protocol: 3 });
    for (const protocol of [undefined, -1, 1.5, '2', Number.NaN, null]) expect(parseClient({ ...join, protocol }), String(protocol)).toMatchObject({ protocol: 0 });
  });

  it("keeps a join's moved-from list to the marks in shape, one per Space, at most MAX_MOVED_FROM, and leaves an absent one absent", () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada', proof: 'p'.repeat(86) };
    const mark = (spaceId: string) => ({ spaceId, ownerId: OWNER_KEY, sig: SIG });
    expect(parseClient(join)).not.toHaveProperty('movedFrom');
    const junk = ['old-0', 7, mark('a:b'), mark(''), { ...mark('old-3'), ownerId: 'user-ada' }, { ...mark('old-4'), sig: 'short' }];
    expect(parseClient({ ...join, movedFrom: [mark('old-1'), ...junk, mark('old-2'), mark('old-1')] })).toMatchObject({ movedFrom: [mark('old-1'), mark('old-2')] });
    expect((parseClient({ ...join, movedFrom: Array.from({ length: 30 }, (_, i) => mark(`old-${i}`)) }) as unknown as { movedFrom: unknown[] }).movedFrom).toHaveLength(MAX_MOVED_FROM);
  });

  it("keeps a join's capabilities by their rule, and leaves an absent list absent", () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada', proof: 'p'.repeat(86) };
    expect(parseClient(join)).not.toHaveProperty('caps');
    expect(parseClient({ ...join, caps: ['rehome', 'BAD', 7, 'rehome'] })).toMatchObject({ caps: ['rehome'] });
    expect(parseClient({ ...join, caps: 'rehome' })).toMatchObject({ caps: [] });
  });

  it("keeps a mark's hand-overs only when they lead to its owner", () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada', proof: 'p'.repeat(86) };
    const leading = [{ gen: 1, ownerId: OWNER_KEY, sig: SIG }];
    const elsewhere = [{ gen: 1, ownerId: 'b'.repeat(43), sig: SIG }];
    const mark = { spaceId: 'old-1', ownerId: OWNER_KEY, sig: SIG };
    expect(parseClient({ ...join, movedFrom: [{ ...mark, ownerChain: leading }] })).toMatchObject({ movedFrom: [{ ...mark, ownerChain: leading }] });
    expect((parseClient({ ...join, movedFrom: [{ ...mark, ownerChain: elsewhere }] }) as unknown as { movedFrom: unknown[] }).movedFrom).toStrictEqual([mark]);
  });

  it("carries a join's banner and UI accent boxes only when non-null, a junk one as null", () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada', proof: 'p'.repeat(86) };
    const none = parseClient({ ...join, bannerBox: null, uiAccentBox: null });
    expect(none).not.toHaveProperty('bannerBox');
    expect(none).not.toHaveProperty('uiAccentBox');
    expect(parseClient({ ...join, bannerBox: 'https://tracker.example/b.png', uiAccentBox: 'red' })).toMatchObject({ bannerBox: null, uiAccentBox: null });
    expect(parseClient({ ...join, sharedFolder: 'yes' })).toMatchObject({ sharedFolder: false });
  });

  it('drops a type it has no row for', () => {
    expect(parseClient({ type: 'teleport' })).toBeNull();
    expect(parseClient({ type: 'welcome', selfId: 'x', peers: [], rooms: [] })).toBeNull();
    for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) expect(parseClient({ type }), type).toBeNull();
  });

  it('relays a shared-folder download request without its file names', () => {
    const raw = JSON.stringify({ type: 'shared-folder-fetch-request', to: 'peer-1', requestId: 'r1', files: [{ path: 'Taxes/2025 return.pdf', size: 3 }] });
    expect(JSON.stringify(parseClientMessage(raw))).not.toContain('2025 return.pdf');
  });

  it('admits a sealed name longer than the one length this build seals', () => {
    const box = 'A'.repeat(SEALED_TEXT_MAX_LEN + 88);
    const parsed = parseClientMessage(JSON.stringify({ type: 'name-state', box })) as { box: string } | null;
    expect(parsed?.box).toBe(box);
  });
});

describe('openedSignal', () => {
  const sdp = { type: 'offer', sdp: 'v=0\r\n' };
  const ice = { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 };

  it('accepts each mesh payload, rebuilt from its known fields', () => {
    expect(openedSignal('offer', { sdp, extra: 1 })).toEqual({ sdp });
    expect(openedSignal('answer', { sdp: { ...sdp, type: 'answer' } })).toEqual({ sdp: { ...sdp, type: 'answer' } });
    expect(openedSignal('ice-candidate', { candidate: { ...ice, junk: true } })).toEqual({ candidate: ice });
    expect(openedSignal('ice-candidate', { candidate: { ...ice, sdpMLineIndex: 'zero' } })).toEqual({ candidate: { ...ice, sdpMLineIndex: null } });
  });

  it('rejects a bad mesh payload, an unknown type and a non-object', () => {
    expect(openedSignal('offer', { sdp: { type: 'nonsense' } })).toBeNull();
    expect(openedSignal('offer', {})).toBeNull();
    expect(openedSignal('ice-candidate', { candidate: { candidate: 5 } })).toBeNull();
    expect(openedSignal('offer', 'text')).toBeNull();
    expect(openedSignal('offer', null)).toBeNull();
    for (const type of ['chat', 'toString', '__proto__']) expect(openedSignal(type, { sdp }), type).toBeNull();
  });

  it('opens a shared-folder request to its files or its revision, rejecting a bad ref whole', () => {
    expect(openedSignal('shared-folder-fetch-request', { files: [{ path: 'Mods/a.txt', size: 3 }], rev: '0123456789abcdef' })).toEqual({
      files: [{ path: 'Mods/a.txt', size: 3 }],
    });
    expect(openedSignal('shared-folder-fetch-request', { rev: '0123456789abcdef' })).toEqual({ rev: '0123456789abcdef' });
    expect(openedSignal('shared-folder-fetch-request', { rev: 'not-hex' })).toEqual({});
    expect(openedSignal('shared-folder-fetch-request', { files: [{ path: 'Mods/a.txt', size: 3 }, { path: '../secret', size: 3 }] })).toBeNull();
  });

  it('keeps a good half of a fetch signal and drops a bad one', () => {
    for (const type of ['file-fetch-signal', 'soundboard-fetch-signal', 'chat-image-fetch-signal', 'shared-folder-fetch-signal']) {
      expect(openedSignal(type, { sdp, candidate: { candidate: 5 } }), type).toEqual({ sdp });
      expect(openedSignal(type, { sdp: { type: 'x' }, candidate: ice }), type).toEqual({ candidate: ice });
      expect(openedSignal(type, {}), type).toBeNull();
      expect(openedSignal(type, { sdp: { type: 'x' }, candidate: { candidate: 5 } }), type).toBeNull();
    }
  });
});
