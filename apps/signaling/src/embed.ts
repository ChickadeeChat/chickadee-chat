/**
 * Separate from ./index specifically because that entry STARTS a server as an
 * import side effect (it is the Docker / `bun src/index.ts` entry). An embedder
 * needs the factory without that, and needs to choose its own port — importing
 * the entry would bind :8080 the moment the module loaded.
 */
export { startSignalingServer, type RunningSignalingServer } from './server';
export { type SignalingConfig } from './config';
