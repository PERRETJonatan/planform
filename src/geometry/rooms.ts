import type { PlanDoc, Pt, Room, Wall } from '../model/types';
import { offsetPolygon, polygonArea, signedArea, simplify, union, multiPolyArea, perimeter, pointInPolygon, centroid } from './polygon';
import { dot, norm, projectToSegment, sub } from './segment';
import { indexDoc, nodePt } from './walls';

export interface DetectedFace {
  /** Centreline polygon (through wall centres), CCW. */
  centre: Pt[];
  /** Interior polygon (inside wall faces). */
  interior: Pt[];
}

/**
 * Finds the bounded faces of the wall graph (planar half-edge walk) and offsets
 * each inwards by half the thickness of the wall on each edge. Nodes lying on
 * the interior of another wall (T-junctions that were not split) are handled
 * by virtually splitting that wall.
 */
export function detectRooms(doc: Pick<PlanDoc, 'nodes' | 'walls' | 'openings'>, minArea = 0.25): DetectedFace[] {
  const idx = indexDoc(doc);
  type E = { u: string; v: string; t: number };
  const edges: E[] = [];
  const pos = (id: string) => nodePt(idx.nodes.get(id)!);
  for (const w of doc.walls) {
    if (!idx.nodes.get(w.a) || !idx.nodes.get(w.b) || w.a === w.b) continue;
    // virtual split at nodes lying on this wall
    const a = pos(w.a), b = pos(w.b);
    const onWall: { id: string; t: number }[] = [];
    for (const n of doc.nodes) {
      if (n.id === w.a || n.id === w.b) continue;
      const pr = projectToSegment([n.x, n.z], a, b, false);
      if (pr.t > 1e-4 && pr.t < 1 - 1e-4 && pr.dist < 0.01) onWall.push({ id: n.id, t: pr.t });
    }
    onWall.sort((p, q) => p.t - q.t);
    const chain = [w.a, ...onWall.map((o) => o.id), w.b];
    for (let i = 0; i + 1 < chain.length; i++) edges.push({ u: chain[i], v: chain[i + 1], t: w.thickness });
  }
  // dedupe undirected edges
  const seen = new Map<string, E>();
  for (const e of edges) {
    const k = e.u < e.v ? `${e.u}|${e.v}` : `${e.v}|${e.u}`;
    if (!seen.has(k)) seen.set(k, e);
  }
  const half: { from: string; to: string; t: number; ang: number; used: boolean }[] = [];
  const outBy = new Map<string, number[]>();
  for (const e of seen.values()) {
    for (const [from, to] of [[e.u, e.v], [e.v, e.u]] as const) {
      const p = pos(from), q = pos(to);
      const i = half.length;
      half.push({ from, to, t: e.t, ang: Math.atan2(q[1] - p[1], q[0] - p[0]), used: false });
      if (!outBy.has(from)) outBy.set(from, []);
      outBy.get(from)!.push(i);
    }
  }
  for (const list of outBy.values()) list.sort((i, j) => half[i].ang - half[j].ang);
  const twinOf = (i: number) => outBy.get(half[i].to)!.find((j) => half[j].to === half[i].from)!;

  const faces: DetectedFace[] = [];
  for (let start = 0; start < half.length; start++) {
    if (half[start].used) continue;
    const ring: number[] = [];
    let e = start;
    let guard = 0;
    while (!half[e].used && guard++ < 10000) {
      half[e].used = true;
      ring.push(e);
      const out = outBy.get(half[e].to)!;
      const tw = twinOf(e);
      const k = out.indexOf(tw);
      e = out[(k - 1 + out.length) % out.length]; // next clockwise from the twin
    }
    if (e !== start) continue;
    const centre: Pt[] = ring.map((i) => pos(half[i].from));
    const thick = ring.map((i) => half[i].t);
    if (signedArea(centre) <= 1e-6) continue; // outer face or degenerate
    // collapse spurs and collinear runs, keeping per-edge thickness
    const { poly, t } = cleanRing(centre, thick);
    if (poly.length < 3) continue;
    const interior = simplify(offsetPolygon(poly, t.map((x) => -x / 2)));
    if (interior.length < 3 || signedArea(interior) <= 0) continue;
    if (polygonArea(interior) < minArea) continue;
    faces.push({ centre: poly, interior });
  }
  return faces;
}

function cleanRing(poly: Pt[], t: number[]): { poly: Pt[]; t: number[] } {
  let P = poly.slice(), T = t.slice();
  let changed = true;
  while (changed && P.length > 3) {
    changed = false;
    for (let i = 0; i < P.length; i++) {
      const n = P.length;
      const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
      const d1 = norm(sub(b, a)), d2 = norm(sub(c, b));
      const cr = d1[0] * d2[1] - d1[1] * d2[0];
      const same = Math.abs(cr) < 1e-6 && dot(d1, d2) > 0; // collinear, keep going
      const spur = Math.abs(cr) < 1e-6 && dot(d1, d2) < 0; // back-and-forth
      const dup = Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6;
      if (dup || same) {
        // merge edge (i-1) and (i): keep the thicker one
        T[(i - 1 + n) % n] = Math.max(T[(i - 1 + n) % n], T[i]);
        P.splice(i, 1); T.splice(i, 1);
        changed = true; break;
      }
      if (spur) {
        // remove b and c's duplicate: drop vertex b and edge i
        P.splice(i, 1); T.splice(i, 1);
        changed = true; break;
      }
    }
  }
  return { poly: P, t: T };
}

/** Thickness of the wall that most plausibly bounds a room edge (by distance and parallelism). */
function edgeWallDistance(p: Pt, q: Pt, walls: { a: Pt; b: Pt; w: Wall }[]): number | null {
  const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const d = norm(sub(q, p));
  let best: number | null = null, bestScore = Infinity;
  for (const { a, b, w } of walls) {
    const wd = norm(sub(b, a));
    if (Math.abs(d[0] * wd[1] - d[1] * wd[0]) > 0.17) continue; // > ~10°
    const pr = projectToSegment(mid, a, b);
    if (pr.dist > w.thickness / 2 + 0.25) continue;
    const score = Math.abs(pr.dist - w.thickness / 2);
    if (score < bestScore) { bestScore = score; best = pr.dist; }
  }
  return best;
}

export interface AreaSummary {
  interior: number;
  gross: number;
  perRoom: { id: string; interior: number; perimeter: number }[];
}

/**
 * Interior area: sum of room polygons (inside the walls).
 * Gross area: union of every room grown out to the centreline of its bounding
 * walls, so interior partitions count once and exterior walls count half.
 */
export function areaSummary(doc: Pick<PlanDoc, 'nodes' | 'walls' | 'openings' | 'rooms'>): AreaSummary {
  const idx = indexDoc(doc);
  const walls = doc.walls
    .map((w) => {
      const na = idx.nodes.get(w.a), nb = idx.nodes.get(w.b);
      return na && nb ? { a: nodePt(na), b: nodePt(nb), w } : null;
    })
    .filter((x): x is { a: Pt; b: Pt; w: Wall } => !!x);
  const perRoom = doc.rooms.map((r) => ({ id: r.id, interior: polygonArea(r.poly), perimeter: perimeter(r.poly) }));
  const interior = perRoom.reduce((s, r) => s + r.interior, 0);
  const grown: Pt[][] = doc.rooms.map((r) => {
    const n = r.poly.length;
    const d = r.poly.map((p, i) => edgeWallDistance(p, r.poly[(i + 1) % n], walls) ?? 0.05);
    return offsetPolygon(r.poly, d);
  });
  const gross = grown.length ? multiPolyArea(union(grown)) : 0;
  return { interior, gross: Math.max(gross, interior), perRoom };
}

/** The room containing a point (smallest by area if nested). */
export function roomAt(rooms: Room[], p: Pt): Room | undefined {
  let best: Room | undefined, bestA = Infinity;
  for (const r of rooms) {
    if (pointInPolygon(p, r.poly)) {
      const a = polygonArea(r.poly);
      if (a < bestA) { bestA = a; best = r; }
    }
  }
  return best;
}

/** Matches newly detected faces to existing rooms (to keep names and types). */
export function matchRooms(faces: DetectedFace[], rooms: Room[]): (Room | undefined)[] {
  const used = new Set<string>();
  return faces.map((f) => {
    const c = centroid(f.interior);
    const hit = rooms.find((r) => !used.has(r.id) && (pointInPolygon(c, r.poly) || pointInPolygon(centroid(r.poly), f.interior)));
    if (hit) used.add(hit.id);
    return hit;
  });
}
