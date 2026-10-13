export interface ChatCommand {
  name: string;
  args?: string;
  hint: string;
  /** Listed only where this is available: a whisper composer (Room or Space channel), or a soundboard that can play. */
  needs?: 'whisper' | 'soundboard';
}

export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: 'w', args: 'name', hint: 'Whisper someone', needs: 'whisper' },
  { name: 'r', hint: 'Answer the last whisper', needs: 'whisper' },
  { name: 'me', args: 'action', hint: 'Post as an action' },
  { name: 'clear', hint: 'Clear this chat on this device' },
  { name: 'sb', args: 'clip', hint: 'Play a soundboard clip', needs: 'soundboard' },
];

/** Command names matching a draft that is only `/` plus a partial name, or null when the draft is not one. */
export function matchCommands(text: string, avail: { whisper: boolean; soundboard: boolean }): string[] | null {
  const m = /^\/(\S*)$/.exec(text);
  if (!m) return null;
  const token = m[1]!.toLowerCase();
  const names = CHAT_COMMANDS.filter((c) => (!c.needs || avail[c.needs]) && c.name.startsWith(token)).map((c) => c.name);
  return names.length > 0 ? names : null;
}

/** The action of a `/me <text>` line, or null. */
export function meAction(text: string): string | null {
  return /^\/me\s+(\S[\s\S]*)$/i.exec(text)?.[1] ?? null;
}
