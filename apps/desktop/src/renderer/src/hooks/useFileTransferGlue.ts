import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { readSetting, store, writeSetting } from '../lib/settings';
import type { IncomingOffer } from './useFileTransfers';

export interface FileTransferGlueArgs {
  sendFilesTo: (userId: string, files: File[]) => void;
  incomingOffer: IncomingOffer | null;
  acceptIncoming: (onReceiving?: (offer: IncomingOffer) => void) => void;
}

export interface FileTransferGlue {
  sendFileTo: (userId: string) => void;
  dropFiles: (userId: string, files: File[]) => void;
  /** "Always accept files from X" on the incoming prompt; resets per offer. */
  trustSender: boolean;
  setTrustSender: Dispatch<SetStateAction<boolean>>;
  acceptIncomingOffer: () => void;
}

/** The right-click toggle: the one way to trust someone who has never sent you anything. */
export function toggleTrustedSender(userId: string, displayName: string): void {
  if (store.getAutoAcceptUsers().some((u) => u.userId === userId)) store.removeAutoAcceptUser(userId);
  else store.addAutoAcceptUser(userId, displayName);
}

/** Adds or removes a Trusted Folder Viewer. */
export function toggleTrustedViewer(userId: string, displayName: string): void {
  const stored = readSetting('trustedFolderViewers');
  const viewers = Array.isArray(stored) ? stored : [];
  writeSetting(
    'trustedFolderViewers',
    viewers.some((v) => v.userId === userId) ? viewers.filter((v) => v.userId !== userId) : [...viewers, { userId, displayName }],
  );
}

/**
 * App-side glue around useFileTransfers: the two ways a send starts (picker,
 * drop), the window-level drop guard, and the incoming prompt's trust box.
 */
export function useFileTransferGlue(args: FileTransferGlueArgs): FileTransferGlue {
  const { sendFilesTo, incomingOffer, acceptIncoming } = args;

  // Transient picker per gesture: input.click() must run synchronously inside
  // the user's click for Chromium to open the dialog; no persistent DOM node.
  const sendFileTo = useCallback(
    (userId: string) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true; // more than one selection becomes a batch
      input.onchange = () => {
        const files = Array.from(input.files ?? []);
        if (files.length > 0) sendFilesTo(userId, files);
      };
      input.click();
    },
    [sendFilesTo],
  );

  // OS files dropped on a USERS row (FriendRow validates online + Files-drag).
  const dropFiles = useCallback(
    (userId: string, files: File[]) => sendFilesTo(userId, files),
    [sendFilesTo],
  );

  // A drop that misses a USERS row must never navigate the window (Electron's
  // default opens the dropped file); main's will-navigate guard is the backstop.
  useEffect(() => {
    const prevent = (e: DragEvent): void => e.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const [trustSender, setTrustSender] = useState(false);
  const incomingOfferId = incomingOffer?.transferId ?? null;
  useEffect(() => setTrustSender(false), [incomingOfferId]);

  // Trust lands only with a receive: a cancelled Save As declines the offer, and must not trust its sender.
  const acceptIncomingOffer = useCallback(() => {
    acceptIncoming(
      trustSender
        ? (offer) => {
            if (offer.fromUserId) store.addAutoAcceptUser(offer.fromUserId, offer.fromName);
          }
        : undefined,
    );
  }, [trustSender, acceptIncoming]);

  return {
    sendFileTo,
    dropFiles,
    trustSender,
    setTrustSender,
    acceptIncomingOffer,
  };
}
