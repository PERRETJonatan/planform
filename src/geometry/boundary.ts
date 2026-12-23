import type { Pt } from '../model/types';
import { openRing, polygonArea, simplify, union } from './polygon';

/**
 * Outline of a floor slab. RoomPlan floors are thick slabs, so a naive outline
 * of all triangles fails: keep only upward-facing triangles near the slab's top
 * (normal·up > 0.9, within `band` of the top Y), union them in X/Z and return
 * the outer ring of the largest resulting polygon.
 *
 * `pos` is a flat xyz array in world space (world matrix already baked),
 * `index` an optional triangle index array.
 */
export function slabTopOutline(pos: ArrayLike<number>, index?: ArrayLike<number> | null, band = 0.03): { poly: Pt[]; topY: number } | null {
  const triCount = index ? index.length / 3 : pos.length / 9;
  const tri = (t: number, k: number) => (index ? index[t * 3 + k] : t * 3 + k);
  const ups: { pts: Pt[]; y: number }[] = [];
  let topY = -Infinity;
  for (let t = 0; t < triCount; t++) {
    const i0 = tri(t, 0) * 3, i1 = tri(t, 1) * 3, i2 = tri(t, 2) * 3;
    const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
    const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
    const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-12) continue;
    if (ny / L <= 0.9) continue;
    const y = (ay + by + cy) / 3;
    ups.push({ pts: [[ax, az], [bx, bz], [cx, cz]], y });
    if (y > topY) topY = y;
  }
  if (!ups.length) return null;
  const top = ups.filter((u) => u.y >= topY - band).map((u) => u.pts);
  const mp = union(top);
  if (!mp.length) return null;
  let best: Pt[] | null = null, bestA = 0;
  for (const poly of mp) {
    const outer = openRing(poly[0]);
    const a = polygonArea(outer);
    if (a > bestA) { bestA = a; best = outer; }
  }
  if (!best) return null;
  return { poly: simplify(best, 0.005), topY };
}
