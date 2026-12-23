// The live 3D preview: a pure renderer of the document. Rebuilds only what
// changed (per-entity keys), renders on demand ("Model") or at ~30 fps
// ("Hologram", paused while the tab is hidden).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Device, PlanDoc, Pt, SelItem } from '../model/types';
import { isLightKind } from '../model/types';
import { indexDoc, wallPieces } from '../geometry/walls';
import { bbox, interiorPoint, polygonArea, pointInPolygon } from '../geometry/polygon';
import { buildWall, buildFloor, buildFurniture, buildDeviceBody, buildCeiling, buildExportModel, HOLO, type Style } from './build';
import { glowTexture } from './textures';
import { classifyNode } from '../importer/rules';

export interface ViewSettings {
  style: Style;
  wallHeight: number; // ≥ 2.4 → full height
  ceilings: boolean;
  timeOfDay: number;
  furnitureMode: 'library' | 'scan';
  rawScanUrl: string | null;
  theme: 'dark' | 'light';
}

type Entry = { key: unknown; obj: THREE.Object3D };
export type CameraMode = 'iso' | 'top' | 'walk' | 'orbit';

export class Viewer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(25, 1, 0.05, 500);
  controls: OrbitControls;
  pivot = new THREE.Group(); // rotates in hologram mode
  floors = new THREE.Group();
  walls = new THREE.Group();
  furniture = new THREE.Group();
  devices = new THREE.Group();
  lights = new THREE.Group();
  extras = new THREE.Group(); // ceilings, holo effects
  helpers = new THREE.Group();
  hemi = new THREE.HemisphereLight('#dfe9ff', '#5d5042', 0.8);
  sun = new THREE.DirectionalLight('#fff3e0', 2.2);
  private cache = { walls: new Map<string, Entry>(), floors: new Map<string, Entry>(), furniture: new Map<string, Entry>(), devices: new Map<string, Entry>() };
  private doc: PlanDoc | null = null;
  private settings: ViewSettings | null = null;
  private selection: SelItem[] = [];
  private renderQueued = false;
  private holoTimer = 0;
  private holoStart = performance.now();
  private scanPlane: THREE.Group | null = null;
  private rawScan: { url: string; objects: THREE.Object3D[] } | null = null;
  private rawLoading: string | null = null;
  private bounds = { minX: 0, minZ: 0, maxX: 6, maxZ: 6 };
  mode: CameraMode = 'iso';
  userMoved = false; // once the user orbits, resizes no longer refit the camera
  walk = { yaw: 0, pitch: 0, active: false };
  onLabels: ((labels: { id: string; x: number; y: number; name: string; area: string; visible: boolean }[]) => void) | null = null;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.addEventListener('change', () => this.requestRender());
    this.controls.addEventListener('start', () => { this.userMoved = true; });
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.pivot);
    this.pivot.add(this.floors, this.walls, this.furniture, this.devices, this.lights, this.extras, this.helpers);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.holoTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private onVisibility = () => { if (!document.hidden && this.settings?.style === 'hologram') this.startHolo(); };

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    if (!this.userMoved && this.doc && this.mode !== 'walk') { this.fitTimer && clearTimeout(this.fitTimer); this.fitTimer = window.setTimeout(() => this.setCamera(this.mode), 30); }
    this.requestRender();
  }
  private fitTimer = 0;
  private boundsKey = '';

  requestRender() {
    if (this.renderQueued || this.disposed) return;
    this.renderQueued = true;
    requestAnimationFrame(() => { this.renderQueued = false; this.render(); });
  }

  render() {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
    this.emitLabels();
  }

  // ---------- sync with the document ----------
  update(doc: PlanDoc, s: ViewSettings, selection: SelItem[]) {
    const styleChanged = !this.settings || this.settings.style !== s.style || this.settings.theme !== s.theme;
    const firstDoc = !this.doc;
    if (styleChanged) this.clearAll();
    this.doc = doc;
    const prevSettings = this.settings;
    this.settings = s;
    this.selection = selection;
    const full = s.wallHeight >= 2.4;
    const cap = full ? null : s.wallHeight;
    const idx = indexDoc(doc);
    const holo = s.style === 'hologram';

    // background & lighting
    this.scene.background = new THREE.Color(holo ? '#02060b' : s.theme === 'dark' ? '#14171c' : '#e9ecef');
    this.renderer.shadowMap.enabled = !holo;
    this.hemi.visible = !holo;
    this.sun.visible = !holo;

    // walls
    const seenW = new Set<string>();
    for (const w of doc.walls) {
      const h = cap === null ? w.height : Math.min(w.height, cap);
      const pieces = wallPieces(w, idx, h);
      const key = JSON.stringify([pieces, s.style]);
      seenW.add(w.id);
      this.sync(this.cache.walls, this.walls, w.id, key, () => buildWall(w, idx, h, s.style));
    }
    this.prune(this.cache.walls, this.walls, seenW);

    // floors
    const litRooms = new Set<string>();
    if (holo) for (const d of doc.devices) if (isLightKind(d.kind) && d.on !== false && d.roomId) litRooms.add(d.roomId);
    const seenF = new Set<string>();
    for (const r of doc.rooms) {
      seenF.add(r.id);
      const lit = litRooms.has(r.id);
      this.sync(this.cache.floors, this.floors, r.id, [r, s.style, lit], () => buildFloor(r, s.style, lit));
    }
    this.prune(this.cache.floors, this.floors, seenF);

    // furniture (library models, or the raw scan mesh)
    const useScan = s.furnitureMode === 'scan' && !!s.rawScanUrl;
    this.furniture.visible = !useScan;
    const seenU = new Set<string>();
    if (!useScan) {
      for (const f of doc.furniture) {
        seenU.add(f.id);
        this.sync(this.cache.furniture, this.furniture, f.id, [f, s.style, cap], () => buildFurniture(f, s.style, cap) ?? new THREE.Group());
      }
    }
    this.prune(this.cache.furniture, this.furniture, useScan ? new Set(this.cache.furniture.keys()) : seenU);
    this.syncRawScan(useScan ? s.rawScanUrl : null, cap);

    // devices + lights
    const seenD = new Set<string>();
    for (const d of doc.devices) {
      seenD.add(d.id);
      this.sync(this.cache.devices, this.devices, d.id, [d, s.style], () => buildDeviceBody(d, s.style));
    }
    this.prune(this.cache.devices, this.devices, seenD);
    this.rebuildLights(doc.devices, holo);

    // extras: ceilings, holo plane
    this.extras.clear();
    if (s.ceilings && full && !holo) for (const r of doc.rooms) {
      const h = Math.max(...doc.walls.map((w) => w.height), 2.5);
      this.extras.add(buildCeiling(r, h));
    }
    const pts: Pt[] = [...doc.nodes.map((n) => [n.x, n.z] as Pt), ...doc.rooms.flatMap((r) => r.poly)];
    this.bounds = pts.length ? bbox(pts) : { minX: 0, minZ: 0, maxX: 6, maxZ: 6 };
    if (holo) this.buildHoloExtras(cap ?? Math.max(2.5, ...doc.walls.map((w) => w.height)));
    else this.scanPlane = null;

    this.setSun(s.timeOfDay);
    this.updateHelpers();
    const bk = [this.bounds.minX, this.bounds.minZ, this.bounds.maxX, this.bounds.maxZ].map((v) => v.toFixed(1)).join(',');
    const boundsChanged = bk !== this.boundsKey;
    this.boundsKey = bk;
    if (firstDoc) this.setCamera('iso');
    else if (boundsChanged && !this.userMoved && this.mode !== 'walk') this.setCamera(this.mode);
    else if (prevSettings?.style !== s.style) this.requestRender();
    if (holo) this.startHolo();
    else cancelAnimationFrame(this.holoTimer);
    this.requestRender();
  }

  private sync(cache: Map<string, Entry>, parent: THREE.Object3D, id: string, key: unknown, build: () => THREE.Object3D) {
    const e = cache.get(id);
    const same = e && (Array.isArray(key) && Array.isArray(e.key) ? key.length === e.key.length && key.every((k, i) => k === (e.key as unknown[])[i]) : e.key === key);
    if (same) return;
    if (e) { parent.remove(e.obj); disposeTree(e.obj); }
    const obj = build();
    parent.add(obj);
    cache.set(id, { key, obj });
  }

  private prune(cache: Map<string, Entry>, parent: THREE.Object3D, keep: Set<string>) {
    for (const [id, e] of cache) if (!keep.has(id)) { parent.remove(e.obj); disposeTree(e.obj); cache.delete(id); }
  }

  private clearAll() {
    for (const [k, c] of Object.entries(this.cache)) {
      const parent = (this as any)[k] as THREE.Object3D;
      for (const e of c.values()) { parent.remove(e.obj); disposeTree(e.obj); }
      c.clear();
    }
  }

  private rebuildLights(devs: Device[], holo: boolean) {
    for (const c of [...this.lights.children]) { this.lights.remove(c); (c as THREE.PointLight).dispose?.(); }
    if (holo) return;
    const on = devs.filter((d) => isLightKind(d.kind) && d.on !== false);
    const ranked = on.slice().sort((a, b) => (b.intensity ?? 1) - (a.intensity ?? 1));
    const shadowIds = new Set(ranked.slice(0, 6).map((d) => d.id));
    const glow = glowTexture();
    for (const d of on) {
      const col = new THREE.Color(d.color ?? '#ffd29a');
      const k = d.intensity ?? 1;
      let p: THREE.Vector3;
      if (d.kind === 'led_strip' && d.points?.length) {
        const mx = d.points.reduce((s, q) => s + q.x, 0) / d.points.length, mz = d.points.reduce((s, q) => s + q.z, 0) / d.points.length;
        p = new THREE.Vector3(mx, d.position.y, mz);
      } else p = new THREE.Vector3(d.position.x, d.position.y - (d.kind === 'ceiling_light' ? 0.06 : 0), d.position.z);
      const light = new THREE.PointLight(col, 2.2 * k, 7, 1.8);
      light.position.copy(p);
      if (shadowIds.has(d.id) && d.kind !== 'led_strip') {
        light.castShadow = true;
        light.shadow.mapSize.set(256, 256);
        light.shadow.bias = -0.002;
        light.shadow.camera.near = 0.05;
      }
      this.lights.add(light);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: col, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.85 }));
      sprite.position.copy(p);
      const sc = (d.kind === 'ceiling_light' ? 0.9 : 0.45) * (0.6 + 0.4 * k);
      sprite.scale.set(sc, sc, sc);
      this.lights.add(sprite);
    }
  }

  setSun(hour: number) {
    const t = (hour - 6) / 12; // 0 at sunrise, 1 at sunset
    const elev = Math.sin(Math.PI * Math.max(-0.2, Math.min(1.2, t))) * (62 * Math.PI) / 180;
    const az = Math.PI * (0.15 + t * 0.85);
    const day = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, t))));
    const cx = (this.bounds.minX + this.bounds.maxX) / 2, cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ, 4);
    const r = span * 1.5;
    this.sun.position.set(cx + Math.cos(az) * Math.cos(elev) * r, Math.max(0.5, Math.sin(elev) * r), cz + Math.sin(az) * Math.cos(elev) * r * 0.6 + r * 0.4);
    this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -span; sc.right = sc.top = span; sc.near = 0.1; sc.far = r * 3;
    sc.updateProjectionMatrix();
    const warm = new THREE.Color('#ffb36b'), noon = new THREE.Color('#fff4e3');
    this.sun.color.copy(warm).lerp(noon, Math.min(1, day * 1.6));
    this.sun.intensity = 0.05 + 2.6 * day;
    this.hemi.intensity = 0.12 + 0.75 * day;
    this.hemi.color.set(day > 0.15 ? '#dfe9ff' : '#41507a');
    this.renderer.toneMappingExposure = 0.85 + 0.25 * (1 - day);
    this.requestRender();
  }

  // ---------- raw scan furniture ----------
  private syncRawScan(url: string | null, cap: number | null) {
    if (this.rawScan && this.rawScan.url !== url) {
      for (const o of this.rawScan.objects) { this.pivot.remove(o); }
      this.rawScan = null;
    }
    if (!url) return;
    if (this.rawScan) {
      for (const o of this.rawScan.objects) o.visible = cap === null || (o.userData.baseY ?? 0) < cap;
      return;
    }
    if (this.rawLoading === url) return;
    this.rawLoading = url;
    new GLTFLoader().load(url, (gltf) => {
      this.rawLoading = null;
      if (this.settings?.rawScanUrl !== url) return;
      gltf.scene.updateMatrixWorld(true);
      const objects: THREE.Object3D[] = [];
      const visit = (o: THREE.Object3D) => {
        const cls = classifyNode(o.name);
        if (cls === 'object') {
          const box = new THREE.Box3().setFromObject(o);
          const clone = o.clone(true);
          clone.matrixAutoUpdate = false;
          clone.matrix.copy(o.matrixWorld);
          clone.userData.baseY = box.min.y;
          clone.traverse((c) => {
            const m = c as THREE.Mesh;
            if (m.isMesh) {
              m.material = new THREE.MeshStandardMaterial({ color: '#c084fc', roughness: 0.6, transparent: true, opacity: 0.85 });
              m.castShadow = true;
            }
          });
          // children keep their local transforms; the clone itself carries the world matrix
          objects.push(clone);
          return;
        }
        for (const c of o.children) visit(c);
      };
      visit(gltf.scene);
      for (const o of objects) this.pivot.add(o);
      this.rawScan = { url, objects };
      this.requestRender();
    }, undefined, () => { this.rawLoading = null; });
  }

  // ---------- hologram ----------
  private buildHoloExtras(height: number) {
    const b = this.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const w = b.maxX - b.minX + 0.6, d = b.maxZ - b.minZ + 0.6;
    const plane = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    face.rotation.x = -Math.PI / 2;
    plane.add(face);
    const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-w / 2, 0, -d / 2), new THREE.Vector3(w / 2, 0, -d / 2), new THREE.Vector3(w / 2, 0, d / 2), new THREE.Vector3(-w / 2, 0, d / 2),
    ]), new THREE.LineBasicMaterial({ color: '#a5f3fc', transparent: true, opacity: 1, blending: THREE.AdditiveBlending }));
    plane.add(edge);
    plane.position.set(cx, 0, cz);
    plane.userData.height = height;
    this.extras.add(plane);
    this.scanPlane = plane;
    const R = Math.hypot(w, d) / 2 + 0.4;
    const ring = new THREE.Mesh(new THREE.RingGeometry(R, R + 0.05, 96), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, 0, cz);
    this.extras.add(ring);
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(R + 0.18, R + 0.2, 96), new THREE.MeshBasicMaterial({ color: HOLO, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
    ring2.rotation.x = -Math.PI / 2;
    ring2.position.set(cx, 0, cz);
    this.extras.add(ring2);
  }

  private startHolo() {
    cancelAnimationFrame(this.holoTimer);
    let last = 0;
    const tick = (t: number) => {
      if (this.disposed || this.settings?.style !== 'hologram' || document.hidden) return;
      this.holoTimer = requestAnimationFrame(tick);
      if (t - last < 1000 / 30) return; // ~30 fps
      last = t;
      const time = (t - this.holoStart) / 1000;
      if (this.scanPlane) {
        const h = this.scanPlane.userData.height as number;
        this.scanPlane.position.y = (0.5 - 0.5 * Math.cos(time * 0.9)) * h;
      }
      if (this.mode !== 'walk') {
        // slow continuous rotation around the plan centre
        const b = this.bounds;
        const c = new THREE.Vector3((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
        const a = 0.0035;
        const off = this.camera.position.clone().sub(c).applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
        this.camera.position.copy(c).add(off);
        this.controls.target.copy(c);
        this.camera.lookAt(c);
      }
      this.render();
    };
    this.holoTimer = requestAnimationFrame(tick);
  }

  // ---------- camera ----------
  setCamera(mode: CameraMode) {
    this.mode = mode;
    this.userMoved = false;
    this.walk.active = mode === 'walk';
    this.controls.enabled = mode !== 'walk';
    const b = this.bounds;
    const c = new THREE.Vector3((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
    if (mode === 'walk') {
      const rooms = this.doc?.rooms ?? [];
      const big = rooms.slice().sort((x, y) => polygonArea(y.poly) - polygonArea(x.poly))[0];
      const p = big ? interiorPoint(big.poly) : [c.x, c.z];
      this.camera.fov = 65;
      this.camera.position.set(p[0], 1.6, p[1]);
      this.walk.yaw = 0; this.walk.pitch = -0.08;
      this.applyWalk();
    } else {
      this.camera.fov = mode === 'top' ? 30 : 25;
      this.controls.target.copy(c);
      const az = (32 * Math.PI) / 180, el = mode === 'top' ? Math.PI / 2 - 0.001 : (55 * Math.PI) / 180;
      const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      this.camera.updateProjectionMatrix();
      const pts = this.fitPoints();
      // binary-search the distance until every corner projects inside the viewport with a margin
      let lo = 0.5, hi = 400;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        this.camera.position.copy(c).addScaledVector(dir, mid);
        this.camera.lookAt(c);
        this.camera.updateMatrixWorld(true);
        const ok = pts.every((p) => { const q = p.clone().project(this.camera); return Math.abs(q.x) < 0.88 && Math.abs(q.y) < 0.86 && q.z < 1; });
        if (ok) hi = mid; else lo = mid;
      }
      this.camera.position.copy(c).addScaledVector(dir, hi);
      this.camera.lookAt(c);
    }
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  private fitPoints(): THREE.Vector3[] {
    const d = this.doc;
    const pts: THREE.Vector3[] = [];
    const h = this.settings && this.settings.wallHeight < 2.4 ? this.settings.wallHeight : 2.5;
    if (d) {
      for (const r of d.rooms) for (const [x, z] of r.poly) pts.push(new THREE.Vector3(x, 0, z));
      for (const n of d.nodes) pts.push(new THREE.Vector3(n.x, 0, n.z), new THREE.Vector3(n.x, h, n.z));
    }
    if (!pts.length) pts.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(6, 0, 6));
    return pts;
  }

  applyWalk() {
    const e = new THREE.Euler(this.walk.pitch, this.walk.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(e);
    this.requestRender();
  }

  /** Moves the walk camera; collides with nothing but stays inside the plan bounds. */
  walkStep(forward: number, right: number, dt: number) {
    const speed = 1.6;
    const dir = new THREE.Vector3(-Math.sin(this.walk.yaw), 0, -Math.cos(this.walk.yaw));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    this.camera.position.addScaledVector(dir, forward * speed * dt).addScaledVector(side, right * speed * dt);
    const b = this.bounds;
    this.camera.position.x = Math.max(b.minX - 1, Math.min(b.maxX + 1, this.camera.position.x));
    this.camera.position.z = Math.max(b.minZ - 1, Math.min(b.maxZ + 1, this.camera.position.z));
    this.requestRender();
  }

  // ---------- picking & selection ----------
  pick(clientX: number, clientY: number): SelItem | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.params.Line = { threshold: 0.03 };
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects([this.devices, this.furniture, this.walls, this.floors], true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.sel) o = o.parent;
      if (o?.userData.sel) return o.userData.sel as SelItem;
    }
    return null;
  }

  setSelection(sel: SelItem[]) {
    this.selection = sel;
    this.updateHelpers();
    this.requestRender();
  }

  private updateHelpers() {
    for (const c of [...this.helpers.children]) { this.helpers.remove(c); disposeTree(c); }
    const color = this.settings?.style === 'hologram' ? '#f0abfc' : '#2dd4bf';
    for (const s of this.selection) {
      const c = s.kind === 'wall' ? this.cache.walls : s.kind === 'furniture' ? this.cache.furniture : s.kind === 'device' ? this.cache.devices : s.kind === 'room' ? this.cache.floors : null;
      const e = c?.get(s.id);
      if (!e) continue;
      const box = new THREE.Box3().setFromObject(e.obj);
      if (box.isEmpty()) continue;
      box.expandByScalar(0.02);
      this.helpers.add(new THREE.Box3Helper(box, new THREE.Color(color)));
    }
  }

  focus(s: SelItem) {
    const c = s.kind === 'furniture' ? this.cache.furniture : s.kind === 'device' ? this.cache.devices : s.kind === 'room' ? this.cache.floors : this.cache.walls;
    const e = c.get(s.id);
    if (!e || this.mode === 'walk') return;
    const box = new THREE.Box3().setFromObject(e.obj);
    const ctr = box.getCenter(new THREE.Vector3());
    const off = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.copy(ctr);
    this.camera.position.copy(ctr).add(off);
    this.controls.update();
    this.requestRender();
  }

  // ---------- labels ----------
  private emitLabels() {
    if (!this.onLabels || !this.doc) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const out: { id: string; x: number; y: number; name: string; area: string; visible: boolean }[] = [];
    this.pivot.updateMatrixWorld();
    for (const r of this.doc.rooms) {
      const a = polygonArea(r.poly);
      if (a < 0.5) continue;
      const ip = interiorPoint(r.poly);
      const v = new THREE.Vector3(ip[0] + (r.labelOffset?.x ?? 0), 0.05, ip[1] + (r.labelOffset?.z ?? 0)).applyMatrix4(this.pivot.matrixWorld);
      const q = v.clone().project(this.camera);
      const visible = q.z < 1 && q.z > -1 && Math.abs(q.x) < 1.05 && Math.abs(q.y) < 1.05 && (this.mode !== 'walk' || pointInPolygon([this.camera.position.x, this.camera.position.z], r.poly));
      out.push({ id: r.id, x: ((q.x + 1) / 2) * rect.width, y: ((1 - q.y) / 2) * rect.height, name: r.name, area: `${a.toFixed(1)} m²`, visible });
    }
    this.onLabels(out);
  }

  // ---------- export ----------
  async snapshot(mult: number): Promise<Blob | null> {
    const prev = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(prev * mult);
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.renderer.setSize(size.x, size.y, false);
    this.helpers.visible = false;
    this.renderer.render(this.scene, this.camera);
    this.helpers.visible = true;
    const url = this.renderer.domElement.toDataURL('image/png');
    this.renderer.setPixelRatio(prev);
    this.renderer.setSize(size.x, size.y, false);
    this.render();
    return (await fetch(url)).blob();
  }

  async exportGlb(): Promise<Blob> {
    if (!this.doc) throw new Error('Nothing to export');
    const model = buildExportModel(this.doc, indexDoc(this.doc));
    const ex = new GLTFExporter();
    const res = await ex.parseAsync(model, { binary: true, onlyVisible: true });
    disposeTree(model);
    return new Blob([res as ArrayBuffer], { type: 'model/gltf-binary' });
  }

  /** Which room (if any) contains a world point — used for light toggles. */
  roomAt(x: number, z: number) {
    return this.doc?.rooms.find((r) => pointInPolygon([x, z], r.poly));
  }
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    // library geometries and materials are cached/shared: only dispose per-instance ones
    if (m.geometry && !(m.geometry as any).__shared && (m.geometry.type === 'ExtrudeGeometry' || m.geometry.type === 'EdgesGeometry' || m.geometry.type === 'ShapeGeometry' || m.geometry.type === 'TubeGeometry' || m.geometry.type === 'BufferGeometry')) m.geometry.dispose();
  });
}
