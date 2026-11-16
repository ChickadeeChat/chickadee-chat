"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.start = start;
exports.isKeyDown = isKeyDown;
exports.stop = stop;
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
 * Installs a system-wide, listen-only keyboard hook (no mouse hook) and calls
 * `onKey` on the JS thread for every key edge, OS key-repeat included. Throws
 * if the hook cannot be installed or the binary cannot load; a second call while
 * running is a no-op.
 */
function start(onKey) {
    binding().start((p) => onKey({
        code: p & 0xffff,
        vk: (p >>> 20) & 0xff,
        down: !!(p & (1 << 16)),
        ctrl: !!(p & (1 << 17)),
        alt: !!(p & (1 << 18)),
        shift: !!(p & (1 << 19)),
    }));
}
/** Live key state (GetAsyncKeyState); reads up while the secure desktop or an elevated window has the keyboard. Works without the hook. */
function isKeyDown(vk) {
    return binding().isKeyDown(vk);
}
/** Removes the hook. Idempotent. */
function stop() {
    binding().stop();
}
