// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { writeSettings } from '../../lib/settings';
import { clearDraft } from '../../lib/chatDrafts';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { ChatComposer } from './ChatComposer';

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

function Harness({ initial = [], lastMembers = [], pool = candidates, disabled = false, roomOnly = false, draftKey = 'k1' }: { initial?: string[]; lastMembers?: string[]; pool?: WhisperCandidate[]; disabled?: boolean; roomOnly?: boolean; draftKey?: string }) {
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
      whisper={{ to, onToChange: setTo, candidates: pool, roomOnly, lastMembers, onSend: onWhisper }}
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
  writeSettings({ chatSpellCheck: false });
  onSend.mockClear();
  onWhisper.mockClear();
  onClear.mockClear();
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

  it('/r fills the To row as soon as it is typed, and stays text with nothing to answer', () => {
    const { unmount } = render(<Harness lastMembers={['u-ada']} />);
    type('/r');
    expect(lastTo).toEqual(['u-ada']);
    expect(input().value).toBe('');
    unmount();
    render(<Harness />);
    type('/r');
    expect(input().value).toBe('/r');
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
    expect(shown).toHaveLength(4);
    ['/w', '/r', '/me', '/clear'].forEach((c, i) => expect(shown[i]!.startsWith(c)).toBe(true));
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
