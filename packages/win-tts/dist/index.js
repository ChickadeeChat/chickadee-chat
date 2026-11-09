"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.voices = voices;
exports.synthesize = synthesize;
const node_path_1 = __importDefault(require("node:path"));
// node-gyp-build has no published types; it's a plain CJS `(dir) => bindings` loader.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bindings = require('node-gyp-build');
let native;
/** Loaded on first use, never at import: a missing or quarantined binary must cost its feature, not the app's launch. */
function binding() {
    return (native ?? (native = bindings(node_path_1.default.join(__dirname, '..'))));
}
/** Every voice installed under Windows Settings > Speech, which Chromium's Web Speech cannot see. */
async function voices() {
    return binding().voices();
}
/**
 * Speaks `text` to a RIFF WAV buffer. `voiceId` '' keeps the system default voice; `pitch` is
 * 0 to 2, 1 unchanged; `rate` is 0.5 to 6, 1 the voice's normal speed. Rejects on any engine failure.
 */
async function synthesize(text, voiceId, pitch, rate) {
    return binding().synthesize(text, voiceId, pitch, rate);
}
