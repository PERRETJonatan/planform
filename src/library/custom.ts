// User-supplied furniture models (.glb), stored in IndexedDB and registered
// alongside the procedural catalogue. The model is scaled to the item's size.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { signal } from '@preact/signals';
import { registerCustomItem, unregisterCustomItem, customPlan, type Category, type Size } from './catalog';
import { registerCustomBuilder } from './models';
import { cacheGet, cacheSet, deleteBlob, getBlob, putBlob } from '../persistence/idb';
import { uid } from '../model/ops';

interface CustomMeta { id: string; name: string; category: Category; size: Size }
const LIST_KEY = 'customItems';
const scenes = new Map<string, THREE.Object3D>();
/** Bumped whenever the set of custom items changes (the library panel re-renders). */
export const customVersion = signal(0);

async function parse(buf: ArrayBuffer): Promise<THREE.Object3D> {
  const g = await new GLTFLoader().parseAsync(buf, '');
  const root = g.scene;
  root.updateMatrixWorld(true);
  // normalise: centre the footprint on the origin, base at y = 0, unit box
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const wrap = new THREE.Group();
  root.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  wrap.add(root);
  wrap.userData.native = { w: size.x || 1, d: size.z || 1, h: size.y || 1 };
  wrap.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return wrap;
}

function register(meta: CustomMeta, model: THREE.Object3D) {
  scenes.set(meta.id, model);
  registerCustomItem({
    id: meta.id, name: meta.name, category: meta.category, tags: ['custom', 'my models'], size: meta.size,
    min: { w: 0.05, d: 0.05, h: 0.02 }, max: { w: 10, d: 10, h: 5 }, plan: customPlan, custom: true,
  });
  registerCustomBuilder(meta.id, (s) => {
    const src = scenes.get(meta.id)!;
    const n = src.userData.native as Size;
    const g = new THREE.Group();
    const inner = src.clone(true);
    inner.scale.set(s.w / n.w, s.h / n.h, s.d / n.d);
    g.add(inner);
    return g;
  });
}

export async function loadCustomItems() {
  const list = (await cacheGet<CustomMeta[]>(LIST_KEY)) ?? [];
  for (const meta of list) {
    try {
      const blob = await getBlob(`custom:${meta.id}`);
      if (!blob) continue;
      register(meta, await parse(await blob.arrayBuffer()));
    } catch (e) { console.warn('custom model failed to load', meta.name, e); }
  }
  customVersion.value++;
}

export async function addCustomModel(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let model: THREE.Object3D;
  try { model = await parse(buf); } catch (e) { throw new Error(`"${file.name}" could not be read as a GLB model: ${(e as Error).message}`); }
  const n = model.userData.native as Size;
  // models are often authored in cm or mm: bring absurd sizes back to metres
  const maxDim = Math.max(n.w, n.d, n.h);
  const k = maxDim > 50 ? 0.001 : maxDim > 5 ? 0.01 : 1;
  const r = (v: number) => Math.round(v * k * 1000) / 1000;
  const meta: CustomMeta = { id: uid('user'), name: file.name.replace(/\.(glb|gltf)$/i, ''), category: 'Other', size: { w: r(n.w), d: r(n.d), h: r(n.h) } };
  await putBlob(`custom:${meta.id}`, new Blob([buf], { type: 'model/gltf-binary' }));
  const list = (await cacheGet<CustomMeta[]>(LIST_KEY)) ?? [];
  await cacheSet(LIST_KEY, [...list, meta]);
  register(meta, model);
  customVersion.value++;
  return meta.id;
}

export async function removeCustomModel(id: string) {
  const list = (await cacheGet<CustomMeta[]>(LIST_KEY)) ?? [];
  await cacheSet(LIST_KEY, list.filter((m) => m.id !== id));
  await deleteBlob(`custom:${id}`);
  scenes.delete(id);
  unregisterCustomItem(id);
  customVersion.value++;
}
