import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { newId, parseZoneCoords, zoneCoords, type FileRef, type MarkerZone, type QuestionContent, type ZoneGeometry } from '@quizby/schema';
import { api, mediaUrl } from '../api';
import { useI18n } from '../i18n';

type DDI = Extract<QuestionContent, { qtype: 'ddimageortext' }>;
type DDM = Extract<QuestionContent, { qtype: 'ddmarker' }>;
type Set<T> = (p: Partial<T>, coalesce?: string) => void;
export interface Size { w: number; h: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** A pointer position on the picture, in the picture's own whole pixels (what Moodle stores). */
export function pointOn(e: { clientX: number; clientY: number }, el: Element, size: Size): [number, number] {
  const r = el.getBoundingClientRect();
  return [clamp(Math.round(((e.clientX - r.left) * size.w) / r.width), 0, size.w), clamp(Math.round(((e.clientY - r.top) * size.h) / r.height), 0, size.h)];
}

/** Arrow keys as a move in pixels: 1 at a time, 10 with Shift. */
export function arrowMove(e: KeyboardEvent): [number, number] | null {
  const step = e.shiftKey ? 10 : 1;
  const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  return d[e.key] ?? null;
}

/** How a drop box for a label looks in Moodle: sized by the longest label in its group. */
export const boxFor = (labels: string[]) => ({ w: Math.max(40, ...labels.map((l) => l.length * 8 + 18)), h: 28 });

/**
 * The picture with an SVG layer over it in the picture's own pixels, so zones drawn on it are where Moodle puts them
 * whatever size the picture is shown at. `scale` is picture pixels per screen pixel, for line widths and text.
 */
export function Stage({ bg, label, size, onSize, children, layer }: {
  bg: FileRef; label: string; size: Size | null; onSize: (s: Size) => void;
  children?: (scale: number) => ReactNode;
  layer?: { ref?: React.Ref<SVGSVGElement>; onPointerDown?: (e: PointerEvent<SVGSVGElement>) => void; onPointerMove?: (e: PointerEvent<SVGSVGElement>) => void; onPointerUp?: (e: PointerEvent<SVGSVGElement>) => void; onKeyDown?: (e: KeyboardEvent<SVGSVGElement>) => void; className?: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setShown(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = size && shown ? size.w / shown : 1;
  return (
    <div className="pic-stage" ref={box} style={size ? { maxWidth: size.w } : undefined}>
      <img src={mediaUrl(bg.mediaId)} alt={label} draggable={false} onLoad={(e) => onSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      {size && (
        <svg viewBox={`0 0 ${size.w} ${size.h}`} className={`pic-layer ${layer?.className ?? ''}`} ref={layer?.ref}
          onPointerDown={layer?.onPointerDown} onPointerMove={layer?.onPointerMove} onPointerUp={layer?.onPointerUp} onKeyDown={layer?.onKeyDown}
          style={{ ['--s' as string]: scale }}>
          {children?.(scale)}
        </svg>
      )}
    </div>
  );
}

/** Add or replace the question's picture: uploaded into the question's bank. */
function PicturePicker({ categoryId, has, onPicked }: { categoryId: string; has: boolean; onPicked: (f: FileRef) => void }) {
  const { t, f } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const { media } = await api.uploadImage(categoryId, file);
      onPicked({ mediaId: media.id, filename: media.filename });
    } catch (e) {
      setError(f(t.picFailed, { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="pic-picker">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" className={`btn btn-small ${has ? 'btn-quiet' : ''}`} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? t.picUploading : has ? t.picReplace : t.picAdd}
      </button>
      {!has && <span className="help">{t.picHelp}</span>}
      {error && <p className="qproblems" role="alert">{error}</p>}
    </div>
  );
}

// ---------- drag and drop onto an image ----------

export function DdImageBody({ q, set, categoryId }: { q: DDI; set: Set<DDI>; categoryId: string }) {
  const { t, f } = useI18n();
  const [size, setSize] = useState<Size | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const drag = useRef<{ i: number; dx: number; dy: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const zoneRefs = useRef<(SVGGElement | null)[]>([]);
  useEffect(() => { if (sel !== null) zoneRefs.current[sel]?.focus(); }, [sel]);

  const labelOf = (id: string) => q.drags.find((d) => d.id === id);
  const box = (dragId: string) => boxFor(q.drags.filter((d) => d.group === (labelOf(dragId)?.group ?? 1)).map((d) => d.label));
  const putZone = (i: number, patch: Partial<DDI['drops'][number]>, key?: string) => set({ drops: q.drops.map((d, j) => (j === i ? { ...d, ...patch } : d)) }, key);
  const place = (i: number, x: number, y: number, key?: string) => {
    if (!size) return;
    const b = box(q.drops[i].dragId);
    putZone(i, { x: clamp(Math.round(x), 0, Math.max(0, size.w - b.w)), y: clamp(Math.round(y), 0, Math.max(0, size.h - b.h)) }, key);
  };
  const addZone = (x: number, y: number) => {
    const dragId = (sel !== null && q.drops[sel]?.dragId) || q.drags[0]?.id || '';
    const b = box(dragId);
    const next = [...q.drops, { id: newId(), x: Math.max(0, Math.round(x - b.w / 2)), y: Math.max(0, Math.round(y - b.h / 2)), dragId, label: '' }];
    set({ drops: next });
    setSel(next.length - 1);
  };
  const removeZone = (i: number) => { set({ drops: q.drops.filter((_, j) => j !== i) }); setSel(null); };
  const putLabel = (i: number, patch: Partial<DDI['drags'][number]>, key?: string) => set({ drags: q.drags.map((d, j) => (j === i ? { ...d, ...patch } : d)) }, key);
  const removeLabel = (i: number) => {
    const id = q.drags[i].id;
    set({ drags: q.drags.filter((_, j) => j !== i), drops: q.drops.filter((d) => d.dragId !== id) });
    setSel(null);
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!size || e.button !== 0) return;
    const hit = (e.target as Element).closest('[data-zone]');
    const [x, y] = pointOn(e, e.currentTarget, size);
    if (hit) {
      const i = Number(hit.getAttribute('data-zone'));
      setSel(i);
      drag.current = { i, dx: x - q.drops[i].x, dy: y - q.drops[i].y };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      addZone(x, y);
    }
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || !size) return;
    const [x, y] = pointOn(e, e.currentTarget, size);
    place(d.i, x - d.dx, y - d.dy, `ddz-${q.drops[d.i].id}`);
  };
  const zoneKeys = (i: number) => (e: KeyboardEvent) => {
    const m = arrowMove(e);
    if (m) { e.preventDefault(); place(i, q.drops[i].x + m[0], q.drops[i].y + m[1], `ddz-${q.drops[i].id}`); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeZone(i); }
  };

  return (
    <div className="answers">
      <PicturePicker categoryId={categoryId} has={!!q.background} onPicked={(bg) => { setSize(null); set({ background: bg }); }} />
      {q.background && (
        <>
          <p className="help">{t.ddiHow}</p>
          <Stage bg={q.background} label={f(t.pictureOf, { name: q.name })} size={size} onSize={setSize}
            layer={{ ref: svg, onPointerDown: down, onPointerMove: move, onPointerUp: () => { drag.current = null; } }}>
            {() => q.drops.map((d, i) => {
              const b = box(d.dragId);
              const lab = labelOf(d.dragId)?.label || '?';
              return (
                <g key={d.id} data-zone={i} ref={(el) => { zoneRefs.current[i] = el; }} tabIndex={0} role="button"
                  className={`pic-zone c${q.drags.findIndex((g) => g.id === d.dragId) % 6} ${sel === i ? 'selected' : ''}`}
                  aria-label={f(t.zoneAt, { n: i + 1, label: lab, x: d.x, y: d.y })} onFocus={() => setSel(i)} onKeyDown={zoneKeys(i)}>
                  <rect x={d.x} y={d.y} width={b.w} height={b.h} rx={4} />
                  <text x={d.x + b.w / 2} y={d.y + b.h / 2}>{lab}</text>
                  <text className="pic-zone-num" x={d.x + 3} y={d.y + 9}>{i + 1}</text>
                </g>
              );
            })}
          </Stage>
        </>
      )}

      <fieldset className="answer-key">
        <legend className="label">{t.ddiLabels}</legend>
        <ol className="key-list">
          {q.drags.map((d, i) => (
            <li key={d.id}>
              <div className="key-row">
                <span className={`pic-swatch c${i % 6}`} aria-hidden="true" />
                <input className="key-text" value={d.label} placeholder={f(t.labelN, { n: i + 1 })} aria-label={f(t.labelN, { n: i + 1 })} onChange={(e) => putLabel(i, { label: e.target.value }, `ddl-${d.id}`)} />
                <label className="inline-field">{t.gapGroup}
                  <select value={d.group} onChange={(e) => putLabel(i, { group: Number(e.target.value) })}>
                    {Array.from({ length: 8 }, (_, g) => <option key={g + 1} value={g + 1}>{g + 1}</option>)}
                  </select>
                </label>
                <label className="check"><input type="checkbox" checked={d.infinite} onChange={(e) => putLabel(i, { infinite: e.target.checked })} /> {t.gapInfinite}</label>
                <button type="button" className="icon-btn" aria-label={f(t.removeLabel, { label: d.label || i + 1 })} title={f(t.removeLabel, { label: d.label || i + 1 })}
                  disabled={q.drags.length <= 1} onClick={() => removeLabel(i)}>✕</button>
              </div>
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => set({ drags: [...q.drags, { id: newId(), label: '', group: 1, infinite: false }] })}>+ {t.addLabel}</button>
      </fieldset>

      {q.background && (
        <fieldset className="answer-key">
          <legend className="label">{t.zones}</legend>
          <ol className="key-list">
            {q.drops.map((d, i) => (
              <li key={d.id} className={sel === i ? 'right' : ''}>
                <div className="key-row">
                  <span className="label">{f(t.zoneN, { n: i + 1 })}</span>
                  <label className="inline-field">{t.zoneRight}
                    <select value={d.dragId} onChange={(e) => putZone(i, { dragId: e.target.value })}>
                      {!labelOf(d.dragId) && <option value={d.dragId}>?</option>}
                      {q.drags.map((g, k) => <option key={g.id} value={g.id}>{g.label || f(t.labelN, { n: k + 1 })}</option>)}
                    </select>
                  </label>
                  <label className="inline-field">{t.zoneX}<input type="number" min={0} value={d.x} onChange={(e) => place(i, Number(e.target.value), d.y, `ddx-${d.id}`)} /></label>
                  <label className="inline-field">{t.zoneY}<input type="number" min={0} value={d.y} onChange={(e) => place(i, d.x, Number(e.target.value), `ddy-${d.id}`)} /></label>
                  <input className="key-text" value={d.label} placeholder={t.zoneText} aria-label={`${f(t.zoneN, { n: i + 1 })}: ${t.zoneText}`} onChange={(e) => putZone(i, { label: e.target.value }, `ddt-${d.id}`)} />
                  <button type="button" className="icon-btn" aria-label={f(t.removeZone, { n: i + 1 })} title={f(t.removeZone, { n: i + 1 })} onClick={() => removeZone(i)}>✕</button>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="btn btn-quiet btn-small" disabled={!size} onClick={() => size && addZone(size.w / 2, size.h / 2)}>+ {t.addZone}</button>
        </fieldset>
      )}
      <label className="check"><input type="checkbox" checked={q.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> {t.shuffleLabels}</label>
    </div>
  );
}

// ---------- drag and drop markers ----------

type Shape = MarkerZone['shape'];
const SHAPES: Shape[] = ['circle', 'rectangle', 'polygon'];

/** A zone moved by dx, dy, kept on the picture. */
function moved(z: MarkerZone, dx: number, dy: number, size: Size): MarkerZone {
  const pts = z.shape === 'polygon' ? z.points : z.shape === 'circle' ? [[z.x - z.r, z.y - z.r], [z.x + z.r, z.y + z.r]] : [[z.x, z.y], [z.x + z.w, z.y + z.h]];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const mx = clamp(dx, -Math.min(...xs), size.w - Math.max(...xs));
  const my = clamp(dy, -Math.min(...ys), size.h - Math.max(...ys));
  if (z.shape === 'polygon') return { ...z, points: z.points.map(([x, y]) => [x + mx, y + my] as [number, number]) };
  return { ...z, x: z.x + mx, y: z.y + my };
}

function ZoneShape({ z }: { z: MarkerZone }) {
  if (z.shape === 'circle') return <circle cx={z.x} cy={z.y} r={z.r} />;
  if (z.shape === 'rectangle') return <rect x={z.x} y={z.y} width={z.w} height={z.h} />;
  return <polygon points={z.points.map((p) => p.join(',')).join(' ')} />;
}

const centreOf = (z: MarkerZone): [number, number] => {
  if (z.shape === 'circle') return [z.x, z.y];
  if (z.shape === 'rectangle') return [z.x + z.w / 2, z.y + z.h / 2];
  return [z.points.reduce((s, p) => s + p[0], 0) / z.points.length, z.points.reduce((s, p) => s + p[1], 0) / z.points.length];
};

export function MarkerBody({ q, set, categoryId }: { q: DDM; set: Set<DDM>; categoryId: string }) {
  const { t, f } = useI18n();
  const [size, setSize] = useState<Size | null>(null);
  const [tool, setTool] = useState<Shape>('circle');
  const [sel, setSel] = useState<number | null>(null);
  const [draw, setDraw] = useState<{ from: [number, number]; to: [number, number] } | null>(null);
  const [poly, setPoly] = useState<[number, number][]>([]);
  const [coordText, setCoordText] = useState<Record<string, string>>({});
  const drag = useRef<{ i: number; last: [number, number] } | null>(null);
  const zoneRefs = useRef<(SVGGElement | null)[]>([]);
  useEffect(() => { if (sel !== null) zoneRefs.current[sel]?.focus(); }, [sel]);

  const shapeName: Record<Shape, string> = { circle: t.shapeCircle, rectangle: t.shapeRectangle, polygon: t.shapePolygon };
  const markerFor = () => (sel !== null && q.zones[sel]?.markerId) || q.markers[0]?.id || '';
  const markerIndex = (id: string) => q.markers.findIndex((m) => m.id === id);
  const addZone = (z: MarkerZone) => { const next = [...q.zones, z]; set({ zones: next }); setSel(next.length - 1); };
  const putZone = (i: number, z: MarkerZone, key?: string) => set({ zones: q.zones.map((x, j) => (j === i ? z : x)) }, key);
  const removeZone = (i: number) => { set({ zones: q.zones.filter((_, j) => j !== i) }); setSel(null); };
  const finishPolygon = (pts = poly) => {
    if (pts.length >= 3) addZone({ id: newId(), markerId: markerFor(), shape: 'polygon', points: pts });
    setPoly([]);
  };
  /** A drawn zone, or (for a click) a small one centred where the click was. */
  const fromDrag = (a: [number, number], b: [number, number]): MarkerZone | null => {
    if (!size) return null;
    const far = Math.abs(b[0] - a[0]) > 3 || Math.abs(b[1] - a[1]) > 3;
    const base = { id: newId(), markerId: markerFor() };
    if (tool === 'circle') {
      const r = far ? Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])) : 20;
      const rr = Math.max(1, Math.min(r, a[0], a[1], size.w - a[0], size.h - a[1]));
      return { ...base, shape: 'circle', x: a[0], y: a[1], r: rr };
    }
    if (!far) {
      const w = Math.min(40, size.w);
      const h = Math.min(30, size.h);
      return { ...base, shape: 'rectangle', x: clamp(a[0] - w / 2, 0, size.w - w) | 0, y: clamp(a[1] - h / 2, 0, size.h - h) | 0, w, h };
    }
    return { ...base, shape: 'rectangle', x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.max(1, Math.abs(b[0] - a[0])), h: Math.max(1, Math.abs(b[1] - a[1])) };
  };

  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!size || e.button !== 0) return;
    const p = pointOn(e, e.currentTarget, size);
    const hit = (e.target as Element).closest('[data-zone]');
    if (hit && !poly.length) {
      const i = Number(hit.getAttribute('data-zone'));
      setSel(i);
      drag.current = { i, last: p };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === 'polygon') {
      // a click near the first corner closes the polygon
      if (poly.length >= 3 && Math.hypot(p[0] - poly[0][0], p[1] - poly[0][1]) <= 8 * (size.w / e.currentTarget.getBoundingClientRect().width)) finishPolygon();
      else if (!poly.some((c) => c[0] === p[0] && c[1] === p[1])) setPoly([...poly, p]);
      return;
    }
    setDraw({ from: p, to: p });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (!size) return;
    const p = pointOn(e, e.currentTarget, size);
    const d = drag.current;
    if (d) {
      const z = moved(q.zones[d.i], p[0] - d.last[0], p[1] - d.last[1], size);
      d.last = p;
      putZone(d.i, z, `mz-${z.id}`);
    } else if (draw) setDraw({ ...draw, to: p });
  };
  const up = () => {
    drag.current = null;
    if (draw) {
      const z = fromDrag(draw.from, draw.to);
      setDraw(null);
      if (z) addZone(z);
    }
  };
  const layerKeys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!poly.length) return;
    if (e.key === 'Enter') { e.preventDefault(); finishPolygon(); }
    if (e.key === 'Escape') { e.preventDefault(); setPoly([]); }
  };
  const zoneKeys = (i: number) => (e: KeyboardEvent) => {
    const m = arrowMove(e);
    if (m && size) { e.preventDefault(); e.stopPropagation(); putZone(i, moved(q.zones[i], m[0], m[1], size), `mz-${q.zones[i].id}`); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeZone(i); }
  };
  const editCoords = (i: number, text: string) => {
    const z = q.zones[i];
    setCoordText({ ...coordText, [z.id]: text });
    const parsed = parseZoneCoords(z.shape, text);
    if (parsed && size && fits(parsed, size)) putZone(i, { ...parsed, id: z.id, markerId: z.markerId } as MarkerZone, `mc-${z.id}`);
  };
  const changeShape = (i: number, shape: Shape) => {
    const z = q.zones[i];
    if (z.shape === shape) return;
    const [cx, cy] = centreOf(z).map(Math.round);
    const base = { id: z.id, markerId: z.markerId };
    const next: MarkerZone = shape === 'circle' ? { ...base, shape, x: cx, y: cy, r: 20 }
      : shape === 'rectangle' ? { ...base, shape, x: Math.max(0, cx - 20), y: Math.max(0, cy - 15), w: 40, h: 30 }
        : { ...base, shape, points: [[cx, Math.max(0, cy - 20)], [cx + 20, cy + 15], [Math.max(0, cx - 20), cy + 15]] };
    setCoordText({ ...coordText, [z.id]: zoneCoords(next) });
    putZone(i, size ? moved(next, 0, 0, size) : next);
  };
  const putMarker = (i: number, patch: Partial<DDM['markers'][number]>, key?: string) => set({ markers: q.markers.map((m, j) => (j === i ? { ...m, ...patch } : m)) }, key);
  const removeMarker = (i: number) => {
    const id = q.markers[i].id;
    set({ markers: q.markers.filter((_, j) => j !== i), zones: q.zones.filter((z) => z.markerId !== id) });
    setSel(null);
  };
  const preview = draw ? fromDrag(draw.from, draw.to) : null;

  return (
    <div className="answers">
      <PicturePicker categoryId={categoryId} has={!!q.background} onPicked={(bg) => { setSize(null); set({ background: bg }); }} />
      {q.background && (
        <>
          <p className="help">{t.ddmHow}</p>
          <div className="pic-tools" role="radiogroup" aria-label={t.drawShape}>
            <span className="label">{t.drawShape}</span>
            {SHAPES.map((s) => (
              <label key={s} className={`pic-tool ${tool === s ? 'on' : ''}`}>
                <input type="radio" name={`tool-${q.name}`} checked={tool === s} onChange={() => { setTool(s); setPoly([]); }} /> {shapeName[s]}
              </label>
            ))}
            {poly.length > 0 && (
              <>
                <button type="button" className="btn btn-small" disabled={poly.length < 3} onClick={() => finishPolygon()}>{t.polygonFinish}</button>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => setPoly([])}>{t.polygonCancel}</button>
              </>
            )}
          </div>
          <Stage bg={q.background} label={f(t.pictureOf, { name: q.name })} size={size} onSize={setSize}
            layer={{ onPointerDown: down, onPointerMove: move, onPointerUp: up, onKeyDown: layerKeys, className: `drawing-${tool}` }}>
            {() => (
              <>
                {q.zones.map((z, i) => {
                  const m = q.markers.find((x) => x.id === z.markerId);
                  const [cx, cy] = centreOf(z);
                  return (
                    <g key={z.id} data-zone={i} ref={(el) => { zoneRefs.current[i] = el; }} tabIndex={0} role="button"
                      className={`pic-zone c${Math.max(0, markerIndex(z.markerId)) % 6} ${sel === i ? 'selected' : ''}`}
                      aria-label={`${f(t.zoneN, { n: i + 1 })}: ${m?.label || '?'}, ${shapeName[z.shape]} ${zoneCoords(z)}`}
                      onFocus={() => setSel(i)} onKeyDown={zoneKeys(i)}>
                      <ZoneShape z={z} />
                      <text x={cx} y={cy}>{m?.label || '?'}</text>
                    </g>
                  );
                })}
                {preview && <g className="pic-zone drawing"><ZoneShape z={preview} /></g>}
                {poly.length > 0 && (
                  <g className="pic-zone drawing">
                    <polyline points={poly.map((p) => p.join(',')).join(' ')} />
                    {poly.map((p, k) => <circle key={k} className="pic-corner" cx={p[0]} cy={p[1]} r={4} />)}
                  </g>
                )}
              </>
            )}
          </Stage>
        </>
      )}

      <fieldset className="answer-key">
        <legend className="label">{t.markers}</legend>
        <ol className="key-list">
          {q.markers.map((m, i) => (
            <li key={m.id}>
              <div className="key-row">
                <span className={`pic-swatch c${i % 6}`} aria-hidden="true" />
                <input className="key-text" value={m.label} placeholder={f(t.markerN, { n: i + 1 })} aria-label={f(t.markerN, { n: i + 1 })} onChange={(e) => putMarker(i, { label: e.target.value }, `mm-${m.id}`)} />
                <label className="check"><input type="checkbox" checked={m.infinite} onChange={(e) => putMarker(i, { infinite: e.target.checked })} /> {t.markerUnlimited}</label>
                {!m.infinite && (
                  <label className="inline-field">{t.markerCount}
                    <input type="number" min={1} max={20} value={m.count} onChange={(e) => putMarker(i, { count: clamp(Math.round(Number(e.target.value)) || 1, 1, 20) }, `mn-${m.id}`)} />
                  </label>
                )}
                <button type="button" className="icon-btn" aria-label={f(t.removeMarker, { label: m.label || i + 1 })} title={f(t.removeMarker, { label: m.label || i + 1 })}
                  disabled={q.markers.length <= 1} onClick={() => removeMarker(i)}>✕</button>
              </div>
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn-quiet btn-small" onClick={() => set({ markers: [...q.markers, { id: newId(), label: '', infinite: false, count: 1 }] })}>+ {t.addMarker}</button>
      </fieldset>

      {q.background && (
        <fieldset className="answer-key">
          <legend className="label">{t.zones}</legend>
          <p className="help">{t.zoneCoordsHelp}</p>
          <ol className="key-list">
            {q.zones.map((z, i) => {
              const text = coordText[z.id] ?? zoneCoords(z);
              const parsed = parseZoneCoords(z.shape, text);
              const bad = !parsed || (size && !fits(parsed, size));
              return (
                <li key={z.id} className={sel === i ? 'right' : ''}>
                  <div className="key-row">
                    <span className="label">{f(t.zoneN, { n: i + 1 })}</span>
                    <label className="inline-field">{t.zoneMarker}
                      <select value={z.markerId} onChange={(e) => putZone(i, { ...z, markerId: e.target.value })}>
                        {markerIndex(z.markerId) === -1 && <option value={z.markerId}>?</option>}
                        {q.markers.map((m, k) => <option key={m.id} value={m.id}>{m.label || f(t.markerN, { n: k + 1 })}</option>)}
                      </select>
                    </label>
                    <select aria-label={`${f(t.zoneN, { n: i + 1 })}: ${t.drawShape}`} value={z.shape} onChange={(e) => changeShape(i, e.target.value as Shape)}>
                      {SHAPES.map((s) => <option key={s} value={s}>{shapeName[s]}</option>)}
                    </select>
                    <label className="inline-field">{t.zoneCoords}
                      <input className="mono" value={text} aria-invalid={bad || undefined} onChange={(e) => editCoords(i, e.target.value)}
                        onBlur={() => setCoordText(({ [z.id]: _gone, ...rest }) => rest)} />
                    </label>
                    <button type="button" className="icon-btn" aria-label={f(t.removeZone, { n: i + 1 })} title={f(t.removeZone, { n: i + 1 })} onClick={() => removeZone(i)}>✕</button>
                  </div>
                  {bad && <p className="qproblems" role="status">{f(t.badCoords, { shape: shapeName[z.shape].toLowerCase() })}</p>}
                </li>
              );
            })}
          </ol>
          <button type="button" className="btn btn-quiet btn-small" disabled={!size}
            onClick={() => size && addZone({ id: newId(), markerId: markerFor(), shape: 'circle', x: Math.round(size.w / 2), y: Math.round(size.h / 2), r: Math.max(1, Math.min(20, Math.floor(size.w / 2), Math.floor(size.h / 2))) })}>+ {t.addZone}</button>
        </fieldset>
      )}
      <label className="check"><input type="checkbox" checked={q.shuffle} onChange={(e) => set({ shuffle: e.target.checked })} /> {t.shuffleLabels}</label>
      <label className="check"><input type="checkbox" checked={q.showMisplaced} onChange={(e) => set({ showMisplaced: e.target.checked })} /> {t.showMisplaced}</label>
    </div>
  );
}

/** Whether a zone lies on the picture, as Moodle's form checks (inside_width_height). */
function fits(z: ZoneGeometry, size: Size): boolean {
  const pts = z.shape === 'polygon' ? z.points : z.shape === 'circle' ? [[z.x - z.r, z.y - z.r], [z.x + z.r, z.y + z.r]] : [[z.x, z.y], [z.x + z.w, z.y + z.h]];
  return pts.every(([x, y]) => x >= 0 && y >= 0 && x <= size.w && y <= size.h);
}
