// Classification of scan nodes by NAME ONLY (scanner materials are unnamed).
// One table of rules, tried in order: extend it when a new scanner app shows
// up. Matching is case-insensitive, accepts '-', '_' or spaces, camelCase, and
// a missing index ("Wall_3", "wall-3", "Wall", "WALL3" all match `wall`).
import { parseScanName } from '../library/match';

export type NodeClass =
  | 'wall' | 'joint' | 'door' | 'window' | 'opening' | 'floor' | 'floorTransition' | 'floorWhole' | 'ceiling'
  | 'object' | 'group' | 'ignore';

export interface Rule {
  cls: NodeClass;
  /** Tested against the normalised name: lower-case, separators → '_', trailing index removed. */
  test: RegExp;
  note?: string;
}

export const RULES: Rule[] = [
  // group nodes (containers) — recognised so we can report the structure
  { cls: 'group', test: /^(walls|doors|windows|openings|floors|ceilings|appliances|fixtures|furniture|objects|polycam|roomplan|scene|root|structure|surfaces)$/ },
  { cls: 'joint', test: /^(joint|wall_?joint|corner)$/, note: 'filler pieces where walls meet; part of walls' },
  { cls: 'wall', test: /^(wall|walls_?\d*|wall_?segment|curved_?wall)$/ },
  { cls: 'door', test: /^(door|doorway|door_?open(ed)?|door_?closed|sliding_?door)$/ },
  { cls: 'window', test: /^(window|windows_?\d*)$/ },
  { cls: 'opening', test: /^(opening|open(ing)?_?space|archway|arch)$/ },
  { cls: 'floorTransition', test: /^floor_?transition$/ },
  { cls: 'floorWhole', test: /^floor$/ }, // "Floor_1" (index stripped) — the whole floor
  { cls: 'floor', test: /^floor_.+$/ }, // "Floor_Bedroom", "Floor_Other_1" …
  { cls: 'ceiling', test: /^ceiling(_.+)?$/ },
  { cls: 'ignore', test: /^(camera|light|sun|mesh|node|object_?mesh|texture|material|polycam_?mesh|scan_?mesh)$/ },
];

/** Lower-case, unify separators, split camelCase, strip a trailing numeric index. */
export function normaliseName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s\-.]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .replace(/_?\d+$/, '');
}

export function classifyNode(name: string): NodeClass {
  if (!name) return 'ignore';
  const n = normaliseName(name);
  for (const r of RULES) if (r.test.test(n)) return r.cls;
  // floors keep their index-less room names: "Floor_Other_1" normalises to "floor_other"
  if (parseScanName(name).category) return 'object';
  return 'ignore';
}

/** Room label from a floor node name: "Floor_Living_Room" → "Living Room", "Floor_Other_2" → "Other 2". */
export function floorRoomName(name: string): string {
  const raw = name.replace(/^floor[\s_\-]*/i, '');
  return raw.replace(/[_\-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().replace(/\b\w/g, (c) => c.toUpperCase()) || 'Room';
}

export function detectScannerApp(nodeNames: string[], generator?: string): string {
  const g = (generator ?? '').toLowerCase();
  if (nodeNames.some((n) => /^polycam/i.test(n)) || g.includes('polycam')) return 'Polycam';
  if (g.includes('roomplan') || g.includes('3d scanner') || g.includes('scaniverse')) return generator!;
  if (nodeNames.some((n) => /^(wall|floor)_/i.test(n))) return 'RoomPlan-based scanner';
  return generator || 'unknown';
}
