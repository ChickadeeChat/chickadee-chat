// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { HealthUi } from '../webrtc/connectionHealthPolicy';
import { linkNoteOf, type LinkNote } from './linkNote';

type Row = [string, 'ours' | 'theirs' | undefined, HealthUi, RTCPeerConnectionState, boolean, LinkNote | null];

const ROWS: Row[] = [
  ['key ours beats unreachable health', 'ours', 'unreachable', 'connected', false, 'key-ours'],
  ['key theirs beats unreachable health', 'theirs', 'unreachable', 'connected', false, 'key-theirs'],
  ['unreachable health beats a failed state', undefined, 'unreachable', 'failed', false, 'unreachable'],
  ['health failed', undefined, 'failed', 'connected', false, 'lost'],
  ['health recovering', undefined, 'recovering', 'connected', false, 'reconnecting'],
  ['state new', undefined, 'ok', 'new', false, 'connecting'],
  ['state connecting', undefined, 'ok', 'connecting', false, 'connecting'],
  ['state disconnected', undefined, 'ok', 'disconnected', false, 'reconnecting'],
  ['state failed', undefined, 'ok', 'failed', false, 'lost'],
  ['state closed', undefined, 'ok', 'closed', false, 'closed'],
  ['connected and ok', undefined, 'ok', 'connected', false, null],
  ['connected, ok and weak', undefined, 'ok', 'connected', true, 'weak'],
  ['disconnected outranks weak', undefined, 'ok', 'disconnected', true, 'reconnecting'],
  ['recovering outranks weak', undefined, 'recovering', 'connected', true, 'reconnecting'],
];

describe('linkNoteOf', () => {
  it.each(ROWS)('puts a missing key, then health, then the raw state, then a weak link: %s', (_name, keyGate, health, connectionState, weak, note) => {
    expect(linkNoteOf({ keyGate, health, connectionState, weak })).toBe(note);
  });
});
