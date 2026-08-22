/**
 * Embedding surface for running this server inside another process.
 *
 * Separate from ./index specifically because that entry STARTS a server as an
 * import side effect (it's the Docker/`bun src/index.ts` entry). An embedder
 * needs the factory without that, and needs to choose its own port — importing
 * the entry would bind :8080 the moment the module loaded.
 *
 * Consumed by the desktop app's main process (main/localSignaling.ts) so a user
 * can host a local signaling server as a backup when the hosted one is down.
 */
export { startSignalingServer, type RunningSignalingServer } from './server';
export { type SignalingConfig } from './config';
