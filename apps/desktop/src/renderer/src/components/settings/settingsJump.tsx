import { createContext, useContext, useState } from 'react';

export interface Jump {
  tab: string;
  section?: string;
  row?: string;
}

export type JumpTarget = Jump & { seq: number };

interface JumpState {
  target: JumpTarget | null;
  jumpTo: (jump: Jump) => void;
}

/** Provided by SettingsShell, which owns the target and scrolls to it once it has rendered. */
export const JumpContext = createContext<JumpState>({ target: null, jumpTo: () => {} });

export function useJump(): (jump: Jump) => void {
  return useContext(JumpContext).jumpTo;
}

/** Reveals what this control hides when a jump names one of its sections or rows. */
export function useReveal(
  match: { sections?: readonly string[]; rows?: readonly string[] },
  reveal: (jump: Jump) => void,
): void {
  const { target } = useContext(JumpContext);
  const [seen, setSeen] = useState<number | null>(null);
  const matches =
    target !== null &&
    ((target.section !== undefined && match.sections?.includes(target.section)) ||
      (target.row !== undefined && match.rows?.includes(target.row)));
  // During render, not in an effect: the reveal must commit with the jump so the shell's scroll finds it.
  if (target && matches && target.seq !== seen) {
    setSeen(target.seq);
    reveal(target);
  }
}
