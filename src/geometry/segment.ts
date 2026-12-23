import type { Pt } from '../model/types';

export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
export const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
export const scale = (a: Pt, s: number): Pt => [a[0] * s, a[1] * s];
export const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
export const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export function norm(a: Pt): Pt {
  const L = Math.hypot(a[0], a[1]);
  return L > 1e-12 ? [a[0] / L, a[1] / L] : [1, 0];
}
export const perp = (a: Pt): Pt => [-a[1], a[0]];

/** Projection of p onto segment ab: parameter t (clamped), the point and the distance. */
export function projectToSegment(p: Pt, a: Pt, b: Pt, clamp = true): { t: number; point: Pt; dist: number } {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  let t = L2 > 1e-12 ? dot(sub(p, a), ab) / L2 : 0;
  if (clamp) t = Math.max(0, Math.min(1, t));
  const point = lerp(a, b, t);
  return { t, point, dist: dist(p, point) };
}

/** Proper intersection of segments p1p2 and p3p4 (endpoints included). */
export function segmentIntersection(p1: Pt, p2: Pt, p3: Pt, p4: Pt): { point: Pt; t: number; u: number } | null {
  const d1 = sub(p2, p1), d2 = sub(p4, p3);
  const den = cross(d1, d2);
  if (Math.abs(den) < 1e-12) return null;
  const w = sub(p3, p1);
  const t = cross(w, d2) / den;
  const u = cross(w, d1) / den;
  const eps = 1e-9;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return { point: lerp(p1, p2, t), t, u };
}

/** Intersection of two infinite lines given by points and directions. */
export function lineLineIntersection(p: Pt, d: Pt, q: Pt, e: Pt): { point: Pt; t: number; u: number } | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(q, p);
  const t = cross(w, e) / den;
  const u = cross(w, d) / den;
  return { point: add(p, scale(d, t)), t, u };
}

/** Smallest angle between two directions, 0..π/2 (ignores orientation). */
export function axisAngle(d1: Pt, d2: Pt): number {
  const c = Math.abs(dot(norm(d1), norm(d2)));
  return Math.acos(Math.min(1, c));
}

export const round = (v: number, step: number) => Math.round(v / step) * step;
