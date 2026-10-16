import { describe, expect, it } from 'vitest';
import { completeShortcode, emojiPicker } from './emojiPicker';

describe('emojiPicker', () => {
  it('opens on a colon plus two characters, best match first', () => {
    const p = emojiPicker(':so', 3)!;
    expect(p.chips[0]!.key).toBe('😭');
    expect(p.chips[0]!.label).toBe('😭 :sob:');
  });

  it('stays closed for one character, times, urls and smileys', () => {
    expect(emojiPicker(':s', 2)).toBeNull();
    expect(emojiPicker('at 12:30', 8)).toBeNull();
    expect(emojiPicker('http://x', 8)).toBeNull();
    expect(emojiPicker(':)', 2)).toBeNull();
  });

  it('works mid-sentence, and a pick adds the emoji and a space', () => {
    const p = emojiPicker('hey :sob', 8)!;
    const done = p.chips[0]!.pick('click');
    const draft = 'hey 😭 ';
    expect(done).toEqual({ draft, caret: draft.length });
  });
});

describe('completeShortcode', () => {
  it('swaps a closed exact shortcode for its emoji', () => {
    expect(completeShortcode('hi :sob:', 8)).toEqual({ draft: 'hi 😭', caret: 5 });
    expect(completeShortcode(':+1:', 4)!.draft).toBe('👍');
    expect(completeShortcode(':thumbsup:', 10)!.draft).toBe('👍');
  });

  it('leaves unknown codes and non-colon endings alone', () => {
    expect(completeShortcode(':nope:', 6)).toBeNull();
    expect(completeShortcode(':sob', 4)).toBeNull();
  });

  it('keeps the text after the caret', () => {
    expect(completeShortcode(':sob: there', 5)).toEqual({ draft: '😭 there', caret: 2 });
  });
});
