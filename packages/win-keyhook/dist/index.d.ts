export interface KeyEdge {
    /** Set-1 scan code, `0xE000 |` for an extended key: physical, so layout- and NumLock-independent. */
    code: number;
    /** The virtual key Windows assigned this press (under the foreground layout and NumLock), which is what `isKeyDown` reads. */
    vk: number;
    down: boolean;
    ctrl: boolean;
    alt: boolean;
    shift: boolean;
}
/**
 * Installs a system-wide, listen-only keyboard hook (no mouse hook) and calls
 * `onKey` on the JS thread for every key edge, OS key-repeat included. Throws
 * if the hook cannot be installed or the binary cannot load; a second call while
 * running is a no-op.
 */
export declare function start(onKey: (e: KeyEdge) => void): void;
/** Live key state (GetAsyncKeyState); reads up while the secure desktop or an elevated window has the keyboard. Works without the hook. */
export declare function isKeyDown(vk: number): boolean;
/** Removes the hook. Idempotent. */
export declare function stop(): void;
