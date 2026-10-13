const MAX_RECENT_CLIPS = 25;

let recents: string[] = [];

/** Memory only: recents last one app run. */
export function noteRecentClip(ref: string): void {
  recents = [ref, ...recents.filter((r) => r !== ref)].slice(0, MAX_RECENT_CLIPS);
}

/** Clip refs, most recent first. */
export function recentClipRefs(): readonly string[] {
  return recents;
}

export function resetRecentClips(): void {
  recents = [];
}
