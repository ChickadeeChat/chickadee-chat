"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolvePidFromHwnd = resolvePidFromHwnd;
exports.processNames = processNames;
exports.foregroundWindow = foregroundWindow;
exports.processPath = processPath;
exports.productName = productName;
exports.startCapture = startCapture;
exports.stopCapture = stopCapture;
const node_path_1 = __importDefault(require("node:path"));
// node-gyp-build has no published types; it's a plain CJS `(dir) => bindings` loader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bindings = require('node-gyp-build');
let native;
/** Loaded on first use, never at import: a missing or quarantined binary must cost its feature, not the app's launch. */
function binding() {
    return (native ?? (native = bindings(node_path_1.default.join(__dirname, '..'))));
}
/**
 * Resolves the owning process id for a Win32 window handle: e.g. the numeric
 * middle segment of an Electron desktopCapturer window source id
 * (`"window:<hwnd>:<flag>"`). Returns null if the window/PID can't be resolved;
 * throws if the binary cannot load.
 */
function resolvePidFromHwnd(hwnd) {
    return binding().resolvePidFromHwnd(hwnd);
}
/** Every running process's exe file name (no path), from one snapshot that opens no process. */
function processNames() {
    return binding().processNames();
}
/**
 * The foreground window's process, and whether that window covers its whole monitor, taskbar
 * included (never while maximized or minimized); null when there is none.
 */
function foregroundWindow() {
    return binding().foregroundWindow();
}
/** The process's exe path, or null when it is gone or refuses even a limited query. */
function processPath(pid) {
    return binding().processPath(pid);
}
/** The exe's ProductName, else its FileDescription, from its version resource; null with neither. */
function productName(path) {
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
async function startCapture(pid, includeProcessTree, onFrame, onStopped) {
    return binding().start(pid, includeProcessTree, onFrame, onStopped);
}
/** Stops capture and tears down the WASAPI session. Idempotent. */
async function stopCapture() {
    return binding().stop();
}
