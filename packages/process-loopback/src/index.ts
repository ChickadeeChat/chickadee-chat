import path from 'node:path';

interface NativeBindings {
  resolvePidFromHwnd(hwnd: number): number | null;
  processNames(): string[];
  foregroundWindow(): { pid: number; covers: boolean } | null;
  processPath(pid: number): string | null;
  productName(path: string): string | null;
  start(
    pid: number,
    includeProcessTree: boolean,
    onFrame: (chunk: Buffer) => void,
    onStopped: () => void,
  ): Promise<void>;
  stop(): Promise<void>;
}

// node-gyp-build has no published types; it's a plain CJS `(dir) => bindings` loader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bindings = require('node-gyp-build') as (dir: string) => NativeBindings;
let native: NativeBindings | undefined;

/** Loaded on first use, never at import: a missing or quarantined binary must cost its feature, not the app's launch. */
function binding(): NativeBindings {
  return (native ??= bindings(path.join(__dirname, '..')));
}

/**
 * Resolves the owning process id for a Win32 window handle: e.g. the numeric
 * middle segment of an Electron desktopCapturer window source id
 * (`"window:<hwnd>:<flag>"`). Returns null if the window/PID can't be resolved;
 * throws if the binary cannot load.
 */
export function resolvePidFromHwnd(hwnd: number): number | null {
  return binding().resolvePidFromHwnd(hwnd);
}

/** Every running process's exe file name (no path), from one snapshot that opens no process. */
export function processNames(): string[] {
  return binding().processNames();
}

/**
 * The foreground window's process, and whether that window covers its whole monitor, taskbar
 * included (never while maximized or minimized); null when there is none.
 */
export function foregroundWindow(): { pid: number; covers: boolean } | null {
  return binding().foregroundWindow();
}

/** The process's exe path, or null when it is gone or refuses even a limited query. */
export function processPath(pid: number): string | null {
  return binding().processPath(pid);
}

/** The exe's ProductName, else its FileDescription, from its version resource; null with neither. */
export function productName(path: string): string | null {
  return binding().productName(path);
}

/**
 * Starts WASAPI process-loopback capture scoped to `pid` (optionally
 * including its child processes) instead of the whole system audio mix:
 * this is what keeps locally-played audio from other processes (including
 * this Electron app's own) out of the captured stream, by construction.
 *
 * Resolves once capture is actually flowing; `onFrame` is then called
 * repeatedly with interleaved 16-bit stereo 48kHz PCM chunks until `stop()`
 * is called. `onStopped` fires once instead if capture ends itself: e.g.
 * the target process died mid-capture, so a caller that never called
 * `stop()` can still notice; it never fires for a deliberate `stop()`. Only
 * one capture may be active at a time: always await `stop()` before
 * starting a new one.
 */
export async function startCapture(
  pid: number,
  includeProcessTree: boolean,
  onFrame: (chunk: Buffer) => void,
  onStopped: () => void,
): Promise<void> {
  return binding().start(pid, includeProcessTree, onFrame, onStopped);
}

/** Stops capture and tears down the WASAPI session. Idempotent. */
export async function stopCapture(): Promise<void> {
  return binding().stop();
}
