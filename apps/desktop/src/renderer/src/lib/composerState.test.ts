import { describe, expect, it } from 'vitest';
import { composerState } from './composerState';

const base = { channel: 'room' as const, inThread: false, hasKey: true, spaceChatOff: false, roomChatOff: false, thread: [] };
const ada = { name: 'Ada' };
const bo = { name: 'Bo' };

describe('composerState', () => {
  it('is open with no placeholder when nothing blocks it', () => {
    for (const channel of ['space', 'room', 'whispers'] as const) {
      expect(composerState({ ...base, channel })).toEqual({ kind: 'open' });
    }
  });

  it('asks for the key on every channel, ahead of any chat switch or thread reason', () => {
    for (const channel of ['space', 'room', 'whispers'] as const) {
      const state = composerState({
        ...base,
        channel,
        hasKey: false,
        spaceChatOff: true,
        roomChatOff: true,
        inThread: true,
        thread: [{ ...ada, reason: 'Offline' }],
      });
      expect(state).toEqual({ kind: 'needs-key' });
    }
  });

  it('turns each channel off by its own switch alone', () => {
    expect(composerState({ ...base, channel: 'space', spaceChatOff: true })).toEqual({ kind: 'off', placeholder: 'Chat is off for this space' });
    expect(composerState({ ...base, channel: 'room', roomChatOff: true })).toEqual({ kind: 'off', placeholder: 'Chat is off for this room' });
    expect(composerState({ ...base, channel: 'space', roomChatOff: true })).toEqual({ kind: 'open' });
    expect(composerState({ ...base, channel: 'room', spaceChatOff: true })).toEqual({ kind: 'open' });
    expect(composerState({ ...base, channel: 'whispers', spaceChatOff: true, roomChatOff: true })).toEqual({ kind: 'open' });
  });

  describe('in a whisper thread', () => {
    const thread = (members: Parameters<typeof composerState>[0]['thread']) => composerState({ ...base, channel: 'whispers', inThread: true, thread: members });

    it('is open and names everyone while any member can be reached', () => {
      expect(thread([ada])).toEqual({ kind: 'open', placeholder: 'Whisper to Ada…' });
      expect(thread([ada, { ...bo, reason: 'Offline' }])).toEqual({ kind: 'open', placeholder: 'Whisper to Ada, Bo…' });
    });

    it('says why the one member cannot be reached', () => {
      expect(thread([{ ...ada, reason: 'Offline' }])).toEqual({ kind: 'off', placeholder: 'Ada is offline' });
      expect(thread([{ ...ada, reason: 'Whispers are off' }])).toEqual({ kind: 'off', placeholder: 'Ada has whispers off' });
      expect(thread([{ ...ada, reason: 'Needs the current invite code' }])).toEqual({ kind: 'off', placeholder: 'Ada needs the current invite code' });
      expect(thread([{ ...ada, reason: 'You need the current invite code' }])).toEqual({ kind: 'off', placeholder: 'Ada needs the current invite code' });
    });

    it('does not name a reason when several members are all out of reach', () => {
      expect(thread([{ ...ada, reason: 'Offline' }, { ...bo, reason: 'Whispers are off' }])).toEqual({ kind: 'off', placeholder: 'Nobody here can be reached' });
    });

    it("ignores the room's and the Space's switches", () => {
      const state = composerState({ ...base, channel: 'whispers', inThread: true, spaceChatOff: true, roomChatOff: true, thread: [ada] });
      expect(state).toEqual({ kind: 'open', placeholder: 'Whisper to Ada…' });
    });
  });
});
