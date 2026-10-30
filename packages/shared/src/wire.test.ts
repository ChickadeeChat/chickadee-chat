import { describe, expect, it } from 'vitest';
import { parseClientMessage, parseServerMessage } from './wire';
import type { ClientMessage, Peer, Room, ServerMessage, SoundboardClipMeta, SpacePresence } from './protocol';
import { CHAT_REPLAY_MAX, MAX_SPACE_MOVE_SESSIONS, MAX_VOICE_PREF_LEN, MAX_WHISPER_RECIPIENTS, SEALED_MAX_LEN, SEALED_OFFER_MAX_LEN, type ChatImageMeta } from './sanitize';

// An opaque box in shape alone: the wire never opens one.
const BOX = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5eg==';
// A published whisper key and a wrapped message key, in shape alone.
const WKEY = `${'A'.repeat(43)}=.${'B'.repeat(43)}=`;
const WRAP = 'C'.repeat(80);
const KEYS = { 'session-bob': WRAP, 'session-cy': WRAP };
const SPEC = { count: 2, sides: 6, modifier: 3 };
const ROLL = { spec: SPEC, values: [4, 6] };
const RMID = 'f4db15cc-bb94-442b-9f11-3851dcc39fb3';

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
type Exclusive = 'chat' | 'shared-folder-fetch-request' | 'roll';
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
const AVATAR = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';
const BANNER = 'data:image/webp;base64,aGVsbG8=';
const STATUS = { emoji: '🎮', text: 'grinding ranked' };
const CLIPS: SoundboardClipMeta[] = [
  { hash: 'a'.repeat(64), name: 'Air Horn', durationMs: 2000, sizeBytes: 40000, group: 'Party', icon: 'bell', color: '#ff6700' },
  { hash: 'b'.repeat(64), name: 'Ding', durationMs: 500, sizeBytes: 12000, group: 'Party' },
];
const PEER: Peer = {
  id: ADA,
  userId: 'user-ada',
  displayName: 'Ada',
  muted: true,
  speaking: true,
  cameraOn: true,
  screenStreamId: 'stream-123',
  deafened: true,
  status: 'dnd',
  customStatus: STATUS,
  avatarDataUrl: AVATAR,
  voicePreference: 'uk-female',
  accentColor: '#3366ff',
  wantsVideo: false,
  videoSubscriptions: ['user-bob'],
  soundboardClips: CLIPS,
  sharedFolder: true,
  whispersOff: true,
  whisperKey: WKEY,
};
const QUIET_PEER: Peer = {
  id: 'session-bob',
  userId: 'user-bob',
  displayName: 'Bob',
  muted: false,
  speaking: false,
  cameraOn: false,
  screenStreamId: null,
  deafened: false,
  status: 'online',
  customStatus: null,
  avatarDataUrl: null,
  voicePreference: '',
  accentColor: '',
  wantsVideo: true,
  videoSubscriptions: [],
  soundboardClips: [],
  sharedFolder: false,
  whispersOff: false,
  whisperKey: '',
};
const ONLINE: SpacePresence = { peer: PEER, roomId: 'general' };
const OFFLINE: SpacePresence = { peer: QUIET_PEER, roomId: null, leftAt: 1790515973076 };
const ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'chat-bubble', createdBy: 'user-ada', userLimit: 4, featuresOff: ['soundboard', 'chat'] },
  { id: 'lounge', label: 'Lounge', icon: 'sofa' },
];
const URLS = ['wss://backup-one.example.com', 'ws://lan.example.com:8080'];
const BANS = [{ userId: 'user-eve', displayName: 'Eve' }];
const IMAGE: ChatImageMeta = { hash: 'e'.repeat(64), mime: 'image/webp', width: 800, height: 600, sizeBytes: 40000 };

const SERVER_SAMPLES: Corpus = {
  'space-presence': [{ type: 'space-presence', presence: [ONLINE, OFFLINE] }],
  'space-peer-update': [{ type: 'space-peer-update', presence: ONLINE }, { type: 'space-peer-update', presence: OFFLINE }],
  'space-peer-remove': [{ type: 'space-peer-remove', userId: 'user-bob' }],
  'space-peer-status': [
    { type: 'space-peer-status', userId: 'user-ada', status: 'dnd', customStatus: STATUS },
    { type: 'space-peer-status', userId: 'user-ada', status: 'away', customStatus: null },
  ],
  'space-peer-soundboard': [{ type: 'space-peer-soundboard', userId: 'user-ada', clips: CLIPS }],
  'space-peer-shared-folder': [{ type: 'space-peer-shared-folder', userId: 'user-ada', shared: true }],
  'space-peer-whispers': [{ type: 'space-peer-whispers', userId: 'user-ada', off: true, key: WKEY }, { type: 'space-peer-whispers', userId: 'user-ada', off: false, key: '' }],
  welcome: [
    {
      type: 'welcome',
      selfId: 'session-me',
      peers: [PEER, QUIET_PEER],
      rooms: ROOMS,
      spotlightHolderId: ADA,
      spotlightKind: 'screen',
      ownerId: 'user-ada',
      bannerDataUrl: BANNER,
      uiAccentColor: '#00ffff',
      moderatorId: ADA,
      mutedSoundboards: ['user-bob'],
      lockedRooms: ['lounge'],
      bannedUsers: BANS,
      fallbackSignalingUrls: URLS,
      spaceName: 'Friday Night',
      spaceSwitches: { locked: true, sharedFoldersOff: true, spaceChatOff: false },
      recentSpaceChat: [
        { userId: 'user-ada', mid: 'ua:1', name: 'Ada', box: BOX, ago: 120_000 },
        { userId: 'user-bob', mid: 'ub:8', name: 'Bob', box: BOX, ago: 0 },
      ],
      recentRoomChat: [
        { userId: 'user-bob', mid: 'ub:9', room: 'general', name: 'Bob', box: BOX, ago: 5_000 },
        { userId: 'user-ada', mid: RMID, room: 'general', name: 'Ada', roll: ROLL, replyTo: 'ub:9', ago: 4_000 },
      ],
      serverRolls: true,
      spaceMove: true,
    },
    {
      type: 'welcome',
      selfId: 'session-me',
      peers: [],
      rooms: [],
      spotlightHolderId: null,
      spotlightKind: null,
      ownerId: null,
      bannerDataUrl: null,
      uiAccentColor: null,
      moderatorId: 'session-me',
      mutedSoundboards: [],
      lockedRooms: [],
      bannedUsers: [],
      fallbackSignalingUrls: [],
      spaceSwitches: {},
    },
    // A room switch: no Space fields, since absence means "no update".
    { type: 'welcome', selfId: 'session-me', peers: [PEER], rooms: ROOMS, spotlightHolderId: null, spotlightKind: null, moderatorId: 'session-me', mutedSoundboards: [] },
    // The lobby.
    { type: 'welcome', selfId: 'session-me', peers: [], rooms: ROOMS },
  ],
  'peer-joined': [{ type: 'peer-joined', peer: PEER }, { type: 'peer-joined', peer: QUIET_PEER }],
  'peer-left': [{ type: 'peer-left', peerId: ADA }],
  'space-status': [{ type: 'space-status', spaceId: 'nope', exists: false, reason: 'wrong-secret' }, { type: 'space-status', spaceId: 'friday', exists: true }, { type: 'space-status', spaceId: 'nope', exists: false }],
  offer: [{ type: 'offer', from: ADA, sdp: SDP }],
  answer: [{ type: 'answer', from: ADA, sdp: { type: 'answer', sdp: 'v=0\r\ns=-\r\n' } }],
  'ice-candidate': [{ type: 'ice-candidate', from: ADA, candidate: CANDIDATE }],
  relink: [{ type: 'relink', from: ADA }],
  'file-offer': [
    { type: 'file-offer', from: ADA, transferId: 'batch-1', name: 'a.mp4', size: 30, files: [{ name: 'a.mp4', size: 10 }, { name: 'b.mp4', size: 20 }] },
    { type: 'file-offer', from: ADA, transferId: 'tr-1', name: 'video.mp4', size: 1048576 },
    { type: 'file-offer', from: ADA, transferId: 'tr-2', box: 'A'.repeat(SEALED_OFFER_MAX_LEN) },
  ],
  'file-cancel': [
    { type: 'file-cancel', from: ADA, transferId: 'tr-1', reason: 'declined' },
    { type: 'file-cancel', from: ADA, transferId: 'tr-1' },
  ],
  'file-fetch-request': [{ type: 'file-fetch-request', from: ADA, requestId: 'req-1', transferId: 'tr-1' }],
  'file-fetch-signal': [
    { type: 'file-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'file-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP },
    { type: 'file-fetch-signal', from: ADA, requestId: 'req-1', candidate: CANDIDATE },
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
    { type: 'status-state', from: ADA, status: 'dnd', customStatus: STATUS },
    { type: 'status-state', from: ADA, status: 'online', customStatus: null },
  ],
  'avatar-state': [{ type: 'avatar-state', from: ADA, avatarDataUrl: AVATAR }, { type: 'avatar-state', from: ADA, avatarDataUrl: null }],
  'voice-state': [{ type: 'voice-state', from: ADA, voicePreference: 'uk-female' }],
  'accent-state': [{ type: 'accent-state', from: ADA, accentColor: '#3366ff' }, { type: 'accent-state', from: ADA, accentColor: '' }],
  'name-state': [{ type: 'name-state', from: ADA, displayName: 'Ada Lovelace' }],
  'soundboard-manifest-state': [{ type: 'soundboard-manifest-state', from: ADA, clips: CLIPS }],
  'soundboard-trigger': [
    { type: 'soundboard-trigger', from: ADA, source: 'preset', clipId: 'air-horn' },
    { type: 'soundboard-trigger', from: ADA, source: 'custom', clipId: 'a'.repeat(64) },
  ],
  'soundboard-stop': [{ type: 'soundboard-stop', from: ADA }],
  'soundboard-fetch-request': [{ type: 'soundboard-fetch-request', from: ADA, requestId: 'req-1', hashes: ['a'.repeat(64), 'b'.repeat(64)] }],
  'soundboard-fetch-signal': [
    { type: 'soundboard-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'soundboard-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP },
    { type: 'soundboard-fetch-signal', from: ADA, requestId: 'req-1', candidate: CANDIDATE },
  ],
  'soundboard-fetch-cancel': [
    { type: 'soundboard-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'unavailable' },
    { type: 'soundboard-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'chat-image-fetch-request': [{ type: 'chat-image-fetch-request', from: ADA, requestId: 'req-1', hashes: [IMAGE.hash] }],
  'chat-image-fetch-signal': [
    { type: 'chat-image-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'chat-image-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP },
    { type: 'chat-image-fetch-signal', from: ADA, requestId: 'req-1', candidate: CANDIDATE },
  ],
  'chat-image-fetch-cancel': [
    { type: 'chat-image-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'busy' },
    { type: 'chat-image-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'shared-folder-fetch-request': [
    { type: 'shared-folder-fetch-request', from: ADA, requestId: 'cat-1', rev: '0123456789abcdef' },
    { type: 'shared-folder-fetch-request', from: ADA, requestId: 'cat-2' },
    { type: 'shared-folder-fetch-request', from: ADA, requestId: 'dl-1', files: [{ path: 'Mods/a.txt', size: 3 }] },
  ],
  'shared-folder-fetch-signal': [
    { type: 'shared-folder-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'shared-folder-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP },
    { type: 'shared-folder-fetch-signal', from: ADA, requestId: 'req-1', candidate: CANDIDATE },
  ],
  'shared-folder-fetch-cancel': [
    { type: 'shared-folder-fetch-cancel', from: ADA, requestId: 'req-1', reason: 'unchanged' },
    { type: 'shared-folder-fetch-cancel', from: ADA, requestId: 'req-1' },
  ],
  'shared-folder-notice': [{ type: 'shared-folder-notice', from: ADA, shared: true }, { type: 'shared-folder-notice', from: ADA, shared: false }],
  'shared-folder-state': [{ type: 'shared-folder-state', from: ADA, shared: true }],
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
  'rooms-updated': [{ type: 'rooms-updated', spaceId: 'friday', rooms: ROOMS }],
  'space-renamed': [{ type: 'space-renamed', spaceId: 'friday', newSpaceName: 'Friday Night' }],
  'owner-state': [{ type: 'owner-state', spaceId: 'friday', ownerId: 'user-ada' }, { type: 'owner-state', spaceId: 'friday', ownerId: null }],
  'banner-state': [
    { type: 'banner-state', spaceId: 'friday', bannerDataUrl: BANNER, updatedBy: 'user-ada' },
    { type: 'banner-state', spaceId: 'friday', bannerDataUrl: null, updatedBy: 'user-ada' },
  ],
  'space-ui-accent-state': [
    { type: 'space-ui-accent-state', spaceId: 'friday', uiAccentColor: '#00ffff', updatedBy: 'user-ada' },
    { type: 'space-ui-accent-state', spaceId: 'friday', uiAccentColor: null, updatedBy: 'user-ada' },
  ],
  'moderator-state': [{ type: 'moderator-state', holderId: ADA }, { type: 'moderator-state', holderId: null }],
  'room-lock-state': [{ type: 'room-lock-state', spaceId: 'friday', room: 'lounge', locked: true }],
  'space-switch-state': [
    { type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: true },
    { type: 'space-switch-state', spaceId: 'friday', name: 'spaceChatOff', on: false },
  ],
  'soundboard-mute-state': [{ type: 'soundboard-mute-state', room: 'general', userId: 'user-bob', muted: true }],
  'ban-state': [{ type: 'ban-state', spaceId: 'friday', bannedUsers: BANS }],
  'space-fallbacks-state': [{ type: 'space-fallbacks-state', spaceId: 'friday', urls: URLS }],
  kicked: [
    { type: 'kicked', scope: 'room', room: 'general', reason: 'room-full' },
    { type: 'kicked', scope: 'room', room: 'general', reason: 'room-deleted' },
    { type: 'kicked', scope: 'space', spaceId: 'friday', reason: 'banned' },
  ],
  'join-denied': [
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
  'space-moved': [{ type: 'space-moved', from: ADA, userId: 'user-ada', mid: RMID, box: BOX, keys: { 'session-bob': WRAP } }],
  roll: [
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, roll: ROLL, room: 'general', replyTo: 'ub:9' },
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, roll: ROLL, scope: 'space' },
    { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, roll: { spec: { count: 1, sides: 20, modifier: -2 }, values: [20] }, to: ['user-bob', 'user-cy'] },
  ],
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
      displayName: 'Ada',
      userId: 'user-ada',
      rooms: ROOMS,
      status: 'dnd',
      customStatus: STATUS,
      avatarDataUrl: AVATAR,
      voicePreference: 'uk-female',
      accentColor: '#3366ff',
      secret: '',
      identityToken: '11111111-2222-3333-4444-555555555555',
      ownerId: 'user-ada',
      bannerDataUrl: BANNER,
      uiAccentColor: '#00ffff',
      soundboardClips: CLIPS,
      sharedFolder: true,
      whispersOff: true,
      whisperKey: WKEY,
      protocol: 1,
    },
    {
      type: 'join',
      spaceId: 'friday',
      room: null,
      displayName: 'Bob',
      userId: 'user-bob',
      rooms: [],
      status: 'online',
      customStatus: null,
      avatarDataUrl: null,
      voicePreference: '',
      accentColor: '',
      secret: 'hunter2-join-secret',
      identityToken: '99999999-8888-7777-6666-555555555555',
      ownerId: null,
      soundboardClips: [],
      sharedFolder: false,
      whispersOff: false,
      whisperKey: '',
      protocol: 0,
    },
  ],
  'join-room': [{ type: 'join-room', room: 'lounge' }, { type: 'join-room', room: null }],
  offer: [{ type: 'offer', to: BOB, sdp: SDP }],
  answer: [{ type: 'answer', to: BOB, sdp: { type: 'answer', sdp: 'v=0\r\ns=-\r\n' } }],
  'ice-candidate': [{ type: 'ice-candidate', to: BOB, candidate: CANDIDATE }],
  relink: [{ type: 'relink', to: BOB }],
  'file-offer': [
    { type: 'file-offer', to: BOB, transferId: 'batch-1', name: 'a.mp4', size: 30, files: [{ name: 'a.mp4', size: 10 }, { name: 'b.mp4', size: 20 }] },
    { type: 'file-offer', to: BOB, transferId: 'tr-1', name: 'video.mp4', size: 1048576 },
    { type: 'file-offer', to: BOB, transferId: 'tr-2', box: 'A'.repeat(SEALED_OFFER_MAX_LEN) },
  ],
  'file-cancel': [
    { type: 'file-cancel', to: BOB, transferId: 'tr-1', reason: 'declined' },
    { type: 'file-cancel', to: BOB, transferId: 'tr-1' },
  ],
  'file-fetch-request': [{ type: 'file-fetch-request', to: BOB, requestId: 'req-1', transferId: 'tr-1' }],
  'file-fetch-signal': [
    { type: 'file-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'file-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP },
    { type: 'file-fetch-signal', to: BOB, requestId: 'req-1', candidate: CANDIDATE },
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
    { type: 'status-state', status: 'dnd', customStatus: STATUS },
    { type: 'status-state', status: 'online', customStatus: null },
  ],
  'avatar-state': [{ type: 'avatar-state', avatarDataUrl: AVATAR }, { type: 'avatar-state', avatarDataUrl: null }],
  'voice-state': [{ type: 'voice-state', voicePreference: 'uk-female' }],
  'accent-state': [{ type: 'accent-state', accentColor: '#3366ff' }, { type: 'accent-state', accentColor: '' }],
  'name-state': [{ type: 'name-state', displayName: 'Ada Lovelace' }],
  'soundboard-manifest-state': [{ type: 'soundboard-manifest-state', clips: CLIPS }],
  'soundboard-trigger': [
    { type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' },
    { type: 'soundboard-trigger', source: 'custom', clipId: 'a'.repeat(64) },
  ],
  'soundboard-stop': [{ type: 'soundboard-stop' }],
  'soundboard-fetch-request': [{ type: 'soundboard-fetch-request', to: BOB, requestId: 'req-1', hashes: ['a'.repeat(64), 'b'.repeat(64)] }],
  'soundboard-fetch-signal': [
    { type: 'soundboard-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'soundboard-fetch-signal', to: BOB, requestId: 'req-1', candidate: CANDIDATE },
  ],
  'soundboard-fetch-cancel': [
    { type: 'soundboard-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'unavailable' },
    { type: 'soundboard-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'chat-image-fetch-request': [{ type: 'chat-image-fetch-request', to: BOB, requestId: 'req-1', hashes: [IMAGE.hash] }],
  'chat-image-fetch-signal': [
    { type: 'chat-image-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'chat-image-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP },
  ],
  'chat-image-fetch-cancel': [
    { type: 'chat-image-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'busy' },
    { type: 'chat-image-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'shared-folder-fetch-request': [
    { type: 'shared-folder-fetch-request', to: BOB, requestId: 'cat-1', rev: '0123456789abcdef' },
    { type: 'shared-folder-fetch-request', to: BOB, requestId: 'cat-2' },
    { type: 'shared-folder-fetch-request', to: BOB, requestId: 'dl-1', files: [{ path: 'Mods/a.txt', size: 3 }] },
  ],
  'shared-folder-fetch-signal': [
    { type: 'shared-folder-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE },
    { type: 'shared-folder-fetch-signal', to: BOB, requestId: 'req-1', candidate: CANDIDATE },
  ],
  'shared-folder-fetch-cancel': [
    { type: 'shared-folder-fetch-cancel', to: BOB, requestId: 'req-1', reason: 'unchanged' },
    { type: 'shared-folder-fetch-cancel', to: BOB, requestId: 'req-1' },
  ],
  'shared-folder-notice': [{ type: 'shared-folder-notice', to: BOB, shared: true }, { type: 'shared-folder-notice', to: BOB, shared: false }],
  'shared-folder-state': [{ type: 'shared-folder-state', shared: true }],
  'whisper-state': [{ type: 'whisper-state', off: true, key: WKEY }, { type: 'whisper-state', off: false, key: '' }],
  'sink-state': [
    { type: 'sink-state', subscriptions: ['user-bob'], wantsVideo: true },
    { type: 'sink-state', subscriptions: [], wantsVideo: false },
  ],
  'claim-spotlight': [{ type: 'claim-spotlight', kind: 'camera', force: true }, { type: 'claim-spotlight', kind: 'screen' }],
  'release-spotlight': [{ type: 'release-spotlight' }],
  'update-rooms': [{ type: 'update-rooms', spaceId: 'friday', rooms: ROOMS }],
  'rename-space': [{ type: 'rename-space', spaceId: 'friday', newSpaceName: 'Friday Night' }],
  'claim-ownership': [{ type: 'claim-ownership' }],
  'set-banner': [{ type: 'set-banner', bannerDataUrl: BANNER }, { type: 'set-banner', bannerDataUrl: null }],
  'set-space-ui-accent': [{ type: 'set-space-ui-accent', uiAccentColor: '#00ffff' }, { type: 'set-space-ui-accent', uiAccentColor: null }],
  'kick-user': [{ type: 'kick-user', userId: 'user-bob', scope: 'room' }, { type: 'kick-user', userId: 'user-bob', scope: 'space' }],
  'ban-user': [{ type: 'ban-user', userId: 'user-eve' }],
  'unban-user': [{ type: 'unban-user', userId: 'user-eve' }],
  'set-room-lock': [{ type: 'set-room-lock', room: 'general', locked: true }],
  'set-soundboard-mute': [{ type: 'set-soundboard-mute', userId: 'user-bob', muted: true }],
  'transfer-ownership': [{ type: 'transfer-ownership', toUserId: 'user-bob' }],
  'set-space-fallbacks': [{ type: 'set-space-fallbacks', urls: URLS }, { type: 'set-space-fallbacks', urls: [] }],
  'set-space-switch': [
    { type: 'set-space-switch', name: 'sharedFoldersOff', on: true },
    { type: 'set-space-switch', name: 'locked', on: false },
  ],
  'move-space': [
    { type: 'move-space', mid: RMID, box: BOX, keys: KEYS },
    { type: 'move-space', mid: RMID, box: BOX, keys: {} },
  ],
  'seed-moderation': [
    { type: 'seed-moderation', bannedUsers: BANS, switches: { locked: true, sharedFoldersOff: true, spaceChatOff: true }, fallbackUrls: URLS, spaceName: 'Friday Night' },
    { type: 'seed-moderation', bannedUsers: [], switches: {}, fallbackUrls: [] },
  ],
  'check-space': [{ type: 'check-space', spaceId: 'friday', secret: '' }],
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
    { type: 'roll', spec: SPEC, replyTo: 'ub:9' },
    { type: 'roll', spec: SPEC, scope: 'space' },
    { type: 'roll', spec: { count: 1, sides: 20, modifier: 0 }, to: ['user-bob', 'user-cy'], replyTo: 'ub:9' },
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
      displayName: 42,
      muted: 'yes',
      speaking: 1,
      cameraOn: 0,
      screenStreamId: 7,
      deafened: null,
      status: 'busy',
      customStatus: { emoji: 'x', text: 5 },
      avatarDataUrl: 'https://tracker.example/a.png',
      voicePreference: 'v'.repeat(99),
      accentColor: 'red',
      wantsVideo: 0,
      videoSubscriptions: 'everyone',
      soundboardClips: [{ hash: 'nope' }, CLIPS[0]],
      sharedFolder: 'yes',
      whispersOff: 1,
      whisperKey: 'bad',
    };
    expect(parse({ type: 'peer-joined', peer: junk })).toStrictEqual({
      type: 'peer-joined',
      peer: {
        id: ADA,
        userId: 'user-ada',
        displayName: 'Anonymous',
        muted: true,
        speaking: true,
        cameraOn: false,
        screenStreamId: null,
        deafened: false,
        status: 'online',
        customStatus: null,
        avatarDataUrl: null,
        voicePreference: 'v'.repeat(MAX_VOICE_PREF_LEN),
        accentColor: '',
        wantsVideo: false,
        videoSubscriptions: [],
        soundboardClips: [CLIPS[0]],
        sharedFolder: true,
        whispersOff: true,
        whisperKey: '',
      },
    });
  });

  it('drops a peer it cannot identify and keeps the rest of the roster', () => {
    const msg = parse({ type: 'welcome', selfId: 'session-me', peers: [PEER, { id: 'x' }, { userId: 'y' }, null, 'junk'], rooms: [] });
    expect(msg).toStrictEqual({ type: 'welcome', selfId: 'session-me', peers: [PEER], rooms: [] });
    const presence = parse({ type: 'space-presence', presence: [ONLINE, { peer: { id: 'x' } }, 7, { ...OFFLINE, leftAt: 'yesterday' }] });
    expect(presence).toStrictEqual({ type: 'space-presence', presence: [ONLINE, { peer: QUIET_PEER, roomId: null }] });
  });

  it('drops a message whose id or subject is unusable', () => {
    expect(parse({ type: 'welcome', peers: [], rooms: [] })).toBeNull();
    expect(parse({ type: 'peer-joined', peer: null })).toBeNull();
    expect(parse({ type: 'peer-left', peerId: 42 })).toBeNull();
    expect(parse({ type: 'space-peer-update', presence: { peer: {} } })).toBeNull();
    expect(parse({ type: 'space-peer-remove', userId: '' })).toBeNull();
    expect(parse({ type: 'space-peer-status', status: 'away', customStatus: null })).toBeNull();
    expect(parse({ type: 'mic-state', muted: true })).toBeNull();
    expect(parse({ type: 'space-fallbacks-state', urls: [] })).toBeNull();
    expect(parse({ type: 'room-lock-state', spaceId: 'friday', locked: true })).toBeNull();
    expect(parse({ type: 'space-renamed', spaceId: 'friday', newSpaceName: '  ' })).toBeNull();
    expect(parse({ type: 'space-renamed', spaceId: 'friday', newSpaceName: 42 })).toBeNull();
  });

  it("clamps a welcome's Space fields and leaves an absent one absent", () => {
    const msg = parse({
      type: 'welcome',
      selfId: 'session-me',
      peers: 'everyone',
      rooms: [{ id: 'a', label: {}, icon: 7 }, 'junk'],
      ownerId: 42,
      bannerDataUrl: 'https://tracker.example/b.png',
      uiAccentColor: 'red',
      mutedSoundboards: 'all',
      lockedRooms: [1, 'lounge'],
      bannedUsers: [{ userId: 'user-eve', displayName: 'Eve' }, { userId: 7 }],
      fallbackSignalingUrls: [1, 'wss://ok.example', 'javascript:alert(1)'],
      spaceName: '',
      spaceSwitches: { locked: 'yes', sharedFoldersOff: 1, spaceChatOff: true, everythingOff: true },
      recentSpaceChat: [
        { userId: 'user-ada', mid: 'm1', name: 'x'.repeat(50), box: BOX, text: 'plain', ago: -5, reaction: true, scope: 'space', from: ADA },
        { userId: 'user-ada', box: BOX, ago: 1 },
        { userId: 'user-ada', mid: 'm2', name: 'Ada', text: 'no box', ago: 1.5 },
        { userId: 'user-ada', mid: 'm3', name: 'Ada', box: 'not base64!', ago: 1.5 },
      ],
      recentRoomChat: Array.from({ length: CHAT_REPLAY_MAX + 5 }, (_, i) => ({ userId: 'user-bob', mid: `m${i}`, room: 'general', name: 'Bob', box: BOX, ago: i })),
    });
    expect(msg).toStrictEqual({
      type: 'welcome',
      selfId: 'session-me',
      peers: [],
      rooms: [{ id: 'a', label: 'a', icon: '' }],
      ownerId: null,
      bannerDataUrl: null,
      uiAccentColor: null,
      mutedSoundboards: [],
      lockedRooms: ['lounge'],
      bannedUsers: [{ userId: 'user-eve', displayName: 'Eve' }],
      fallbackSignalingUrls: ['wss://ok.example'],
      // A switch with a value that is not a boolean is no record, never off.
      spaceSwitches: { spaceChatOff: true },
      recentSpaceChat: [{ userId: 'user-ada', mid: 'm1', name: 'x'.repeat(32), box: BOX, ago: 0 }],
      recentRoomChat: Array.from({ length: CHAT_REPLAY_MAX }, (_, i) => ({ userId: 'user-bob', mid: `m${i + 5}`, room: 'general', name: 'Bob', box: BOX, ago: i + 5 })),
    });
  });

  it('clamps each mirror by its PEER_MIRRORS rule', () => {
    expect(parse({ type: 'accent-state', from: ADA, accentColor: 'red' })).toStrictEqual({ type: 'accent-state', from: ADA, accentColor: '' });
    expect(parse({ type: 'name-state', from: ADA, displayName: 'x'.repeat(50) })).toStrictEqual({ type: 'name-state', from: ADA, displayName: 'x'.repeat(32) });
    expect(parse({ type: 'name-state', from: ADA, displayName: { first: 'Ada' } })).toStrictEqual({ type: 'name-state', from: ADA, displayName: 'Anonymous' });
    expect(parse({ type: 'avatar-state', from: ADA, avatarDataUrl: 'javascript:x' })).toStrictEqual({ type: 'avatar-state', from: ADA, avatarDataUrl: null });
    expect(parse({ type: 'status-state', from: ADA, status: 'busy', customStatus: 'brb' })).toStrictEqual({ type: 'status-state', from: ADA, status: 'online', customStatus: null });
    expect(parse({ type: 'space-peer-status', userId: 'user-ada', status: 'busy', customStatus: STATUS })).toStrictEqual({ type: 'space-peer-status', userId: 'user-ada', status: 'online', customStatus: STATUS });
    expect(parse({ type: 'space-peer-soundboard', userId: 'user-ada', clips: 'all' })).toStrictEqual({ type: 'space-peer-soundboard', userId: 'user-ada', clips: [] });
  });

  it('clamps the Space state it would otherwise persist', () => {
    expect(parse({ type: 'space-fallbacks-state', spaceId: 'friday', urls: 42 })).toStrictEqual({ type: 'space-fallbacks-state', spaceId: 'friday', urls: [] });
    expect(parse({ type: 'space-fallbacks-state', spaceId: 'friday', urls: [1, 'wss://ok.example', 'javascript:alert(1)'] })).toStrictEqual({
      type: 'space-fallbacks-state',
      spaceId: 'friday',
      urls: ['wss://ok.example'],
    });
    expect(parse({ type: 'rooms-updated', spaceId: 'friday', rooms: [{ id: 'a', label: ['x'] }, null] })).toStrictEqual({
      type: 'rooms-updated',
      spaceId: 'friday',
      rooms: [{ id: 'a', label: 'a', icon: '' }],
    });
    expect(parse({ type: 'space-renamed', spaceId: 'friday', newSpaceName: '  Friday  ' })).toStrictEqual({ type: 'space-renamed', spaceId: 'friday', newSpaceName: 'Friday' });
    expect(parse({ type: 'owner-state', spaceId: 'friday', ownerId: { id: 'x' } })).toStrictEqual({ type: 'owner-state', spaceId: 'friday', ownerId: null });
    expect(parse({ type: 'banner-state', spaceId: 'friday', bannerDataUrl: 'https://x.example/b.png', updatedBy: 7 })).toStrictEqual({
      type: 'banner-state',
      spaceId: 'friday',
      bannerDataUrl: null,
      updatedBy: '',
    });
    expect(parse({ type: 'space-ui-accent-state', spaceId: 'friday', uiAccentColor: 'red', updatedBy: 'user-ada' })).toStrictEqual({
      type: 'space-ui-accent-state',
      spaceId: 'friday',
      uiAccentColor: null,
      updatedBy: 'user-ada',
    });
    expect(parse({ type: 'ban-state', spaceId: 'friday', bannedUsers: 'everyone' })).toStrictEqual({ type: 'ban-state', spaceId: 'friday', bannedUsers: [] });
    expect(parse({ type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: 'yes' })).toStrictEqual({ type: 'space-switch-state', spaceId: 'friday', name: 'locked', on: false });
    expect(parse({ type: 'space-switch-state', spaceId: 'friday', name: 'everythingOff', on: true })).toBeNull();
  });

  it('keeps a roll only whose values are its own dice, and its room unless it has a scope or recipients', () => {
    const roll = { type: 'roll', from: ADA, userId: 'user-ada', mid: RMID, room: 'general' };
    expect(parse({ ...roll, roll: { spec: SPEC, values: [4] } })).toBeNull();
    expect(parse({ ...roll, roll: { spec: SPEC, values: [4, 7] } })).toBeNull();
    expect(parse({ ...roll, roll: { spec: SPEC, values: [0, 6] } })).toBeNull();
    expect(parse({ ...roll, roll: { spec: SPEC, values: [4.5, 6] } })).toBeNull();
    expect(parse({ ...roll, roll: { spec: { ...SPEC, count: 21 }, values: Array(21).fill(1) } })).toBeNull();
    expect(parse({ ...roll, room: undefined, roll: ROLL })).toBeNull();
    expect(parse({ ...roll, mid: undefined, roll: ROLL })).toBeNull();
    expect(parse({ ...roll, room: undefined, roll: ROLL, to: [] })).toBeNull();
    expect(parse({ ...roll, roll: { ...ROLL, extra: 1 }, replyTo: 42, box: BOX, text: 'x' })).toStrictEqual({ ...roll, roll: ROLL });
    expect(parse({ type: 'welcome', selfId: 'session-me', peers: [], rooms: [], serverRolls: 'yes', recentRoomChat: [{ userId: 'u', mid: 'm', room: 'general', name: 'U', roll: { spec: SPEC, values: [9, 9] }, ago: 1 }] }))
      .toStrictEqual({ type: 'welcome', selfId: 'session-me', peers: [], rooms: [], recentRoomChat: [] });
  });

  it('rebuilds a chat line and a reaction as opaque boxes', () => {
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 42, mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: BOX })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', text: 'plain', mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 'not base64!', mid: 'm1' })).toBeNull();
    expect(parse({ type: 'chat', from: ADA, userId: 'user-ada', box: 'A'.repeat(SEALED_MAX_LEN + 4), mid: 'm1' })).toBeNull();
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

  it('drops a WebRTC signal it cannot hand to a peer connection, and keeps what it can', () => {
    expect(parse({ type: 'offer', from: ADA, sdp: 'v=0' })).toBeNull();
    expect(parse({ type: 'answer', from: ADA, sdp: { type: 'bogus', sdp: 'v=0' } })).toBeNull();
    expect(parse({ type: 'ice-candidate', from: ADA, candidate: { sdpMid: '0' } })).toBeNull();
    expect(parse({ type: 'relink' })).toBeNull();
    expect(parse({ type: 'soundboard-fetch-signal', from: ADA, requestId: 'req-1', sdp: SDP, candidate: 'junk' })).toStrictEqual({
      type: 'soundboard-fetch-signal',
      from: ADA,
      requestId: 'req-1',
      sdp: SDP,
    });
    expect(parse({ type: 'ice-candidate', from: ADA, candidate: { ...CANDIDATE, evil: 'x', sdpMLineIndex: 'zero' } })).toStrictEqual({
      type: 'ice-candidate',
      from: ADA,
      candidate: { ...CANDIDATE, sdpMLineIndex: null },
    });
  });

  it('rebuilds the relays by the rules the server applies to them', () => {
    const files = [{ name: 'a.mp4', size: 10 }, { name: '', size: 20 }];
    expect(parse({ type: 'file-offer', from: ADA, transferId: 'batch-1', name: 'a.mp4', size: 30, files })).toBeNull();
    expect(parse({ type: 'file-offer', from: ADA, transferId: 'tr-1', name: 'a.mp4', size: -1 })).toBeNull();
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
    expect(parse({ type: 'shared-folder-fetch-request', from: ADA, requestId: 'dl-1', files: [{ path: '../secret', size: 3 }] })).toBeNull();
    expect(parse({ type: 'shared-folder-fetch-request', from: ADA, requestId: 'cat-1', rev: 'not-hex' })).toStrictEqual({
      type: 'shared-folder-fetch-request',
      from: ADA,
      requestId: 'cat-1',
    });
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
    expect(parseClient({ type: 'offer', to: BOB, sdp: { ...SDP, evil: 'x' } })).toStrictEqual({ type: 'offer', to: BOB, sdp: SDP });
    expect(parseClient({ type: 'ice-candidate', to: BOB, candidate: { ...CANDIDATE, evil: 'x' } })).toStrictEqual({ type: 'ice-candidate', to: BOB, candidate: CANDIDATE });
    const polluted = parseClientMessage('{"type":"mic-state","muted":true,"__proto__":{"polluted":true}}');
    expect(Object.getPrototypeOf(polluted)).toBe(Object.prototype);
  });

  it('drops a message whose target or id is unusable', () => {
    expect(parseClient({ type: 'offer', sdp: SDP })).toBeNull();
    expect(parseClient({ type: 'relink', to: 42 })).toBeNull();
    expect(parseClient({ type: 'file-cancel', to: BOB })).toBeNull();
    expect(parseClient({ type: 'soundboard-fetch-signal', to: BOB, sdp: SDP })).toBeNull();
    expect(parseClient({ type: 'shared-folder-notice', to: '  ', shared: true })).toBeNull();
    expect(parseClient({ type: 'kick-user', userId: '', scope: 'room' })).toBeNull();
    expect(parseClient({ type: 'ban-user' })).toBeNull();
    expect(parseClient({ type: 'set-room-lock', room: ['general'], locked: true })).toBeNull();
    expect(parseClient({ type: 'set-soundboard-mute', userId: 7, muted: true })).toBeNull();
    expect(parseClient({ type: 'transfer-ownership', toUserId: null })).toBeNull();
    expect(parseClient({ type: 'rename-space', spaceId: 'friday', newSpaceName: '   ' })).toBeNull();
  });

  // The server keys a room as `${spaceId}:${room}`, so one more `:` would let two ids share a key prefix.
  it("refuses a Space or room id holding the server's room-key separator", () => {
    const join = CLIENT_SAMPLES.join![0]!;
    expect(parseClient({ ...join, spaceId: 'friday:b' })).toBeNull();
    expect(parseClient({ ...join, room: 'b:c' })).toMatchObject({ room: null });
    expect(parseClient({ type: 'join-room', room: 'b:c' })).toStrictEqual({ type: 'join-room', room: null });
    expect(parseClient({ type: 'set-room-lock', room: 'b:c', locked: true })).toBeNull();
  });

  it('drops a relay its receiver could not use, as the server row would', () => {
    expect(parseClient({ type: 'offer', to: BOB, sdp: 'v=0' })).toBeNull();
    expect(parseClient({ type: 'ice-candidate', to: BOB, candidate: { sdpMid: '0' } })).toBeNull();
    expect(parseClient({ type: 'file-offer', to: BOB, transferId: 'tr-1', name: 'a.mp4', size: -1 })).toBeNull();
    expect(parseClient({ type: 'file-offer', to: BOB, transferId: 'tr-1', box: 'not base64!' })).toBeNull();
    expect(parseClient({ type: 'file-offer', to: BOB, transferId: 'tr-1', name: 'a.mp4', size: 3, files: [{ name: 'a.mp4', size: 1 }, { name: '', size: 2 }] })).toBeNull();
    expect(parseClient({ type: 'soundboard-fetch-request', to: BOB, requestId: 'req-1', hashes: ['nope'] })).toBeNull();
    expect(parseClient({ type: 'shared-folder-fetch-request', to: BOB, requestId: 'dl-1', files: [{ path: '../secret', size: 3 }] })).toBeNull();
    expect(parseClient({ type: 'soundboard-trigger', source: 'remote', clipId: 'air-horn' })).toBeNull();
    expect(parseClient({ type: 'chat', box: 42, mid: 'm1' })).toBeNull();
    expect(parseClient({ type: 'file-fetch-signal', to: BOB, requestId: 'req-1', sdp: SDP, candidate: 'junk' })).toStrictEqual({
      type: 'file-fetch-signal',
      to: BOB,
      requestId: 'req-1',
      sdp: SDP,
    });
  });

  it('clamps each command to the meaning its handler gives it', () => {
    expect(parseClient({ type: 'kick-user', userId: 'user-bob', scope: 'galaxy' })).toStrictEqual({ type: 'kick-user', userId: 'user-bob', scope: 'room' });
    expect(parseClient({ type: 'claim-spotlight', kind: 'hologram', force: 'yes' })).toStrictEqual({ type: 'claim-spotlight', kind: 'screen', force: true });
    expect(parseClient({ type: 'set-room-lock', room: 'general', locked: 'yes' })).toStrictEqual({ type: 'set-room-lock', room: 'general', locked: false });
    expect(parseClient({ type: 'set-space-switch', name: 'sharedFoldersOff', on: 1 })).toStrictEqual({ type: 'set-space-switch', name: 'sharedFoldersOff', on: false });
    expect(parseClient({ type: 'set-space-switch', name: 'toString', on: true })).toBeNull();
    expect(parseClient({ type: 'set-banner', bannerDataUrl: 'https://tracker.example/b.png' })).toStrictEqual({ type: 'set-banner', bannerDataUrl: null });
    expect(parseClient({ type: 'set-space-ui-accent', uiAccentColor: 'red' })).toStrictEqual({ type: 'set-space-ui-accent', uiAccentColor: null });
    expect(parseClient({ type: 'set-space-fallbacks', urls: [1, 'wss://ok.example', 'javascript:alert(1)'] })).toStrictEqual({
      type: 'set-space-fallbacks',
      urls: ['wss://ok.example'],
    });
    expect(parseClient({ type: 'update-rooms', spaceId: 7, rooms: [{ id: 'a', label: ['x'] }, null] })).toStrictEqual({
      type: 'update-rooms',
      spaceId: '',
      rooms: [{ id: 'a', label: 'a', icon: '' }],
    });
    expect(parseClient({ type: 'join-room', room: { id: 'general' } })).toStrictEqual({ type: 'join-room', room: null });
    expect(parseClient({ type: 'check-space', spaceId: { id: 'friday' }, secret: 7 })).toStrictEqual({ type: 'check-space', spaceId: '' });
    expect(
      parseClient({ type: 'seed-moderation', bannedUsers: 'everyone', switches: { locked: 'yes', spaceChatOff: false }, fallbackUrls: 42, spaceName: '   ' }),
    ).toStrictEqual({ type: 'seed-moderation', bannedUsers: [], switches: { spaceChatOff: false }, fallbackUrls: [] });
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
    expect(Object.keys((parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: sessions }) as { keys: object }).keys)).toHaveLength(MAX_SPACE_MOVE_SESSIONS);
    expect(parseClient({ type: 'move-space', mid: 'm1', box: BOX, keys: 'all', spaceId: 'leak' })).toStrictEqual({ type: 'move-space', mid: 'm1', box: BOX, keys: {} });
    expect(parseClient({ type: 'move-space', box: BOX, keys: KEYS })).toBeNull();
    expect(parseClient({ type: 'move-space', mid: 'm1', keys: KEYS })).toBeNull();
  });

  it('rebuilds a roll request by its bounds, and never lets a bad `to` fall back to an open roll', () => {
    expect(parseClient({ type: 'roll', spec: SPEC, mid: 'mine', values: [6, 6], to: ['user-bob', 'user-bob'], scope: 'space' })).toStrictEqual({ type: 'roll', spec: SPEC, to: ['user-bob'] });
    expect(parseClient({ type: 'roll', spec: SPEC, to: [] })).toBeNull();
    expect(parseClient({ type: 'roll', spec: SPEC, to: 'user-bob' })).toBeNull();
    expect(parseClient({ type: 'roll' })).toBeNull();
    for (const spec of [{ ...SPEC, count: 0 }, { ...SPEC, sides: 1001 }, { ...SPEC, modifier: -1001 }, { ...SPEC, sides: 6.5 }, { count: '2', sides: 6, modifier: 0 }]) {
      expect(parseClient({ type: 'roll', spec }), JSON.stringify(spec)).toBeNull();
    }
    expect(parseClient({ type: 'roll', spec: { ...SPEC, label: 'x' }, scope: 'room', replyTo: '' })).toStrictEqual({ type: 'roll', spec: SPEC });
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
    expect(parseClient({ type: 'join', spaceId: 'friday', userId: 'user-ada', identityToken: 'short', displayName: 42, secret: 7, room: '', ownerId: 42 })).toStrictEqual({
      type: 'join',
      spaceId: 'friday',
      room: null,
      displayName: 'Anonymous',
      userId: 'user-ada',
      rooms: [],
      status: 'online',
      customStatus: null,
      avatarDataUrl: null,
      voicePreference: '',
      accentColor: '',
      identityToken: null,
      ownerId: null,
      soundboardClips: [],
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

  it("carries a join's banner and UI accent only when non-null, a junk one as null", () => {
    const join = { type: 'join', spaceId: 'friday', userId: 'user-ada', identityToken: '11111111-2222-3333-4444-555555555555' };
    const none = parseClient({ ...join, bannerDataUrl: null, uiAccentColor: null });
    expect(none).not.toHaveProperty('bannerDataUrl');
    expect(none).not.toHaveProperty('uiAccentColor');
    expect(parseClient({ ...join, bannerDataUrl: 'https://tracker.example/b.png', uiAccentColor: 'red' })).toMatchObject({ bannerDataUrl: null, uiAccentColor: null });
    expect(parseClient({ ...join, sharedFolder: 'yes' })).toMatchObject({ sharedFolder: false });
  });

  it('drops a type it has no row for', () => {
    expect(parseClient({ type: 'teleport' })).toBeNull();
    expect(parseClient({ type: 'welcome', selfId: 'x', peers: [], rooms: [] })).toBeNull();
    for (const type of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) expect(parseClient({ type }), type).toBeNull();
  });
});
