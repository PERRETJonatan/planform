// Pure document operations. They mutate a draft in place and are meant to run
// inside the store's `apply(label, draft => …)` (immer), which makes every one
// of them undoable.
import type { Device, Furniture, Opening, PlanDoc, Pt, SelItem, Wall, WallNode } from './types';
import { SCHEMA_VERSION } from './types';
import { dist, dot, norm, projectToSegment, sub } from '../geometry/segment';
import { roomAt } from '../geometry/rooms';

let counter = 0;
export function uid(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}${counter.toString(36)}`;
}

export function emptyDoc(name = 'Untitled plan'): PlanDoc {
  return {
    schemaVersion: SCHEMA_VERSION,
    units: 'm',
    meta: { name, createdAt: new Date().toISOString() },
    levels: [{ id: 0, name: 'Ground floor', elevation: 0 }],
    nodes: [], walls: [], openings: [], rooms: [], furniture: [], devices: [],
    deviceGroups: [], labels: [], dimensions: [],
  };
}

export const DEFAULT_WALL = { thickness: 0.12, height: 2.5 };

const nodeById = (d: PlanDoc, id: string) => d.nodes.find((n) => n.id === id);
const wallById = (d: PlanDoc, id: string) => d.walls.find((w) => w.id === id);

export function wallEnds(d: PlanDoc, w: Wall): [Pt, Pt] | null {
  const a = nodeById(d, w.a), b = nodeById(d, w.b);
  return a && b ? [[a.x, a.z], [b.x, b.z]] : null;
}

export const wallLength = (d: PlanDoc, w: Wall) => {
  const e = wallEnds(d, w);
  return e ? dist(e[0], e[1]) : 0;
};

/** Finds a node at p, or splits a wall passing through p, or creates a free node. */
export function nodeAt(d: PlanDoc, p: Pt, tol = 0.01): string {
  const hit = d.nodes.find((n) => Math.hypot(n.x - p[0], n.z - p[1]) < tol);
  if (hit) return hit.id;
  for (const w of d.walls) {
    const e = wallEnds(d, w);
    if (!e) continue;
    const pr = projectToSegment(p, e[0], e[1]);
    if (pr.dist < tol && pr.t > 0 && pr.t < 1) return splitWall(d, w.id, pr.t * dist(e[0], e[1]));
  }
  const n: WallNode = { id: uid('n'), x: p[0], z: p[1] };
  d.nodes.push(n);
  return n.id;
}

export function addWall(d: PlanDoc, p1: Pt, p2: Pt, opts: Partial<Pick<Wall, 'thickness' | 'height' | 'sourceScanNode'>> = {}): string | null {
  if (dist(p1, p2) < 0.02) return null;
  const a = nodeAt(d, p1);
  const b = nodeAt(d, p2);
  if (a === b) return null;
  if (d.walls.some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a))) return null;
  const w: Wall = { id: uid('w'), a, b, thickness: opts.thickness ?? DEFAULT_WALL.thickness, height: opts.height ?? DEFAULT_WALL.height };
  if (opts.sourceScanNode) w.sourceScanNode = opts.sourceScanNode;
  d.walls.push(w);
  return w.id;
}

/** Splits a wall at distance s from node a; openings follow to the right half. Returns the new node id. */
export function splitWall(d: PlanDoc, wallId: string, s: number): string {
  const w = wallById(d, wallId)!;
  const e = wallEnds(d, w)!;
  const L = dist(e[0], e[1]);
  const dir = norm(sub(e[1], e[0]));
  const n: WallNode = { id: uid('n'), x: e[0][0] + dir[0] * s, z: e[0][1] + dir[1] * s };
  d.nodes.push(n);
  const w2: Wall = { ...w, id: uid('w'), a: n.id, b: w.b };
  delete w2.sourceScanNode;
  w.b = n.id;
  d.walls.push(w2);
  for (const o of d.openings) {
    if (o.wallId !== w.id) continue;
    if (o.offset > s) { o.wallId = w2.id; o.offset -= s; }
  }
  void L;
  return n.id;
}

/** Merges the two walls at a degree-2 node if they are (nearly) collinear. */
export function mergeAtNode(d: PlanDoc, nodeId: string): boolean {
  const ws = d.walls.filter((w) => w.a === nodeId || w.b === nodeId);
  if (ws.length !== 2) return false;
  const [w1, w2] = ws;
  const far1 = w1.a === nodeId ? w1.b : w1.a;
  const far2 = w2.a === nodeId ? w2.b : w2.a;
  const N = nodeById(d, nodeId)!, A = nodeById(d, far1)!, B = nodeById(d, far2)!;
  const d1 = norm([N.x - A.x, N.z - A.z]), d2 = norm([B.x - N.x, B.z - N.z]);
  if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) > 0.035 || dot(d1, d2) < 0) return false;
  // new wall A → B, re-attach openings with recomputed offsets
  const merged: Wall = { ...w1, id: uid('w'), a: far1, b: far2, thickness: Math.max(w1.thickness, w2.thickness) };
  delete merged.sourceScanNode;
  const dirAB = norm([B.x - A.x, B.z - A.z]);
  for (const o of d.openings) {
    if (o.wallId !== w1.id && o.wallId !== w2.id) continue;
    const w = o.wallId === w1.id ? w1 : w2;
    const e = wallEnds(d, w)!;
    const wd = norm(sub(e[1], e[0]));
    const c: Pt = [e[0][0] + wd[0] * o.offset, e[0][1] + wd[1] * o.offset];
    const flip = dot(wd, dirAB) < 0;
    o.wallId = merged.id;
    o.offset = dot(sub(c, [A.x, A.z]), dirAB);
    if (flip) { o.hinge = o.hinge === 'start' ? 'end' : 'start'; o.swing = o.swing === 'left' ? 'right' : 'left'; }
  }
  d.walls = d.walls.filter((w) => w !== w1 && w !== w2);
  d.walls.push(merged);
  d.nodes = d.nodes.filter((n) => n.id !== nodeId);
  return true;
}

export function pruneNodes(d: PlanDoc) {
  const used = new Set<string>();
  for (const w of d.walls) { used.add(w.a); used.add(w.b); }
  d.nodes = d.nodes.filter((n) => used.has(n.id));
}

/** Keeps every opening on its wall after geometry changes. */
export function clampOpenings(d: PlanDoc) {
  for (const o of d.openings) {
    const w = wallById(d, o.wallId);
    if (!w) continue;
    const L = wallLength(d, w);
    o.width = Math.min(o.width, Math.max(0.1, L));
    o.offset = Math.max(o.width / 2, Math.min(L - o.width / 2, o.offset));
  }
}

export function moveNode(d: PlanDoc, nodeId: string, p: Pt) {
  const n = nodeById(d, nodeId);
  if (!n) return;
  // openings on walls whose `a` is this node keep their distance from the far end
  n.x = p[0]; n.z = p[1];
  clampOpenings(d);
}

/** Moves a whole wall by delta (both its nodes; connected walls follow). */
export function moveWall(d: PlanDoc, wallId: string, delta: Pt, base: PlanDoc) {
  const w = wallById(d, wallId);
  const bw = wallById(base, wallId);
  if (!w || !bw) return;
  for (const id of [w.a, w.b]) {
    const n = nodeById(d, id)!, b0 = nodeById(base, id)!;
    n.x = b0.x + delta[0]; n.z = b0.z + delta[1];
  }
  clampOpenings(d);
}

export function setWallLength(d: PlanDoc, wallId: string, L: number) {
  const w = wallById(d, wallId);
  if (!w || !(L > 0.01)) return;
  const e = wallEnds(d, w)!;
  const dir = norm(sub(e[1], e[0]));
  moveNode(d, w.b, [e[0][0] + dir[0] * L, e[0][1] + dir[1] * L]);
}

export function deleteItems(d: PlanDoc, sel: SelItem[]) {
  const ids = (k: SelItem['kind']) => new Set(sel.filter((s) => s.kind === k).map((s) => s.id));
  const nodes = ids('node');
  const walls = ids('wall');
  for (const w of d.walls) if (nodes.has(w.a) || nodes.has(w.b)) walls.add(w.id);
  d.walls = d.walls.filter((w) => !walls.has(w.id));
  const openings = ids('opening');
  d.openings = d.openings.filter((o) => !openings.has(o.id) && !walls.has(o.wallId));
  pruneNodes(d);
  const rooms = ids('room');
  d.rooms = d.rooms.filter((r) => !rooms.has(r.id));
  const furn = ids('furniture');
  d.furniture = d.furniture.filter((f) => !furn.has(f.id));
  const dev = ids('device');
  d.devices = d.devices.filter((x) => !dev.has(x.id));
  for (const x of d.devices) if (x.roomId && rooms.has(x.roomId)) delete x.roomId;
  cleanupGroups(d);
  const lab = ids('label');
  d.labels = d.labels.filter((l) => !lab.has(l.id));
  const dim = ids('dimension');
  d.dimensions = d.dimensions.filter((x) => !dim.has(x.id));
}

/** Drops groups with fewer than two members. */
export function cleanupGroups(d: PlanDoc) {
  const counts = new Map<string, number>();
  for (const x of d.devices) if (x.groupId) counts.set(x.groupId, (counts.get(x.groupId) ?? 0) + 1);
  for (const x of d.devices) if (x.groupId && (counts.get(x.groupId) ?? 0) < 2) delete x.groupId;
  d.deviceGroups = d.deviceGroups.filter((g) => (counts.get(g.id) ?? 0) >= 2);
}

/** Assigns devices to the room under them unless the room was set by hand. */
export function assignDeviceRooms(d: PlanDoc) {
  for (const x of d.devices) {
    if (x.roomLocked) continue;
    const p: Pt = x.points?.length ? [x.points[0].x, x.points[0].z] : [x.position.x, x.position.z];
    const r = roomAt(d.rooms, p);
    if (r) x.roomId = r.id;
    else delete x.roomId;
  }
}

export function duplicateItems(d: PlanDoc, sel: SelItem[], offset: Pt = [0.3, 0.3]): SelItem[] {
  const out: SelItem[] = [];
  const groupMap = new Map<string, string>();
  for (const s of sel) {
    if (s.kind === 'furniture') {
      const f = d.furniture.find((x) => x.id === s.id);
      if (!f) continue;
      const c: Furniture = structuredClone({ ...f, id: uid('f') });
      delete c.sourceScanNode;
      c.position.x += offset[0]; c.position.z += offset[1];
      d.furniture.push(c);
      out.push({ kind: 'furniture', id: c.id });
    } else if (s.kind === 'device') {
      const x = d.devices.find((y) => y.id === s.id);
      if (!x) continue;
      const c: Device = structuredClone({ ...x, id: uid('dev') });
      c.position.x += offset[0]; c.position.z += offset[1];
      if (c.points) c.points = c.points.map((p) => ({ x: p.x + offset[0], z: p.z + offset[1] }));
      if (c.groupId) {
        if (!groupMap.has(c.groupId)) {
          const g = d.deviceGroups.find((g) => g.id === c.groupId);
          const ng = { id: uid('grp'), name: `${g?.name ?? 'Group'} copy` };
          d.deviceGroups.push(ng);
          groupMap.set(c.groupId, ng.id);
        }
        c.groupId = groupMap.get(c.groupId);
      }
      d.devices.push(c);
      out.push({ kind: 'device', id: c.id });
    } else if (s.kind === 'label') {
      const l = d.labels.find((y) => y.id === s.id);
      if (!l) continue;
      const c = { ...l, id: uid('lbl'), position: { x: l.position.x + offset[0], z: l.position.z + offset[1] } };
      d.labels.push(c);
      out.push({ kind: 'label', id: c.id });
    } else if (s.kind === 'opening') {
      const o = d.openings.find((y) => y.id === s.id);
      if (!o) continue;
      const c: Opening = { ...o, id: uid('o'), offset: o.offset + o.width + 0.1 };
      delete c.sourceScanNode;
      d.openings.push(c);
      out.push({ kind: 'opening', id: c.id });
    }
  }
  clampOpenings(d);
  cleanupGroups(d);
  return out;
}

/** Every node connected to the selection (for moving). */
export function selectionNodes(d: PlanDoc, sel: SelItem[]): Set<string> {
  const s = new Set<string>();
  for (const it of sel) {
    if (it.kind === 'node') s.add(it.id);
    if (it.kind === 'wall') {
      const w = wallById(d, it.id);
      if (w) { s.add(w.a); s.add(w.b); }
    }
  }
  return s;
}

/** Translates every movable item of a selection by delta, relative to `base`. */
export function translateSelection(d: PlanDoc, base: PlanDoc, sel: SelItem[], delta: Pt) {
  const nodes = selectionNodes(base, sel);
  for (const id of nodes) {
    const n = nodeById(d, id), b = nodeById(base, id);
    if (n && b) { n.x = b.x + delta[0]; n.z = b.z + delta[1]; }
  }
  for (const it of sel) {
    if (it.kind === 'furniture') {
      const f = d.furniture.find((x) => x.id === it.id), b = base.furniture.find((x) => x.id === it.id);
      if (f && b) { f.position.x = b.position.x + delta[0]; f.position.z = b.position.z + delta[1]; }
    } else if (it.kind === 'device') {
      const f = d.devices.find((x) => x.id === it.id), b = base.devices.find((x) => x.id === it.id);
      if (f && b) {
        f.position.x = b.position.x + delta[0]; f.position.z = b.position.z + delta[1];
        if (b.points) f.points = b.points.map((p) => ({ x: p.x + delta[0], z: p.z + delta[1] }));
      }
    } else if (it.kind === 'label') {
      const f = d.labels.find((x) => x.id === it.id), b = base.labels.find((x) => x.id === it.id);
      if (f && b) { f.position.x = b.position.x + delta[0]; f.position.z = b.position.z + delta[1]; }
    } else if (it.kind === 'room') {
      const f = d.rooms.find((x) => x.id === it.id), b = base.rooms.find((x) => x.id === it.id);
      if (f && b) f.poly = b.poly.map(([x, z]) => [x + delta[0], z + delta[1]] as Pt);
    } else if (it.kind === 'dimension') {
      const f = d.dimensions.find((x) => x.id === it.id), b = base.dimensions.find((x) => x.id === it.id);
      if (f && b) { f.a = { x: b.a.x + delta[0], z: b.a.z + delta[1] }; f.b = { x: b.b.x + delta[0], z: b.b.z + delta[1] }; }
    }
  }
  if (nodes.size) clampOpenings(d);
  if (sel.some((s) => s.kind === 'device' || s.kind === 'room')) assignDeviceRooms(d);
}
