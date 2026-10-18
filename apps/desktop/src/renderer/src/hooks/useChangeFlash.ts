import { useRef } from 'react';

export const STATUS_FLASH_MS = 4000; // keep in step with --dur-4

/** True for STATUS_FLASH_MS after `value` changes; never for the value it mounted with. Key the flash element on `value` so each change replays its CSS animation. */
export function useChangeFlash(value: string): boolean {
  const ref = useRef({ value, at: -Infinity });
  if (ref.current.value !== value) ref.current = { value, at: Date.now() };
  return Date.now() - ref.current.at < STATUS_FLASH_MS;
}
