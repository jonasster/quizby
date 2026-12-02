import type { FileRef, MarkerZone, QuestionContent } from './questions';

/** The picture an image question is on, if it has one. */
export const backgroundOf = (q: QuestionContent): FileRef | null =>
  (q.qtype === 'ddimageortext' || q.qtype === 'ddmarker' ? q.background : null);

/** A zone's coordinates as Moodle writes them: "x,y;r", "x,y;w,h" or "x1,y1;x2,y2;…". */
export function zoneCoords(z: MarkerZone): string {
  if (z.shape === 'circle') return `${z.x},${z.y};${z.r}`;
  if (z.shape === 'rectangle') return `${z.x},${z.y};${z.w},${z.h}`;
  return z.points.map((p) => p.join(',')).join(';');
}

/** A zone's shape and place, without its ids. */
export type ZoneGeometry = MarkerZone extends infer Z ? (Z extends MarkerZone ? Omit<Z, 'id' | 'markerId'> : never) : never;

/** Moodle's coordinates back into a zone, or null when Moodle itself would refuse them (whole positive numbers only). */
export function parseZoneCoords(shape: string, coords: string): ZoneGeometry | null {
  const parts = coords.replace(/\s/g, '').split(';');
  const nums = (s: string) => (/^\d+,\d+$/.test(s) ? s.split(',').map(Number) as [number, number] : null);
  if (shape === 'circle' && parts.length === 2 && /^\d+$/.test(parts[1])) {
    const xy = nums(parts[0]);
    return xy && Number(parts[1]) > 0 ? { shape: 'circle', x: xy[0], y: xy[1], r: Number(parts[1]) } : null;
  }
  if (shape === 'rectangle' && parts.length === 2) {
    const xy = nums(parts[0]);
    const wh = nums(parts[1]);
    return xy && wh && wh[0] > 0 && wh[1] > 0 ? { shape: 'rectangle', x: xy[0], y: xy[1], w: wh[0], h: wh[1] } : null;
  }
  if (shape === 'polygon') {
    const points = parts.map(nums);
    if (points.some((p) => !p)) return null;
    const pts = points as [number, number][];
    // Moodle drops a last point that repeats the first
    if (pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    return pts.length >= 3 ? { shape: 'polygon', points: pts } : null;
  }
  return null;
}

/**
 * Moodle's qtype_ddmarker_shape::is_point_in_shape, for each shape (a winding number for polygons). Follows
 * question/type/ddmarker/shapes.php, © Moodle Pty Ltd and contributors, GPL v3 or later.
 */
export function inZone(z: MarkerZone, x: number, y: number): boolean {
  if (z.shape === 'circle') return Math.sqrt((x - z.x) ** 2 + (y - z.y) ** 2) <= z.r;
  if (z.shape === 'rectangle') return x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h;
  const isLeft = (s: number[], e: number[]) => (e[0] - s[0]) * (y - s[1]) - (x - s[0]) * (e[1] - s[1]);
  let winding = 0;
  const pts = z.points;
  for (let i = 0; i < pts.length; i++) {
    const s = pts[i];
    const e = pts[(i + 1) % pts.length];
    if (s[1] <= y) {
      if (e[1] >= y) {
        const l = isLeft(s, e);
        if (l === 0) return true;
        if (l > 0) winding += 1;
      }
    } else if (e[1] <= y) {
      const l = isLeft(s, e);
      if (l === 0) return true;
      if (l < 0) winding -= 1;
    }
  }
  return winding !== 0;
}

/** Moodle's correct_coords: where the right marker goes in the review (a polygon's box centre, if inside it). */
export function zoneCentre(z: MarkerZone): [number, number] | null {
  if (z.shape === 'circle') return [z.x, z.y];
  if (z.shape === 'rectangle') return [z.x + Math.round(z.w / 2), z.y + Math.round(z.h / 2)];
  const xs = z.points.map((p) => p[0]);
  const ys = z.points.map((p) => p[1]);
  const c: [number, number] = [Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.round((Math.min(...ys) + Math.max(...ys)) / 2)];
  return inZone(z, c[0], c[1]) ? c : null;
}
