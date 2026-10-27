// Kept stable so Docker (`bun src/index.ts`) and `npm run dev` keep working
// unchanged. The WebSocket server + dispatch live in ./server, in-memory state
// in ./state, per-message handlers in ./handlers/, env-derived limits in
// ./config, and pure (unit-tested) decisions in ./logic.
import { loadConfigFromEnv } from './config';
import { startSignalingServer } from './server';
import { startStatsLog } from './stats';

const server = startSignalingServer(loadConfigFromEnv());
startStatsLog();

// A bind failure surfaces as a clean exit rather than an unhandled rejection.
server.ready.catch((err: Error) => {
  console.error('[signaling] failed to start:', err.message);
  process.exit(1);
});
