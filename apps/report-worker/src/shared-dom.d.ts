// @chickadee/shared/report reaches protocol.ts through sanitize.ts (type-only), which names these DOM types the Worker lib lacks.
type RTCSessionDescriptionInit = unknown;
type RTCIceCandidateInit = unknown;
