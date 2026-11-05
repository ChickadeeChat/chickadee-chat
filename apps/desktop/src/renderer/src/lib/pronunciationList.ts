import { isPronunciationWord, type PronunciationItem } from '@chickadee/shared';

type Word = { word: string; sayAs: string };

export const itemId = (item: PronunciationItem): string =>
  isPronunciationWord(item) ? `w:${item.word.toLowerCase()}` : `g:${item.group.toLowerCase()}`;

export function sections(list: PronunciationItem[]): { loose: Word[]; groups: { name: string; collapsed: boolean; words: Word[] }[] } {
  const loose: Word[] = [];
  const groups: { name: string; collapsed: boolean; words: Word[] }[] = [];
  for (const item of list) {
    if (!isPronunciationWord(item)) groups.push({ name: item.group, collapsed: item.collapsed === true, words: [] });
    else (groups.length > 0 ? groups[groups.length - 1]!.words : loose).push(item);
  }
  return { loose, groups };
}

const firstHeading = (list: PronunciationItem[]): number => {
  const i = list.findIndex((it) => !isPronunciationWord(it));
  return i < 0 ? list.length : i;
};

const insertAt = (list: PronunciationItem[], index: number, ...items: PronunciationItem[]): PronunciationItem[] => [
  ...list.slice(0, index),
  ...items,
  ...list.slice(index),
];

/** Into the group's block when `groupId` names one, else at the end of the loose words. */
export function addWord(list: PronunciationItem[], entry: Word, groupId?: string): PronunciationItem[] {
  const at = groupId === undefined ? -1 : list.findIndex((it) => itemId(it) === groupId);
  if (at < 0) return insertAt(list, firstHeading(list), entry);
  let end = at + 1;
  while (end < list.length && isPronunciationWord(list[end]!)) end++;
  return insertAt(list, end, entry);
}

export const addGroup = (list: PronunciationItem[], name: string): PronunciationItem[] => [...list, { group: name }];

export const renameGroup = (list: PronunciationItem[], id: string, name: string): PronunciationItem[] =>
  list.map((it) => (itemId(it) === id ? { ...it, group: name } : it));

export const setCollapsed = (list: PronunciationItem[], id: string, collapsed: boolean): PronunciationItem[] =>
  list.map((it) => {
    if (itemId(it) !== id || isPronunciationWord(it)) return it;
    return collapsed ? { ...it, collapsed: true } : { group: it.group };
  });

export const editWord = (list: PronunciationItem[], id: string, patch: Partial<Word>): PronunciationItem[] =>
  list.map((it) => (itemId(it) === id && isPronunciationWord(it) ? { ...it, ...patch } : it));

export const removeWord = (list: PronunciationItem[], id: string): PronunciationItem[] => list.filter((it) => itemId(it) !== id);

export function removeGroup(list: PronunciationItem[], id: string): PronunciationItem[] {
  const at = list.findIndex((it) => itemId(it) === id);
  if (at < 0 || isPronunciationWord(list[at]!)) return list;
  let end = at + 1;
  while (end < list.length && isPronunciationWord(list[end]!)) end++;
  const rest = [...list.slice(0, at), ...list.slice(end)];
  return insertAt(rest, firstHeading(rest), ...list.slice(at + 1, end));
}

/** The Ungrouped section's drop id: no item carries it. */
export const LOOSE_ID = 'loose';

export function moveItem(list: PronunciationItem[], id: string, target: { id: string; after: boolean }): PronunciationItem[] {
  if (id === target.id) return list;
  const from = list.findIndex((it) => itemId(it) === id);
  const to = list.findIndex((it) => itemId(it) === target.id);
  if (from < 0 || (to < 0 && target.id !== LOOSE_ID)) return list;
  const item = list[from]!;

  if (isPronunciationWord(item)) {
    const rest = list.filter((_, i) => i !== from);
    if (target.id === LOOSE_ID) return addWord(rest, item);
    const at = rest.findIndex((it) => itemId(it) === target.id);
    // A section (its header or empty space) appends, as the Sound Catalog's drop zone does.
    if (!isPronunciationWord(rest[at]!)) return addWord(rest, item, target.id);
    return insertAt(rest, target.after ? at + 1 : at, item);
  }

  const blockEnd = (l: PronunciationItem[], start: number): number => {
    let end = start + 1;
    while (end < l.length && isPronunciationWord(l[end]!)) end++;
    return end;
  };
  const block = list.slice(from, blockEnd(list, from));
  if (to >= from && to < from + block.length) return list;
  const rest = [...list.slice(0, from), ...list.slice(from + block.length)];
  if (target.id === LOOSE_ID) return insertAt(rest, firstHeading(rest), ...block);

  // A target word stands for the heading that owns it; a loose word for the first heading.
  let heading = rest.findIndex((it) => itemId(it) === target.id);
  while (heading >= 0 && isPronunciationWord(rest[heading]!)) heading--;
  if (heading < 0) return insertAt(rest, firstHeading(rest), ...block);
  return insertAt(rest, target.after ? blockEnd(rest, heading) : heading, ...block);
}
