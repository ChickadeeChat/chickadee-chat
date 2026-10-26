export interface TileVideo {
  id: string;
  /** The camera is on, watched or not: an unwatched camera still shows its Watch placeholder. */
  video: boolean;
}

/**
 * Which room tiles the two Layout switches hide; our own tile is `'self'`.
 * Tiles without video hide only while some tile has video, and our own only
 * while another tile stays, so neither switch can empty the room.
 */
export function hiddenTileIds({
  selfVideo,
  peers,
  showOwnTile,
  showNonVideoTiles,
}: {
  selfVideo: boolean;
  peers: readonly TileVideo[];
  showOwnTile: boolean;
  showNonVideoTiles: boolean;
}): Set<string> {
  const hidden = new Set<string>();
  if (!showNonVideoTiles && (selfVideo || peers.some((p) => p.video))) {
    if (!selfVideo) hidden.add('self');
    for (const p of peers) if (!p.video) hidden.add(p.id);
  }
  if (!showOwnTile && peers.some((p) => !hidden.has(p.id))) hidden.add('self');
  return hidden;
}
