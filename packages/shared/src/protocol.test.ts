import { describe, expect, it } from 'vitest';
import { parseClientMessage, parseServerMessage } from './protocol';
import type { Peer, Room, ServerMessage, SoundboardClipMeta, SpacePresence } from './protocol';
import type { ChatImageMeta } from './sanitize';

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
type Exclusive = 'chat' | 'shared-folder-fetch-request';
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
    { type: 'space-peer-status', userId: 'user-ada', status: 'idle', customStatus: null },
  ],
  'space-peer-soundboard': [{ type: 'space-peer-soundboard', userId: 'user-ada', clips: CLIPS }],
  'space-peer-shared-folder': [{ type: 'space-peer-shared-folder', userId: 'user-ada', shared: true }],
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
      spaceLocked: true,
      bannedUsers: BANS,
      fallbackSignalingUrls: URLS,
      spaceName: 'Friday Night',
      sharedFoldersOff: true,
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
      spaceLocked: false,
      bannedUsers: [],
      fallbackSignalingUrls: [],
    },
    // A room switch: no Space fields, since absence means "no update".
    { type: 'welcome', selfId: 'session-me', peers: [PEER], rooms: ROOMS, spotlightHolderId: null, spotlightKind: null, moderatorId: 'session-me', mutedSoundboards: [] },
    // The lobby.
    { type: 'welcome', selfId: 'session-me', peers: [], rooms: ROOMS },
  ],
  'peer-joined': [{ type: 'peer-joined', peer: PEER }, { type: 'peer-joined', peer: QUIET_PEER }],
  'peer-left': [{ type: 'peer-left', peerId: ADA }],
  'space-status': [{ type: 'space-status', spaceId: 'friday', exists: true }, { type: 'space-status', spaceId: 'nope', exists: false }],
  offer: [{ type: 'offer', from: ADA, sdp: SDP }],
  answer: [{ type: 'answer', from: ADA, sdp: { type: 'answer', sdp: 'v=0\r\ns=-\r\n' } }],
  'ice-candidate': [{ type: 'ice-candidate', from: ADA, candidate: CANDIDATE }],
  relink: [{ type: 'relink', from: ADA }],
  'file-offer': [
    { type: 'file-offer', from: ADA, transferId: 'batch-1', name: 'a.mp4', size: 30, files: [{ name: 'a.mp4', size: 10 }, { name: 'b.mp4', size: 20 }] },
    { type: 'file-offer', from: ADA, transferId: 'tr-1', name: 'video.mp4', size: 1048576 },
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
  'soundboard-manifest-state': [{ type: 'soundboard-manifest-state', from: ADA, clips: CLIPS }],
  'soundboard-trigger': [
    { type: 'soundboard-trigger', from: ADA, source: 'preset', clipId: 'air-horn' },
    { type: 'soundboard-trigger', from: ADA, source: 'custom', clipId: 'a'.repeat(64) },
  ],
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
  'space-lock-state': [{ type: 'space-lock-state', spaceId: 'friday', locked: true }],
  'space-shared-folders-state': [{ type: 'space-shared-folders-state', spaceId: 'friday', off: true }],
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
  ],
  chat: [
    { type: 'chat', from: ADA, userId: 'user-ada', text: 'look', mid: 'ua:2', replyTo: 'ub:7', image: IMAGE },
    { type: 'chat', from: ADA, userId: 'user-ada', text: '🔥', reaction: true, mid: 'f4db15cc-bb94-442b-9f11-3851dcc39fb3' },
    { type: 'chat', from: ADA, userId: 'user-ada', text: 'hello room', mid: 'a2708735-a23b-4ed9-8842-6624a1d79725' },
    { type: 'chat', from: ADA, userId: 'user-ada', text: '', mid: 'ua:3', image: IMAGE },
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
