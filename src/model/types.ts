// Planform document model. The document is the single source of truth; it is
// a plain, immutable JSON object. All coordinates are metres, the plan lives in
// the X/Z plane (glTF convention: Y is up). On screen +X is right, +Z is down.

export const SCHEMA_VERSION = 1;

export type Pt = [number, number]; // [x, z]
export interface V2 { x: number; z: number }
export interface V3 { x: number; y: number; z: number }

export interface Level { id: number; name: string; elevation: number }

export interface WallNode { id: string; x: number; z: number; level?: number }

export interface Wall {
  id: string;
  a: string; // node id
  b: string; // node id
  thickness: number;
  height: number;
  level?: number;
  sourceScanNode?: string;
}

export type OpeningKind = 'door' | 'window' | 'opening' | 'sliding';

export interface Opening {
  id: string;
  wallId: string;
  kind: OpeningKind;
  /** Distance from the wall's `a` node to the opening centre, along the wall. */
  offset: number;
  width: number;
  bottom: number; // sill (0 for doors)
  top: number; // head
  /** Which jamb carries the hinge, relative to the wall direction a→b. */
  hinge: 'start' | 'end';
  /** Which side of the wall the leaf swings to (left/right of a→b). */
  swing: 'left' | 'right';
  sourceScanNode?: string;
}

export type RoomType =
  | 'living' | 'bedroom' | 'kitchen' | 'dining' | 'bathroom' | 'wc' | 'hallway'
  | 'office' | 'closet' | 'laundry' | 'storage' | 'balcony' | 'other';

export type FloorMaterial = 'oak' | 'walnut' | 'ash' | 'tile' | 'stone' | 'carpet' | 'concrete';

export interface Room {
  id: string;
  name: string;
  type: RoomType;
  /** Interior outline (inside wall faces), counter-clockwise or clockwise. */
  poly: Pt[];
  floorMaterial?: FloorMaterial;
  color?: string;
  labelOffset?: V2;
  level?: number;
  sourceScanNode?: string;
}

export interface Furniture {
  id: string;
  libraryId: string;
  /** Footprint centre; y is the base elevation above the floor. */
  position: V3;
  rotationY: number; // radians, counter-clockwise seen from above
  size: { w: number; d: number; h: number };
  color?: string;
  flipX?: boolean;
  level?: number;
  sourceScanNode?: string;
}

export type DeviceKind =
  | 'ceiling_light' | 'lamp' | 'led_strip' | 'sensor' | 'camera' | 'speaker'
  | 'lock' | 'switch' | 'plug' | 'custom';

export interface Device {
  id: string;
  kind: DeviceKind;
  name: string;
  position: V3;
  roomId?: string;
  /** True when the room was set by hand and must not follow the position. */
  roomLocked?: boolean;
  groupId?: string;
  color?: string; // lights
  intensity?: number; // lights, 0..3 (relative)
  on?: boolean; // lights
  points?: V2[]; // LED strips: polyline (position.y is the mounting height)
  level?: number;
}

export interface DeviceGroup { id: string; name: string }

export interface TextLabel { id: string; text: string; position: V2; size: number; level?: number }

export interface Dimension { id: string; a: V2; b: V2; offset: number; level?: number }

export interface Underlay {
  src: string; // data URL
  x: number; // world position of the image's top-left corner
  z: number;
  metersPerPixel: number;
  widthPx: number;
  heightPx: number;
  opacity: number;
}

/** Raw scan footprints kept for the "raw scan" overlay layer. */
export interface ScanOverlay {
  walls: Pt[][];
  furniture: { node: string; corners: Pt[]; y: [number, number] }[];
  floors: { node: string; poly: Pt[] }[];
}

export interface DocMeta {
  name: string;
  createdAt: string;
  sourceFile?: string;
  importedAt?: string;
  scannerApp?: string;
}

export interface PlanDoc {
  schemaVersion: number;
  units: 'm';
  meta: DocMeta;
  levels: Level[];
  nodes: WallNode[];
  walls: Wall[];
  openings: Opening[];
  rooms: Room[];
  furniture: Furniture[];
  devices: Device[];
  deviceGroups: DeviceGroup[];
  labels: TextLabel[];
  dimensions: Dimension[];
  underlay?: Underlay;
  scan?: ScanOverlay;
}

export type SelKind = 'wall' | 'node' | 'opening' | 'room' | 'furniture' | 'device' | 'label' | 'dimension';
export interface SelItem { kind: SelKind; id: string }

export const ROOM_TYPES: { id: RoomType; label: string }[] = [
  { id: 'living', label: 'Living room' },
  { id: 'bedroom', label: 'Bedroom' },
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'dining', label: 'Dining room' },
  { id: 'bathroom', label: 'Bathroom' },
  { id: 'wc', label: 'WC' },
  { id: 'hallway', label: 'Hallway' },
  { id: 'office', label: 'Office' },
  { id: 'closet', label: 'Closet' },
  { id: 'laundry', label: 'Laundry' },
  { id: 'storage', label: 'Storage' },
  { id: 'balcony', label: 'Balcony' },
  { id: 'other', label: 'Other' },
];

export const FLOOR_MATERIALS: { id: FloorMaterial; label: string }[] = [
  { id: 'oak', label: 'Oak planks' },
  { id: 'walnut', label: 'Walnut planks' },
  { id: 'ash', label: 'Light ash' },
  { id: 'tile', label: 'Ceramic tiles' },
  { id: 'stone', label: 'Stone' },
  { id: 'carpet', label: 'Carpet' },
  { id: 'concrete', label: 'Concrete' },
];

export const DEVICE_KINDS: { id: DeviceKind; label: string; light?: boolean }[] = [
  { id: 'ceiling_light', label: 'Ceiling light', light: true },
  { id: 'lamp', label: 'Lamp / bulb', light: true },
  { id: 'led_strip', label: 'LED strip', light: true },
  { id: 'sensor', label: 'Sensor' },
  { id: 'camera', label: 'Camera' },
  { id: 'speaker', label: 'Speaker / voice' },
  { id: 'lock', label: 'Lock' },
  { id: 'switch', label: 'Switch' },
  { id: 'plug', label: 'Plug' },
  { id: 'custom', label: 'Custom' },
];

export const isLightKind = (k: DeviceKind) => k === 'ceiling_light' || k === 'lamp' || k === 'led_strip';

export function defaultRoomMaterial(t: RoomType): FloorMaterial {
  if (t === 'bathroom' || t === 'wc' || t === 'laundry') return 'tile';
  if (t === 'kitchen') return 'stone';
  if (t === 'balcony') return 'concrete';
  return 'oak';
}
