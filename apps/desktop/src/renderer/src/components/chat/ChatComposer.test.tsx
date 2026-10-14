// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readSetting, writeSettings } from '../../lib/settings';
import { clearDraft } from '../../lib/chatDrafts';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import type { ChatClip } from '../../lib/soundboardChatClips';
import type { RestListener } from '../../lib/soundboardTriggers';
import { ChatComposer, type ComposerSoundboard } from './ChatComposer';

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

const onSend = vi.fn();
const onWhisper = vi.fn();
const onClear = vi.fn();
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

function Harness({ initial = [], withReact = false, lastMembers = [], pool = candidates, disabled = false, roomOnly = false, draftKey = 'k1', soundboard, withWhisper = true }: { soundboard?: ComposerSoundboard; withReact?: boolean; withWhisper?: boolean; initial?: string[]; lastMembers?: string[]; pool?: WhisperCandidate[]; disabled?: boolean; roomOnly?: boolean; draftKey?: string }) {
  const [to, setTo] = useState(initial);
  lastTo = to;
  return (
    <ChatComposer
      onSend={onSend}
      disabled={disabled}
      imagesEnabled={false}
      attachRef={{ current: null }}
      memberNames={[]}
      replyToId={null}
      replyToName=""
      replyToText=""
      onCancelReply={vi.fn()}
      draftKey={draftKey}
      onClear={onClear}
      whisper={withWhisper ? { to, onToChange: setTo, candidates: pool, roomOnly, lastMembers, onSend: onWhisper } : undefined}
      soundboard={soundboard}
      react={withReact ? react : undefined}
    />
  );
}

const input = (): HTMLTextAreaElement => screen.getByRole('textbox') as HTMLTextAreaElement;
const type = (text: string): void => {
  fireEvent.change(input(), { target: { value: text } });
};
const enter = (): boolean => fireEvent.keyDown(input(), { key: 'Enter' });
const chips = (): string[] => Array.from(document.querySelectorAll('.whisper-to__name')).map((c) => c.textContent ?? '');

beforeEach(() => {
  writeSettings({ chatSpellCheck: false, status: 'online', customStatusEmoji: '', customStatusText: '', customStatusExpiresAt: null, rememberRecentStatuses: true, recentCustomStatuses: [], reactionsUseFavorites: false, quickReactions: ['👍', '❤️', '😂'] });
  react.mockClear();
  onSend.mockClear();
  onWhisper.mockClear();
  onClear.mockClear();
  play.mockClear();
});
afterEach(() => {
  cleanup();
  clearDraft('k1');
  clearDraft('k2');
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
    expect(onSend).toHaveBeenCalledWith('half typed', undefined, undefined);
    cleanup();
    render(<Harness />);
    expect(input().value).toBe('');
  });
});

describe('ChatComposer whispers', () => {
  it('sends openly while nobody is picked, with no To row taking space', () => {
    render(<Harness />);
    expect(document.querySelector('.whisper-to')).toBeNull();
    type('hi');
    enter();
    expect(onSend).toHaveBeenCalledWith('hi', undefined, undefined);
    expect(onWhisper).not.toHaveBeenCalled();
  });

  it('/w <query> offers reachable people, and picking one adds the chip and strips the text', () => {
    render(<Harness />);
    type('/w ');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ada', 'Bo']);
    type('/w b');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Bo']);
    enter();
    expect(lastTo).toEqual(['u-bo']);
    expect(input().value).toBe('');
    expect(input().placeholder).toBe('Whisper to Bo…');
  });

  it('/w opens the picker before a space is typed, and /wave stays text', () => {
    render(<Harness />);
    type('/w');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ada', 'Bo']);
    type('/wave');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('/w on a Room channel offers only the room, while the + menu still reaches the Space', () => {
    const pool = [...candidates, person('u-di', 'Di', { inRoom: false })];
    render(<Harness pool={pool} roomOnly />);
    type('/w');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Ada', 'Bo']);
    type('/w Di hello');
    enter();
    expect(onWhisper).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByText('Whisper to'));
    expect(screen.getByText('Di').closest('button')!.disabled).toBe(false);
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
    expect(onWhisper).toHaveBeenCalledWith(['u-ada'], 'hello there', undefined, undefined);
    expect(onSend).not.toHaveBeenCalled();
    expect(lastTo).toEqual(['u-ada']);
  });

  it('/w to someone unreachable or unknown keeps the text and does nothing', () => {
    render(<Harness />);
    type('/w Cy hello');
    enter();
    expect(onWhisper).not.toHaveBeenCalled();
    expect(input().value).toBe('/w Cy hello');
    expect(lastTo).toEqual([]);
  });

  it('/r answers the last thread, skipping people no longer in the Space', () => {
    render(<Harness lastMembers={['u-ada', 'u-gone']} />);
    type('/r thanks');
    enter();
    expect(lastTo).toEqual(['u-ada']);
    expect(onWhisper).toHaveBeenCalledWith(['u-ada'], 'thanks', undefined, undefined);
  });

  it('/r with nothing to answer does nothing', () => {
    render(<Harness />);
    type('/r thanks');
    enter();
    expect(onWhisper).not.toHaveBeenCalled();
    expect(input().value).toBe('/r thanks');
  });

  it('keeps its recipients after a send', () => {
    render(<Harness initial={['u-ada']} />);
    type('one');
    enter();
    type('two');
    enter();
    expect(onWhisper).toHaveBeenNthCalledWith(1, ['u-ada'], 'one', undefined, undefined);
    expect(onWhisper).toHaveBeenNthCalledWith(2, ['u-ada'], 'two', undefined, undefined);
    expect(lastTo).toEqual(['u-ada']);
  });

  it('Backspace in an empty input drops the last chip, and Esc clears them all', () => {
    render(<Harness initial={['u-ada', 'u-bo']} />);
    fireEvent.keyDown(input(), { key: 'Backspace' });
    expect(lastTo).toEqual(['u-ada']);
    type('x');
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(lastTo).toEqual(['u-ada']);
    type('');
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(lastTo).toEqual([]);
  });

  it('caps recipients at 7 across /w', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => person(`u-${i}`, `P${i}`));
    render(<Harness pool={crowd} initial={crowd.slice(0, 7).map((c) => c.userId)} />);
    type('/w P8');
    enter();
    expect(lastTo).toHaveLength(7);
    expect(lastTo).not.toContain('u-8');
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

describe('ChatComposer picker keys', () => {
  // React's onSelect fires on the first key after a programmatic change and re-ranks; real typing has already recorded the selection.
  const open = (text: string): void => {
    type(text);
    fireEvent.select(input());
  };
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
});

describe('ChatComposer slash commands', () => {
  const options = (): string[] => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('a bare / lists the commands', () => {
    render(<Harness />);
    type('/');
    const shown = options();
    expect(shown).toHaveLength(9);
    ['/w', '/r', '/me', '/roll', '/clear', '/away', '/dnd', '/online', '/status'].forEach((c, i) => expect(shown[i]!.startsWith(c)).toBe(true));
  });

  it('picking /me by click or Enter leaves the draft /me ', () => {
    render(<Harness />);
    type('/m');
    fireEvent.mouseDown(screen.getAllByRole('option')[0]!);
    expect(input().value).toBe('/me ');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    cleanup();
    clearDraft('k1');
    render(<Harness />);
    type('/m');
    enter();
    expect(input().value).toBe('/me ');
  });

  it('/clear + Enter clears and sends nothing', () => {
    render(<Harness />);
    type('/clear');
    enter();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toBe('');
  });

  it('/clear + Tab fills /clear and does not clear', () => {
    render(<Harness />);
    type('/clear');
    fireEvent.keyDown(input(), { key: 'Tab' });
    expect(onClear).not.toHaveBeenCalled();
    expect(input().value).toBe('/clear ');
  });

  it('/me alone sends nothing', () => {
    render(<Harness />);
    type('/me ');
    enter();
    expect(onSend).not.toHaveBeenCalled();
    expect(onWhisper).not.toHaveBeenCalled();
  });
});

describe('ChatComposer /roll', () => {
  it('/roll 2d6 sends an ordinary line', () => {
    render(<Harness />);
    type('/roll 2d6');
    enter();
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]![0]).toMatch(/^🎲 rolled 2d6: \d+ \+ \d+ = \d+$/);
    expect(input().value).toBe('');
  });

  it('a bare /roll rolls 1d20', () => {
    render(<Harness />);
    type('/roll ');
    enter();
    expect(onSend.mock.calls[0]![0]).toMatch(/^🎲 rolled 1d20: \d+$/);
  });

  it('bad dice send nothing and keep the draft', () => {
    render(<Harness />);
    type('/roll abc');
    enter();
    expect(onSend).not.toHaveBeenCalled();
    expect(onWhisper).not.toHaveBeenCalled();
    expect(input().value).toBe('/roll abc');
  });

  it('goes out as a whisper while recipients are set', () => {
    render(<Harness initial={['u-ada']} />);
    type('/roll ');
    enter();
    expect(onSend).not.toHaveBeenCalled();
    expect(onWhisper).toHaveBeenCalledTimes(1);
    expect(onWhisper.mock.calls[0]![0]).toEqual(['u-ada']);
    expect(onWhisper.mock.calls[0]![1]).toMatch(/^🎲 rolled 1d20: \d+$/);
  });
});

describe('ChatComposer /sb', () => {
  const names = (): string[] => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('lists the clips for /sb and narrows by name', () => {
    render(<Harness soundboard={board} />);
    type('/sb ');
    expect(names()).toEqual(['Tada', 'Airhorn', 'Sad trombone']);
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Soundboard');
    type('/sb tad');
    expect(names()).toEqual(['Tada']);
  });

  it('shows an icon only when the clip has one, and names the shaded clip owner', () => {
    render(<Harness soundboard={board} />);
    type('/sb ');
    const [tada, airhorn] = screen.getAllByRole('option');
    expect(tada!.querySelector('svg')).toBeNull();
    expect(airhorn!.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('.mention-menu__foot')!.textContent).toBe('Tada Yours');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(document.querySelector('.mention-menu__owner--person')!.textContent).toBe("Ada's");
  });

  it('Enter plays the shaded clip and clears the draft', () => {
    render(<Harness soundboard={board} />);
    type('/sb ');
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    enter();
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0]![0].name).toBe('Airhorn');
    expect(input().value).toBe('');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('Tab on a sole match plays it', () => {
    render(<Harness soundboard={board} />);
    type('/sb tad');
    fireEvent.keyDown(input(), { key: 'Tab' });
    expect(play.mock.calls[0]![0].name).toBe('Tada');
    expect(input().value).toBe('');
  });

  it('a resting clip does not play and keeps the draft and picker', () => {
    render(<Harness soundboard={board} />);
    type('/sb tad');
    act(() => pushRest('custom:1', Date.now() + 60_000));
    expect(screen.getAllByRole('option')[0]!.className).toContain('mention-menu__name--resting');
    enter();
    expect(play).not.toHaveBeenCalled();
    expect(input().value).toBe('/sb tad');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('a board-wide rest blocks every clip', () => {
    render(<Harness soundboard={board} />);
    type('/sb ');
    act(() => pushRest('board', Date.now() + 60_000));
    enter();
    expect(play).not.toHaveBeenCalled();
  });

  it('an unmatched /sb sends nothing and keeps the draft', () => {
    render(<Harness soundboard={board} />);
    type('/sb zzz');
    enter();
    expect(onSend).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
    expect(input().value).toBe('/sb zzz');
  });

  it('without the soundboard, /sb stays plain text and is not listed', () => {
    render(<Harness />);
    type('/sb');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    type('/sb hi');
    enter();
    expect(onSend).toHaveBeenCalledWith('/sb hi', undefined, undefined);
  });

  it('/ lists sb only with the soundboard', () => {
    render(<Harness soundboard={board} withWhisper={false} />);
    type('/');
    expect(names().map((n) => n.split(' ')[0])).toEqual(['/me', '/roll', '/clear', '/sb', '/away', '/dnd', '/online', '/status']);
  });
});

describe('ChatComposer /react', () => {
  const names = (): string[] => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('/react shows the quick reactions and Enter reacts with the first, clearing the draft', () => {
    render(<Harness withReact />);
    type('/react ');
    expect(names()).toEqual(['👍', '❤️', '😂']);
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Reactions');
    enter();
    expect(react).toHaveBeenCalledWith('👍');
    expect(input().value).toBe('');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a typed emoji is offered first', () => {
    render(<Harness withReact />);
    type('/react 🎉');
    expect(names()[0]).toBe('🎉');
    enter();
    expect(react).toHaveBeenCalledWith('🎉');
  });

  it('an unmatched query sends nothing and keeps the draft', () => {
    render(<Harness withReact />);
    type('/react qqqqzzzz');
    enter();
    expect(react).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toBe('/react qqqqzzzz');
  });

  it('without the react prop, /react stays plain text', () => {
    render(<Harness />);
    type('/react hi');
    enter();
    expect(onSend).toHaveBeenCalledWith('/react hi', undefined, undefined);
  });
});

describe('ChatComposer /away /dnd /online', () => {
  it('Enter on a partial runs the shaded command and sends nothing', () => {
    render(<Harness />);
    type('/dn');
    enter();
    expect(readSetting('status')).toBe('dnd');
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toBe('');
  });

  it('a click runs it too', () => {
    render(<Harness />);
    type('/onl');
    fireEvent.mouseDown(screen.getAllByRole('option')[0]!);
    expect(readSetting('status')).toBe('online');
    expect(input().value).toBe('');
  });

  it('Tab only fills the command', () => {
    render(<Harness />);
    type('/dn');
    fireEvent.keyDown(input(), { key: 'Tab' });
    expect(readSetting('status')).toBe('online');
    expect(input().value).toBe('/dnd ');
  });

  it('an exact /away + Enter sets away', () => {
    render(<Harness />);
    type('/away');
    enter();
    expect(readSetting('status')).toBe('away');
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toBe('');
  });

  it('/clear stays two-step from a partial', () => {
    render(<Harness />);
    type('/cle');
    enter();
    expect(onClear).not.toHaveBeenCalled();
    expect(input().value).toBe('/clear ');
  });
});

describe('ChatComposer /status', () => {
  const names = (): string[] => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('Enter sets the typed emoji and text and sends nothing', () => {
    render(<Harness />);
    type('/status 🎮 In a match');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    enter();
    expect(readSetting('customStatusEmoji')).toBe('🎮');
    expect(readSetting('customStatusText')).toBe('In a match');
    expect(onSend).not.toHaveBeenCalled();
    expect(input().value).toBe('');
  });

  it('picking /status from the list fills /status ', () => {
    render(<Harness />);
    type('/stat');
    enter();
    expect(input().value).toBe('/status ');
  });

  it('shades Clear status first while a status is set, and Enter clears it', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'Busy' });
    render(<Harness />);
    type('/status ');
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Status');
    expect(names()[0]).toBe('Clear status');
    enter();
    expect(readSetting('customStatusEmoji')).toBe('');
    expect(readSetting('customStatusText')).toBe('');
    expect(input().value).toBe('');
  });

  it('lists the recents and picking one applies it', () => {
    writeSettings({ recentCustomStatuses: [{ emoji: '🎮', text: 'Ranked' }, { emoji: '', text: 'brb' }] });
    render(<Harness />);
    type('/status ');
    expect(names()).toEqual(['🎮 Ranked', 'brb']);
    fireEvent.mouseDown(screen.getAllByRole('option')[1]!);
    expect(readSetting('customStatusText')).toBe('brb');
    expect(input().value).toBe('');
  });

  it('shows no picker with nothing to list or once text follows', () => {
    render(<Harness />);
    type('/status ');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    writeSettings({ recentCustomStatuses: [{ emoji: '🎮', text: 'Ranked' }] });
    type('/status x');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });
});
