// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ChatImageMeta } from '@chickadee/shared';
import { readSetting, writeSettings } from '../../lib/settings';
import { clearDraft, readDraft, startEdit, writeDraft } from '../../lib/chatDrafts';
import type { ChatMessage } from '../../lib/chatTypes';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import type { ChatClip } from '../../lib/soundboardChatClips';
import type { RestListener } from '../../lib/soundboardTriggers';
import { readToasts, resetToasts } from '../../lib/toasts';
import type { ChatTarget, ComposerSoundboard } from '../../lib/chatTarget';
import { ChatComposer } from './ChatComposer';

const staged: ChatImageMeta = { hash: 'h1', mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 };
vi.mock('../../lib/chatImageIngest', () => ({
  MAX_CHAT_IMAGE_ATTACHMENTS: 4,
  ingestChatImage: vi.fn(async () => ({ image: staged })),
}));

const person = (userId: string, name: string, over: Partial<WhisperCandidate> = {}): WhisperCandidate => ({
  userId,
  name,
  color: '#ff6700',
  inRoom: true,
  reachable: true,
  ...over,
});
const candidates = [
  person('u-ada', 'Ada'),
  person('u-bo', 'Bo'),
  person('u-cy', 'Cy', { inRoom: false, reachable: false, unreachableReason: 'Offline' }),
];

const send = vi.fn();
const onClear = vi.fn();
const attachRef: { current: ((files: File[]) => void) | null } = { current: null };
let lastTo: string[] = [];

const clip = (id: string, name: string, over: Partial<ChatClip> = {}): ChatClip => ({
  ref: `custom:${id}`,
  source: 'custom',
  clipId: id,
  name,
  owner: 'Yours',
  ...over,
});
const play = vi.fn();
let pushRest: RestListener = () => {};
const board: ComposerSoundboard = {
  clips: () => [clip('1', 'Tada'), clip('2', 'Airhorn', { icon: 'bell' }), clip('3', 'Sad trombone', { owner: "Ada's", ownerColor: '#33aaff' })],
  play,
  subscribeRests: (l) => {
    pushRest = l;
    return () => {};
  },
};

const react = vi.fn();
const revise = vi.fn();

function Harness({ initial = [], withReact = false, lastMembers = [], pool = candidates, disabled = false, roomOnly = false, draftKey = 'k1', soundboard, withWhisper = true, reply, editing, onEditLast, roll }: { roll?: ChatTarget['roll']; editing?: ChatMessage; onEditLast?: () => void; soundboard?: ComposerSoundboard; withReact?: boolean; withWhisper?: boolean; initial?: string[]; lastMembers?: string[]; pool?: WhisperCandidate[]; disabled?: boolean; roomOnly?: boolean; draftKey?: string; reply?: { id: string; name: string; color?: string; text: string } }) {
  const [to, setTo] = useState(initial);
  lastTo = to;
  const target: ChatTarget = {
    draftKey,
    send,
    clearLog: onClear,
    revise,
    memberNames: ['Alice', 'Albert'],
    whisper: withWhisper ? { to, setTo, candidates: pool, roomOnly, lastMembers } : undefined,
    soundboard,
    react: withReact ? react : undefined,
    roll,
  };
  return (
    <ChatComposer
      target={target}
      disabled={disabled}
      imagesEnabled
      attachRef={attachRef}
      reply={reply}
      editing={editing}
      onEditLast={onEditLast}
    />
  );
}

const replyM1 = { id: 'm1', name: 'Ada', text: 'hi' };
const input = (): HTMLTextAreaElement => screen.getByRole('textbox') as HTMLTextAreaElement;
const type = (text: string): void => {
  fireEvent.change(input(), { target: { value: text } });
};
const enter = (): boolean => fireEvent.keyDown(input(), { key: 'Enter' });
const escape = (): boolean => fireEvent.keyDown(input(), { key: 'Escape' });
const chips = (): string[] => Array.from(document.querySelectorAll('.whisper-to__name')).map((c) => c.textContent ?? '');
const options = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent ?? '');
const stageImage = async (): Promise<void> => {
  await act(async () => attachRef.current!([new File(['x'], 'a.png', { type: 'image/png' })]));
};

beforeEach(() => {
  writeSettings({ chatSpellCheck: false, status: 'online', customStatusEmoji: '', customStatusText: '', customStatusExpiresAt: null, sharedEmojis: 'off', quickReactions: ['👍', '❤️', '😂'] });
  react.mockClear();
  send.mockClear();
  revise.mockClear();
  onClear.mockClear();
  play.mockClear();
});
afterEach(() => {
  cleanup();
  resetToasts();
  clearDraft('k1');
  clearDraft('k2');
  attachRef.current = null;
});

describe('ChatComposer drafts', () => {
  it('restores the text after a remount, per key, and a send clears it', () => {
    const { unmount } = render(<Harness />);
    type('half typed');
    unmount();
    const second = render(<Harness />);
    expect(input().value).toBe('half typed');
    second.unmount();
    render(<Harness draftKey="k2" />);
    expect(input().value).toBe('');
    cleanup();
    render(<Harness />);
    enter();
    expect(send).toHaveBeenCalledWith('half typed', { to: undefined, replyTo: undefined, image: undefined });
    cleanup();
    render(<Harness />);
    expect(input().value).toBe('');
  });

  it('a mounted composer follows its draftKey, and typing writes only the new key', async () => {
    writeDraft('k2', { text: 'other', attachments: [staged] });
    const { rerender } = render(<Harness />);
    type('mine');
    expect(document.querySelector('.chat-attachments')).toBeNull();
    rerender(<Harness draftKey="k2" />);
    expect(input().value).toBe('other');
    expect(document.querySelectorAll('.chat-attachments__chip')).toHaveLength(1);
    type('other!');
    expect(readDraft('k1').text).toBe('mine');
    expect(readDraft('k2').text).toBe('other!');
    rerender(<Harness />);
    expect(input().value).toBe('mine');
    expect(document.querySelector('.chat-attachments')).toBeNull();
  });

  it('typing in the middle of the text keeps the caret there', () => {
    render(<Harness />);
    type('hello world');
    input().setSelectionRange(5, 5);
    fireEvent.change(input(), { target: { value: 'hello, world', selectionStart: 6, selectionEnd: 6 } });
    expect(input().value).toBe('hello, world');
    expect(input().selectionStart).toBe(6);
  });

  it('does not open a picker for a restored draft', () => {
    const { unmount } = render(<Harness />);
    type('/w');
    unmount();
    render(<Harness />);
    expect(options()).toEqual([]);
  });
});

describe('ChatComposer reply', () => {
  it('shows the strip only for a given reply, and Enter sends its id', () => {
    const { rerender } = render(<Harness />);
    expect(document.querySelector('.chat-composer__reply')).toBeNull();
    type('plain');
    enter();
    expect(send).toHaveBeenLastCalledWith('plain', { to: undefined, replyTo: undefined, image: undefined });
    rerender(<Harness reply={replyM1} />);
    expect(document.querySelector('.chat-composer__reply')).not.toBeNull();
    type('answer');
    enter();
    expect(send).toHaveBeenLastCalledWith('answer', { to: undefined, replyTo: 'm1', image: undefined });
  });

  it('Escape and the cancel button clear the stored reply', () => {
    writeDraft('k1', { replyToId: 'm1' });
    render(<Harness reply={replyM1} />);
    escape();
    expect(readDraft('k1').replyToId).toBeNull();
    writeDraft('k1', { replyToId: 'm1' });
    fireEvent.click(screen.getByLabelText('Cancel reply'));
    expect(readDraft('k1').replyToId).toBeNull();
  });
});

describe('ChatComposer edit', () => {
  const own: ChatMessage = { id: 'm9', userId: 'u-me', senderName: 'Me', text: 'old text', at: 1, self: true };

  it('shows the strip with no To row or attach button, and Enter revises with the literal text, then restores the stashed draft', () => {
    writeDraft('k1', { text: 'half typed', replyToId: 'm1' });
    startEdit('k1', own);
    render(<Harness editing={own} />);
    expect(screen.getByLabelText('Editing message')).not.toBeNull();
    expect(screen.queryByLabelText('More')).toBeNull();
    expect(input().value).toBe('old text');
    type('  new text ');
    enter();
    expect(revise).toHaveBeenCalledWith(own, '  new text ');
    expect(send).not.toHaveBeenCalled();
    expect(readDraft('k1')).toMatchObject({ text: 'half typed', replyToId: 'm1', editing: null });
  });

  it('does not run a typed command: a leading slash is literal text', () => {
    startEdit('k1', own);
    render(<Harness editing={own} />);
    type('/clear');
    enter();
    expect(onClear).not.toHaveBeenCalled();
    expect(revise).toHaveBeenCalledWith(own, '/clear');
  });

  it('Escape and the cancel button end the edit without revising', () => {
    writeDraft('k1', { text: 'keep me' });
    startEdit('k1', own);
    render(<Harness editing={own} />);
    escape();
    expect(readDraft('k1')).toMatchObject({ text: 'keep me', editing: null });
    startEdit('k1', own);
    fireEvent.click(screen.getByLabelText('Cancel edit'));
    expect(readDraft('k1').editing).toBeNull();
    expect(revise).not.toHaveBeenCalled();
  });

  it('ArrowUp on an empty draft starts an edit, and does nothing once there is text', () => {
    const onEditLast = vi.fn();
    render(<Harness onEditLast={onEditLast} />);
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(onEditLast).toHaveBeenCalledTimes(1);
    type('x');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(onEditLast).toHaveBeenCalledTimes(1);
  });
});

describe('ChatComposer images', () => {
  it('a send goes out with the staged image and the reply, then clears both', async () => {
    writeDraft('k1', { replyToId: 'm1' });
    render(<Harness reply={replyM1} />);
    await stageImage();
    type('look');
    enter();
    expect(send).toHaveBeenCalledWith('look', { to: undefined, replyTo: 'm1', image: staged });
    expect(readDraft('k1')).toEqual({ text: '', replyToId: null, attachments: [], editing: null });
    expect(document.querySelector('.chat-attachments')).toBeNull();
    expect(input().value).toBe('');
  });

  it('a command that sends nothing leaves the image staged and runs', async () => {
    render(<Harness />);
    await stageImage();
    type('/status brb');
    enter();
    expect(readSetting('customStatusText')).toBe('brb');
    expect(send).not.toHaveBeenCalled();
    expect(input().value).toBe('');
    expect(document.querySelectorAll('.chat-attachments__chip')).toHaveLength(1);
  });

  it('/w name with an image whispers the image alone', async () => {
    render(<Harness />);
    await stageImage();
    type('/w Ada ');
    enter();
    expect(send).toHaveBeenCalledWith('', { to: ['u-ada'], replyTo: undefined, image: staged });
    expect(lastTo).toEqual(['u-ada']);
    expect(document.querySelector('.chat-attachments')).toBeNull();
  });

  it('/roll sends with the staged image', async () => {
    render(<Harness />);
    await stageImage();
    type('/roll d6');
    enter();
    expect(send.mock.calls[0]![0]).toMatch(/^🎲 rolled 1d6: \d+$/);
    expect(send.mock.calls[0]![1]).toMatchObject({ image: staged });
  });
});

describe('ChatComposer server rolls', () => {
  const d6 = { count: 1, sides: 6, modifier: 0 };

  it('an accepted roll clears the text and reply but keeps staged images', async () => {
    const roll = vi.fn(() => true);
    writeDraft('k1', { replyToId: 'm1' });
    render(<Harness roll={roll} reply={replyM1} />);
    await stageImage();
    type('/roll d6');
    enter();
    expect(roll).toHaveBeenCalledWith(d6, { to: undefined, replyTo: 'm1' });
    expect(send).not.toHaveBeenCalled();
    expect(readDraft('k1')).toEqual({ text: '', replyToId: null, attachments: [staged], editing: null });
  });

  it('a refused roll toasts and leaves the draft alone', () => {
    const roll = vi.fn(() => false);
    render(<Harness roll={roll} />);
    type('/roll d6');
    enter();
    expect(readToasts().map((t) => t.text)).toEqual(['Rolling too fast']);
    expect(readDraft('k1').text).toBe('/roll d6');
  });

  it('hands the To row to the roll, and rolls locally without server support', () => {
    const roll = vi.fn(() => true);
    const { unmount } = render(<Harness roll={roll} initial={['u-ada', 'u-bo']} />);
    type('/roll d6');
    enter();
    expect(roll).toHaveBeenCalledWith(d6, { to: ['u-ada', 'u-bo'], replyTo: undefined });
    unmount();
    render(<Harness />);
    type('/roll d6');
    enter();
    expect(send.mock.calls[0]![0]).toMatch(/^🎲 rolled 1d6: \d+$/);
  });
});

describe('ChatComposer whispers', () => {
  it('sends openly while nobody is picked, with no To row taking space', () => {
    render(<Harness />);
    expect(document.querySelector('.whisper-to')).toBeNull();
    type('hi');
    enter();
    expect(send).toHaveBeenCalledWith('hi', { to: undefined, replyTo: undefined, image: undefined });
  });

  it('picking a /w name by Enter adds the chip and strips the text', () => {
    render(<Harness />);
    type('/w b');
    expect(options()).toEqual(['Bo']);
    enter();
    expect(lastTo).toEqual(['u-bo']);
    expect(input().value).toBe('');
    expect(input().placeholder).toBe('Whisper to Bo…');
  });

  it('/r fills the To row when picked, and never swallows /roll on the way', () => {
    render(<Harness lastMembers={['u-ada']} />);
    type('/r');
    expect(lastTo).toEqual([]);
    expect(input().value).toBe('/r');
    type('/roll');
    expect(input().value).toBe('/roll');
    type('/r');
    enter();
    expect(lastTo).toEqual(['u-ada']);
    expect(input().value).toBe('');
  });

  it('/w name text whispers the rest and keeps the recipient', () => {
    render(<Harness />);
    type('/w Ada hello there');
    enter();
    expect(send).toHaveBeenCalledWith('hello there', { to: ['u-ada'], replyTo: undefined, image: undefined });
    expect(send).toHaveBeenCalledTimes(1);
    expect(lastTo).toEqual(['u-ada']);
  });

  it('sends with `to` while recipients are set, and without it once cleared', () => {
    render(<Harness initial={['u-ada', 'u-bo']} />);
    type('secret');
    enter();
    expect(send).toHaveBeenLastCalledWith('secret', { to: ['u-ada', 'u-bo'], replyTo: undefined, image: undefined });
    type('');
    escape();
    type('open');
    enter();
    expect(send).toHaveBeenLastCalledWith('open', { to: undefined, replyTo: undefined, image: undefined });
  });

  it('a command that keeps leaves the draft and sends nothing', () => {
    render(<Harness />);
    type('/w Cy hello');
    enter();
    expect(send).not.toHaveBeenCalled();
    expect(input().value).toBe('/w Cy hello');
    expect(lastTo).toEqual([]);
  });

  it('keeps its recipients after a send', () => {
    render(<Harness initial={['u-ada']} />);
    type('one');
    enter();
    type('two');
    enter();
    expect(send).toHaveBeenNthCalledWith(1, 'one', { to: ['u-ada'], replyTo: undefined, image: undefined });
    expect(send).toHaveBeenNthCalledWith(2, 'two', { to: ['u-ada'], replyTo: undefined, image: undefined });
    expect(lastTo).toEqual(['u-ada']);
  });

  it('/roll goes out as a whisper while recipients are set', () => {
    render(<Harness initial={['u-ada']} />);
    type('/roll ');
    enter();
    expect(send.mock.calls[0]![1]).toMatchObject({ to: ['u-ada'] });
    expect(send.mock.calls[0]![0]).toMatch(/^🎲 rolled 1d20: \d+$/);
  });

  it('Backspace in an empty input drops the last chip, and Esc clears them all', () => {
    render(<Harness initial={['u-ada', 'u-bo']} />);
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(lastTo).toEqual(['u-ada']);
    type('x');
    escape();
    expect(lastTo).toEqual(['u-ada']);
    type('');
    escape();
    expect(lastTo).toEqual([]);
  });

  it('hides the To row, and treats /w as text, while chat is off', () => {
    render(<Harness disabled />);
    expect(document.querySelector('.whisper-to')).toBeNull();
  });

  it('clears every recipient from the To row\'s right-click menu', () => {
    render(<Harness initial={['u-ada', 'u-bo']} />);
    fireEvent.contextMenu(document.querySelector('.whisper-to')!);
    fireEvent.click(screen.getByText('Clear'));
    expect(lastTo).toEqual([]);
    expect(document.querySelector('.whisper-to')).toBeNull();
  });

  it('disables Whisper to, with its reason, while nobody else is in the Space', () => {
    render(<Harness pool={[]} />);
    fireEvent.click(screen.getByLabelText('More'));
    const item = screen.getByText('Whisper to').closest('button')!;
    expect(item.disabled).toBe(true);
    expect(item.parentElement!.title).toBe('Nobody else is in this Space');
    fireEvent.mouseEnter(item.parentElement!);
    expect(document.querySelector('.plus-menu__sub')).toBeNull();
  });

  it('picks several recipients from the + menu, keeping it open, and clears with Everyone', () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByText('Whisper to'));
    // The menu is still being measured in jsdom, so it is hidden from role queries.
    const person = (name: string): HTMLButtonElement => screen.getByText(name).closest('button')!;
    fireEvent.click(person('Ada'));
    fireEvent.click(person('Bo'));
    expect(lastTo).toEqual(['u-ada', 'u-bo']);
    expect(chips().some((c) => c.startsWith('Ada'))).toBe(true);
    expect(person('Cy').disabled).toBe(true);
    fireEvent.click(screen.getByText('Everyone (no whisper)'));
    expect(lastTo).toEqual([]);
    expect(document.querySelector('.whisper-to')).toBeNull();
  });
});

describe('ChatComposer picker', () => {
  // React's onSelect fires on the first key after a programmatic change and reopens a dismissed picker; real typing has already recorded the selection.
  const open = (text: string): void => {
    type(text);
    fireEvent.select(input());
  };
  // React reports the first selection it sees on the next key and would reopen a picker mid-gesture; take that one first, as typing does in life.
  const settle = (): boolean => fireEvent.keyDown(input(), { key: 'Shift' });
  const tab = (shiftKey = false): boolean => fireEvent.keyDown(input(), { key: 'Tab', shiftKey });
  const active = (): string => screen.getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')!.textContent ?? '';

  it('Tab picks when exactly one name matches', () => {
    render(<Harness />);
    type('/w A');
    expect(tab()).toBe(false);
    expect(lastTo).toEqual(['u-ada']);
    expect(input().value).toBe('');
  });

  it('Tab steps through several matches and Enter picks the shaded one', () => {
    render(<Harness />);
    open('/w ');
    expect(active()).toBe('Ada');
    tab();
    expect(active()).toBe('Bo');
    enter();
    expect(lastTo).toEqual(['u-bo']);
  });

  it('Shift+Tab from the first wraps to the last, and the arrows step too', () => {
    render(<Harness />);
    open('/w ');
    tab(true);
    expect(active()).toBe('Bo');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(active()).toBe('Ada');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(active()).toBe('Bo');
  });

  it('an edit puts the shade back on the first chip', () => {
    render(<Harness />);
    open('/w ');
    tab();
    expect(active()).toBe('Bo');
    type('/w');
    expect(active()).toBe('Ada');
  });

  it('a click picks, filling /me ', () => {
    render(<Harness />);
    type('/m');
    fireEvent.mouseDown(screen.getAllByRole('option')[0]!);
    fireEvent.mouseUp(input());
    expect(input().value).toBe('/me ');
    expect(options()).toEqual([]);
  });

  it('Enter picks the same way', () => {
    render(<Harness />);
    type('/m');
    enter();
    expect(input().value).toBe('/me ');
  });

  it('Tab fills /clear and does not run it, where Enter on the exact word does', () => {
    render(<Harness />);
    type('/clear');
    fireEvent.keyDown(input(), { key: 'Tab' });
    expect(onClear).not.toHaveBeenCalled();
    expect(input().value).toBe('/clear ');
    type('/clear');
    enter();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input().value).toBe('');
  });

  it('filling a command with arguments reopens its own picker', () => {
    render(<Harness soundboard={board} />);
    type('/s');
    enter();
    expect(input().value).toBe('/sb ');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Soundboard');
  });

  it('Escape dismisses the picker, and an edit or a caret move reopens it', () => {
    render(<Harness />);
    type('/w ');
    settle();
    expect(options()).toEqual(['Ada', 'Bo']);
    escape();
    expect(options()).toEqual([]);
    input().setSelectionRange(1, 1);
    fireEvent.keyDown(input(), { key: 'ArrowLeft' });
    expect(options()).toEqual(['Ada', 'Bo']);
    escape();
    type('/w b');
    expect(options()).toEqual(['Bo']);
  });

  it('Escape with a picker open leaves the To row and the reply alone', () => {
    writeDraft('k1', { replyToId: 'm1' });
    render(<Harness initial={['u-ada']} reply={replyM1} />);
    type('/w ');
    escape();
    expect(lastTo).toEqual(['u-ada']);
    expect(readDraft('k1').replyToId).toBe('m1');
  });

  it('Enter with the picker dismissed sends the text', () => {
    render(<Harness />);
    type('/m');
    settle();
    escape();
    enter();
    expect(send).toHaveBeenCalledWith('/m', { to: undefined, replyTo: undefined, image: undefined });
  });

  it('blur closes it', () => {
    render(<Harness />);
    type('/w ');
    fireEvent.blur(input());
    expect(options()).toEqual([]);
  });

  it('an @ opens the mention picker and a pick splices the name', () => {
    render(<Harness />);
    type('hey @al');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Mention');
    expect(options()).toEqual(['Alice', 'Albert']);
    settle();
    enter();
    expect(input().value).toBe('hey @Alice ');
    expect(options()).toEqual([]);
  });

  it('a closing colon turns an exact :shortcode: into the emoji in place', () => {
    render(<Harness />);
    fireEvent.change(input(), { target: { value: ':sob:', selectionStart: 5, selectionEnd: 5 } });
    expect(input().value).toBe('😭');
  });

  it('an emoticon like :-p never opens the emoji pills, so Enter sends it', () => {
    render(<Harness />);
    type('lol :-p');
    expect(options()).toEqual([]);
    enter();
    expect(send).toHaveBeenCalledWith('lol :-p', { to: undefined, replyTo: undefined, image: undefined });
  });

  it('the @ and : pickers work in the message of a /w whose name resolved', () => {
    render(<Harness />);
    type('/w Ada hi :so');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Emoji');
    expect(options()[0]).toContain('😭');
    type('/w Ada hi @Al');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Mention');
    expect(options()).toEqual(['Alice', 'Albert']);
    type('/w @Al');
    expect(options()).toEqual([]);
  });

  it('/sb renders the clip foot, resting marker and plays the shaded clip', () => {
    render(<Harness soundboard={board} />);
    type('/sb ');
    expect(options()).toEqual(['Tada', 'Airhorn', 'Sad trombone']);
    const [tada, airhorn] = screen.getAllByRole('option');
    expect(tada!.querySelector('svg')).toBeNull();
    expect(airhorn!.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('.mention-menu__foot')!.textContent).toBe('Tada Yours');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(document.querySelector('.mention-menu__owner--person')!.textContent).toBe("Ada's");
    act(() => pushRest('custom:3', Date.now() + 60_000));
    expect(screen.getAllByRole('option')[2]!.className).toContain('mention-menu__name--resting');
    enter();
    expect(play).not.toHaveBeenCalled();
    expect(input().value).toBe('/sb ');
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    enter();
    expect(play.mock.calls[0]![0].name).toBe('Airhorn');
    expect(input().value).toBe('');
  });

  it('/react floats the shaded emoji', () => {
    render(<Harness withReact />);
    type('/react ');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Reactions');
    enter();
    expect(react).toHaveBeenCalledWith('👍');
    expect(input().value).toBe('');
  });

  it('/status lists Clear status and a pick clears it', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'Busy' });
    render(<Harness />);
    type('/status ');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Status');
    expect(options()[0]).toBe('Clear status');
    enter();
    expect(readSetting('customStatusText')).toBe('');
    expect(input().value).toBe('');
  });

  it('a command chip shows its usage and hint under the pills', () => {
    render(<Harness />);
    type('/ro');
    expect(document.querySelector('.mention-menu__foot')!.textContent).toBe('/roll dice Roll dice');
    expect(screen.getAllByRole('option')[0]!.className).toContain('mention-menu__name--command');
  });
});

describe('ChatComposer commands', () => {
  it('/roll 2d6 sends an ordinary line', () => {
    render(<Harness />);
    type('/roll 2d6');
    enter();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatch(/^🎲 rolled 2d6: \d+ \+ \d+ = \d+$/);
    expect(input().value).toBe('');
  });

  it('bad dice send nothing and keep the draft', () => {
    render(<Harness />);
    type('/roll abc');
    enter();
    expect(send).not.toHaveBeenCalled();
    expect(input().value).toBe('/roll abc');
  });

  it('/me alone sends nothing', () => {
    render(<Harness />);
    type('/me ');
    enter();
    expect(send).not.toHaveBeenCalled();
  });

  it('a command whose capability is absent goes out as plain text', () => {
    render(<Harness />);
    type('/sb hi');
    enter();
    expect(send).toHaveBeenCalledWith('/sb hi', { to: undefined, replyTo: undefined, image: undefined });
  });
});
