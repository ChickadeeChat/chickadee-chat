import { useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { NonMirrorMessage, PeerId } from '@chickadee/shared';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { batchFileIo, claimDestination, openSaveIo, releaseDestination } from '../lib/saveIo';
import { MAX_QUEUED_OFFERS_PER_SENDER, declinesOffer } from '../lib/filePolicy';
import { trustedSenders } from '../lib/personLists';
import { readSetting, store } from '../lib/settings';
import { notify } from '../lib/notify';
import { playCue } from '../lib/sfx';
import { allowsDirectLink } from '../lib/spaceCipher';
import { downloadLimit } from '../lib/transferLimits';
import type { TransferCardStore, TransferHooks } from './useTransferCards';
import type { IncomingOffer } from './useFileTransfers';
import type { PushPull } from './useFileSend';

export interface FileReceiveArgs {
  store: TransferCardStore;
  send: (message: NonMirrorMessage) => void;
  pull: PushPull;
  windowFocusedRef: RefObject<boolean>;
}

export interface FileReceive {
  /** Head of the offer queue, or null while a native dialog is open. */
  incomingOffer: IncomingOffer | null;
  /** `onReceiving` runs only once the destination is claimed and the receive starts. */
  acceptIncoming: (onReceiving?: (offer: IncomingOffer) => void) => void;
  declineIncoming: () => void;
  /** Route a fresh offer: declined if "Who can send me files" refuses it, else trusted senders skip the prompt. */
  receiveOffer: (offer: IncomingOffer) => void;
  /** Consume the sender's cancel for a still-queued offer. False = not ours. */
  handleSenderCancel: (id: string, from: PeerId) => boolean;
}

type FileTransferBridge = Window['chickadee']['fileTransfer'];

/** The offer toast's buttons, by index: 0 saves without a dialog, 1 declines. */
const OFFER_ACTIONS = ['Save', 'Decline'];

/** Where an offer lands: its one file's save, or its batch's folder. */
function claimFor(bridge: FileTransferBridge, offer: IncomingOffer, ask: boolean) {
  return claimDestination(bridge, offer.transferId, { single: !offer.files, ask, name: offer.name, bytes: offer.size });
}

interface OfferEntry {
  offer: IncomingOffer;
  state: 'waiting' | 'claiming' | 'dialog';
  cancelled: boolean;
}

/** Every offer from arrival until its receive starts or it is declined; holds no IO. */
function createOfferQueue() {
  let entries: OfferEntry[] = [];
  const listeners = new Set<() => void>();
  const change = (next: OfferEntry[]): void => {
    entries = next;
    listeners.forEach((l) => l());
  };
  const find = (id: string) => entries.find((e) => e.offer.transferId === id);
  const without = (entry: OfferEntry) => entries.filter((e) => e !== entry);
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    head(): IncomingOffer | null {
      if (entries.some((e) => e.state === 'dialog')) return null;
      return entries.find((e) => e.state === 'waiting')?.offer ?? null;
    },
    has: (id: string): boolean => find(id) !== undefined,
    add(offer: IncomingOffer, claiming: boolean): boolean {
      if (entries.filter((e) => e.offer.fromPeerId === offer.fromPeerId).length >= MAX_QUEUED_OFFERS_PER_SENDER) return false;
      change([...entries, { offer, state: claiming ? 'claiming' : 'waiting', cancelled: false }]);
      return true;
    },
    claim(id: string, dialog: boolean): IncomingOffer | null {
      const entry = find(id);
      if (entry?.state !== 'waiting' || (dialog && entries.some((e) => e.state === 'dialog'))) return null;
      entry.state = dialog ? 'dialog' : 'claiming';
      change([...entries]);
      return entry.offer;
    },
    /** The claim came back: false when the sender took the offer back meanwhile. */
    endClaim(id: string, next: 'leave' | 'requeue'): boolean {
      const entry = find(id);
      if (!entry) return false;
      if (entry.cancelled || next === 'leave') {
        change(without(entry));
        return !entry.cancelled;
      }
      entry.state = 'waiting';
      change([...without(entry), entry]);
      return true;
    },
    remove(id: string): IncomingOffer | null {
      const entry = find(id);
      if (entry?.state !== 'waiting') return null;
      change(without(entry));
      return entry.offer;
    },
    senderCancel(id: string, from: PeerId): boolean {
      const entry = find(id);
      if (entry?.offer.fromPeerId !== from) return false;
      if (entry.state === 'waiting') change(without(entry));
      else entry.cancelled = true;
      return true;
    },
  };
}

const withdrawToast = (id: string): void => window.chickadee?.notifications.close(id);

const noRoom = (offer: IncomingOffer): string => `Not enough disk space (${formatBytes(offer.size)} needed)`;

/**
 * The receiving half: the one-at-a-time offer prompt, the trusted-sender
 * auto-accept, and accepting by pulling the offer's files to disk through main.
 *
 * A trusted sender skips the prompt; any failure to start the dialog-less save
 * falls back to the normal prompt, NEVER a silent decline.
 */
export function useFileReceive(args: FileReceiveArgs): FileReceive {
  const { store: cards, send, pull, windowFocusedRef } = args;
  const { open } = cards;

  const [queue] = useState(createOfferQueue);
  const incomingOffer = useSyncExternalStore(queue.subscribe, queue.head);

  const decline = useCallback(
    (offer: IncomingOffer) => send({ type: 'file-cancel', to: offer.fromPeerId, transferId: offer.transferId }),
    [send],
  );

  const openReceiveCard = useCallback(
    (offer: IncomingOffer, hooks?: TransferHooks) =>
      open(
        {
          id: offer.transferId,
          direction: 'receive',
          peerName: offer.fromName,
          fileName: offer.files ? offer.files[0].name : offer.name,
          size: offer.size,
          bytesDone: 0,
          rateBps: 0,
          status: 'connecting',
          ...(offer.files ? { fileIndex: 0, fileCount: offer.files.length } : {}),
        },
        hooks,
      ),
    [open],
  );

  /**
   * Accepts by pulling the offer from the session it came from. Main already
   * holds the destination: the open save for a single file, the authorized
   * folder for a batch.
   */
  const startReceive = useCallback(
    (offer: IncomingOffer, bridge: FileTransferBridge) => {
      const { transferId: id, files, size } = offer;
      let requestId: string | undefined;
      const card = openReceiveCard(offer, {
        // However the card settled, a cancel included, its request ends with it.
        settled: () => {
          if (requestId) pull.cancel(requestId);
          if (files) void bridge.releaseBatch(id).catch(() => undefined);
        },
      });
      requestId = pull.request({
        to: offer.fromPeerId,
        body: { transferId: id },
        payloads: files
          ? files.map((f, index) => ({ size: f.size, io: batchFileIo(bridge, id, index, f.name) }))
          : [{ size, io: openSaveIo(bridge, id) }],
        rateLimit: downloadLimit,
        on: {
          progress: card.progress,
          payload: (index) => {
            const next = files?.[index + 1];
            if (next) card.patch({ fileIndex: index + 1, fileName: next.name });
          },
          done: () => card.settle('done', { bytesDone: size, canReveal: true }),
          fail: (failure) =>
            failure.kind === 'declined'
              ? card.settle('cancelled')
              : card.settle('error', {
                  error: failure.kind === 'timeout' ? `${offer.fromName} did not respond` : failure.reason,
                }),
        },
      });
    },
    [pull, openReceiveCard],
  );

  /** Cue, plus a toast while unfocused, for an offer waiting at the manual prompt. */
  const announce = useCallback((offer: IncomingOffer) => {
    playCue('file-offer');
    if (!windowFocusedRef.current) {
      notify(
        'transfer',
        'Incoming file',
        offer.files
          ? `${offer.fromName} wants to send you ${offer.files.length} files (${formatBytes(offer.size)})`
          : `${offer.fromName} wants to send you ${offer.name} (${formatBytes(offer.size)})`,
        { id: offer.transferId, actions: OFFER_ACTIONS },
      );
    }
  }, []);

  /**
   * Trusted-sender path, and the offer toast's Save: claim the dialog-less
   * save, then accept without prompting. Any failure puts the offer at the back
   * of the manual prompt's line (never a silent decline), a lack of room
   * included: its Save As can pick another drive. Its toast offers no Save, which
   * would only fail the same way, and says why, because a press reveals no window.
   */
  const autoClaim = useCallback(
    async (offer: IncomingOffer) => {
      const id = offer.transferId;
      const bridge = window.chickadee?.fileTransfer;
      const claim = bridge ? await claimFor(bridge, offer, false) : 'refused';
      if (!bridge || claim !== 'ok') {
        if (!queue.endClaim(id, 'requeue')) return;
        playCue('transfer-failed');
        if (!windowFocusedRef.current) {
          notify(
            'transfer',
            `Couldn't save ${offer.files ? `${offer.files.length} files` : offer.name}`,
            `${claim === 'full' ? `${noRoom(offer)} · ` : ''}Open Chickadee to choose a folder`,
            { id },
          );
        }
        return;
      }
      if (!queue.endClaim(id, 'leave')) {
        releaseDestination(bridge, id, !offer.files);
        return;
      }
      startReceive(offer, bridge);
      // The toast is the only sign it began, but only while the progress card can't be seen.
      if (!windowFocusedRef.current) {
        notify(
          'transfer',
          'Receiving files',
          offer.files
            ? `Receiving ${offer.files.length} files from ${offer.fromName} (${formatBytes(offer.size)})`
            : `Receiving ${offer.name} from ${offer.fromName} (${formatBytes(offer.size)})`,
        );
      }
    },
    [queue, startReceive],
  );

  const acceptIncoming = useCallback(
    (onReceiving?: (offer: IncomingOffer) => void) => {
      const offer = queue.head();
      if (!offer || !queue.claim(offer.transferId, true)) return;
      void (async () => {
        const id = offer.transferId;
        const bridge = window.chickadee?.fileTransfer;
        // Behind the native dialog: Save As for a single file, one folder pick for a batch.
        const claim = bridge ? await claimFor(bridge, offer, true) : 'refused';
        if (!queue.endClaim(id, 'leave')) {
          // Sender gave up while our dialog was open: drop whatever authorization we just acquired.
          if (bridge && claim === 'ok') releaseDestination(bridge, id, !offer.files);
          withdrawToast(id);
        } else if (bridge && claim === 'ok') {
          startReceive(offer, bridge);
          withdrawToast(id);
          onReceiving?.(offer);
        } else {
          // A closed dialog (or no preload bridge) declines, and so does a
          // destination short of room, on a card that says so.
          decline(offer);
          withdrawToast(id);
          if (claim === 'full') {
            openReceiveCard(offer).settle('error', { error: noRoom(offer) });
          }
        }
      })();
    },
    [queue, decline, startReceive, openReceiveCard],
  );

  const declineIncoming = useCallback(() => {
    const offer = queue.head();
    if (!offer) return;
    queue.remove(offer.transferId);
    decline(offer);
    withdrawToast(offer.transferId);
  }, [queue, decline]);

  const receiveOffer = useCallback(
    (offer: IncomingOffer) => {
      if (queue.has(offer.transferId) || cards.has(offer.transferId)) return;
      if (!allowsDirectLink(offer.fromPeerId)) {
        decline(offer);
        return;
      }
      const trusted = offer.fromUserId !== '' && trustedSenders.has(offer.fromUserId);
      if (declinesOffer(readSetting('incomingFiles'), trusted)) {
        decline(offer);
        return;
      }
      const auto = trusted && store.getAutoAcceptEnabled();
      if (!queue.add(offer, auto)) {
        decline(offer);
        return;
      }
      if (auto) void autoClaim(offer);
      else announce(offer);
    },
    [queue, cards, decline, autoClaim, announce],
  );

  useEffect(
    () =>
      window.chickadee?.notifications.onAction((id, action) => {
        if (typeof action !== 'number') return;
        // An offer at its dialog or mid-claim is already being decided.
        const offer = action === 0 ? queue.claim(id, false) : queue.remove(id);
        if (!offer) return;
        withdrawToast(id);
        if (action === 0) void autoClaim(offer);
        else decline(offer);
      }),
    [queue, autoClaim, decline],
  );

  const handleSenderCancel = useCallback(
    (id: string, from: PeerId): boolean => {
      if (!queue.senderCancel(id, from)) return false;
      withdrawToast(id);
      return true;
    },
    [queue],
  );

  return {
    incomingOffer,
    acceptIncoming,
    declineIncoming,
    receiveOffer,
    handleSenderCancel,
  };
}
