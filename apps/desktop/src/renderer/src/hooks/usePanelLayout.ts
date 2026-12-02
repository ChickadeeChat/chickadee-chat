import { readPanelLayout, subscribePanelLayout } from '../lib/panelLayout';
import type { PanelLayout } from '../lib/sidePanels';
import { useSlice } from './useSlice';

/**
 * One slice of the side-panel layout. The store keeps every unchanged part's
 * identity, so a reader re-renders only when its slice changes: a divider drag
 * reaches the frame it moves, not the shell.
 */
export function usePanelLayout<T>(select: (layout: PanelLayout) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(subscribePanelLayout, readPanelLayout, select, isEqual);
}
