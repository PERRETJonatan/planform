// A small, realistic 2-bedroom flat generated in code, so the app can be
// demoed without a scan. ~10 × 8.4 m, seven rooms, furnished, with devices.
import type { Device, DeviceKind, Furniture, PlanDoc, Pt, RoomType } from './types';
import { defaultRoomMaterial } from './types';
import { addWall, assignDeviceRooms, emptyDoc, uid } from './ops';
import { attachOpening } from './legacy';
import { detectRooms } from '../geometry/rooms';
import { centroid, pointInPolygon } from '../geometry/polygon';
import { getItem } from '../library/catalog';

const EXT = { thickness: 0.2, height: 2.6 };
const INT = { thickness: 0.1, height: 2.6 };
const PI = Math.PI;

export function sampleApartment(): PlanDoc {
  const d = emptyDoc('Sample apartment');
  const W = (pts: number[], t = INT) => {
    for (let i = 0; i + 3 < pts.length; i += 2) addWall(d, [pts[i], pts[i + 1]], [pts[i + 2], pts[i + 3]], t);
  };
  // exterior
  W([0, 0, 5, 0, 10, 0, 10, 4, 10, 5.2, 10, 8.4, 7.2, 8.4, 5, 8.4, 3, 8.4, 0, 8.4, 0, 4, 0, 0], EXT);
  // interior partitions
  W([5, 0, 5, 4]);
  W([0, 4, 3, 4, 5, 4, 10, 4]);
  W([3, 4, 3, 8.4]);
  W([5, 5.2, 7.2, 5.2, 10, 5.2]);
  W([5, 5.2, 5, 8.4]);
  W([7.2, 5.2, 7.2, 8.4]);

  const op = (a: Pt, b: Pt, kind: 'door' | 'window' | 'opening', y: [number, number], hinge: 'start' | 'end' = 'start', swing: 'left' | 'right' = 'left') => {
    const o = attachOpening(d, a, b, y, kind);
    if (o) { o.hinge = hinge; o.swing = swing; }
  };
  const DOOR: [number, number] = [0, 2.05];
  op([3.55, 8.4], [4.45, 8.4], 'door', DOOR, 'start', 'left'); // entrance
  op([3.3, 4], [4.7, 4], 'opening', [0, 2.1]); // living ↔ hall
  op([3, 4.4], [3, 5.2], 'door', DOOR, 'end', 'right'); // kitchen
  op([5.4, 4], [6.2, 4], 'door', DOOR, 'start', 'left'); // bedroom 1
  op([5.65, 5.2], [6.4, 5.2], 'door', DOOR, 'end', 'right'); // bathroom
  op([7.6, 5.2], [8.4, 5.2], 'door', DOOR, 'start', 'right'); // bedroom 2
  // windows
  op([3.0, 0], [4.6, 0], 'window', [0.9, 2.25]);
  op([0, 2.8], [0, 1.2], 'window', [0.9, 2.25]);
  op([6.7, 0], [8.3, 0], 'window', [0.9, 2.25]);
  op([10, 1.3], [10, 2.7], 'window', [0.9, 2.25]);
  op([0, 7.0], [0, 5.8], 'window', [1.05, 2.25]);
  op([6.4, 8.4], [5.8, 8.4], 'window', [1.45, 2.1]);
  op([10, 6.2], [10, 7.4], 'window', [0.9, 2.25]);
  op([9.2, 8.4], [8.0, 8.4], 'window', [0.9, 2.25]);

  // rooms from the wall graph, named by where they are
  const names: { at: Pt; name: string; type: RoomType }[] = [
    { at: [2.5, 2], name: 'Living room', type: 'living' },
    { at: [7.5, 2], name: 'Bedroom', type: 'bedroom' },
    { at: [1.5, 6], name: 'Kitchen', type: 'kitchen' },
    { at: [4, 6.5], name: 'Hallway', type: 'hallway' },
    { at: [6.1, 6.8], name: 'Bathroom', type: 'bathroom' },
    { at: [8.6, 6.8], name: 'Kids room', type: 'bedroom' },
  ];
  for (const f of detectRooms(d)) {
    const hit = names.find((n) => pointInPolygon(n.at, f.interior));
    const type = hit?.type ?? 'other';
    d.rooms.push({ id: uid('r'), name: hit?.name ?? 'Room', type, poly: f.interior, floorMaterial: defaultRoomMaterial(type) });
  }

  const F = (libraryId: string, x: number, z: number, rot = 0, size?: Partial<Furniture['size']>, y?: number) => {
    const it = getItem(libraryId);
    d.furniture.push({
      id: uid('f'), libraryId, position: { x, y: y ?? it.elevation ?? 0, z }, rotationY: rot,
      size: { ...it.size, ...size },
    });
  };
  // living
  F('rug', 1.8, 2.25, 0, { w: 2.6, d: 1.7 });
  F('tv_unit', 1.8, 0.31, 0, { w: 1.8 });
  F('tv', 1.8, 0.24, 0, { w: 1.3 }, 0.5);
  F('sofa_3', 1.8, 3.42, PI);
  F('table_coffee', 1.8, 2.3);
  F('armchair', 3.75, 2.2, -PI / 2);
  F('plant', 4.55, 0.55);
  F('lamp_floor', 0.4, 3.55);
  F('table_side', 0.42, 2.9);
  // bedroom
  F('bed_queen', 6.12, 2.0, PI / 2);
  F('nightstand', 5.33, 0.86, PI / 2);
  F('nightstand', 5.33, 3.14, PI / 2);
  F('wardrobe', 8.95, 3.6, PI, { w: 1.8 });
  F('desk', 7.5, 0.46, 0, { w: 1.3, d: 0.65 });
  F('chair_office', 7.5, 1.12, PI);
  // kitchen
  F('kitchen_base', 0.41, 4.6, PI / 2, { w: 0.9 });
  F('dishwasher', 0.41, 5.35, PI / 2);
  F('kitchen_sink', 0.41, 6.25, PI / 2, { w: 1.2 });
  F('cooktop', 0.41, 7.15, PI / 2);
  F('fridge', 0.44, 7.95, PI / 2);
  F('kitchen_wall', 0.28, 5.5, PI / 2, { w: 2.0 });
  F('table_dining_round', 1.95, 6.85, 0, { w: 0.95, d: 0.95 });
  F('chair_dining', 1.95, 6.08, PI);
  F('chair_dining', 1.95, 7.62);
  F('chair_dining', 2.72, 6.85, -PI / 2);
  // hall
  F('cabinet_low', 3.24, 7.3, PI / 2, { w: 1.1, d: 0.38, h: 0.9 });
  F('cabinet_tall', 4.75, 6.6, -PI / 2, { w: 1.0, d: 0.4, h: 2.1 });
  // bathroom
  F('bathtub', 6.1, 7.92, PI);
  F('toilet', 6.83, 6.35, -PI / 2);
  F('vanity', 5.29, 6.5, PI / 2);
  F('mirror', 5.07, 6.5, PI / 2, {}, 1.15);
  F('washer', 6.8, 5.56, 0);
  // kids room
  F('bed_single', 9.42, 6.3, 0);
  F('nightstand', 9.6, 7.6, -PI / 2, { w: 0.4 });
  F('bookshelf', 7.41, 7.4, PI / 2);
  F('dresser', 8.65, 8.06, PI, { w: 0.9 });
  F('rug', 8.3, 6.6, 0, { w: 1.2, d: 0.8 });

  // devices
  const D = (kind: DeviceKind, name: string, x: number, y: number, z: number, extra: Partial<Device> = {}) => {
    const dev: Device = { id: uid('dev'), kind, name, position: { x, y, z }, ...extra };
    d.devices.push(dev);
    return dev;
  };
  for (const r of d.rooms) {
    if (r.type === 'bathroom') continue;
    const [cx, cz] = centroid(r.poly);
    // keep the fixture clear of the room label in the plan
    D('ceiling_light', `${r.name} ceiling`, r.type === 'hallway' ? 4 : cx, 2.55, r.type === 'hallway' ? 6.4 : cz + 0.75, { color: '#ffd9a8', intensity: 1, on: r.type !== 'bedroom' });
  }
  D('ceiling_light', 'Bathroom spots', 6.1, 2.55, 6.0, { color: '#fff4e6', intensity: 0.9, on: true });
  const g = { id: uid('grp'), name: 'Floor lamp' };
  d.deviceGroups.push(g);
  D('lamp', 'Candle bulb 1', 0.33, 1.52, 3.5, { groupId: g.id, color: '#ffc27a', intensity: 0.6, on: true });
  D('lamp', 'Candle bulb 2', 0.46, 1.58, 3.6, { groupId: g.id, color: '#ffc27a', intensity: 0.6, on: true });
  D('lamp', 'Candle bulb 3', 0.43, 1.46, 3.47, { groupId: g.id, color: '#ffc27a', intensity: 0.6, on: true });
  D('led_strip', 'Under-cabinet LED', 0.55, 1.4, 4.6, { color: '#fff1d6', intensity: 0.8, on: true, points: [{ x: 0.55, z: 4.55 }, { x: 0.55, z: 6.45 }] });
  D('sensor', 'Hall motion', 3.15, 2.3, 8.2);
  D('camera', 'Entrance camera', 4.85, 2.35, 8.2);
  D('lock', 'Front door lock', 4.3, 1.0, 8.24);
  D('speaker', 'Living speaker', 4.6, 0.6, 3.6);
  D('sensor', 'Bathroom humidity', 7.0, 2.2, 7.9);
  D('switch', 'Living switch', 3.15, 1.1, 4.12);
  D('plug', 'TV plug', 2.85, 0.3, 0.15);
  assignDeviceRooms(d);

  d.labels.push({ id: uid('lbl'), text: 'Entrance', position: { x: 4.0, z: 9.05 }, size: 0.22 });
  return d;
}
