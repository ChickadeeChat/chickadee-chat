// Fill screen's floating bottom control bar reveals when the pointer nears
// the bottom edge of the window. The zone must comfortably exceed the
// floating bar's own rendered height + its inset gap from the edge, or
// hovering the bar's own top edge could fall outside the zone.
export const DEFAULT_REVEAL_ZONE_PX = 90;

export function shouldRevealControlBar(
  mouseY: number,
  windowHeight: number,
  revealZonePx: number = DEFAULT_REVEAL_ZONE_PX,
): boolean {
  return windowHeight - mouseY < revealZonePx;
}
