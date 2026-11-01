/**
 * Separate from ./index specifically because that entry STARTS a server as an
 * import side effect (it is the Docker / `bun src/index.ts` entry). An embedder
 * needs the factory without that, and needs to choose its own port: importing
 * the entry would bind :8080 the moment the module loaded.
 */
import { startSignalingServer as start, type RunningSignalingServer } from './server';
import type { SignalingConfig } from './config';

export type { RunningSignalingServer, SignalingConfig };

/** Nothing proxies the embedded server, so `x-forwarded-for` is whatever the client wrote. */
export function startSignalingServer(config: SignalingConfig): RunningSignalingServer {
  return start({ ...config, trustProxy: false });
}
