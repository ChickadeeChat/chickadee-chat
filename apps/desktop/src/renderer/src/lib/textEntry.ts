/**
 * Whether an element is somewhere the user is typing, so a bare-letter binding
 * shouldn't fire. Takes a plain shape rather than an Element so it stays
 * testable in the node-env vitest setup.
 *
 * Only meaningful on the focused (`before-input-event`) path — when the app is
 * unfocused, `document.activeElement` is the body and this correctly no-ops,
 * which is what makes global triggering still work while gaming.
 */
export function isTextEntryTarget(el: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
