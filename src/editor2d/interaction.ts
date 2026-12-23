// Pointer interaction for the 2D editor: one small state machine per gesture.
// Edits go through the store (apply / transactions) so everything is undoable.
import { signal } from '@preact/signals';
import type { Device, DeviceKind, Opening, OpeningKind, PlanDoc, Pt, SelItem } from '../model/types';
import { DEVICE_KINDS, defaultRoomMaterial } from '../model/types';
import {
  apply, beginTx, cancelTx, commitTx, doc, previewTx, select, selection, tool, roomToolMode, deviceKind,
  furnitureToPlace, wallDefaults, prefs, layerLocked, toast, numericEntry, inTransaction, txBaseDoc,
} from '../state/store';
import { addWall, assignDeviceRooms, clampOpenings, moveNode, splitWall, translateSelection, uid, wallEnds } from '../model/ops';
import { snapPoint, snapAngle, adaptiveGrid, type SnapGuide, type SnapSegment } from '../geometry/snap';
import { dist, dot, projectToSegment, sub } from '../geometry/segment';
import { detectRooms } from '../geometry/rooms';
import { interiorPoint, pointInPolygon, polygonArea } from '../geometry/polygon';
import { offsetOnWall, wallGeo } from '../geometry/walls';
import { toWorld, viewport, viewSize, zoomAt, autoFit } from './viewport';
import { furnitureAxes, wallIndex } from './derived';
import { getItem } from '../library/catalog';

export interface Preview {
  cursor?: Pt;
  guides?: SnapGuide[];
  chain?: Pt[]; // wall / room / LED polyline in progress
  ghostOpening?: { wallId: string; offset: number; width: number; kind: OpeningKind; swing: 'left' | 'right' };
  ghostFurniture?: { libraryId: string; x: number; z: number; rot: number };
  ghostDevice?: { x: number; z: number; kind: DeviceKind };
  measure?: { a: Pt; b: Pt };
  marquee?: { a: Pt; b: Pt };
  hint?: string;
}
export const preview = signal<Preview>({});
export const keys = { space: false, alt: false, shift: false };
let ghostRot = 0;

type Gesture =
  | { t: 'pan'; sx: number; sy: number; cx: number; cz: number }
  | { t: 'pinch'; d0: number; ppm0: number; mid0: [number, number]; cx: number; cz: number }
  | { t: 'marquee'; a: Pt; additive: boolean; sx: number; sy: number; clickSel?: SelItem }
  | { t: 'move'; start: Pt; sx: number; sy: number; started: boolean; anchor: Pt }
  | { t: 'node'; id: string; started: boolean; sx: number; sy: number }
  | { t: 'wallMove'; id: string; start: Pt; sx: number; sy: number; started: boolean }
  | { t: 'opening'; id: string; mode: 'move' | 'start' | 'end'; sx: number; sy: number; started: boolean }
  | { t: 'frot'; id: string }
  | { t: 'fres'; id: string; su: number; sv: number; fixed: Pt }
  | { t: 'rv'; id: string; i: number }
  | { t: 'rl'; id: string; sx: number; sy: number; started: boolean }
  | { t: 'dim'; id: string; end: 'a' | 'b' | 'offset' };

let g: Gesture | null = null;
const pointers = new Map<number, [number, number]>();
let lastClick = { t: 0, x: 0, y: 0 };

const DRAG_PX = 4;
const isDrag = (sx: number, sy: number, e: PointerEvent) => Math.hypot(e.offsetX - sx, e.offsetY - sy) > DRAG_PX;

// ---------- snapping ----------
export function snapGrid(): number {
  if (!prefs.value.snapping) return 0;
  const m = adaptiveGrid(viewport.value.ppm, 14).minor;
  return Math.min(0.5, Math.max(0.01, m / 2));
}

function wallSegments(d: PlanDoc, excludeWalls?: Set<string>): SnapSegment[] {
  const out: SnapSegment[] = [];
  for (const w of d.walls) {
    if (excludeWalls?.has(w.id)) continue;
    const e = wallEnds(d, w);
    if (e) out.push({ a: e[0], b: e[1], id: w.id });
  }
  return out;
}

function snap(raw: Pt, opts: { from?: Pt; exclude?: Set<string>; points?: Pt[] } = {}) {
  if (keys.alt || !prefs.value.snapping) {
    return { point: [Math.round(raw[0] * 1000) / 1000, Math.round(raw[1] * 1000) / 1000] as Pt, guides: [] as SnapGuide[], kind: 'none' as const };
  }
  return snapPoint(raw, {
    segments: wallSegments(doc.value, opts.exclude),
    points: opts.points ?? [],
    from: opts.from,
    grid: snapGrid(),
    tolerance: 11 / viewport.value.ppm,
  });
}

function nearestWall(p: Pt, extraPx = 14): { id: string; s: number; side: 'left' | 'right'; dist: number } | null {
  const d = doc.value;
  const idx = wallIndex(d);
  let best: { id: string; s: number; side: 'left' | 'right'; dist: number } | null = null;
  for (const w of d.walls) {
    const gm = wallGeo(w, idx);
    if (!gm) continue;
    const pr = projectToSegment(p, gm.a, gm.b);
    const lim = w.thickness / 2 + extraPx / viewport.value.ppm;
    if (pr.dist < lim && (!best || pr.dist < best.dist)) {
      const side = dot(sub(p, gm.a), gm.left) >= 0 ? 'left' : 'right';
      best = { id: w.id, s: pr.t * gm.length, side, dist: pr.dist };
    }
  }
  return best;
}

// ---------- target parsing ----------
function targetInfo(e: PointerEvent | MouseEvent): { sel?: SelItem; group?: string; handle?: string[] } {
  const el = (e.target as Element).closest('[data-h],[data-sel]');
  if (!el) return {};
  const h = el.getAttribute('data-h');
  if (h) return { handle: h.split(':') };
  const [kind, id] = el.getAttribute('data-sel')!.split(':');
  if (kind === 'group') return { group: id };
  return { sel: { kind: kind as SelItem['kind'], id } };
}

const layerOf: Record<SelItem['kind'], Parameters<typeof layerLocked>[0]> = {
  wall: 'walls', node: 'walls', opening: 'openings', room: 'rooms', furniture: 'furniture', device: 'devices', label: 'labels', dimension: 'labels',
};

// ---------- pointer handlers ----------
export function onPointerDown(e: PointerEvent, svg: SVGSVGElement) {
  svg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
  const v = viewport.value;
  if (pointers.size === 2) {
    // two fingers: abort whatever was going on and pinch
    if (inTransaction()) cancelTx();
    const [p1, p2] = [...pointers.values()];
    g = { t: 'pinch', d0: Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), ppm0: v.ppm, mid0: [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2], cx: v.cx, cz: v.cz };
    return;
  }
  if (e.button === 1 || keys.space || (e.button === 0 && e.pointerType === 'mouse' && e.buttons === 4)) {
    g = { t: 'pan', sx: e.offsetX, sy: e.offsetY, cx: v.cx, cz: v.cz };
    e.preventDefault();
    return;
  }
  if (e.button === 2) {
    finishChain();
    return;
  }
  if (e.button !== 0) return;
  const raw = toWorld(e.offsetX, e.offsetY);
  const now = performance.now();
  const dbl = now - lastClick.t < 350 && Math.hypot(e.offsetX - lastClick.x, e.offsetY - lastClick.y) < 6;
  lastClick = { t: now, x: e.offsetX, y: e.offsetY };
  switch (tool.value) {
    case 'select': return selectDown(e, raw, dbl);
    case 'wall': return chainClick(raw, dbl, 'wall');
    case 'room': return roomToolMode.value === 'detect' ? detectRoomAt(raw) : chainClick(raw, dbl, 'room');
    case 'door': case 'window': case 'opening': return placeOpening(raw, tool.value);
    case 'furniture': return placeFurniture(raw);
    case 'device': return deviceKind.value === 'led_strip' ? chainClick(raw, dbl, 'led') : placeDevice(raw);
    case 'measure': case 'calibrate': return measureClick(raw);
    case 'text': return placeText(raw);
  }
}

export function onPointerMove(e: PointerEvent) {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
  const raw = toWorld(e.offsetX, e.offsetY);
  if (g?.t === 'pan') {
    autoFit.on = false;
    const ppm = viewport.value.ppm;
    viewport.value = { ...viewport.value, cx: g.cx - (e.offsetX - g.sx) / ppm, cz: g.cz - (e.offsetY - g.sy) / ppm };
    return;
  }
  if (g?.t === 'pinch') {
    if (pointers.size < 2) return;
    const [p1, p2] = [...pointers.values()];
    const dd = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
    const mid: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    autoFit.on = false;
    const ppm = Math.max(4, Math.min(2000, (g.ppm0 * dd) / Math.max(1, g.d0)));
    const s = viewSize.value;
    // keep the world point under the initial midpoint under the current midpoint
    const wx = (g.mid0[0] - s.w / 2) / g.ppm0 + g.cx, wz = (g.mid0[1] - s.h / 2) / g.ppm0 + g.cz;
    viewport.value = { ppm, cx: wx - (mid[0] - s.w / 2) / ppm, cz: wz - (mid[1] - s.h / 2) / ppm };
    return;
  }
  if (g) return gestureMove(e, raw);
  hoverPreview(raw);
}

export function onPointerUp(e: PointerEvent) {
  pointers.delete(e.pointerId);
  if (!g) return;
  const gg = g;
  g = null;
  if (preview.value.hint || preview.value.guides?.length) preview.value = { ...preview.value, hint: undefined, guides: undefined };
  switch (gg.t) {
    case 'pinch': case 'pan': return;
    case 'marquee': {
      const m = preview.value.marquee;
      preview.value = { ...preview.value, marquee: undefined };
      if (!m || !isDrag(gg.sx, gg.sy, e)) {
        if (gg.clickSel) select([gg.clickSel], gg.additive);
        else if (!gg.additive) select([]);
        return;
      }
      select(itemsInRect(m.a, m.b), gg.additive);
      return;
    }
    case 'move': if (gg.started) commitTx('Move'); else cancelTx(); return;
    case 'node': if (gg.started) commitTx('Move corner'); else cancelTx(); return;
    case 'wallMove': if (gg.started) commitTx('Move wall'); else cancelTx(); return;
    case 'opening': if (gg.started) commitTx(gg.mode === 'move' ? 'Move opening' : 'Resize opening'); else cancelTx(); return;
    case 'frot': commitTx('Rotate'); return;
    case 'fres': commitTx('Resize'); return;
    case 'rv': commitTx('Edit room outline'); return;
    case 'rl': if (gg.started) commitTx('Move room label'); else cancelTx(); return;
    case 'dim': commitTx('Edit dimension'); return;
  }
}

export function onPointerCancel(e: PointerEvent) {
  pointers.delete(e.pointerId);
  if (g && g.t !== 'pan' && g.t !== 'pinch' && inTransaction()) cancelTx();
  g = null;
  preview.value = { ...preview.value, marquee: undefined };
}

export function onWheel(e: WheelEvent) {
  e.preventDefault();
  const pinchOrCtrl = e.ctrlKey || e.metaKey;
  const looksLikeMouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
  if (pinchOrCtrl || looksLikeMouseWheel) {
    const k = e.deltaMode === 1 ? 0.12 : pinchOrCtrl ? 0.012 : 0.0022;
    zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * k));
  } else {
    const v = viewport.value;
    autoFit.on = false;
    viewport.value = { ...v, cx: v.cx + e.deltaX / v.ppm, cz: v.cz + e.deltaY / v.ppm };
  }
}

// ---------- select tool ----------
function selectDown(e: PointerEvent, raw: Pt, dbl: boolean) {
  const info = targetInfo(e);
  const d = doc.value;
  const sx = e.offsetX, sy = e.offsetY;
  if (info.handle) {
    const [h, id, ...rest] = info.handle;
    beginTx();
    switch (h) {
      case 'node':
        if (dbl) { cancelTx(); return; }
        select([{ kind: 'node', id }], e.shiftKey);
        g = { t: 'node', id, started: false, sx, sy };
        return;
      case 'ostart': case 'oend':
        g = { t: 'opening', id, mode: h === 'ostart' ? 'start' : 'end', sx, sy, started: true };
        return;
      case 'frot': g = { t: 'frot', id }; return;
      case 'fres': {
        const f = d.furniture.find((x) => x.id === id)!;
        const su = +rest[0], sv = +rest[1];
        const { ex, ez } = furnitureAxes(f.rotationY);
        const fixed: Pt = [
          f.position.x - ex[0] * su * f.size.w / 2 - ez[0] * sv * f.size.d / 2,
          f.position.z - ex[1] * su * f.size.w / 2 - ez[1] * sv * f.size.d / 2,
        ];
        g = { t: 'fres', id, su, sv, fixed };
        return;
      }
      case 'rv':
        if (dbl) {
          cancelTx();
          const r = d.rooms.find((x) => x.id === id);
          if (r && r.poly.length > 3) apply('Remove room point', (dd) => { dd.rooms.find((x) => x.id === id)!.poly.splice(+rest[0], 1); });
          return;
        }
        g = { t: 'rv', id, i: +rest[0] };
        return;
      case 'rl':
        select([{ kind: 'room', id }], false);
        g = { t: 'rl', id, sx, sy, started: false };
        return;
      case 'dim': g = { t: 'dim', id, end: rest[0] as 'a' | 'b' | 'offset' }; return;
    }
    cancelTx();
    return;
  }
  if (info.group) {
    const members = d.devices.filter((x) => x.groupId === info.group).map((x) => ({ kind: 'device' as const, id: x.id }));
    if (!members.every((m) => selection.value.some((s) => s.kind === 'device' && s.id === m.id))) select(members, e.shiftKey);
    if (layerLocked('devices')) return;
    g = { t: 'move', start: raw, sx, sy, started: false, anchor: raw };
    return;
  }
  const sel = info.sel;
  if (sel && !layerLocked(layerOf[sel.kind])) {
    if (sel.kind === 'room') {
      if (dbl) return addRoomVertex(sel.id, raw);
      g = { t: 'marquee', a: raw, additive: e.shiftKey, sx, sy, clickSel: sel };
      return;
    }
    if (sel.kind === 'wall' && dbl) {
      // double-click a wall: split it there
      const w = d.walls.find((x) => x.id === sel.id)!;
      const gm = wallGeo(w, wallIndex(d));
      if (gm) {
        const s = Math.max(0.05, Math.min(gm.length - 0.05, dot(sub(raw, gm.a), gm.dir)));
        const nid = apply('Split wall', (dd) => splitWall(dd, w.id, s));
        select([{ kind: 'node', id: nid }]);
        toast('Wall split — drag the new corner', 'info', 2000);
      }
      return;
    }
    const already = selection.value.some((s) => s.kind === sel.kind && s.id === sel.id);
    if (!already) select([sel], e.shiftKey);
    else if (e.shiftKey) { select([sel], true); return; }
    const cur = selection.value;
    if (cur.length === 1 && sel.kind === 'wall') { g = { t: 'wallMove', id: sel.id, start: raw, sx, sy, started: false }; return; }
    if (cur.length === 1 && sel.kind === 'opening') { g = { t: 'opening', id: sel.id, mode: 'move', sx, sy, started: false }; return; }
    g = { t: 'move', start: raw, sx, sy, started: false, anchor: anchorOf(sel, d) ?? raw };
    return;
  }
  g = { t: 'marquee', a: raw, additive: e.shiftKey, sx, sy };
}

function anchorOf(s: SelItem, d: PlanDoc): Pt | null {
  switch (s.kind) {
    case 'furniture': { const f = d.furniture.find((x) => x.id === s.id); return f ? [f.position.x, f.position.z] : null; }
    case 'device': { const f = d.devices.find((x) => x.id === s.id); return f ? [f.position.x, f.position.z] : null; }
    case 'label': { const f = d.labels.find((x) => x.id === s.id); return f ? [f.position.x, f.position.z] : null; }
    case 'node': { const n = d.nodes.find((x) => x.id === s.id); return n ? [n.x, n.z] : null; }
    default: return null;
  }
}

function gestureMove(e: PointerEvent, raw: Pt) {
  if (!g) return;
  switch (g.t) {
    case 'marquee':
      if (isDrag(g.sx, g.sy, e)) preview.value = { ...preview.value, marquee: { a: g.a, b: raw } };
      return;
    case 'move': {
      if (!g.started) { if (!isDrag(g.sx, g.sy, e)) return; g.started = true; beginTx(); }
      const sel = selection.value.filter((s) => !layerLocked(layerOf[s.kind]));
      const base = txBaseDoc();
      const exclude = new Set(sel.filter((s) => s.kind === 'wall').map((s) => s.id));
      for (const s of sel) if (s.kind === 'node') for (const w of base.walls) if (w.a === s.id || w.b === s.id) exclude.add(w.id);
      const target: Pt = [g.anchor[0] + raw[0] - g.start[0], g.anchor[1] + raw[1] - g.start[1]];
      const onlyFurn = sel.every((s) => s.kind === 'furniture' || s.kind === 'device' || s.kind === 'label');
      const sn = onlyFurn ? gridOnly(target) : snap(target, { exclude });
      const delta: Pt = [sn.point[0] - g.anchor[0], sn.point[1] - g.anchor[1]];
      previewTx((dd, b) => translateSelection(dd, b, sel, delta));
      preview.value = { ...preview.value, guides: sn.guides };
      return;
    }
    case 'node': {
      if (!g.started) { if (!isDrag(g.sx, g.sy, e)) return; g.started = true; }
      const base = txBaseDoc();
      const id = g.id;
      const exclude = new Set(base.walls.filter((w) => w.a === id || w.b === id).map((w) => w.id));
      // angle snapping relative to the far end of a connected wall
      const w0 = base.walls.find((w) => w.a === id || w.b === id);
      const far = w0 ? base.nodes.find((n) => n.id === (w0.a === id ? w0.b : w0.a)) : undefined;
      const sn = snap(raw, { exclude, from: far ? [far.x, far.z] : undefined });
      previewTx((dd) => moveNode(dd, id, sn.point));
      preview.value = { ...preview.value, guides: sn.guides };
      return;
    }
    case 'wallMove': {
      if (!g.started) { if (!isDrag(g.sx, g.sy, e)) return; g.started = true; beginTx(); }
      const base = txBaseDoc();
      const w = base.walls.find((x) => x.id === (g as any).id);
      if (!w) return;
      const gm = wallGeo(w, wallIndex(base));
      if (!gm) return;
      let along = dot(sub(raw, g.start), gm.left);
      const grid = keys.alt ? 0 : snapGrid();
      if (grid) along = Math.round(along / grid) * grid;
      const delta: Pt = [gm.left[0] * along, gm.left[1] * along];
      const id = w.id;
      previewTx((dd) => {
        for (const nid of [w.a, w.b]) {
          const n = dd.nodes.find((x) => x.id === nid)!, b0 = base.nodes.find((x) => x.id === nid)!;
          n.x = b0.x + delta[0]; n.z = b0.z + delta[1];
        }
        clampOpenings(dd);
        void id;
      });
      preview.value = { ...preview.value, guides: [], hint: `Offset ${along >= 0 ? '+' : ''}${along.toFixed(2)} m` };
      return;
    }
    case 'opening': {
      if (!g.started) { if (!isDrag(g.sx, g.sy, e)) return; g.started = true; beginTx(); }
      const base = txBaseDoc();
      const o = base.openings.find((x) => x.id === (g as any).id);
      if (!o) return;
      const w = base.walls.find((x) => x.id === o.wallId)!;
      const gm = wallGeo(w, wallIndex(base));
      if (!gm) return;
      const grid = keys.alt ? 0.001 : Math.max(0.01, snapGrid());
      const s = Math.round(dot(sub(raw, gm.a), gm.dir) / grid) * grid;
      const mode = g.mode;
      previewTx((dd) => {
        const oo = dd.openings.find((x) => x.id === o.id)!;
        if (mode === 'move') oo.offset = offsetOnWall([gm.a[0] + gm.dir[0] * s, gm.a[1] + gm.dir[1] * s], gm, o.width);
        else {
          let s0 = o.offset - o.width / 2, s1 = o.offset + o.width / 2;
          if (mode === 'start') s0 = Math.max(0, Math.min(s1 - 0.3, s));
          else s1 = Math.min(gm.length, Math.max(s0 + 0.3, s));
          oo.width = s1 - s0; oo.offset = (s0 + s1) / 2;
        }
      });
      const cur = doc.value.openings.find((x) => x.id === o.id)!;
      preview.value = { ...preview.value, hint: `${cur.width.toFixed(2)} m wide · ${(cur.offset - cur.width / 2).toFixed(2)} m from corner` };
      return;
    }
    case 'frot': {
      const base = txBaseDoc();
      const f = base.furniture.find((x) => x.id === (g as any).id);
      if (!f) return;
      const a = Math.atan2(raw[1] - f.position.z, raw[0] - f.position.x);
      let th = Math.atan2(-Math.cos(a), -Math.sin(a));
      if (!keys.alt) th = snapAngle(th, 15);
      previewTx((dd) => { dd.furniture.find((x) => x.id === f.id)!.rotationY = th; });
      preview.value = { ...preview.value, hint: `${Math.round(((((-th * 180) / Math.PI) % 360) + 360) % 360)}°` };
      return;
    }
    case 'fres': {
      const base = txBaseDoc();
      const f = base.furniture.find((x) => x.id === (g as any).id);
      if (!f) return;
      const it = getItem(f.libraryId);
      const { ex, ez } = furnitureAxes(f.rotationY);
      const gg = g;
      const rel = sub(keys.alt ? raw : gridOnly(raw).point, gg.fixed);
      const grid = 0.01;
      let w = Math.round((gg.su * dot(rel, ex)) / grid) * grid;
      let dd0 = Math.round((gg.sv * dot(rel, ez)) / grid) * grid;
      w = Math.max(Math.max(0.05, it.min.w * 0.5), Math.min(it.max.w * 1.5, w));
      dd0 = Math.max(Math.max(0.02, it.min.d * 0.5), Math.min(it.max.d * 1.5, dd0));
      const cx = gg.fixed[0] + ex[0] * gg.su * w / 2 + ez[0] * gg.sv * dd0 / 2;
      const cz = gg.fixed[1] + ex[1] * gg.su * w / 2 + ez[1] * gg.sv * dd0 / 2;
      previewTx((d2) => {
        const ff = d2.furniture.find((x) => x.id === f.id)!;
        ff.size.w = w; ff.size.d = dd0; ff.position.x = cx; ff.position.z = cz;
      });
      preview.value = { ...preview.value, hint: `${w.toFixed(2)} × ${dd0.toFixed(2)} m` };
      return;
    }
    case 'rv': {
      const base = txBaseDoc();
      const r = base.rooms.find((x) => x.id === (g as any).id);
      if (!r) return;
      const i = g.i;
      const others = r.poly.filter((_, k) => k !== i);
      const sn = snap(raw, { points: [...others, ...base.rooms.filter((x) => x.id !== r.id).flatMap((x) => x.poly)] });
      previewTx((dd) => { dd.rooms.find((x) => x.id === r.id)!.poly[i] = sn.point; });
      preview.value = { ...preview.value, guides: sn.guides };
      return;
    }
    case 'rl': {
      if (!g.started) { if (!isDrag(g.sx, g.sy, e)) return; g.started = true; }
      const base = txBaseDoc();
      const r = base.rooms.find((x) => x.id === (g as any).id);
      if (!r) return;
      const ip = interiorPoint(r.poly);
      previewTx((dd) => { dd.rooms.find((x) => x.id === r.id)!.labelOffset = { x: raw[0] - ip[0], z: raw[1] - ip[1] }; });
      return;
    }
    case 'dim': {
      const id = g.id, end = g.end;
      const base = txBaseDoc();
      const dm = base.dimensions.find((x) => x.id === id);
      if (!dm) return;
      if (end === 'offset') {
        const dir = sub([dm.b.x, dm.b.z], [dm.a.x, dm.a.z]);
        const L = Math.hypot(dir[0], dir[1]) || 1;
        const n: Pt = [-dir[1] / L, dir[0] / L];
        const off = dot(sub(raw, [dm.a.x, dm.a.z]), n);
        previewTx((dd) => { dd.dimensions.find((x) => x.id === id)!.offset = off; });
      } else {
        const sn = snap(raw);
        previewTx((dd) => { dd.dimensions.find((x) => x.id === id)![end] = { x: sn.point[0], z: sn.point[1] }; });
        preview.value = { ...preview.value, guides: sn.guides };
      }
      return;
    }
  }
}

function gridOnly(p: Pt) {
  const grid = keys.alt ? 0 : snapGrid();
  return { point: (grid ? [Math.round(p[0] / grid) * grid, Math.round(p[1] / grid) * grid] : p) as Pt, guides: [] as SnapGuide[] };
}

function addRoomVertex(roomId: string, p: Pt) {
  const r = doc.value.rooms.find((x) => x.id === roomId);
  if (!r) return;
  // insert on the nearest edge
  let best = -1, bd = Infinity;
  r.poly.forEach((a, i) => {
    const b = r.poly[(i + 1) % r.poly.length];
    const pr = projectToSegment(p, a, b);
    if (pr.dist < bd) { bd = pr.dist; best = i; }
  });
  if (bd > 0.4) return;
  apply('Add room point', (d) => { d.rooms.find((x) => x.id === roomId)!.poly.splice(best + 1, 0, p); });
  select([{ kind: 'room', id: roomId }]);
}

export function itemsInRect(a: Pt, b: Pt): SelItem[] {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
  const inside = (p: Pt) => p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1;
  const d = doc.value;
  const out: SelItem[] = [];
  const L = (k: Parameters<typeof layerLocked>[0]) => !layerLocked(k);
  if (L('walls')) for (const w of d.walls) { const e = wallEnds(d, w); if (e && inside(e[0]) && inside(e[1])) out.push({ kind: 'wall', id: w.id }); }
  if (L('openings')) {
    const idx = wallIndex(d);
    for (const o of d.openings) {
      const w = idx.walls.get(o.wallId);
      const gm = w && wallGeo(w, idx);
      if (gm && inside([gm.a[0] + gm.dir[0] * o.offset, gm.a[1] + gm.dir[1] * o.offset])) out.push({ kind: 'opening', id: o.id });
    }
  }
  if (L('rooms')) for (const r of d.rooms) if (r.poly.every(inside)) out.push({ kind: 'room', id: r.id });
  if (L('furniture')) for (const f of d.furniture) if (inside([f.position.x, f.position.z])) out.push({ kind: 'furniture', id: f.id });
  if (L('devices')) for (const x of d.devices) if (inside([x.position.x, x.position.z])) out.push({ kind: 'device', id: x.id });
  if (L('labels')) {
    for (const l of d.labels) if (inside([l.position.x, l.position.z])) out.push({ kind: 'label', id: l.id });
    for (const m of d.dimensions) if (inside([m.a.x, m.a.z]) && inside([m.b.x, m.b.z])) out.push({ kind: 'dimension', id: m.id });
  }
  return out;
}

// ---------- drawing tools ----------
function chainClick(raw: Pt, dbl: boolean, kind: 'wall' | 'room' | 'led') {
  const chain = preview.value.chain ?? [];
  const last = chain[chain.length - 1];
  const sn = kind === 'room'
    ? snap(raw, { from: last, points: [...chain, ...doc.value.rooms.flatMap((r) => r.poly)] })
    : snap(raw, { from: last });
  const p = sn.point;
  if (dbl) { finishChain(); return; }
  if (kind === 'wall' && layerLocked('walls')) { toast('The walls layer is locked', 'error'); return; }
  if (!last) { preview.value = { ...preview.value, chain: [p], cursor: p }; return; }
  if (dist(p, last) < 0.02) return;
  const closing = chain.length >= 2 && dist(p, chain[0]) < 1e-6;
  if (kind === 'wall') {
    const wd = wallDefaults.value;
    apply('Draw wall', (d) => addWall(d, last, p, wd));
  }
  if (closing) { finishChain(kind === 'wall' ? undefined : chain); return; }
  preview.value = { ...preview.value, chain: [...chain, p] };
}

/** Ends the polyline in progress (wall, room or LED strip). */
export function finishChain(explicit?: Pt[]) {
  const chain = explicit ?? preview.value.chain ?? [];
  preview.value = { ...preview.value, chain: undefined, measure: undefined };
  if (tool.value === 'room' && chain.length >= 3 && polygonArea(chain) > 0.05) {
    const n = doc.value.rooms.length + 1;
    const id = uid('r');
    apply('Add room', (d) => {
      d.rooms.push({ id, name: `Room ${n}`, type: 'other', poly: chain, floorMaterial: defaultRoomMaterial('other') });
      assignDeviceRooms(d);
    });
    select([{ kind: 'room', id }]);
  }
  if (tool.value === 'device' && deviceKind.value === 'led_strip' && chain.length >= 2) {
    const id = uid('dev');
    const n = doc.value.devices.filter((x) => x.kind === 'led_strip').length + 1;
    apply('Add LED strip', (d) => {
      d.devices.push({ id, kind: 'led_strip', name: `LED strip ${n}`, position: { x: chain[0][0], y: 0.1, z: chain[0][1] }, points: chain.map(([x, z]) => ({ x, z })), color: '#ffe2b0', intensity: 0.8, on: true });
      assignDeviceRooms(d);
    });
    select([{ kind: 'device', id }]);
  }
}

/** Typed length while drawing: extends the current segment in the cursor's direction. */
export function chainTypedLength(L: number): boolean {
  const chain = preview.value.chain;
  const cur = preview.value.cursor;
  if (!chain?.length || !cur) return false;
  const last = chain[chain.length - 1];
  const dir = sub(cur, last);
  const len = Math.hypot(dir[0], dir[1]);
  if (len < 1e-6) return false;
  const p: Pt = [last[0] + (dir[0] / len) * L, last[1] + (dir[1] / len) * L];
  if (tool.value === 'wall') { const wd = wallDefaults.value; apply('Draw wall', (d) => addWall(d, last, p, wd)); }
  preview.value = { ...preview.value, chain: [...chain, p] };
  return true;
}

function detectRoomAt(raw: Pt) {
  const d = doc.value;
  const existing = d.rooms.find((r) => pointInPolygon(raw, r.poly));
  if (existing) { select([{ kind: 'room', id: existing.id }]); toast(`Already a room here: ${existing.name}`); return; }
  const face = detectRooms(d).find((f) => pointInPolygon(raw, f.interior));
  if (!face) { toast('No closed walls around this point. Draw the room as a polygon instead.', 'error'); return; }
  const id = uid('r');
  const n = d.rooms.length + 1;
  apply('Detect room', (dd) => { dd.rooms.push({ id, name: `Room ${n}`, type: 'other', poly: face.interior, floorMaterial: 'oak' }); assignDeviceRooms(dd); });
  select([{ kind: 'room', id }]);
}

const OPENING_DEFAULTS: Record<'door' | 'window' | 'opening', Pick<Opening, 'width' | 'bottom' | 'top' | 'kind'>> = {
  door: { kind: 'door', width: 0.8, bottom: 0, top: 2.05 },
  window: { kind: 'window', width: 1.2, bottom: 0.9, top: 2.2 },
  opening: { kind: 'opening', width: 1.0, bottom: 0, top: 2.1 },
};

function placeOpening(raw: Pt, kind: 'door' | 'window' | 'opening') {
  if (layerLocked('openings')) { toast('The doors & windows layer is locked', 'error'); return; }
  const hit = nearestWall(raw);
  if (!hit) { toast('Click on a wall to place it', 'info', 1800); return; }
  const def = OPENING_DEFAULTS[kind];
  const d = doc.value;
  const w = d.walls.find((x) => x.id === hit.id)!;
  const gm = wallGeo(w, wallIndex(d))!;
  const width = Math.min(def.width, gm.length - 0.1);
  if (width < 0.3) { toast('This wall is too short', 'error'); return; }
  const grid = keys.alt ? 0.001 : Math.max(0.01, snapGrid());
  const s = Math.round(hit.s / grid) * grid;
  const offset = offsetOnWall([gm.a[0] + gm.dir[0] * s, gm.a[1] + gm.dir[1] * s], gm, width);
  const top = Math.min(def.top, w.height - 0.05);
  const id = uid('o');
  apply(`Add ${kind}`, (dd) => {
    dd.openings.push({ id, wallId: w.id, kind: def.kind, offset, width, bottom: def.bottom, top, hinge: 'start', swing: hit.side });
  });
  select([{ kind: 'opening', id }]);
}

function placeFurniture(raw: Pt) {
  if (layerLocked('furniture')) { toast('The furniture layer is locked', 'error'); return; }
  const it = getItem(furnitureToPlace.value);
  const p = gridOnly(raw).point;
  const id = uid('f');
  apply(`Add ${it.name}`, (d) => {
    d.furniture.push({ id, libraryId: it.id, position: { x: p[0], y: it.elevation ?? 0, z: p[1] }, rotationY: ghostRot, size: { ...it.size } });
  });
  select([{ kind: 'furniture', id }]);
  tool.value = 'select';
  preview.value = {};
}

export function placeFurnitureAt(libraryId: string, p: Pt) {
  const it = getItem(libraryId);
  const id = uid('f');
  apply(`Add ${it.name}`, (d) => {
    d.furniture.push({ id, libraryId: it.id, position: { x: p[0], y: it.elevation ?? 0, z: p[1] }, rotationY: 0, size: { ...it.size } });
  });
  select([{ kind: 'furniture', id }]);
}

export const DEVICE_HEIGHT: Record<DeviceKind, number> = {
  ceiling_light: 2.45, lamp: 1.5, led_strip: 0.1, sensor: 2.2, camera: 2.3, speaker: 0.8, lock: 1.0, switch: 1.1, plug: 0.3, custom: 1.0,
};

function placeDevice(raw: Pt) {
  if (layerLocked('devices')) { toast('The devices layer is locked', 'error'); return; }
  const kind = deviceKind.value;
  const p = gridOnly(raw).point;
  const label = DEVICE_KINDS.find((k) => k.id === kind)!.label;
  const n = doc.value.devices.filter((x) => x.kind === kind).length + 1;
  const id = uid('dev');
  const light = kind === 'ceiling_light' || kind === 'lamp';
  apply(`Add ${label.toLowerCase()}`, (d) => {
    const dev: Device = { id, kind, name: `${label} ${n}`, position: { x: p[0], y: DEVICE_HEIGHT[kind], z: p[1] } };
    if (light) { dev.color = '#ffd29a'; dev.intensity = 1; dev.on = true; }
    d.devices.push(dev);
    assignDeviceRooms(d);
  });
  select([{ kind: 'device', id }]);
}

function placeText(raw: Pt) {
  const id = uid('lbl');
  apply('Add label', (d) => { d.labels.push({ id, text: 'Label', position: { x: raw[0], z: raw[1] }, size: 0.2 }); });
  select([{ kind: 'label', id }]);
  tool.value = 'select';
  setTimeout(() => (document.querySelector('#insp-label-text') as HTMLInputElement | null)?.select(), 30);
}

function measureClick(raw: Pt) {
  const m = preview.value.measure;
  const p = snap(raw, { from: m?.a }).point;
  if (!m) { preview.value = { ...preview.value, measure: { a: p, b: p } }; return; }
  const a = m.a;
  preview.value = { ...preview.value, measure: undefined };
  if (dist(a, p) < 0.02) return;
  if (tool.value === 'calibrate') {
    const measured = dist(a, p);
    numericEntry.value = { label: `This line measures ${measured.toFixed(3)} m in the image. Real length:`, value: '', mode: 'calibrate' };
    pendingCalibration = measured;
    return;
  }
  const id = uid('dim');
  apply('Add dimension', (d) => { d.dimensions.push({ id, a: { x: a[0], z: a[1] }, b: { x: p[0], z: p[1] }, offset: 0 }); });
  select([{ kind: 'dimension', id }]);
}

let pendingCalibration = 0;
export function applyCalibration(realLength: number): boolean {
  if (!pendingCalibration || !(realLength > 0)) return false;
  const k = realLength / pendingCalibration;
  pendingCalibration = 0;
  apply('Calibrate underlay', (d) => {
    if (!d.underlay) return;
    d.underlay.metersPerPixel *= k;
    d.underlay.x *= k; d.underlay.z *= k;
  });
  tool.value = 'select';
  toast(`Underlay scaled ×${k.toFixed(3)}`, 'success');
  return true;
}
export const calibrationPending = () => pendingCalibration > 0;

// ---------- hover previews ----------
function hoverPreview(raw: Pt) {
  const t = tool.value;
  const chain = preview.value.chain;
  const base: Preview = { chain, measure: preview.value.measure };
  if (t === 'select') { if (preview.value.cursor || preview.value.guides?.length || preview.value.hint) preview.value = {}; return; }
  if (t === 'wall' || t === 'room' || (t === 'device' && deviceKind.value === 'led_strip')) {
    const last = chain?.[chain.length - 1];
    const sn = t === 'room' ? snap(raw, { from: last, points: [...(chain ?? []), ...doc.value.rooms.flatMap((r) => r.poly)] }) : snap(raw, { from: last });
    preview.value = { ...base, cursor: sn.point, guides: sn.guides };
    return;
  }
  if (t === 'door' || t === 'window' || t === 'opening') {
    const hit = nearestWall(raw);
    if (!hit) { preview.value = { ...base, cursor: raw, hint: 'Hover a wall' }; return; }
    const d = doc.value;
    const w = d.walls.find((x) => x.id === hit.id)!;
    const gm = wallGeo(w, wallIndex(d))!;
    const def = OPENING_DEFAULTS[t];
    const width = Math.min(def.width, gm.length - 0.1);
    const grid = keys.alt ? 0.001 : Math.max(0.01, snapGrid());
    const s = Math.round(hit.s / grid) * grid;
    const offset = offsetOnWall([gm.a[0] + gm.dir[0] * s, gm.a[1] + gm.dir[1] * s], gm, width);
    preview.value = { ...base, cursor: raw, ghostOpening: { wallId: w.id, offset, width, kind: def.kind, swing: hit.side }, hint: `${(offset - width / 2).toFixed(2)} m · ${(gm.length - offset - width / 2).toFixed(2)} m` };
    return;
  }
  if (t === 'furniture') {
    const p = gridOnly(raw).point;
    preview.value = { ...base, cursor: p, ghostFurniture: { libraryId: furnitureToPlace.value, x: p[0], z: p[1], rot: ghostRot }, hint: 'Click to place · Q/E rotate' };
    return;
  }
  if (t === 'device') {
    const p = gridOnly(raw).point;
    preview.value = { ...base, cursor: p, ghostDevice: { x: p[0], z: p[1], kind: deviceKind.value } };
    return;
  }
  if (t === 'measure' || t === 'calibrate') {
    const m = preview.value.measure;
    const sn = snap(raw, { from: m?.a });
    preview.value = { ...base, cursor: sn.point, guides: sn.guides, measure: m ? { a: m.a, b: sn.point } : undefined };
    return;
  }
  preview.value = { ...base, cursor: raw };
}

export function rotateGhost(step: number) {
  ghostRot += step;
  const gf = preview.value.ghostFurniture;
  if (gf) preview.value = { ...preview.value, ghostFurniture: { ...gf, rot: ghostRot } };
}

export function cancelGesture() {
  if (inTransaction()) cancelTx();
  g = null;
  preview.value = {};
}
export const gestureActive = () => g !== null;
