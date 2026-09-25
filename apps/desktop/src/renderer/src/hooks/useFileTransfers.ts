import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  sanitizeSaveFileName,
  type NonMirrorMessage,
  type PeerId,
  type SpacePresence,
} from '@chickadee/shared';
import type { MessageListener } from './useSignaling';
import type { TransferStatus } from '../webrtc/fileTransferPolicy';
import { createPull } from '../webrtc/pull';
import type { DownloadItem } from '../lib/sharedFolderCatalog';
import {
  CATALOG_CONCURRENCY,
  MAX_QUEUED_SERVES,
  REQUEST_IDLE_TIMEOUT_MS,
  SERVE_CONCURRENCY,
  audienceFor,
  noticeTargets,
  trustedViewerIds,
} from '../lib/sharedFolderPolicy';
import { useTransferCards, type TransferCard } from './useTransferCards';
import { useFileSend } from './useFileSend';
import { useFileReceive } from './useFileReceive';
import { useSetting } from './useSetting';
import { useSharedFolderFetch, type CatalogResult } from './useSharedFolderFetch';
import { useSharedFolderNotices } from './useSharedFolderNotices';
import { useSharedFolderServe, type SharedFolderGrant, type SharedFolderServe } from './useSharedFolderServe';

export type { TransferCard } from './useTransferCards';

/** An inbound file-offer awaiting the user's accept/decline (drives the Modal). */
export interface IncomingOffer {
  transferId: string;
  fromPeerId: PeerId;
  /** Sender's stable userId ('' when presence couldn't resolve it — hides the trust checkbox). */
  fromUserId: string;
  fromName: string;
  /** Single file's name / the batch's first file name. */
  name: string;
  /** Total bytes (batches: recomputed sum, not the wire summary). */
  size: number;
  /** Present = multi-file batch. */
  files?: { name: string; size: number }[];
}

export interface FileTransfersArgs {
  spacePresence: SpacePresence[];
  send: (message: NonMirrorMessage) => void;
  subscribe: (listener: MessageListener) => () => void;
  iceServers: RTCIceServer[];
  /** Gates the incoming-offer notification (only fired while unfocused). */
  windowFocused: boolean;
  /** Fired once per transfer/batch reaching a terminal status (for the done/failed SFX cue). */
  onSettled?: (status: TransferStatus) => void;
  selfUserId: string;
  /** This client's session while connected, '' otherwise. */
  selfSessionId: string;
  currentSpaceId: string | null;
  /** Sharing is on and main reports the folder ready. */
  sharingLive: boolean;
  /** The current Space's owner switched shared folders off. */
  spaceOff: boolean;
}

export interface FileTransfers {
  transfers: TransferCard[];
  /** Head of the incoming-offer queue (one prompt at a time), or null. */
  incomingOffer: IncomingOffer | null;
  /** Send file(s) to a space member; more than one file becomes a batch. */
  sendFilesTo: (userId: string, files: File[]) => void;
  acceptIncoming: () => void;
  declineIncoming: () => void;
  cancel: (transferId: string) => void;
  dismiss: (transferId: string) => void;
  showInFolder: (transferId: string) => void;
  /** Sessions of hosts that made this client a Trusted Folder Viewer. */
  grantedSessions: ReadonlySet<PeerId>;
  loadCatalog: (hostUserId: string) => Promise<CatalogResult>;
  download: (hostUserId: string, hostName: string, items: DownloadItem[], label: string) => void;
  retry: (transferId: string) => void;
}

/**
 * Composes the card store with every flow (pushes both ways, and the shared
 * folder's pulls, serves and notices) and owns the signaling dispatch, which
 * belongs to none of them: `file-signal` resolves against links from both push
 * halves, `file-cancel` can name a queued offer or a live card, and the shared
 * folder's three pull messages go to its one pull, which serves both directions.
 *
 * One dedicated WebRTC link per TRANSFER, carrying all of its files in
 * lock-step: a batch connects once, keyed by the batch id, and the first
 * failure ends the rest.
 *
 * Handshake messages address the session ids captured at offer time, so a peer
 * reconnecting mid-handshake times out by design (accepted). An already-open
 * DataChannel is unaffected by signaling churn — the point of the dedicated link.
 */
export function useFileTransfers(args: FileTransfersArgs): FileTransfers {
  const { send, subscribe, iceServers, onSettled, selfUserId, selfSessionId, currentSpaceId, sharingLive, spaceOff } = args;

  // Mirrored so the once-attached subscribe handler and async flows read fresh
  // values without re-subscribing (useStageSpotlight's peersRef pattern).
  const spacePresenceRef = useRef(args.spacePresence);
  spacePresenceRef.current = args.spacePresence;
  const windowFocusedRef = useRef(args.windowFocused);
  windowFocusedRef.current = args.windowFocused;

  const cards = useTransferCards({ onSettled });
  const { transfers, transfersRef, linksRef, clearTimer, dismiss, settleCard, sendCancelSignal, destroyAll } = cards;

  const { sendFilesTo, startSend } = useFileSend({
    store: cards,
    send,
    iceServers,
    spacePresenceRef,
  });

  const {
    incomingOffer,
    acceptIncoming,
    declineIncoming,
    receiveOffer,
    isKnownOffer,
    handleSenderCancel,
  } = useFileReceive({
    store: cards,
    send,
    iceServers,
    windowFocusedRef,
  });

  // One pull carries both directions. Its requests are answered by the serving
  // half, which needs the pull itself, so it is bound once that half exists.
  const pullArgsRef = useRef({ send, iceServers });
  pullArgsRef.current = { send, iceServers };
  const serveRef = useRef<SharedFolderServe | null>(null);
  const [folderPull] = useState(() =>
    createPull<'shared-folder', SharedFolderGrant>({
      family: 'shared-folder',
      send: (message) => pullArgsRef.current.send(message),
      iceServers: () => pullArgsRef.current.iceServers,
      idleTimeoutMs: REQUEST_IDLE_TIMEOUT_MS,
      pools: {
        default: { concurrency: SERVE_CONCURRENCY, maxQueued: MAX_QUEUED_SERVES },
        catalog: { concurrency: CATALOG_CONCURRENCY, maxQueued: 0 },
      },
      onRequest: (msg) => (serveRef.current as SharedFolderServe).decide(msg),
    }),
  );
  const serve = useSharedFolderServe({
    store: cards,
    pull: folderPull,
    spacePresenceRef,
    currentSpaceId,
    live: sharingLive,
    spaceOff,
    windowFocusedRef,
  });
  serveRef.current = serve;
  const pull = useSharedFolderFetch({ store: cards, pull: folderPull, spacePresenceRef });
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('sharedFolderSpaces');
  const viewersOnly = sharingLive && !spaceOff && audienceFor(spaces, currentSpaceId) === 'trusted';
  const targets = useMemo(
    () =>
      viewersOnly
        ? noticeTargets(args.spacePresence, selfUserId, trustedViewerIds(viewers))
        : { sessionIds: [], key: '' },
    [viewersOnly, args.spacePresence, selfUserId, viewers],
  );
  const notices = useSharedFolderNotices({
    send,
    targets: targets.sessionIds,
    targetsKey: targets.key,
    connectionKey: selfSessionId,
  });
  const sharedRef = useRef({ pull, notices });
  sharedRef.current = { pull, notices };

  useEffect(() => {
    if (spaceOff) sharedRef.current.pull.cancelAll();
  }, [spaceOff]);

  const cancel = useCallback(
    (id: string) => {
      // {t:'cancel'} rides the open channel; the signal covers the phases before it.
      linksRef.current.get(id)?.cancel();
      sendCancelSignal(id, 'cancelled');
      settleCard(id, 'cancelled');
    },
    [sendCancelSignal, settleCard],
  );

  const showInFolder = useCallback((id: string) => {
    void window.chickadee?.fileTransfer?.showInFolder(id).catch(() => undefined);
  }, []);

  // The signaling side of the handshake. Attached once per subscribe identity;
  // everything mutable is read through refs.
  useEffect(() => {
    return subscribe((msg) => {
      switch (msg.type) {
        case 'file-offer': {
          const meta = sanitizeFileOfferMeta(msg.name, msg.size);
          if (!meta) return;
          let files: { name: string; size: number }[] | undefined;
          if (msg.files !== undefined) {
            const sanitized = sanitizeFileOfferFiles(msg.files);
            if (!sanitized) return;
            files = sanitized.map((f) => ({ ...f, name: sanitizeSaveFileName(f.name) }));
          }
          const id = msg.transferId;
          if (isKnownOffer(id) || transfersRef.current.some((t) => t.id === id)) return;
          const presence = spacePresenceRef.current.find((p) => p.peer.id === msg.from);
          const offer: IncomingOffer = {
            transferId: id,
            fromPeerId: msg.from,
            fromUserId: presence?.peer.userId ?? '',
            fromName: presence?.peer.displayName ?? 'Someone',
            // Shown as it will be saved, so an invisible character can't dress
            // up an .exe as something else in the prompt.
            name: sanitizeSaveFileName(meta.name),
            size: files ? files.reduce((sum, f) => sum + f.size, 0) : meta.size,
            files,
          };
          receiveOffer(offer);
          break;
        }
        case 'file-answer': {
          const id = msg.transferId;
          const card = transfersRef.current.find((t) => t.id === id);
          if (!card || card.direction !== 'send' || card.status !== 'awaiting-accept') return;
          if (!msg.accept) {
            settleCard(id, 'declined');
            return;
          }
          clearTimer(id); // the offer timeout
          startSend(id);
          break;
        }
        case 'file-signal':
          void linksRef.current.get(msg.transferId)?.handleSignal({ sdp: msg.sdp, candidate: msg.candidate });
          break;
        case 'file-cancel': {
          const id = msg.transferId;
          if (handleSenderCancel(id)) return;
          if (transfersRef.current.some((t) => t.id === id)) settleCard(id, 'cancelled');
          break;
        }
        case 'shared-folder-fetch-request':
        case 'shared-folder-fetch-signal':
        case 'shared-folder-fetch-cancel':
          folderPull.handle(msg);
          break;
        case 'shared-folder-notice':
          sharedRef.current.notices.handleNotice(msg);
          break;
        case 'welcome':
          sharedRef.current.notices.handleWelcome(msg.selfId);
          break;
        default:
          break;
      }
    });
  }, [subscribe, settleCard, clearTimer, isKnownOffer, receiveOffer, handleSenderCancel, startSend, folderPull]);

  // Teardown on unmount: close every live link (receivers abort their .part via
  // the link's own close path) and drop all timers. The shared folder's links
  // live in its pull, which destroyAll does not reach.
  useEffect(
    () => () => {
      destroyAll();
      folderPull.reset();
    },
    [destroyAll, folderPull],
  );

  return {
    transfers,
    incomingOffer,
    sendFilesTo,
    acceptIncoming,
    declineIncoming,
    cancel,
    dismiss,
    showInFolder,
    grantedSessions: notices.grantedSessions,
    loadCatalog: pull.loadCatalog,
    download: pull.download,
    retry: pull.retry,
  };
}
