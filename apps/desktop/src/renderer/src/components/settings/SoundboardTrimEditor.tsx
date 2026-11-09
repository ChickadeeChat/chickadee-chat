import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CircleAlert, Play, Square } from 'lucide-react';
import {
  MIN_SOUNDBOARD_TRIM_MS,
  isStoredTrim,
  normalizeClipTrim,
  trimEdgeFades,
  type SoundboardLibraryClip,
  type SoundboardTrimRange,
} from '@chickadee/shared';
import { useOverlay } from '../../lib/overlays';
import { computeWaveformPeaks } from '../../lib/waveformPeaks';
import { decodeClip, playClip, previewingClipId, stopClipPreview, subscribeClipPreview } from '../../lib/soundboardPlayer';

interface SoundboardTrimEditorProps {
  clip: SoundboardLibraryClip;
  onClose: () => void;
}

type Edge = 'startMs' | 'endMs';

const TRIM_ERRORS = {
  invalid: "That selection can't be saved.",
  duplicate: 'That sound is already in your library.',
  failed: "Couldn't trim this sound.",
} as const;

function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(2);
}

/** Moves one edge, keeping it inside the clip and at least the minimum length from the other. */
function moveEdge(sel: SoundboardTrimRange, edge: Edge, ms: number, fullMs: number): SoundboardTrimRange {
  const at = Math.round(ms);
  return edge === 'startMs'
    ? { ...sel, startMs: Math.max(0, Math.min(at, sel.endMs - MIN_SOUNDBOARD_TRIM_MS)) }
    : { ...sel, endMs: Math.min(fullMs, Math.max(at, sel.startMs + MIN_SOUNDBOARD_TRIM_MS)) };
}

/** Applies every parseable keystroke live, so there is no pending text for a handle drag to race. */
function TrimField({
  label,
  valueMs,
  disabled,
  onChange,
}: {
  label: string;
  valueMs: number;
  disabled: boolean;
  onChange: (ms: number) => void;
}): React.JSX.Element {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="soundboard-trim__field">
      <span>{label}</span>
      <input
        className="input soundboard-trim__input"
        inputMode="decimal"
        aria-label={`${label} (seconds)`}
        disabled={disabled}
        value={text ?? formatSeconds(valueMs)}
        onChange={(e) => {
          setText(e.target.value);
          const seconds = Number(e.target.value);
          if (e.target.value.trim() && Number.isFinite(seconds)) onChange(seconds * 1000);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span>s</span>
    </label>
  );
}

/**
 * Trims one of the user's own clips: a nested overlay over Settings, rendered as
 * a sibling of the group list for the reasons documented on SoundboardAppearancePicker.
 *
 * Every selection is relative to the clip's untrimmed ORIGINAL, which main keeps,
 * so reopening shows the saved cut and a clip can be lengthened again. The
 * waveform is drawn once; a drag only moves the overlays above it.
 *
 * Saves through the bridge directly, the SoundboardStorageRow precedent: the
 * manifest push that follows updates the library like any other edit, and a
 * successful save changes the clip's hash, which also unmounts this.
 */
export function SoundboardTrimEditor({ clip, onClose }: SoundboardTrimEditorProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  useOverlay({ onClose, root });
  const base = clip.trim?.original ?? clip;
  const fullMs = base.durationMs;
  const [sel, setSel] = useState<SoundboardTrimRange>(() =>
    clip.trim ? { startMs: clip.trim.startMs, endMs: clip.trim.endMs } : { startMs: 0, endMs: fullMs },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ edge: Edge; left: number; width: number } | null>(null);
  const previewing = useSyncExternalStore(subscribeClipPreview, () => previewingClipId() === base.hash);

  const selection = normalizeClipTrim(sel, fullMs);
  const canSave = !saving && selection !== null && !isStoredTrim(clip, selection);
  const isFull = sel.startMs === 0 && sel.endMs === fullMs;
  const pct = (ms: number): string => `${(ms / fullMs) * 100}%`;

  useEffect(() => stopClipPreview, []);

  useEffect(() => {
    let cancelled = false;
    void decodeClip(base.hash, 'custom').then((buffer) => {
      const canvas = canvasRef.current;
      if (cancelled || !buffer || !canvas) return;
      const g = canvas.getContext('2d');
      if (!g) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      const peaks = computeWaveformPeaks(buffer.getChannelData(0), canvas.width);
      const loudest = peaks.reduce((max, v) => Math.max(max, v), 0) || 1;
      g.fillStyle = getComputedStyle(canvas).color;
      peaks.forEach((peak, x) => {
        const h = Math.max(ratio, (peak / loudest) * canvas.height);
        g.fillRect(x, (canvas.height - h) / 2, 1, h);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [base.hash]);

  // The nearer edge follows the pointer, so a click anywhere on the wave moves an edge there.
  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>): void {
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.button !== 0 || saving || rect.width <= 0) return;
    const ms = ((e.clientX - rect.left) / rect.width) * fullMs;
    const edge: Edge = Math.abs(ms - sel.startMs) <= Math.abs(ms - sel.endMs) ? 'startMs' : 'endMs';
    dragRef.current = { edge, left: rect.left, width: rect.width };
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel((s) => moveEdge(s, edge, ms, fullMs));
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;
    if (!drag) return;
    setSel((s) => moveEdge(s, drag.edge, ((e.clientX - drag.left) / drag.width) * fullMs, fullMs));
  }

  function endDrag(): void {
    dragRef.current = null;
  }

  function togglePreview(): void {
    if (previewing) {
      stopClipPreview();
      return;
    }
    if (!selection) return;
    const range = selection === 'full' ? { startMs: 0, endMs: fullMs } : selection;
    void playClip(base.hash, 'custom', true, { ...range, ...trimEdgeFades(range, fullMs) });
  }

  async function save(): Promise<void> {
    const bridge = window.chickadee?.soundboard;
    if (!canSave || !bridge) return;
    stopClipPreview();
    setSaving(true);
    setError(null);
    const result = await bridge
      .trimClip(clip.hash, sel)
      .catch(() => ({ ok: false as const, error: 'failed' as const }));
    if (result.ok) {
      onClose();
      return;
    }
    setSaving(false);
    setError(TRIM_ERRORS[result.error]);
  }

  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={onClose}>
      <div
        ref={root}
        className="soundboard-trim dialog-surface"
        role="dialog"
        aria-modal="true"
        aria-label={`Trim ${clip.name}`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-title">Trim &ldquo;{clip.name}&rdquo;</div>
        <span className="hint">Drag an edge or type a time. The full sound is kept, so you can change this later.</span>

        <div
          className="soundboard-trim__wave"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <canvas ref={canvasRef} className="soundboard-trim__canvas" />
          <div className="soundboard-trim__shade" style={{ left: 0, width: pct(sel.startMs) }} />
          <div className="soundboard-trim__shade" style={{ left: pct(sel.endMs), right: 0 }} />
          <div className="soundboard-trim__handle" style={{ left: pct(sel.startMs) }} />
          <div className="soundboard-trim__handle" style={{ left: pct(sel.endMs) }} />
        </div>

        <div className="soundboard-trim__fields">
          <TrimField
            label="Start"
            valueMs={sel.startMs}
            disabled={saving}
            onChange={(ms) => setSel((s) => moveEdge(s, 'startMs', ms, fullMs))}
          />
          <TrimField
            label="End"
            valueMs={sel.endMs}
            disabled={saving}
            onChange={(ms) => setSel((s) => moveEdge(s, 'endMs', ms, fullMs))}
          />
          <span className="hint soundboard-trim__length">
            {formatSeconds(sel.endMs - sel.startMs)} s of {formatSeconds(fullMs)} s
          </span>
        </div>

        {error && <p className="field-error"><CircleAlert size={12} className="danger-mark" aria-hidden />{error}</p>}

        <div className="soundboard-trim__actions">
          <button
            type="button"
            className="seg-btn soundboard-trim__preview"
            disabled={!previewing && (saving || !selection)}
            onClick={togglePreview}
          >
            {previewing ? <Square size={14} /> : <Play size={14} />}
            <span>{previewing ? 'Stop' : 'Preview'}</span>
          </button>
          <button
            type="button"
            className="seg-btn"
            disabled={saving || isFull}
            onClick={() => setSel({ startMs: 0, endMs: fullMs })}
          >
            Reset
          </button>
          <button type="button" className="seg-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="seg-btn seg-btn--primary" disabled={!canSave} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
