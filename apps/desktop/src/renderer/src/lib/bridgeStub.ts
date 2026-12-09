import type { vi } from 'vitest';

// A bare `vi.fn()` is a Mock<Procedure | Constructable>, which no concrete function type accepts.
type Stub<T> = T extends (...args: never[]) => unknown ? T | ReturnType<typeof vi.fn> : T extends readonly unknown[] ? T : T extends object ? { [K in keyof T]?: Stub<T[K]> } : T;

/** A test's `window.chickadee`: only what the test uses, checked against the real bridge, so a renamed member fails typecheck. */
export type BridgeStub = Stub<Window['chickadee']>;
