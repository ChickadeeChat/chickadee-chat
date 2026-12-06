import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_RATE_LIMIT } from '../config';
import { resetState } from '../state';
import { TEST_BOX, deliver, member } from './sessionFakes';

afterEach(() => resetState());

const line = (i: number) => ({ type: 'chat', mid: `m${i}`, box: TEST_BOX });
const reaction = (i: number) => ({ type: 'chat', reaction: true, mid: `r${i}`, box: TEST_BOX });

describe('the chat window', () => {
  it('drops lines past the window without closing the socket', () => {
    const ada = member('ada');
    const bob = member('bob');

    for (let i = 0; i < CHAT_RATE_LIMIT + 5; i += 1) deliver(ada, line(i));

    expect(bob.fake.of('chat')).toHaveLength(CHAT_RATE_LIMIT);
    expect(ada.fake.closed).toBe(false);
  });

  it('spends one window on lines, reactions and whispers alike', () => {
    const ada = member('ada');
    const bob = member('bob');
    const third = Math.floor(CHAT_RATE_LIMIT / 3);

    for (let i = 0; i < third; i += 1) deliver(ada, line(i));
    for (let i = 0; i < third; i += 1) deliver(ada, reaction(i));
    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
      deliver(ada, { type: 'whisper', to: ['user-bob'], mid: `w${i}`, box: TEST_BOX, keys: { [bob.peer.id]: 'A'.repeat(80) } });
    }

    expect(bob.fake.of('chat').length + bob.fake.of('whisper').length).toBe(CHAT_RATE_LIMIT);
  });

  it('gives each sender a window of its own', () => {
    const ada = member('ada');
    const bob = member('bob');

    for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) deliver(ada, line(i));
    deliver(bob, line(0));

    expect(ada.fake.of('chat')).toHaveLength(1);
  });
});
