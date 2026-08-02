import { useCallback, useEffect, useRef, useState } from 'react';
import type { Peer } from '@chickadee/shared';
import type { ChatMessage } from '../components/ChatPanel';
import { SELF_COLOR, resolveAccentColor } from '../lib/userColors';
import { planFloat, type FloatPlan, type Rect } from '../lib/floatReactions';
import type { MessageListener, Signaling } from './useSignaling';
import { playSfx } from '../lib/sfx';
import { store } from '../lib/settings';

export interface FloatReaction {
  id: number;
  emoji: string;
  /** Horizontal spawn point, as a % of the app shell's width. */
  x: number;
  /** Spawn height above the shell's bottom edge, in px. */
  bottom: number;
  /** How far to rise, in px — sized to the space above the spawn point. */
  rise: number;
  /** Sway amplitude in px; the sign picks the initial drift direction. */
  sway: number;
  /** Total rotation over the rise, in degrees. */
  spin: number;
  /** Lifetime in ms — drives both the CSS animation and the removal timer. */
  duration: number;
}

interface UseRoomChatArgs {
  signaling: Signaling;
  displayName: string;
  /** Local user's effective accent color (chosen, else the deterministic auto color). */
  selfColor: string;
  /** Current room id; chat is ephemeral and clears when it changes. */
  roomId: string | null;
  /**
   * Whether the window is actually on screen. Reactions are purely decorative,
   * so while minimized we skip spawning the DOM for them entirely.
   */
  isVisible: boolean;
  onNewMessage?: (msg: ChatMessage) => void;
  onSelfMessage?: (msg: ChatMessage) => void;
}

export interface RoomChat {
  messages: ChatMessage[];
  floats: FloatReaction[];
  sendChat: (text: string) => void;
  react: (emoji: string) => void;
}

/** Cap on retained chat history — bounds the JS array and the DOM (ChatPanel renders 1:1). */
const MAX_MESSAGES = 300;

/**
 * Cap on simultaneously-live float particles (drop-oldest). Lifetimes are long
 * enough now that a full room reacting at once would otherwise pile up an
 * unbounded number of animated layers — the one thing here that actually costs.
 */
const MAX_FLOATS = 30;

function nowTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function readRect(el: Element | null | undefined): Rect | null {
  if (!el) return null;
  const { left, top, width, height } = el.getBoundingClientRect();
  return { left, top, width, height };
}

/**
 * Read the layout a reaction spawns against, once per particle — never per
 * frame. The decisions themselves are the pure `planFloat`; this is only the
 * DOM read feeding it. `fromId` is a peer session id, or 'self'.
 *
 * Anchors to the sender's AVATAR rather than their tile: tiles can run the full
 * height of the stage, which would leave a tile-anchored particle spawning at
 * the very top with nowhere to travel. Falls back to the tile box if the avatar
 * isn't mounted (it's swapped between two positions as the camera toggles).
 */
function measureFloat(fromId: string): FloatPlan {
  const tile = document.querySelector(`[data-peer-id="${CSS.escape(fromId)}"]`);
  const anchor = tile?.querySelector('[data-reaction-anchor]') ?? tile;
  return planFloat(
    readRect(document.querySelector('.app')),
    readRect(anchor),
    readRect(document.querySelector('.main')),
    Math.random(),
    Math.random(),
  );
}

/**
 * Room chat over the signaling relay. Outgoing messages echo optimistically;
 * inbound `chat` events (from `signaling.subscribe`) are appended with the
 * sender's name + accent color, and reactions also spawn a floating emoji.
 * Chat is ephemeral — cleared whenever the room changes.
 */
export function useRoomChat({ signaling, displayName, selfColor, roomId, isVisible, onNewMessage, onSelfMessage }: UseRoomChatArgs): RoomChat {
  const { subscribe, send } = signaling;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [floats, setFloats] = useState<FloatReaction[]>([]);

  // Latest values for the stable inbound handler.
  const peersRef = useRef<Peer[]>(signaling.peers);
  peersRef.current = signaling.peers;
  const selfColorRef = useRef(selfColor);
  selfColorRef.current = selfColor;
  const nameRef = useRef(displayName);
  nameRef.current = displayName;
  const onNewMessageRef = useRef(onNewMessage);
  onNewMessageRef.current = onNewMessage;
  const onSelfMessageRef = useRef(onSelfMessage);
  onSelfMessageRef.current = onSelfMessage;
  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;
  const idRef = useRef(0);
  // Pending float removals, so a room change or unmount can cancel them.
  const floatTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());

  const nextId = (): number => (idRef.current += 1);

  /** `fromId` is the sender's tile anchor — a peer session id, or 'self'. */
  const spawnFloat = useCallback((emoji: string, fromId: string) => {
    // Nothing to see while minimized — don't build the DOM for it at all.
    if (!visibleRef.current) return;

    const id = nextId();
    const { x, bottom, rise } = measureFloat(fromId);
    const float: FloatReaction = {
      id,
      emoji,
      x,
      bottom,
      rise,
      sway: (10 + Math.random() * 14) * (Math.random() < 0.5 ? -1 : 1),
      spin: Math.random() * 16 - 8,
      duration: 2900 + Math.random() * 600,
    };
    // Drop-oldest keeps the live layer count bounded under a reaction flurry.
    setFloats((f) => [...f, float].slice(-MAX_FLOATS));

    const timer = setTimeout(() => {
      floatTimersRef.current.delete(timer);
      setFloats((f) => f.filter((i) => i.id !== id));
    }, float.duration);
    floatTimersRef.current.add(timer);
  }, []);

  // Clear history when the room changes (ephemeral). Float lifetimes now
  // outlive a quick room hop, so their pending removals have to be cancelled
  // with them rather than firing against the next room's list.
  useEffect(() => {
    setMessages([]);
    setFloats([]);
    const timers = floatTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, [roomId]);

  // Inbound chat / reactions from other peers.
  useEffect(() => {
    const handle: MessageListener = (msg) => {
      if (msg.type !== 'chat') return;

      const peer = peersRef.current.find((p) => p.id === msg.from);
      const color = peer ? resolveAccentColor(peer.accentColor, peer.userId) : SELF_COLOR;

      if (msg.reaction) {
        // Honor the local "disable reactions" setting — drop incoming floats.
        if (store.getReactionsEnabled()) spawnFloat(msg.text, msg.from);
      } else {
        if (store.getSfxEnabled() && store.getSfxChatEnabled()) {
          playSfx('chat', store.getSfxVolume());
        }

        const message: ChatMessage = {
          id: nextId(),
          senderName: peer?.displayName ?? 'Someone',
          color,
          text: msg.text,
          time: nowTime(),
          // Look up the sender's synced voice preference so TTS reads them in their chosen voice.
          voicePreference: peer?.voicePreference ?? '',
        };
        setMessages((m) => [...m, message].slice(-MAX_MESSAGES));
        onNewMessageRef.current?.(message);
      }
    };
    return subscribe(handle);
  }, [subscribe, spawnFloat]);

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const message: ChatMessage = { id: nextId(), senderName: nameRef.current, color: selfColorRef.current, text: trimmed, time: nowTime() };
      setMessages((m) => [...m, message].slice(-MAX_MESSAGES));
      onSelfMessageRef.current?.(message);
      send({ type: 'chat', text: trimmed });
    },
    [send],
  );

  const react = useCallback(
    (emoji: string) => {
      spawnFloat(emoji, 'self');
      send({ type: 'chat', text: emoji, reaction: true });
    },
    [send, spawnFloat],
  );

  return { messages, floats, sendChat, react };
}
