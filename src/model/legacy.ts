// The legacy compact interchange format (§2.3 of the brief), ~5 KB for an apartment:
// { rooms:[{area, poly}], walls:[[x1,z1,x2,z2]], doors:[{id,seg,y}], windows:[{id,seg,y}],
//   furniture:[{t, r:[4 corners], y}] }
import type { Opening, PlanDoc, Pt, RoomType } from './types';
import { defaultRoomMaterial } from './types';
import { addWall, emptyDoc, mergeAtNode, uid, wallEnds } from './ops';
import { indexDoc, wallGeo, openingSpan, pointAlong } from '../geometry/walls';
import { minAreaRect } from '../geometry/polygon';
import { dist, dot, norm, projectToSegment, sub } from '../geometry/segment';
import { resolveLibraryId, parseScanName } from '../library/match';

export interface LegacyPlan {
  rooms: { area: string; poly: Pt[] }[];
  walls: [number, number, number, number][];
  doors: { id: string; seg: [number, number, number, number]; y: [number, number] }[];
  windows: { id: string; seg: [number, number, number, number]; y: [number, number] }[];
  furniture: { t: string; r: Pt[]; y: [number, number] }[];
}

export function isLegacy(o: Record<string, unknown>): boolean {
  return o.schemaVersion === undefined && Array.isArray(o.walls) && Array.isArray(o.rooms) &&
    (o.walls.length === 0 || Array.isArray((o.walls as unknown[])[0]));
}

const ROOM_ALIASES: [RegExp, RoomType][] = [
  [/living|lounge|salon/i, 'living'], [/bed/i, 'bedroom'], [/kitchen/i, 'kitchen'], [/dining/i, 'dining'],
  [/bath|shower/i, 'bathroom'], [/\bwc\b|toilet|restroom/i, 'wc'], [/hall|corridor|entr/i, 'hallway'],
  [/office|study/i, 'office'], [/closet|wardrobe/i, 'closet'], [/laundry|utility/i, 'laundry'],
  [/storage/i, 'storage'], [/balcony|terrace/i, 'balcony'],
];

export function roomTypeFromName(s: string): RoomType {
  for (const [re, t] of ROOM_ALIASES) if (re.test(s)) return t;
  return 'other';
}

const LEGACY_AREA: Record<RoomType, string> = {
  living: 'living_room', bedroom: 'bedroom', kitchen: 'kitchen', dining: 'dining_room', bathroom: 'bathroom',
  wc: 'wc', hallway: 'hallway', office: 'office', closet: 'closet', laundry: 'laundry', storage: 'storage',
  balcony: 'balcony', other: 'other',
};

export const prettyName = (s: string) =>
  s.replace(/^Floor[_-]?/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || 'Room';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function fromLegacy(o: Record<string, unknown>, sourceName?: string): PlanDoc {
  const L = o as unknown as Partial<LegacyPlan>;
  const d = emptyDoc(sourceName ? sourceName.replace(/\.[^.]+$/, '') : 'Imported plan');
  if (sourceName) d.meta.sourceFile = sourceName;
  d.meta.importedAt = new Date().toISOString();
  d.meta.scannerApp = 'legacy compact JSON';
  for (const w of L.walls ?? []) addWallMerged(d, [w[0], w[1]], [w[2], w[3]]);
  const counts = new Map<string, number>();
  for (const r of L.rooms ?? []) {
    const type = roomTypeFromName(r.area);
    const base = prettyName(r.area);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    d.rooms.push({ id: uid('r'), name: n > 1 ? `${base} ${n}` : base, type, poly: r.poly.map((p) => [p[0], p[1]] as Pt), floorMaterial: defaultRoomMaterial(type) });
  }
  const attach = (seg: number[], y: [number, number], kind: Opening['kind'], id: string) => {
    const a: Pt = [seg[0], seg[1]], b: Pt = [seg[2], seg[3]];
    attachOpening(d, a, b, y, kind, id);
  };
  for (const x of L.doors ?? []) attach(x.seg, x.y, 'door', x.id);
  for (const x of L.windows ?? []) attach(x.seg, x.y, 'window', x.id);
  for (const f of L.furniture ?? []) {
    if (!f.r || f.r.length < 3) continue;
    const rect = minAreaRect(f.r);
    const h = Math.max(0.05, (f.y?.[1] ?? 0.8) - (f.y?.[0] ?? 0));
    const parsed = parseScanName(f.t);
    // our rect: length along axis = width (w); rotationY measured CCW from +X
    const size = { w: r3(rect.length), d: r3(Math.max(rect.width, 0.05)), h: r3(h) };
    d.furniture.push({
      id: uid('f'),
      libraryId: resolveLibraryId(parsed.category, parsed.subtype, size),
      position: { x: r3(rect.center[0]), y: Math.max(0, f.y?.[0] ?? 0), z: r3(rect.center[1]) },
      rotationY: -rect.angle,
      size,
      sourceScanNode: f.t,
    });
  }
  return d;
}

/** Adds a wall, merging endpoints within 2 cm of existing nodes. */
function addWallMerged(d: PlanDoc, p1: Pt, p2: Pt, thickness?: number) {
  const snap = (p: Pt): Pt => {
    const n = d.nodes.find((n) => Math.hypot(n.x - p[0], n.z - p[1]) < 0.02);
    return n ? [n.x, n.z] : p;
  };
  return addWall(d, snap(p1), snap(p2), thickness ? { thickness } : {});
}

/**
 * Attaches an opening given as a segment. If no wall carries it (legacy walls
 * are cut at doors), the gap is bridged with a new wall that is then merged
 * with its collinear neighbours.
 */
export function attachOpening(d: PlanDoc, a: Pt, b: Pt, y: [number, number], kind: Opening['kind'], sourceId?: string): Opening | null {
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const width = dist(a, b);
  if (width < 0.05) return null;
  const segDir = norm(sub(b, a));
  const findHost = () => {
    let best: { id: string; d: number } | null = null;
    for (const w of d.walls) {
      const e = wallEnds(d, w);
      if (!e) continue;
      const wd = norm(sub(e[1], e[0]));
      if (Math.abs(wd[0] * segDir[1] - wd[1] * segDir[0]) > 0.2) continue;
      const pr = projectToSegment(mid, e[0], e[1]);
      if (pr.t <= 0 || pr.t >= 1) continue;
      if (pr.dist < Math.max(0.15, w.thickness) && (!best || pr.dist < best.d)) best = { id: w.id, d: pr.dist };
    }
    return best?.id;
  };
  let host = findHost();
  if (!host) {
    // bridge: snap the segment ends to nearby wall ends
    const near = (p: Pt) => {
      let bn: { x: number; z: number } | null = null, bd = 0.25;
      for (const n of d.nodes) {
        const dd = Math.hypot(n.x - p[0], n.z - p[1]);
        if (dd < bd) { bd = dd; bn = n; }
      }
      return bn ? ([bn.x, bn.z] as Pt) : p;
    };
    const pa = near(a), pb = near(b);
    const neighbours = d.walls.filter((w) => {
      const e = wallEnds(d, w);
      return e && [e[0], e[1]].some((p) => dist(p, pa) < 1e-6 || dist(p, pb) < 1e-6);
    });
    const thickness = neighbours[0]?.thickness;
    const id = addWall(d, pa, pb, thickness ? { thickness } : {});
    if (id) {
      for (const p of [pa, pb]) {
        const n = d.nodes.find((n) => Math.hypot(n.x - p[0], n.z - p[1]) < 1e-6);
        if (n) mergeAtNode(d, n.id);
      }
    }
    host = findHost();
  }
  if (!host) return null;
  const w = d.walls.find((x) => x.id === host)!;
  const e = wallEnds(d, w)!;
  const wd = norm(sub(e[1], e[0]));
  const o: Opening = {
    id: uid('o'), wallId: w.id, kind, offset: dot(sub(mid, e[0]), wd), width,
    bottom: Math.max(0, y[0]), top: Math.max(y[0] + 0.1, y[1]), hinge: 'start', swing: 'left',
  };
  if (sourceId) o.sourceScanNode = sourceId;
  d.openings.push(o);
  return o;
}

export function toLegacy(doc: PlanDoc): LegacyPlan {
  const idx = indexDoc(doc);
  const P = (p: Pt): Pt => [r3(p[0]), r3(p[1])];
  const walls: LegacyPlan['walls'] = [];
  for (const w of doc.walls) {
    const g = wallGeo(w, idx);
    if (!g) continue;
    const cuts = (idx.openingsByWall.get(w.id) ?? [])
      .filter((o) => o.kind !== 'window')
      .map((o) => openingSpan(o, g))
      .sort((x, y) => x[0] - y[0]);
    let s = 0;
    for (const [s0, s1] of cuts) {
      if (s0 - s > 0.005) walls.push([...P(pointAlong(g, s)), ...P(pointAlong(g, s0))] as LegacyPlan['walls'][0]);
      s = Math.max(s, s1);
    }
    if (g.length - s > 0.005) walls.push([...P(pointAlong(g, s)), ...P(g.b)] as LegacyPlan['walls'][0]);
  }
  const seg = (o: Opening) => {
    const w = idx.walls.get(o.wallId)!;
    const g = wallGeo(w, idx)!;
    const [s0, s1] = openingSpan(o, g);
    return [...P(pointAlong(g, s0)), ...P(pointAlong(g, s1))] as [number, number, number, number];
  };
  const valid = doc.openings.filter((o) => idx.walls.has(o.wallId) && wallGeo(idx.walls.get(o.wallId)!, idx));
  return {
    rooms: doc.rooms.map((r) => ({ area: LEGACY_AREA[r.type] ?? 'other', poly: r.poly.map(P) })),
    walls,
    doors: valid.filter((o) => o.kind !== 'window').map((o, i) => ({ id: o.sourceScanNode ?? `Door_${i}`, seg: seg(o), y: [r3(o.bottom), r3(o.top)] })),
    windows: valid.filter((o) => o.kind === 'window').map((o, i) => ({ id: o.sourceScanNode ?? `Window_${i}`, seg: seg(o), y: [r3(o.bottom), r3(o.top)] })),
    furniture: doc.furniture.map((f) => {
      const c = Math.cos(-f.rotationY), s = Math.sin(-f.rotationY);
      const hw = f.size.w / 2, hd = f.size.d / 2;
      const r = ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Pt[]).map(([u, v]) => P([f.position.x + u * c - v * s, f.position.z + u * s + v * c]));
      const t = f.sourceScanNode ? parseScanName(f.sourceScanNode).base : f.libraryId;
      return { t, r, y: [r3(f.position.y), r3(f.position.y + f.size.h)] as [number, number] };
    }),
  };
}
