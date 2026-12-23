// Application state: the document (single source of truth) with undo/redo
// built on immutable snapshots (immer gives structural sharing, so a history
// entry costs only what changed), plus UI state as signals.
import { signal, computed, batch } from '@preact/signals';
import { produce } from 'immer';
import type { DeviceKind, PlanDoc, SelItem } from '../model/types';
import { emptyDoc } from '../model/ops';

export const doc = signal<PlanDoc>(emptyDoc());
const past: { doc: PlanDoc; label: string }[] = [];
const future: { doc: PlanDoc; label: string }[] = [];
const MAX_HISTORY = 300;
export const historyTick = signal(0);
export const canUndo = computed(() => (historyTick.value, past.length > 0));
export const canRedo = computed(() => (historyTick.value, future.length > 0));
export const undoLabel = computed(() => (historyTick.value, past[past.length - 1]?.label ?? ''));
export const redoLabel = computed(() => (historyTick.value, future[future.length - 1]?.label ?? ''));

/** Applies an undoable edit. Returns whatever the recipe returns. */
export function apply<T = void>(label: string, recipe: (d: PlanDoc) => T): T {
  let result!: T;
  const base = txBase ?? doc.value;
  const next = produce(doc.value, (d) => { result = recipe(d as PlanDoc) as T; });
  if (next !== doc.value) {
    if (!txBase) pushHistory(base, label);
    doc.value = next;
  }
  return result;
}

function pushHistory(prev: PlanDoc, label: string) {
  past.push({ doc: prev, label });
  if (past.length > MAX_HISTORY) past.shift();
  future.length = 0;
  historyTick.value++;
}

// ---- transactions (drags): live preview without history entries ----
let txBase: PlanDoc | null = null;
export const inTransaction = () => txBase !== null;
export function beginTx() { txBase = doc.value; }
export function txBaseDoc(): PlanDoc { return txBase ?? doc.value; }
/** Re-applies the recipe to the transaction's base document. */
export function previewTx(recipe: (d: PlanDoc, base: PlanDoc) => void) {
  if (!txBase) return;
  const base = txBase;
  doc.value = produce(base, (d) => { recipe(d as PlanDoc, base); });
}
export function commitTx(label: string) {
  if (!txBase) return;
  if (doc.value !== txBase) pushHistory(txBase, label);
  txBase = null;
}
export function cancelTx() {
  if (!txBase) return;
  doc.value = txBase;
  txBase = null;
}

export function undo() {
  const e = past.pop();
  if (!e) return;
  future.push({ doc: doc.value, label: e.label });
  doc.value = e.doc;
  historyTick.value++;
  pruneSelection();
}
export function redo() {
  const e = future.pop();
  if (!e) return;
  past.push({ doc: doc.value, label: e.label });
  doc.value = e.doc;
  historyTick.value++;
  pruneSelection();
}

/** Replaces the whole document (open / new / import). */
export function loadDoc(d: PlanDoc, opts: { undoable?: boolean; label?: string } = {}) {
  batch(() => {
    if (opts.undoable) pushHistory(doc.value, opts.label ?? 'Replace plan');
    else { past.length = 0; future.length = 0; historyTick.value++; }
    doc.value = d;
    selection.value = [];
  });
}

// ---- selection ----
export const selection = signal<SelItem[]>([]);
export const hovered = signal<SelItem | null>(null);
export const isSelected = (k: SelItem['kind'], id: string) => selection.value.some((s) => s.kind === k && s.id === id);
export function select(items: SelItem[], additive = false) {
  if (!additive) { selection.value = items; return; }
  const cur = selection.value.slice();
  for (const it of items) {
    const i = cur.findIndex((s) => s.kind === it.kind && s.id === it.id);
    if (i >= 0) cur.splice(i, 1);
    else cur.push(it);
  }
  selection.value = cur;
}
function pruneSelection() {
  const d = doc.value;
  const exists = (s: SelItem) => {
    switch (s.kind) {
      case 'wall': return d.walls.some((x) => x.id === s.id);
      case 'node': return d.nodes.some((x) => x.id === s.id);
      case 'opening': return d.openings.some((x) => x.id === s.id);
      case 'room': return d.rooms.some((x) => x.id === s.id);
      case 'furniture': return d.furniture.some((x) => x.id === s.id);
      case 'device': return d.devices.some((x) => x.id === s.id);
      case 'label': return d.labels.some((x) => x.id === s.id);
      case 'dimension': return d.dimensions.some((x) => x.id === s.id);
    }
  };
  const next = selection.value.filter(exists);
  if (next.length !== selection.value.length) selection.value = next;
}

// ---- tools ----
export type ToolId = 'select' | 'wall' | 'room' | 'door' | 'window' | 'opening' | 'furniture' | 'device' | 'measure' | 'text' | 'calibrate';
export const tool = signal<ToolId>('select');
export const roomToolMode = signal<'polygon' | 'detect'>('polygon');
export const deviceKind = signal<DeviceKind>('ceiling_light');
export const furnitureToPlace = signal<string>('sofa_3');
export const wallDefaults = signal({ thickness: 0.12, height: 2.5 });

// ---- UI / view state (persisted) ----
export type LayerId = 'walls' | 'rooms' | 'openings' | 'furniture' | 'devices' | 'labels' | 'underlay' | 'scan';
export interface LayerState { visible: boolean; locked: boolean }
export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'walls', label: 'Walls' }, { id: 'rooms', label: 'Rooms' }, { id: 'openings', label: 'Doors & windows' },
  { id: 'furniture', label: 'Furniture' }, { id: 'devices', label: 'Devices' }, { id: 'labels', label: 'Labels & dimensions' },
  { id: 'underlay', label: 'Underlay image' }, { id: 'scan', label: 'Raw scan' },
];

interface Prefs {
  theme: 'dark' | 'light';
  viewMode: 'split' | '2d' | '3d';
  splitRatio: number;
  style3d: 'model' | 'hologram';
  wallHeight3d: number; // metres; ≥ 2.4 means full height
  ceilings: boolean;
  timeOfDay: number; // hours
  furnitureMode: 'library' | 'scan';
  autoDim: boolean;
  snapping: boolean;
  grid: boolean;
  layers: Record<LayerId, LayerState>;
  rightPanel: 'inspector' | 'library' | 'layers';
}
const defaultPrefs: Prefs = {
  theme: 'dark', viewMode: 'split', splitRatio: 0.56, style3d: 'model', wallHeight3d: 1.05, ceilings: false,
  timeOfDay: 15, furnitureMode: 'library', autoDim: false, snapping: true, grid: true, rightPanel: 'inspector',
  layers: Object.fromEntries(LAYERS.map((l) => [l.id, { visible: l.id !== 'scan', locked: false }])) as Record<LayerId, LayerState>,
};
function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem('planform.prefs') ?? '{}');
    return { ...defaultPrefs, ...raw, layers: { ...defaultPrefs.layers, ...(raw.layers ?? {}) } };
  } catch { return defaultPrefs; }
}
export const prefs = signal<Prefs>(loadPrefs());
export function setPrefs(p: Partial<Prefs>) {
  prefs.value = { ...prefs.value, ...p };
  try { localStorage.setItem('planform.prefs', JSON.stringify(prefs.value)); } catch { /* private mode */ }
}
export function setLayer(id: LayerId, s: Partial<LayerState>) {
  setPrefs({ layers: { ...prefs.value.layers, [id]: { ...prefs.value.layers[id], ...s } } });
}
export const layerVisible = (id: LayerId) => prefs.value.layers[id].visible;
export const layerLocked = (id: LayerId) => prefs.value.layers[id].locked || !prefs.value.layers[id].visible;

// ---- app-level ----
export const screen = signal<'start' | 'editor'>('start');
export const projectId = signal<string | null>(null);
export const dialog = signal<null | { kind: 'shortcuts' } | { kind: 'importReport'; report: import('../importer/types').ImportReport } | { kind: 'export' } | { kind: 'error'; title: string; message: string; details?: string[] }>(null);
export const busy = signal<string | null>(null);
/** Set by the 3D view so exports can grab the current frame. */
export const view3dApi = signal<null | { snapshot: (scale: number) => Promise<Blob | null>; exportGlb: () => Promise<Blob>; focus: (s: SelItem) => void }>(null);

export interface Toast { id: number; text: string; kind: 'info' | 'success' | 'error' }
export const toasts = signal<Toast[]>([]);
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3200) {
  const t = { id: ++toastId, text, kind };
  toasts.value = [...toasts.value, t];
  setTimeout(() => { toasts.value = toasts.value.filter((x) => x.id !== t.id); }, ms);
}

/** Numeric entry overlay (type a length with a wall selected or while drawing). */
export const numericEntry = signal<null | { value: string; label: string; mode?: 'wall' | 'chain' | 'calibrate' }>(null);

/** Pending scan import result waiting for the room naming step. */
export const rawScanUrl = signal<string | null>(null);

/** Physical keys currently held (for walk mode etc.). */
export const keysDown = new Set<string>();
