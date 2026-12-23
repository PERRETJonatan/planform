import type { Pt } from '../model/types';
import { add, dist, dot, norm, perp, projectToSegment, scale, sub } from './segment';

export interface SnapSegment { a: Pt; b: Pt; id?: string }

export interface SnapContext {
  segments: SnapSegment[];
  points: Pt[]; // extra snap points (e.g. room vertices)
  /** The previous point of the polyline being drawn, if any. */
  from?: Pt;
  grid: number; // metres, 0 = off
  /** World distance that counts as "close" (derived from screen pixels). */
  tolerance: number;
  angles?: boolean;
}

export type GuideKind = 'endpoint' | 'midpoint' | 'on-wall' | 'angle' | 'perpendicular' | 'parallel' | 'grid' | 'align';

export interface SnapGuide {
  kind: GuideKind;
  a: Pt; // guide line start (or the snapped point for point snaps)
  b?: Pt;
}

export interface SnapResult {
  point: Pt;
  kind: GuideKind | 'none';
  guides: SnapGuide[];
  segmentId?: string;
}

const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315].map((d) => (d * Math.PI) / 180);

/**
 * Snaps a raw world point. Priority: wall endpoints → midpoints → angle,
 * perpendicular and parallel constraints relative to `from` → point on a
 * wall → alignment with endpoints → grid.
 */
export function snapPoint(raw: Pt, ctx: SnapContext): SnapResult {
  const tol = ctx.tolerance;
  // 1. endpoints and extra points
  let best: { p: Pt; d: number; kind: GuideKind } | null = null;
  const consider = (p: Pt, kind: GuideKind, bias = 1) => {
    const d = dist(p, raw) * bias;
    if (d < tol && (!best || d < best.d)) best = { p, d, kind };
  };
  for (const s of ctx.segments) {
    consider(s.a, 'endpoint');
    consider(s.b, 'endpoint');
  }
  for (const p of ctx.points) consider(p, 'endpoint');
  if (best) return { point: (best as any).p, kind: 'endpoint', guides: [{ kind: 'endpoint', a: (best as any).p }] };
  for (const s of ctx.segments) consider([(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], 'midpoint', 1.2);
  if (best) return { point: (best as any).p, kind: 'midpoint', guides: [{ kind: 'midpoint', a: (best as any).p }] };

  // 2. directional constraints from the previous point
  if (ctx.from && dist(ctx.from, raw) > tol) {
    const from = ctx.from;
    const v = sub(raw, from);
    const L = Math.hypot(v[0], v[1]);
    const cands: { dir: Pt; kind: GuideKind }[] = [];
    if (ctx.angles !== false) for (const a of ANGLES) cands.push({ dir: [Math.cos(a), Math.sin(a)], kind: 'angle' });
    for (const s of ctx.segments) {
      const d = norm(sub(s.b, s.a));
      cands.push({ dir: d, kind: 'parallel' }, { dir: scale(d, -1), kind: 'parallel' });
      cands.push({ dir: perp(d), kind: 'perpendicular' }, { dir: scale(perp(d), -1), kind: 'perpendicular' });
    }
    let bc: { p: Pt; d: number; kind: GuideKind; dir: Pt } | null = null;
    for (const c of cands) {
      const t = dot(v, c.dir);
      if (t <= 0) continue;
      const p = add(from, scale(c.dir, t));
      const d = dist(p, raw);
      const prio = c.kind === 'angle' ? 0.9 : 1; // prefer clean angles on ties
      if (d < tol * 0.8 && (!bc || d * prio < bc.d)) bc = { p, d: d * prio, kind: c.kind, dir: c.dir };
    }
    if (bc) {
      let p = bc.p;
      // also round the length to the grid along that direction
      if (ctx.grid > 0) {
        const t = Math.round(dist(from, p) / ctx.grid) * ctx.grid;
        p = add(from, scale(bc.dir, t));
      }
      // if a wall crosses the constraint line close by, prefer the crossing
      for (const s of ctx.segments) {
        const pr = projectToSegment(p, s.a, s.b);
        if (pr.dist < tol * 0.5) {
          const d = norm(sub(s.b, s.a));
          const den = bc.dir[0] * d[1] - bc.dir[1] * d[0];
          if (Math.abs(den) > 1e-6) {
            const w = sub(s.a, from);
            const tt = (w[0] * d[1] - w[1] * d[0]) / den;
            if (tt > 0) p = add(from, scale(bc.dir, tt));
          }
        }
      }
      const far = add(from, scale(bc.dir, Math.max(L, dist(from, p)) + 1));
      return { point: p, kind: bc.kind, guides: [{ kind: bc.kind, a: from, b: far }] };
    }
  }

  // 3. on a wall
  let bw: { p: Pt; d: number; id?: string; s: SnapSegment } | null = null;
  for (const s of ctx.segments) {
    const pr = projectToSegment(raw, s.a, s.b);
    if (pr.dist < tol * 0.7 && (!bw || pr.dist < bw.d)) bw = { p: pr.point, d: pr.dist, id: s.id, s };
  }
  if (bw) {
    let p = bw.p;
    if (ctx.grid > 0) {
      // step along the wall in grid increments from its start
      const L = dist(bw.s.a, bw.s.b);
      const t = Math.round(dist(bw.s.a, p) / ctx.grid) * ctx.grid;
      if (t > 0 && t < L) p = add(bw.s.a, scale(norm(sub(bw.s.b, bw.s.a)), t));
    }
    return { point: p, kind: 'on-wall', guides: [{ kind: 'on-wall', a: bw.s.a, b: bw.s.b }], segmentId: bw.id };
  }

  // 4. alignment with existing endpoints (horizontal / vertical)
  let x = raw[0], z = raw[1];
  const guides: SnapGuide[] = [];
  let ax: Pt | null = null, az: Pt | null = null;
  for (const s of ctx.segments) for (const p of [s.a, s.b]) {
    if (Math.abs(p[0] - raw[0]) < tol * 0.6 && (!ax || Math.abs(p[0] - raw[0]) < Math.abs(ax[0] - raw[0]))) ax = p;
    if (Math.abs(p[1] - raw[1]) < tol * 0.6 && (!az || Math.abs(p[1] - raw[1]) < Math.abs(az[1] - raw[1]))) az = p;
  }
  if (ctx.grid > 0) { x = Math.round(x / ctx.grid) * ctx.grid; z = Math.round(z / ctx.grid) * ctx.grid; }
  if (ax) { x = ax[0]; guides.push({ kind: 'align', a: ax, b: [x, z] }); }
  if (az) { z = az[1]; guides.push({ kind: 'align', a: az, b: [x, z] }); }
  if (guides.length) for (const g of guides) g.b = [x, z];
  return { point: [x, z], kind: guides.length ? 'align' : ctx.grid > 0 ? 'grid' : 'none', guides };
}

/** Snaps an angle (radians) to `step` degrees. */
export function snapAngle(a: number, stepDeg = 15): number {
  const s = (stepDeg * Math.PI) / 180;
  return Math.round(a / s) * s;
}

/** Grid spacing that keeps lines ~`targetPx` apart at the current zoom (px per metre). */
export function adaptiveGrid(pxPerMeter: number, targetPx = 14): { minor: number; major: number } {
  const steps = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50];
  const minor = steps.find((s) => s * pxPerMeter >= targetPx) ?? 50;
  const major = minor < 0.1 ? minor * 10 : minor <= 0.25 ? 1 : minor * 5;
  return { minor, major };
}
