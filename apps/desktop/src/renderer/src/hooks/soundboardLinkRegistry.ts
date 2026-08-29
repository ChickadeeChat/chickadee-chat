import type { RefObject } from 'react';
import type { FileLink } from '../webrtc/fileTransferLink';

/**
 * The one link map both directions share: a fetch-signal resolves against it
 * whichever side opened the link, so neither half can own it.
 */
export interface SoundboardLinkRegistry {
  linksRef: RefObject<Map<string, FileLink>>;
  closeLink: (id: string) => void;
}
