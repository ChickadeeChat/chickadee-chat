import { DEFAULT_QUICK_REACTIONS, MAX_WHISPER_RECIPIENTS, type CustomStatus, type PresenceStatus, type SoundboardIconName } from '@chickadee/shared';
import { applyCustomStatus } from '../hooks/useCustomStatus';
import type { WhisperCandidate } from '../hooks/useWhisperCandidates';
import { rankByName } from './chatMentions';
import { formatStatusLine, leadingEmoji, parseStatusCommand, resolveRecentStatuses } from './customStatus';
import { formatRoll, parseDice, rollDice } from './dice';
import { searchEmojis } from './emojiData';
import { readSetting, writeSetting } from './settings';
import type { ChatClip } from './soundboardChatClips';
import { parseWhisperCommand, resolveWhisperName } from './whisper';

export type PickVia = 'click' | 'enter' | 'tab';

/** What the composer does with a pick or a submit. `send` goes to `to` when given, else the sticky To row, else the channel. */
export type ComposerResult =
  | 'keep'
  | { toast: string }
  | { draft: string; caret?: number }
  | { send: string; to?: string[] };

/** What the composer offers the commands; an absent capability means its commands are unavailable here. */
export interface CommandContext {
  images: boolean;
  clearLog: () => void;
  whisper?: {
    to: string[];
    candidates: WhisperCandidate[];
    roomOnly: boolean;
    lastMembers: string[];
    setTo: (ids: string[]) => void;
  };
  soundboard?: {
    clips: () => ChatClip[];
    play: (clip: ChatClip) => void;
    isResting: (ref: string) => boolean;
  };
  react?: (emoji: string) => void;
}

export interface PickerChip {
  key: string;
  label: string;
  icon?: SoundboardIconName;
  color?: string;
  resting?: boolean;
  /** The line under the pills for the shaded chip; `owner` styles `note` as a person's name. */
  foot?: { title: string; note: string; owner?: { color?: string } };
  pick: (via: PickVia) => ComposerResult;
}

export interface Picker {
  /** The listbox's aria-label. */
  label: string;
  /** Chips are people: tinted by `color` instead of the plain command pill. */
  people?: boolean;
  chips: PickerChip[];
}

interface ChatCommand {
  name: string;
  args?: string;
  hint: string;
  available?: (ctx: CommandContext) => boolean;
  /** Enter or a click on its pill sets this status; Tab still only fills. */
  status?: PresenceStatus;
}

const COMMANDS: readonly ChatCommand[] = [
  { name: 'w', args: 'name', hint: 'Whisper someone', available: (c) => !!c.whisper },
  { name: 'r', hint: 'Answer the last whisper', available: (c) => !!c.whisper },
  { name: 'me', args: 'action', hint: 'Post as an action' },
  { name: 'roll', args: 'dice', hint: 'Roll dice' },
  { name: 'clear', hint: 'Clear this chat on this device' },
  { name: 'sb', args: 'clip', hint: 'Play a soundboard clip', available: (c) => !!c.soundboard },
  { name: 'react', args: 'emoji', hint: 'Float a reaction', available: (c) => !!c.react },
  { name: 'away', hint: 'Set yourself Away', status: 'away' },
  { name: 'dnd', hint: 'Do Not Disturb', status: 'dnd' },
  { name: 'online', hint: 'Set yourself Online', status: 'online' },
  { name: 'status', args: 'text', hint: 'Set your custom status' },
];

// Each takes the text after the name as group 1 (undefined when there is none).
const ROLL = /^\/roll(?:\s+([\s\S]*))?$/i;
const SB = /^\/sb(?:\s+([\s\S]*))?$/i;
const REACT = /^\/react(?:\s+([\s\S]*))?$/i;
const STATUS = /^\/status(?:\s+([\s\S]*))?$/i;
const CLEAR = /^\/clear$/i;
const ME = /^\/me$/i;
const PARTIAL = /^\/(\S*)$/;

const DONE: ComposerResult = { draft: '' };

/** The action of a `/me <text>` line, or null. */
export function meAction(text: string): string | null {
  return /^\/me\s+(\S[\s\S]*)$/i.exec(text)?.[1] ?? null;
}

const addRecipient = (w: NonNullable<CommandContext['whisper']>, userId: string): string[] =>
  w.to.includes(userId) || w.to.length >= MAX_WHISPER_RECIPIENTS ? w.to : [...w.to, userId];

const slashPool = (w: NonNullable<CommandContext['whisper']>): WhisperCandidate[] =>
  w.candidates.filter((c) => c.reachable && (!w.roomOnly || c.inRoom));

const replyMembers = (w: NonNullable<CommandContext['whisper']>): string[] =>
  w.lastMembers.filter((id) => w.candidates.some((c) => c.userId === id)).slice(0, MAX_WHISPER_RECIPIENTS);

/** The emoji `/react` offers for a query: the quick list while empty, else a typed emoji first, then the search hits. */
function reactionCandidates(query: string): string[] {
  if (!query) {
    const list = readSetting('reactionsUseFavorites') ? readSetting('customEmojis') : readSetting('quickReactions');
    return [...new Set(list.length > 0 ? list : DEFAULT_QUICK_REACTIONS)];
  }
  const typed = leadingEmoji(query)?.emoji;
  return [...new Set([...(typed ? [typed] : []), ...searchEmojis(query)])];
}

function commandChip(c: ChatCommand, text: string, ctx: CommandContext): PickerChip {
  return {
    key: c.name,
    label: `/${c.name}`,
    foot: { title: `/${c.name}${c.args ? ` ${c.args}` : ''}`, note: c.hint },
    pick: (via) => {
      if (c.name === 'r') {
        const members = replyMembers(ctx.whisper!);
        if (members.length > 0) {
          ctx.whisper!.setTo(members);
          return DONE;
        }
      }
      if (c.status && via !== 'tab') {
        writeSetting('status', c.status);
        return DONE;
      }
      // Enter on a fully typed command that takes no arguments runs it; Tab and clicks only fill.
      if (via === 'enter' && !c.args && text.toLowerCase() === `/${c.name}`) return submitCommand(text, ctx) ?? 'keep';
      return { draft: `/${c.name} ` };
    },
  };
}

/** The picker a draft opens (`/w`, `/sb`, `/react`, a bare `/status `, or `/` + a partial command), or null when it is none of these. A command draft with nothing to list keeps its empty picker, so no `@` picker opens under it. */
export function commandPicker(text: string, ctx: CommandContext): Picker | null {
  const { whisper, soundboard, react } = ctx;

  const wc = whisper && parseWhisperCommand(text);
  if (whisper && wc?.kind === 'w') {
    const chips = rankByName(slashPool(whisper), wc.rest, (c) => c.name).map(
      (c): PickerChip => ({
        key: c.userId,
        label: c.name,
        color: c.color,
        pick: () => {
          whisper.setTo(addRecipient(whisper, c.userId));
          return DONE;
        },
      }),
    );
    return { label: 'Whisper to', people: true, chips };
  }

  const sb = soundboard && SB.exec(text);
  if (soundboard && sb) {
    const chips = rankByName(soundboard.clips(), sb[1] ?? '', (c) => c.name).map(
      (c): PickerChip => {
        const resting = soundboard.isResting(c.ref);
        return {
          key: c.ref,
          label: c.name,
          icon: c.icon,
          resting,
          foot: { title: c.name, note: c.owner, owner: { color: c.ownerColor } },
          pick: () => {
            if (resting) return 'keep';
            soundboard.play(c);
            return DONE;
          },
        };
      },
    );
    return { label: 'Soundboard', chips };
  }

  const rc = react && REACT.exec(text);
  if (react && rc) {
    const chips = reactionCandidates((rc[1] ?? '').trim()).map(
      (emoji): PickerChip => ({
        key: emoji,
        label: emoji,
        pick: () => {
          react(emoji);
          return DONE;
        },
      }),
    );
    return { label: 'Reactions', chips };
  }

  if (STATUS.exec(text)?.[1] === '') {
    const entries: { key: string; status: CustomStatus | null }[] = [];
    if (readSetting('customStatusEmoji') || readSetting('customStatusText')) entries.push({ key: 'clear', status: null });
    if (readSetting('rememberRecentStatuses')) {
      resolveRecentStatuses(readSetting('recentCustomStatuses')).forEach((status, i) => entries.push({ key: `recent:${i}`, status }));
    }
    const chips = entries.map(
      ({ key, status }): PickerChip => ({
        key,
        label: status ? formatStatusLine(status.emoji, status.text) : 'Clear status',
        pick: () => {
          applyCustomStatus(status, null);
          return DONE;
        },
      }),
    );
    return { label: 'Status', chips };
  }

  const partial = PARTIAL.exec(text);
  if (!partial) return null;
  const token = partial[1]!.toLowerCase();
  const chips = COMMANDS.filter((c) => (!c.available || c.available(ctx)) && c.name.startsWith(token)).map((c) => commandChip(c, text, ctx));
  return chips.length > 0 ? { label: 'Commands', chips } : null;
}

/** What Enter does with a trimmed draft that is a command; null when it is not one and goes out as typed. */
export function submitCommand(text: string, ctx: CommandContext): ComposerResult | null {
  const status = COMMANDS.find((c) => c.status && text.toLowerCase() === `/${c.name}`)?.status;
  if (status) {
    writeSetting('status', status);
    return DONE;
  }
  const st = STATUS.exec(text);
  if (st) {
    applyCustomStatus(parseStatusCommand(st[1] ?? ''), null);
    return DONE;
  }
  if (CLEAR.test(text)) {
    ctx.clearLog();
    return DONE;
  }
  if (ME.test(text)) return ctx.images ? { send: '' } : 'keep';
  // An unmatched /sb or /react never goes out as chat.
  if (ctx.soundboard && SB.test(text)) return 'keep';
  if (ctx.react && REACT.test(text)) return 'keep';
  const roll = ROLL.exec(text);
  if (roll) {
    const spec = parseDice(roll[1] ?? '');
    return spec ? { send: formatRoll(spec, rollDice(spec)) } : { toast: 'Roll like 2d6, d20, 100 or 1d20+5' };
  }
  const w = ctx.whisper;
  const wc = w && parseWhisperCommand(text);
  if (w && wc) {
    let members: string[];
    let rest: string;
    if (wc.kind === 'w') {
      const hit = resolveWhisperName(wc.rest, slashPool(w));
      if (!hit) return 'keep';
      members = addRecipient(w, hit.userId);
      rest = hit.rest;
    } else {
      members = replyMembers(w);
      if (members.length === 0) return 'keep';
      rest = wc.rest;
    }
    w.setTo(members);
    return !rest && !ctx.images ? DONE : { send: rest, to: members };
  }
  return null;
}
