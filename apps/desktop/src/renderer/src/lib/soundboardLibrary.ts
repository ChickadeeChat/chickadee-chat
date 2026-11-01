import type {
  GroupShareState,
  SoundboardEditResult,
  SoundboardIconName,
  SoundboardLibrary,
  SoundboardLibraryClip,
  SoundboardLibraryEdit,
} from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, activeClips, groupShareState } from '@chickadee/shared';
import { readSetting, writeSettings } from './settings';
import { normalizeGroupHotkeys, normalizeGroupMidiNotes, positionsByHash } from './soundboardPositions';

/**
 * The user's own library as the renderer holds it: one module-level mirror of
 * main's copy (main/soundboardLibrary.ts), and the edits made to it. The panel,
 * the hotkeys, the MIDI pads and the sounds manager read the same copy and edit
 * through the same functions, so none of them needs the library handed down.
 */

export interface SoundboardLibraryView extends SoundboardLibrary {
  /** Clips marked shared, in display order: trigger position N plays `active[N]`. Its identity moves only with the library. */
  active: SoundboardLibraryClip[];
  /** Trigger position per active clip hash (`positionsByHash`); its identity moves only with the library. */
  positions: Map<string, number>;
}

export type SoundboardLibraryNotice = string | { text: string; title?: string };

export interface SoundboardLibraryStatus {
  /** A pick is being ingested. The native dialog is effectively singleton, so every Add Sound button waits. */
  adding: boolean;
  addError: string | null;
  /** Why the last edit did less than it was asked, e.g. the active cap. */
  notice: SoundboardLibraryNotice | null;
}

let library: SoundboardLibraryView = { clips: [], groups: [], active: [], positions: new Map() };
let status: SoundboardLibraryStatus = { adding: false, addError: null, notice: null };
const listeners = new Set<() => void>();
let connected = false;

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * A group's key, pad and collapsed state are settings keyed by its id, so they
 * go when the group does, whoever deleted it. Diffed against the last library
 * main sent rather than against the settings: the mirror starts with no groups,
 * so main's first answer can never look like a deletion.
 */
function forgetGroups(gone: ReadonlySet<string>): void {
  const kept = <T>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([id]) => !gone.has(id)));
  const hotkeys = normalizeGroupHotkeys(readSetting('soundboardGroupHotkeys'));
  const notes = normalizeGroupMidiNotes(readSetting('soundboardGroupMidiNotes'));
  const collapsed = readSetting('soundboardCollapsedGroups');
  const patch = {
    ...(Object.keys(hotkeys).some((id) => gone.has(id)) ? { soundboardGroupHotkeys: kept(hotkeys) } : {}),
    ...(Object.keys(notes).some((id) => gone.has(id)) ? { soundboardGroupMidiNotes: kept(notes) } : {}),
    ...(Array.isArray(collapsed) && collapsed.some((id) => gone.has(id))
      ? { soundboardCollapsedGroups: collapsed.filter((id) => !gone.has(id)) }
      : {}),
  };
  if (Object.keys(patch).length > 0) writeSettings(patch);
}

function receive(next: SoundboardLibrary): void {
  const gone = new Set(library.groups.map((g) => g.id));
  for (const g of next.groups) gone.delete(g.id);
  if (gone.size > 0) forgetGroups(gone);
  const active = activeClips(next.clips, next.groups);
  library = { ...next, active, positions: positionsByHash(active) };
  notify();
}

/** Listed once when the first reader subscribes, then kept current by every commit main pushes. */
function connect(): void {
  const bridge = window.chickadee?.soundboard;
  if (connected || !bridge) return;
  connected = true;
  void bridge.listLibrary().then(receive);
  bridge.onLibraryChanged(receive);
}

export function subscribeSoundboardLibrary(listener: () => void): () => void {
  connect();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readSoundboardLibrary(): SoundboardLibraryView {
  return library;
}

export function readSoundboardLibraryStatus(): SoundboardLibraryStatus {
  return status;
}

function setStatus(patch: Partial<SoundboardLibraryStatus>): void {
  status = { ...status, ...patch };
  notify();
}

const NOTICE_MS = 3000;
const noticeTimers: Partial<Record<'addError' | 'notice', ReturnType<typeof setTimeout>>> = {};

/** A new message restarts its timer, as showToast does. */
function flash(key: 'addError' | 'notice', message: string | SoundboardLibraryNotice): void {
  clearTimeout(noticeTimers[key]);
  setStatus({ [key]: message } as Partial<SoundboardLibraryStatus>);
  noticeTimers[key] = setTimeout(() => setStatus({ [key]: null }), NOTICE_MS);
}

/** Asks main for nothing while the soundboard is off, and reports whatever `noticeFor` makes of the answer. */
function edit(change: SoundboardLibraryEdit, noticeFor?: (result: SoundboardEditResult) => SoundboardLibraryNotice | null): void {
  if (!readSetting('soundboardEnabled')) return;
  void window.chickadee?.soundboard.edit(change).then((result) => {
    const notice = noticeFor?.(result);
    if (notice) flash('notice', notice);
  });
}

const CAP_NOTICE: SoundboardLibraryNotice = {
  text: `${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit reached`,
  title: `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip slots are in use. Deactivate or remove a sound first.`,
};

export const removeClip = (hash: string): void => edit({ type: 'remove-clip', hash });

export const createGroup = (name: string): void =>
  edit({ type: 'create-group', name }, (r) =>
    r.ok ? null : r.error === 'too-many-groups' ? "You've reached the group limit." : 'Enter a group name.',
  );

export const renameGroup = (id: string, name: string): void =>
  edit({ type: 'rename-group', id, name }, (r) => (r.ok ? null : 'Enter a group name.'));

export const deleteGroup = (id: string, withClips = false): void =>
  edit({ type: 'delete-group', id, ...(withClips ? { withClips } : {}) });

export const setClipShared = (hash: string, shared: boolean): void =>
  edit({ type: 'set-clip-shared', hash, shared }, (r) => (r.error === 'too-many-active-clips' ? CAP_NOTICE : null));

/** A group that did not fit whole is a partial success, so the notice says what didn't fit, not what went wrong. */
const setGroupShared = (id: string, shared: boolean): void =>
  edit({ type: 'set-group-shared', id, shared }, (r) =>
    r.skipped
      ? {
          text: `${r.skipped} clip${r.skipped === 1 ? '' : 's'} skipped (${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit)`,
          title: `${r.skipped} clip${r.skipped === 1 ? '' : 's'} could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.`,
        }
      : null,
  );

export const moveClip = (hash: string, groupId: string, beforeHash: string | null): void =>
  edit({ type: 'move-clip', hash, groupId, beforeHash });

export const reorderGroup = (id: string, beforeId: string | null): void =>
  edit({ type: 'reorder-group', id, beforeId });

export const renameClip = (hash: string, name: string): void =>
  edit({ type: 'rename-clip', hash, name }, (r) => (r.ok ? null : 'Enter a sound name.'));

export const setClipIcon = (hashes: readonly string[], icon: SoundboardIconName | null): void =>
  edit({ type: 'set-clip-icon', hashes, icon }, (r) => (r.ok ? null : "Couldn't set that icon."));

export const setClipColor = (hashes: readonly string[], color: string | null): void =>
  edit({ type: 'set-clip-color', hashes, color }, (r) => (r.ok ? null : "Couldn't set that color."));

/**
 * Only a fully-inactive group turns ON; an active or partial one turns off, the
 * way a tri-state checkbox does, since the control reads as one switch and "some
 * are on" is nearer on than off. Decided here once, for the manager's button,
 * the panel's chips and a group's key or pad; the edit does whatever it is told.
 */
export function groupToggleTurnsOn(state: GroupShareState): boolean {
  return state === 'none';
}

export function toggleGroup(id: string): void {
  setGroupShared(id, groupToggleTurnsOn(groupShareState(library.clips, id)));
}

function ingest(pick: () => Promise<{ errors: string[] }> | undefined): void {
  if (!readSetting('soundboardEnabled') || !readSetting('soundboardCustomEnabled') || status.adding) return;
  const picking = pick();
  if (!picking) return;
  setStatus({ adding: true });
  void picking.then(({ errors }) => {
    setStatus({ adding: false });
    if (errors.length) flash('addError', errors.join('\n'));
  });
}

/** Opens the native picker and ingests into `groupId` (the first group if omitted). */
export const addFiles = (groupId?: string): void => ingest(() => window.chickadee?.soundboard.addFiles(groupId));

/** The same ingest, skipping the picker, for files dropped straight onto a group. */
export const addFilesFromPaths = (paths: string[], groupId?: string): void => {
  if (paths.length > 0) ingest(() => window.chickadee?.soundboard.addFilesFromPaths(paths, groupId));
};
