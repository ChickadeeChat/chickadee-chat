// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { threadKey, threadPrefKey } from '../../lib/whisper';
import type { ChatIdentity, ChatMessage } from '../../lib/chatTypes';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import type { WhisperThread } from '../../hooks/useWhispers';
import { WhispersHome } from './WhispersHome';

const SELF = 'u-me';
const SPACE = 'space-1';
const person = (userId: string, name: string, over: Partial<WhisperCandidate> = {}): WhisperCandidate => ({
  userId,
  name,
  color: '#ff6700',
  inRoom: true,
  reachable: true,
  ...over,
});
const identities = new Map<string, ChatIdentity>([
  ['u-ada', { name: 'Ada', color: '#ff6700', avatarUrl: null }],
  ['u-bo', { name: 'Bo', color: '#3366ff', avatarUrl: null }],
]);
const msg = (over: Partial<ChatMessage>): ChatMessage => ({ id: 'm', userId: 'u-ada', senderName: 'Ada', text: 'hi', at: 1, self: false, ...over });
const thread = (members: string[], messages: ChatMessage[], unread = 0): WhisperThread => ({
  key: threadKey(members, SELF),
  members,
  messages,
  unread,
});

const openThread = vi.fn();
const deleteThread = vi.fn();
const closeThread = vi.fn();
const home = (threads: WhisperThread[], candidates: WhisperCandidate[] = [], query = '') => (
  <WhispersHome
    whispers={{ threads, deleteThread, closeThread }}
    openThread={openThread}
    spaceId={SPACE}
    selfUserId={SELF}
    identities={identities}
    candidates={candidates}
    query={query}
  />
);

beforeEach(() => {
  writeSettings({ whisperThreadPrefs: {} });
  openThread.mockClear();
  deleteThread.mockClear();
  closeThread.mockClear();
});
afterEach(cleanup);

describe('WhispersHome list', () => {
  it('says so when there are no whispers', () => {
    render(home([]));
    expect(screen.getByText('No whispers yet')).toBeTruthy();
  });

  it('shows the nickname, the last line and the unread dot, and opens on click', () => {
    const ada = thread(['u-ada'], [msg({ text: 'hello' })], 2);
    const group = thread(['u-ada', 'u-bo'], [msg({ id: 'g', userId: SELF, self: true, senderName: 'Me', text: '' , image: { hash: 'ab'.repeat(32), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 } })]);
    writeSettings({ whisperThreadPrefs: { [threadPrefKey(SPACE, ada.key)]: { name: 'Best friend', muted: true } } });
    const { container } = render(home([ada, group]));
    const rows = container.querySelectorAll('.whisper-row');
    expect(rows[0]!.querySelector('.whisper-row__names')?.textContent).toBe('Best friend');
    expect(rows[0]!.querySelector('.whisper-row__last')?.textContent).toBe('Ada: hello');
    expect(rows[0]!.querySelector('.whisper-row__dot')).not.toBeNull();
    expect(rows[0]!.querySelector('[aria-label="Muted"]')).not.toBeNull();
    expect(rows[1]!.querySelector('.whisper-row__names')?.textContent).toBe('Ada, Bo');
    expect(rows[1]!.querySelector('.whisper-row__last')?.textContent).toBe('You: Photo');
    expect(rows[1]!.querySelector('.whisper-row__dot')).toBeNull();
    fireEvent.click(rows[0]!);
    expect(openThread).toHaveBeenCalledWith(ada.key, undefined);
  });

  it('names a member who left the Space by what they last sent as', () => {
    const t = thread(['u-gone'], [msg({ userId: 'u-gone', senderName: 'Gus' })]);
    const { container } = render(home([t]));
    expect(container.querySelector('.whisper-row__names')?.textContent).toBe('Gus');
  });

  it('renames from the menu: Enter saves, and empty clears', () => {
    const t = thread(['u-ada'], [msg({})]);
    const { container } = render(home([t]));
    fireEvent.contextMenu(container.querySelector('.whisper-row')!);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const field = container.querySelector<HTMLInputElement>('.whisper-row__rename')!;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '  Pal ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(readSetting('whisperThreadPrefs')[threadPrefKey(SPACE, t.key)]?.name).toBe('Pal');
    expect(container.querySelector('.whisper-row__names')?.textContent).toBe('Pal');
  });

  it('mutes from the menu and deletes only after a second press', () => {
    const t = thread(['u-ada'], [msg({})]);
    const { container } = render(home([t]));
    fireEvent.contextMenu(container.querySelector('.whisper-row')!);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Mute' }));
    expect(readSetting('whisperThreadPrefs')[threadPrefKey(SPACE, t.key)]?.muted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete for me' }));
    expect(deleteThread).not.toHaveBeenCalled();
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete?' }));
    later.mockRestore();
    expect(deleteThread).toHaveBeenCalledWith(t.key);
  });

  it('closes from the row X without opening the thread', () => {
    const t = thread(['u-ada'], [msg({})]);
    render(home([t]));
    fireEvent.click(screen.getByRole('button', { name: 'Close conversation' }));
    expect(closeThread).toHaveBeenCalledWith(t.key);
    expect(openThread).not.toHaveBeenCalled();
  });

  it('closes from the menu', () => {
    const t = thread(['u-ada'], [msg({})]);
    const { container } = render(home([t]));
    fireEvent.contextMenu(container.querySelector('.whisper-row')!);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(closeThread).toHaveBeenCalledWith(t.key);
  });

  it('hides a closed thread until a message newer than the close', () => {
    const t = thread(['u-ada'], [msg({ at: 5 })]);
    writeSettings({ whisperThreadPrefs: { [threadPrefKey(SPACE, t.key)]: { closedAt: 5 } } });
    const { container, rerender } = render(home([t]));
    expect(container.querySelector('.whisper-row')).toBeNull();
    rerender(home([{ ...t, messages: [...t.messages, msg({ id: 'n', at: 6 })] }]));
    expect(container.querySelector('.whisper-row')).toBeTruthy();
  });
});

describe('WhispersHome search', () => {
  const closedAda = () => {
    const t = thread(['u-ada'], [msg({ id: 'a1', text: 'see you at the Lighthouse', at: 5 })]);
    writeSettings({ whisperThreadPrefs: { [threadPrefKey(SPACE, t.key)]: { closedAt: 5 } } });
    return t;
  };

  it('lists a closed thread whose line matches, with the line highlighted, and opens at it', () => {
    const t = closedAda();
    const { container } = render(home([t], [], 'lighthouse'));
    const row = container.querySelector('.whisper-row')!;
    expect(row.querySelector('mark.chat-msg__hl')?.textContent).toBe('Lighthouse');
    expect(row.querySelector('.whisper-row__last')?.textContent).toBe('Ada: see you at the Lighthouse');
    fireEvent.click(row);
    expect(openThread).toHaveBeenCalledWith(t.key, 'a1');
  });

  it('opens a name-only match without a reveal', () => {
    const t = thread(['u-bo'], [msg({ userId: 'u-bo', senderName: 'Bo', text: 'hello' })]);
    const { container } = render(home([t], [], 'bo'));
    expect(container.querySelector('mark')).toBeNull();
    fireEvent.click(container.querySelector('.whisper-row')!);
    expect(openThread).toHaveBeenCalledWith(t.key, undefined);
  });

  it('says so when nothing matches', () => {
    render(home([thread(['u-ada'], [msg({})])], [], 'zzzz'));
    expect(screen.getByText('No whispers match that search.')).toBeTruthy();
  });

  it('shows the normal list for a blank query, closed threads hidden', () => {
    const { container } = render(home([closedAda()], [], '   '));
    expect(container.querySelector('.whisper-row')).toBeNull();
    expect(screen.getByText('No whispers yet')).toBeTruthy();
  });
});

describe('WhispersHome picker', () => {
  const crowd = [
    person('u-ada', 'Ada'),
    person('u-bo', 'Bo'),
    person('u-off', 'Off', { inRoom: false, reachable: false, unreachableReason: 'Offline' }),
    person('u-mute', 'Mute', { inRoom: false, reachable: false, unreachableReason: 'Whispers are off' }),
  ];
  const open = (threads: WhisperThread[] = [], candidates = crowd) => {
    render(home(threads, candidates));
    fireEvent.click(screen.getByText('New whisper'));
  };
  const tile = (name: string) => screen.getByText(name, { selector: '.whisper-tile__name' }).closest('button') as HTMLButtonElement;

  it('disables people who cannot be reached, with the reason', () => {
    open();
    expect(tile('Off').disabled).toBe(true);
    expect(tile('Off').title).toBe('Offline');
    expect(tile('Mute').title).toBe('Whispers are off');
    expect(tile('Ada').disabled).toBe(false);
  });

  it('opens the thread of whoever is picked', () => {
    open();
    expect((screen.getByRole('button', { name: 'Pick someone' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(tile('Ada'));
    fireEvent.click(tile('Bo'));
    fireEvent.click(screen.getByRole('button', { name: 'Whisper to Ada, Bo' }));
    expect(openThread).toHaveBeenCalledWith(threadKey(['u-ada', 'u-bo'], SELF));
  });

  it('says Open for a thread that exists, with the names docked under the button', () => {
    open([thread(['u-ada', 'u-bo'], [msg({})])]);
    fireEvent.click(tile('Ada'));
    fireEvent.click(tile('Bo'));
    expect(screen.getByRole('button', { name: 'Open whisper with Ada, Bo' }).textContent).toBe('Open whisper with');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bo' }));
    expect(tile('Bo').getAttribute('aria-pressed')).toBe('false');
  });

  it('stops at 7 people and says why on the rest', () => {
    const many = Array.from({ length: 9 }, (_, i) => person(`u-${i}`, `P${i}`));
    open([], many);
    for (let i = 0; i < 7; i++) fireEvent.click(tile(`P${i}`));
    expect(tile('P7').disabled).toBe(true);
    expect(tile('P7').title).toBe('Up to 7 people');
    expect(tile('P0').disabled).toBe(false);
  });

  it('goes back to the list from the back arrow', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Back to whispers' }));
    expect(screen.getByText('No whispers yet')).toBeTruthy();
  });
});
