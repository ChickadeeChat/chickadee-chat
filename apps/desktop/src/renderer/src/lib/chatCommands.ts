export interface ChatCommand {
  name: string;
  args?: string;
  hint: string;
  /** Needs the whisper composer (a Room or Space channel). */
  whisper?: true;
}

export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: 'w', args: 'name', hint: 'Whisper someone', whisper: true },
  { name: 'r', hint: 'Answer the last whisper', whisper: true },
  { name: 'me', args: 'action', hint: 'Post as an action' },
  { name: 'clear', hint: 'Clear this chat on this device' },
];

/** Command names matching a draft that is only `/` plus a partial name, or null when the draft is not one. */
export function matchCommands(text: string, whisper: boolean): string[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const token = m[1]!.toLowerCase();
  const names = CHAT_COMMANDS.filter((c) => (whisper || !c.whisper) && c.name.startsWith(token)).map((c) => c.name);
  return names.length > 0 ? names : null;
}

/** The action of a `/me <text>` line, or null. */
export function meAction(text: string): string | null {
  return /^\/me\s+(\S[\s\S]*)$/i.exec(text)?.[1] ?? null;
}
