// Builders that turn document entities into three.js objects. Shared by the
// live 3D view and the GLB exporter. Walls are rebuilt from the plan, never
// from the scan mesh.
import * as THREE from 'three';
import type { Device, Furniture, PlanDoc, Pt, Room, Wall } from '../model/types';
import { defaultRoomMaterial, isLightKind } from '../model/types';
import { wallPieces, type WallIndex } from '../geometry/walls';
import { buildItem, mat } from '../library/models';
import { floorTexture } from './textures';

export const WALL_COLOR = '#f1ede6';
export const WALL_TOP = '#fbf3dd';
export const HOLO = new THREE.Color('#22d3ee');

/** Extrudes a plan polygon (x, z) between y0 and y1. Groups: 0 = caps, 1 = sides. */
export function extrudePoly(poly: Pt[], y0: number, y1: number): THREE.BufferGeometry | null {
  if (poly.length < 3 || y1 - y0 < 1e-4) return null;
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

const wallSide = () => mat('paint', WALL_COLOR);
const wallTop = () => mat('paint', WALL_TOP);
const windowGlass = new THREE.MeshStandardMaterial({ color: '#7cc4ef', transparent: true, opacity: 0.38, roughness: 0.05, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
const holoFace = new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const holoLine = new THREE.LineBasicMaterial({ color: HOLO, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
const holoLineSoft = new THREE.LineBasicMaterial({ color: HOLO, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
const holoWindow = new THREE.MeshBasicMaterial({ color: '#67e8f9', transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

export type Style = 'model' | 'hologram';

export function buildWall(w: Wall, idx: WallIndex, height: number, style: Style): THREE.Group {
  const g = new THREE.Group();
  const { pieces, windows } = wallPieces(w, idx, height);
  for (const p of pieces) {
    const geo = extrudePoly(p.poly, p.y0, p.y1);
    if (!geo) continue;
    if (style === 'model') {
      const m = new THREE.Mesh(geo, [wallTop(), wallSide()]);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    } else {
      g.add(new THREE.Mesh(geo, holoFace));
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), holoLine));
    }
  }
  for (const win of windows) {
    const geo = extrudePoly(win.poly, win.y0, win.y1);
    if (!geo) continue;
    g.add(new THREE.Mesh(geo, style === 'model' ? windowGlass : holoWindow));
  }
  g.userData.sel = { kind: 'wall', id: w.id };
  return g;
}

const floorMats = new Map<string, THREE.Material>();
function floorMat(r: Room): THREE.Material[] {
  const fm = r.floorMaterial ?? defaultRoomMaterial(r.type);
  let top = floorMats.get(fm);
  if (!top) {
    top = new THREE.MeshStandardMaterial({ map: floorTexture(fm), roughness: fm === 'tile' ? 0.35 : fm === 'carpet' ? 0.95 : 0.6 });
    floorMats.set(fm, top);
  }
  return [top, mat('paint', '#cfc6b8')];
}

export function buildFloor(r: Room, style: Style, lit = false): THREE.Object3D {
  if (style === 'model') {
    const geo = extrudePoly(r.poly, -0.06, 0)!;
    const m = new THREE.Mesh(geo, floorMat(r));
    m.receiveShadow = true;
    m.userData.sel = { kind: 'room', id: r.id };
    return m;
  }
  const g = new THREE.Group();
  const shape = new THREE.Shape(r.poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: lit ? 0.16 : 0.04, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  fill.rotation.x = -Math.PI / 2;
  fill.position.y = 0.005;
  g.add(fill);
  const pts = r.poly.map(([x, z]) => new THREE.Vector3(x, 0.01, z));
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), holoLine));
  g.userData.sel = { kind: 'room', id: r.id };
  return g;
}

export function buildCeiling(r: Room, height: number): THREE.Object3D {
  const geo = extrudePoly(r.poly, height, height + 0.04)!;
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#f6f3ee', roughness: 0.9, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  return m;
}

/** Library model fitted to the furniture's box. `cap` limits height (cut-away view). */
export function buildFurniture(f: Furniture, style: Style, cap: number | null): THREE.Object3D | null {
  if (cap !== null && f.position.y >= cap - 0.02) return null; // mounted above the cut
  const obj = buildItem(f.libraryId, f.size, { color: f.color });
  const g = new THREE.Group();
  g.add(obj);
  if (cap !== null) {
    const top = f.position.y + f.size.h;
    if (top > cap) obj.scale.y = Math.max(0.05, (cap - f.position.y) / f.size.h);
  }
  if (f.flipX) obj.scale.x = -1;
  g.position.set(f.position.x, f.position.y, f.position.z);
  g.rotation.y = f.rotationY;
  g.userData.sel = { kind: 'furniture', id: f.id };
  if (style === 'hologram') return toHologram(g);
  return g;
}

/** Replaces meshes with additive edge lines (30° threshold) and faint faces. */
export function toHologram(root: THREE.Object3D): THREE.Object3D {
  const out = new THREE.Group();
  out.position.copy(root.position);
  out.rotation.copy(root.rotation);
  out.scale.copy(root.scale);
  out.userData = root.userData;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const local = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), holoLineSoft);
    edges.applyMatrix4(local);
    out.add(edges);
    const face = new THREE.Mesh(m.geometry, holoFace);
    face.applyMatrix4(local);
    out.add(face);
  });
  return out;
}

const deviceColors: Record<string, string> = {
  sensor: '#a3e635', camera: '#f472b6', speaker: '#a78bfa', lock: '#fbbf24', switch: '#e5e7eb', plug: '#fb923c', custom: '#60a5fa',
};

export function buildDeviceBody(d: Device, style: Style): THREE.Object3D {
  const g = new THREE.Group();
  const light = isLightKind(d.kind);
  const on = d.on !== false;
  const col = new THREE.Color(d.color ?? '#ffd29a');
  if (d.kind === 'led_strip' && d.points && d.points.length >= 2) {
    const curve = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i + 1 < d.points.length; i++) {
      curve.add(new THREE.LineCurve3(new THREE.Vector3(d.points[i].x, d.position.y, d.points[i].z), new THREE.Vector3(d.points[i + 1].x, d.position.y, d.points[i + 1].z)));
    }
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve as unknown as THREE.Curve<THREE.Vector3>, 8 * d.points.length, 0.012, 6, false),
      new THREE.MeshStandardMaterial({ color: col, emissive: on ? col : new THREE.Color(0), emissiveIntensity: on ? 2.2 : 0, roughness: 0.4 }));
    g.add(tube);
  } else if (light) {
    const bulb = new THREE.Mesh(
      d.kind === 'ceiling_light' ? new THREE.CylinderGeometry(0.16, 0.16, 0.035, 28) : new THREE.SphereGeometry(0.045, 16, 12),
      style === 'hologram'
        ? new THREE.MeshBasicMaterial({ color: on ? col : new THREE.Color('#164e63') })
        : new THREE.MeshStandardMaterial({ color: on ? col : new THREE.Color('#d9d4cc'), emissive: on ? col : new THREE.Color(0), emissiveIntensity: on ? 2.4 : 0, roughness: 0.5 }),
    );
    bulb.position.set(d.position.x, d.position.y, d.position.z);
    g.add(bulb);
  } else {
    const c = new THREE.Color(deviceColors[d.kind] ?? '#60a5fa');
    const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 20),
      style === 'hologram' ? new THREE.MeshBasicMaterial({ color: c }) : new THREE.MeshStandardMaterial({ color: '#f4f4f4', emissive: c, emissiveIntensity: 0.5, roughness: 0.4 }));
    puck.position.set(d.position.x, d.position.y, d.position.z);
    g.add(puck);
  }
  g.userData.sel = { kind: 'device', id: d.id };
  return g;
}

/** A clean, export-ready model of the whole plan (full-height walls, library furniture). */
export function buildExportModel(doc: PlanDoc, idx: WallIndex): THREE.Group {
  const root = new THREE.Group();
  root.name = doc.meta.name || 'Plan';
  const floors = new THREE.Group(); floors.name = 'Floors';
  for (const r of doc.rooms) { const o = buildFloor(r, 'model'); o.name = r.name; floors.add(o); }
  const walls = new THREE.Group(); walls.name = 'Walls';
  for (const w of doc.walls) { const o = buildWall(w, idx, w.height, 'model'); o.name = w.id; walls.add(o); }
  const furn = new THREE.Group(); furn.name = 'Furniture';
  for (const f of doc.furniture) { const o = buildFurniture(f, 'model', null); if (o) { o.name = f.libraryId; furn.add(o); } }
  root.add(floors, walls, furn);
  return root;
}
