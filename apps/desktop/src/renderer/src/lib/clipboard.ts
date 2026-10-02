/** Every copy goes through main: the renderer holds no clipboard-write permission (main's GRANTED_PERMISSIONS). */
export function copyText(text: string): Promise<void> {
  return window.chickadee?.writeClipboard?.(text) ?? Promise.resolve();
}
