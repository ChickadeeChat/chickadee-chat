import { describe, expect, it, vi } from 'vitest';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { chatTarget, type ComposerSoundboard } from './chatTarget';
import type { ChatImageMeta } from '@chickadee/shared';
import { SPACE_CHAT_KEY, type ChatMessage } from './chatTypes';
import { whisperLogKey } from './whisper';

const THREAD = JSON.stringify(['u-ada', 'u-bo']);
const image = { hash: 'h' } as unknown as ChatImageMeta;
const board = {} as ComposerSoundboard;
const candidates: WhisperCandidate[] = [];

function setup(over: Partial<Parameters<typeof chatTarget>[0]> = {}) {
  const fns = { sendChat: vi.fn(), sendWhisper: vi.fn(), clearLog: vi.fn(), reviseLine: vi.fn(), reviseWhisper: vi.fn(), setTo: vi.fn(), react: vi.fn() };
  const target = chatTarget({
    spaceId: 'sp',
    channel: 'room',
    openThread: null,
    roomId: 'lobby',
    sendChat: fns.sendChat,
    sendWhisper: fns.sendWhisper,
    whisper: { to: [], setTo: fns.setTo, candidates, lastMembers: ['u-ada'] },
    soundboard: board,
    react: fns.react,
    reviseLine: fns.reviseLine,
    reviseWhisper: fns.reviseWhisper,
    clearLog: fns.clearLog,
    memberNames: ['Ada'],
    ...over,
  });
  return { target, ...fns };
}

describe('chatTarget', () => {
  it('has none on the Whispers home', () => {
    expect(setup({ channel: 'whispers', openThread: null }).target).toBeNull();
  });

  it('sends an open thread to its members, ignoring `to`, with no whisper row', () => {
    const { target, sendChat, sendWhisper, clearLog } = setup({ channel: 'whispers', openThread: THREAD });
    expect(target!.whisper).toBeUndefined();
    expect(target!.soundboard).toBeUndefined();
    expect(target!.react).toBeUndefined();
    expect(target!.draftKey).toBe(`sp:${whisperLogKey(THREAD)}`);
    target!.send('hi', { to: ['u-x'], replyTo: 'm1', image });
    expect(sendWhisper).toHaveBeenCalledWith(['u-ada', 'u-bo'], 'hi', 'm1', image);
    expect(sendChat).not.toHaveBeenCalled();
    target!.clearLog();
    expect(clearLog).toHaveBeenCalledWith(whisperLogKey(THREAD));
  });

  it('sends openly on the Space channel while To is empty', () => {
    const { target, sendChat, sendWhisper } = setup({ channel: 'space' });
    expect(target!.draftKey).toBe(`sp:${SPACE_CHAT_KEY}`);
    expect(target!.whisper!.roomOnly).toBe(false);
    target!.send('hi', { to: [] });
    target!.send('yo');
    expect(sendChat).toHaveBeenNthCalledWith(1, 'space', 'hi', undefined, undefined);
    expect(sendChat).toHaveBeenNthCalledWith(2, 'space', 'yo', undefined, undefined);
    expect(sendWhisper).not.toHaveBeenCalled();
  });

  it('whispers `to` from a Room channel, passing the reply and image through', () => {
    const { target, sendChat, sendWhisper } = setup({ channel: 'room' });
    expect(target!.draftKey).toBe('sp:lobby');
    expect(target!.whisper).toMatchObject({ roomOnly: true, lastMembers: ['u-ada'] });
    target!.send('psst', { to: ['u-bo'], replyTo: 'm2', image });
    expect(sendWhisper).toHaveBeenCalledWith(['u-bo'], 'psst', 'm2', image);
    expect(sendChat).not.toHaveBeenCalled();
    target!.send('open', { replyTo: 'm3', image });
    expect(sendChat).toHaveBeenCalledWith('room', 'open', 'm3', image);
  });

  it('rolls only when the server can, to the thread, the To row or the channel', () => {
    expect(setup({ channel: 'room' }).target!.roll).toBeUndefined();
    const roll = vi.fn(() => true);
    const spec = { count: 2, sides: 6, modifier: 0 };
    const thread = setup({ channel: 'whispers', openThread: THREAD, roll }).target!;
    expect(thread.roll!(spec, { to: ['u-x'], replyTo: 'm1' })).toBe(true);
    expect(roll).toHaveBeenLastCalledWith(spec, { to: ['u-ada', 'u-bo'] }, 'm1');
    const space = setup({ channel: 'space', roll }).target!;
    space.roll!(spec);
    expect(roll).toHaveBeenLastCalledWith(spec, { channel: 'space' }, undefined);
    space.roll!(spec, { to: [] });
    expect(roll).toHaveBeenLastCalledWith(spec, { channel: 'space' }, undefined);
    const room = setup({ channel: 'room', roll }).target!;
    room.roll!(spec, { to: ['u-bo'] });
    expect(roll).toHaveBeenLastCalledWith(spec, { to: ['u-bo'] }, undefined);
    room.roll!(spec);
    expect(roll).toHaveBeenLastCalledWith(spec, { channel: 'room' }, undefined);
  });

  it('revises a line on its channel, and a whisper or its preview in its thread', () => {
    const line = { id: 'm1' } as ChatMessage;
    const whisper = { id: 'w1', thread: THREAD } as ChatMessage;
    const space = setup({ channel: 'space' });
    space.target!.revise(line, 'fixed');
    expect(space.reviseLine).toHaveBeenLastCalledWith('space', line, 'fixed');
    const room = setup({ channel: 'room' });
    room.target!.revise(line, null);
    expect(room.reviseLine).toHaveBeenLastCalledWith('room', line, null);
    room.target!.revise(whisper, 'x');
    expect(room.reviseWhisper).toHaveBeenLastCalledWith(whisper, 'x');
    const thread = setup({ channel: 'whispers', openThread: THREAD });
    thread.target!.revise(whisper, null);
    expect(thread.reviseWhisper).toHaveBeenLastCalledWith(whisper, null);
    expect(thread.reviseLine).not.toHaveBeenCalled();
    expect(room.reviseLine).toHaveBeenCalledTimes(1);
  });

  it('clears the log only when there is one to name', () => {
    const named = setup({ channel: 'room' });
    named.target!.clearLog();
    expect(named.clearLog).toHaveBeenCalledWith('lobby');
    const none = setup({ channel: 'room', roomId: null });
    none.target!.clearLog();
    expect(none.clearLog).not.toHaveBeenCalled();
  });

  it('carries the soundboard and reactions on Room and Space channels only', () => {
    const room = setup({ channel: 'room' }).target!;
    expect(room.soundboard).toBe(board);
    expect(room.react).toBeDefined();
    expect(setup({ channel: 'space' }).target!.soundboard).toBe(board);
    expect(setup({ channel: 'whispers', openThread: THREAD }).target!.soundboard).toBeUndefined();
    expect(setup({ channel: 'room', soundboard: undefined, react: undefined }).target).toMatchObject({ soundboard: undefined, react: undefined });
  });
});
