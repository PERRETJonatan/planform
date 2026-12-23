// Loading side of the importer: bytes → three.js scene → scan items → plan.
// Runs inside the import worker (and on the main thread as a fallback / in tests).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { unzipSync } from 'fflate';
import { classifyNode } from './rules';
import { extractPlan, type ScanItem } from './extract';
import type { PlanDoc } from '../model/types';
import type { ImportReport } from './types';

export interface PipelineResult { doc: PlanDoc; report: ImportReport; rawGlb: ArrayBuffer | null }

const GLB_MAGIC = 0x46546c67;

export async function importScanBuffer(buffer: ArrayBuffer, fileName: string): Promise<PipelineResult> {
  const lower = fileName.toLowerCase();
  let glb: ArrayBuffer | null = null;
  let gltfJson: Record<string, any> | null = null;
  let resources = new Map<string, Uint8Array>();
  if (lower.endsWith('.zip')) {
    let files: Record<string, Uint8Array>;
    try { files = unzipSync(new Uint8Array(buffer)); } catch { throw new Error('This .zip archive could not be read.'); }
    const names = Object.keys(files).filter((n) => !n.startsWith('__MACOSX/'));
    const glbName = names.find((n) => n.toLowerCase().endsWith('.glb'));
    const gltfName = names.find((n) => n.toLowerCase().endsWith('.gltf'));
    if (glbName) glb = files[glbName].slice().buffer;
    else if (gltfName) {
      gltfJson = JSON.parse(new TextDecoder().decode(files[gltfName]));
      const dir = gltfName.includes('/') ? gltfName.slice(0, gltfName.lastIndexOf('/') + 1) : '';
      for (const n of names) resources.set(n.startsWith(dir) ? n.slice(dir.length) : n, files[n]);
    } else throw new Error(`No .glb or .gltf file inside this .zip (found: ${names.slice(0, 6).join(', ') || 'nothing'}). Export the scan as GLB from Polycam.`);
  } else if (new DataView(buffer).byteLength >= 12 && new DataView(buffer).getUint32(0, true) === GLB_MAGIC) {
    glb = buffer;
  } else {
    try { gltfJson = JSON.parse(new TextDecoder().decode(buffer)); } catch { throw new Error('This file is neither a binary GLB nor a glTF JSON file.'); }
  }

  let root: THREE.Object3D;
  let generator: string | undefined;
  if (glb) {
    const stripped = stripGlb(glb);
    generator = stripped.generator;
    root = await parseGltf(stripped.buffer);
  } else {
    generator = gltfJson!.asset?.generator;
    stripJson(gltfJson!);
    // resolve external buffers from the zip as data: URIs
    for (const b of gltfJson!.buffers ?? []) {
      if (b.uri && !b.uri.startsWith('data:')) {
        const bytes = resources.get(decodeURIComponent(b.uri));
        if (!bytes) throw new Error(`The glTF file refers to "${b.uri}", which is missing. Drop the Polycam .zip (or a .glb) instead.`);
        b.uri = `data:application/octet-stream;base64,${toBase64(bytes)}`;
      }
    }
    root = await parseGltf(new TextEncoder().encode(JSON.stringify(gltfJson)).buffer as ArrayBuffer);
  }
  const items = collectItems(root);
  const { doc, report } = extractPlan(items, fileName.replace(/^.*[\\/]/, ''), generator);
  return { doc, report, rawGlb: glb && lower.endsWith('.zip') ? glb : null };
}

function parseGltf(buf: ArrayBuffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(buf, '', (g) => resolve(g.scene), (e) => reject(new Error(`The 3D file could not be parsed: ${(e as unknown as Error)?.message ?? e}`)));
  });
}

/** Walk the scene: the first classified ancestor owns all meshes below it. Matrices are baked. */
export function collectItems(root: THREE.Object3D): ScanItem[] {
  root.updateMatrixWorld(true);
  const items: ScanItem[] = [];
  const v = new THREE.Vector3();
  const visit = (o: THREE.Object3D) => {
    // A node holding other (non-mesh) nodes is a container whatever its name:
    // Polycam wraps the whole scan in "Floor_1" → Walls/Openings/Floors/… groups.
    // (A multi-primitive node only holds meshes, so it stays one item.)
    const container = o !== root && !(o as THREE.Mesh).isMesh && o.children.some((c) => !(c as THREE.Mesh).isMesh && classifyNode(c.name) !== 'ignore');
    const cls = o === root || container ? 'group' : classifyNode(o.name);
    if (cls === 'group' || cls === 'ignore') {
      for (const c of o.children) visit(c);
      return;
    }
    const pos: number[] = [];
    const index: number[] = [];
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.attributes?.position) return;
      const p = m.geometry.attributes.position;
      const base = pos.length / 3;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        pos.push(v.x, v.y, v.z);
      }
      const idx = m.geometry.index;
      if (idx) for (let i = 0; i < idx.count; i++) index.push(base + idx.getX(i));
      else for (let i = 0; i < p.count; i++) index.push(base + i);
    });
    const e = o.matrixWorld.elements;
    const sx = Math.hypot(e[0], e[1], e[2]) || 1;
    items.push({ name: o.name, cls, pos, index, xAxis: [e[0] / sx, e[1] / sx, e[2] / sx] });
  };
  visit(root);
  return items;
}

/** Remove textures/images from a GLB (we never need them, and decoding them needs the DOM). */
function stripGlb(buf: ArrayBuffer): { buffer: ArrayBuffer; generator?: string } {
  const dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) return { buffer: buf };
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const generator = json.asset?.generator;
  if (!stripJson(json)) return { buffer: buf, generator };
  const rest = new Uint8Array(buf, 20 + jsonLen);
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (jsonBytes.length % 4)) % 4;
  const padded = new Uint8Array(jsonBytes.length + pad).fill(0x20);
  padded.set(jsonBytes);
  jsonBytes = padded;
  const total = 12 + 8 + jsonBytes.length + rest.length;
  const out = new Uint8Array(total);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, GLB_MAGIC, true);
  odv.setUint32(4, 2, true);
  odv.setUint32(8, total, true);
  odv.setUint32(12, jsonBytes.length, true);
  odv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.set(rest, 20 + jsonBytes.length);
  return { buffer: out.buffer, generator };
}

function stripJson(json: Record<string, any>): boolean {
  if (!json.textures && !json.images) return false;
  delete json.textures; delete json.images; delete json.samplers;
  for (const m of json.materials ?? []) {
    delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture;
    if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
    delete m.extensions;
  }
  if (json.extensionsUsed) json.extensionsUsed = json.extensionsUsed.filter((x: string) => !/texture|basisu|webp|ktx/i.test(x));
  if (json.extensionsRequired) json.extensionsRequired = json.extensionsRequired.filter((x: string) => !/texture|basisu|webp|ktx/i.test(x));
  return true;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
