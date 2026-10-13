/** Lines used by flex-wrap's greedy packing of `widths` (a chip wider than the line takes a line of its own). */
function linesUsed(widths: readonly number[], lineWidth: number, gap: number): number {
  if (widths.length === 0) return 0;
  let lines = 1;
  let used = 0;
  for (const w of widths) {
    if (used > 0 && used + gap + w > lineWidth) {
      lines++;
      used = w;
    } else {
      used += used > 0 ? gap + w : w;
    }
  }
  return lines;
}

/** How many leading chips to show: all when they fit in `maxLines`, else the most that leave room for a trailing "+N" chip. */
export function fitChips(widths: readonly number[], lineWidth: number, gap: number, moreWidth: number, maxLines = 3): number {
  if (linesUsed(widths, lineWidth, gap) <= maxLines) return widths.length;
  for (let k = widths.length - 1; k > 0; k--) {
    if (linesUsed([...widths.slice(0, k), moreWidth], lineWidth, gap) <= maxLines) return k;
  }
  return 0;
}
