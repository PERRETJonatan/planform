import type { Opening, PlanDoc, Pt, Wall, WallNode } from '../model/types';
import { clipHalfPlane, difference, union, type MultiPoly } from './polygon';
import { add, cross, dot, lineLineIntersection, norm, perp, scale, sub } from './segment';

export interface WallIndex {
  nodes: Map<string, WallNode>;
  walls: Map<string, Wall>;
  byNode: Map<string, Wall[]>;
  openingsByWall: Map<string, Opening[]>;
}

export function indexDoc(doc: Pick<PlanDoc, 'nodes' | 'walls' | 'openings'>): WallIndex {
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const walls = new Map(doc.walls.map((w) => [w.id, w]));
  const byNode = new Map<string, Wall[]>();
  for (const w of doc.walls) {
    if (!byNode.has(w.a)) byNode.set(w.a, []);
    if (!byNode.has(w.b)) byNode.set(w.b, []);
    byNode.get(w.a)!.push(w);
    byNode.get(w.b)!.push(w);
  }
  const openingsByWall = new Map<string, Opening[]>();
  for (const o of doc.openings) {
    if (!openingsByWall.has(o.wallId)) openingsByWall.set(o.wallId, []);
    openingsByWall.get(o.wallId)!.push(o);
  }
  return { nodes, walls, byNode, openingsByWall };
}

export const nodePt = (n: WallNode): Pt => [n.x, n.z];

export interface WallGeo {
  a: Pt;
  b: Pt;
  dir: Pt; // unit a→b
  left: Pt; // unit normal, perp(dir)
  length: number;
}

export function wallGeo(w: Wall, idx: WallIndex): WallGeo | null {
  const na = idx.nodes.get(w.a), nb = idx.nodes.get(w.b);
  if (!na || !nb) return null;
  const a = nodePt(na), b = nodePt(nb);
  const d = sub(b, a);
  const length = Math.hypot(d[0], d[1]);
  if (length < 1e-6) return null;
  const dir = norm(d);
  return { a, b, dir, left: perp(dir), length };
}

/** Point on the wall centreline at distance s from node a. */
export const pointAlong = (g: WallGeo, s: number): Pt => add(g.a, scale(g.dir, s));

/**
 * Computes, for the end of `wall` that sits at node `nodeId`, the two corner
 * points of its footprint: [leftOfOutgoing, rightOfOutgoing]. Corners are
 * mitred against the angular neighbours at the node; dead ends are square.
 */
function endCorners(wall: Wall, nodeId: string, idx: WallIndex): { l: Pt; r: Pt; center: Pt; degree: number } {
  const node = idx.nodes.get(nodeId)!;
  const N = nodePt(node);
  const out = (w: Wall): Pt | null => {
    const otherId = w.a === nodeId ? w.b : w.a;
    const o = idx.nodes.get(otherId);
    if (!o) return null;
    const d = sub(nodePt(o), N);
    return Math.hypot(d[0], d[1]) < 1e-6 ? null : norm(d);
  };
  const d = out(wall)!;
  const t = wall.thickness / 2;
  const nl = perp(d);
  const flatL = add(N, scale(nl, t));
  const flatR = add(N, scale(nl, -t));
  const others = (idx.byNode.get(nodeId) ?? [])
    .filter((w) => w !== wall)
    .map((w) => ({ w, d: out(w) }))
    .filter((x): x is { w: Wall; d: Pt } => !!x.d);
  if (!others.length) return { l: flatL, r: flatR, center: N, degree: 1 };
  const ang = (v: Pt) => Math.atan2(v[1], v[0]);
  const a0 = ang(d);
  const rel = (v: Pt) => {
    let r = ang(v) - a0;
    while (r <= 1e-9) r += Math.PI * 2;
    return r;
  };
  // ccw neighbour: smallest positive relative angle; cw neighbour: largest
  let ccw = others[0], cw = others[0];
  for (const o of others) {
    if (rel(o.d) < rel(ccw.d)) ccw = o;
    if (rel(o.d) > rel(cw.d)) cw = o;
  }
  const lim = Math.max(wall.thickness, 0.05) * 3;
  const meet = (myOff: Pt, nb: { w: Wall; d: Pt }, nbSide: 1 | -1, fallback: Pt): Pt => {
    // nearly collinear with the neighbour → square end
    if (Math.abs(cross(d, nb.d)) < 0.02) return fallback;
    const nbOff = add(N, scale(perp(nb.d), (nbSide * nb.w.thickness) / 2));
    const x = lineLineIntersection(myOff, d, nbOff, nb.d);
    if (!x) return fallback;
    const p = x.point;
    if (Math.hypot(p[0] - N[0], p[1] - N[1]) > lim) return fallback;
    return p;
  };
  // left side of this wall faces the ccw neighbour's right side, and vice versa
  const l = meet(flatL, ccw, -1, flatL);
  const r = meet(flatR, cw, +1, flatR);
  return { l, r, center: N, degree: others.length + 1 };
}

/** Footprint polygon of a wall with mitred joins (CCW not guaranteed). */
export function wallPolygon(w: Wall, idx: WallIndex): Pt[] | null {
  const g = wallGeo(w, idx);
  if (!g) return null;
  const A = endCorners(w, w.a, idx);
  const B = endCorners(w, w.b, idx);
  // At a: outgoing = dir, so l is on the wall's left. At b: outgoing = -dir, so l is on the right.
  const poly: Pt[] = [A.l, B.r];
  if (B.degree >= 3) poly.push(B.center);
  poly.push(B.l, A.r);
  if (A.degree >= 3) poly.push(A.center);
  return poly;
}

/** Rectangle covering an opening, slightly thicker than the wall so it cuts cleanly. */
export function openingRect(o: Opening, w: Wall, g: WallGeo, extra = 0.02): Pt[] {
  const s0 = o.offset - o.width / 2, s1 = o.offset + o.width / 2;
  const t = w.thickness / 2 + extra;
  const p0 = pointAlong(g, s0), p1 = pointAlong(g, s1);
  return [add(p0, scale(g.left, t)), add(p1, scale(g.left, t)), add(p1, scale(g.left, -t)), add(p0, scale(g.left, -t))];
}

/** Opening span clamped to the wall: [s0, s1] in metres from node a. */
export function openingSpan(o: Opening, g: WallGeo): [number, number] {
  const s0 = Math.max(0, o.offset - o.width / 2);
  const s1 = Math.min(g.length, o.offset + o.width / 2);
  return [s0, s1];
}

/** Clips a wall polygon to the band s0 ≤ s ≤ s1 along the wall axis. */
export function clipToBand(poly: Pt[], g: WallGeo, s0: number, s1: number): Pt[] {
  let p = poly;
  if (Number.isFinite(s0)) p = clipHalfPlane(p, pointAlong(g, s0), g.dir);
  if (p.length && Number.isFinite(s1)) p = clipHalfPlane(p, pointAlong(g, s1), [-g.dir[0], -g.dir[1]]);
  return p;
}

export interface WallPiece {
  poly: Pt[];
  y0: number;
  y1: number;
  kind: 'solid' | 'sill' | 'head';
}

/**
 * Splits a wall into vertical pieces around its openings: full-height solid
 * pieces between openings, plus the parts below sills and above heads.
 */
export function wallPieces(w: Wall, idx: WallIndex, height = w.height): { pieces: WallPiece[]; windows: { poly: Pt[]; y0: number; y1: number; o: Opening }[] } {
  const g = wallGeo(w, idx);
  const poly = wallPolygon(w, idx);
  if (!g || !poly) return { pieces: [], windows: [] };
  const ops = (idx.openingsByWall.get(w.id) ?? [])
    .map((o) => ({ o, span: openingSpan(o, g) }))
    .filter((x) => x.span[1] - x.span[0] > 0.01)
    .sort((a, b) => a.span[0] - b.span[0]);
  const pieces: WallPiece[] = [];
  const windows: { poly: Pt[]; y0: number; y1: number; o: Opening }[] = [];
  let cursor = -Infinity;
  for (const { o, span } of ops) {
    const s0 = Math.max(span[0], cursor);
    if (span[1] <= s0 + 1e-4) continue;
    if (s0 - cursor > 1e-4) {
      const solid = clipToBand(poly, g, cursor, s0);
      if (solid.length >= 3) pieces.push({ poly: solid, y0: 0, y1: height, kind: 'solid' });
    }
    const band = clipToBand(poly, g, s0, span[1]);
    if (band.length >= 3) {
      const bottom = Math.min(o.bottom, height);
      const top = Math.min(o.top, height);
      if (bottom > 0.001) pieces.push({ poly: band, y0: 0, y1: bottom, kind: 'sill' });
      if (top < height - 0.001) pieces.push({ poly: band, y0: top, y1: height, kind: 'head' });
      if (o.kind === 'window' && top > bottom) {
        // glass pane: a thin band in the middle of the wall
        const t = Math.min(0.02, w.thickness / 4);
        const pane: Pt[] = [
          add(pointAlong(g, s0), scale(g.left, t)), add(pointAlong(g, span[1]), scale(g.left, t)),
          add(pointAlong(g, span[1]), scale(g.left, -t)), add(pointAlong(g, s0), scale(g.left, -t)),
        ];
        windows.push({ poly: pane, y0: bottom, y1: top, o });
      }
    }
    cursor = Math.max(cursor, span[1]);
  }
  const tail = clipToBand(poly, g, cursor, Infinity);
  if (tail.length >= 3) pieces.push({ poly: tail, y0: 0, y1: height, kind: 'solid' });
  return { pieces, windows };
}

/** Plan poché: union of all wall footprints with every opening cut out. */
export function wallFootprint(doc: Pick<PlanDoc, 'nodes' | 'walls' | 'openings'>, idx = indexDoc(doc)): MultiPoly {
  const polys: Pt[][] = [];
  for (const w of doc.walls) {
    const p = wallPolygon(w, idx);
    if (p && p.length >= 3) polys.push(p);
  }
  const u = union(polys);
  const holes: Pt[][] = [];
  for (const o of doc.openings) {
    const w = idx.walls.get(o.wallId);
    if (!w) continue;
    const g = wallGeo(w, idx);
    if (!g) continue;
    holes.push(openingRect(o, w, g));
  }
  return difference(u, holes);
}

/** Moves a point onto a wall and returns the offset along it (clamped so an opening of `width` fits). */
export function offsetOnWall(p: Pt, g: WallGeo, width = 0): number {
  const s = dot(sub(p, g.a), g.dir);
  const half = width / 2;
  if (g.length <= width) return g.length / 2;
  return Math.max(half, Math.min(g.length - half, s));
}
