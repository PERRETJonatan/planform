// Scan → plan conversion. Works on plain "scan items" (named nodes with their
// world-space vertices), so it has no three.js dependency and runs the same in
// the worker, on the main thread and in tests.
import type { Furniture, Opening, PlanDoc, Pt, Room, RoomType, ScanOverlay } from '../model/types';
import { defaultRoomMaterial } from '../model/types';
import { addWall, emptyDoc, pruneNodes, splitWall, uid, wallEnds } from '../model/ops';
import { attachOpening, roomTypeFromName } from '../model/legacy';
import { detectRooms, areaSummary, roomAt } from '../geometry/rooms';
import { slabTopOutline } from '../geometry/boundary';
import { intersectionArea, minAreaRect, pointInPolygon, polygonArea, simplify } from '../geometry/polygon';
import { dist, lineLineIntersection, projectToSegment } from '../geometry/segment';
import { parseScanName, resolveLibraryId, type RoomPlanCategory } from '../library/match';
import { getItem } from '../library/catalog';
import { detectScannerApp, floorRoomName, type NodeClass } from './rules';
import type { ImportReport } from './types';

export interface ScanItem {
  name: string;
  cls: NodeClass;
  /** Flat xyz world-space positions. */
  pos: Float32Array | number[];
  index?: ArrayLike<number> | null;
  /** World-space direction of the node's local +X axis (to recover object orientation). */
  xAxis?: [number, number, number];
}

interface Seg { a: Pt; b: Pt; t: number; h: number; name: string }

const xz = (pos: ArrayLike<number>): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < pos.length; i += 3) out.push([pos[i], pos[i + 2]]);
  return out;
};
const yRange = (pos: ArrayLike<number>): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < pos.length; i += 3) { lo = Math.min(lo, pos[i]); hi = Math.max(hi, pos[i]); }
  return [lo, hi];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function extractPlan(items: ScanItem[], fileName: string, generator?: string): { doc: PlanDoc; report: ImportReport } {
  const t0 = performance.now();
  const warnings: string[] = [];
  const byCls = (c: NodeClass) => items.filter((i) => i.cls === c && i.pos.length >= 9);
  const wallsIn = byCls('wall'), floorsIn = [...byCls('floor'), ...byCls('floorWhole')];
  const doorsIn = byCls('door'), windowsIn = byCls('window'), openingsIn = byCls('opening'), objectsIn = byCls('object');
  if (!wallsIn.length && !floorsIn.length && !objectsIn.length) {
    const names = items.map((i) => i.name).filter(Boolean).slice(0, 8);
    throw new Error(
      'No walls, floors or furniture were found in this file. Planform reads RoomPlan-style scans whose nodes are named like "Wall_0", "Floor_Bedroom", "Door_1", "Bed_0".' +
      (names.length ? ` Node names found: ${names.join(', ')}${items.length > 8 ? '…' : ''}.` : ' The file contains no named nodes.'),
    );
  }

  // ---- floor level ----
  const floorSlabs = floorsIn.map((f) => ({ f, out: slabTopOutline(f.pos, f.index ?? null) })).filter((x) => x.out && x.out.poly.length >= 3);
  let baseY: number;
  if (floorSlabs.length) baseY = Math.min(...floorSlabs.map((x) => x.out!.topY));
  else if (wallsIn.length) baseY = Math.min(...wallsIn.map((w) => yRange(w.pos)[0]));
  else baseY = Math.min(...items.filter((i) => i.pos.length).map((i) => yRange(i.pos)[0]));
  if (!floorsIn.length) warnings.push('No floor found: rooms were traced from the walls only.');

  const d = emptyDoc(fileName.replace(/\.(glb|gltf|zip)$/i, '') || 'Imported scan');
  d.meta.sourceFile = fileName;
  d.meta.importedAt = new Date().toISOString();
  d.meta.scannerApp = detectScannerApp(items.map((i) => i.name), generator);
  const overlay: ScanOverlay = { walls: [], furniture: [], floors: [] };

  // ---- walls: oriented box → centreline + thickness ----
  let segs: Seg[] = [];
  for (const w of wallsIn) {
    const rect = minAreaRect(xz(w.pos));
    if (rect.length < 0.1) continue;
    const y1 = yRange(w.pos)[1];
    const t = rect.width < 0.03 ? 0.12 : Math.min(0.6, Math.max(0.06, rect.width));
    const half = rect.length / 2;
    segs.push({
      a: [rect.center[0] - rect.axis[0] * half, rect.center[1] - rect.axis[1] * half],
      b: [rect.center[0] + rect.axis[0] * half, rect.center[1] + rect.axis[1] * half],
      t: r3(t), h: r3(Math.max(1.8, Math.min(5, y1 - baseY))), name: w.name,
    });
    overlay.walls.push(rect.corners);
  }
  for (const j of byCls('joint')) overlay.walls.push(minAreaRect(xz(j.pos)).corners);
  segs = squareUp(segs);
  segs = connectEnds(segs);
  for (const s of segs) addWall(d, round2(s.a), round2(s.b), { thickness: s.t, height: s.h, sourceScanNode: s.name });
  splitAtTouchingNodes(d);
  dropStubs(d);
  pruneNodes(d);

  // ---- openings ----
  let lostOpenings = 0;
  const addOpenings = (list: ScanItem[], kind: Opening['kind']) => {
    for (const o of list) {
      const rect = minAreaRect(xz(o.pos));
      const [y0, y1] = yRange(o.pos);
      const half = rect.length / 2;
      const a: Pt = [rect.center[0] - rect.axis[0] * half, rect.center[1] - rect.axis[1] * half];
      const b: Pt = [rect.center[0] + rect.axis[0] * half, rect.center[1] + rect.axis[1] * half];
      const k: Opening['kind'] = kind === 'door' && /slid/i.test(o.name) ? 'sliding' : kind;
      const bottom = k === 'window' ? Math.max(0, y0 - baseY) : 0;
      const op = attachOpening(d, a, b, [bottom, Math.max(bottom + 0.3, y1 - baseY)], k, o.name);
      if (!op) lostOpenings++;
      else { op.bottom = r3(op.bottom); op.top = r3(op.top); op.width = r3(op.width); op.offset = r3(op.offset); }
    }
  };
  addOpenings(doorsIn, 'door');
  addOpenings(windowsIn, 'window');
  addOpenings(openingsIn, 'opening');
  if (lostOpenings) warnings.push(`${lostOpenings} door/window${lostOpenings > 1 ? 's' : ''} could not be placed on a wall and ${lostOpenings > 1 ? 'were' : 'was'} skipped.`);

  // ---- floors (named) ----
  const namedFloors = floorSlabs.map(({ f, out }) => {
    const poly = simplify(out!.poly, 0.01);
    overlay.floors.push({ node: f.name, poly });
    return { name: f.cls === 'floor' ? floorRoomName(f.name) : '', poly, node: f.name };
  });

  // ---- close doorways the scanner left open, along the scanned floor outlines ----
  const bridged = closeFloorGaps(d, namedFloors.map((f) => f.poly));
  if (bridged) warnings.push(`${bridged} open passage${bridged > 1 ? 's were' : ' was'} added where a scanned floor ends with no wall (doorways without a door). Check ${bridged > 1 ? 'them' : 'it'} on the plan.`);

  const dangling = d.nodes.filter((n) => d.walls.filter((w) => w.a === n.id || w.b === n.id).length === 1).length;
  if (dangling > 0 && d.walls.length > 2) warnings.push(`${dangling} wall end${dangling > 1 ? 's are' : ' is'} not connected to another wall; check for gaps in the outline.`);

  // ---- rooms ----
  const faces = detectRooms(d);
  if (faces.length) {
    for (const f of faces) {
      // the scanned floor that overlaps this room most names it; real names beat "Other"
      let fl: (typeof namedFloors)[number] | undefined, best = 0;
      for (const x of namedFloors) {
        if (!x.name) continue;
        const score = intersectionArea(f.interior, x.poly) * (GENERIC.test(x.name) ? 0.5 : 1);
        if (score > best) { best = score; fl = x; }
      }
      d.rooms.push(mkRoom(f.interior, fl?.name ?? '', fl?.node));
    }
  } else if (namedFloors.length) {
    // walls don't close: fall back to the floor outlines themselves
    const parts = namedFloors.some((x) => x.name) ? namedFloors.filter((x) => x.name) : namedFloors;
    for (const fl of parts) d.rooms.push(mkRoom(fl.poly, fl.name, fl.node));
    if (d.walls.length) warnings.push('The walls do not form closed rooms; room outlines come from the scanned floors.');
  }

  // ---- furniture ----
  const furnCounts = new Map<string, { category: string; count: number; libraryId: string }>();
  const placed: { f: Furniture; cat: RoomPlanCategory | null }[] = [];
  for (const o of objectsIn) {
    const parsed = parseScanName(o.name);
    const pts = xz(o.pos);
    const [y0, y1] = yRange(o.pos);
    let cx: number, cz: number, w: number, dd: number, rot: number;
    const ax = o.xAxis;
    if (ax && Math.abs(ax[1]) < 0.15 && Math.hypot(ax[0], ax[2]) > 1e-6) {
      // use the node's own frame: local +X → world (cosθ, −sinθ)
      const L = Math.hypot(ax[0], ax[2]);
      const ux = ax[0] / L, uz = ax[2] / L; // local X in world
      const vx = -uz, vz = ux; // local Z in world: (sinθ, cosθ) with θ = atan2(-uz, ux)
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [x, z] of pts) {
        const u = x * ux + z * uz, v = x * vx + z * vz;
        minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
      }
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      cx = cu * ux + cv * vx; cz = cu * uz + cv * vz;
      w = maxU - minU; dd = maxV - minV; rot = Math.atan2(-uz, ux);
    } else {
      const rect = minAreaRect(pts);
      [cx, cz] = rect.center; w = rect.length; dd = rect.width; rot = -rect.angle;
    }
    const h = Math.max(0.05, y1 - y0);
    const room = roomAt(d.rooms, [cx, cz]);
    let libraryId = resolveLibraryId(parsed.category, parsed.subtype, { w: Math.max(w, dd), d: Math.min(w, dd), h }, room?.type);
    const def = getItem(libraryId).size;
    // keep the catalogue's sense of "width" (e.g. a bed is narrower than long)
    if ((def.w > def.d * 1.1 && dd > w * 1.1) || (def.d > def.w * 1.1 && w > dd * 1.1)) { [w, dd] = [dd, w]; rot += Math.PI / 2; }
    libraryId = resolveLibraryId(parsed.category, parsed.subtype, { w, d: dd, h }, room?.type);
    const f: Furniture = {
      id: uid('f'), libraryId, position: { x: r3(cx), y: r3(Math.max(0, y0 - baseY)), z: r3(cz) },
      rotationY: r3(normAngle(rot)), size: { w: r3(Math.max(0.05, w)), d: r3(Math.max(0.05, dd)), h: r3(h) }, sourceScanNode: o.name,
    };
    d.furniture.push(f);
    placed.push({ f, cat: parsed.category });
    const key = parsed.category ?? 'other';
    const e = furnCounts.get(key) ?? { category: key, count: 0, libraryId };
    e.count++;
    furnCounts.set(key, e);
    const c = Math.cos(f.rotationY), s = Math.sin(f.rotationY);
    const U: Pt = [c, -s], V: Pt = [s, c];
    overlay.furniture.push({
      node: o.name, y: [r3(y0 - baseY), r3(y1 - baseY)],
      corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + (U[0] * a * w + V[0] * b * dd) / 2, cz + (U[1] * a * w + V[1] * b * dd) / 2] as Pt),
    });
  }
  const unknown = placed.filter((p) => !p.cat).length;
  if (unknown) warnings.push(`${unknown} scanned object${unknown > 1 ? 's' : ''} had no known category and became plain boxes.`);

  // ---- doors/openings into each room ----
  const doorsInto = new Map<string, number>();
  for (const o of d.openings) {
    if (o.kind === 'window') continue;
    const w = d.walls.find((x) => x.id === o.wallId);
    const e = w && wallEnds(d, w);
    if (!w || !e) continue;
    const L = dist(e[0], e[1]);
    const dir: Pt = [(e[1][0] - e[0][0]) / L, (e[1][1] - e[0][1]) / L];
    const n: Pt = [-dir[1], dir[0]];
    const c: Pt = [e[0][0] + dir[0] * o.offset, e[0][1] + dir[1] * o.offset];
    const k = w.thickness / 2 + 0.15;
    const hit = new Set<string>();
    for (const sgn of [1, -1]) {
      const r = roomAt(d.rooms, [c[0] + n[0] * k * sgn, c[1] + n[1] * k * sgn]);
      if (r) hit.add(r.id);
    }
    for (const id of hit) doorsInto.set(id, (doorsInto.get(id) ?? 0) + 1);
  }

  // ---- room types: from floor names, else suggestions from contents ----
  const reportRooms: ImportReport['rooms'] = [];
  let unnamedN = 0;
  for (const r of d.rooms) {
    const area = polygonArea(r.poly);
    const inside = placed.filter((p) => pointInPolygon([p.f.position.x, p.f.position.z], r.poly)).map((p) => p.cat);
    const sug = suggestType(inside, area, doorsInto.get(r.id) ?? 0);
    const generic = !r.name || GENERIC.test(r.name);
    if (!generic) {
      r.type = roomTypeFromName(r.name);
      if (r.type === 'other' && sug) r.type = sug.type;
    } else {
      r.type = sug?.type ?? 'other';
      r.name = `Room ${++unnamedN}`;
    }
    r.floorMaterial = defaultRoomMaterial(r.type);
    reportRooms.push({ id: r.id, name: r.name, area, unnamed: generic, tiny: area < 0.5, suggestion: sug?.type, reason: sug?.reason });
  }

  // ---- warnings: rooms without a way in ----
  if (d.rooms.length > 1) {
    for (const r of d.rooms) if (!doorsInto.get(r.id) && polygonArea(r.poly) >= 0.5) warnings.push(`No door found into ${r.name}.`);
  }
  if (!d.walls.length) warnings.push('No walls were found in this scan.');

  d.scan = overlay;
  const areas = areaSummary(d);
  const report: ImportReport = {
    fileName, scannerApp: d.meta.scannerApp ?? 'unknown', durationMs: Math.round(performance.now() - t0),
    rooms: reportRooms, walls: d.walls.length,
    doors: d.openings.filter((o) => o.kind === 'door' || o.kind === 'sliding').length,
    windows: d.openings.filter((o) => o.kind === 'window').length,
    openings: d.openings.filter((o) => o.kind === 'opening').length,
    furniture: [...furnCounts.values()].sort((a, b) => b.count - a.count),
    warnings, areaInterior: areas.interior, areaGross: areas.gross,
  };
  return { doc: d, report };
}

const GENERIC = /^(other|room|unknown|unidentified)\b/i;

/** Remove tiny dangling wall stubs (< 5 cm) left where scanned boxes overlap. */
function dropStubs(d: PlanDoc) {
  for (let guard = 0; guard < 50; guard++) {
    const deg = new Map<string, number>();
    for (const w of d.walls) for (const k of [w.a, w.b]) deg.set(k, (deg.get(k) ?? 0) + 1);
    const stub = d.walls.find((w) => {
      const e = wallEnds(d, w);
      return e && dist(e[0], e[1]) < 0.05 && (deg.get(w.a) === 1 || deg.get(w.b) === 1);
    });
    if (!stub) return;
    d.walls = d.walls.filter((w) => w !== stub);
    d.openings = d.openings.filter((o) => o.wallId !== stub.id);
  }
}

/**
 * Scanners often leave doorways without a door object: the wall graph then has
 * a gap and two rooms merge. Each scanned floor's edge that is not covered by a
 * wall, runs between two walls and is doorway-sized gets a wall carrying a
 * full-height opening, so the rooms close and the passage shows on the plan.
 */
function closeFloorGaps(d: PlanDoc, floors: Pt[][]): number {
  let added = 0;
  const nearWall = (x: Pt, extra: number) =>
    d.walls.some((w) => {
      const e = wallEnds(d, w);
      return !!e && projectToSegment(x, e[0], e[1]).dist < w.thickness / 2 + extra;
    });
  /** The wall point (preferably a node) an open edge end should attach to. */
  const anchor = (x: Pt): { p: Pt; t: number; h: number } | null => {
    let bestNode: { p: Pt; d: number } | null = null;
    for (const n of d.nodes) {
      const dd = Math.hypot(n.x - x[0], n.z - x[1]);
      if (dd < 0.25 && (!bestNode || dd < bestNode.d)) bestNode = { p: [n.x, n.z], d: dd };
    }
    let bestWall: { p: Pt; d: number; t: number; h: number } | null = null;
    for (const w of d.walls) {
      const e = wallEnds(d, w);
      if (!e) continue;
      const pr = projectToSegment(x, e[0], e[1]);
      if (pr.dist < 0.3 && (!bestWall || pr.dist < bestWall.d)) bestWall = { p: pr.point, d: pr.dist, t: w.thickness, h: w.height };
    }
    if (!bestWall) return null;
    return { p: bestNode ? bestNode.p : bestWall.p, t: bestWall.t, h: bestWall.h };
  };
  for (const poly of floors) {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      const L = dist(p, q);
      if (L < 0.3) continue;
      const at = (s: number): Pt => [p[0] + ((q[0] - p[0]) * s) / L, p[1] + ((q[1] - p[1]) * s) / L];
      const steps = Math.ceil(L / 0.04);
      let start = -1;
      const gaps: [number, number][] = [];
      for (let k = 0; k <= steps; k++) {
        const s = (k * L) / steps;
        const covered = nearWall(at(s), 0.06);
        if (!covered && start < 0) start = s;
        if ((covered || k === steps) && start >= 0) { gaps.push([start, s]); start = -1; }
      }
      for (const [s0, s1] of gaps) {
        if (s1 - s0 < 0.3 || s1 - s0 > 3.5) continue;
        const A = anchor(at(s0)), B = anchor(at(s1));
        if (!A || !B || dist(A.p, B.p) < 0.3) continue;
        const h = Math.min(A.h, B.h);
        const id = addWall(d, A.p, B.p, { thickness: Math.min(A.t, B.t), height: h });
        if (!id) continue;
        const w = d.walls.find((x) => x.id === id)!;
        const e = wallEnds(d, w)!;
        const len = dist(e[0], e[1]);
        d.openings.push({ id: uid('o'), wallId: id, kind: 'opening', offset: r3(len / 2), width: r3(len), bottom: 0, top: r3(h), hinge: 'start', swing: 'left' });
        added++;
      }
    }
  }
  return added;
}

function mkRoom(poly: Pt[], name: string, node?: string): Room {
  const r: Room = { id: uid('r'), name, type: 'other', poly: poly.map(round2) };
  if (node) r.sourceScanNode = node;
  return r;
}

const round2 = (p: Pt): Pt => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000];
const normAngle = (a: number) => { let x = a % (2 * Math.PI); if (x > Math.PI) x -= 2 * Math.PI; if (x <= -Math.PI) x += 2 * Math.PI; return x; };

export function suggestType(cats: (RoomPlanCategory | null)[], area: number, doors = 0): { type: RoomType; reason: string } | null {
  const has = (c: RoomPlanCategory) => cats.includes(c);
  if (has('bathtub')) return { type: 'bathroom', reason: 'contains a bathtub' };
  if (has('toilet')) return area < 2.5 && !has('sink') ? { type: 'wc', reason: 'small room with a toilet' } : { type: 'bathroom', reason: 'contains a toilet' };
  if (has('bed')) return { type: 'bedroom', reason: 'contains a bed' };
  if (has('stove') || has('oven') || has('refrigerator') || has('dishwasher')) return { type: 'kitchen', reason: 'contains kitchen appliances' };
  if (has('sofa') || has('television') || has('fireplace')) return { type: 'living', reason: has('sofa') ? 'contains a sofa' : 'contains a TV' };
  if (has('washerDryer')) return { type: 'laundry', reason: 'contains a washer' };
  if (has('table') && cats.filter((c) => c === 'chair').length >= 3) return { type: 'dining', reason: 'table with chairs' };
  if (has('table') && has('chair')) return { type: 'office', reason: 'desk and chair' };
  if (doors >= 3 && cats.filter((c) => c !== 'storage').length === 0) return { type: 'hallway', reason: `${doors} doors and no furniture` };
  if (area < 3 && cats.length === 0) return { type: 'closet', reason: 'small and empty' };
  if (has('storage') && area < 4) return { type: 'storage', reason: 'small room with storage' };
  return null;
}

/** Snap wall directions that are within 3° of the dominant axes to them exactly. */
function squareUp(segs: Seg[]): Seg[] {
  if (!segs.length) return segs;
  const longest = segs.reduce((a, b) => (dist(a.a, a.b) > dist(b.a, b.b) ? a : b));
  const base = Math.atan2(longest.b[1] - longest.a[1], longest.b[0] - longest.a[0]);
  const tol = (3 * Math.PI) / 180;
  return segs.map((s) => {
    const ang = Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
    const q = Math.PI / 2;
    const rel = ang - base;
    const snapped = Math.round(rel / q) * q;
    if (Math.abs(rel - snapped) > tol || Math.abs(rel - snapped) < 1e-9) return s;
    const c: Pt = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    const L = dist(s.a, s.b) / 2;
    const na = base + snapped;
    const u: Pt = [Math.cos(na), Math.sin(na)];
    return { ...s, a: [c[0] - u[0] * L, c[1] - u[1] * L], b: [c[0] + u[0] * L, c[1] + u[1] * L] };
  });
}

/**
 * Close the small gaps and overlaps where scanned walls meet: each end is moved
 * to the intersection with a non-parallel neighbouring wall's centreline when
 * that is close (corners, T-junctions), then nearby ends are welded.
 */
function connectEnds(segs: Seg[]): Seg[] {
  const out = segs.map((s) => ({ ...s, a: [...s.a] as Pt, b: [...s.b] as Pt }));
  for (let i = 0; i < out.length; i++) {
    for (const end of ['a', 'b'] as const) {
      const s = out[i];
      const p = s[end];
      const other = end === 'a' ? s.b : s.a;
      let best: Pt | null = null, bestD = Infinity;
      for (let j = 0; j < out.length; j++) {
        if (j === i) continue;
        const o = out[j];
        const du: Pt = [s.b[0] - s.a[0], s.b[1] - s.a[1]], dv: Pt = [o.b[0] - o.a[0], o.b[1] - o.a[1]];
        const cr = (du[0] * dv[1] - du[1] * dv[0]) / (Math.hypot(...du) * Math.hypot(...dv));
        if (Math.abs(cr) < 0.3) continue; // nearly parallel
        const x = lineLineIntersection(s.a, du, o.a, dv)?.point;
        if (!x) continue;
        const tolE = Math.max(s.t, o.t) / 2 + 0.3;
        const dp = dist(p, x);
        if (dp > tolE || dp >= bestD) continue;
        // the intersection must lie on (or just past the ends of) the other wall
        const pr = projectToSegment(x, o.a, o.b, false);
        const Lo = dist(o.a, o.b);
        if (pr.t * Lo < -tolE || pr.t * Lo > Lo + tolE) continue;
        // and must not flip this wall
        if (dist(other, x) < 0.1) continue;
        best = x; bestD = dp;
      }
      if (best) s[end] = best;
    }
  }
  // weld ends closer than 6 cm
  const ends: Pt[] = out.flatMap((s) => [s.a, s.b]);
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      if (ends[i] !== ends[j] && dist(ends[i], ends[j]) < 0.06) {
        const m: Pt = [(ends[i][0] + ends[j][0]) / 2, (ends[i][1] + ends[j][1]) / 2];
        ends[i][0] = ends[j][0] = m[0];
        ends[i][1] = ends[j][1] = m[1];
      }
    }
  }
  return out.filter((s) => dist(s.a, s.b) > 0.05);
}

/** Split walls at nodes that touch their interior (T-junctions created out of order). */
function splitAtTouchingNodes(d: PlanDoc) {
  let changed = true, guard = 0;
  while (changed && guard++ < 500) {
    changed = false;
    for (const n of d.nodes) {
      for (const w of d.walls) {
        if (w.a === n.id || w.b === n.id) continue;
        const e = wallEnds(d, w);
        if (!e) continue;
        const pr = projectToSegment([n.x, n.z], e[0], e[1]);
        const L = dist(e[0], e[1]);
        if (pr.dist < 0.02 && pr.t * L > 0.05 && pr.t * L < L - 0.05) {
          const mid = splitWall(d, w.id, pr.t * L);
          // re-point the new middle node's walls to the touching node
          for (const ww of d.walls) { if (ww.a === mid) ww.a = n.id; if (ww.b === mid) ww.b = n.id; }
          d.nodes = d.nodes.filter((x) => x.id !== mid);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
}

