import { MoveRight } from 'lucide-react';
import { MAX_DISPLAY_NAME_LEN, MAX_MOVED_FROM, clampName, isSpaceKey, moveStatement, type MovedMark, type ServerMessage } from '@chickadee/shared';
import { newSpaceKey } from './chatCrypto';
import { identityOf, signedBy } from './identity';
import { openModal, readOpenModal } from './modals';
import { emit } from './outbox';
import { readSetting, store, writeSetting } from './settings';
import { openSpaceMove, resealNames, sealSpaceMove, sealSpaceRecord } from './spaceCipher';
import { generateSpaceId, isGeneratedSpaceId } from './spaceOps';
import { movedLedger } from './spaceLedger';
import { ownsSpace, readSpace } from './spaceRecord';
import { deleteSpace, isSpaceLive, rekeySpaceSettings, switchSpace } from './spaces';
import { showToast } from './toasts';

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
  const clean = clampName(name, MAX_DISPLAY_NAME_LEN);
  if (!isGeneratedSpaceId(spaceId) || spaceId === fromId || !isSpaceKey(spaceKey) || !clean) return null;
  return { spaceId, spaceKey, name: clean };
}

/** What a mover keeps of the Space it left, with the hand-overs its record holds: a member who missed one is refused on them. */
function markOf(spaceId: string, ownerId: string, sig: string): MovedMark {
  const ownerChain = readSpace(spaceId)?.ownerChain;
  return { spaceId, ownerId, sig, ...(ownerChain ? { ownerChain } : {}) };
}

// New id -> the id it moved from, for this app run: the Space's saved chat logs follow it on its first load.
const movedFrom = new Map<string, string>();

export function spaceMovedFrom(spaceId: string): string | undefined {
  return movedFrom.get(spaceId);
}

/** Whether `spaceId` was moved away from this run: its record is gone, but its saved logs are still to be re-keyed. */
export function movedAway(spaceId: string): boolean {
  return [...movedFrom.values()].includes(spaceId);
}

/** The owner's move of the live Space; nothing happens unless it is still live once sealed. */
export async function moveSpace(name: string): Promise<void> {
  const oldId = readSetting('activeSpaceId');
  const space = readSpace(oldId);
  const clean = clampName(name, MAX_DISPLAY_NAME_LEN);
  if (!oldId || !space?.spaceKey || !ownsSpace(space) || !isSpaceLive(oldId) || !clean) return;
  const move = { spaceId: generateSpaceId(), spaceKey: newSpaceKey(), name: clean };
  const mid = crypto.randomUUID();
  const ownerId = store.getUserId();
  const [sealed, sig] = await Promise.all([sealSpaceMove(mid, move), identityOf(ownerId, readSetting('identitySeed')).sign(moveStatement(oldId))]);
  if (!sealed || !isSpaceLive(oldId)) return;
  emit({ type: 'move-space', mid, ...sealed, sig });
  await applyMove(oldId, move, markOf(oldId, ownerId, sig));
}

export function receiveSpaceMove(msg: Extract<ServerMessage, { type: 'space-moved' }>): Promise<void> {
  const oldId = readSetting('activeSpaceId');
  if (!oldId) return Promise.resolve();
  // openSpaceMove opens only the record owner's move, so the signature checked here is theirs.
  return Promise.all([openSpaceMove(msg), signedBy(msg.userId, moveStatement(oldId), msg.sig)]).then(([opened, signed]) => {
    const move = signed && readSetting('activeSpaceId') === oldId ? parseMove(opened, oldId) : null;
    if (move) return applyMove(oldId, move, markOf(oldId, msg.userId, msg.sig));
    console.warn("space move dropped: not the owner's, unsigned, not ours to open, or the Space moved on");
  });
}

async function applyMove(oldId: string, move: SpaceMove, mark: MovedMark): Promise<void> {
  // Before the switch: the owner's first join signs the new Space's first ledger from this record's bans.
  const from = readSpace(oldId);
  // The verified ledger's bans where it holds them: the record's list is any server's word.
  const names = from?.ledger?.bans ?? from?.bannedUsers;
  const bans = names && from?.spaceKey ? await resealNames(names, { spaceId: oldId, spaceKey: from.spaceKey }, move) : undefined;
  const ledger = from ? await movedLedger(from, move.spaceId, bans ?? []) : undefined;
  const spaces = readSetting('spaces');
  const old = spaces.find((s) => s.id === oldId);
  if (!old || spaces.some((s) => s.id === move.spaceId)) return;
  // The lock stays behind: the new Space's roster starts empty, so it would refuse every member arriving after the owner's first join.
  // Its boxes are bound to the old id and key, so everything is sealed again from what it opened to, and its hand-overs
  // to the old id, so the new Space starts its owner at generation 0; the ledger is signed for the old id and generation,
  // so the owner's carries its grants to one signed for the new id, which its first join seeds there.
  const { pending: _pending, locked: _locked, boxes: _boxes, sealed: _sealed, ownerChain: _chain, ledger: _ledger, ...kept } = old;
  const rooms = kept.rooms.map(({ box: _box, sealed: _roomSealed, ...room }) => room);
  writeSetting('spaces', spaces.flatMap((s) => (s === old ? [{ ...kept, rooms, id: move.spaceId, name: move.name, spaceKey: move.spaceKey, ...(bans ? { bannedUsers: bans } : {}), ...(ledger ? { ledger } : {}) }, s] : [s])));

  rekeySpaceSettings(oldId, move.spaceId);
  movedFrom.set(move.spaceId, oldId);
  writeSetting('movedFromSpaces', [mark, ...readSetting('movedFromSpaces').filter((m) => m.spaceId !== oldId)].slice(0, MAX_MOVED_FROM));
  // Before the switch too: the first join seeds the new server's rooms and banner from these boxes.
  await sealSpaceRecord(move.spaceId);
  switchSpace(move.spaceId, { keepRoom: true });
  const open = readOpenModal();
  if (open?.kind === 'spaceSettings' && open.spaceId === oldId) openModal({ kind: 'spaceSettings', spaceId: move.spaceId });
  deleteSpace(oldId, { keepHistory: true });
  showToast(`Space moved to ${move.name}`, { ms: 4000, icon: MoveRight });
}
