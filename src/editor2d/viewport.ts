import { signal } from '@preact/signals';
import type { PlanDoc, Pt } from '../model/types';
import { bbox } from '../geometry/polygon';

export interface Viewport { cx: number; cz: number; ppm: number }
export const viewport = signal<Viewport>({ cx: 5, cz: 4, ppm: 60 });
export const viewSize = signal({ w: 800, h: 600 });
/** True until the user pans or zooms after the last fit: resizes then re-fit. */
export const autoFit = { on: true };

export const toWorld = (sx: number, sy: number, v = viewport.value, s = viewSize.value): Pt =>
  [(sx - s.w / 2) / v.ppm + v.cx, (sy - s.h / 2) / v.ppm + v.cz];
export const toScreen = (p: Pt, v = viewport.value, s = viewSize.value): Pt =>
  [(p[0] - v.cx) * v.ppm + s.w / 2, (p[1] - v.cz) * v.ppm + s.h / 2];

export function zoomAt(sx: number, sy: number, factor: number) {
  const v = viewport.value;
  autoFit.on = false;
  const ppm = Math.max(4, Math.min(2000, v.ppm * factor));
  const [wx, wz] = toWorld(sx, sy);
  const s = viewSize.value;
  viewport.value = { ppm, cx: wx - (sx - s.w / 2) / ppm, cz: wz - (sy - s.h / 2) / ppm };
}

export function docBounds(d: PlanDoc) {
  const pts: Pt[] = [...d.nodes.map((n) => [n.x, n.z] as Pt), ...d.rooms.flatMap((r) => r.poly)];
  for (const f of d.furniture) pts.push([f.position.x, f.position.z]);
  if (d.underlay) pts.push([d.underlay.x, d.underlay.z], [d.underlay.x + d.underlay.widthPx * d.underlay.metersPerPixel, d.underlay.z + d.underlay.heightPx * d.underlay.metersPerPixel]);
  if (!pts.length) return null;
  return bbox(pts);
}

export function fitToDoc(d: PlanDoc, margin = 48) {
  autoFit.on = true;
  const b = docBounds(d);
  const s = viewSize.value;
  if (!b) { viewport.value = { cx: 4, cz: 3, ppm: 60 }; return; }
  const w = Math.max(1, b.maxX - b.minX), h = Math.max(1, b.maxZ - b.minZ);
  const ppm = Math.min((s.w - margin * 2) / w, (s.h - margin * 2) / h);
  viewport.value = { cx: (b.minX + b.maxX) / 2, cz: (b.minZ + b.maxZ) / 2, ppm: Math.max(4, Math.min(400, ppm)) };
}
