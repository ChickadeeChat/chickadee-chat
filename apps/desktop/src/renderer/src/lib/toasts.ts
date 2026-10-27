import type { LucideIcon } from 'lucide-react';

export interface Toast {
  text: string;
  info: boolean;
  icon?: LucideIcon;
  /** The icon stands in for the label in the mini rail. */
  action?: { label: string; icon: LucideIcon; run: () => void };
}

const MAX_TOASTS = 3;
const DEFAULT_MS = 3000;

let toasts: readonly Toast[] = [];
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

export function readToasts(): readonly Toast[] {
  return toasts;
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function write(next: readonly Toast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

function arm(text: string, ms: number): void {
  clearTimeout(timers.get(text));
  timers.set(
    text,
    setTimeout(() => {
      timers.delete(text);
      write(toasts.filter((t) => t.text !== text));
    }, ms),
  );
}

/** Identical text restarts its timer in place; a toast is never dismissed early, so a retry lets the old one expire. */
export function showToast(text: string, opts: { info?: boolean; ms?: number; icon?: LucideIcon; action?: Toast['action'] } = {}): void {
  const ms = opts.ms ?? DEFAULT_MS;
  if (toasts.some((t) => t.text === text)) {
    arm(text, ms);
    return;
  }
  const next = [...toasts, { text, info: !!opts.info, icon: opts.icon, action: opts.action }];
  while (next.length > MAX_TOASTS) {
    const dropped = next.shift()!;
    clearTimeout(timers.get(dropped.text));
    timers.delete(dropped.text);
  }
  arm(text, ms);
  write(next);
}

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetToasts(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  write([]);
}
