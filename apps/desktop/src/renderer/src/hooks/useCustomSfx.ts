import { useSyncExternalStore } from 'react';
import { readCustomSfx, subscribeCustomSfx, type CustomSfxState } from '../lib/customSfx';

/** The custom cue sounds, for render. */
export function useCustomSfx(): CustomSfxState {
  return useSyncExternalStore(subscribeCustomSfx, readCustomSfx);
}
