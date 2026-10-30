import { MoveRight } from 'lucide-react';
import { MAX_DISPLAY_NAME_LEN, clampString, isSpaceKey, type ServerMessage } from '@chickadee/shared';
import { newSpaceKey } from './chatCrypto';
import { openModal, readOpenModal } from './modals';
import { emit } from './outbox';
import { readSetting, writeSetting } from './settings';
import { openSpaceMove, resealNames, sealSpaceMove, sealSpaceRecord } from './spaceCipher';
import { generateSpaceId, isGeneratedSpaceId } from './spaceOps';
import { ownsSpace, readSpace } from './spaceRecord';
import { deleteSpace, isSpaceLive, switchSpace } from './spaces';
import { showToast } from './toasts';
import { threadPrefKey } from './whisper';

/**
 * Move to a new Space: the owner mints a new id, key and name and seals them for
 * everyone online, who all move there at once and land back in their room. The
 * old Space refuses every later join, so whoever was offline needs the new code.
 */

interface SpaceMove {
  spaceId: string;
  spaceKey: string;
  name: string;
}

/** What a move opened to, still peer input: only what the owner's own client mints. */
function parseMove(value: unknown, fromId: string): SpaceMove | null {
  if (!value || typeof value !== 'object') return null;
  const { spaceId, spaceKey, name } = value as Record<string, unknown>;
  const clean = clampString(name, MAX_DISPLAY_NAME_LEN);
  if (!isGeneratedSpaceId(spaceId) || spaceId === fromId || !isSpaceKey(spaceKey) || !clean) return null;
  return { spaceId, spaceKey, name: clean };
}

// New id -> the id it moved from, for this app run: the Space's saved chat logs follow it on its first load.
const movedFrom = new Map<string, string>();

export function spaceMovedFrom(spaceId: string): string | undefined {
  return movedFrom.get(spaceId);
}

/** The owner's move of the live Space; nothing happens unless it is still live once sealed. */
export async function moveSpace(name: string): Promise<void> {
  const oldId = readSetting('activeSpaceId');
  const space = readSpace(oldId);
  const clean = clampString(name, MAX_DISPLAY_NAME_LEN);
  if (!oldId || !space?.spaceKey || !ownsSpace(space) || !isSpaceLive(oldId) || !clean) return;
  const move = { spaceId: generateSpaceId(), spaceKey: newSpaceKey(), name: clean };
  const mid = crypto.randomUUID();
  const sealed = await sealSpaceMove(mid, move);
  if (!sealed || !isSpaceLive(oldId)) return;
  emit({ type: 'move-space', mid, ...sealed });
  await applyMove(oldId, move);
}

export function receiveSpaceMove(msg: Extract<ServerMessage, { type: 'space-moved' }>): void {
  const oldId = readSetting('activeSpaceId');
  if (!oldId) return;
  void openSpaceMove(msg).then((opened) => {
    const move = readSetting('activeSpaceId') === oldId ? parseMove(opened, oldId) : null;
    if (move) void applyMove(oldId, move);
    else console.warn("space move dropped: not the owner's, not ours to open, or the Space moved on");
  });
}

async function applyMove(oldId: string, move: SpaceMove): Promise<void> {
  // Before the switch: the owner seeds the new server's ban list from this record on joining.
  const from = readSpace(oldId);
  const bans = from?.bannedUsers && from.spaceKey ? await resealNames(from.bannedUsers, { spaceId: oldId, spaceKey: from.spaceKey }, move) : undefined;
  const spaces = readSetting('spaces');
  const old = spaces.find((s) => s.id === oldId);
  if (!old || spaces.some((s) => s.id === move.spaceId)) return;
  // The lock stays behind: the new Space's roster starts empty, so it would refuse every member arriving after the owner's seed.
  // Its boxes are bound to the old id and key, so everything is sealed again from what it opened to.
  const { identityToken: _token, pending: _pending, locked: _locked, boxes: _boxes, sealed: _sealed, ...kept } = old;
  const rooms = kept.rooms.map(({ box: _box, sealed: _roomSealed, ...room }) => room);
  writeSetting('spaces', spaces.flatMap((s) => (s === old ? [{ ...kept, rooms, id: move.spaceId, name: move.name, spaceKey: move.spaceKey, ...(bans ? { bannedUsers: bans } : {}) }, s] : [s])));

  const shared = readSetting('sharedFolderSpaces')[oldId];
  if (shared) writeSetting('sharedFolderSpaces', { ...readSetting('sharedFolderSpaces'), [move.spaceId]: shared });
  const prefix = threadPrefKey(oldId, '');
  const prefs = Object.entries(readSetting('whisperThreadPrefs'));
  if (prefs.some(([key]) => key.startsWith(prefix))) {
    writeSetting('whisperThreadPrefs', Object.fromEntries(prefs.map(([key, pref]) => [key.startsWith(prefix) ? threadPrefKey(move.spaceId, key.slice(prefix.length)) : key, pref])));
  }

  movedFrom.set(move.spaceId, oldId);
  // Before the switch too: the first join seeds the new server's rooms and banner from these boxes.
  await sealSpaceRecord(move.spaceId);
  switchSpace(move.spaceId, { keepRoom: true });
  const open = readOpenModal();
  if (open?.kind === 'spaceSettings' && open.spaceId === oldId) openModal({ kind: 'spaceSettings', spaceId: move.spaceId });
  deleteSpace(oldId);
  showToast(`Space moved to ${move.name}`, { ms: 4000, icon: MoveRight });
}
