import { isPrimaryHost, seedOntoRecord, servesSpace, type SpaceInfo, type SpaceSnapshot } from '@chickadee/shared';
import { pushToRenderer } from './mainWindow';
import { getSettings, saveSettings } from './settings';
import type { ServedSnapshot } from '../ipc/channels';

// One writer at a time: the renderer that claimed the records as it loaded, else main, which takes them back when that renderer is gone.

// A Space this PC hosts, or backs up once its owner's ledger grants this PC; a backup serves only behind the standby gate.
export const servedSpaces = () => {
  const { spaces, userId, hostTls } = getSettings();
  return spaces.filter((space) => servesSpace(space, userId, hostTls.fp));
};
/** Whether this PC is the Space's primary host: rank 0 of its ledger, else whichever PC hosts it. */
export const isPrimary = (space: SpaceInfo): boolean => {
  const { userId, hostTls } = getSettings();
  return isPrimaryHost(space.ledger, !!space.hosted, userId, hostTls.fp);
};

export function createServedRecords({ snapshot, reconcile }: { snapshot: (spaceId: string) => SpaceSnapshot | null; reconcile: () => unknown }) {
  let claimed = false;
  // Served Spaces whose sticky state changed since the last flush.
  const dirty = new Set<string>();
  let flushScheduled: ReturnType<typeof setImmediate> | undefined;

  /** What this PC's server holds of each served Space, or of those `ids` name. */
  const snapshots = (ids?: readonly string[]): ServedSnapshot[] =>
    servedSpaces().flatMap((space) => {
      const snap = (!ids || ids.includes(space.id)) && snapshot(space.id);
      return snap ? [{ spaceId: space.id, snap }] : [];
    });

  /** The server's word on a Space onto this PC's own record: sent to the claimed renderer, since it holds the live copy and a save from here would be overwritten by its next one. */
  function flush(): void {
    flushScheduled = undefined;
    const batch = snapshots([...dirty]);
    dirty.clear();
    if (batch.length === 0) return;
    if (claimed) {
      pushToRenderer('chickadee:served-snapshots-changed', batch);
      return;
    }
    const patches = new Map<string, Partial<SpaceInfo>>();
    for (const { spaceId, snap } of batch) {
      const space = getSettings().spaces.find((s) => s.id === spaceId)!;
      const patch = seedOntoRecord(space, snap, isPrimary(space));
      if (patch) patches.set(spaceId, patch);
    }
    if (patches.size === 0) return;
    saveSettings({ spaces: getSettings().spaces.map((space) => ({ ...space, ...patches.get(space.id) })) });
    // Main's own save skips the IPC handler that reconciles, and that reconcile drops a Space whose grant a ledger revoked.
    void reconcile();
  }

  return {
    changed(spaceId: string): void {
      dirty.add(spaceId);
      flushScheduled ??= setImmediate(flush);
    },
    /** The renderer becomes the writer; it gets every served Space's snapshot to catch up. */
    claim(): ServedSnapshot[] {
      claimed = true;
      return snapshots();
    },
    /** Main is the writer again and writes every served Space now: no `changed` says what the renderer missed. */
    release(): void {
      claimed = false;
      for (const space of servedSpaces()) dirty.add(space.id);
      flush();
    },
  };
}
