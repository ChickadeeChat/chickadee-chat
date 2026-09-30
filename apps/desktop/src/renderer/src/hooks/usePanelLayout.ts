import { useSyncExternalStore } from 'react';
import { readPanelLayout, subscribePanelLayout } from '../lib/panelLayout';
import type { PanelLayout } from '../lib/sidePanels';

/**
 * One slice of the side-panel layout. The store keeps every unchanged part's
 * identity, so a reader re-renders only when its slice changes: a divider drag
 * reaches the frame it moves, not the shell.
 */
export function usePanelLayout<T>(select: (layout: PanelLayout) => T): T {
  return useSyncExternalStore(subscribePanelLayout, () => select(readPanelLayout()));
}
