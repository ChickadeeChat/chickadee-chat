/**
 * Separate from ./index specifically because that entry STARTS a server as an
 * import side effect (it is the Docker / `bun src/index.ts` entry). An embedder
 * needs the factory without that, and needs to choose its own port: importing
 * the entry would bind :8080 the moment the module loaded.
 */
import { startSignalingServer as start, type RunningSignalingServer } from './server';
import type { SignalingConfig } from './config';

export type { RunningSignalingServer, SignalingConfig };

/** A home host serves a few Spaces of up to MAX_SPACE_MEMBERS (100) each; every spare slot is one a stranger can fill. */
const EMBEDDED_MAX_CONNECTIONS = 256;

/** Nothing proxies the embedded server, so `x-forwarded-for` is whatever the client wrote. */
export function startSignalingServer(config: SignalingConfig): RunningSignalingServer {
  return start({ maxConnections: EMBEDDED_MAX_CONNECTIONS, ...config, trustProxy: false });
}
