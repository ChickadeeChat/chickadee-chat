// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { commandPicker, meAction, submitCommand, type CommandContext, type Picker, type PickVia } from './chatCommands';
import { readSetting, writeSettings } from './settings';
import type { ChatClip } from './soundboardChatClips';

const person = (userId: string, name: string, over: Partial<WhisperCandidate> = {}): WhisperCandidate => ({
  userId,
  name,
  color: `#${name.length}00000`,
  inRoom: true,
  reachable: true,
  ...over,
});
const candidates = [
  person('u-ada', 'Ada'),
  person('u-bo', 'Bo'),
  person('u-cy', 'Cy', { inRoom: false, reachable: false, unreachableReason: 'Offline' }),
  person('u-di', 'Di', { inRoom: false }),
];

const clip = (id: string, name: string, over: Partial<ChatClip> = {}): ChatClip => ({
  ref: `custom:${id}`,
  source: 'custom',
  clipId: id,
  name,
  owner: 'Yours',
  ...over,
});
const clips = [clip('1', 'Tada'), clip('2', 'Airhorn', { icon: 'bell' }), clip('3', 'Sad trombone', { owner: "Ada's", ownerColor: '#33aaff' })];

const setTo = vi.fn();
const clearLog = vi.fn();
const play = vi.fn();
const react = vi.fn();
const resting = new Set<string>();

type Caps = { whisper?: Partial<NonNullable<CommandContext['whisper']>> | false; soundboard?: boolean; react?: boolean; images?: boolean };
function ctxOf({ whisper = {}, soundboard = true, react: withReact = true, images = false }: Caps = {}): CommandContext {
  return {
    images,
    clearLog,
    whisper: whisper === false ? undefined : { to: [], candidates, roomOnly: false, lastMembers: [], setTo, ...whisper },
    soundboard: soundboard ? { clips: () => clips, play, isResting: (ref) => resting.has(ref) } : undefined,
    react: withReact ? react : undefined,
  };
}
const none: Caps = { whisper: false, soundboard: false, react: false };

const keys = (text: string, ctx = ctxOf()): string[] | null => commandPicker(text, ctx)?.chips.map((c) => c.key) ?? null;
const labels = (text: string, ctx = ctxOf()): string[] | null => commandPicker(text, ctx)?.chips.map((c) => c.label) ?? null;
const pickAt = (picker: Picker | null, i: number, via: PickVia = 'click') => picker!.chips[i]!.pick(via);
const DONE = { draft: '' };

beforeEach(() => {
  writeSettings({
    status: 'online',
    customStatusEmoji: '',
    customStatusText: '',
    customStatusExpiresAt: null,
    sharedEmojis: 'off',
    quickReactions: ['👍', '❤️', '😂'],
  });
  resting.clear();
  for (const spy of [setTo, clearLog, play, react]) spy.mockClear();
});

describe('the command list', () => {
  it('lists every command for a bare slash, minus the capabilities that are absent', () => {
    expect(keys('/')).toEqual(['w', 'r', 'me', 'roll', 'clear', 'sb', 'react', 'away', 'dnd', 'invisible', 'online', 'status']);
    expect(keys('/', ctxOf(none))).toEqual(['me', 'roll', 'clear', 'away', 'dnd', 'invisible', 'online', 'status']);
    expect(labels('/m')).toEqual(['/me']);
  });

  it('lists sb only with a soundboard and react only with react', () => {
    expect(keys('/', ctxOf({ ...none, whisper: {} }))).toEqual(['w', 'r', 'me', 'roll', 'clear', 'away', 'dnd', 'invisible', 'online', 'status']);
    expect(keys('/s', ctxOf({ ...none, soundboard: true }))).toEqual(['sb', 'status']);
    expect(keys('/sb', ctxOf(none))).toBeNull();
    expect(keys('/re', ctxOf({ ...none, react: true }))).toEqual(['react']);
    expect(keys('/re', ctxOf(none))).toBeNull();
    expect(keys('/d', ctxOf(none))).toEqual(['dnd']);
    expect(keys('/o', ctxOf(none))).toEqual(['online']);
    expect(keys('/i', ctxOf(none))).toEqual(['invisible']);
  });

  it('prefix-matches the partial name, case-insensitively', () => {
    expect(keys('/cl')).toEqual(['clear']);
    expect(keys('/RO', ctxOf(none))).toEqual(['roll']);
    expect(keys('/r')).toEqual(['r', 'roll', 'react']);
  });

  it('is null for anything else', () => {
    expect(keys('/x')).toBeNull();
    expect(keys('hi /')).toBeNull();
    expect(keys('/me waves')).toBeNull();
    expect(keys('/wave')).toBeNull();
    expect(keys('plain')).toBeNull();
  });

  it('is a plain Commands picker whose foot is the usage and hint', () => {
    const picker = commandPicker('/w', ctxOf())!;
    expect(picker.label).toBe('Whisper to');
    const commands = commandPicker('/ro', ctxOf())!;
    expect(commands.label).toBe('Commands');
    expect(commands.people).toBeFalsy();
    expect(commands.chips[0]!.foot).toEqual({ title: '/roll dice', note: 'Roll dice' });
    expect(commandPicker('/cl', ctxOf())!.chips[0]!.foot).toEqual({ title: '/clear', note: 'Clear this chat on this device' });
  });
});

describe('command picks', () => {
  it('Enter, click or Tab on a partial fills /name', () => {
    for (const via of ['click', 'enter', 'tab'] as const) expect(pickAt(commandPicker('/m', ctxOf()), 0, via)).toEqual({ draft: '/me ' });
    expect(pickAt(commandPicker('/cle', ctxOf()), 0, 'enter')).toEqual({ draft: '/clear ' });
    expect(clearLog).not.toHaveBeenCalled();
  });

  it('Enter on a fully typed no-arg command runs it, and a click or Tab only fills', () => {
    expect(pickAt(commandPicker('/clear', ctxOf()), 0, 'enter')).toEqual(DONE);
    expect(clearLog).toHaveBeenCalledTimes(1);
    expect(pickAt(commandPicker('/clear', ctxOf()), 0, 'click')).toEqual({ draft: '/clear ' });
    expect(pickAt(commandPicker('/clear', ctxOf()), 0, 'tab')).toEqual({ draft: '/clear ' });
    expect(clearLog).toHaveBeenCalledTimes(1);
  });

  it('Enter on a fully typed command that takes arguments fills it', () => {
    expect(pickAt(commandPicker('/me', ctxOf()), 0, 'enter')).toEqual({ draft: '/me ' });
  });

  it('/away /dnd /online run on Enter and click and only fill on Tab', () => {
    expect(pickAt(commandPicker('/dn', ctxOf()), 0, 'enter')).toEqual(DONE);
    expect(readSetting('status')).toBe('dnd');
    expect(pickAt(commandPicker('/onl', ctxOf()), 0, 'click')).toEqual(DONE);
    expect(readSetting('status')).toBe('online');
    expect(pickAt(commandPicker('/aw', ctxOf()), 0, 'tab')).toEqual({ draft: '/away ' });
    expect(readSetting('status')).toBe('online');
  });

  it('/r answers at once when there is a last whisper, with any via', () => {
    for (const via of ['click', 'enter', 'tab'] as const) {
      setTo.mockClear();
      expect(pickAt(commandPicker('/r', ctxOf({ whisper: { lastMembers: ['u-ada'] } })), 0, via)).toEqual(DONE);
      expect(setTo).toHaveBeenCalledWith(['u-ada']);
    }
  });

  it('/r with nothing to answer fills, and Enter on the exact word keeps', () => {
    expect(pickAt(commandPicker('/r', ctxOf()), 0, 'click')).toEqual({ draft: '/r ' });
    expect(pickAt(commandPicker('/r', ctxOf()), 0, 'enter')).toBe('keep');
    expect(setTo).not.toHaveBeenCalled();
  });
});

describe('/w', () => {
  it('lists reachable people ranked by the text after /w, colored by candidate', () => {
    const picker = commandPicker('/w ', ctxOf())!;
    expect(picker.people).toBe(true);
    expect(picker.chips.map((c) => c.label)).toEqual(['Ada', 'Bo', 'Di']);
    expect(picker.chips.map((c) => c.color)).toEqual(candidates.filter((c) => c.reachable).map((c) => c.color));
    expect(labels('/w')).toEqual(['Ada', 'Bo', 'Di']);
    expect(labels('/w b')).toEqual(['Bo']);
    expect(keys('/w zzz')).toEqual([]);
    expect(keys('/w @x')).toEqual([]);
  });

  it('gives way once a name resolves and nothing is left to list, but keeps an empty picker otherwise', () => {
    expect(commandPicker('/w Ada hi', ctxOf())).toBeNull();
    expect(commandPicker('/w Ada', ctxOf())).not.toBeNull();
    const partial = commandPicker('/w @Al', ctxOf())!;
    expect(partial.label).toBe('Whisper to');
    expect(partial.chips).toEqual([]);
  });

  it('offers only the room when roomOnly', () => {
    expect(labels('/w', ctxOf({ whisper: { roomOnly: true } }))).toEqual(['Ada', 'Bo']);
  });

  it('is plain text without a whisper capability, and /wave is not /w', () => {
    expect(keys('/w ', ctxOf({ whisper: false }))).toBeNull();
    expect(keys('/wave')).toBeNull();
  });

  it('picking adds the recipient and clears the draft', () => {
    expect(pickAt(commandPicker('/w b', ctxOf({ whisper: { to: ['u-ada'] } })), 0)).toEqual(DONE);
    expect(setTo).toHaveBeenCalledWith(['u-ada', 'u-bo']);
  });

  it('picking dedupes, and caps at 7', () => {
    pickAt(commandPicker('/w ada', ctxOf({ whisper: { to: ['u-ada'] } })), 0);
    expect(setTo).toHaveBeenLastCalledWith(['u-ada']);
    const crowd = Array.from({ length: 9 }, (_, i) => person(`u-${i}`, `P${i}`));
    pickAt(commandPicker('/w P8', ctxOf({ whisper: { candidates: crowd, to: crowd.slice(0, 7).map((c) => c.userId) } })), 0);
    expect(setTo.mock.lastCall![0]).toHaveLength(7);
    expect(setTo.mock.lastCall![0]).not.toContain('u-8');
  });

  it('submit: /w name rest whispers the rest and adds the recipient', () => {
    expect(submitCommand('/w Ada hello there', ctxOf())).toEqual({ send: 'hello there', to: ['u-ada'] });
    expect(setTo).toHaveBeenCalledWith(['u-ada']);
  });

  it('submit: a bare /w name sets the recipient and clears, or sends the images', () => {
    expect(submitCommand('/w Ada', ctxOf())).toEqual(DONE);
    expect(setTo).toHaveBeenCalledWith(['u-ada']);
    expect(submitCommand('/w Ada', ctxOf({ images: true }))).toEqual({ send: '', to: ['u-ada'] });
  });

  it('submit: unreachable, out-of-room, unknown or missing names keep', () => {
    expect(submitCommand('/w Cy hello', ctxOf())).toBe('keep');
    expect(submitCommand('/w Di hello', ctxOf({ whisper: { roomOnly: true } }))).toBe('keep');
    expect(submitCommand('/w Zed hello', ctxOf())).toBe('keep');
    expect(submitCommand('/w', ctxOf())).toBe('keep');
    expect(setTo).not.toHaveBeenCalled();
  });

  it('submit: keeps the sticky recipients and adds to them', () => {
    expect(submitCommand('/w Bo hi', ctxOf({ whisper: { to: ['u-ada'] } }))).toEqual({ send: 'hi', to: ['u-ada', 'u-bo'] });
  });

  it('submit: is plain text without the capability', () => {
    expect(submitCommand('/w Ada hi', ctxOf({ whisper: false }))).toBeNull();
  });
});

describe('/r submit', () => {
  const last = { whisper: { lastMembers: ['u-ada', 'u-gone', 'u-bo'] } };

  it('answers the last thread, skipping ids not in candidates', () => {
    expect(submitCommand('/r thanks', ctxOf(last))).toEqual({ send: 'thanks', to: ['u-ada', 'u-bo'] });
    expect(setTo).toHaveBeenCalledWith(['u-ada', 'u-bo']);
  });

  it('caps the thread at 7', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => person(`u-${i}`, `P${i}`));
    submitCommand('/r hi', ctxOf({ whisper: { candidates: crowd, lastMembers: crowd.map((c) => c.userId) } }));
    expect(setTo.mock.lastCall![0]).toHaveLength(7);
  });

  it('a bare /r fills the To row and clears, or sends the images', () => {
    expect(submitCommand('/r', ctxOf(last))).toEqual(DONE);
    expect(submitCommand('/r', ctxOf({ ...last, images: true }))).toEqual({ send: '', to: ['u-ada', 'u-bo'] });
  });

  it('with nothing to answer keeps and sets nothing', () => {
    expect(submitCommand('/r thanks', ctxOf())).toBe('keep');
    expect(submitCommand('/r thanks', ctxOf({ whisper: { lastMembers: ['u-gone'] } }))).toBe('keep');
    expect(setTo).not.toHaveBeenCalled();
  });

  it('/roll and /react are not /r', () => {
    expect(submitCommand('/roll 2d6', ctxOf(last))).toMatchObject({ send: expect.stringMatching(/^🎲/) });
    expect(submitCommand('/react qqqqzzzz', ctxOf(last))).toBe('keep');
    expect(setTo).not.toHaveBeenCalled();
  });
});

describe('/clear', () => {
  it('is two-step: a partial fills, the exact word runs on submit', () => {
    expect(submitCommand('/clear', ctxOf())).toEqual(DONE);
    expect(clearLog).toHaveBeenCalledTimes(1);
    expect(submitCommand('/CLEAR', ctxOf())).toEqual(DONE);
    expect(submitCommand('/clear now', ctxOf())).toBeNull();
    expect(clearLog).toHaveBeenCalledTimes(2);
  });

  it('runs with images staged and leaves them', () => {
    expect(submitCommand('/clear', ctxOf({ images: true }))).toEqual(DONE);
    expect(clearLog).toHaveBeenCalledTimes(1);
  });
});

describe('/sb', () => {
  it('lists the clips ranked by the text after /sb, with their icon and owner foot', () => {
    const picker = commandPicker('/sb ', ctxOf())!;
    expect(picker.label).toBe('Soundboard');
    expect(picker.people).toBeFalsy();
    expect(picker.chips.map((c) => [c.key, c.label, c.icon])).toEqual([
      ['custom:1', 'Tada', undefined],
      ['custom:2', 'Airhorn', 'bell'],
      ['custom:3', 'Sad trombone', undefined],
    ]);
    expect(picker.chips[0]!.foot).toEqual({ title: 'Tada', note: 'Yours', owner: { color: undefined } });
    expect(picker.chips[2]!.foot).toEqual({ title: 'Sad trombone', note: "Ada's", owner: { color: '#33aaff' } });
    expect(labels('/sb tad')).toEqual(['Tada']);
    expect(labels('/sb')).toEqual(['Tada', 'Airhorn', 'Sad trombone']);
  });

  it('picking plays the clip and clears the draft', () => {
    expect(pickAt(commandPicker('/sb ', ctxOf()), 1)).toEqual(DONE);
    expect(play).toHaveBeenCalledWith(clips[1]);
  });

  it('a resting clip is marked and keeps instead of playing', () => {
    resting.add('custom:1');
    const picker = commandPicker('/sb tad', ctxOf());
    expect(picker!.chips[0]!.resting).toBe(true);
    expect(pickAt(picker, 0)).toBe('keep');
    expect(play).not.toHaveBeenCalled();
    expect(commandPicker('/sb ', ctxOf())!.chips.map((c) => c.resting)).toEqual([true, false, false]);
  });

  it('an unmatched /sb keeps, and without the soundboard it is plain text', () => {
    expect(submitCommand('/sb zzz', ctxOf())).toBe('keep');
    expect(submitCommand('/sb', ctxOf())).toBe('keep');
    expect(keys('/sb zzz')).toEqual([]);
    expect(submitCommand('/sb hi', ctxOf({ soundboard: false }))).toBeNull();
    expect(keys('/sb', ctxOf({ soundboard: false }))).toBeNull();
  });
});

describe('/react', () => {
  it('shows the quick reactions for an empty query', () => {
    const picker = commandPicker('/react ', ctxOf())!;
    expect(picker.label).toBe('Reactions');
    expect(picker.chips.map((c) => c.label)).toEqual(['👍', '❤️', '😂']);
  });

  it('lists what reactionChoices offers for the text after the name', () => {
    expect(labels('/react 🎉')![0]).toBe('🎉');
  });

  it('picking reacts and clears the draft', () => {
    expect(pickAt(commandPicker('/react ', ctxOf()), 1)).toEqual(DONE);
    expect(react).toHaveBeenCalledWith('❤️');
  });

  it('an unmatched query keeps on submit, and without the capability it is plain text', () => {
    expect(keys('/react qqqqzzzz')).toEqual([]);
    expect(submitCommand('/react qqqqzzzz', ctxOf())).toBe('keep');
    expect(submitCommand('/react hi', ctxOf({ react: false }))).toBeNull();
    expect(keys('/react ', ctxOf({ react: false }))).toBeNull();
  });
});

describe('/status', () => {
  it('lists nothing until there is something to list', () => {
    expect(keys('/status ')).toEqual([]);
    expect(keys('/status x')).toBeNull();
  });

  it('lists Clear status while one is set', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'Busy' });
    const picker = commandPicker('/status ', ctxOf())!;
    expect(picker.label).toBe('Status');
    expect(picker.chips.map((c) => c.label)).toEqual(['Clear status']);
    expect(picker.chips.map((c) => c.key)).toEqual(['clear']);
  });

  it('picking Clear status clears it and the draft', () => {
    writeSettings({ customStatusEmoji: '🎮', customStatusText: 'Busy' });
    const picker = commandPicker('/status ', ctxOf());
    expect(pickAt(picker, 0)).toEqual(DONE);
    expect(readSetting('customStatusText')).toBe('');
    expect(readSetting('customStatusEmoji')).toBe('');
  });

  it('submit sets the emoji and text, empty clears', () => {
    expect(submitCommand('/status 🎮 In a match', ctxOf())).toEqual(DONE);
    expect(readSetting('customStatusEmoji')).toBe('🎮');
    expect(readSetting('customStatusText')).toBe('In a match');
    expect(submitCommand('/status', ctxOf())).toEqual(DONE);
    expect(readSetting('customStatusText')).toBe('');
  });

  it('submit sets a status that never expires, dropping a countdown the editor armed', () => {
    writeSettings({ customStatusText: 'In a meeting', customStatusExpiresAt: Date.now() + 30 * 60_000 });
    expect(submitCommand('/status Gaming', ctxOf())).toEqual(DONE);
    expect(readSetting('customStatusText')).toBe('Gaming');
    expect(readSetting('customStatusExpiresAt')).toBeNull();
  });

  it('/away /dnd /online submit sets the status and clears', () => {
    expect(submitCommand('/away', ctxOf())).toEqual(DONE);
    expect(readSetting('status')).toBe('away');
    expect(submitCommand('/DND', ctxOf())).toEqual(DONE);
    expect(readSetting('status')).toBe('dnd');
    expect(submitCommand('/away now', ctxOf())).toBeNull();
  });
});

describe('/roll', () => {
  it('sends an ordinary rolled line', () => {
    expect(submitCommand('/roll 2d6', ctxOf())).toEqual({ send: expect.stringMatching(/^🎲 rolled 2d6: \d+ \+ \d+ = \d+$/) });
    expect(submitCommand('/roll', ctxOf())).toEqual({ send: expect.stringMatching(/^🎲 rolled 1d20: \d+$/) });
  });

  it('toasts for bad dice', () => {
    expect(submitCommand('/roll abc', ctxOf())).toEqual({ toast: 'Roll like 2d6, d20, 100 or 1d20+5' });
  });

  it('asks the server when it can roll, and still toasts for bad dice', () => {
    const ctx = { ...ctxOf(), serverRolls: true };
    expect(submitCommand('/roll 2d6', ctx)).toEqual({ roll: { count: 2, sides: 6, modifier: 0 } });
    expect(submitCommand('/roll', ctx)).toEqual({ roll: { count: 1, sides: 20, modifier: 0 } });
    expect(submitCommand('/roll abc', ctx)).toEqual({ toast: 'Roll like 2d6, d20, 100 or 1d20+5' });
  });

  it('rolls with images staged', () => {
    expect(submitCommand('/roll d6', ctxOf({ images: true }))).toEqual({ send: expect.stringMatching(/^🎲 rolled 1d6: \d+$/) });
  });
});

describe('/me', () => {
  it('a bare /me sends nothing, or just the images', () => {
    expect(submitCommand('/me', ctxOf())).toBe('keep');
    expect(submitCommand('/me', ctxOf({ images: true }))).toEqual({ send: '' });
  });

  it('/me text goes out as typed', () => {
    expect(submitCommand('/me waves', ctxOf())).toBeNull();
  });
});

describe('commands while images are staged', () => {
  it('/status runs and clears only the text', () => {
    expect(submitCommand('/status brb', ctxOf({ images: true }))).toEqual(DONE);
    expect(readSetting('customStatusText')).toBe('brb');
  });

  it('/w Ada sends the images to Ada', () => {
    expect(submitCommand('/w Ada', ctxOf({ images: true }))).toEqual({ send: '', to: ['u-ada'] });
  });

  it('plain text is not a command', () => {
    expect(submitCommand('hello', ctxOf({ images: true }))).toBeNull();
  });
});

describe('meAction', () => {
  it('returns the action text', () => {
    expect(meAction('/me waves')).toBe('waves');
    expect(meAction('/ME  a b')).toBe('a b');
  });

  it('is null for a bare, longer or embedded command', () => {
    expect(meAction('/me')).toBeNull();
    expect(meAction('/mew')).toBeNull();
    expect(meAction('x /me y')).toBeNull();
  });
});
