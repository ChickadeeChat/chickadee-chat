/**
 * Marks <html data-kbd> while focus is being moved by keyboard. A text field matches
 * :focus-visible on a click too, so theme.css keys its orange ring on this instead.
 */

const root = document.documentElement;

// Bubble phase: a Tab a field consumed (the chat picker's completion) arrives defaultPrevented.
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.defaultPrevented) root.setAttribute('data-kbd', '');
});
window.addEventListener('pointerdown', () => root.removeAttribute('data-kbd'), true);
