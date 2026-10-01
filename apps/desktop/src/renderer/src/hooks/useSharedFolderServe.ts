import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ServerMessage, SharedFolderFileRef } from '@chickadee/shared';
import { formatBytes } from '../webrtc/fileTransferPolicy';
import { readPresence } from '../lib/presence';
import type { Pull, ServeDecision, ServeStart } from '../webrtc/pull';
import { openDiskSource } from '../lib/diskSource';
import { notify } from '../lib/notify';
import { readSetting } from '../lib/settings';
import { playCue } from '../lib/sfx';
import { throttleUpload } from '../lib/transferLimits';
import {
  audienceFor,
  authorizeRequester,
  takeCatalogSlot,
  trustedViewerIds,
  type RateWindow,
  type ServeVerdict,
} from '../lib/sharedFolderPolicy';
import { useSetting } from './useSetting';
import { recordShareActivity } from './useShareActivity';
import type { TransferCardStore } from './useTransferCards';

type FetchRequest = Extract<ServerMessage, { type: 'shared-folder-fetch-request' }>;

/** A requester, and the Space their access was granted in: revocation re-asks that Space. */
export interface SharedFolderGrant {
  userId: string;
  spaceId: string | null;
}

export type SharedFolderPull = Pull<'shared-folder', SharedFolderGrant>;

export interface SharedFolderServeArgs {
  store: TransferCardStore;
  pull: SharedFolderPull;
  currentSpaceId: string | null;
  /** Sharing is on and main reports the folder ready. */
  live: boolean;
  /** The current Space's owner switched shared folders off. */
  spaceOff: boolean;
  windowFocusedRef: RefObject<boolean>;
}

export interface SharedFolderServe {
  /** The pull's answer to a request: who asked, whether they may, and which pool serves them. */
  decide: (msg: FetchRequest) => ServeDecision<SharedFolderGrant>;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * The host side of the shared folder. Downloads and catalog sends are pools of
 * their own in the pull, one of each per requester, so browsing never waits
 * behind a download; this side decides who may pull, and runs the upload cards.
 */
export function useSharedFolderServe(args: SharedFolderServeArgs): SharedFolderServe {
  const argsRef = useRef(args);
  argsRef.current = args;
  // Built once per mount, like useSharedFolderFetch's.
  const [serve] = useState(() => createSharedFolderServe(args, argsRef));

  // Every input a grant rests on: a change re-asks each one, and ends what no longer holds.
  const [viewers] = useSetting('trustedFolderViewers');
  const [spaces] = useSetting('sharedFolderSpaces');
  useEffect(() => {
    serve.revalidate();
    // revalidate reads these through refs and the store; they are listed to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewers, spaces, args.live, args.spaceOff, args.currentSpaceId]);

  return serve;
}

function createSharedFolderServe(
  { store, pull, windowFocusedRef }: SharedFolderServeArgs,
  argsRef: RefObject<SharedFolderServeArgs>,
): SharedFolderServe & { revalidate: () => void } {
  const ledger = new Map<string, RateWindow>();

  const verdictFor = ({ userId, spaceId }: SharedFolderGrant): ServeVerdict => {
    const { live, spaceOff, currentSpaceId } = argsRef.current;
    return authorizeRequester({
      live,
      // The switch is only known for the Space this client is connected to.
      spaceOff: spaceOff && spaceId === currentSpaceId,
      audience: audienceFor(readSetting('sharedFolderSpaces'), spaceId),
      trustedViewers: trustedViewerIds(readSetting('trustedFolderViewers')),
      requesterUserId: userId,
    });
  };

  const startJob = (requestId: string, name: string, userId: string, files: SharedFolderFileRef[]): ServeStart => {
    const total = files.reduce((sum, f) => sum + f.size, 0);
    let sentFiles = 0;
    let sentBytes = 0;
    let skipped = 0;
    const card = store.open(
      {
        id: requestId,
        direction: 'send',
        peerName: name,
        fileName: baseName(files[0].path),
        size: total,
        bytesDone: 0,
        rateBps: 0,
        status: 'connecting',
        ...(files.length > 1 ? { fileIndex: 0, fileCount: files.length } : {}),
      },
      {
        // However the card settled, a cancel or a file-cancel naming it included, its upload ends with it.
        settled: (status) => {
          pull.withdraw((serve) => (serve.id === requestId ? 'cancelled' : null));
          recordShareActivity({
            id: requestId,
            at: Date.now(),
            userId,
            who: name,
            what: baseName(files[0].path),
            files: sentFiles,
            bytes: sentBytes,
            outcome: status === 'done' ? 'done' : status === 'cancelled' ? 'cancelled' : 'error',
          });
        },
      },
    );
    playCue('shared-folder-download');
    if (!windowFocusedRef.current) {
      const what = files.length > 1 ? `${files.length} files` : baseName(files[0].path);
      notify('shared-folder', 'Shared folder', `${name} is downloading ${what} (${formatBytes(total)}) from you`);
    }
    return {
      payloads: files.map((f) => () => openDiskSource(f.path, f.size)),
      throttle: throttleUpload,
      on: {
        progress: card.progress,
        payload: (index, ok) => {
          if (ok) {
            sentFiles += 1;
            sentBytes += files[index].size;
          } else {
            skipped += 1;
          }
          const next = files[index + 1];
          if (next) card.patch({ fileIndex: index + 1, fileName: baseName(next.path) });
        },
        done: () => card.settle('done', { bytesDone: sentBytes, ...(skipped ? { skipped } : {}) }),
        end: (failure) =>
          failure.kind === 'error' ? card.settle('error', { error: failure.reason }) : card.settle('cancelled'),
      },
    };
  };

  const serveCatalog = async (userId: string, rev: string | undefined): Promise<ServeStart> => {
    if (!takeCatalogSlot(ledger, userId, Date.now())) return { decline: 'busy' };
    // The pull holds the slot across this, which may be a whole rescan.
    const catalog = await window.chickadee.sharedFolder.catalog(rev).catch(() => null);
    if (!catalog) return { decline: 'unavailable' };
    if ('unchanged' in catalog) return { decline: 'unchanged' };
    return { payloads: [async () => new Blob([catalog.bytes as Uint8Array<ArrayBuffer>])], throttle: throttleUpload };
  };

  const decide = (msg: FetchRequest): ServeDecision<SharedFolderGrant> => {
    const presence = readPresence().spacePresence.find((p) => p.peer.id === msg.from && p.leftAt === undefined);
    // Their presence may not have arrived yet; a busy answer is one they retry.
    if (!presence) return { decline: 'busy' };
    const grant: SharedFolderGrant = { userId: presence.peer.userId, spaceId: argsRef.current.currentSpaceId };
    const verdict = verdictFor(grant);
    if (verdict !== 'ok') return { decline: verdict };
    const { files } = msg;
    // The id is the requester's choice, and a card still in the tray holds it.
    if (files && store.has(msg.requestId)) return { decline: 'busy' };
    if (!files) return { pool: 'catalog', key: grant.userId, meta: grant, start: () => serveCatalog(grant.userId, msg.rev) };
    return {
      key: grant.userId,
      meta: grant,
      start: () => startJob(msg.requestId, presence.peer.displayName, grant.userId, files),
    };
  };

  const revalidate = (): void => {
    const ended = pull.withdraw(({ meta }) => {
      const verdict = verdictFor(meta);
      return verdict === 'ok' ? null : verdict;
    });
    for (const serve of ended) if (serve.pool === 'default') store.settle(serve.id, 'cancelled');
  };

  return { decide, revalidate };
}
