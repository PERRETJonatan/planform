// Furniture catalogue: metadata and parametric 2D plan symbols. The 3D builders
// live in models.ts (three.js) and are looked up by id, so this module stays
// light enough for the worker, the tests and the SVG exporter.
//
// Plan symbol coordinates are local: u along the width (−w/2…w/2), v along the
// depth (−d/2…d/2). The back of a piece is at −v, its front at +v.

export type ShapeStyle = 'body' | 'soft' | 'line' | 'dash' | 'glass' | 'dark';
export interface PlanShape { d: string; s: ShapeStyle }
export interface Size { w: number; d: number; h: number }

export type Category = 'Seating' | 'Tables' | 'Beds' | 'Storage' | 'Kitchen' | 'Bathroom' | 'Lighting' | 'Decor' | 'Other';
export const CATEGORIES: Category[] = ['Seating', 'Tables', 'Beds', 'Storage', 'Kitchen', 'Bathroom', 'Lighting', 'Decor', 'Other'];

export interface CatalogItem {
  id: string;
  name: string;
  category: Category;
  tags: string[];
  size: Size;
  min: Size;
  max: Size;
  /** RoomPlan categories / sub-types this item replaces on import. */
  matches?: string[];
  /** Default colour of the main material. */
  color?: string;
  /** Mounted above the floor by default (e.g. wall cabinets, TVs, mirrors). */
  elevation?: number;
  plan: (s: Size) => PlanShape[];
  custom?: boolean;
}

// ---------- path helpers ----------
const f = (n: number) => (Math.round(n * 1000) / 1000).toString();
export function R(x0: number, y0: number, x1: number, y1: number, r = 0): string {
  const w = x1 - x0, h = y1 - y0;
  r = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  if (r < 1e-4) return `M${f(x0)} ${f(y0)}H${f(x1)}V${f(y1)}H${f(x0)}Z`;
  return `M${f(x0 + r)} ${f(y0)}H${f(x1 - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x1)} ${f(y0 + r)}V${f(y1 - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x1 - r)} ${f(y1)}H${f(x0 + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x0)} ${f(y1 - r)}V${f(y0 + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x0 + r)} ${f(y0)}Z`;
}
export const E = (cx: number, cy: number, rx: number, ry = rx) =>
  `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
export const L = (...p: number[]) => {
  let s = `M${f(p[0])} ${f(p[1])}`;
  for (let i = 2; i < p.length; i += 2) s += `L${f(p[i])} ${f(p[i + 1])}`;
  return s;
};
export const P = (...p: number[]) => L(...p) + 'Z';

const S = (w: number, d: number, h: number): Size => ({ w, d, h });

// ---------- symbol builders ----------
function sofa(s: Size, seats: number): PlanShape[] {
  const { w, d } = s;
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  const arm = Math.min(0.2, w * 0.13), back = Math.min(0.24, d * 0.28);
  const out: PlanShape[] = [
    { d: R(x0, y0, x1, y1, 0.07), s: 'body' },
    { d: R(x0 + 0.01, y0 + 0.01, x1 - 0.01, y0 + back, 0.05), s: 'soft' },
    { d: R(x0, y0 + 0.02, x0 + arm, y1 - 0.02, 0.05), s: 'soft' },
    { d: R(x1 - arm, y0 + 0.02, x1, y1 - 0.02, 0.05), s: 'soft' },
  ];
  const sw = (w - 2 * arm) / seats;
  for (let i = 0; i < seats; i++) {
    const a = x0 + arm + i * sw;
    out.push({ d: R(a + 0.015, y0 + back + 0.01, a + sw - 0.015, y1 - 0.03, 0.05), s: 'soft' });
  }
  return out;
}

function sofaL(s: Size): PlanShape[] {
  const { w, d } = s;
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  const sd = Math.min(0.95, d * 0.55), cw = Math.min(0.95, w * 0.42), back = 0.22, arm = 0.18;
  return [
    { d: P(x0, y0, x1, y0, x1, y1, x1 - cw, y1, x1 - cw, y0 + sd, x0, y0 + sd), s: 'body' },
    { d: R(x0, y0, x1, y0 + back, 0.05), s: 'soft' },
    { d: R(x1 - back, y0, x1, y1, 0.05), s: 'soft' },
    { d: R(x0, y0, x0 + arm, y0 + sd, 0.05), s: 'soft' },
    { d: R(x0 + arm + 0.02, y0 + back + 0.02, (x0 + x1 - cw) / 2, y0 + sd - 0.03, 0.05), s: 'soft' },
    { d: R((x0 + x1 - cw) / 2 + 0.02, y0 + back + 0.02, x1 - cw, y0 + sd - 0.03, 0.05), s: 'soft' },
    { d: R(x1 - cw + 0.02, y0 + back + 0.02, x1 - back - 0.02, y1 - 0.03, 0.05), s: 'soft' },
  ];
}

function bed(s: Size): PlanShape[] {
  const { w, d } = s;
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  const head = Math.min(0.08, d * 0.05);
  const pillows = w > 1.2 ? 2 : 1;
  const pw = (w - 0.16 - (pillows - 1) * 0.06) / pillows;
  const out: PlanShape[] = [
    { d: R(x0, y0, x1, y1, 0.04), s: 'body' },
    { d: R(x0, y0, x1, y0 + head, 0.02), s: 'dark' },
    { d: R(x0 + 0.04, y0 + head + 0.02, x1 - 0.04, y1 - 0.04, 0.05), s: 'soft' },
  ];
  for (let i = 0; i < pillows; i++) {
    const a = x0 + 0.08 + i * (pw + 0.06);
    out.push({ d: R(a, y0 + head + 0.07, a + pw, y0 + head + 0.07 + Math.min(0.4, d * 0.18), 0.08), s: 'body' });
  }
  const fold = y0 + d * 0.38;
  out.push({ d: R(x0 + 0.04, fold, x1 - 0.04, y1 - 0.04, 0.05), s: 'body' });
  out.push({ d: L(x0 + 0.04, fold + 0.1, x1 - 0.04, fold + 0.1), s: 'line' });
  return out;
}

const box = (s: Size, r = 0.02): PlanShape => ({ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2, r), s: 'body' });

function cabinet(s: Size, kind: 'tall' | 'mid' | 'low'): PlanShape[] {
  const { w, d } = s;
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  const out = [box(s, 0.01)];
  if (kind === 'tall') out.push({ d: L(x0, y0, x1, y1) + L(x1, y0, x0, y1), s: 'line' });
  else if (kind === 'mid') out.push({ d: L(x0, y1, x1, y0), s: 'line' });
  out.push({ d: L(x0, y1 - 0.03, x1, y1 - 0.03), s: 'line' });
  const doors = Math.max(1, Math.round(w / 0.5));
  for (let i = 1; i < doors; i++) out.push({ d: L(x0 + (w * i) / doors, y1 - 0.03, x0 + (w * i) / doors, y1), s: 'line' });
  return out;
}

function chair(s: Size): PlanShape[] {
  const { w, d } = s;
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
  return [
    { d: R(x0 + 0.02, y0 + 0.08, x1 - 0.02, y1, 0.05), s: 'body' },
    { d: R(x0, y0, x1, y0 + 0.08, 0.03), s: 'dark' },
  ];
}

function burners(s: Size): PlanShape[] {
  const { w, d } = s;
  const out: PlanShape[] = [box(s, 0.02), { d: R(-w / 2 + 0.03, -d / 2 + 0.03, w / 2 - 0.03, d / 2 - 0.03, 0.03), s: 'dark' }];
  const r = Math.min(w, d) * 0.15;
  for (const [u, v, k] of [[-0.25, -0.22, 1], [0.25, -0.22, 0.8], [-0.25, 0.22, 0.8], [0.25, 0.22, 1]]) {
    out.push({ d: E(u * w, v * d, r * k), s: 'line' }, { d: E(u * w, v * d, r * k * 0.5), s: 'line' });
  }
  return out;
}

// ---------- catalogue ----------
export const CATALOG: CatalogItem[] = [
  // Seating
  { id: 'sofa_2', name: 'Sofa, 2-seat', category: 'Seating', tags: ['couch', 'loveseat'], size: S(1.6, 0.9, 0.82), min: S(1.1, 0.7, 0.6), max: S(2.2, 1.2, 1.1), matches: ['sofa'], color: '#7f8c9a', plan: (s) => sofa(s, 2) },
  { id: 'sofa_3', name: 'Sofa, 3-seat', category: 'Seating', tags: ['couch'], size: S(2.2, 0.95, 0.82), min: S(1.6, 0.75, 0.6), max: S(3.2, 1.3, 1.1), matches: ['sofa'], color: '#7f8c9a', plan: (s) => sofa(s, 3) },
  { id: 'sofa_l', name: 'Sofa, L-shape', category: 'Seating', tags: ['couch', 'sectional', 'corner'], size: S(2.6, 1.7, 0.82), min: S(1.8, 1.3, 0.6), max: S(3.8, 3, 1.1), matches: ['sofa_l'], color: '#8a8f99', plan: sofaL },
  { id: 'armchair', name: 'Armchair', category: 'Seating', tags: ['chair', 'lounge'], size: S(0.85, 0.85, 0.85), min: S(0.6, 0.6, 0.6), max: S(1.2, 1.2, 1.2), matches: ['chair'], color: '#b08a6a', plan: (s) => sofa(s, 1) },
  { id: 'chair_dining', name: 'Dining chair', category: 'Seating', tags: ['chair'], size: S(0.45, 0.52, 0.88), min: S(0.35, 0.35, 0.7), max: S(0.65, 0.7, 1.15), matches: ['chair'], color: '#9b7653', plan: chair },
  { id: 'chair_office', name: 'Office chair', category: 'Seating', tags: ['chair', 'swivel', 'desk'], size: S(0.65, 0.65, 1.1), min: S(0.5, 0.5, 0.85), max: S(0.8, 0.8, 1.35), matches: ['chair_swivel'], color: '#2f3640', plan: (s) => {
    const r = Math.min(s.w, s.d) / 2;
    const star = [0, 1, 2, 3, 4].map((i) => { const a = (i / 5) * Math.PI * 2 - Math.PI / 2; return L(0, 0, Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98); }).join('');
    return [{ d: star, s: 'line' }, { d: E(0, 0.04 * s.d, r * 0.72), s: 'body' }, { d: R(-r * 0.7, -s.d / 2, r * 0.7, -s.d / 2 + 0.1, 0.05), s: 'dark' }];
  } },
  { id: 'stool', name: 'Stool', category: 'Seating', tags: ['bar', 'seat'], size: S(0.38, 0.38, 0.65), min: S(0.28, 0.28, 0.4), max: S(0.5, 0.5, 0.85), matches: ['chair'], color: '#9b7653', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'body' }, { d: E(0, 0, s.w * 0.3, s.d * 0.3), s: 'line' }] },
  // Tables
  { id: 'table_dining_rect', name: 'Dining table', category: 'Tables', tags: ['table', 'rectangular'], size: S(1.6, 0.9, 0.75), min: S(0.8, 0.6, 0.6), max: S(3.2, 1.4, 0.9), matches: ['table_dining'], color: '#b48a60', plan: (s) => [box(s, 0.03), { d: R(-s.w / 2 + 0.05, -s.d / 2 + 0.05, s.w / 2 - 0.05, s.d / 2 - 0.05, 0.02), s: 'line' }] },
  { id: 'table_dining_round', name: 'Round table', category: 'Tables', tags: ['table', 'round', 'dining'], size: S(1.1, 1.1, 0.75), min: S(0.6, 0.6, 0.6), max: S(1.8, 1.8, 0.9), matches: ['table_circ'], color: '#b48a60', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'body' }, { d: E(0, 0, s.w / 2 - 0.05, s.d / 2 - 0.05), s: 'line' }] },
  { id: 'table_coffee', name: 'Coffee table', category: 'Tables', tags: ['table', 'low'], size: S(1.1, 0.6, 0.42), min: S(0.5, 0.4, 0.25), max: S(1.8, 1.2, 0.55), matches: ['table_coffee'], color: '#8c6a4a', plan: (s) => [box(s, 0.05), { d: R(-s.w / 2 + 0.06, -s.d / 2 + 0.06, s.w / 2 - 0.06, s.d / 2 - 0.06, 0.03), s: 'glass' }] },
  { id: 'table_side', name: 'Side table', category: 'Tables', tags: ['table', 'small', 'end'], size: S(0.45, 0.45, 0.55), min: S(0.3, 0.3, 0.35), max: S(0.7, 0.7, 0.8), matches: ['table'], color: '#8c6a4a', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'body' }] },
  { id: 'desk', name: 'Desk', category: 'Tables', tags: ['table', 'office', 'work'], size: S(1.4, 0.7, 0.75), min: S(0.8, 0.45, 0.65), max: S(2.4, 1, 0.9), matches: ['table_other'], color: '#d8d2c8', plan: (s) => [box(s, 0.02), { d: R(s.w / 2 - Math.min(0.45, s.w * 0.33), -s.d / 2 + 0.03, s.w / 2 - 0.03, s.d / 2 - 0.03, 0.01), s: 'line' }] },
  // Beds
  { id: 'bed_single', name: 'Bed, single', category: 'Beds', tags: ['bed', '90'], size: S(0.95, 2.05, 0.95), min: S(0.8, 1.8, 0.3), max: S(1.2, 2.3, 1.2), matches: ['bed'], color: '#e9e4dc', plan: bed },
  { id: 'bed_double', name: 'Bed, double', category: 'Beds', tags: ['bed', '140'], size: S(1.45, 2.05, 0.95), min: S(1.2, 1.8, 0.3), max: S(1.7, 2.3, 1.2), matches: ['bed'], color: '#e9e4dc', plan: bed },
  { id: 'bed_queen', name: 'Bed, queen', category: 'Beds', tags: ['bed', '160', 'king'], size: S(1.65, 2.1, 0.95), min: S(1.5, 1.9, 0.3), max: S(2.2, 2.4, 1.2), matches: ['bed'], color: '#e9e4dc', plan: bed },
  { id: 'nightstand', name: 'Nightstand', category: 'Beds', tags: ['bedside', 'table'], size: S(0.45, 0.4, 0.5), min: S(0.3, 0.3, 0.3), max: S(0.7, 0.6, 0.8), color: '#b48a60', plan: (s) => [box(s, 0.02), { d: E(0, s.d / 2 - 0.06, 0.02), s: 'dark' }] },
  // Storage
  { id: 'wardrobe', name: 'Wardrobe', category: 'Storage', tags: ['closet', 'cabinet', 'tall'], size: S(1.2, 0.6, 2.1), min: S(0.5, 0.4, 1.5), max: S(3.5, 0.8, 2.6), matches: ['storage_wardrobe'], color: '#efebe5', plan: (s) => [...cabinet(s, 'tall'), { d: L(0, -s.d / 2 + 0.04, 0, s.d / 2 - 0.04), s: 'dash' }] },
  { id: 'dresser', name: 'Chest of drawers', category: 'Storage', tags: ['drawers', 'dresser', 'commode'], size: S(1.0, 0.5, 0.85), min: S(0.4, 0.35, 0.5), max: S(2, 0.7, 1.4), color: '#b48a60', plan: (s) => [box(s, 0.02), { d: L(-s.w / 2, s.d / 2 - 0.04, s.w / 2, s.d / 2 - 0.04), s: 'line' }] },
  { id: 'bookshelf', name: 'Bookshelf', category: 'Storage', tags: ['shelf', 'books', 'shelves'], size: S(0.9, 0.32, 1.9), min: S(0.4, 0.2, 0.6), max: S(3, 0.5, 2.6), matches: ['storage_shelf'], color: '#d9cbb4', plan: (s) => {
    const n = Math.max(1, Math.round(s.w / 0.4));
    const out: PlanShape[] = [box(s, 0.01)];
    for (let i = 1; i < n; i++) out.push({ d: L(-s.w / 2 + (s.w * i) / n, -s.d / 2, -s.w / 2 + (s.w * i) / n, s.d / 2), s: 'line' });
    out.push({ d: R(-s.w / 2 + 0.03, -s.d / 2 + 0.03, s.w / 2 - 0.03, s.d / 2 - 0.02, 0), s: 'line' });
    return out;
  } },
  { id: 'tv_unit', name: 'TV unit', category: 'Storage', tags: ['media', 'lowboard', 'console'], size: S(1.6, 0.42, 0.5), min: S(0.8, 0.3, 0.3), max: S(3, 0.6, 0.8), color: '#3a3f47', plan: (s) => cabinet(s, 'low') },
  { id: 'shelf_wall', name: 'Wall shelf', category: 'Storage', tags: ['shelf', 'floating'], size: S(0.9, 0.24, 0.04), min: S(0.3, 0.12, 0.02), max: S(3, 0.4, 0.3), elevation: 1.5, color: '#b48a60', plan: (s) => [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2), s: 'dash' }] },
  { id: 'cabinet_tall', name: 'Tall cabinet', category: 'Storage', tags: ['cabinet', 'storage', 'tall'], size: S(0.6, 0.45, 1.9), min: S(0.3, 0.25, 1.4), max: S(2, 0.8, 2.6), matches: ['storage_cabinet_tall'], color: '#efebe5', plan: (s) => cabinet(s, 'tall') },
  { id: 'cabinet_mid', name: 'Mid cabinet', category: 'Storage', tags: ['cabinet', 'sideboard', 'storage'], size: S(0.9, 0.45, 1.1), min: S(0.3, 0.25, 0.8), max: S(2.5, 0.8, 1.5), matches: ['storage_cabinet_mid'], color: '#efebe5', plan: (s) => cabinet(s, 'mid') },
  { id: 'cabinet_low', name: 'Low cabinet', category: 'Storage', tags: ['cabinet', 'sideboard', 'storage'], size: S(1.2, 0.45, 0.6), min: S(0.3, 0.25, 0.3), max: S(3, 0.8, 0.9), matches: ['storage_cabinet_low'], color: '#efebe5', plan: (s) => cabinet(s, 'low') },
  // Kitchen
  { id: 'kitchen_base', name: 'Base cabinets + counter', category: 'Kitchen', tags: ['kitchen', 'counter', 'worktop'], size: S(2.4, 0.62, 0.9), min: S(0.3, 0.5, 0.7), max: S(6, 1, 1), matches: ['storage_cabinet_low'], color: '#f1efea', plan: (s) => {
    const out: PlanShape[] = [box(s, 0.005), { d: L(-s.w / 2, s.d / 2 - 0.04, s.w / 2, s.d / 2 - 0.04), s: 'line' }];
    const n = Math.max(1, Math.round(s.w / 0.6));
    for (let i = 1; i < n; i++) out.push({ d: L(-s.w / 2 + (s.w * i) / n, s.d / 2 - 0.04, -s.w / 2 + (s.w * i) / n, s.d / 2), s: 'line' });
    return out;
  } },
  { id: 'kitchen_wall', name: 'Wall cabinets', category: 'Kitchen', tags: ['kitchen', 'upper', 'cabinet'], size: S(2.4, 0.35, 0.72), min: S(0.3, 0.25, 0.3), max: S(6, 0.5, 1.2), elevation: 1.45, color: '#f1efea', plan: (s) => [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2), s: 'dash' }, { d: L(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2), s: 'dash' }] },
  { id: 'kitchen_sink', name: 'Counter with sink', category: 'Kitchen', tags: ['kitchen', 'sink', 'counter'], size: S(1.2, 0.62, 0.9), min: S(0.5, 0.5, 0.7), max: S(3, 1, 1), matches: ['sink'], color: '#f1efea', plan: (s) => {
    const bw = Math.min(0.75, s.w * 0.6), bd = Math.min(0.42, s.d * 0.65);
    return [box(s, 0.005), { d: R(-bw / 2, -bd / 2 + 0.03, bw / 2, bd / 2 + 0.03, 0.05), s: 'glass' }, { d: E(0, -s.d / 2 + 0.07, 0.025), s: 'dark' }];
  } },
  { id: 'cooktop', name: 'Stove / cooktop', category: 'Kitchen', tags: ['kitchen', 'stove', 'hob', 'range'], size: S(0.6, 0.62, 0.9), min: S(0.45, 0.45, 0.7), max: S(1.2, 0.8, 1), matches: ['stove'], color: '#e8e8e8', plan: burners },
  { id: 'oven', name: 'Oven (tall unit)', category: 'Kitchen', tags: ['kitchen', 'oven'], size: S(0.6, 0.6, 1.45), min: S(0.45, 0.45, 0.45), max: S(1, 0.8, 2.3), matches: ['oven'], color: '#e8e8e8', plan: (s) => [box(s, 0.01), { d: R(-s.w / 2 + 0.06, s.d / 2 - 0.08, s.w / 2 - 0.06, s.d / 2 - 0.02), s: 'dark' }] },
  { id: 'fridge', name: 'Fridge', category: 'Kitchen', tags: ['kitchen', 'refrigerator', 'freezer'], size: S(0.6, 0.65, 1.85), min: S(0.45, 0.5, 0.8), max: S(1.2, 0.85, 2.2), matches: ['refrigerator'], color: '#e9ecef', plan: (s) => [box(s, 0.03), { d: L(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2 - 0.05), s: 'line' }, { d: L(-s.w / 2, s.d / 2 - 0.05, s.w / 2, s.d / 2 - 0.05), s: 'line' }] },
  { id: 'dishwasher', name: 'Dishwasher', category: 'Kitchen', tags: ['kitchen', 'appliance'], size: S(0.6, 0.6, 0.85), min: S(0.45, 0.5, 0.7), max: S(0.65, 0.7, 0.95), matches: ['dishwasher'], color: '#e8e8e8', plan: (s) => [box(s, 0.01), { d: L(-s.w / 2, s.d / 2 - 0.04, s.w / 2, s.d / 2 - 0.04), s: 'line' }, { d: R(-s.w * 0.3, -s.d * 0.3, s.w * 0.3, s.d * 0.2, 0.02), s: 'line' }] },
  { id: 'washer', name: 'Washer / dryer', category: 'Kitchen', tags: ['laundry', 'washing machine', 'dryer'], size: S(0.6, 0.6, 0.85), min: S(0.5, 0.45, 0.6), max: S(0.7, 0.75, 1.9), matches: ['washerDryer'], color: '#f4f5f7', plan: (s) => [box(s, 0.03), { d: E(0, 0.03 * s.d, Math.min(s.w, s.d) * 0.32), s: 'glass' }] },
  // Bathroom
  { id: 'bathtub', name: 'Bathtub', category: 'Bathroom', tags: ['bath', 'tub'], size: S(1.7, 0.75, 0.58), min: S(1.2, 0.6, 0.4), max: S(2.1, 1.2, 0.8), matches: ['bathtub'], color: '#f7f7f5', plan: (s) => [box(s, 0.04), { d: R(-s.w / 2 + 0.07, -s.d / 2 + 0.07, s.w / 2 - 0.07, s.d / 2 - 0.07, Math.min(0.25, s.d * 0.3)), s: 'glass' }, { d: E(-s.w / 2 + 0.2, 0, 0.025), s: 'dark' }] },
  { id: 'shower', name: 'Shower tray + glass', category: 'Bathroom', tags: ['shower', 'cabin'], size: S(0.9, 0.9, 2.0), min: S(0.7, 0.7, 1.8), max: S(1.8, 1.4, 2.3), matches: ['bathtub'], color: '#f7f7f5', plan: (s) => [box(s, 0.01), { d: L(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2) + L(s.w / 2, -s.d / 2, -s.w / 2, s.d / 2), s: 'line' }, { d: E(0, 0, 0.04), s: 'body' }, { d: L(-s.w / 2, s.d / 2, s.w / 2, s.d / 2), s: 'glass' }] },
  { id: 'toilet', name: 'Toilet', category: 'Bathroom', tags: ['wc', 'loo'], size: S(0.38, 0.65, 0.78), min: S(0.32, 0.5, 0.7), max: S(0.5, 0.8, 0.9), matches: ['toilet'], color: '#fbfbfb', plan: (s) => {
    const tank = Math.min(0.2, s.d * 0.3);
    return [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, -s.d / 2 + tank, 0.03), s: 'body' }, { d: E(0, -s.d / 2 + tank + (s.d - tank) / 2, s.w * 0.45, (s.d - tank) / 2), s: 'body' }, { d: E(0, -s.d / 2 + tank + (s.d - tank) / 2 + 0.02, s.w * 0.3, (s.d - tank) / 2 - 0.08), s: 'glass' }];
  } },
  { id: 'vanity', name: 'Washbasin + vanity', category: 'Bathroom', tags: ['sink', 'basin', 'vanity'], size: S(0.8, 0.48, 0.85), min: S(0.4, 0.35, 0.6), max: S(1.8, 0.65, 1), matches: ['sink'], color: '#f2efe9', plan: (s) => [box(s, 0.03), { d: E(0, 0.03, Math.min(0.26, s.w * 0.36), Math.min(0.17, s.d * 0.35)), s: 'glass' }, { d: E(0, -s.d / 2 + 0.06, 0.02), s: 'dark' }] },
  { id: 'mirror', name: 'Mirror', category: 'Bathroom', tags: ['mirror', 'wall'], size: S(0.7, 0.03, 0.9), min: S(0.2, 0.01, 0.2), max: S(2.5, 0.08, 2.2), elevation: 1.1, color: '#cfe3ea', plan: (s) => [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2), s: 'glass' }] },
  // Lighting
  { id: 'lamp_floor', name: 'Floor lamp', category: 'Lighting', tags: ['lamp', 'standing', 'light'], size: S(0.4, 0.4, 1.6), min: S(0.2, 0.2, 1), max: S(0.7, 0.7, 2.2), color: '#e9e1d3', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'body' }, { d: E(0, 0, s.w * 0.12), s: 'dark' }] },
  { id: 'lamp_table', name: 'Table lamp', category: 'Lighting', tags: ['lamp', 'desk', 'light'], size: S(0.3, 0.3, 0.5), min: S(0.12, 0.12, 0.2), max: S(0.5, 0.5, 0.9), elevation: 0, color: '#e9e1d3', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'body' }, { d: E(0, 0, s.w * 0.1), s: 'dark' }] },
  { id: 'lamp_ceiling', name: 'Ceiling lamp', category: 'Lighting', tags: ['pendant', 'light'], size: S(0.45, 0.45, 0.5), min: S(0.15, 0.15, 0.1), max: S(1.2, 1.2, 1.2), elevation: 1.9, color: '#e9e1d3', plan: (s) => [{ d: E(0, 0, s.w / 2, s.d / 2), s: 'dash' }, { d: L(-s.w / 2, 0, s.w / 2, 0) + L(0, -s.d / 2, 0, s.d / 2), s: 'dash' }] },
  // Decor
  { id: 'plant', name: 'Plant', category: 'Decor', tags: ['plant', 'green', 'pot'], size: S(0.5, 0.5, 1.1), min: S(0.15, 0.15, 0.15), max: S(1.5, 1.5, 2.5), color: '#4f7a4a', plan: (s) => {
    const r = Math.min(s.w, s.d) / 2;
    const leaves = Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * Math.PI * 2; return E(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.42); });
    return [{ d: leaves.join(''), s: 'soft' }, { d: E(0, 0, r * 0.35), s: 'body' }];
  } },
  { id: 'rug', name: 'Rug', category: 'Decor', tags: ['carpet', 'mat'], size: S(2.0, 1.4, 0.01), min: S(0.5, 0.4, 0.005), max: S(5, 5, 0.03), color: '#c9b79c', plan: (s) => [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2, 0.01), s: 'soft' }, { d: R(-s.w / 2 + 0.08, -s.d / 2 + 0.08, s.w / 2 - 0.08, s.d / 2 - 0.08), s: 'dash' }] },
  { id: 'radiator', name: 'Radiator', category: 'Decor', tags: ['heating', 'heater'], size: S(0.8, 0.1, 0.6), min: S(0.3, 0.05, 0.3), max: S(2.5, 0.2, 1.8), elevation: 0.12, color: '#f2f2f2', plan: (s) => {
    const n = Math.max(2, Math.round(s.w / 0.06));
    let d = '';
    for (let i = 1; i < n; i++) d += L(-s.w / 2 + (s.w * i) / n, -s.d / 2, -s.w / 2 + (s.w * i) / n, s.d / 2);
    return [box(s, 0.01), { d, s: 'line' }];
  } },
  { id: 'fireplace', name: 'Fireplace', category: 'Decor', tags: ['chimney', 'stove'], size: S(1.2, 0.45, 1.1), min: S(0.6, 0.3, 0.6), max: S(2.5, 1, 2.6), matches: ['fireplace'], color: '#d7d1c7', plan: (s) => [box(s, 0.01), { d: P(-s.w * 0.3, s.d / 2, -s.w * 0.2, -s.d * 0.1, s.w * 0.2, -s.d * 0.1, s.w * 0.3, s.d / 2), s: 'dark' }] },
  { id: 'tv', name: 'TV', category: 'Other', tags: ['television', 'screen'], size: S(1.25, 0.08, 0.72), min: S(0.5, 0.03, 0.3), max: S(2.4, 0.3, 1.4), matches: ['television'], elevation: 0.5, color: '#15171a', plan: (s) => [{ d: R(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2, 0.01), s: 'dark' }] },
  { id: 'stairs', name: 'Stairs', category: 'Other', tags: ['staircase', 'steps'], size: S(1.0, 3.0, 2.6), min: S(0.6, 1, 0.3), max: S(2.5, 6, 5), matches: ['stairs'], color: '#c8b496', plan: (s) => {
    const n = Math.max(3, Math.round(s.d / 0.26));
    let d = '';
    for (let i = 1; i < n; i++) d += L(-s.w / 2, -s.d / 2 + (s.d * i) / n, s.w / 2, -s.d / 2 + (s.d * i) / n);
    return [box(s, 0), { d, s: 'line' }, { d: L(0, s.d / 2 - 0.15, 0, -s.d / 2 + 0.2) + L(-0.1, -s.d / 2 + 0.35, 0, -s.d / 2 + 0.2, 0.1, -s.d / 2 + 0.35), s: 'line' }];
  } },
  { id: 'piano', name: 'Upright piano', category: 'Other', tags: ['music', 'keyboard'], size: S(1.5, 0.6, 1.25), min: S(1.2, 0.45, 0.9), max: S(1.8, 1.6, 1.5), color: '#1d1d1f', plan: (s) => [box(s, 0.02), { d: R(-s.w / 2 + 0.06, s.d / 2 - 0.22, s.w / 2 - 0.06, s.d / 2 - 0.05), s: 'body' }] },
  { id: 'box', name: 'Generic box', category: 'Other', tags: ['box', 'generic', 'object'], size: S(0.6, 0.6, 0.6), min: S(0.05, 0.05, 0.02), max: S(6, 6, 4), color: '#b8b2a7', plan: (s) => [box(s, 0.01), { d: L(-s.w / 2, -s.d / 2, s.w / 2, s.d / 2) + L(s.w / 2, -s.d / 2, -s.w / 2, s.d / 2), s: 'line' }] },
];

const byId = new Map(CATALOG.map((c) => [c.id, c]));
const customItems = new Map<string, CatalogItem>();

export function registerCustomItem(item: CatalogItem) {
  customItems.set(item.id, item);
}
export function unregisterCustomItem(id: string) {
  customItems.delete(id);
}
export function customCatalog(): CatalogItem[] {
  return [...customItems.values()];
}

export function getItem(id: string): CatalogItem {
  return byId.get(id) ?? customItems.get(id) ?? FALLBACK(id);
}

function FALLBACK(id: string): CatalogItem {
  return { ...byId.get('box')!, id, name: id.startsWith('user_') ? 'Custom model (missing)' : id };
}

/** Plan symbol of a custom/unknown item: a box with its name initial. */
export const customPlan = (s: Size): PlanShape[] => [
  box(s, 0.02),
  { d: R(-s.w / 2 + 0.03, -s.d / 2 + 0.03, s.w / 2 - 0.03, s.d / 2 - 0.03, 0.02), s: 'dash' },
];
