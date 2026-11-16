import { DoorOpen, Download } from 'lucide-react';
import { clampString, isFinalClose, moveStatement, SERVER_CLOSE_CODES, type ServerMessage, type SpaceInfo } from '@chickadee/shared';
import { signedBy } from './identity';
import { closeModal, openModal, readOpenModal } from './modals';
import { pinVerdict, stepsHold } from './ownerPin';
import { playCue, type SfxType } from './sfx';
import { readSetting } from './settings';
import { readSpace } from './spaceRecord';
import { deleteSpace } from './spaces';
import { showToast } from './toasts';

export type RefusalSource =
  | Extract<ServerMessage, { type: 'join-denied' }>
  | Extract<ServerMessage, { type: 'kicked'; scope: 'space' }>
  | { type: 'close'; code: number; reason: string };

export interface Refusal {
  /** `name` is the Space's opened name, or null (sealed or unknown) for "this Space". */
  words: (name: string | null) => string;
  updateRequired: boolean;
  /** Removes the active Space's record: always, or only one no welcome has filled. */
  removes: 'always' | 'unwelcomed';
  /** Keeps the removed Space's saved chat: a kick or ban can be undone (a new invite, an unban), and the history returns with the Space. */
  keepsHistory: boolean;
  cue?: SfxType;
}

const removed = (reason: 'banned' | 'kicked'): Refusal => ({
  words: (n) => `You were ${reason === 'banned' ? 'banned' : 'removed'} from ${n ?? 'this Space'}.`,
  updateRequired: false,
  removes: 'always',
  keepsHistory: true,
  cue: 'kicked',
});

const unwelcomed = (words: string): Refusal => ({ words: () => words, updateRequired: false, removes: 'unwelcomed', keepsHistory: false });

/** Total, so a new denial reason cannot compile undecided. */
const DENIED: { [R in Extract<RefusalSource, { type: 'join-denied' }>['reason']]: Refusal } = {
  // These two are applied only once `confirmDenial` has their owner's word.
  banned: { words: (n) => `You are banned from ${n ?? 'this Space'}.`, updateRequired: false, removes: 'always', keepsHistory: true },
  // Never coming back: the old id refuses every join.
  'space-moved': { words: (n) => `${n ?? 'This Space'} moved · Ask the owner for the new code`, updateRequired: false, removes: 'always', keepsHistory: true },
  'space-locked': unwelcomed('This Space is locked.'),
  'space-full': unwelcomed('This Space is full. Try again once someone leaves.'),
  // The join's proof did not verify: a broken identity on this PC, or a server between us and the one we dialed.
  'identity-conflict': unwelcomed("This server couldn't confirm who you are."),
};

/** Every refusal's verdict in one table, or null for a close that is only a drop to retry. */
export function refusalOf(src: RefusalSource): Refusal | null {
  switch (src.type) {
    case 'join-denied':
      return DENIED[src.reason];
    case 'kicked':
      return removed(src.reason === 'banned' ? 'banned' : 'kicked');
    case 'close': {
      if (!isFinalClose(src.code)) return null;
      if (src.code === SERVER_CLOSE_CODES.outdated) return { ...unwelcomed('This Space needs a newer Chickadee'), updateRequired: true };
      if (src.code === SERVER_CLOSE_CODES.joinSecret) return unwelcomed('Wrong join secret · Ask the Space owner for it');
      // A close reason is at most 123 bytes on the wire.
      const said = clampString(src.reason, 123);
      return unwelcomed(said ? `Signaling server: ${said}` : 'The signaling server refused the connection.');
    }
  }
}

/**
 * A denial's verdict once its owner checks out. A ban or a move removes a Space only when the denial names the owner
 * its record holds, or one its hand-overs lead to (`pinVerdict`), and a move only with that owner's signature, because a
 * server with no record of the Space (a backup, or any server after a restart) is anyone's to claim. A record holding no
 * owner identity key yet trusts the owner the denial names, as it trusts a welcome's. Unconfirmed, a record no welcome
 * filled still goes, as for any refusal; any other is null, a failed attempt, so the walk moves on to the next server.
 */
export async function confirmDenial(spaceId: string, msg: Extract<RefusalSource, { type: 'join-denied' }>): Promise<Refusal | null> {
  const refusal = DENIED[msg.reason];
  if (msg.reason !== 'space-moved' && msg.reason !== 'banned') return refusal;
  const space = readSpace(spaceId);
  const { ownerId, sig } = msg;
  const verdict = ownerId ? pinVerdict(spaceId, space, ownerId, msg.ownerChain ?? []) : null;
  const owned = verdict?.kind === 'same' || verdict?.kind === 'adopt' || (verdict?.kind === 'verify' && (await stepsHold(verdict.steps)));
  if (owned && (msg.reason === 'banned' || (!!sig && (await signedBy(ownerId!, moveStatement(spaceId), sig))))) return refusal;
  return space && neverWelcomed(space) ? { ...refusal, removes: 'unwelcomed' } : null;
}

/** A joined Space no welcome has filled yet: its name and rooms still wait on the server. */
const neverWelcomed = (space: SpaceInfo): boolean =>
  space.rooms.length === 0 && !!space.sealed?.includes('name') && space.boxes?.name === undefined;

/**
 * The cue, and the Space's removal where the verdict removes it. A kick or ban removes the Space, since
 * what is left behind is an empty copy that no longer connects. Coming back takes an invite code, and the
 * removal keeps the identity token, so a ban still holds on the re-add, and the saved chat, which the
 * re-add shows again. A refused first join would leave an empty "Space" whose pasted key stopped
 * waiting; the code pasted again starts clean.
 */
export function applyRefusal(spaceId: string, refusal: Refusal): void {
  if (refusal.cue) playCue(refusal.cue);
  if (spaceId !== readSetting('activeSpaceId')) return;
  const space = readSpace(spaceId);
  if (!space || (refusal.removes === 'unwelcomed' && !neverWelcomed(space))) return;
  deleteSpace(spaceId, { keepHistory: refusal.keepsHistory });
  // A settings target left pointing at a removed Space would still count as an open overlay.
  const open = readOpenModal();
  if (open?.kind === 'spaceSettings' && open.spaceId === spaceId) closeModal();
  // A sealed name is the placeholder or a stale one.
  const notice = refusal.words(space.sealed?.includes('name') ? null : space.name);
  // The record goes, and the lounge's Update button with it.
  showToast(notice, refusal.updateRequired ? { ms: 15_000, icon: DoorOpen, action: UPDATE } : { ms: 4000, icon: DoorOpen });
}

const UPDATE = {
  label: 'Update',
  icon: Download,
  run: () => {
    openModal({ kind: 'about', tab: 'about' });
    window.chickadee?.update?.check();
  },
};
