// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { syntheticScanScene } from './fixture';
import { importScanBuffer } from './pipeline';
import { classifyNode } from './rules';
import { loadPlan } from '../model/schema';
import { zipSync } from 'fflate';

async function glb(opts: Parameters<typeof syntheticScanScene>[0] = {}): Promise<ArrayBuffer> {
  const res = await new GLTFExporter().parseAsync(syntheticScanScene(opts), { binary: true });
  return res as ArrayBuffer;
}

describe('rules', () => {
  it('classifies names tolerantly', () => {
    expect(classifyNode('Wall_3')).toBe('wall');
    expect(classifyNode('wall-3')).toBe('wall');
    expect(classifyNode('WALL3')).toBe('wall');
    expect(classifyNode('Wall')).toBe('wall');
    expect(classifyNode('Joint_0')).toBe('joint');
    expect(classifyNode('Door_1')).toBe('door');
    expect(classifyNode('window')).toBe('window');
    expect(classifyNode('Floor_Bedroom')).toBe('floor');
    expect(classifyNode('Floor_1')).toBe('floorWhole');
    expect(classifyNode('Storage_Cabinet_Tall_0')).toBe('object');
    expect(classifyNode('Walls')).toBe('group');
    expect(classifyNode('')).toBe('ignore');
  });
});

describe('scan import', () => {
  it('turns a synthetic RoomPlan GLB into a plan', async () => {
    const { doc, report } = await importScanBuffer(await glb(), 'flat.glb');
    expect(() => loadPlan(JSON.parse(JSON.stringify(doc)))).not.toThrow();
    // 5 wall boxes; the interior wall T-junctions split the long walls → 7 segments
    expect(doc.walls.length).toBe(7);
    for (const w of doc.walls) {
      expect(w.thickness).toBeCloseTo(0.1, 2);
      expect(w.height).toBeCloseTo(2.5, 2);
    }
    expect(doc.rooms.length).toBe(2);
    const bed = doc.rooms.find((r) => r.name === 'Bedroom')!;
    expect(bed).toBeTruthy();
    expect(bed.type).toBe('bedroom');
    // interior: (4 - 0.05 - 0.05) × (4 - 0.1) = 3.9 × 3.9
    expect(report.rooms.find((r) => r.id === bed.id)!.area).toBeCloseTo(3.9 * 3.9, 1);
    const other = report.rooms.find((r) => r.id !== bed.id)!;
    expect(other.unnamed).toBe(true);
    expect(other.suggestion).toBe('bathroom');
    expect(report.doors).toBe(2);
    expect(report.windows).toBe(1);
    const win = doc.openings.find((o) => o.kind === 'window')!;
    expect(win.bottom).toBeCloseTo(0.9, 2);
    expect(win.top).toBeCloseTo(2.2, 2);
    expect(win.width).toBeCloseTo(1.2, 2);
    // furniture matched by category, positioned relative to the floor
    const ids = doc.furniture.map((f) => f.libraryId).sort();
    expect(ids).toContain('bed_queen');
    expect(ids).toContain('toilet');
    expect(ids).toContain('bathtub');
    expect(ids).toContain('wardrobe');
    const b = doc.furniture.find((f) => f.libraryId === 'bed_queen')!;
    expect(b.position.y).toBeCloseTo(0, 2);
    expect(b.size.w).toBeCloseTo(1.6, 2);
    expect(b.size.d).toBeCloseTo(2.05, 2);
    expect(report.areaGross).toBeGreaterThan(report.areaInterior);
    expect(report.warnings.filter((w) => w.startsWith('No door'))).toEqual([]);
    expect(doc.scan?.walls.length).toBe(6);
    expect(doc.meta.sourceFile).toBe('flat.glb');
  });

  it('looks inside Polycam\'s "Floor_1" container and closes doorways left without a door', async () => {
    const { doc, report } = await importScanBuffer(await glb({ polycam: true, openDoorway: true }), 'polycam.glb');
    expect(doc.rooms.length).toBe(2);
    expect(doc.rooms.map((r) => r.type).sort()).toEqual(['bathroom', 'bedroom']);
    const passage = doc.openings.filter((o) => o.kind === 'opening');
    expect(passage.length).toBe(1);
    expect(passage[0].width).toBeCloseTo(1.0, 1);
    expect(report.doors).toBe(1);
    expect(report.furniture.reduce((s, f) => s + f.count, 0)).toBe(4); // the unknown object is ignored
    expect(report.warnings.some((w) => w.includes('open passage'))).toBe(true);
    expect(report.warnings.filter((w) => w.startsWith('No door'))).toEqual([]);
  });

  it('reads Polycam zips', async () => {
    const zip = zipSync({ 'scan/raw.glb': new Uint8Array(await glb()), 'scan/notes.txt': new TextEncoder().encode('hi') });
    const res = await importScanBuffer(zip.buffer as ArrayBuffer, 'polycam.zip');
    expect(res.doc.rooms.length).toBe(2);
    expect(res.rawGlb).toBeTruthy();
  });

  it('explains files without scan structure', async () => {
    const { Scene, Mesh, BoxGeometry } = await import('three');
    const s = new Scene();
    const m = new Mesh(new BoxGeometry(1, 1, 1)); m.name = 'Cube';
    s.add(m);
    const buf = (await new GLTFExporter().parseAsync(s, { binary: true })) as ArrayBuffer;
    await expect(importScanBuffer(buf, 'cube.glb')).rejects.toThrow(/No walls, floors or furniture/);
  });
});

// `WRITE_FIXTURE=1 npx vitest run src/importer` refreshes the e2e fixture.
it.runIf(!!process.env.WRITE_FIXTURE)('writes the e2e fixture', async () => {
  const fs = await import('node:fs');
  fs.mkdirSync('tests/fixtures', { recursive: true });
  fs.writeFileSync('tests/fixtures/synthetic-scan.glb', new Uint8Array(await glb()));
});
