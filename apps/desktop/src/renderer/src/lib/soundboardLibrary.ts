import type {
  GroupShareState,
  SoundboardEditResult,
  SoundboardIconName,
  SoundboardLibrary,
  SoundboardLibraryClip,
  SoundboardLibraryEdit,
} from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, activeClips, groupShareState } from '@chickadee/shared';
import { readOpenModal } from './modals';
import { createModuleStore, sameFields } from './moduleStore';
import { readSetting, writeSettings } from './settings';
import { normalizeGroupHotkeys, normalizeGroupMidiNotes, positionsByHash } from './soundboardPositions';
import { showToast } from './toasts';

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

/** `at` is the clip hash or group id whose row the message renders under; none means the header. */
export interface SoundboardLibraryNotice {
  text: string;
  title?: string;
  at?: string;
}

export interface SoundboardLibraryStatus {
  /** A pick is being ingested. The native dialog is effectively singleton, so every Add Sound button waits. */
  adding: boolean;
  /** One line per failed file; stays until `clearAddError` or the next pick. */
  addError: { groupId?: string; lines: string[] } | null;
  /** Why the last edit did less than it was asked, e.g. the active cap. */
  notice: SoundboardLibraryNotice | null;
}

const soundboardLibrary = createModuleStore<{ library: SoundboardLibraryView; status: SoundboardLibraryStatus }>(
  {
    library: { clips: [], groups: [], active: [], positions: new Map() },
    status: { adding: false, addError: null, notice: null },
  },
  sameFields,
);
let connected = false;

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
  const gone = new Set(readSoundboardLibrary().groups.map((g) => g.id));
  for (const g of next.groups) gone.delete(g.id);
  if (gone.size > 0) forgetGroups(gone);
  const active = activeClips(next.clips, next.groups);
  soundboardLibrary.write({ ...soundboardLibrary.read(), library: { ...next, active, positions: positionsByHash(active) } });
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
  return soundboardLibrary.subscribe(listener);
}

export function readSoundboardLibrary(): SoundboardLibraryView {
  return soundboardLibrary.read().library;
}

export function readSoundboardLibraryStatus(): SoundboardLibraryStatus {
  return soundboardLibrary.read().status;
}

function setStatus(patch: Partial<SoundboardLibraryStatus>): void {
  const s = soundboardLibrary.read();
  soundboardLibrary.write({ ...s, status: { ...s.status, ...patch } });
}

const NOTICE_MS = 3000;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** A new message restarts its timer, as showToast does. */
function flash(notice: SoundboardLibraryNotice): void {
  clearTimeout(noticeTimer);
  setStatus({ notice });
  noticeTimer = setTimeout(() => setStatus({ notice: null }), NOTICE_MS);
}

export function clearAddError(): void {
  if (readSoundboardLibraryStatus().addError) setStatus({ addError: null });
}

/** Asks main for nothing while the soundboard is off, and reports whatever `noticeFor` makes of the answer. */
function edit(change: SoundboardLibraryEdit, noticeFor?: (result: SoundboardEditResult) => SoundboardLibraryNotice | null): void {
  if (!readSetting('soundboardEnabled')) return;
  void window.chickadee?.soundboard.edit(change).then((result) => {
    const notice = noticeFor?.(result);
    if (notice) flash(notice);
  });
}

export const ACTIVE_CAP_REASON = `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip slots are in use. Deactivate or remove a sound first.`;

const CAP_NOTICE: SoundboardLibraryNotice = {
  text: `${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit reached`,
  title: ACTIVE_CAP_REASON,
};

export const removeClip = (hash: string): void => edit({ type: 'remove-clip', hash });

export const createGroup = (name: string): void =>
  edit({ type: 'create-group', name }, (r) =>
    r.ok ? null : { text: r.error === 'too-many-groups' ? "You've reached the group limit." : 'Enter a group name.' },
  );

export const renameGroup = (id: string, name: string): void =>
  edit({ type: 'rename-group', id, name }, (r) => (r.ok ? null : { text: 'Enter a group name.', at: id }));

export const deleteGroup = (id: string, withClips = false): void =>
  edit({ type: 'delete-group', id, ...(withClips ? { withClips } : {}) });

export const setClipShared = (hash: string, shared: boolean): void =>
  edit({ type: 'set-clip-shared', hash, shared }, (r) => (r.error === 'too-many-active-clips' ? { ...CAP_NOTICE, at: hash } : null));

/**
 * A group that did not fit whole is a partial success, so the message says what didn't fit, not what went wrong. Only
 * Settings draws a notice, and a group key or the panel's chip works with it closed, where a toast says it instead.
 */
const setGroupShared = (id: string, shared: boolean): void =>
  edit({ type: 'set-group-shared', id, shared }, (r) => {
    if (!r.skipped) return null;
    const clips = `${r.skipped} clip${r.skipped === 1 ? '' : 's'}`;
    const text = `${clips} skipped (${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit)`;
    if (readOpenModal()?.kind === 'settings') {
      return { at: id, text, title: `${clips} could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.` };
    }
    showToast(text, { info: true });
    return null;
  });

export const moveClip = (hash: string, groupId: string, beforeHash: string | null): void =>
  edit({ type: 'move-clip', hash, groupId, beforeHash });

export const reorderGroup = (id: string, beforeId: string | null): void =>
  edit({ type: 'reorder-group', id, beforeId });

export const renameClip = (hash: string, name: string): void =>
  edit({ type: 'rename-clip', hash, name }, (r) => (r.ok ? null : { text: 'Enter a sound name.', at: hash }));

/** One clip's row, or the group row when several were set at once. */
function appearanceAnchor(hashes: readonly string[]): string | undefined {
  return hashes.length === 1 ? hashes[0] : readSoundboardLibrary().clips.find((c) => c.hash === hashes[0])?.groupId;
}

export const setClipIcon = (hashes: readonly string[], icon: SoundboardIconName | null): void =>
  edit({ type: 'set-clip-icon', hashes, icon }, (r) => (r.ok ? null : { text: "Couldn't set that icon.", at: appearanceAnchor(hashes) }));

export const setClipColor = (hashes: readonly string[], color: string | null): void =>
  edit({ type: 'set-clip-color', hashes, color }, (r) => (r.ok ? null : { text: "Couldn't set that color.", at: appearanceAnchor(hashes) }));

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
  setGroupShared(id, groupToggleTurnsOn(groupShareState(readSoundboardLibrary().clips, id)));
}

/** The top bank the panel currently shows: the first group holding an active clip, or undefined for main's first group. */
export function panelAddTarget(lib: SoundboardLibrary = readSoundboardLibrary()): string | undefined {
  return lib.groups.find((g) => lib.clips.some((c) => c.groupId === g.id && c.shared))?.id;
}

function ingest(
  groupId: string | undefined,
  activate: boolean | undefined,
  pick: () => Promise<{ errors: string[]; capped: number }> | undefined,
): void {
  if (!readSetting('soundboardEnabled') || !readSetting('soundboardCustomEnabled') || readSoundboardLibraryStatus().adding) return;
  const picking = pick();
  if (!picking) return;
  setStatus({ adding: true, addError: null });
  void picking.then(({ errors, capped }) => {
    setStatus({ adding: false, ...(errors.length ? { addError: { groupId, lines: errors } } : {}) });
    if (activate && capped > 0) {
      showToast(`${capped} clip${capped === 1 ? '' : 's'} added inactive (${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit)`, { info: true });
    }
  });
}

/** Opens the native picker and ingests into `groupId` (the first group if omitted); `activate` lands each clip active. */
export const addFiles = (groupId?: string, activate?: boolean): void =>
  ingest(groupId, activate, () => window.chickadee?.soundboard.addFiles(groupId, activate));

/** The same ingest, skipping the picker, for files dropped straight onto a group. */
export const addFilesFromPaths = (paths: string[], groupId?: string, activate?: boolean): void => {
  if (paths.length > 0) ingest(groupId, activate, () => window.chickadee?.soundboard.addFilesFromPaths(paths, groupId, activate));
};

/** OS drops carry File objects; the ingest path needs real filesystem paths. */
export function addDroppedFiles(files: FileList, groupId?: string, activate?: boolean): void {
  const paths: string[] = [];
  for (const file of Array.from(files)) {
    const path = window.chickadee?.getPathForFile(file);
    if (path) paths.push(path);
  }
  addFilesFromPaths(paths, groupId, activate);
}
