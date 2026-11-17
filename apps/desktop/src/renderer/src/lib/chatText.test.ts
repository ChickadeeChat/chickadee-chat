import { describe, expect, it } from 'vitest';
import { isEmojiOnly, mentionsSelf, speakLinks, tokenizeMessage } from './chatText';

const tok = (text: string, self = 'Alice'): ReturnType<typeof tokenizeMessage> =>
  tokenizeMessage(text, self);

describe('tokenizeMessage: plain text', () => {
  it('returns a single text token for plain text', () => {
    expect(tok('hello there')).toEqual([{ t: 'text', v: 'hello there' }]);
  });

  it('returns nothing for an empty string', () => {
    expect(tok('')).toEqual([]);
  });

  it('coalesces adjacent text runs instead of fragmenting', () => {
    // A rejected URL falls back to text and must merge with its neighbours.
    const out = tok('see javascript:alert(1) ok');
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ t: 'text', v: 'see javascript:alert(1) ok' });
  });
});

describe('tokenizeMessage: links', () => {
  it('extracts an http(s) URL', () => {
    expect(tok('go to https://example.com/a now')).toEqual([
      { t: 'text', v: 'go to ' },
      { t: 'link', href: 'https://example.com/a', label: 'https://example.com/a' },
      { t: 'text', v: ' now' },
    ]);
  });

  it('assumes https for a bare www. host but keeps the label bare', () => {
    expect(tok('www.example.com')).toEqual([
      { t: 'link', href: 'https://www.example.com/', label: 'www.example.com' },
    ]);
  });

  it('labels a lookalike host with its real xn-- form', () => {
    // apple.com with a Cyrillic a: its typed label would read as the real site.
    const typed = 'https://' + String.fromCharCode(0x430) + 'pple.com/login';
    expect(tok(typed)).toEqual([
      { t: 'link', href: 'https://xn--pple-43d.com/login', label: 'https://xn--pple-43d.com/login' },
    ]);
  });

  it('keeps the typed label when only the case of the host differs', () => {
    expect(tok('https://Example.com/A')).toEqual([
      { t: 'link', href: 'https://example.com/A', label: 'https://Example.com/A' },
    ]);
  });

  it('leaves a link with a user name before the host as plain text', () => {
    expect(tok('https://www.google.com@evil.example/login')).toEqual([
      { t: 'text', v: 'https://www.google.com@evil.example/login' },
    ]);
  });

  it('hands trailing sentence punctuation back to the text stream', () => {
    expect(tok('see https://example.com/a.')).toEqual([
      { t: 'text', v: 'see ' },
      { t: 'link', href: 'https://example.com/a', label: 'https://example.com/a' },
      { t: 'text', v: '.' },
    ]);
  });

  it('drops an unbalanced closing paren but keeps a balanced one', () => {
    const wrapped = tok('(see https://example.com/a)');
    expect(wrapped).toContainEqual({
      t: 'link',
      href: 'https://example.com/a',
      label: 'https://example.com/a',
    });
    expect(wrapped[wrapped.length - 1]).toEqual({ t: 'text', v: ')' });

    const balanced = tok('https://en.wikipedia.org/wiki/A_(b)');
    expect(balanced).toEqual([
      {
        t: 'link',
        href: 'https://en.wikipedia.org/wiki/A_(b)',
        label: 'https://en.wikipedia.org/wiki/A_(b)',
      },
    ]);
  });

  it('never emits a link token for a dangerous scheme', () => {
    // These never reach main's setWindowOpenHandler allowlist: Chromium would
    // handle them in-page, so rejecting them here is the only defense.
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>x</script>',
      'file:///C:/Windows',
      'ms-msdt:/id',
    ]) {
      expect(tok(bad).every((t) => t.t !== 'link')).toBe(true);
    }
  });

  it('keeps a rejected URL visible as text', () => {
    expect(tok('javascript:alert(1)')).toEqual([{ t: 'text', v: 'javascript:alert(1)' }]);
  });
});

describe('tokenizeMessage: mentions', () => {
  it('flags a mention of the local user', () => {
    expect(tok('hey @Alice look')).toEqual([
      { t: 'text', v: 'hey ' },
      { t: 'mention', name: 'Alice', isSelf: true },
      { t: 'text', v: ' look' },
    ]);
  });

  it('matches case-insensitively', () => {
    expect(tok('@alice')[0]).toEqual({ t: 'mention', name: 'alice', isSelf: true });
  });

  it('emits a non-self mention for someone else', () => {
    expect(tok('@Bob')[0]).toEqual({ t: 'mention', name: 'Bob', isSelf: false });
  });

  it('never flags self when the local name is empty', () => {
    expect(tok('@Alice', '')[0]).toEqual({ t: 'mention', name: 'Alice', isSelf: false });
  });

  it('does not split a mention out of a URL', () => {
    const out = tok('https://example.com/@Alice');
    expect(out).toEqual([
      { t: 'link', href: 'https://example.com/@Alice', label: 'https://example.com/@Alice' },
    ]);
  });

  it('tokenizes a mention of a display name with spaces', () => {
    const out = tokenizeMessage('hello @Your Name!', 'Your Name');
    expect(out).toEqual([
      { t: 'text', v: 'hello ' },
      { t: 'mention', name: 'Your Name', isSelf: true },
      { t: 'text', v: '!' },
    ]);
  });

  it('tokenizes a mention with spaces for peers from knownNames', () => {
    const out = tokenizeMessage('hey @Your Name and @Bob Smith look', 'Alice', [
      'Your Name',
      'Bob Smith',
    ]);
    expect(out).toEqual([
      { t: 'text', v: 'hey ' },
      { t: 'mention', name: 'Your Name', isSelf: false },
      { t: 'text', v: ' and ' },
      { t: 'mention', name: 'Bob Smith', isSelf: false },
      { t: 'text', v: ' look' },
    ]);
  });

  it('does not match a partial word when a name with spaces is followed by letters', () => {
    const out = tokenizeMessage('@Your Namesake', 'Your Name');
    expect(out[0]).toEqual({ t: 'mention', name: 'Your', isSelf: false });
    expect(out[1]).toEqual({ t: 'text', v: ' Namesake' });
  });

  it('does not treat an email address as a mention', () => {
    const out = tokenizeMessage('contact support@example.com for help', 'Alice');
    expect(out).toEqual([{ t: 'text', v: 'contact support@example.com for help' }]);
  });
});

describe('tokenizeMessage: code', () => {
  it('extracts an inline code span', () => {
    expect(tok('run `npm test` now')).toEqual([
      { t: 'text', v: 'run ' },
      { t: 'code', v: 'npm test' },
      { t: 'text', v: ' now' },
    ]);
  });

  it('does not linkify or mention inside code', () => {
    expect(tok('`https://example.com @Alice`')).toEqual([
      { t: 'code', v: 'https://example.com @Alice' },
    ]);
  });

  it('leaves an unclosed backtick as plain text', () => {
    expect(tok('a ` b')).toEqual([{ t: 'text', v: 'a ` b' }]);
  });

  it('does not treat bold/italic markdown as formatting', () => {
    expect(tok('**bold** _italic_')).toEqual([{ t: 'text', v: '**bold** _italic_' }]);
  });
});

describe('speakLinks', () => {
  it('says each link as its domain, without www.', () => {
    expect(speakLinks('check https://www.youtube.com/watch?v=x')).toBe('check youtube dot com');
    expect(speakLinks('www.example.org/a and http://foo.dev/b?c=d')).toBe('example dot org and foo dot dev');
  });

  it('keeps sentence punctuation after a link outside it', () => {
    expect(speakLinks('see https://x.com/a. (or https://y.com/b)')).toBe('see x dot com. (or y dot com)');
  });

  it('leaves text, mentions and code otherwise as typed', () => {
    expect(speakLinks('hi @Ada, run `npm test`')).toBe('hi @Ada, run npm test');
    expect(speakLinks('no links here')).toBe('no links here');
  });
});

describe('mentionsSelf', () => {
  it('detects a self mention', () => {
    expect(mentionsSelf('hey @Alice', 'Alice')).toBe(true);
    expect(mentionsSelf('hey @ALICE!', 'alice')).toBe(true);
  });

  it('detects a self mention with spaces in display name', () => {
    expect(mentionsSelf('hey @Your Name look', 'Your Name')).toBe(true);
    expect(mentionsSelf('hey @YOUR NAME!', 'your name')).toBe(true);
  });

  it('ignores other names and bare @', () => {
    expect(mentionsSelf('hey @Bob', 'Alice')).toBe(false);
    expect(mentionsSelf('email me @ work', 'Alice')).toBe(false);
    expect(mentionsSelf('Alice', 'Alice')).toBe(false);
  });

  it('is false with no local name', () => {
    expect(mentionsSelf('@Alice', '')).toBe(false);
  });

  it('agrees with tokenizeMessage', () => {
    const text = 'ping @Alice and @Bob';
    const viaTokens = tokenizeMessage(text, 'Alice').some((t) => t.t === 'mention' && t.isSelf);
    expect(mentionsSelf(text, 'Alice')).toBe(viaTokens);
  });

  it('agrees with tokenizeMessage for names with spaces', () => {
    const text = 'ping @Your Name and @Bob';
    const viaTokens = tokenizeMessage(text, 'Your Name').some((t) => t.t === 'mention' && t.isSelf);
    expect(mentionsSelf(text, 'Your Name')).toBe(viaTokens);
  });

  it('is stateless across calls (the shared regex is reset)', () => {
    expect(mentionsSelf('@Alice', 'Alice')).toBe(true);
    expect(mentionsSelf('@Alice', 'Alice')).toBe(true);
    expect(mentionsSelf('@Your Name', 'Your Name')).toBe(true);
    expect(mentionsSelf('@Your Name', 'Your Name')).toBe(true);
  });
});

describe('isEmojiOnly', () => {
  it('accepts a short run of emoji', () => {
    expect(isEmojiOnly('🔥')).toBe(true);
    expect(isEmojiOnly('🔥 🎉 🚀')).toBe(true);
  });

  it('counts a ZWJ sequence and a flag as one glyph each', () => {
    expect(isEmojiOnly('👨‍👩‍👧‍👦')).toBe(true);
    expect(isEmojiOnly('🇳🇱🇬🇧')).toBe(true);
    expect(isEmojiOnly('👍🏽')).toBe(true);
  });

  it('rejects text, mixed content, empty input and long runs', () => {
    expect(isEmojiOnly('hi')).toBe(false);
    expect(isEmojiOnly('nice 🔥')).toBe(false);
    expect(isEmojiOnly('')).toBe(false);
    expect(isEmojiOnly('   ')).toBe(false);
    expect(isEmojiOnly('🔥🔥🔥🔥🔥🔥🔥')).toBe(false);
  });
});
