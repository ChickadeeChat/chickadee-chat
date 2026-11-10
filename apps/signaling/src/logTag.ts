import { createHmac, randomBytes } from 'node:crypto';

// Per process: a tag follows one id through this run's log, and cannot be matched across restarts or hosts.
const KEY = randomBytes(32);

/** An id as the log may show it: a Space id is half an invite code, and a userId is the same in every Space. */
export function logTag(id: string): string {
  return createHmac('sha256', KEY).update(id).digest('base64url').slice(0, 8);
}
