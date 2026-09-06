import type { RefObject } from 'react';
import type { FileLink } from '../webrtc/fileTransferLink';

/**
 * The one link map both directions of a content-addressed pull share: a
 * fetch-signal resolves against it whichever side opened the link, so neither
 * half can own it. Shared by soundboard clip sync and chat image sync.
 */
export interface FileLinkRegistry {
  linksRef: RefObject<Map<string, FileLink>>;
  closeLink: (id: string) => void;
}
