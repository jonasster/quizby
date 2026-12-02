import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { markerHits, type QuestionContent, type Response } from '@quizby/schema';
import { mediaUrl } from '../api';
import { arrowMove, boxFor, pointOn, type Size } from '../canvas/ImageBodies';
import { useI18n } from '../i18n';

type DDI = Extract<QuestionContent, { qtype: 'ddimageortext' }>;
type DDM = Extract<QuestionContent, { qtype: 'ddmarker' }>;

/** The picture at Moodle's size (its own, shrunk to fit a narrow screen), with its natural size once loaded. */
function usePicture() {
  const [size, setSize] = useState<Size | null>(null);
  return { size, onLoad: (e: React.SyntheticEvent<HTMLImageElement>) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }) };
}

/**
 * Drag and drop onto an image. Each drop zone is a menu of its group's labels where Moodle draws a box to drop into;
 * a label that can't be used again is taken once it's placed. Grading is the same either way.
 */
export function DdImageAnswer({ q, response, onChange, disabled, seed, shuffled }: {
  q: DDI; response?: Response; onChange: (r: Response) => void; disabled: boolean; seed: number; shuffled: <T>(l: T[], s: number) => T[];
}) {
  const { t, f } = useI18n();
  const { size, onLoad } = usePicture();
  if (!q.background) return null;
  const gaps = response?.qtype === 'ddimageortext' ? response.gaps : [];
  const labels = q.shuffle ? shuffled(q.drags, seed * 29 + 3) : q.drags;
  const groupOf = (dragId: string) => q.drags.find((d) => d.id === dragId)?.group ?? 1;
  return (
    <div className="pv-answer pv-pic" style={size ? { maxWidth: size.w } : undefined}>
      <img src={mediaUrl(q.background.mediaId)} alt="" onLoad={onLoad} draggable={false} />
      {size && q.drops.map((d, i) => {
        const group = groupOf(d.dragId);
        const b = boxFor(q.drags.filter((g) => g.group === group).map((g) => g.label));
        const usedElsewhere = new Set(gaps.filter((_, j) => j !== i));
        return (
          <select key={d.id} className="pv-drop" disabled={disabled} aria-label={d.label.trim() || f(t.zoneN, { n: i + 1 })}
            style={{ left: `${(d.x / size.w) * 100}%`, top: `${(d.y / size.h) * 100}%`, width: `${(b.w / size.w) * 100}%`, minHeight: b.h }}
            value={gaps[i] ?? ''}
            onChange={(e) => { const next = q.drops.map((_, j) => gaps[j] ?? ''); next[i] = e.target.value; onChange({ qtype: 'ddimageortext', gaps: next }); }}>
            <option value="" />
            {labels.filter((g) => g.group === group).map((g) => (
              <option key={g.id} value={g.id} disabled={!g.infinite && usedElsewhere.has(g.id)}>{g.label}</option>
            ))}
          </select>
        );
      })}
    </div>
  );
}

/**
 * Drag and drop markers: pick a marker, then click the picture to put it there; a placed marker moves with the
 * pointer or the arrow keys and goes back with Delete. Positions are in the picture's pixels, as Moodle records them.
 */
export function MarkerAnswer({ q, response, onChange, disabled, seed, shuffled }: {
  q: DDM; response?: Response; onChange: (r: Response) => void; disabled: boolean; seed: number; shuffled: <T>(l: T[], s: number) => T[];
}) {
  const { t, f } = useI18n();
  const { size, onLoad } = usePicture();
  const [picked, setPicked] = useState<string | null>(null);
  const drag = useRef<{ id: string; k: number } | null>(null);
  if (!q.background) return null;
  const placed = response?.qtype === 'ddmarker' ? response.markers : {};
  const order = q.shuffle ? shuffled(q.markers, seed * 31 + 9) : q.markers;
  const left = (m: DDM['markers'][number]) => (m.infinite ? Infinity : m.count - (placed[m.id]?.length ?? 0));
  const put = (id: string, list: [number, number][]) => onChange({ qtype: 'ddmarker', markers: { ...placed, [id]: list } });

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (disabled || !size || e.button !== 0) return;
    const hit = (e.target as Element).closest('[data-marker]');
    if (hit) {
      const [id, k] = hit.getAttribute('data-marker')!.split(' ');
      drag.current = { id, k: Number(k) };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const m = q.markers.find((x) => x.id === picked);
    if (!m || left(m) <= 0) return;
    const list = [...(placed[m.id] ?? []), pointOn(e, e.currentTarget, size)];
    put(m.id, list);
    if (left(m) - 1 <= 0) setPicked(null);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || !size) return;
    const list = (placed[d.id] ?? []).slice();
    list[d.k] = pointOn(e, e.currentTarget, size);
    put(d.id, list);
  };
  const keys = (id: string, k: number) => (e: KeyboardEvent) => {
    if (disabled || !size) return;
    const list = (placed[id] ?? []).slice();
    const mv = arrowMove(e);
    if (mv) {
      e.preventDefault();
      const [x, y] = list[k];
      list[k] = [Math.min(Math.max(x + mv[0], 0), size.w), Math.min(Math.max(y + mv[1], 0), size.h)];
      put(id, list);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      list.splice(k, 1);
      put(id, list);
    }
  };
  // after the question is checked, Moodle can highlight the zones that didn't get their marker
  const missed = disabled && q.showMisplaced && response ? q.zones.filter((_, i) => !markerHits(q, response).has(i)) : [];

  return (
    <div className="pv-answer pv-markers">
      {!disabled && <p className="help">{t.markerHow}</p>}
      {!disabled && (
        <div className="pv-marker-tray" role="radiogroup" aria-label={t.markers}>
          {order.map((m) => {
            const n = left(m);
            return (
              <button key={m.id} type="button" role="radio" aria-checked={picked === m.id} className={`pv-marker-pick ${picked === m.id ? 'on' : ''}`}
                disabled={n <= 0} aria-label={f(t.markerPick, { label: m.label })} onClick={() => setPicked(picked === m.id ? null : m.id)}>
                <span className="pv-marker-dot" aria-hidden="true">✚</span> {m.label}{Number.isFinite(n) && <span className="help"> · {f(t.markerLeft, { n })}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="pv-pic" style={size ? { maxWidth: size.w } : undefined}>
        <img src={mediaUrl(q.background.mediaId)} alt="" onLoad={onLoad} draggable={false} />
        {size && (
          <svg viewBox={`0 0 ${size.w} ${size.h}`} className={`pic-layer ${picked ? 'placing' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }}>
            {missed.map((z) => (z.shape === 'circle' ? <circle key={z.id} className="pv-missed" cx={z.x} cy={z.y} r={z.r} />
              : z.shape === 'rectangle' ? <rect key={z.id} className="pv-missed" x={z.x} y={z.y} width={z.w} height={z.h} />
                : <polygon key={z.id} className="pv-missed" points={z.points.map((p) => p.join(',')).join(' ')} />))}
            {q.markers.flatMap((m) => (placed[m.id] ?? []).map(([x, y], k) => (
              <g key={`${m.id} ${k}`} data-marker={`${m.id} ${k}`} tabIndex={disabled ? -1 : 0}
                role="img" aria-label={f(t.markerPlaced, { label: m.label, x, y })} className="pv-marker" onKeyDown={keys(m.id, k)}
                transform={`translate(${x} ${y})`}>
                <path d="M -7 0 H 7 M 0 -7 V 7" />
                <text x={9} y={-6}>{m.label}</text>
              </g>
            )))}
          </svg>
        )}
      </div>
    </div>
  );
}
