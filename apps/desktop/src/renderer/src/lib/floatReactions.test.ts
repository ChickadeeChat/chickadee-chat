import { describe, expect, it } from 'vitest';
import { MAX_RISE, MIN_RISE, NOTE_GLYPHS, clipIcon, pickNoteGlyph, planFloat, type Rect } from './floatReactions';

/** A 1000x800 shell at the viewport origin: round numbers keep the % math readable. */
const SHELL: Rect = { left: 0, top: 0, width: 1000, height: 800 };
/** The stage, inset by a 200px sidebar. */
const STAGE: Rect = { left: 200, top: 40, width: 800, height: 760 };

/** Mid-jitter (0.5) is the no-op offset, so anchored x lands exactly on centre. */
const NO_JITTER = 0.5;

describe('planFloat', () => {
  it('anchors x to the centre of the sender tile', () => {
    // Tile spans 400..600, so its centre is 500 = 50% of the shell.
    const tile: Rect = { left: 400, top: 300, width: 200, height: 150 };
    expect(planFloat(SHELL, tile, STAGE, NO_JITTER, 0).x).toBeCloseTo(50);
  });

  it('spawns off the anchor top edge, measured from the shell bottom', () => {
    // Anchor low enough that the fit-on-screen rule leaves it alone.
    const anchor: Rect = { left: 400, top: 500, width: 200, height: 150 };
    // Shell bottom is 800; the anchor top is at 500 => 300px of spawn height.
    expect(planFloat(SHELL, anchor, STAGE, NO_JITTER, 0).bottom).toBe(300);
  });

  it('rises into the space above the spawn point', () => {
    const anchor: Rect = { left: 400, top: 600, width: 200, height: 150 };
    // bottom = 800 - 600 = 200; headroom = 752 (ceiling) - 200 = 552, which the
    // MAX_RISE ceiling then trims.
    expect(planFloat(SHELL, anchor, STAGE, NO_JITTER, 0).rise).toBe(MAX_RISE);
  });

  it('clamps the rise to a floor when the anchor sits near the top', () => {
    // An anchor at the very top leaves negative headroom; the particle must
    // still travel a deliberate distance rather than a twitch.
    const tile: Rect = { left: 400, top: 10, width: 200, height: 150 };
    expect(planFloat(SHELL, tile, STAGE, NO_JITTER, 0).rise).toBe(MIN_RISE);
  });

  it('keeps the travel inside the shell and the spawn on the anchor', () => {
    // The shell clips, so honouring the rise floor from a high anchor fired the
    // particle straight out of view ("appeared, sat still, vanished"); dropping
    // past the anchor instead put it on someone else's avatar.
    for (const top of [0, 10, 60, 120, 400, 700]) {
      const anchor: Rect = { left: 400, top, width: 48, height: 48 };
      const { bottom, rise } = planFloat(SHELL, anchor, STAGE, NO_JITTER, 0);
      expect(bottom).toBeGreaterThanOrEqual(SHELL.height - (top + 48));
      expect(bottom).toBeLessThanOrEqual(SHELL.height - top);
      expect(bottom + rise).toBeLessThanOrEqual(SHELL.height);
    }
  });

  it('drops a high row avatar no further than its own foot', () => {
    // Row tiles share one avatar column: the old unbounded drop of up to MIN_RISE
    // spawned a top row's particle on a lower row's avatar.
    const avatar: Rect = { left: 16, top: 60, width: 32, height: 32 };
    const { bottom, rise } = planFloat(SHELL, avatar, STAGE, NO_JITTER, 0);
    expect(bottom).toBe(SHELL.height - 92);
    expect(rise).toBe(92);
  });

  it('still drops to fit a full MIN_RISE when the anchor allows it', () => {
    const avatar: Rect = { left: 400, top: 150, width: 96, height: 96 };
    const { bottom, rise } = planFloat(SHELL, avatar, STAGE, NO_JITTER, 0);
    expect(rise).toBe(MIN_RISE);
    expect(bottom + rise).toBe(SHELL.height - 48);
  });

  it('leaves a comfortably-placed anchor untouched', () => {
    // The drop rule must only engage when it has to.
    const anchor: Rect = { left: 400, top: 600, width: 200, height: 150 };
    expect(planFloat(SHELL, anchor, STAGE, NO_JITTER, 0).bottom).toBe(200);
  });

  it('jitters x across the anchor width, never past it', () => {
    // Tile spans 400..600 = 40%..60% of the shell.
    const tile: Rect = { left: 400, top: 300, width: 200, height: 150 };
    expect(planFloat(SHELL, tile, STAGE, 0, 0).x).toBeCloseTo(40);
    expect(planFloat(SHELL, tile, STAGE, 0.999, 0).x).toBeCloseTo(60, 0);
  });

  it('keeps a jittered particle clear of the shell edges', () => {
    const atEdge: Rect = { left: 0, top: 300, width: 4, height: 150 };
    expect(planFloat(SHELL, atEdge, STAGE, 0, 0).x).toBeGreaterThanOrEqual(4);
    const atFarEdge: Rect = { left: 996, top: 300, width: 4, height: 150 };
    expect(planFloat(SHELL, atFarEdge, STAGE, 0.999, 0).x).toBeLessThanOrEqual(96);
  });

  it('falls back to the STAGE band, not the shell, when the tile is unmounted', () => {
    // The whole point: an un-anchored particle must not drift over the sidebar.
    // The band is 20%..80% of the STAGE (200..1000), i.e. 360px..840px, which
    // against the 1000px shell is 36%..84%: the floor is what excludes the
    // 200px sidebar.
    for (const spread of [0, 0.25, 0.5, 0.75, 0.999]) {
      const { x } = planFloat(SHELL, null, STAGE, NO_JITTER, spread);
      expect(x).toBeGreaterThanOrEqual(36);
      expect(x).toBeLessThanOrEqual(84);
    }
  });

  it('falls back to the shell band when there is no stage either', () => {
    const { x, bottom } = planFloat(SHELL, null, null, NO_JITTER, 0.5);
    expect(x).toBeCloseTo(50);
    expect(bottom).toBe(80);
  });

  it('ignores a zero-width tile (mounted but not laid out yet)', () => {
    const collapsed: Rect = { left: 400, top: 300, width: 0, height: 0 };
    // Should take the stage fallback rather than divide by a zero-width anchor.
    expect(planFloat(SHELL, collapsed, STAGE, NO_JITTER, 0).bottom).toBe(80);
  });

  it('returns a usable default when there is no shell to resolve against', () => {
    const plan = planFloat(null, null, null, 0.5, 0.5);
    expect(plan).toEqual({ x: 50, bottom: 80, rise: MIN_RISE });
  });

  it('returns a usable default for a degenerate (zero-area) shell', () => {
    const empty: Rect = { left: 0, top: 0, width: 0, height: 0 };
    expect(planFloat(empty, null, null, 0.5, 0.5).rise).toBe(MIN_RISE);
  });

  it('never spawns below the shell bottom for an off-screen tile', () => {
    // A tile scrolled past the bottom would otherwise yield a negative bottom.
    const below: Rect = { left: 400, top: 900, width: 200, height: 150 };
    expect(planFloat(SHELL, below, STAGE, NO_JITTER, 0).bottom).toBe(0);
  });

  it('handles a shell offset from the viewport origin', () => {
    const offset: Rect = { left: 100, top: 50, width: 1000, height: 800 };
    const tile: Rect = { left: 500, top: 350, width: 200, height: 150 };
    // Tile centre 600 is 500px into a shell starting at 100 => 50%.
    expect(planFloat(offset, tile, null, NO_JITTER, 0).x).toBeCloseTo(50);
    // Shell bottom is 850; tile top 350 => 500.
    expect(planFloat(offset, tile, null, NO_JITTER, 0).bottom).toBe(500);
  });
});

describe('pickNoteGlyph', () => {
  it('spans the full glyph set across [0, 1)', () => {
    expect(pickNoteGlyph(0)).toBe('♪');
    expect(pickNoteGlyph(0.5)).toBe('♫');
    expect(pickNoteGlyph(0.99)).toBe('♬');
  });

  it('never falls off the end for an r of exactly 1', () => {
    // Math.random() is [0, 1), but a caller passing 1 must not yield undefined.
    expect(NOTE_GLYPHS).toContain(pickNoteGlyph(1));
  });

  it('clamps a nonsense r rather than returning undefined', () => {
    expect(NOTE_GLYPHS).toContain(pickNoteGlyph(-5));
    expect(NOTE_GLYPHS).toContain(pickNoteGlyph(42));
  });
});

describe('clipIcon', () => {
  const sender = [{ hash: 'h1' }, { hash: 'h2', icon: 'bell' as const }];
  const other = [{ hash: 'h1', icon: 'drum' as const }];

  it("takes the first owner's icon, skipping owners without one", () => {
    expect(clipIcon('h2', [sender, other])).toBe('bell');
    expect(clipIcon('h1', [undefined, sender, other])).toBe('drum');
  });

  it('is undefined when nobody gave the clip an icon', () => {
    expect(clipIcon('h3', [sender, other])).toBeUndefined();
  });
});
