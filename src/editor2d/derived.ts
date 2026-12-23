// Memoised values derived from the document. Because the document is
// immutable, identity checks on its arrays are enough to know what changed.
import type { Furniture, PlanDoc, Pt } from '../model/types';
import { indexDoc, wallFootprint, type WallIndex } from '../geometry/walls';
import { areaSummary, type AreaSummary } from '../geometry/rooms';
import type { MultiPoly } from '../geometry/polygon';
import { getItem, customPlan, type PlanShape } from '../library/catalog';

function memo<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  let last: A | null = null, val: R;
  return (...a: A) => {
    if (last && a.length === last.length && a.every((x, i) => x === last![i])) return val;
    last = a;
    val = fn(...a);
    return val;
  };
}

const _idx = memo((nodes: PlanDoc['nodes'], walls: PlanDoc['walls'], openings: PlanDoc['openings']) => indexDoc({ nodes, walls, openings }));
export const wallIndex = (d: PlanDoc): WallIndex => _idx(d.nodes, d.walls, d.openings);

const _fp = memo((nodes: PlanDoc['nodes'], walls: PlanDoc['walls'], openings: PlanDoc['openings']) => wallFootprint({ nodes, walls, openings }, _idx(nodes, walls, openings)));
export const footprint = (d: PlanDoc): MultiPoly => _fp(d.nodes, d.walls, d.openings);

const _area = memo((nodes: PlanDoc['nodes'], walls: PlanDoc['walls'], rooms: PlanDoc['rooms']) => areaSummary({ nodes, walls, openings: [], rooms }));
export const areas = (d: PlanDoc): AreaSummary => _area(d.nodes, d.walls, d.rooms);

const symCache = new Map<string, PlanShape[]>();
export function furnitureSymbol(f: Pick<Furniture, 'libraryId' | 'size'>): PlanShape[] {
  const key = `${f.libraryId}|${f.size.w.toFixed(3)}|${f.size.d.toFixed(3)}`;
  let s = symCache.get(key);
  if (!s) {
    const it = getItem(f.libraryId);
    try { s = it.custom ? customPlan(f.size) : it.plan(f.size); } catch { s = customPlan(f.size); }
    if (symCache.size > 2000) symCache.clear();
    symCache.set(key, s);
  }
  return s;
}

export const mpPath = (mp: MultiPoly) =>
  mp.map((poly) => poly.map((ring) => 'M' + ring.map((p) => `${p[0].toFixed(4)} ${p[1].toFixed(4)}`).join('L') + 'Z').join('')).join('');

export const polyPath = (p: Pt[]) => (p.length ? 'M' + p.map((q) => `${q[0].toFixed(4)} ${q[1].toFixed(4)}`).join('L') + 'Z' : '');

/** World corners of a furniture footprint. */
export function furnitureCorners(f: Pick<Furniture, 'position' | 'rotationY' | 'size'>, pad = 0): Pt[] {
  const c = Math.cos(f.rotationY), s = Math.sin(f.rotationY);
  const hw = f.size.w / 2 + pad, hd = f.size.d / 2 + pad;
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Pt[]).map(([u, v]) => [f.position.x + u * c + v * s, f.position.z - u * s + v * c] as Pt);
}

/** Local furniture axes in world (x right, z down): ex = local +x, ez = local +z (front). */
export const furnitureAxes = (rot: number): { ex: Pt; ez: Pt } => ({ ex: [Math.cos(rot), -Math.sin(rot)], ez: [Math.sin(rot), Math.cos(rot)] });

export const fmtLen = (m: number) => (Math.abs(m) < 10 ? m.toFixed(2) : m.toFixed(1)) + ' m';
export const fmtArea = (m2: number) => `${m2.toFixed(1)} m²`;
