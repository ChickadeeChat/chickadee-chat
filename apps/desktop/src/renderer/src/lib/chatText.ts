/**
 * Message-text tokenization: turns a raw chat string into a flat list of typed
 * tokens the renderer maps to React nodes.
 *
 * Pure and side-effect free so it's unit-testable — and it has to be, because
 * this is where an XSS would live. The renderer builds React elements from these
 * tokens and NEVER uses `dangerouslySetInnerHTML`: React's escaping is the only
 * reason peer-supplied chat text is safe today (the signaling server does no
 * HTML stripping, only length clamping).
 */
import { sanitizeExternalUrl } from '@chickadee/shared';
import { graphemes } from './emoji';

export type ChatToken =
  | { t: 'text'; v: string }
  | { t: 'link'; href: string; label: string }
  | { t: 'mention'; name: string; isSelf: boolean }
  | { t: 'code'; v: string };

/**
 * One scanner for the three inline forms, so a token can never be matched by two
 * rules at once (a URL inside a code span stays code; an `@name` inside a URL
 * stays part of the URL).
 *
 * - `` `code` `` — non-greedy, no backticks inside.
 * - a URL — explicit scheme, or a bare `www.` host.
 * - `@name` — letters/digits/._- , 1..32 chars (matching MAX_DISPLAY_NAME_LEN).
 */
const TOKEN_RE = /`([^`\n]+)`|((?:https?:\/\/|www\.)[^\s<>"']+)|@([\w.-]{1,32})/gi;

/** Just the mention half, for the cheap receive-time "was I mentioned?" scan. */
const MENTION_RE = /@([\w.-]{1,32})/gi;

/**
 * Trailing characters that are almost always sentence punctuation rather than
 * part of the URL. Closing brackets are handled separately (balanced-aware) so
 * `https://en.wikipedia.org/wiki/A_(b)` keeps its parenthesis.
 */
const TRAILING_PUNCT = new Set(['.', ',', ';', ':', '!', '?', "'", '"']);
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/**
 * Strip trailing punctuation a human meant as sentence structure, not URL.
 * Returns the kept URL and the characters handed back to the text stream.
 */
function trimUrlTail(url: string): { kept: string; rest: string } {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1]!;
    if (TRAILING_PUNCT.has(ch)) {
      end -= 1;
      continue;
    }
    const opener = CLOSERS[ch];
    if (opener) {
      // Keep a closer only if the URL actually opened one — so `(see https://x.com/a)`
      // drops the paren while `https://x.com/a_(b)` keeps it. The slice excludes
      // the closer under test, or it would always balance itself out.
      const slice = url.slice(0, end - 1);
      let depth = 0;
      for (const c of slice) {
        if (c === opener) depth += 1;
        else if (c === ch) depth -= 1;
      }
      if (depth > 0) break;
      end -= 1;
      continue;
    }
    break;
  }
  return { kept: url.slice(0, end), rest: url.slice(end) };
}

function namesMatch(a: string, b: string): boolean {
  return a.length > 0 && a.toLowerCase() === b.toLowerCase();
}

/** Append text to the tail token when it's also text, so runs don't fragment. */
function pushText(out: ChatToken[], v: string): void {
  if (!v) return;
  const last = out[out.length - 1];
  if (last?.t === 'text') last.v += v;
  else out.push({ t: 'text', v });
}

/**
 * Split message text into renderable tokens.
 *
 * `selfName` is the local user's display name; a mention matching it is flagged
 * `isSelf` so the row can highlight itself. Deliberately supports inline code,
 * links and mentions ONLY — no bold/italic/full markdown, which is the single
 * biggest source of "why did my message render like that" and isn't what a lean
 * chat panel needs.
 */
export function tokenizeMessage(text: string, selfName: string): ChatToken[] {
  const out: ChatToken[] = [];
  if (!text) return out;

  let cursor = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TOKEN_RE.exec(text)) !== null) {
    const [whole, code, url, mention] = match;
    pushText(out, text.slice(cursor, match.index));
    cursor = match.index + whole.length;

    if (code !== undefined) {
      out.push({ t: 'code', v: code });
      continue;
    }

    if (url !== undefined) {
      const { kept, rest } = trimUrlTail(url);
      // A bare `www.` host has no scheme for URL() to parse — assume https.
      const href = sanitizeExternalUrl(/^www\./i.test(kept) ? `https://${kept}` : kept);
      // A rejected URL (bad scheme, unparseable, over-long) degrades to plain
      // text rather than vanishing — the user still sees what was sent.
      if (href) out.push({ t: 'link', href, label: kept });
      else pushText(out, kept);
      pushText(out, rest);
      continue;
    }

    if (mention !== undefined) {
      out.push({ t: 'mention', name: mention, isSelf: namesMatch(mention, selfName) });
    }
  }

  pushText(out, text.slice(cursor));
  return out;
}

/**
 * Whether `text` @-mentions `selfName`. A dedicated one-pass scan rather than
 * tokenizing at receive time: this runs once per inbound message (where we only
 * need the boolean), while full tokenization runs at render inside a memoized
 * row. Both share `MENTION_RE`, so there's one matcher, not two.
 */
export function mentionsSelf(text: string, selfName: string): boolean {
  if (!selfName) return false;
  MENTION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_RE.exec(text)) !== null) {
    if (namesMatch(match[1]!, selfName)) return true;
  }
  return false;
}

/** Emoji-only messages up to this many glyphs render jumbo. */
const MAX_JUMBO_GRAPHEMES = 6;

/**
 * Whether a message is nothing but a handful of emoji, so it can render large.
 * Uses `graphemes()` (Intl.Segmenter) rather than spreading the string, so a ZWJ
 * family, a flag or a skin-toned emoji counts as ONE glyph instead of several.
 */
export function isEmojiOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const glyphs = graphemes(trimmed).filter((g) => g.trim() !== '');
  if (glyphs.length === 0 || glyphs.length > MAX_JUMBO_GRAPHEMES) return false;
  // Extended_Pictographic covers emoji proper; regional indicators cover flags.
  return glyphs.every((g) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g));
}
