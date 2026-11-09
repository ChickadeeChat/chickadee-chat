import path from 'node:path';

interface NativeBindings {
  start(onKey: (packed: number) => void): void;
  stop(): void;
}

// node-gyp-build has no published types; it's a plain CJS `(dir) => bindings` loader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bindings = require('node-gyp-build') as (dir: string) => NativeBindings;
let native: NativeBindings | undefined;

/** Loaded on first use, never at import: a missing or quarantined binary must cost its feature, not the app's launch. */
function binding(): NativeBindings {
  return (native ??= bindings(path.join(__dirname, '..')));
}

export interface KeyEdge {
  /** Set-1 scan code, `0xE000 |` for an extended key: physical, so layout- and NumLock-independent. */
  code: number;
  down: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/**
 * Installs a system-wide, listen-only keyboard hook (no mouse hook) and calls
 * `onKey` on the JS thread for every key edge, OS key-repeat included. Throws
 * if the hook cannot be installed or the binary cannot load; a second call while
 * running is a no-op.
 */
export function start(onKey: (e: KeyEdge) => void): void {
  binding().start((p) =>
    onKey({ code: p & 0xffff, down: !!(p & (1 << 16)), ctrl: !!(p & (1 << 17)), alt: !!(p & (1 << 18)), shift: !!(p & (1 << 19)) }),
  );
}

/** Removes the hook. Idempotent. */
export function stop(): void {
  binding().stop();
}
