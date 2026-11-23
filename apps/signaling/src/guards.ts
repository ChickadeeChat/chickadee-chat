import { CONNECTION_RATE_LIMIT, CONNECTION_RATE_WINDOW_MS, MAX_CONNECTIONS_PER_IP, MSG_BYTE_RATE_LIMIT, MSG_RATE_LIMIT, MSG_RATE_WINDOW_MS } from './config';
import { addressKey, bumpRateWindow, type RateWindow } from './logic';

export interface IpSlot {
  admitted: boolean;
  /** Idempotent: a socket can end via both 'close' and 'error'. */
  release: () => void;
}

export interface ConnectionGuards {
  /** True once this socket exceeds the message or the byte rate window. */
  isRateLimited: (socket: object, bytes: number, now?: number) => boolean;
  admitIp: (ip: string) => IpSlot;
  /** Whether a new connection from this address fits its CONNECTION_RATE_LIMIT. */
  admitConnection: (address: string, now?: number) => boolean;
  /** Live slot count for an address; test seam, not used by the server. */
  ipCount: (ip: string) => number;
}

/**
 * Per-server admission state: the message rate window per socket and the
 * concurrent-connection count per address. A factory rather than module state
 * because the server is embeddable: the desktop app starts and stops one
 * in-process, and two servers must not share a counter.
 *
 * The rate-window arithmetic itself is the pure `bumpRateWindow` in logic.ts.
 */
export function createConnectionGuards(): ConnectionGuards {
  const rate = new WeakMap<object, RateWindow>();
  const byteRate = new WeakMap<object, RateWindow>();
  const connectionsByIp = new Map<string, number>();
  // One window for every address, emptied as it lapses, so a scan from many addresses holds entries for a window at most.
  const fresh = new Map<string, number>();
  let freshResetAt = 0;

  return {
    isRateLimited(socket, bytes, now = Date.now()) {
      const messages = bumpRateWindow(rate.get(socket), now, MSG_RATE_LIMIT, MSG_RATE_WINDOW_MS);
      const volume = bumpRateWindow(byteRate.get(socket), now, MSG_BYTE_RATE_LIMIT, MSG_RATE_WINDOW_MS, bytes);
      rate.set(socket, messages.window);
      byteRate.set(socket, volume.window);
      return messages.limited || volume.limited;
    },

    /**
     * Counted here rather than in `verifyClient` on purpose: a verifyClient
     * rejection never fires a 'connection' event, so an increment there would
     * have no matching decrement and would leak on any handshake that failed
     * afterwards. Admitting the socket and closing it immediately costs one
     * handshake, bounded by the global cap in the server.
     */
    admitIp(address) {
      const ip = addressKey(address);
      const count = (connectionsByIp.get(ip) ?? 0) + 1;
      if (count > MAX_CONNECTIONS_PER_IP) return { admitted: false, release: () => {} };
      connectionsByIp.set(ip, count);

      let released = false;
      return {
        admitted: true,
        release: () => {
          if (released) return;
          released = true;
          const remaining = (connectionsByIp.get(ip) ?? 1) - 1;
          if (remaining > 0) connectionsByIp.set(ip, remaining);
          else connectionsByIp.delete(ip);
        },
      };
    },

    admitConnection(address, now = Date.now()) {
      if (now > freshResetAt) {
        fresh.clear();
        freshResetAt = now + CONNECTION_RATE_WINDOW_MS;
      }
      const key = addressKey(address);
      const count = (fresh.get(key) ?? 0) + 1;
      fresh.set(key, count);
      return count <= CONNECTION_RATE_LIMIT;
    },

    ipCount: (address) => connectionsByIp.get(addressKey(address)) ?? 0,
  };
}
