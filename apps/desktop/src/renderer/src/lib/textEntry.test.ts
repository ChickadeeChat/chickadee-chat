import { describe, expect, it } from 'vitest';
import { isTextEntryTarget } from './textEntry';

describe('isTextEntryTarget', () => {
  it('is true for text entry elements', () => {
    expect(isTextEntryTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('is false elsewhere, including the body a global keypress lands on', () => {
    expect(isTextEntryTarget({ tagName: 'DIV' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTextEntryTarget({ tagName: 'BODY' })).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });

  it('is case-insensitive about the tag name', () => {
    expect(isTextEntryTarget({ tagName: 'input' })).toBe(true);
  });
});
