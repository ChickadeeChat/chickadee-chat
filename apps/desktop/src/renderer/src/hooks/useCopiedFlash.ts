import { useState } from 'react';
import { useDismissTimeout } from './useDismissTimeout';

/** `copied` is true for a moment after a copy that really happened; `flash` passes that result through. */
export function useCopiedFlash(): { copied: boolean; flash: (copy: Promise<boolean>) => Promise<boolean> } {
  const [copied, setCopied] = useState(false);
  const { arm } = useDismissTimeout(() => setCopied(false));
  const flash = async (copy: Promise<boolean>): Promise<boolean> => {
    const ok = await copy;
    if (ok) {
      setCopied(true);
      arm(1500);
    }
    return ok;
  };
  return { copied, flash };
}
