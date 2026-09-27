import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  sanitizeSaveFileName,
  type NonMirrorMessage,
  type PeerId,
} from '@chickadee/shared';
import type { MessageListener } from './useSignaling';
import { readPresence } from '../lib/presence';
import { usePresence } from './usePresence';
import { PUSH_IDLE_TIMEOUT_MS, type TransferStatus } from '../webrtc/fileTransferPolicy';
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
import { useFileSend, type FileSend } from './useFileSend';
import { useFileReceive } from './useFileReceive';
import { useSetting } from './useSetting';
import { useSharedFolderFetch, type CatalogResult } from './useSharedFolderFetch';
import { useSharedFolderNotices } from './useSharedFolderNotices';
import { useSharedFolderServe, type SharedFolderGrant, type SharedFolderServe } from './useSharedFolderServe';

export type { TransferCard } from './useTransferCards';

const NO_TARGETS = { sessionIds: [], key: '' };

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
 * belongs to none of them: `file-cancel` ends an offer nobody has pulled, from
 * either end, and each family's pull messages go to its one pull, which serves
 * both directions.
 *
 * A push is an offer its receiver accepts by pulling: one dedicated WebRTC link
 * carries all of its files in lock-step, so a batch connects once and the first
 * failure ends the rest. Every message after the offer is bound to the session
 * it came from, so a peer reconnecting mid-handshake times out by design
 * (accepted). An already-open DataChannel is unaffected by signaling churn: the
 * point of the dedicated link.
 */
export function useFileTransfers(args: FileTransfersArgs): FileTransfers {
  const { send, subscribe, iceServers, onSettled, selfUserId, selfSessionId, currentSpaceId, sharingLive, spaceOff } = args;

  // Mirrored so the once-attached subscribe handler and async flows read it
  // fresh without re-subscribing.
  const windowFocusedRef = useRef(args.windowFocused);
  windowFocusedRef.current = args.windowFocused;

  const cards = useTransferCards({ onSettled });
  const { transfers, transfersRef, dismiss, settleCard, clearTimers } = cards;

  // Each pull carries both directions. Its requests are answered by the half
  // that serves, which needs the pull itself, so it is bound once that half exists.
  const pullArgsRef = useRef({ send, iceServers });
  pullArgsRef.current = { send, iceServers };
  const sendHalfRef = useRef<FileSend | null>(null);
  const [pushPull] = useState(() =>
    createPull<'file', string>({
      family: 'file',
      send: (message) => pullArgsRef.current.send(message),
      iceServers: () => pullArgsRef.current.iceServers,
      idleTimeoutMs: PUSH_IDLE_TIMEOUT_MS,
      // Every serve is a push this user started, and a queued one would sit silent past the receiver's watchdog.
      pools: { default: { concurrency: Infinity, maxQueued: 0 } },
      onRequest: (msg) => (sendHalfRef.current as FileSend).decide(msg),
    }),
  );
  const fileSend = useFileSend({ store: cards, send, pull: pushPull });
  sendHalfRef.current = fileSend;
  const { sendFilesTo, handleDecline } = fileSend;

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
    pull: pushPull,
    windowFocusedRef,
  });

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
    currentSpaceId,
    live: sharingLive,
    spaceOff,
    windowFocusedRef,
  });
  serveRef.current = serve;
  const pull = useSharedFolderFetch({ store: cards, pull: folderPull });
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('sharedFolderSpaces');
  const viewersOnly = sharingLive && !spaceOff && audienceFor(spaces, currentSpaceId) === 'trusted';
  const trusted = useMemo(() => trustedViewerIds(viewers), [viewers]);
  const targets = usePresence(
    (s) => (viewersOnly ? noticeTargets(s.spacePresence, selfUserId, trusted) : NO_TARGETS),
    (a, b) => a.key === b.key,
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

  // Every flow ends its own offer, request or serve in its card's `settled` hook.
  const cancel = useCallback((id: string) => settleCard(id, 'cancelled'), [settleCard]);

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
          const presence = readPresence().spacePresence.find((p) => p.peer.id === msg.from);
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
        case 'file-cancel':
          // The sender taking back an offer we hold, or the recipient declining one of ours.
          if (!handleSenderCancel(msg.transferId, msg.from)) handleDecline(msg.transferId, msg.from);
          break;
        case 'file-fetch-request':
        case 'file-fetch-signal':
        case 'file-fetch-cancel':
          pushPull.handle(msg);
          break;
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
  }, [subscribe, isKnownOffer, receiveOffer, handleSenderCancel, handleDecline, pushPull, folderPull]);

  // Teardown on unmount: every link lives in a pull, and a receive aborts its
  // .part as its link closes.
  useEffect(
    () => () => {
      clearTimers();
      pushPull.reset();
      folderPull.reset();
    },
    [clearTimers, pushPull, folderPull],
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
