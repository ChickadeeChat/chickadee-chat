import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BellOff, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { MAX_WHISPER_RECIPIENTS, type PersistedSettings } from '@chickadee/shared';
import type { ChatIdentity, ChatMessage } from '../../lib/chatTypes';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { patchThreadPref, type WhisperThread, type Whispers } from '../../hooks/useWhispers';
import { ConfirmButton } from '../ConfirmButton';
import { useDraft } from '../../hooks/useDraft';
import { useSetting } from '../../hooks/useSetting';
import { useWheelScrollX } from '../../hooks/useWheelScrollX';
import { contrastInk, userColor } from '../../lib/userColors';
import { initialOf } from '../../lib/initialOf';
import { threadKey, threadMembers, threadPrefKey } from '../../lib/whisper';
import { matchThreads, snippetAround } from '../../lib/chatSearch';
import { ContextMenu, MenuSwitchItem, contextMenuAnchor } from '../ContextMenu';
import { withHighlight } from './ChatMessageText';

type Prefs = PersistedSettings['whisperThreadPrefs'];
type Face = Pick<ChatIdentity, 'name' | 'color' | 'avatarUrl'>;

/** A member's face: their live identity, else the name they last sent under in the thread, else "Someone". */
export function memberFace(userId: string, messages: readonly ChatMessage[], identities: Map<string, ChatIdentity>): Face {
  const live = identities.get(userId);
  if (live) return live;
  const last = messages.filter((m) => m.userId === userId).at(-1);
  return { name: last?.senderName ?? 'Someone', color: userColor(userId), avatarUrl: null };
}

const faceStyle = (f: Face): React.CSSProperties | undefined =>
  f.avatarUrl ? undefined : { background: f.color, color: contrastInk(f.color) };

function AvatarStack({ faces }: { faces: Face[] }): React.JSX.Element {
  return (
    <span className="whisper-stack">
      {faces.slice(0, 3).map((f, i) => (
        <span key={i} className="avatar avatar--sm" style={faceStyle(f)}>
          {f.avatarUrl ? <img src={f.avatarUrl} alt="" /> : initialOf(f.name)}
        </span>
      ))}
    </span>
  );
}

/** Each name in its owner's accent, as chat names are; a custom thread name has no one owner. */
function FaceNames({ faces, custom }: { faces: Face[]; custom?: string }): React.ReactNode {
  return (
    custom ||
    faces.map((f, i) => (
      <span key={i}>
        {i > 0 && ', '}
        <span className="whisper-name" style={{ '--who': f.color } as React.CSSProperties}>
          {f.name}
        </span>
      </span>
    ))
  );
}

/** Under the tabs while a thread is open. */
export function WhisperThreadHeader({
  thread,
  spaceId,
  messages,
  identities,
  onBack,
}: {
  thread: string;
  spaceId: string;
  messages: ChatMessage[];
  identities: Map<string, ChatIdentity>;
  onBack: () => void;
}): React.JSX.Element {
  const [prefs] = useSetting('whisperThreadPrefs');
  const faces = threadMembers(thread).map((id) => memberFace(id, messages, identities));
  return (
    <div className="whisper-head">
      <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to whispers" title="Back to whispers">
        <ArrowLeft size={14} />
      </button>
      <AvatarStack faces={faces} />
      <span className="whisper-head__names">
        <FaceNames faces={faces} custom={prefs[threadPrefKey(spaceId, thread)]?.name} />
      </span>
    </div>
  );
}

interface ThreadMenuProps {
  x: number;
  y: number;
  muted: boolean;
  onToggleMute: () => void;
  onRename: () => void;
  onCloseThread: () => void;
  onDelete: () => void;
  onClose: () => void;
}

function ThreadMenu({ x, y, muted, onToggleMute, onRename, onCloseThread, onDelete, onClose }: ThreadMenuProps): React.JSX.Element {
  return (
    <ContextMenu x={x} y={y} onClose={onClose}>
      <>
        <MenuSwitchItem icon={BellOff} label="Mute" on={muted} onToggle={onToggleMute} />
        <button
          className="menu-item"
          onClick={() => {
            onRename();
            onClose();
          }}
        >
          <Pencil size={14} />
          Rename
        </button>
        <button
          className="menu-item"
          onClick={() => {
            onCloseThread();
            onClose();
          }}
        >
          <X size={14} />
          Close
        </button>
        <ConfirmButton
          className="menu-item menu-item--danger"
          icon={Trash2}
          confirmLabel="Confirm delete?"
          onConfirm={() => {
            onDelete();
            onClose();
          }}
        >
          Delete for me
        </ConfirmButton>
      </>
    </ContextMenu>
  );
}

interface ThreadRowProps {
  thread: WhisperThread;
  identities: Map<string, ChatIdentity>;
  prefs: Prefs;
  spaceId: string;
  renaming: boolean;
  /** The search's matching line, shown in place of the last message. */
  hit?: ChatMessage;
  query: string;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
  onRenameDone: () => void;
  onClose: () => void;
}

function ThreadRow({ thread, identities, prefs, spaceId, renaming, hit, query, onOpen, onMenu, onRenameDone, onClose }: ThreadRowProps): React.JSX.Element {
  const pref = prefs[threadPrefKey(spaceId, thread.key)];
  const rename = useDraft(pref?.name ?? '', (next) => patchThreadPref(spaceId, thread.key, { name: next }), {
    allowEmpty: true,
    onSettle: onRenameDone,
  });
  const faces = thread.members.map((id) => memberFace(id, thread.messages, identities));
  const names = faces.map((f) => f.name).join(', ');
  const last = hit ?? thread.messages[thread.messages.length - 1]!;
  const sender = last.self ? null : memberFace(last.userId, thread.messages, identities);
  return (
    <div
      className="whisper-row"
      onClick={renaming ? undefined : onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        const p = contextMenuAnchor(e);
        onMenu(p.x, p.y);
      }}
    >
      <AvatarStack faces={faces} />
      <span className="whisper-row__text">
        {renaming ? (
          <input
            className="input whisper-row__rename"
            autoFocus
            {...rename.inputProps}
            placeholder={names}
            maxLength={40}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              rename.inputProps.onKeyDown(e);
            }}
          />
        ) : (
          <span className="whisper-row__names">
            <FaceNames faces={faces} custom={pref?.name} />
          </span>
        )}
        <span className="whisper-row__last">
          {sender ? <FaceNames faces={[sender]} /> : 'You'}: {hit ? withHighlight(snippetAround(hit.text, query), query.trim(), hit.id) : last.text || 'Photo'}
        </span>
      </span>
      {pref?.muted && <BellOff size={12} className="whisper-row__muted" aria-label="Muted" />}
      {thread.unread > 0 && <span className="whisper-row__dot" aria-label="unread" />}
      <button
        type="button"
        className="icon-btn icon-btn--sm whisper-row__close"
        aria-label="Close conversation"
        title="Close (comes back with the next message)"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <X size={14} />
      </button>
    </div>
  );
}

function WhisperList({
  whispers,
  spaceId,
  identities,
  prefs,
  query,
  onNew,
}: {
  whispers: Pick<Whispers, 'threads' | 'setOpenThread' | 'deleteThread' | 'closeThread'>;
  spaceId: string;
  identities: Map<string, ChatIdentity>;
  prefs: Prefs;
  query: string;
  onNew: () => void;
}): React.JSX.Element {
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const searching = query.trim() !== '';
  // Closing only hides a conversation, so a search finds closed ones too.
  const found = useMemo(
    () =>
      matchThreads(whispers.threads, query, (t) =>
        [...t.members.map((id) => memberFace(id, t.messages, identities).name), prefs[threadPrefKey(spaceId, t.key)]?.name ?? ''].join('\n'),
      ),
    [whispers.threads, query, identities, prefs, spaceId],
  );
  const shown = searching
    ? found
    : whispers.threads
        .filter((t) => t.messages.at(-1)!.at > (prefs[threadPrefKey(spaceId, t.key)]?.closedAt ?? 0))
        .map((thread) => ({ thread, hitId: null }));
  return (
    <div className="edge-fade edge-fade--fill">
      <div className="whispers edge-fade__scroll">
        <button type="button" className="btn btn--secondary btn--pill btn--soft btn--block" onClick={onNew}>
          <Plus size={16} />
          New whisper
        </button>
        {shown.length === 0 && <p className="chat-panel__empty">{searching ? 'No whispers match that search.' : 'No whispers yet'}</p>}
        {shown.map(({ thread: t, hitId }) => {
          const hit = hitId ? t.messages.find((m) => m.id === hitId) : undefined;
          return (
            <ThreadRow
              key={t.key}
              thread={t}
              identities={identities}
              prefs={prefs}
              spaceId={spaceId}
              renaming={renaming === t.key}
              hit={hit}
              query={query}
              onOpen={() => (hit ? whispers.setOpenThread(t.key, hit.id) : whispers.setOpenThread(t.key))}
              onMenu={(x, y) => setMenu({ key: t.key, x, y })}
              onRenameDone={() => setRenaming(null)}
              onClose={() => whispers.closeThread(t.key)}
            />
          );
        })}
        {/* Portaled: the panel is a size container, so a fixed menu inside it hangs from the panel's corner. */}
        {menu &&
          createPortal(
            <ThreadMenu
              x={menu.x}
              y={menu.y}
              muted={!!prefs[threadPrefKey(spaceId, menu.key)]?.muted}
              onToggleMute={() => patchThreadPref(spaceId, menu.key, { muted: !prefs[threadPrefKey(spaceId, menu.key)]?.muted })}
              onRename={() => setRenaming(menu.key)}
              onCloseThread={() => whispers.closeThread(menu.key)}
              onDelete={() => whispers.deleteThread(menu.key)}
              onClose={() => setMenu(null)}
            />,
            document.body,
          )}
      </div>
    </div>
  );
}

function WhisperPicker({
  threads,
  candidates,
  identities,
  selfUserId,
  onBack,
  onConfirm,
}: {
  threads: WhisperThread[];
  candidates: WhisperCandidate[];
  identities: Map<string, ChatIdentity>;
  selfUserId: string;
  onBack: () => void;
  onConfirm: (members: string[]) => void;
}): React.JSX.Element {
  const [selected, setSelected] = useState<string[]>([]);
  const namesRef = useWheelScrollX();
  const byId = new Map(candidates.map((c) => [c.userId, c]));
  const full = selected.length >= MAX_WHISPER_RECIPIENTS;
  const exists = selected.length > 0 && threads.some((t) => t.key === threadKey(selected, selfUserId));
  const nameOf = (id: string): string => byId.get(id)?.name ?? 'Someone';
  const goLabel = selected.length === 0 ? 'Pick someone' : exists ? 'Open whisper with' : 'Whisper to';

  const toggle = (id: string): void =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id]));

  const tiles = (list: WhisperCandidate[]): React.ReactNode =>
    list.length > 0 && (
      <div className="whisper-grid">
        {list.map((c) => {
          const on = selected.includes(c.userId);
          const capped = !on && full;
          const face = identities.get(c.userId) ?? { name: c.name, color: c.color, avatarUrl: null };
          return (
            <button
              key={c.userId}
              type="button"
              className={`whisper-tile${on ? ' whisper-tile--selected' : ''}`}
              aria-pressed={on}
              disabled={!c.reachable || capped}
              title={!c.reachable ? c.unreachableReason : capped ? `Up to ${MAX_WHISPER_RECIPIENTS} people` : undefined}
              onClick={() => toggle(c.userId)}
            >
              <span className="avatar" style={faceStyle(face)}>
                {face.avatarUrl ? <img src={face.avatarUrl} alt="" /> : initialOf(c.name)}
              </span>
              <span className="whisper-tile__name" style={{ '--who': face.color } as React.CSSProperties}>
                {c.name}
              </span>
              {on && <Check size={12} className="whisper-tile__check" />}
            </button>
          );
        })}
      </div>
    );

  const here = candidates.filter((c) => c.inRoom);
  const elsewhere = candidates.filter((c) => !c.inRoom);

  return (
    <div className="edge-fade edge-fade--fill">
      <div className="whispers edge-fade__scroll">
        <div className="whisper-go">
          <button type="button" className="icon-btn whisper-go__back" onClick={onBack} aria-label="Back to whispers" title="Back to whispers">
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--pill btn--soft btn--block"
            disabled={selected.length === 0}
            aria-label={selected.length === 0 ? goLabel : `${goLabel} ${selected.map(nameOf).join(', ')}`}
            onClick={() => onConfirm(selected)}
          >
            {goLabel}
          </button>
          {/* Always laid out, hidden while empty, so picking the first person shifts nothing below. */}
          <div className={`chat-strip whisper-go__dock${selected.length === 0 ? ' whisper-go__dock--empty' : ''}`}>
            <div className="chat-strip__scroll edge-fade edge-fade--x">
              <div ref={namesRef} className="chat-strip__track edge-fade__scroll">
                {selected.map((id) => (
                  <span key={id} className="whisper-to__name" style={{ '--who': byId.get(id)?.color } as React.CSSProperties}>
                    <span className="whisper-to__text">{nameOf(id)}</span>
                    <button type="button" className="whisper-pill__x" aria-label={`Remove ${nameOf(id)}`} onClick={() => toggle(id)}>
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="edge-fade edge-fade--fill">
          <div className="whisper-picker__scroll edge-fade__scroll">
            {here.length > 0 && <div className="whisper-label">In this room</div>}
            {tiles(here)}
            {elsewhere.length > 0 && <div className="whisper-label">{here.length > 0 ? 'Elsewhere in the Space' : 'In the Space'}</div>}
            {tiles(elsewhere)}
          </div>
        </div>
      </div>
    </div>
  );
}

interface WhispersHomeProps {
  whispers: Pick<Whispers, 'threads' | 'setOpenThread' | 'deleteThread' | 'closeThread'>;
  spaceId: string;
  selfUserId: string;
  identities: Map<string, ChatIdentity>;
  candidates: WhisperCandidate[];
  /** The header search's query; filters the list. */
  query: string;
}

/** The Whispers tab with no thread open: the thread list, or the picker for a new one. */
export function WhispersHome({ whispers, spaceId, selfUserId, identities, candidates, query }: WhispersHomeProps): React.JSX.Element {
  const [picking, setPicking] = useState(false);
  const [prefs] = useSetting('whisperThreadPrefs');
  return picking ? (
    <WhisperPicker
      threads={whispers.threads}
      candidates={candidates}
      identities={identities}
      selfUserId={selfUserId}
      onBack={() => setPicking(false)}
      onConfirm={(members) => {
        whispers.setOpenThread(threadKey(members, selfUserId));
        setPicking(false);
      }}
    />
  ) : (
    <WhisperList whispers={whispers} spaceId={spaceId} identities={identities} prefs={prefs} query={query} onNew={() => setPicking(true)} />
  );
}
