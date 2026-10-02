import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_CHAT_ID_LEN,
  MAX_CHAT_IMAGE_FETCH_HASHES,
  MAX_DISPLAY_NAME_LEN,
  MAX_FILE_NAME_LEN,
  MAX_FILE_REASON_LEN,
  type ServerMessage,
} from '@chickadee/shared';
import {
  resetState,
  roomChat,
  roomLocks,
  soundboardMutes,
  spaceBans,
  spaceChat,
  spaceChatOff,
  spaceFallbacks,
  spaceLocks,
  spaceNames,
  spaceOwners,
  spaceSharedFoldersOff,
  spaces,
  spotlights,
} from '../state';
import { deliver, member, type Member } from './deliver';

const SPACE = 'space-1';
const SDP = { type: 'offer', sdp: 'v=0\r\ns=-\r\n' };
const CANDIDATE = { candidate: 'candidate:1 1 udp 1 203.0.113.7 54321 typ srflx', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'Wk2x' };
const IMAGE = { hash: 'e'.repeat(64), mime: 'image/webp', width: 800, height: 600, sizeBytes: 40000 };

function owner(): Member {
  spaceOwners.set(SPACE, 'user-ada');
  return member('ada');
}

afterEach(() => resetState());

describe('WebRTC relays', () => {
  it('relays an offer, answer, candidate and relink as sent, stamped with the sender', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'offer', to, sdp: SDP });
    deliver(ada, { type: 'answer', to, sdp: { ...SDP, type: 'answer' } });
    deliver(ada, { type: 'ice-candidate', to, candidate: CANDIDATE });
    deliver(ada, { type: 'relink', to });
    const from = ada.peer.id;
    expect(bob.fake.sent).toEqual([
      { type: 'offer', from, sdp: SDP },
      { type: 'answer', from, sdp: { ...SDP, type: 'answer' } },
      { type: 'ice-candidate', from, candidate: CANDIDATE },
      { type: 'relink', from },
    ]);
  });

  // The receiving client's parse would drop them too.
  it('drops a signal it could not hand to a peer connection, and a bad half of a pull signal', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'offer', to, sdp: 'v=0' });
    deliver(ada, { type: 'answer', to, sdp: { type: 'bogus', sdp: 'v=0' } });
    deliver(ada, { type: 'ice-candidate', to, candidate: { ...CANDIDATE, candidate: 7 } });
    deliver(ada, { type: 'offer', to, sdp: { ...SDP, evil: 'x' } });
    deliver(ada, { type: 'chat-image-fetch-signal', to, requestId: 'req-1', sdp: SDP, candidate: 'junk' });
    expect(bob.fake.sent).toEqual([
      { type: 'offer', from: ada.peer.id, sdp: SDP },
      { type: 'chat-image-fetch-signal', from: ada.peer.id, requestId: 'req-1', sdp: SDP },
    ]);
  });
});

describe('the push and the pulls', () => {
  it('clamps a file name, and drops an offer with no usable size, id or batch', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const to = bob.peer.id;
    deliver(ada, { type: 'file-offer', to, transferId: 'tr-1', name: 'x'.repeat(300), size: 10 });
    deliver(ada, { type: 'file-offer', to, transferId: 'tr-2', name: 'a.mp4', size: -1 });
    deliver(ada, { type: 'file-offer', to, name: 'a.mp4', size: 1 });
    deliver(ada, { type: 'file-offer', to, transferId: 'tr-3', name: 'a.mp4', size: 3, files: [{ name: 'a.mp4', size: 1 }, { name: '', size: 2 }] });
    expect(bob.fake.of('file-offer')).toEqual([
      { type: 'file-offer', from: ada.peer.id, transferId: 'tr-1', name: 'x'.repeat(MAX_FILE_NAME_LEN), size: 10 },
    ]);
  });

  it('clamps a cancel reason and leaves a blank one off', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'file-cancel', to, transferId: 'tr-1', reason: 'x'.repeat(500) });
    deliver(ada, { type: 'file-fetch-cancel', to, requestId: 'req-1', reason: '   ' });
    deliver(ada, { type: 'chat-image-fetch-cancel', to, requestId: 'req-2', reason: 42 });
    expect(bob.fake.of('file-cancel')[0].reason).toHaveLength(MAX_FILE_REASON_LEN);
    expect(bob.fake.of('file-fetch-cancel')).toEqual([{ type: 'file-fetch-cancel', from: ada.peer.id, requestId: 'req-1' }]);
    expect(bob.fake.of('chat-image-fetch-cancel')).toEqual([{ type: 'chat-image-fetch-cancel', from: ada.peer.id, requestId: 'req-2' }]);
  });

  it('drops a request with no usable hash, offer or request id, and keeps the good hashes of the rest', () => {
    const ada = member('ada');
    const bob = member('bob');
    const to = bob.peer.id;
    deliver(ada, { type: 'soundboard-fetch-request', to, requestId: 'req-1', hashes: ['nope'] });
    deliver(ada, { type: 'soundboard-fetch-request', to, hashes: ['a'.repeat(64)] });
    deliver(ada, { type: 'file-fetch-request', to, requestId: 'req-2' });
    const hashes = Array.from({ length: 12 }, (_, i) => String(i).padStart(64, '0'));
    deliver(ada, { type: 'chat-image-fetch-request', to, requestId: 'req-3', hashes: ['nope', ...hashes] });
    expect(bob.fake.of('soundboard-fetch-request')).toEqual([]);
    expect(bob.fake.of('file-fetch-request')).toEqual([]);
    expect(bob.fake.of('chat-image-fetch-request')[0].hashes).toEqual(hashes.slice(0, MAX_CHAT_IMAGE_FETCH_HASHES));
  });

  it("relays a pull's signal as sent", () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'soundboard-fetch-signal', to: bob.peer.id, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE });
    expect(bob.fake.sent).toEqual([{ type: 'soundboard-fetch-signal', from: ada.peer.id, requestId: 'req-1', sdp: SDP, candidate: CANDIDATE }]);
  });
});

describe('mirrors', () => {
  it('records and relays a mirror by its PEER_MIRRORS rule, and nothing else it carried', () => {
    const ada = member('ada');
    const bob = member('bob');
    const lobby = member('cy', null);
    deliver(ada, { type: 'mic-state', muted: 'yes', evil: 'x' });
    deliver(ada, { type: 'accent-state', accentColor: 'red' });
    expect(ada.peer.muted).toBe(true);
    expect(bob.fake.of('mic-state')).toEqual([{ type: 'mic-state', muted: true, from: ada.peer.id }]);
    expect(bob.fake.of('accent-state')).toEqual([{ type: 'accent-state', accentColor: '', from: ada.peer.id }]);
    expect(lobby.fake.of('space-peer-update').at(-1)?.presence.peer.accentColor).toBe('');
  });
});

describe('the stage', () => {
  it('takes any kind but camera as a screen, and any truthy force as a take-over', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'claim-spotlight', kind: 'hologram' });
    expect(spotlights.get(`${SPACE}:general`)).toEqual({ holderId: ada.peer.id, kind: 'screen' });
    deliver(bob, { type: 'claim-spotlight', kind: 'camera', force: 'yes' });
    expect(spotlights.get(`${SPACE}:general`)).toEqual({ holderId: bob.peer.id, kind: 'camera' });
  });
});

describe('the soundboard trigger', () => {
  it('drops a trigger with an unknown source or no clip id', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'soundboard-trigger', source: 'remote', clipId: 'air-horn' });
    deliver(ada, { type: 'soundboard-trigger', source: 'preset', clipId: 42 });
    deliver(ada, { type: 'soundboard-trigger', source: 'preset', clipId: 'air-horn' });
    expect(bob.fake.sent).toEqual([{ type: 'soundboard-trigger', from: ada.peer.id, source: 'preset', clipId: 'air-horn' }]);
  });
});

describe('chat', () => {
  it('relays a line with its reply and image as sent, stamped with the sender', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', text: 'look', mid: 'ua:2', replyTo: 'ub:7', image: IMAGE });
    expect(bob.fake.sent).toEqual([
      { type: 'chat', from: ada.peer.id, userId: 'user-ada', text: 'look', mid: 'ua:2', replyTo: 'ub:7', image: IMAGE },
    ]);
  });

  it('drops a line with neither text nor image, junk text counting as none', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', text: 42, mid: 'm1' });
    deliver(ada, { type: 'chat', text: '   ', mid: 'm2', image: { ...IMAGE, width: -1 } });
    expect(bob.fake.of('chat')).toEqual([]);
  });

  it('mints an unusable mid and clamps an over-long one', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', text: 'a', mid: 42 });
    deliver(ada, { type: 'chat', text: 'b', mid: 'm'.repeat(100) });
    const [minted, clamped] = bob.fake.of('chat');
    expect(minted.mid).toMatch(/^[0-9a-f-]{36}$/);
    expect(clamped.mid).toBe('m'.repeat(MAX_CHAT_ID_LEN));
  });

  it('strips the reply and image from a reaction, and a junk image from a line', () => {
    const ada = member('ada');
    const bob = member('bob');
    deliver(ada, { type: 'chat', text: '🔥', reaction: true, mid: 'm1', replyTo: 'm0', image: IMAGE });
    deliver(ada, { type: 'chat', text: 'look', mid: 'm2', image: { ...IMAGE, width: -1 } });
    const [reaction, line] = bob.fake.of('chat');
    expect(reaction).not.toHaveProperty('replyTo');
    expect(reaction).not.toHaveProperty('image');
    expect(line).not.toHaveProperty('image');
  });

  it('fans a Space line out to every room and the lobby, and a room line only to its room', () => {
    const ada = member('ada');
    const bob = member('bob', 'lounge');
    const cy = member('cy', null);
    deliver(cy, { type: 'chat', text: 'anyone up?', mid: 'uc:1', scope: 'space' });
    deliver(ada, { type: 'chat', text: 'just us', mid: 'ua:1' });
    const spaceLine = { type: 'chat', from: cy.peer.id, userId: 'user-cy', text: 'anyone up?', mid: 'uc:1', scope: 'space' };
    expect(ada.fake.of('chat')).toEqual([spaceLine]);
    expect(bob.fake.of('chat')).toEqual([spaceLine]);
    expect(cy.fake.of('chat')).toEqual([]);
    expect(spaceChat.get(SPACE)?.map((l) => l.mid)).toEqual(['uc:1']);
    expect(roomChat.get(`${SPACE}:general`)?.map((l) => l.mid)).toEqual(['ua:1']);
  });

  it('buffers lines, never reactions, under the name the server knew', () => {
    const ada = member('ada');
    member('bob');
    deliver(ada, { type: 'chat', text: '🔥', reaction: true });
    deliver(ada, { type: 'chat', text: 'look', mid: 'ua:2', replyTo: 'ub:7', image: IMAGE });
    expect(roomChat.get(`${SPACE}:general`)).toEqual([
      { userId: 'user-ada', mid: 'ua:2', name: 'ada', text: 'look', replyTo: 'ub:7', image: IMAGE, at: expect.any(Number) },
    ]);
  });

  it("drops Space chat while the owner's switch is off, and switching it off drops the catch-up", () => {
    const ada = owner();
    const bob = member('bob');
    deliver(bob, { type: 'chat', text: 'before', mid: 'ub:1', scope: 'space' });
    deliver(bob, { type: 'set-space-chat', off: true });
    expect(spaceChatOff.has(SPACE)).toBe(false);
    deliver(ada, { type: 'set-space-chat', off: true });
    expect(spaceChat.has(SPACE)).toBe(false);
    expect(bob.fake.of('space-chat-state')).toEqual([{ type: 'space-chat-state', spaceId: SPACE, off: true }]);
    deliver(bob, { type: 'chat', text: 'after', mid: 'ub:2', scope: 'space' });
    deliver(bob, { type: 'chat', text: 'room still works', mid: 'ub:3' });
    expect(ada.fake.of('chat').map((m) => m.mid)).toEqual(['ub:1', 'ub:3']);
    expect(spaceChat.has(SPACE)).toBe(false);
  });
});

describe('Space commands', () => {
  it('takes an update-rooms list through sanitizeRoomList', () => {
    const ada = owner();
    deliver(ada, { type: 'update-rooms', spaceId: 'elsewhere', rooms: [{ id: 'general', label: 7, icon: 'i' }, 'junk'] });
    expect(spaces.get(SPACE)).toEqual([{ id: 'general', label: 'general', icon: 'i' }]);
  });

  it('clamps a rename and drops a blank one', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(ada, { type: 'rename-space', spaceId: SPACE, newSpaceName: '   ' });
    expect(spaceNames.has(SPACE)).toBe(false);
    deliver(ada, { type: 'rename-space', spaceId: SPACE, newSpaceName: 'n'.repeat(99) });
    expect(bob.fake.of('space-renamed')).toEqual([{ type: 'space-renamed', spaceId: SPACE, newSpaceName: 'n'.repeat(MAX_DISPLAY_NAME_LEN) }]);
  });

  it('broadcasts a junk banner or UI accent as none', () => {
    const ada = owner();
    deliver(ada, { type: 'set-banner', bannerDataUrl: 'https://tracker.example/b.png' });
    deliver(ada, { type: 'set-space-ui-accent', uiAccentColor: 'red' });
    expect(ada.fake.of('banner-state')[0].bannerDataUrl).toBeNull();
    expect(ada.fake.of('space-ui-accent-state')[0].uiAccentColor).toBeNull();
  });
});

describe('moderation commands', () => {
  it('takes a kick of any scope but space as a room kick', () => {
    const ada = owner();
    const bob = member('bob');
    deliver(ada, { type: 'kick-user', userId: 'user-bob', scope: 'galaxy' });
    expect(bob.fake.of('kicked')[0]).toMatchObject({ scope: 'room', reason: 'kicked' });
    expect(bob.room).toBeNull();
    expect(bob.fake.readyState).toBe(1);
  });

  it('takes a lock, mute or switch sent as anything but true as off', () => {
    const ada = owner();
    member('bob');
    deliver(ada, { type: 'set-room-lock', room: 'general', locked: true });
    deliver(ada, { type: 'set-room-lock', room: 'general', locked: 'yes' });
    expect(roomLocks.has(`${SPACE}:general`)).toBe(false);

    deliver(ada, { type: 'set-soundboard-mute', userId: 'user-bob', muted: true });
    deliver(ada, { type: 'set-soundboard-mute', userId: 'user-bob', muted: 1 });
    expect(soundboardMutes.size).toBe(0);

    deliver(ada, { type: 'set-space-lock', locked: 'yes' });
    deliver(ada, { type: 'set-space-shared-folders', off: 1 });
    expect(spaceLocks.get(SPACE)).toBe(false);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(false);
  });

  it('ignores a lock or transfer naming no usable id', () => {
    const ada = owner();
    member('bob');
    deliver(ada, { type: 'set-room-lock', room: ['general'], locked: true });
    deliver(ada, { type: 'transfer-ownership', toUserId: 42 });
    expect(roomLocks.size).toBe(0);
    expect(spaceOwners.get(SPACE)).toBe('user-ada');
  });

  it("clamps the owner's seed part by part", () => {
    const ada = owner();
    deliver(ada, {
      type: 'seed-moderation',
      bannedUsers: [{ userId: 'user-eve', displayName: 'Eve' }, { userId: 7 }],
      locked: 'yes',
      fallbackUrls: ['wss://ok.example', 'javascript:alert(1)'],
      spaceName: '   ',
      sharedFoldersOff: 1,
    });
    expect([...spaceBans.get(SPACE)!]).toEqual([['user-eve', 'Eve']]);
    expect(spaceLocks.get(SPACE)).toBe(false);
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://ok.example']);
    expect(spaceNames.has(SPACE)).toBe(false);
    expect(spaceSharedFoldersOff.get(SPACE)).toBe(false);
  });
});
