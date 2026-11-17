/**
 * This is where an XSS would live. The renderer builds React elements from these
 * tokens and NEVER uses `dangerouslySetInnerHTML`: React's escaping is the only
 * reason peer-supplied chat text is safe, since the server does no HTML
 * stripping, only length clamping.
 */
import { sanitizeExternalUrl } from '@chickadee/shared';
import { graphemes } from './emoji';

export type ChatToken =
  | { t: 'text'; v: string }
  | { t: 'link'; href: string; label: string }
  | { t: 'mention'; name: string; isSelf: boolean }
  | { t: 'code'; v: string };

/**
 * ONE scanner for all three inline forms, so a token can never match two rules at
 * once: a URL inside a code span stays code, an `@name` inside a URL stays part
 * of the URL.
 */
const BASE_RE = /`([^`\n]+)`|((?:https?:\/\/|www\.)[^\s<>"']+)|@([\w.-]{1,32})/gi;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REGEX_CACHE = new Map<string, RegExp>();

function getTokenRegex(namesWithSpaces: readonly string[]): RegExp {
  const key = namesWithSpaces.join('\0');
  let re = REGEX_CACHE.get(key);
  if (!re) {
    if (REGEX_CACHE.size >= 16) REGEX_CACHE.clear();
    const custom = namesWithSpaces
      .map((n) => n.trim().split(/\s+/).map(escapeRegex).join('\\s+'))
      .join('|');
    re = new RegExp(
      `\`([^\`\\n]+)\`|((?:https?:\\/\\/|www\\.)[^\\s<>"']+)|@(?:(${custom})(?=[^\\w]|$)|([\\w.-]{1,32}))`,
      'gi',
    );
    REGEX_CACHE.set(key, re);
  }
  return re;
}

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
      // Keep a closer only if the URL actually opened one, so `(see https://x.com/a)`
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

/** A display name as mentions compare it: case- and spacing-insensitive. */
export const nameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, ' ');

function namesMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  return nameKey(a) === nameKey(b);
}

/** Append text to the tail token when it's also text, so runs don't fragment. */
function pushText(out: ChatToken[], v: string): void {
  if (!v) return;
  const last = out[out.length - 1];
  if (last?.t === 'text') last.v += v;
  else out.push({ t: 'text', v });
}

/**
 * A mention matching `selfName` is flagged `isSelf` so the row can highlight
 * itself. Deliberately inline code, links and mentions ONLY, no
 * bold/italic/markdown, the single biggest source of "why did my message render
 * like that".
 */
export function tokenizeMessage(
  text: string,
  selfName: string,
  knownNames?: readonly string[],
): ChatToken[] {
  const out: ChatToken[] = [];
  if (!text) return out;

  const namesWithSpaces = Array.from(
    new Set([selfName, ...(knownNames ?? [])].filter((n) => n && /\s/.test(n))),
  ).sort((a, b) => b.length - a.length);

  const re = namesWithSpaces.length === 0 ? BASE_RE : getTokenRegex(namesWithSpaces);
  re.lastIndex = 0;

  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    const [whole, code, url] = match;
    const mention = match[3] ?? match[4];

    if (mention !== undefined) {
      const before = match.index === 0 ? '' : text[match.index - 1]!;
      if (before && /[\w]/.test(before)) {
        pushText(out, text.slice(cursor, match.index + 1));
        cursor = match.index + 1;
        re.lastIndex = cursor;
        continue;
      }
    }

    pushText(out, text.slice(cursor, match.index));
    cursor = match.index + whole.length;

    if (code !== undefined) {
      out.push({ t: 'code', v: code });
      continue;
    }

    if (url !== undefined) {
      const { kept, rest } = trimUrlTail(url);
      // A bare `www.` host has no scheme for URL() to parse: assume https.
      const href = sanitizeExternalUrl(/^www\./i.test(kept) ? `https://${kept}` : kept);
      // A rejected URL (bad scheme, unparseable, over-long) degrades to plain
      // text rather than vanishing: the user still sees what was sent.
      if (href) {
        // The typed text labels the link only when it begins with the real host, so a lookalike (apple.com with a Cyrillic a) shows its xn-- form.
        const shown = kept.toLowerCase().replace(/^https?:[/][/]/, '');
        out.push({ t: 'link', href, label: shown.startsWith(new URL(href).host) ? kept : href });
      } else pushText(out, kept);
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
 * Whether `text` @-mentions `selfName`. Delegated to tokenizeMessage so the
 * detection and rendering share one source of truth.
 */
export function mentionsSelf(
  text: string,
  selfName: string,
  knownNames?: readonly string[],
): boolean {
  if (!selfName) return false;
  return tokenizeMessage(text, selfName, knownNames).some((t) => t.t === 'mention' && t.isSelf);
}

/**
 * `text` as speech says it: each link becomes its domain, since a spoken URL is spelled out character by character.
 * The dots are written out because both engines read a bare "." as a sentence break.
 */
export function speakLinks(text: string): string {
  return tokenizeMessage(text, '')
    .map((t) =>
      t.t === 'link'
        ? new URL(t.href).hostname.replace(/^www\./i, '').replaceAll('.', ' dot ')
        : t.t === 'mention'
          ? `@${t.name}`
          : t.v,
    )
    .join('');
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
