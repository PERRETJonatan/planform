import { describe, expect, it } from 'vitest';
import { sampleApartment } from './sample';
import { loadPlan, PlanValidationError } from './schema';
import { toLegacy, fromLegacy } from './legacy';
import { areaSummary } from '../geometry/rooms';
import { parseScanName, resolveLibraryId } from '../library/match';

describe('sample apartment', () => {
  const d = sampleApartment();
  it('has 6 named rooms, doors and windows on walls', () => {
    expect(d.rooms.length).toBe(6);
    expect(d.rooms.map((r) => r.name).sort()).toEqual(['Bathroom', 'Bedroom', 'Hallway', 'Kids room', 'Kitchen', 'Living room']);
    expect(d.openings.filter((o) => o.kind === 'door').length).toBe(5);
    expect(d.openings.filter((o) => o.kind === 'window').length).toBe(8);
  });
  it('areas: interior < gross', () => {
    const a = areaSummary(d);
    expect(a.interior).toBeGreaterThan(70);
    expect(a.gross).toBeGreaterThan(a.interior);
    expect(a.gross).toBeLessThan(10 * 8.4 + 0.1);
  });
  it('round-trips through validation', () => {
    const again = loadPlan(JSON.parse(JSON.stringify(d)));
    expect(again.walls.length).toBe(d.walls.length);
  });
  it('round-trips through the legacy format', () => {
    const L = toLegacy(d);
    expect(L.rooms.length).toBe(6);
    expect(L.doors.length).toBe(6); // 5 doors + 1 opening
    const back = fromLegacy(JSON.parse(JSON.stringify(L)));
    expect(back.rooms.length).toBe(6);
    expect(back.openings.length).toBe(d.openings.length);
    const a1 = areaSummary(d).interior, a2 = areaSummary(back).interior;
    expect(a2).toBeCloseTo(a1, 1);
    expect(back.furniture.length).toBe(d.furniture.length);
  });
});

describe('schema and migrations', () => {
  it('rejects garbage with a readable error', () => {
    expect(() => loadPlan(42)).toThrow(PlanValidationError);
    expect(() => loadPlan({ foo: 1 })).toThrow(/neither a Planform plan/);
    expect(() => loadPlan({ schemaVersion: 99 })).toThrow(/newer Planform/);
    try {
      loadPlan({ schemaVersion: 1, units: 'm', meta: { name: 'x', createdAt: '' }, nodes: [], walls: [{ id: 'w', a: 'n1', b: 'n2', thickness: -1, height: 2 }], openings: [], rooms: [] });
    } catch (e) {
      expect((e as PlanValidationError).details.join()).toMatch(/thickness/);
    }
  });
  it('migrates v0 drafts (rotation in degrees)', () => {
    const d = loadPlan({ schemaVersion: 0, units: 'm', meta: { name: 'x', createdAt: '' }, nodes: [], walls: [], openings: [], rooms: [], furniture: [{ id: 'f', libraryId: 'box', position: { x: 0, y: 0, z: 0 }, rotation: 90, size: { w: 1, d: 1, h: 1 } }] });
    expect(d.furniture[0].rotationY).toBeCloseTo(Math.PI / 2);
    expect(d.deviceGroups).toEqual([]);
  });
  it('loads the legacy compact format', () => {
    const d = loadPlan({
      rooms: [{ area: 'bedroom', poly: [[0.05, 0.05], [2.95, 0.05], [2.95, 2.95], [0.05, 2.95]] }],
      walls: [[0, 0, 3, 0], [3, 0, 3, 3], [3, 3, 2, 3], [1.1, 3, 0, 3], [0, 3, 0, 0]],
      doors: [{ id: 'Door_0', seg: [2, 3, 1.1, 3], y: [0, 2.03] }],
      windows: [{ id: 'Window_0', seg: [0.5, 0, 1.7, 0], y: [0.9, 2.2] }],
      furniture: [{ t: 'bed', r: [[0.1, 0.1], [1.5, 0.1], [1.5, 2.1], [0.1, 2.1]], y: [0, 0.5] }],
    });
    expect(d.walls.length).toBe(4); // door gap bridged and merged
    expect(d.openings.length).toBe(2);
    expect(d.rooms[0].type).toBe('bedroom');
    expect(d.furniture[0].libraryId).toBe('bed_queen');
    expect(d.furniture[0].size.w).toBeCloseTo(2);
  });
});

describe('scan name matching', () => {
  it('parses tolerant names', () => {
    expect(parseScanName('storage_cabinet_tall2_3')).toMatchObject({ category: 'storage', index: 3, base: 'storage_cabinet_tall2' });
    expect(parseScanName('WasherDryer')).toMatchObject({ category: 'washerDryer', index: null });
    expect(parseScanName('washer-dryer-1').category).toBe('washerDryer');
    expect(parseScanName('Chair_Swivel_Star_Back_Arms_0').subtype).toEqual(['swivel', 'star', 'back', 'arms']);
    expect(parseScanName('mystery_7').category).toBeNull();
  });
  it('resolves library items by category and size', () => {
    const s = (w: number, d: number, h: number) => ({ w, d, h });
    expect(resolveLibraryId('bed', [], s(0.9, 2, 0.5))).toBe('bed_single');
    expect(resolveLibraryId('sofa', ['rect'], s(2.2, 0.9, 0.8))).toBe('sofa_3');
    expect(resolveLibraryId('chair', ['swivel', 'star'], s(0.6, 0.6, 1))).toBe('chair_office');
    expect(resolveLibraryId('storage', ['cabinet', 'tall2'], s(0.6, 0.4, 1.9))).toBe('cabinet_tall');
    expect(resolveLibraryId('storage', ['cabinet', 'low4'], s(1, 0.4, 0.6))).toBe('cabinet_low');
    expect(resolveLibraryId('table', ['dining', 'rect'], s(1.6, 0.9, 0.75))).toBe('table_dining_rect');
    expect(resolveLibraryId('sink', [], s(0.6, 0.5, 0.9), 'bathroom')).toBe('vanity');
    expect(resolveLibraryId(null, [], s(1, 1, 1))).toBe('box');
  });
});
