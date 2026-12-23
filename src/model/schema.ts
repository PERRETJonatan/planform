import { z } from 'zod';
import { SCHEMA_VERSION, type PlanDoc } from './types';
import { fromLegacy, isLegacy } from './legacy';

const num = z.number().refine(Number.isFinite, 'must be a finite number');
const pt = z.tuple([num, num]);
const v2 = z.object({ x: num, z: num });
const v3 = z.object({ x: num, y: num, z: num });
const level = z.number().int().optional();

const roomType = z.enum(['living', 'bedroom', 'kitchen', 'dining', 'bathroom', 'wc', 'hallway', 'office', 'closet', 'laundry', 'storage', 'balcony', 'other']);
const floorMaterial = z.enum(['oak', 'walnut', 'ash', 'tile', 'stone', 'carpet', 'concrete']);
const deviceKind = z.enum(['ceiling_light', 'lamp', 'led_strip', 'sensor', 'camera', 'speaker', 'lock', 'switch', 'plug', 'custom']);

export const planDocSchema = z.object({
  schemaVersion: z.number().int(),
  units: z.literal('m'),
  meta: z.object({
    name: z.string(),
    createdAt: z.string(),
    sourceFile: z.string().optional(),
    importedAt: z.string().optional(),
    scannerApp: z.string().optional(),
  }),
  levels: z.array(z.object({ id: z.number().int(), name: z.string(), elevation: num })).default([{ id: 0, name: 'Ground floor', elevation: 0 }]),
  nodes: z.array(z.object({ id: z.string(), x: num, z: num, level })),
  walls: z.array(z.object({
    id: z.string(), a: z.string(), b: z.string(),
    thickness: num.refine((v) => v > 0 && v < 2, 'wall thickness must be between 0 and 2 m'),
    height: num.refine((v) => v > 0 && v < 20, 'wall height must be between 0 and 20 m'),
    level, sourceScanNode: z.string().optional(),
  })),
  openings: z.array(z.object({
    id: z.string(), wallId: z.string(), kind: z.enum(['door', 'window', 'opening', 'sliding']),
    offset: num, width: num.refine((v) => v > 0, 'opening width must be positive'), bottom: num, top: num,
    hinge: z.enum(['start', 'end']).default('start'), swing: z.enum(['left', 'right']).default('left'),
    sourceScanNode: z.string().optional(),
  })),
  rooms: z.array(z.object({
    id: z.string(), name: z.string(), type: roomType, poly: z.array(pt).min(3, 'a room needs at least 3 points'),
    floorMaterial: floorMaterial.optional(), color: z.string().optional(), labelOffset: v2.optional(), level,
    sourceScanNode: z.string().optional(),
  })),
  furniture: z.array(z.object({
    id: z.string(), libraryId: z.string(), position: v3, rotationY: num,
    size: z.object({ w: num, d: num, h: num }), color: z.string().optional(), flipX: z.boolean().optional(),
    level, sourceScanNode: z.string().optional(),
  })).default([]),
  devices: z.array(z.object({
    id: z.string(), kind: deviceKind, name: z.string(), position: v3, roomId: z.string().optional(),
    roomLocked: z.boolean().optional(), groupId: z.string().optional(), color: z.string().optional(),
    intensity: num.optional(), on: z.boolean().optional(), points: z.array(v2).optional(), level,
  })).default([]),
  deviceGroups: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  labels: z.array(z.object({ id: z.string(), text: z.string(), position: v2, size: num, level })).default([]),
  dimensions: z.array(z.object({ id: z.string(), a: v2, b: v2, offset: num, level })).default([]),
  underlay: z.object({
    src: z.string(), x: num, z: num, metersPerPixel: num, widthPx: num, heightPx: num, opacity: num,
  }).optional(),
  scan: z.object({
    walls: z.array(z.array(pt)),
    furniture: z.array(z.object({ node: z.string(), corners: z.array(pt), y: pt })),
    floors: z.array(z.object({ node: z.string(), poly: z.array(pt) })),
  }).optional(),
});

export class PlanValidationError extends Error {
  constructor(message: string, public details: string[] = []) {
    super(message);
  }
}

/**
 * Migrates any supported input to the current schema and validates it.
 * Accepts: Planform JSON (schemaVersion ≤ current) and the legacy compact JSON.
 */
export function loadPlan(input: unknown, sourceName?: string): PlanDoc {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new PlanValidationError('This file is not a plan: expected a JSON object.');
  }
  let obj = input as Record<string, unknown>;
  if (isLegacy(obj)) {
    obj = fromLegacy(obj, sourceName) as unknown as Record<string, unknown>;
  }
  if (typeof obj.schemaVersion !== 'number') {
    throw new PlanValidationError('This JSON is neither a Planform plan nor a legacy compact plan (no "schemaVersion", no "rooms"/"walls").');
  }
  if (obj.schemaVersion > SCHEMA_VERSION) {
    throw new PlanValidationError(`This plan was saved by a newer Planform (schema v${obj.schemaVersion}; this app reads up to v${SCHEMA_VERSION}).`);
  }
  obj = migrate(obj);
  const res = planDocSchema.safeParse(obj);
  if (!res.success) {
    const details = res.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new PlanValidationError('The plan file is damaged or incomplete.', details);
  }
  const doc = res.data as PlanDoc;
  // referential integrity
  const nodeIds = new Set(doc.nodes.map((n) => n.id));
  const bad = doc.walls.filter((w) => !nodeIds.has(w.a) || !nodeIds.has(w.b));
  if (bad.length) throw new PlanValidationError('The plan file is damaged.', bad.slice(0, 5).map((w) => `wall ${w.id} points to a missing node`));
  const wallIds = new Set(doc.walls.map((w) => w.id));
  doc.openings = doc.openings.filter((o) => wallIds.has(o.wallId));
  return doc;
}

/** Step-wise migrations: index i upgrades schema v(i) to v(i+1). */
const MIGRATIONS: ((o: Record<string, unknown>) => Record<string, unknown>)[] = [
  // v0 → v1: pre-release drafts stored furniture rotation in degrees as `rotation`.
  (o) => {
    const f = (o.furniture as any[] | undefined)?.map((x) =>
      x && x.rotationY === undefined && typeof x.rotation === 'number'
        ? { ...x, rotationY: (x.rotation * Math.PI) / 180, rotation: undefined }
        : x,
    );
    return { ...o, furniture: f ?? [], schemaVersion: 1 };
  },
];

export function migrate(o: Record<string, unknown>): Record<string, unknown> {
  let cur = o;
  let v = cur.schemaVersion as number;
  while (v < SCHEMA_VERSION) {
    cur = MIGRATIONS[v](cur);
    v = cur.schemaVersion as number;
  }
  return cur;
}
