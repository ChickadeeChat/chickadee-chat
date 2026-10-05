import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowLeft, BellOff, Check, Pencil, Trash2 } from 'lucide-react';
import { MAX_WHISPER_RECIPIENTS } from '@chickadee/shared';
import type { ChatIdentity, ChatMessage } from '../../lib/chatTypes';
import type { WhisperCandidate } from '../../hooks/useWhisperCandidates';
import { patchThreadPref, type WhisperThread, type Whispers } from '../../hooks/useWhispers';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { useSetting } from '../../hooks/useSetting';
import { contrastInk, userColor } from '../../lib/userColors';
import { threadKey, threadMembers, threadPrefKey } from '../../lib/whisper';
import { ContextMenu, MenuSwitchItem, contextMenuAnchor } from '../ContextMenu';

type Prefs = Record<string, { muted?: boolean; name?: string }>;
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
          {f.avatarUrl ? <img src={f.avatarUrl} alt="" /> : f.name.charAt(0).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

function threadTitle(key: string, names: string[], prefs: Prefs, spaceId: string): string {
  return prefs[threadPrefKey(spaceId, key)]?.name || names.join(', ');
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
      <span className="whisper-head__names">{threadTitle(thread, faces.map((f) => f.name), prefs, spaceId)}</span>
    </div>
  );
}

interface ThreadMenuProps {
  x: number;
  y: number;
  muted: boolean;
  onToggleMute: () => void;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
}

function ThreadMenu({ x, y, muted, onToggleMute, onRename, onDelete, onClose }: ThreadMenuProps): React.JSX.Element {
  const del = useArmThenConfirm();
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
          className={`menu-item menu-item--danger${del.armed ? ' menu-item--armed-danger' : ''}`}
          onClick={() =>
            del.press(() => {
              onDelete();
              onClose();
            })
          }
        >
          {del.armed ? <AlertTriangle size={14} /> : <Trash2 size={14} />}
          {del.armed ? 'Confirm delete?' : 'Delete for me'}
        </button>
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
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
  onRenameDone: () => void;
}

function ThreadRow({ thread, identities, prefs, spaceId, renaming, onOpen, onMenu, onRenameDone }: ThreadRowProps): React.JSX.Element {
  const pref = prefs[threadPrefKey(spaceId, thread.key)];
  const faces = thread.members.map((id) => memberFace(id, thread.messages, identities));
  const names = faces.map((f) => f.name).join(', ');
  const last = thread.messages[thread.messages.length - 1]!;
  const who = last.self ? 'You' : memberFace(last.userId, thread.messages, identities).name;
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
            defaultValue={pref?.name ?? ''}
            placeholder={names}
            maxLength={40}
            onClick={(e) => e.stopPropagation()}
            onBlur={onRenameDone}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                patchThreadPref(spaceId, thread.key, { name: e.currentTarget.value.trim() });
                onRenameDone();
              } else if (e.key === 'Escape') {
                onRenameDone();
              }
            }}
          />
        ) : (
          <span className="whisper-row__names">{pref?.name || names}</span>
        )}
        <span className="whisper-row__last">
          {who}: {last.text || 'Photo'}
        </span>
      </span>
      {pref?.muted && <BellOff size={12} className="whisper-row__muted" aria-label="Muted" />}
      {thread.unread > 0 && <span className="whisper-row__dot" aria-label="unread" />}
    </div>
  );
}

function WhisperList({
  whispers,
  spaceId,
  identities,
  prefs,
  onNew,
}: {
  whispers: Pick<Whispers, 'threads' | 'setOpenThread' | 'deleteThread'>;
  spaceId: string;
  identities: Map<string, ChatIdentity>;
  prefs: Prefs;
  onNew: () => void;
}): React.JSX.Element {
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div className="whispers">
      <button type="button" className="btn btn--primary btn--block" onClick={onNew}>
        New whisper
      </button>
      {whispers.threads.length === 0 && <p className="chat-panel__empty">No whispers yet</p>}
      {whispers.threads.map((t) => (
        <ThreadRow
          key={t.key}
          thread={t}
          identities={identities}
          prefs={prefs}
          spaceId={spaceId}
          renaming={renaming === t.key}
          onOpen={() => whispers.setOpenThread(t.key)}
          onMenu={(x, y) => setMenu({ key: t.key, x, y })}
          onRenameDone={() => setRenaming(null)}
        />
      ))}
      {/* Portaled: the panel is a size container, so a fixed menu inside it hangs from the panel's corner. */}
      {menu &&
        createPortal(
          <ThreadMenu
            x={menu.x}
            y={menu.y}
            muted={!!prefs[threadPrefKey(spaceId, menu.key)]?.muted}
            onToggleMute={() => patchThreadPref(spaceId, menu.key, { muted: !prefs[threadPrefKey(spaceId, menu.key)]?.muted })}
            onRename={() => setRenaming(menu.key)}
            onDelete={() => whispers.deleteThread(menu.key)}
            onClose={() => setMenu(null)}
          />,
          document.body,
        )}
    </div>
  );
}

function WhisperPicker({
  threads,
  candidates,
  identities,
  selfUserId,
  spaceId,
  prefs,
  onBack,
  onConfirm,
}: {
  threads: WhisperThread[];
  candidates: WhisperCandidate[];
  identities: Map<string, ChatIdentity>;
  selfUserId: string;
  spaceId: string;
  prefs: Prefs;
  onBack: () => void;
  onConfirm: (members: string[]) => void;
}): React.JSX.Element {
  const [selected, setSelected] = useState<string[]>([]);
  const byId = new Map(candidates.map((c) => [c.userId, c]));
  const full = selected.length >= MAX_WHISPER_RECIPIENTS;
  const exists = selected.length > 0 && threads.some((t) => t.key === threadKey(selected, selfUserId));
  const names = selected.map((id) => byId.get(id)?.name ?? 'Someone').join(', ');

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
                {face.avatarUrl ? <img src={face.avatarUrl} alt="" /> : c.name.charAt(0).toUpperCase()}
              </span>
              <span className="whisper-tile__name">{c.name}</span>
              {on && <Check size={12} className="whisper-tile__check" />}
            </button>
          );
        })}
      </div>
    );

  const groups = threads.filter((t) => t.members.length >= 2);
  const here = candidates.filter((c) => c.inRoom);
  const elsewhere = candidates.filter((c) => !c.inRoom);

  return (
    <div className="whispers">
      <div className="whisper-picker__head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to whispers" title="Back to whispers">
          <ArrowLeft size={14} />
        </button>
        <span>New whisper</span>
      </div>
      <div className="whisper-picker__scroll">
        {groups.length > 0 && (
          <>
            <div className="whisper-label">Recent groups</div>
            <div className="whisper-chips">
              {groups.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="whisper-pill"
                  onClick={() => setSelected(t.members.filter((id) => byId.get(id)?.reachable).slice(0, MAX_WHISPER_RECIPIENTS))}
                >
                  {threadTitle(t.key, t.members.map((id) => memberFace(id, t.messages, identities).name), prefs, spaceId)}
                </button>
              ))}
            </div>
          </>
        )}
        {here.length > 0 && <div className="whisper-label">In this room</div>}
        {tiles(here)}
        {elsewhere.length > 0 && <div className="whisper-label">{here.length > 0 ? 'Elsewhere in the Space' : 'In the Space'}</div>}
        {tiles(elsewhere)}
      </div>
      <div className="whisper-picker__foot">
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary whisper-picker__go" disabled={selected.length === 0} onClick={() => onConfirm(selected)}>
          {selected.length === 0 ? 'Pick someone' : `${exists ? 'Open whisper with' : 'Whisper to'} ${names}`}
        </button>
      </div>
    </div>
  );
}

interface WhispersHomeProps {
  whispers: Pick<Whispers, 'threads' | 'setOpenThread' | 'deleteThread'>;
  spaceId: string;
  selfUserId: string;
  identities: Map<string, ChatIdentity>;
  candidates: WhisperCandidate[];
}

/** The Whispers tab with no thread open: the thread list, or the picker for a new one. */
export function WhispersHome({ whispers, spaceId, selfUserId, identities, candidates }: WhispersHomeProps): React.JSX.Element {
  const [picking, setPicking] = useState(false);
  const [prefs] = useSetting('whisperThreadPrefs');
  return picking ? (
    <WhisperPicker
      threads={whispers.threads}
      candidates={candidates}
      identities={identities}
      selfUserId={selfUserId}
      spaceId={spaceId}
      prefs={prefs}
      onBack={() => setPicking(false)}
      onConfirm={(members) => {
        whispers.setOpenThread(threadKey(members, selfUserId));
        setPicking(false);
      }}
    />
  ) : (
    <WhisperList whispers={whispers} spaceId={spaceId} identities={identities} prefs={prefs} onNew={() => setPicking(true)} />
  );
}
