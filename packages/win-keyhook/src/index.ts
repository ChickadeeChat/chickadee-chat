import path from 'node:path';

interface NativeBindings {
  start(onKey: (packed: number) => void): void;
  stop(): void;
  isKeyDown(vk: number): boolean;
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
  /** The virtual key Windows assigned this press (under the foreground layout and NumLock), which is what `isKeyDown` reads. */
  vk: number;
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
    onKey({
      code: p & 0xffff,
      vk: (p >>> 20) & 0xff,
      down: !!(p & (1 << 16)),
      ctrl: !!(p & (1 << 17)),
      alt: !!(p & (1 << 18)),
      shift: !!(p & (1 << 19)),
    }),
  );
}

/** Live key state (GetAsyncKeyState); reads up while the secure desktop or an elevated window has the keyboard. Works without the hook. */
export function isKeyDown(vk: number): boolean {
  return binding().isKeyDown(vk);
}

/** Removes the hook. Idempotent. */
export function stop(): void {
  binding().stop();
}
