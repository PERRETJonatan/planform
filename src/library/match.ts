// Mapping from RoomPlan object categories (as they appear in GLB node names)
// to library items. Kept free of three.js so the importer worker and the
// legacy loader can use it.

export const ROOMPLAN_CATEGORIES = [
  'bathtub', 'bed', 'chair', 'dishwasher', 'fireplace', 'oven', 'refrigerator', 'sink', 'sofa',
  'stairs', 'storage', 'stove', 'table', 'television', 'toilet', 'washerDryer',
] as const;
export type RoomPlanCategory = (typeof ROOMPLAN_CATEGORIES)[number];

const CATEGORY_ALIASES: Record<string, RoomPlanCategory> = {
  bathtub: 'bathtub', bath: 'bathtub', tub: 'bathtub',
  bed: 'bed',
  chair: 'chair', seat: 'chair',
  dishwasher: 'dishwasher',
  fireplace: 'fireplace',
  oven: 'oven',
  refrigerator: 'refrigerator', fridge: 'refrigerator',
  sink: 'sink',
  sofa: 'sofa', couch: 'sofa',
  stairs: 'stairs', stair: 'stairs', staircase: 'stairs',
  storage: 'storage', cabinet: 'storage', shelf: 'storage', shelves: 'storage', wardrobe: 'storage',
  stove: 'stove', cooktop: 'stove', range: 'stove',
  table: 'table', desk: 'table',
  television: 'television', tv: 'television',
  toilet: 'toilet', wc: 'toilet',
  washerdryer: 'washerDryer', washer: 'washerDryer', dryer: 'washerDryer', washingmachine: 'washerDryer',
};

export interface ParsedScanName {
  /** Name without trailing index, lower-case with underscores (e.g. "storage_cabinet_tall2"). */
  base: string;
  category: RoomPlanCategory | null;
  /** Remaining tokens after the category (e.g. ["cabinet", "tall2"]). */
  subtype: string[];
  index: number | null;
}

/**
 * Tolerant parsing of object node names: case-insensitive, accepts '-', '_',
 * spaces or camelCase, and a missing index. "storage_cabinet_tall2_3",
 * "Storage-Cabinet-Tall2", "washerDryer_0" and "WasherDryer" all work.
 */
export function parseScanName(name: string): ParsedScanName {
  const snake = name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s\-.]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  let tokens = snake.split('_').filter(Boolean);
  let index: number | null = null;
  if (tokens.length > 1 && /^\d+$/.test(tokens[tokens.length - 1])) {
    index = parseInt(tokens.pop()!, 10);
  }
  const base = tokens.join('_');
  let category: RoomPlanCategory | null = null;
  let rest: string[] = tokens;
  // try 2-token joins first ("washer_dryer" → washerdryer)
  for (let n = Math.min(2, tokens.length); n >= 1 && !category; n--) {
    const key = tokens.slice(0, n).join('');
    if (CATEGORY_ALIASES[key]) { category = CATEGORY_ALIASES[key]; rest = tokens.slice(n); }
  }
  if (!category) {
    for (let i = 0; i < tokens.length && !category; i++) {
      if (CATEGORY_ALIASES[tokens[i]]) { category = CATEGORY_ALIASES[tokens[i]]; rest = tokens.slice(i + 1); }
    }
  }
  return { base, category, subtype: rest, index };
}

const has = (sub: string[], ...keys: string[]) => sub.some((t) => keys.some((k) => t.startsWith(k)));

/** Picks the best library item for a scanned object from category, sub-type and size. */
export function resolveLibraryId(
  category: RoomPlanCategory | null,
  subtype: string[],
  size: { w: number; d: number; h: number },
  roomType?: string,
): string {
  const { w, d, h } = size;
  switch (category) {
    case 'bed':
      return w < 1.15 ? 'bed_single' : w < 1.5 ? 'bed_double' : 'bed_queen';
    case 'sofa':
      if (has(subtype, 'l', 'lshape', 'l_shape', 'sectional', 'corner') || (d > 1.3 && w > 1.8)) return 'sofa_l';
      if (w < 1.05) return 'armchair';
      return w < 1.75 ? 'sofa_2' : 'sofa_3';
    case 'chair':
      if (has(subtype, 'swivel', 'office')) return 'chair_office';
      if (has(subtype, 'stool') || (h < 0.8 && !has(subtype, 'back'))) return 'stool';
      if (w > 0.68 || has(subtype, 'arm') && w > 0.6 && h < 1.0 && d > 0.65) return 'armchair';
      return 'chair_dining';
    case 'table':
      if (has(subtype, 'coffee') || h < 0.55) return 'table_coffee';
      if (has(subtype, 'circ', 'round', 'oval') || Math.abs(w - d) < 0.08) return w < 0.65 ? 'table_side' : 'table_dining_round';
      if (has(subtype, 'desk', 'office')) return 'desk';
      if (w < 0.65 && d < 0.65) return 'table_side';
      if (has(subtype, 'dining')) return 'table_dining_rect';
      return d < 0.72 ? 'desk' : 'table_dining_rect';
    case 'storage':
      if (has(subtype, 'shelf', 'shelves', 'bookcase')) return h < 0.5 ? 'shelf_wall' : 'bookshelf';
      if (has(subtype, 'wardrobe')) return 'wardrobe';
      if (has(subtype, 'tall') || h > 1.5) return w > 0.9 && d > 0.5 && h > 1.8 ? 'wardrobe' : 'cabinet_tall';
      if (has(subtype, 'mid') || h > 0.95) return 'cabinet_mid';
      if (has(subtype, 'low')) return roomType === 'kitchen' ? 'kitchen_base' : 'cabinet_low';
      return h > 0.6 ? 'cabinet_mid' : 'cabinet_low';
    case 'television': return 'tv';
    case 'refrigerator': return 'fridge';
    case 'oven': return 'oven';
    case 'stove': return 'cooktop';
    case 'dishwasher': return 'dishwasher';
    case 'sink': return roomType === 'bathroom' || roomType === 'wc' ? 'vanity' : 'kitchen_sink';
    case 'bathtub': return d > 0.95 && w < 1.3 ? 'shower' : 'bathtub';
    case 'toilet': return 'toilet';
    case 'washerDryer': return 'washer';
    case 'fireplace': return 'fireplace';
    case 'stairs': return 'stairs';
    default: return 'box';
  }
}
