// Procedural 3D furniture. Every model is built from three.js primitives and
// is parametric in W×D×H, so any scanned bounding box can be fitted exactly.
// Local frame: origin at the footprint centre on the floor, +X along the
// width, +Z towards the front, +Y up. Nothing is downloaded.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getItem, type Size } from './catalog';

// ---------- materials ----------
const matCache = new Map<string, THREE.Material>();
type MatKind = 'fabric' | 'wood' | 'metal' | 'ceramic' | 'glass' | 'plastic' | 'stone' | 'dark' | 'emissive' | 'leaf' | 'mirror' | 'paint';
export function mat(kind: MatKind, color: string | number): THREE.Material {
  const key = `${kind}|${color}`;
  let m = matCache.get(key);
  if (m) return m;
  const c = new THREE.Color(color);
  switch (kind) {
    case 'fabric': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, metalness: 0 }); break;
    case 'wood': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.62, metalness: 0 }); break;
    case 'paint': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0 }); break;
    case 'metal': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.32, metalness: 0.85 }); break;
    case 'ceramic': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.18, metalness: 0 }); break;
    case 'glass': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false }); break;
    case 'mirror': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.04, metalness: 1 }); break;
    case 'plastic': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0 }); break;
    case 'stone': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0 }); break;
    case 'dark': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.2 }); break;
    case 'emissive': m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.6 }); break;
    case 'leaf': m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0, flatShading: true }); break;
  }
  matCache.set(key, m);
  return m;
}

// ---------- primitives ----------
const geoCache = new Map<string, THREE.BufferGeometry>();
function rbGeo(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const q = (v: number) => Math.round(v * 1000) / 1000;
  r = Math.max(0.001, Math.min(r, w / 2 - 0.0005, h / 2 - 0.0005, d / 2 - 0.0005));
  const key = `rb|${q(w)}|${q(h)}|${q(d)}|${q(r)}`;
  let g = geoCache.get(key);
  if (!g) {
    g = r < 0.004 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, r);
    geoCache.set(key, g);
    if (geoCache.size > 3000) geoCache.clear();
  }
  return g;
}

/** Rounded box whose bottom-centre sits at (x, y, z). */
function rb(p: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, r = 0.02) {
  if (w <= 0.001 || h <= 0.001 || d <= 0.001) return null;
  const mesh = new THREE.Mesh(rbGeo(w, h, d, r), m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  p.add(mesh);
  return mesh;
}

function cyl(p: THREE.Object3D, rTop: number, rBot: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 24, sx = 1, sz = 1) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y + h / 2, z);
  mesh.scale.set(sx, 1, sz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  p.add(mesh);
  return mesh;
}

function legs(p: THREE.Object3D, w: number, d: number, h: number, m: THREE.Material, inset = 0.04, r = 0.02, round = true) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (w / 2 - inset - r), z = sz * (d / 2 - inset - r);
    if (round) cyl(p, r, r * 0.8, h, m, x, 0, z, 12);
    else rb(p, r * 2, h, r * 2, m, x, 0, z, 0.003);
  }
}

// deterministic pseudo-random for books / plants
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ---------- palette ----------
const WOOD = '#b48a60', WOOD_D = '#7a5a3c', OAK = '#c49a6c', WHITE = '#efebe5', STEEL = '#b9bec5', BLACK = '#1d1f22';
const C = (color: string | undefined, fallback: string) => color ?? fallback;

// ---------- builders ----------
type Builder = (s: Size, color?: string) => THREE.Group;

function sofa(seats: number): Builder {
  return (s, color) => {
    const g = new THREE.Group();
    const fab = mat('fabric', C(color, '#7f8c9a'));
    const fab2 = mat('fabric', new THREE.Color(C(color, '#7f8c9a')).offsetHSL(0, 0, 0.06).getStyle());
    const legM = mat('wood', WOOD_D);
    const { w, d, h } = s;
    const legH = Math.min(0.1, h * 0.12);
    const arm = Math.min(0.2, w * 0.13), back = Math.min(0.24, d * 0.28);
    const seatH = Math.max(0.18, h * 0.5 - legH);
    legs(g, w, d, legH, legM, 0.06, 0.02);
    rb(g, w, seatH * 0.6, d, fab, 0, legH, 0, 0.04);
    rb(g, w, h - legH, back, fab, 0, legH, -d / 2 + back / 2, 0.06);
    if (seats > 0) for (const sx of [-1, 1]) rb(g, arm, Math.max(0.2, h * 0.68) - legH, d, fab, sx * (w / 2 - arm / 2), legH, 0, 0.06);
    const sw = (w - 2 * arm) / seats;
    for (let i = 0; i < seats; i++) {
      const x = -w / 2 + arm + sw * i + sw / 2;
      rb(g, sw - 0.02, seatH * 0.45, d - back - 0.03, fab2, x, legH + seatH * 0.58, back / 2, 0.07);
      rb(g, sw - 0.04, (h - legH - seatH) * 0.75, 0.16, fab2, x, legH + seatH, -d / 2 + back + 0.07, 0.07);
    }
    return g;
  };
}

const sofaL: Builder = (s, color) => {
  const g = new THREE.Group();
  const fab = mat('fabric', C(color, '#8a8f99'));
  const fab2 = mat('fabric', new THREE.Color(C(color, '#8a8f99')).offsetHSL(0, 0, 0.06).getStyle());
  const { w, d, h } = s;
  const sd = Math.min(0.95, d * 0.55), cw = Math.min(0.95, w * 0.42), back = 0.22, arm = 0.18, legH = 0.08;
  const seatH = h * 0.5 - legH;
  // main seat along the back
  rb(g, w, seatH * 0.6, sd, fab, 0, legH, -d / 2 + sd / 2, 0.04);
  rb(g, cw, seatH * 0.6, d - sd + 0.02, fab, w / 2 - cw / 2, legH, -d / 2 + sd + (d - sd) / 2 - 0.01, 0.04);
  rb(g, w, h - legH, back, fab, 0, legH, -d / 2 + back / 2, 0.06);
  rb(g, back, h - legH, d, fab, w / 2 - back / 2, legH, 0, 0.06);
  rb(g, arm, h * 0.66 - legH, sd, fab, -w / 2 + arm / 2, legH, -d / 2 + sd / 2, 0.06);
  const mainW = w - arm - cw;
  for (let i = 0; i < 2; i++) rb(g, mainW / 2 - 0.02, seatH * 0.45, sd - back - 0.03, fab2, -w / 2 + arm + mainW / 4 + (i * mainW) / 2, legH + seatH * 0.58, -d / 2 + back + (sd - back) / 2, 0.07);
  rb(g, cw - back - 0.03, seatH * 0.45, d - back - 0.04, fab2, w / 2 - back - (cw - back) / 2, legH + seatH * 0.58, back / 2, 0.07);
  for (const [x, z] of [[-w / 2 + 0.06, -d / 2 + 0.06], [-w / 2 + 0.06, -d / 2 + sd - 0.06], [w / 2 - 0.06, -d / 2 + 0.06], [w / 2 - 0.06, d / 2 - 0.06], [w / 2 - cw + 0.06, d / 2 - 0.06]]) cyl(g, 0.02, 0.016, legH, mat('wood', WOOD_D), x, 0, z, 10);
  return g;
};

const chairDining: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, '#9b7653'));
  const { w, d, h } = s;
  const seatY = Math.min(0.46, h * 0.52);
  legs(g, w, d, seatY - 0.04, wd, 0.03, 0.018);
  rb(g, w, 0.045, d, wd, 0, seatY - 0.045, 0, 0.012);
  rb(g, w * 0.94, 0.03, d * 0.8, mat('fabric', '#d8cfc2'), 0, seatY, 0.02, 0.012);
  for (const sx of [-1, 1]) rb(g, 0.035, h - seatY, 0.035, wd, sx * (w / 2 - 0.035), seatY, -d / 2 + 0.035, 0.008);
  rb(g, w - 0.04, Math.min(0.22, (h - seatY) * 0.5), 0.03, wd, 0, h - Math.min(0.22, (h - seatY) * 0.5) - 0.02, -d / 2 + 0.035, 0.01);
  return g;
};

const chairOffice: Builder = (s, color) => {
  const g = new THREE.Group();
  const dark = mat('plastic', '#2a2d31');
  const fab = mat('fabric', C(color, '#2f3640'));
  const { w, d, h } = s;
  const r = Math.min(w, d) / 2;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = rb(g, r * 0.95, 0.04, 0.05, dark, Math.cos(a) * r * 0.47, 0.04, Math.sin(a) * r * 0.47, 0.01)!;
    leg.rotation.y = -a;
    cyl(g, 0.025, 0.025, 0.04, dark, Math.cos(a) * r * 0.92, 0, Math.sin(a) * r * 0.92, 10);
  }
  const seatY = Math.min(0.5, h * 0.45);
  cyl(g, 0.025, 0.03, seatY - 0.1, mat('metal', STEEL), 0, 0.08, 0, 12);
  rb(g, w * 0.78, 0.09, d * 0.72, fab, 0, seatY - 0.05, 0.03, 0.04);
  rb(g, w * 0.72, h - seatY - 0.05, 0.07, fab, 0, seatY + 0.05, -d / 2 + 0.09, 0.035);
  for (const sx of [-1, 1]) rb(g, 0.04, 0.2, d * 0.45, dark, sx * w * 0.4, seatY, 0.02, 0.015);
  return g;
};

const stool: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, '#9b7653'));
  const { w, d, h } = s;
  const r = Math.min(w, d) / 2;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const leg = cyl(g, 0.015, 0.018, h - 0.04, wd, Math.cos(a) * r * 0.6, 0, Math.sin(a) * r * 0.6, 8);
    leg.rotation.set(Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08);
  }
  cyl(g, r, r, 0.04, wd, 0, h - 0.04, 0, 28);
  return g;
};

const tableRect: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, WOOD));
  const { w, d, h } = s;
  rb(g, w, 0.035, d, wd, 0, h - 0.035, 0, 0.01);
  legs(g, w, d, h - 0.035, wd, 0.05, 0.025, false);
  rb(g, w - 0.14, 0.07, d - 0.14, wd, 0, h - 0.105, 0, 0.005);
  return g;
};

const tableRound: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, WOOD));
  const { w, d, h } = s;
  cyl(g, w / 2, w / 2, 0.035, wd, 0, h - 0.035, 0, 48, 1, d / w);
  cyl(g, 0.04, 0.05, h - 0.07, wd, 0, 0.03, 0, 16);
  cyl(g, Math.min(w, d) * 0.25, Math.min(w, d) * 0.27, 0.03, wd, 0, 0, 0, 32);
  return g;
};

const tableCoffee: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, '#8c6a4a'));
  const { w, d, h } = s;
  rb(g, w, 0.04, d, wd, 0, h - 0.04, 0, 0.02);
  rb(g, w - 0.08, 0.02, d - 0.08, wd, 0, h * 0.3, 0, 0.01);
  legs(g, w, d, h - 0.04, mat('metal', BLACK), 0.03, 0.012);
  return g;
};

const tableSide: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, '#8c6a4a'));
  const { w, d, h } = s;
  cyl(g, w / 2, w / 2, 0.025, wd, 0, h - 0.025, 0, 32, 1, d / w);
  cyl(g, 0.015, 0.015, h - 0.025, mat('metal', BLACK), 0, 0, 0, 10);
  cyl(g, w * 0.3, w * 0.3, 0.015, mat('metal', BLACK), 0, 0, 0, 24, 1, d / w);
  return g;
};

const desk: Builder = (s, color) => {
  const g = new THREE.Group();
  const top = mat('wood', C(color, '#d8d2c8'));
  const { w, d, h } = s;
  rb(g, w, 0.03, d, top, 0, h - 0.03, 0, 0.008);
  const dw = Math.min(0.42, w * 0.33);
  rb(g, dw, h - 0.03, d - 0.04, mat('paint', '#e9e6e0'), w / 2 - dw / 2 - 0.01, 0, 0, 0.005);
  for (let i = 0; i < 3; i++) rb(g, dw - 0.04, 0.005, 0.01, mat('metal', STEEL), w / 2 - dw / 2 - 0.01, (h - 0.03) * (0.3 + i * 0.28), d / 2 - 0.02, 0.002);
  rb(g, 0.03, h - 0.03, d - 0.06, mat('metal', '#3a3d42'), -w / 2 + 0.04, 0, 0, 0.004);
  return g;
};

const bed: Builder = (s, color) => {
  const g = new THREE.Group();
  const frame = mat('wood', OAK);
  const sheet = mat('fabric', '#f4f1ec');
  const duvet = mat('fabric', C(color, '#c9d3dc'));
  const { w, d, h } = s;
  const top = Math.min(0.55, h * 0.62);
  const frameH = top * 0.42;
  legs(g, w, d, 0.08, frame, 0.03, 0.025, false);
  rb(g, w, frameH - 0.08, d, frame, 0, 0.08, 0, 0.015);
  rb(g, w - 0.04, top - frameH, d - 0.06, sheet, 0, frameH, 0.02, 0.05);
  rb(g, w + 0.02, h - 0.05, 0.07, mat('fabric', '#8d8577'), 0, 0.05, -d / 2 + 0.035, 0.03);
  const pillows = w > 1.2 ? 2 : 1;
  const pw = (w - 0.16 - (pillows - 1) * 0.06) / pillows;
  for (let i = 0; i < pillows; i++) rb(g, pw, 0.12, 0.38, sheet, -w / 2 + 0.08 + pw / 2 + i * (pw + 0.06), top - 0.02, -d / 2 + 0.3, 0.06);
  rb(g, w + 0.01, 0.06, d * 0.6, duvet, 0, top - 0.035, d / 2 - d * 0.3 - 0.01, 0.03);
  rb(g, w + 0.02, top - frameH - 0.02, 0.04, duvet, 0, frameH + 0.04, d / 2 - 0.02, 0.02);
  return g;
};

function carcass(g: THREE.Group, s: Size, body: THREE.Material, front: THREE.Material, opts: { doors?: number; drawers?: number; plinth?: number; handles?: boolean } = {}) {
  const { w, d, h } = s;
  const pl = opts.plinth ?? 0;
  if (pl > 0) rb(g, w - 0.04, pl, d - 0.06, mat('dark', '#2b2d31'), 0, 0, -0.02, 0.003);
  rb(g, w, h - pl, d - 0.02, body, 0, pl, -0.01, 0.008);
  const n = opts.drawers ?? opts.doors ?? 1;
  const gap = 0.004;
  const handleM = mat('metal', '#8b9097');
  if (opts.drawers) {
    const dh = (h - pl) / n;
    for (let i = 0; i < n; i++) {
      rb(g, w - gap * 2, dh - gap * 2, 0.02, front, 0, pl + i * dh + gap, d / 2 - 0.01, 0.006);
      if (opts.handles !== false) rb(g, Math.min(0.2, w * 0.35), 0.015, 0.02, handleM, 0, pl + i * dh + dh * 0.7, d / 2 + 0.01, 0.006);
    }
  } else {
    const dw = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + dw * i + dw / 2;
      rb(g, dw - gap * 2, h - pl - gap * 2, 0.02, front, x, pl + gap, d / 2 - 0.01, 0.006);
      if (opts.handles !== false) {
        const hx = x + (i % 2 === 0 ? 1 : -1) * (dw / 2 - 0.05) * (n === 1 ? 1 : 1);
        rb(g, 0.015, Math.min(0.25, (h - pl) * 0.25), 0.02, handleM, hx, pl + (h - pl) * (h > 1.3 ? 0.45 : 0.7) - 0.05, d / 2 + 0.01, 0.006);
      }
    }
  }
}

const cabinet = (kind: 'tall' | 'mid' | 'low'): Builder => (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, WHITE));
  carcass(g, s, body, body, { doors: Math.max(1, Math.round(s.w / 0.5)), plinth: kind === 'low' ? 0.06 : 0.05 });
  return g;
};

const wardrobe: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, WHITE));
  carcass(g, s, body, body, { doors: Math.max(2, Math.round(s.w / 0.5)), plinth: 0.06 });
  return g;
};

const dresser: Builder = (s, color) => {
  const g = new THREE.Group();
  carcass(g, s, mat('wood', C(color, WOOD)), mat('wood', C(color, WOOD)), { drawers: Math.max(2, Math.round(s.h / 0.22)), plinth: 0.05 });
  return g;
};

const nightstand: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, WOOD));
  legs(g, s.w, s.d, 0.12, mat('metal', BLACK), 0.03, 0.01);
  rb(g, s.w, s.h - 0.12, s.d, wd, 0, 0.12, 0, 0.012);
  rb(g, s.w - 0.03, (s.h - 0.12) * 0.42, 0.01, mat('wood', WOOD_D), 0, s.h - (s.h - 0.12) * 0.48, s.d / 2, 0.004);
  return g;
};

const bookshelf: Builder = (s, color) => {
  const g = new THREE.Group();
  const wd = mat('wood', C(color, '#d9cbb4'));
  const { w, d, h } = s;
  const t = 0.022;
  rb(g, t, h, d, wd, -w / 2 + t / 2, 0, 0, 0.003);
  rb(g, t, h, d, wd, w / 2 - t / 2, 0, 0, 0.003);
  rb(g, w, 0.01, d * 0.95, wd, 0, 0, -d * 0.02, 0.002);
  rb(g, w - 2 * t, h, 0.008, mat('wood', '#c8b89e'), 0, 0, -d / 2 + 0.004, 0.002);
  const n = Math.max(2, Math.round(h / 0.36));
  const sh = h / n;
  const r = rng(Math.round(w * 1000 + h * 7));
  const bookCols = ['#7a2e2e', '#2e4a7a', '#c9a227', '#3d6b4f', '#d6d0c4', '#5a3e6b', '#b8562f', '#283038'];
  for (let i = 0; i <= n; i++) {
    const y = Math.min(h - t, i * sh);
    rb(g, w - 2 * t, t, d, wd, 0, y, 0, 0.003);
    if (i < n && i > 0 || (i === 0 && n > 0)) {
      let x = -w / 2 + t + 0.01;
      while (x < w / 2 - t - 0.06) {
        const bw = 0.02 + r() * 0.035;
        const bh = Math.min(sh - t - 0.02, 0.18 + r() * 0.12);
        if (r() < 0.18) { x += bw + 0.03; continue; }
        rb(g, bw, bh, d * (0.6 + r() * 0.25), mat('fabric', bookCols[Math.floor(r() * bookCols.length)]), x + bw / 2, y + t, 0, 0.002);
        x += bw + 0.002;
      }
    }
  }
  return g;
};

const tvUnit: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, '#3a3f47'));
  legs(g, s.w, s.d, 0.1, mat('wood', OAK), 0.06, 0.015);
  const s2 = { ...s, h: s.h - 0.1 };
  const sub = new THREE.Group();
  carcass(sub, s2, body, mat('wood', OAK), { doors: Math.max(2, Math.round(s.w / 0.55)), handles: false });
  sub.position.y = 0.1;
  g.add(sub);
  return g;
};

const shelfWall: Builder = (s, color) => {
  const g = new THREE.Group();
  rb(g, s.w, Math.max(0.02, s.h), s.d, mat('wood', C(color, WOOD)), 0, 0, 0, 0.004);
  return g;
};

const kitchenBase: Builder = (s, color) => {
  const g = new THREE.Group();
  const front = mat('paint', C(color, '#f1efea'));
  const top = mat('stone', '#d9d6cf');
  const s2 = { w: s.w, d: s.d - 0.02, h: s.h - 0.04 };
  carcass(g, s2, front, front, { doors: Math.max(1, Math.round(s.w / 0.6)), plinth: 0.1 });
  rb(g, s.w, 0.04, s.d, top, 0, s.h - 0.04, 0.01, 0.004);
  return g;
};

const kitchenWall: Builder = (s, color) => {
  const g = new THREE.Group();
  const front = mat('paint', C(color, '#f1efea'));
  carcass(g, s, front, front, { doors: Math.max(1, Math.round(s.w / 0.6)) });
  return g;
};

const kitchenSink: Builder = (s, color) => {
  const g = kitchenBase(s, color);
  const bw = Math.min(0.75, s.w * 0.6), bd = Math.min(0.42, s.d * 0.65);
  rb(g, bw, 0.012, bd, mat('metal', '#c9ccd1'), 0, s.h - 0.008, 0.03, 0.03);
  rb(g, bw - 0.04, 0.006, bd - 0.04, mat('dark', '#6d7177'), 0, s.h - 0.0, 0.03, 0.02);
  cyl(g, 0.015, 0.018, 0.28, mat('metal', STEEL), 0, s.h, -s.d / 2 + 0.07, 12);
  const spout = rb(g, 0.02, 0.02, 0.2, mat('metal', STEEL), 0, s.h + 0.26, -s.d / 2 + 0.16, 0.009);
  void spout;
  return g;
};

const cooktop: Builder = (s, color) => {
  const g = new THREE.Group();
  const s2 = { w: s.w, d: s.d - 0.02, h: s.h - 0.04 };
  carcass(g, s2, mat('paint', '#f1efea'), mat('dark', '#26282c'), { doors: 1, plinth: 0.1, handles: false });
  rb(g, s.w - 0.06, 0.02, 0.02, mat('metal', STEEL), 0, s.h - 0.16, s.d / 2, 0.008);
  rb(g, s.w, 0.04, s.d, mat('stone', '#d9d6cf'), 0, s.h - 0.04, 0.01, 0.004);
  rb(g, s.w - 0.05, 0.006, s.d - 0.08, mat('dark', '#121316'), 0, s.h, 0.01, 0.01);
  const ring = mat('dark', '#3c3f44');
  for (const [u, v, k] of [[-0.25, -0.22, 1], [0.25, -0.22, 0.8], [-0.25, 0.22, 0.8], [0.25, 0.22, 1]]) {
    const r = Math.min(s.w, s.d) * 0.15 * k;
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.004, 6, 32), ring);
    m.rotation.x = Math.PI / 2;
    m.position.set(u * s.w, s.h + 0.008, v * s.d + 0.01);
    g.add(m);
  }
  void color;
  return g;
};

const oven: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, '#f1efea'));
  rb(g, s.w, s.h, s.d - 0.02, body, 0, 0, -0.01, 0.006);
  const oy = Math.max(0.05, s.h * 0.35);
  rb(g, s.w - 0.04, 0.58, 0.025, mat('dark', '#1c1d20'), 0, oy, s.d / 2 - 0.005, 0.01);
  rb(g, s.w - 0.12, 0.3, 0.005, mat('glass', '#5a6470'), 0, oy + 0.12, s.d / 2 + 0.01, 0.004);
  rb(g, s.w - 0.1, 0.018, 0.025, mat('metal', STEEL), 0, oy + 0.5, s.d / 2 + 0.02, 0.008);
  return g;
};

const fridge: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, '#e9ecef'));
  rb(g, s.w, s.h, s.d - 0.03, body, 0, 0, -0.015, 0.03);
  const split = s.h * 0.62;
  rb(g, s.w - 0.01, s.h - split - 0.01, 0.03, body, 0, split, s.d / 2 - 0.02, 0.02);
  rb(g, s.w - 0.01, split - 0.02, 0.03, body, 0, 0.01, s.d / 2 - 0.02, 0.02);
  const hm = mat('metal', STEEL);
  rb(g, 0.02, 0.3, 0.03, hm, s.w / 2 - 0.06, split + 0.05, s.d / 2 + 0.01, 0.009);
  rb(g, 0.02, 0.3, 0.03, hm, s.w / 2 - 0.06, split - 0.38, s.d / 2 + 0.01, 0.009);
  return g;
};

const dishwasher: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, '#e8e8e8'));
  rb(g, s.w, s.h, s.d - 0.02, body, 0, 0, -0.01, 0.01);
  rb(g, s.w - 0.01, s.h - 0.12, 0.02, body, 0, 0.1, s.d / 2 - 0.01, 0.006);
  rb(g, s.w - 0.2, 0.02, 0.02, mat('metal', STEEL), 0, s.h - 0.1, s.d / 2 + 0.01, 0.008);
  rb(g, s.w - 0.02, 0.08, 0.01, mat('dark', '#2a2c30'), 0, s.h - 0.09, s.d / 2 - 0.0, 0.004);
  return g;
};

const washer: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('paint', C(color, '#f4f5f7'));
  rb(g, s.w, s.h, s.d, body, 0, 0, 0, 0.03);
  const r = Math.min(s.w, s.h) * 0.3;
  const cy = s.h * 0.45;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.025, 10, 40), mat('metal', '#a9aeb5'));
  ring.position.set(0, cy, s.d / 2 + 0.005);
  g.add(ring);
  const glass = new THREE.Mesh(new THREE.CircleGeometry(r, 40), mat('dark', '#3a4654'));
  glass.position.set(0, cy, s.d / 2 + 0.003);
  g.add(glass);
  rb(g, s.w - 0.06, 0.08, 0.01, mat('plastic', '#d9dde2'), 0, s.h - 0.11, s.d / 2, 0.005);
  return g;
};

const bathtub: Builder = (s, color) => {
  const g = new THREE.Group();
  const cer = mat('ceramic', C(color, '#f7f7f5'));
  const { w, d, h } = s;
  rb(g, w, h, d, cer, 0, 0, 0, 0.04);
  const iw = w - 0.14, id = d - 0.14;
  rb(g, iw, 0.012, id, mat('ceramic', '#e4e8ea'), 0, h - 0.004, 0, Math.min(0.2, id * 0.3));
  rb(g, iw - 0.06, 0.01, id - 0.06, mat('glass', '#9ccfe0'), 0, h - 0.002, 0, Math.min(0.18, id * 0.28));
  cyl(g, 0.012, 0.012, 0.18, mat('metal', STEEL), -w / 2 + 0.08, h, 0, 10);
  return g;
};

const shower: Builder = (s, color) => {
  const g = new THREE.Group();
  const { w, d, h } = s;
  rb(g, w, 0.06, d, mat('ceramic', C(color, '#f7f7f5')), 0, 0, 0, 0.01);
  const gl = mat('glass', '#cfe6ee');
  rb(g, w, h - 0.06, 0.008, gl, 0, 0.06, d / 2 - 0.004, 0.002);
  rb(g, 0.008, h - 0.06, d, gl, -w / 2 + 0.004, 0.06, 0, 0.002);
  const m = mat('metal', STEEL);
  rb(g, 0.02, 0.02, d, m, -w / 2 + 0.01, h - 0.02, 0, 0.004);
  rb(g, w, 0.02, 0.02, m, 0, h - 0.02, d / 2 - 0.01, 0.004);
  cyl(g, 0.01, 0.01, h - 0.3, m, w / 2 - 0.06, 0.06, -d / 2 + 0.04, 8);
  cyl(g, 0.09, 0.09, 0.015, m, w / 2 - 0.15, h - 0.25, -d / 2 + 0.13, 24);
  return g;
};

const toilet: Builder = (s, color) => {
  const g = new THREE.Group();
  const cer = mat('ceramic', C(color, '#fbfbfb'));
  const { w, d, h } = s;
  const tank = Math.min(0.2, d * 0.3);
  rb(g, w, Math.max(0.1, h - 0.38), tank, cer, 0, 0.38, -d / 2 + tank / 2, 0.03);
  const bowlD = d - tank;
  cyl(g, w * 0.42, w * 0.3, 0.38, cer, 0, 0, -d / 2 + tank + bowlD / 2, 28, 1, bowlD / (w * 0.84));
  cyl(g, w * 0.46, w * 0.46, 0.03, mat('plastic', '#f0f0ee'), 0, 0.38, -d / 2 + tank + bowlD / 2, 28, 1, bowlD / (w * 0.92));
  return g;
};

const vanity: Builder = (s, color) => {
  const g = new THREE.Group();
  const front = mat('wood', C(color, '#b8916a'));
  const s2 = { ...s, h: s.h - 0.15 };
  const sub = new THREE.Group();
  carcass(sub, { ...s2, h: s2.h * 0.75 }, front, front, { drawers: 1, handles: true });
  sub.position.y = s2.h * 0.25;
  g.add(sub);
  rb(g, s.w, 0.03, s.d, mat('ceramic', '#f6f6f4'), 0, s.h - 0.15, 0, 0.012);
  const bw = Math.min(0.5, s.w * 0.7);
  const basin = cyl(g, bw / 2, bw / 2.4, 0.13, mat('ceramic', '#fbfbfb'), 0, s.h - 0.13, 0.03, 32, 1, Math.min(0.75, s.d / bw));
  void basin;
  cyl(g, 0.012, 0.014, 0.2, mat('metal', STEEL), 0, s.h - 0.12, -s.d / 2 + 0.05, 10);
  return g;
};

const mirror: Builder = (s) => {
  const g = new THREE.Group();
  rb(g, s.w, s.h, Math.max(0.01, s.d), mat('dark', '#2b2e33'), 0, 0, 0, 0.01);
  rb(g, s.w - 0.03, s.h - 0.03, 0.004, mat('mirror', '#d8e4ea'), 0, 0.015, s.d / 2, 0.002);
  return g;
};

const tv: Builder = (s) => {
  const g = new THREE.Group();
  const d = Math.min(0.05, s.d);
  rb(g, s.w, s.h, d, mat('dark', '#111214'), 0, 0, 0, 0.006);
  rb(g, s.w - 0.02, s.h - 0.02, 0.003, mat('dark', '#0a1420'), 0, 0.01, d / 2, 0.001);
  return g;
};

const lampFloor: Builder = (s, color) => {
  const g = new THREE.Group();
  const m = mat('metal', '#2b2d31');
  const r = Math.min(s.w, s.d) / 2;
  cyl(g, r * 0.6, r * 0.65, 0.03, m, 0, 0, 0, 28);
  cyl(g, 0.012, 0.012, s.h - 0.3, m, 0, 0.03, 0, 10);
  const shade = cyl(g, r * 0.7, r, 0.32, mat('fabric', C(color, '#e9e1d3')), 0, s.h - 0.32, 0, 32);
  (shade.material as THREE.Material).side = THREE.DoubleSide;
  return g;
};

const lampTable: Builder = (s, color) => {
  const g = new THREE.Group();
  const r = Math.min(s.w, s.d) / 2;
  cyl(g, r * 0.35, r * 0.45, s.h * 0.5, mat('ceramic', '#cfc7bb'), 0, 0, 0, 24);
  cyl(g, r * 0.75, r, s.h * 0.45, mat('fabric', C(color, '#e9e1d3')), 0, s.h * 0.55, 0, 28);
  return g;
};

const lampCeiling: Builder = (s, color) => {
  const g = new THREE.Group();
  const r = Math.min(s.w, s.d) / 2;
  cyl(g, 0.004, 0.004, s.h * 0.6, mat('dark', '#222'), 0, s.h * 0.4, 0, 6);
  cyl(g, r * 0.25, r, s.h * 0.4, mat('paint', C(color, '#e9e1d3')), 0, 0, 0, 32);
  return g;
};

const plant: Builder = (s, color) => {
  const g = new THREE.Group();
  const r = Math.min(s.w, s.d) / 2;
  const potH = Math.min(0.35, s.h * 0.3);
  cyl(g, r * 0.5, r * 0.4, potH, mat('ceramic', '#d8cfc2'), 0, 0, 0, 20);
  const leaf = mat('leaf', C(color, '#4f7a4a'));
  const leaf2 = mat('leaf', '#5f8f52');
  const rand = rng(Math.round(s.h * 1000 + r * 100));
  const n = 9;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const a = t * Math.PI * 2 * 2.3;
    const rr = r * (0.25 + 0.55 * rand());
    const y = potH + (s.h - potH) * (0.25 + 0.6 * rand());
    const sz = r * (0.35 + 0.25 * rand());
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(sz, 0), i % 2 ? leaf : leaf2);
    m.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    m.scale.set(1, 1.3, 1);
    m.castShadow = true;
    g.add(m);
  }
  cyl(g, 0.01, 0.015, (s.h - potH) * 0.7, mat('wood', '#5b4630'), 0, potH, 0, 6);
  return g;
};

const rug: Builder = (s, color) => {
  const g = new THREE.Group();
  const m = rb(g, s.w, Math.max(0.006, s.h), s.d, mat('fabric', C(color, '#c9b79c')), 0, 0, 0, 0.003)!;
  m.castShadow = false;
  return g;
};

const radiator: Builder = (s, color) => {
  const g = new THREE.Group();
  const m = mat('paint', C(color, '#f2f2f2'));
  const n = Math.max(2, Math.round(s.w / 0.06));
  for (let i = 0; i < n; i++) rb(g, s.w / n - 0.008, s.h, s.d, m, -s.w / 2 + (s.w / n) * (i + 0.5), 0, 0, 0.01);
  return g;
};

const fireplace: Builder = (s, color) => {
  const g = new THREE.Group();
  const m = mat('stone', C(color, '#d7d1c7'));
  rb(g, s.w, s.h - 0.06, s.d - 0.04, m, 0, 0, -0.02, 0.01);
  rb(g, s.w + 0.08, 0.06, s.d, m, 0, s.h - 0.06, 0, 0.01);
  rb(g, s.w * 0.55, s.h * 0.5, 0.05, mat('dark', '#151517'), 0, 0.08, s.d / 2 - 0.04, 0.01);
  rb(g, s.w * 0.4, 0.06, 0.04, mat('emissive', '#ff8a3d'), 0, 0.1, s.d / 2 - 0.08, 0.02);
  return g;
};

const stairs: Builder = (s, color) => {
  const g = new THREE.Group();
  const m = mat('wood', C(color, '#c8b496'));
  const n = Math.max(3, Math.round(s.d / 0.26));
  const td = s.d / n, rh = s.h / n;
  for (let i = 0; i < n; i++) rb(g, s.w, rh * (i + 1), td, m, 0, 0, s.d / 2 - td * (i + 0.5), 0.004);
  return g;
};

const piano: Builder = (s, color) => {
  const g = new THREE.Group();
  const body = mat('dark', C(color, '#1d1d1f'));
  const { w, d, h } = s;
  rb(g, w, h, d * 0.55, body, 0, 0, -d / 2 + d * 0.275, 0.01);
  rb(g, w, 0.08, d * 0.45, body, 0, 0.66, d / 2 - d * 0.225, 0.008);
  rb(g, w - 0.1, 0.02, d * 0.22, mat('ceramic', '#f7f5ef'), 0, 0.74, d / 2 - d * 0.14, 0.003);
  for (const sx of [-1, 1]) rb(g, 0.05, 0.66, 0.05, body, sx * (w / 2 - 0.04), 0, d / 2 - 0.05, 0.005);
  return g;
};

const genericBox: Builder = (s, color) => {
  const g = new THREE.Group();
  rb(g, s.w, s.h, s.d, mat('paint', C(color, '#b8b2a7')), 0, 0, 0, 0.02);
  return g;
};

const BUILDERS: Record<string, Builder> = {
  sofa_2: sofa(2), sofa_3: sofa(3), sofa_l: sofaL, armchair: sofa(1), chair_dining: chairDining, chair_office: chairOffice, stool,
  table_dining_rect: tableRect, table_dining_round: tableRound, table_coffee: tableCoffee, table_side: tableSide, desk,
  bed_single: bed, bed_double: bed, bed_queen: bed, nightstand, wardrobe, dresser, bookshelf, tv_unit: tvUnit, shelf_wall: shelfWall,
  cabinet_tall: cabinet('tall'), cabinet_mid: cabinet('mid'), cabinet_low: cabinet('low'),
  kitchen_base: kitchenBase, kitchen_wall: kitchenWall, kitchen_sink: kitchenSink, cooktop, oven, fridge, dishwasher, washer,
  bathtub, shower, toilet, vanity, mirror, tv, lamp_floor: lampFloor, lamp_table: lampTable, lamp_ceiling: lampCeiling,
  plant, rug, radiator, fireplace, stairs, piano, box: genericBox,
};

/** Custom (user GLB) models, registered at runtime. */
const customBuilders = new Map<string, (s: Size) => THREE.Object3D>();
export function registerCustomBuilder(id: string, fn: (s: Size) => THREE.Object3D) { customBuilders.set(id, fn); }

/** Builds a library item fitted to `size`. Unknown ids become a neutral box. */
export function buildItem(libraryId: string, size: Size, opts: { color?: string } = {}): THREE.Object3D {
  const custom = customBuilders.get(libraryId);
  if (custom) return custom(size);
  const b = BUILDERS[libraryId] ?? genericBox;
  const s = { w: Math.max(0.02, size.w), d: Math.max(0.01, size.d), h: Math.max(0.005, size.h) };
  try {
    return b(s, opts.color ?? getItem(libraryId).color);
  } catch (e) {
    console.warn('model build failed', libraryId, e);
    return genericBox(s, '#b8b2a7');
  }
}

export const hasBuilder = (id: string) => id in BUILDERS || customBuilders.has(id);
