import { useEffect } from 'react';
import type { ChatBody } from '@chickadee/shared';
import { SPACE_CHAT_KEY } from '../hooks/useChatLog';
import type { Signaling } from '../hooks/useSignaling';
import { lineAad, openInOrder, openLine, publishedWhisperKey, sealLine, spaceLineKey } from './chatCrypto';
import { readCurrentRoom } from './currentRoom';
import { onSettingChange, readSetting, store } from './settings';
import { readSpace } from './spaceRecord';
import { showToast } from './toasts';

/**
 * The Space cipher: what opens and seals a Space's chat lines. It reads the
 * active Space, the current room and the Space key itself, so a caller hands it
 * a wire line or a body and gets one back.
 */

type Line = { mid: string; userId: string; box: string };
type Scope = 'space' | 'room';
/** `race`: the Space moved under the line, so it is not the user's to fix and raises no toast. */
type Failure = 'no-key' | 'wrong-key' | 'race';

const NO_KEY = "This Space's chat is encrypted. Ask the Space owner for a new invite code.";
const WRONG_KEY = "Some messages couldn't be decrypted: they were sent with a different invite code.";

/** One toast per Space connection, however many lines fail to open. */
let toastedFor: string | null = null;

/** A fresh Space connection: its first failure toasts again. */
export function resetUndecryptable(): void {
  toastedFor = null;
}

function report(spaceId: string | null, why: Failure): void {
  if (why === 'race') {
    console.warn('chat line dropped: its Space or room changed while it opened');
    return;
  }
  if (toastedFor === spaceId) return;
  toastedFor = spaceId;
  showToast(why === 'no-key' ? NO_KEY : WRONG_KEY, { ms: 6000 });
}

/** Where a line arrived: delivery checks it is still where the log it would join lives. */
const arrival = (scope: Scope) => ({ spaceId: readSetting('activeSpaceId'), room: scope === 'room' ? readCurrentRoom() : null });
type Arrival = ReturnType<typeof arrival>;
const movedOn = (at: Arrival, scope: Scope): boolean =>
  readSetting('activeSpaceId') !== at.spaceId || (scope === 'room' && readCurrentRoom() !== at.room);

async function open(at: Arrival, scope: Scope, line: Line): Promise<ChatBody | Failure> {
  const channel = scope === 'space' ? SPACE_CHAT_KEY : at.room;
  if (!at.spaceId || !channel) return 'race';
  const spaceKey = readSpace(at.spaceId)?.spaceKey;
  if (!spaceKey) return 'no-key';
  return (await openLine(await spaceLineKey(spaceKey, at.spaceId), lineAad(at.spaceId, channel, line.mid, line.userId), line.box)) ?? 'wrong-key';
}

/** A line that fails to open, or whose Space or room moved on meanwhile, is dropped; only a real failure toasts. */
export function receiveLine(line: Line, scope: Scope, deliver: (body: ChatBody) => void): void {
  const at = arrival(scope);
  openInOrder(open(at, scope, line), (result) => {
    if (movedOn(at, scope)) return;
    if (typeof result === 'string') report(at.spaceId, result);
    else deliver(result);
  });
}

/** `deliver` gets a null for each line that failed, and the whole batch is one failure report. */
export function receiveReplay(lines: readonly Line[], scope: Scope, deliver: (bodies: (ChatBody | null)[]) => void): void {
  const at = arrival(scope);
  openInOrder(Promise.all(lines.map((line) => open(at, scope, line))), (results) => {
    if (movedOn(at, scope)) return;
    const failure = results.find((r) => typeof r === 'string');
    if (failure) report(at.spaceId, failure);
    deliver(results.map((r) => (typeof r === 'string' ? null : r)));
  });
}

/** False, with nothing queued, when there is no Space, channel or key: there is no plaintext fallback. */
export function sendLine(scope: Scope, mid: string, body: ChatBody, send: (box: string) => void): boolean {
  const spaceId = readSetting('activeSpaceId');
  const channel = scope === 'space' ? SPACE_CHAT_KEY : readCurrentRoom();
  const spaceKey = readSpace(spaceId)?.spaceKey;
  if (!spaceId || !channel || !spaceKey) return false;
  const userId = store.getUserId();
  // Through the inbound chain, so two quick lines leave in the order they were typed.
  openInOrder(spaceLineKey(spaceKey, spaceId).then((key) => sealLine(key, lineAad(spaceId, channel, mid, userId), body)), send);
  return true;
}

/** Until whispers open here too: a whisper that failed to open, reported as a line would be. */
export function reportUndecryptable(): void {
  const spaceId = readSetting('activeSpaceId');
  report(spaceId, readSpace(spaceId)?.spaceKey ? 'wrong-key' : 'no-key');
}

/**
 * Publishes our whisper key on the `whisper-state` mirror: peers read Chat off, or no key, as
 * "cannot be whispered". The key is MAC'd under the Space key, so it waits for it, and a
 * settings write that leaves the active Space's (id, key) alone republishes nothing.
 */
export function useWhisperKeyMirror(setMirror: Signaling['setMirror'], enabled: boolean): void {
  useEffect(() => {
    setMirror('whisper-state', { off: !enabled, key: '' });
    if (!enabled) return;
    let published = '';
    let latest = 0;
    const sync = (): void => {
      const spaceId = readSetting('activeSpaceId');
      const spaceKey = readSpace(spaceId)?.spaceKey;
      const userId = store.getUserId();
      const id = spaceId && spaceKey && userId ? `${spaceId}\n${spaceKey}` : '';
      if (id === published) return;
      if (published) setMirror('whisper-state', { off: false, key: '' });
      published = id;
      const mine = ++latest;
      if (!id) return;
      void publishedWhisperKey(spaceKey!, spaceId!, userId).then((key) => {
        if (mine === latest) setMirror('whisper-state', { off: false, key });
      });
    };
    sync();
    const stops = [onSettingChange('spaces', sync), onSettingChange('activeSpaceId', sync)];
    return () => {
      latest++;
      for (const stop of stops) stop();
    };
  }, [setMirror, enabled]);
}
