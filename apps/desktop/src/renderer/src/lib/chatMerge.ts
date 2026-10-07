import { MAX_MESSAGES, type ChatMessage } from './chatTypes';

/**
 * Two logs of one channel as one: a duplicate id keeps its first copy (a
 * restored log written before ids were unique can hold collisions, and a replay
 * repeats what a restore already has), and `at` orders them, since a replay can
 * land on either side of a disk restore. The sort is stable, so equal stamps
 * keep the order given.
 */
export function mergeChatMessages(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((m) => !seen.has(m.id) && seen.add(m.id) !== undefined)
    .sort((x, y) => x.at - y.at)
    .slice(-MAX_MESSAGES);
}
