import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { useSyncExternalStore } from 'react';
import type { StageWindowState } from '../../../ipc/channels';
import { subscribeCurrentRoom } from './currentRoom';

/**
 * The stage's own window: a same-process child of ours, so we render into its document through a portal
 * and its video plays our streams. Main reports its state, since `document.hidden` stays false minimized.
 */
export interface StageWindow extends StageWindowState {
  root: HTMLElement;
}

let child: Window | null = null;
let current: StageWindow | null = null;
let stopMirror: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(next: StageWindow | null): void {
  current = next;
  for (const listener of listeners) listener();
}

/** Our `<html>` attributes (theme, motion, the accent and layout variables) on its root, now and on every change. */
function mirrorRoot(to: HTMLElement): () => void {
  const from = document.documentElement;
  const sync = (name: string): void => {
    const value = from.getAttribute(name);
    if (value === null) to.removeAttribute(name);
    else to.setAttribute(name, value);
  };
  for (const { name } of from.attributes) sync(name);
  const observer = new MutationObserver((records) => {
    for (const r of records) sync(r.attributeName!);
  });
  observer.observe(from, { attributes: true });
  return () => observer.disconnect();
}

export function readStageWindow(): StageWindow | null {
  return current;
}

export function useStageWindow(): StageWindow | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

/** Opens the stage window, or raises the open one: a second `window.open` by name would blank it. */
export function popOutStage(): void {
  if (child) {
    child.focus();
    return;
  }
  const opened = window.open('about:blank', STAGE_WINDOW_NAME);
  if (!opened) return;
  child = opened;
  const doc = opened.document;
  doc.title = 'Stage · Chickadee Chat';
  for (const sheet of document.head.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')) {
    const copy = sheet.cloneNode(true) as HTMLElement;
    // Absolute, so it does not depend on what base URL about:blank inherits.
    if ('href' in sheet) copy.setAttribute('href', sheet.href);
    doc.head.append(copy);
  }
  const root = doc.createElement('div');
  root.id = 'root';
  doc.body.append(root);
  stopMirror = mirrorRoot(doc.documentElement);
  set({ root, visible: true, fullScreen: false });
}

function forget(): void {
  stopMirror?.();
  stopMirror = null;
  child = null;
  set(null);
}

/** Unmounts the portal first, so the stage's video lets go before its document does. */
export function returnStage(): void {
  const closing = child;
  if (!closing) return;
  forget();
  closing.close();
}

export function stageWindowControl(action: 'minimize' | 'maximize' | 'fullscreen'): void {
  window.chickadee?.stageWindow?.control(action);
}

export function stageWindowAspect(ratio: number): void {
  window.chickadee?.stageWindow?.aspect(ratio);
}

window.chickadee?.stageWindow?.onState((state) => {
  if (!state) {
    if (child) forget();
  } else if (current) set({ ...current, ...state });
});

// It shows the room's stage, so it goes with the room.
subscribeCurrentRoom(returnStage);
