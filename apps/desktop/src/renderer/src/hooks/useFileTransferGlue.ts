import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { readSetting, store, writeSetting } from '../lib/settings';
import type { IncomingOffer } from './useFileTransfers';

export interface FileTransferGlueArgs {
  sendFilesTo: (userId: string, files: File[]) => void;
  incomingOffer: IncomingOffer | null;
  acceptIncoming: () => void;
}

export interface FileTransferGlue {
  sendFileTo: (userId: string) => void;
  dropFiles: (userId: string, files: File[]) => void;
  /** "Always accept files from X" on the incoming prompt; resets per offer. */
  trustSender: boolean;
  setTrustSender: Dispatch<SetStateAction<boolean>>;
  acceptIncomingOffer: () => void;
  /** The right-click toggle: the one way to trust someone who has never sent you anything. */
  toggleTrustedSender: (userId: string, displayName: string) => void;
  /** Adds or removes someone from the people a Picked-mode share admits. */
  togglePickedPerson: (userId: string, displayName: string) => void;
}

/**
 * App-side glue around useFileTransfers: the two ways a send starts (picker,
 * drop), the window-level drop guard, and the two people lists the right-click
 * menu toggles.
 */
export function useFileTransferGlue(args: FileTransferGlueArgs): FileTransferGlue {
  const { sendFilesTo, incomingOffer, acceptIncoming } = args;

  const toggleTrustedSender = useCallback((userId: string, displayName: string) => {
    if (store.getAutoAcceptUsers().some((u) => u.userId === userId)) store.removeAutoAcceptUser(userId);
    else store.addAutoAcceptUser(userId, displayName);
  }, []);

  const togglePickedPerson = useCallback((userId: string, displayName: string) => {
    const stored = readSetting('sharedFolderPeople');
    const people = Array.isArray(stored) ? stored : [];
    writeSetting(
      'sharedFolderPeople',
      people.some((p) => p.userId === userId)
        ? people.filter((p) => p.userId !== userId)
        : [...people, { userId, displayName }],
    );
  }, []);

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

  const acceptIncomingOffer = useCallback(() => {
    if (incomingOffer && trustSender && incomingOffer.fromUserId) {
      store.addAutoAcceptUser(incomingOffer.fromUserId, incomingOffer.fromName);
    }
    acceptIncoming();
  }, [incomingOffer, trustSender, acceptIncoming]);

  return {
    sendFileTo,
    dropFiles,
    trustSender,
    setTrustSender,
    acceptIncomingOffer,
    toggleTrustedSender,
    togglePickedPerson,
  };
}
