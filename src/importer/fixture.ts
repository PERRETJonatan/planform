// A synthetic RoomPlan-style scene, used by the importer tests and to make the
// e2e fixture. Two rooms (6 × 4 m): a bedroom and a bathroom, split by an
// interior wall; slab floors; a joint filler; a door, a window; furniture.
import * as THREE from 'three';

let meshNodes = false;

function box(name: string, w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0): THREE.Object3D {
  if (meshNodes) {
    // Polycam style: the named node carries the mesh itself
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial());
    m.name = name;
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    return m;
  }
  // node with transform → child mesh
  const node = new THREE.Object3D();
  node.name = name;
  node.position.set(x, y, z);
  node.rotation.y = rotY;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial());
  mesh.name = `${name}_mesh`;
  node.add(mesh);
  return node;
}

/**
 * `polycam`: wrap everything like Polycam does (Polycam › Floor_1 › Walls, Openings, Floors, …,
 * with meshes on the named nodes). `openDoorway`: the bedroom ↔ bathroom door is a 1 m gap in the
 * interior wall with no door object, as scanners often leave it.
 */
export function syntheticScanScene(opts: { floorY?: number; polycam?: boolean; openDoorway?: boolean } = {}): THREE.Scene {
  const y0 = opts.floorY ?? -1.2; // scanners put the origin at the phone, not the floor
  const H = 2.5, T = 0.1;
  meshNodes = !!opts.polycam;
  const root = new THREE.Scene();
  const scene = new THREE.Group();
  const walls = new THREE.Group(); walls.name = 'Walls';
  // exterior 6 × 4, centred at (3, 2); walls stop at the corners (scanner style)
  walls.add(box('Wall_0', 6, H, T, 3, y0 + H / 2, 0));
  walls.add(box('Wall_1', 6, H, T, 3, y0 + H / 2, 4));
  walls.add(box('wall-2', 4, H, T, 0, y0 + H / 2, 2, Math.PI / 2));
  walls.add(box('WALL3', 4.04, H, T, 6.01, y0 + H / 2, 2, Math.PI / 2 + 0.01)); // slightly off: gets squared up
  if (opts.openDoorway) {
    walls.add(box('Wall_4', 2.5, H, T, 4, y0 + H / 2, 1.25, Math.PI / 2));
    walls.add(box('Wall_5', 0.5, H, T, 4, y0 + H / 2, 3.75, Math.PI / 2));
  } else walls.add(box('Wall', 4, H, T, 4, y0 + H / 2, 2, Math.PI / 2)); // interior, no index
  walls.add(box('Joint_0', T, H, T, 0, y0 + H / 2, 0));
  scene.add(walls);
  const doors = new THREE.Group(); doors.name = 'Doors';
  if (!opts.openDoorway) doors.add(box('Door_0', 0.85, 2.05, 0.05, 4, y0 + 1.025, 3, Math.PI / 2)); // bedroom ↔ bathroom
  doors.add(box('Door_1', 0.9, 2.05, 0.05, 1.5, y0 + 1.025, 4)); // entrance into bedroom
  scene.add(doors);
  scene.add(box('Window_0', 1.2, 1.3, 0.05, 2, y0 + 0.9 + 0.65, 0));
  // floors: thick slabs (top at y0)
  scene.add(box('Floor_Bedroom', 4, 0.2, 4, 2, y0 - 0.1, 2));
  scene.add(box('Floor_Other_1', 2, 0.2, 4, 5, y0 - 0.1, 2));
  scene.add(box('Ceiling_0', 6, 0.05, 4, 3, y0 + H, 2));
  // furniture
  scene.add(box('Bed_0', 1.6, 0.6, 2.05, 1.5, y0 + 0.3, 1.5, 0));
  scene.add(box('Storage_Cabinet_Tall_0', 1.0, 2.0, 0.6, 3.3, y0 + 1, 0.4));
  scene.add(box('Toilet_0', 0.4, 0.8, 0.7, 5.6, y0 + 0.4, 1));
  scene.add(box('Bathtub_0', 0.75, 0.55, 1.7, 5.55, y0 + 0.275, 3.1));
  scene.add(box('Mysterything_0', 0.3, 0.3, 0.3, 2, y0 + 0.15, 3)); // unknown: ignored
  if (opts.polycam) {
    const floor1 = new THREE.Group(); floor1.name = 'Floor_1'; // a container, despite its name
    floor1.add(scene);
    scene.name = 'Objects';
    const polycam = new THREE.Group(); polycam.name = 'Polycam';
    polycam.add(floor1);
    root.add(polycam);
  } else {
    for (const c of [...scene.children]) root.add(c);
  }
  meshNodes = false;
  return root;
}
