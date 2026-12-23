// Library thumbnails: rendered offscreen with one shared WebGL renderer, one at
// a time, cached in memory and in IndexedDB (keyed by id + catalogue version).
import * as THREE from 'three';
import { buildItem } from './models';
import { getItem } from './catalog';
import { cacheGet, cacheSet } from '../persistence/idb';

const VERSION = 3; // bump when the procedural models change
const SIZE = 160;
const mem = new Map<string, string>();
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
const queue: { id: string; resolve: (url: string | null) => void }[] = [];
let busy = false;

function setup() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#6b6256', 1.4));
  const key = new THREE.DirectionalLight('#fff6e8', 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  camera = new THREE.PerspectiveCamera(28, 1, 0.01, 100);
}

export function thumbnail(id: string): Promise<string | null> {
  const hit = mem.get(id);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => { queue.push({ id, resolve }); pump(); });
}

export const cachedThumb = (id: string) => mem.get(id) ?? null;
export const dropThumb = (id: string) => mem.delete(id);

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift()!;
    const key = `thumb:${VERSION}:${job.id}`;
    let url = mem.get(job.id) ?? (getItem(job.id).custom ? undefined : await cacheGet<string>(key));
    if (!url) {
      try {
        url = render(job.id);
        if (!getItem(job.id).custom) void cacheSet(key, url);
      } catch { url = undefined; }
      await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
    }
    if (url) mem.set(job.id, url);
    job.resolve(url ?? null);
  }
  busy = false;
}

function render(id: string): string {
  if (!renderer) setup();
  const it = getItem(id);
  const obj = buildItem(id, it.size);
  scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  const r = Math.max(0.05, box.getSize(new THREE.Vector3()).length() / 2);
  const dir = new THREE.Vector3(0.75, 0.62, 1).normalize();
  const dist = r / Math.sin((camera.fov * Math.PI) / 360) * 1.02;
  camera.position.copy(c).addScaledVector(dir, dist);
  camera.lookAt(c);
  camera.near = dist / 50; camera.far = dist * 4;
  camera.updateProjectionMatrix();
  renderer!.render(scene, camera);
  const url = renderer!.domElement.toDataURL('image/png');
  scene.remove(obj);
  return url;
}
