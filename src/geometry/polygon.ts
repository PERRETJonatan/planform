import polygonClipping from 'polygon-clipping';
import type { Pt } from '../model/types';

/** Signed shoelace area. Positive when the ring is counter-clockwise in (x, z) math axes. */
export function signedArea(poly: Pt[]): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % n];
    s += x1 * z2 - x2 * z1;
  }
  return s / 2;
}

export const polygonArea = (poly: Pt[]) => Math.abs(signedArea(poly));

export function perimeter(poly: Pt[]): number {
  let s = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % n];
    s += Math.hypot(x2 - x1, z2 - z1);
  }
  return s;
}

/** Area centroid; falls back to the vertex mean for degenerate rings. */
export function centroid(poly: Pt[]): Pt {
  const a = signedArea(poly);
  if (Math.abs(a) < 1e-9) {
    let x = 0, z = 0;
    for (const p of poly) { x += p[0]; z += p[1]; }
    return [x / Math.max(1, poly.length), z / Math.max(1, poly.length)];
  }
  let cx = 0, cz = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % n];
    const f = x1 * z2 - x2 * z1;
    cx += (x1 + x2) * f;
    cz += (z1 + z2) * f;
  }
  return [cx / (6 * a), cz / (6 * a)];
}

/** Even-odd ray casting. Points exactly on an edge may go either way. */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  const [x, z] = p;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A point that is guaranteed to lie inside the polygon (useful for labels on
 * L-shaped rooms where the centroid falls outside): the centroid when it is
 * inside, otherwise the midpoint of the widest horizontal chord through it.
 */
export function interiorPoint(poly: Pt[]): Pt {
  const c = centroid(poly);
  if (pointInPolygon(c, poly)) return c;
  const zs = poly.map((p) => p[1]).sort((a, b) => a - b);
  let best: Pt = c, bestW = -1;
  const tryZ = (z: number) => {
    const xs: number[] = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z)) xs.push(xi + ((z - zi) * (xj - xi)) / (zj - zi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const w = xs[k + 1] - xs[k];
      if (w > bestW) { bestW = w; best = [(xs[k] + xs[k + 1]) / 2, z]; }
    }
  };
  tryZ(c[1]);
  for (let i = 0; i + 1 < zs.length; i++) tryZ((zs[i] + zs[i + 1]) / 2);
  return best;
}

export function bbox(points: Pt[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

export const ensureCCW = (poly: Pt[]): Pt[] => (signedArea(poly) < 0 ? poly.slice().reverse() : poly);

/** Drops duplicate points and (near-)collinear vertices. */
export function simplify(poly: Pt[], eps = 1e-3): Pt[] {
  let pts = poly.filter((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > eps;
  });
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs(cross) / len < eps) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/**
 * Offsets a simple polygon edge by edge with mitred corners. `dist` is either one
 * distance for all edges or one per edge (edge i runs from vertex i to i+1).
 * Positive distances grow the polygon, negative shrink it.
 */
export function offsetPolygon(poly: Pt[], dist: number | number[], miterLimit = 4): Pt[] {
  const ccw = signedArea(poly) >= 0;
  const P = ccw ? poly : poly.slice().reverse();
  const n = P.length;
  let D = typeof dist === 'number' ? new Array(n).fill(dist) : dist.slice();
  if (!ccw && typeof dist !== 'number') {
    // edge i of reversed ring = original edge (n-2-i) mod n
    D = P.map((_, i) => (dist as number[])[(2 * n - 2 - i) % n]);
  }
  // offset lines
  const lines = P.map((p, i) => {
    const q = P[(i + 1) % n];
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const L = Math.hypot(dx, dz) || 1;
    const nx = dz / L, nz = -dx / L; // outward for CCW
    return { p: [p[0] + nx * D[i], p[1] + nz * D[i]] as Pt, d: [dx / L, dz / L] as Pt };
  });
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i - 1 + n) % n], l2 = lines[i];
    const x = lineIntersect(l1.p, l1.d, l2.p, l2.d);
    const v = P[i];
    const lim = miterLimit * Math.max(Math.abs(D[i]), Math.abs(D[(i - 1 + n) % n]), 1e-6);
    if (!x || Math.hypot(x[0] - v[0], x[1] - v[1]) > lim) {
      out.push(l2.p); // parallel or too sharp: bevel-ish fallback
    } else out.push(x);
  }
  return ccw ? out : out.reverse();
}

export function lineIntersect(p: Pt, d: Pt, q: Pt, e: Pt): Pt | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

/** Clips a polygon against the half-plane {p : (p - o)·n >= 0} (Sutherland–Hodgman). */
export function clipHalfPlane(poly: Pt[], o: Pt, n: Pt): Pt[] {
  const out: Pt[] = [];
  const side = (p: Pt) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) {
      const t = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export type MultiPoly = Pt[][][]; // polygons → rings → points (first ring outer)

export function union(polys: Pt[][]): MultiPoly {
  const valid = polys.filter((p) => p.length >= 3 && polygonArea(p) > 1e-9);
  if (!valid.length) return [];
  const [first, ...rest] = valid.map((p) => [p] as any);
  return polygonClipping.union(first, ...rest) as unknown as MultiPoly;
}

export function difference(a: MultiPoly, holes: Pt[][]): MultiPoly {
  const h = holes.filter((p) => p.length >= 3 && polygonArea(p) > 1e-9);
  if (!a.length || !h.length) return a;
  return polygonClipping.difference(a as any, ...h.map((p) => [p] as any)) as unknown as MultiPoly;
}

/** Area of the overlap of two simple polygons. */
export function intersectionArea(a: Pt[], b: Pt[]): number {
  if (a.length < 3 || b.length < 3) return 0;
  try {
    return multiPolyArea(polygonClipping.intersection([a] as any, [b] as any) as unknown as MultiPoly);
  } catch { return 0; }
}

export function multiPolyArea(mp: MultiPoly): number {
  let s = 0;
  for (const poly of mp) {
    poly.forEach((ring, i) => { s += (i === 0 ? 1 : -1) * polygonArea(openRing(ring)); });
  }
  return s;
}

/** polygon-clipping returns closed rings (last point = first); strip that. */
export function openRing(r: Pt[]): Pt[] {
  if (r.length > 1) {
    const a = r[0], b = r[r.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) return r.slice(0, -1);
  }
  return r;
}

/** Andrew's monotone chain. Returns a CCW hull without repeated end point. */
export function convexHull(points: Pt[]): Pt[] {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

export interface OrientedRect {
  center: Pt;
  /** Unit vector of the long axis. */
  axis: Pt;
  length: number; // along axis
  width: number; // across axis
  angle: number; // atan2(axis.z, axis.x)
  corners: Pt[];
}

/** Minimum-area enclosing rectangle via rotating calipers over the hull. */
export function minAreaRect(points: Pt[]): OrientedRect {
  const hull = convexHull(points);
  if (hull.length === 0) return { center: [0, 0], axis: [1, 0], length: 0, width: 0, angle: 0, corners: [] };
  if (hull.length < 3) {
    const a = hull[0], b = hull[hull.length - 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const axis: Pt = L > 0 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0];
    const center: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return { center, axis, length: L, width: 0, angle: Math.atan2(axis[1], axis[0]), corners: [a, b, b, a] };
  }
  let best: OrientedRect | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1e-9) continue;
    const ux = (q[0] - p[0]) / L, uz = (q[1] - p[1]) / L;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const h of hull) {
      const u = h[0] * ux + h[1] * uz;
      const v = -h[0] * uz + h[1] * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea - 1e-12) {
      bestArea = area;
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      const center: Pt = [cu * ux - cv * uz, cu * uz + cv * ux];
      let lu = maxU - minU, lv = maxV - minV;
      let axis: Pt = [ux, uz];
      if (lv > lu) { [lu, lv] = [lv, lu]; axis = [-uz, ux]; }
      const nx = -axis[1], nz = axis[0];
      const corners: Pt[] = [
        [center[0] - axis[0] * lu / 2 - nx * lv / 2, center[1] - axis[1] * lu / 2 - nz * lv / 2],
        [center[0] + axis[0] * lu / 2 - nx * lv / 2, center[1] + axis[1] * lu / 2 - nz * lv / 2],
        [center[0] + axis[0] * lu / 2 + nx * lv / 2, center[1] + axis[1] * lu / 2 + nz * lv / 2],
        [center[0] - axis[0] * lu / 2 + nx * lv / 2, center[1] - axis[1] * lu / 2 + nz * lv / 2],
      ];
      best = { center, axis, length: lu, width: lv, angle: Math.atan2(axis[1], axis[0]), corners };
    }
  }
  return best!;
}
