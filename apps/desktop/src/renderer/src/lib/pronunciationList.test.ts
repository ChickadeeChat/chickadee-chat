import { describe, expect, it } from 'vitest';
import type { PronunciationItem } from '@chickadee/shared';
import { LOOSE_ID, addGroup, addWord, editWord, itemId, moveItem, removeGroup, removeWord, renameGroup, sections, setCollapsed } from './pronunciationList';

const w = (word: string): PronunciationItem => ({ word, sayAs: 'x' });
const g = (group: string): PronunciationItem => ({ group });
const ids = (list: PronunciationItem[]): string[] => list.map((it) => ('word' in it ? it.word : `#${it.group}`));

// a b | #G c d | #H e | #E
const list = (): PronunciationItem[] => [w('a'), w('b'), g('G'), w('c'), w('d'), g('H'), w('e'), g('E')];

describe('itemId', () => {
  it('lowercases and prefixes by kind', () => {
    expect(itemId(w('Ab'))).toBe('w:ab');
    expect(itemId(g('Names'))).toBe('g:names');
  });
});

describe('sections', () => {
  it('splits loose words from groups, empty groups included', () => {
    const s = sections(list());
    expect(s.loose.map((x) => x.word)).toEqual(['a', 'b']);
    expect(s.groups.map((x) => [x.name, x.words.map((y) => y.word)])).toEqual([['G', ['c', 'd']], ['H', ['e']], ['E', []]]);
  });
});

describe('add, rename, edit, remove', () => {
  it('addWord lands before the first heading, or at the end with none', () => {
    expect(ids(addWord(list(), { word: 'n', sayAs: 'x' }))).toEqual(['a', 'b', 'n', '#G', 'c', 'd', '#H', 'e', '#E']);
    expect(ids(addWord([w('a')], { word: 'n', sayAs: 'x' }))).toEqual(['a', 'n']);
  });

  it('addWord into a group lands at the end of its block', () => {
    expect(ids(addWord(list(), { word: 'n', sayAs: 'x' }, 'g:g'))).toEqual(['a', 'b', '#G', 'c', 'd', 'n', '#H', 'e', '#E']);
    expect(ids(addWord(list(), { word: 'n', sayAs: 'x' }, 'g:e'))).toEqual(['a', 'b', '#G', 'c', 'd', '#H', 'e', '#E', 'n']);
  });

  it('setCollapsed sets and clears the flag, and renameGroup keeps it', () => {
    const collapsed = setCollapsed(list(), 'g:g', true);
    expect(collapsed[2]).toEqual({ group: 'G', collapsed: true });
    expect(renameGroup(collapsed, 'g:g', 'Gee')[2]).toEqual({ group: 'Gee', collapsed: true });
    expect(setCollapsed(collapsed, 'g:g', false)[2]).toEqual({ group: 'G' });
  });

  it('addGroup appends a heading', () => {
    expect(ids(addGroup([w('a')], 'Z'))).toEqual(['a', '#Z']);
  });

  it('renameGroup, editWord and removeWord address items by id', () => {
    expect(ids(renameGroup(list(), 'g:g', 'Gee'))).toContain('#Gee');
    expect(editWord(list(), 'w:a', { sayAs: 'q' })[0]).toEqual({ word: 'a', sayAs: 'q' });
    expect(ids(removeWord(list(), 'w:c'))).toEqual(['a', 'b', '#G', 'd', '#H', 'e', '#E']);
  });

  it('removeGroup keeps its words after the existing loose ones', () => {
    expect(ids(removeGroup(list(), 'g:g'))).toEqual(['a', 'b', 'c', 'd', '#H', 'e', '#E']);
    expect(ids(removeGroup(list(), 'g:e'))).toEqual(['a', 'b', '#G', 'c', 'd', '#H', 'e']);
  });
});

describe('moveItem, dragging a word', () => {
  it('is a no-op onto itself', () => {
    const l = list();
    expect(moveItem(l, 'w:a', { id: 'w:a', after: true })).toBe(l);
  });

  it('goes before or after a target word', () => {
    expect(ids(moveItem(list(), 'w:a', { id: 'w:d', after: false }))).toEqual(['b', '#G', 'c', 'a', 'd', '#H', 'e', '#E']);
    expect(ids(moveItem(list(), 'w:a', { id: 'w:d', after: true }))).toEqual(['b', '#G', 'c', 'd', 'a', '#H', 'e', '#E']);
  });

  it('onto a section appends to the end of that group, either half', () => {
    expect(ids(moveItem(list(), 'w:a', { id: 'g:g', after: false }))).toEqual(['b', '#G', 'c', 'd', 'a', '#H', 'e', '#E']);
    expect(ids(moveItem(list(), 'w:a', { id: 'g:h', after: true }))).toEqual(['b', '#G', 'c', 'd', '#H', 'e', 'a', '#E']);
    expect(ids(moveItem(list(), 'w:a', { id: 'g:e', after: false }))).toEqual(['b', '#G', 'c', 'd', '#H', 'e', '#E', 'a']);
  });

  it('onto the loose section appends to the loose words', () => {
    expect(ids(moveItem(list(), 'w:e', { id: LOOSE_ID, after: false }))).toEqual(['a', 'b', 'e', '#G', 'c', 'd', '#H', '#E']);
  });
});

describe('moveItem, dragging a group', () => {
  it('is a no-op onto itself or a word of its own block', () => {
    const l = list();
    expect(moveItem(l, 'g:g', { id: 'g:g', after: true })).toBe(l);
    expect(moveItem(l, 'g:g', { id: 'w:c', after: false })).toBe(l);
    expect(moveItem(l, 'g:g', { id: 'w:d', after: true })).toBe(l);
  });

  it('moves its block before a target heading', () => {
    expect(ids(moveItem(list(), 'g:h', { id: 'g:g', after: false }))).toEqual(['a', 'b', '#H', 'e', '#G', 'c', 'd', '#E']);
  });

  it('moves its block after the target group whole block', () => {
    expect(ids(moveItem(list(), 'g:g', { id: 'g:h', after: true }))).toEqual(['a', 'b', '#H', 'e', '#G', 'c', 'd', '#E']);
  });

  it('treats a target word inside a group as that group heading', () => {
    expect(ids(moveItem(list(), 'g:e', { id: 'w:c', after: false }))).toEqual(['a', 'b', '#E', '#G', 'c', 'd', '#H', 'e']);
    expect(ids(moveItem(list(), 'g:e', { id: 'w:c', after: true }))).toEqual(['a', 'b', '#G', 'c', 'd', '#E', '#H', 'e']);
  });

  it('onto the loose section lands first among the groups', () => {
    expect(ids(moveItem(list(), 'g:h', { id: LOOSE_ID, after: true }))).toEqual(['a', 'b', '#H', 'e', '#G', 'c', 'd', '#E']);
  });

  it('lands before the first heading when the target is a loose word', () => {
    expect(ids(moveItem(list(), 'g:h', { id: 'w:a', after: false }))).toEqual(['a', 'b', '#H', 'e', '#G', 'c', 'd', '#E']);
    expect(ids(moveItem(list(), 'g:h', { id: 'w:a', after: true }))).toEqual(['a', 'b', '#H', 'e', '#G', 'c', 'd', '#E']);
  });
});
