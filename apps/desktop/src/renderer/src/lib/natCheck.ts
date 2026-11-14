import { useSyncExternalStore } from 'react';

export type NatVerdict = 'open' | 'strict' | 'blocked' | 'no-stun';

/** Gathering was measured never to finish with our STUN list, so the check cuts it off. */
const NAT_CHECK_MS = 3_000;

interface GatheredCandidate {
  type: string;
  protocol: string;
  port: number | null;
  relatedPort: number | null;
}

export function classifyNat(candidates: GatheredCandidate[]): NatVerdict {
  // Chromium merges identical reflexive candidates, so two mapped ports for one local port means the router maps per destination.
  const portsByBase = new Map<number | null, Set<number | null>>();
  for (const c of candidates) {
    if (c.type !== 'srflx' || c.protocol !== 'udp') continue;
    const ports = portsByBase.get(c.relatedPort) ?? new Set();
    ports.add(c.port);
    portsByBase.set(c.relatedPort, ports);
  }
  if ([...portsByBase.values()].some((ports) => ports.size > 1)) return 'strict';
  return portsByBase.size > 0 ? 'open' : 'blocked';
}

let verdict: NatVerdict | null = null;
let running: Promise<NatVerdict> | null = null;
const listeners = new Set<() => void>();

export function lastNatVerdict(): NatVerdict | null {
  return verdict;
}

export function useNatVerdict(): NatVerdict | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    lastNatVerdict,
  );
}

async function gather(iceServers: RTCIceServer[], Pc: typeof RTCPeerConnection): Promise<NatVerdict> {
  const stun = iceServers.filter((s) => [s.urls].flat().every((u) => u.startsWith('stun')));
  if (stun.length === 0) return 'no-stun';
  const pc = new Pc({ iceServers: stun });
  const found: GatheredCandidate[] = [];
  try {
    const finished = new Promise<void>((resolve) => {
      const cutoff = setTimeout(resolve, NAT_CHECK_MS);
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          const { type, protocol, port, relatedPort } = e.candidate;
          found.push({ type: type ?? '', protocol: protocol ?? '', port, relatedPort });
        } else {
          clearTimeout(cutoff);
          resolve();
        }
      };
    });
    pc.createDataChannel('net');
    await pc.setLocalDescription(await pc.createOffer());
    await finished;
  } finally {
    pc.close();
  }
  return classifyNat(found);
}

/** One run at a time: a call while one runs shares it. */
export function checkNetwork(iceServers: RTCIceServer[], Pc: typeof RTCPeerConnection = RTCPeerConnection): Promise<NatVerdict> {
  running ??= gather(iceServers, Pc)
    .then((v) => {
      verdict = v;
      for (const listener of listeners) listener();
      console.info(`[net] network check: ${v}`);
      return v;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Test seam: forget the stored verdict. */
export function resetNatCheck(): void {
  verdict = null;
  running = null;
}
