import { describe, expect, it } from 'vitest';
import type { Pt } from '../model/types';
import { centroid, convexHull, interiorPoint, minAreaRect, offsetPolygon, pointInPolygon, polygonArea, signedArea, simplify, union, multiPolyArea, clipHalfPlane } from './polygon';
import { projectToSegment, segmentIntersection } from './segment';
import { snapPoint, adaptiveGrid, snapAngle } from './snap';
import { slabTopOutline } from './boundary';
import { detectRooms, areaSummary } from './rooms';
import { emptyDoc, addWall, splitWall, mergeAtNode } from '../model/ops';
import { wallFootprint, wallPolygon, indexDoc, wallPieces } from './walls';

const sq: Pt[] = [[0, 0], [4, 0], [4, 3], [0, 3]];

describe('polygon', () => {
  it('area and centroid', () => {
    expect(polygonArea(sq)).toBeCloseTo(12);
    expect(signedArea(sq)).toBeGreaterThan(0);
    expect(signedArea(sq.slice().reverse())).toBeLessThan(0);
    expect(centroid(sq)).toEqual([2, 1.5]);
  });
  it('L-shape centroid and interior point', () => {
    const L: Pt[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];
    expect(polygonArea(L)).toBeCloseTo(7);
    const ip = interiorPoint(L);
    expect(pointInPolygon(ip, L)).toBe(true);
  });
  it('point in polygon', () => {
    expect(pointInPolygon([1, 1], sq)).toBe(true);
    expect(pointInPolygon([5, 1], sq)).toBe(false);
  });
  it('offset grows and shrinks', () => {
    expect(polygonArea(offsetPolygon(sq, 0.5))).toBeCloseTo(5 * 4);
    expect(polygonArea(offsetPolygon(sq, -0.5))).toBeCloseTo(3 * 2);
    expect(polygonArea(offsetPolygon(sq.slice().reverse(), -0.5))).toBeCloseTo(6);
    // per-edge distances
    const o = offsetPolygon(sq, [0.1, 0, 0, 0]); // only bottom edge (z=0) moves out
    expect(polygonArea(o)).toBeCloseTo(4 * 3.1);
  });
  it('simplify removes collinear points', () => {
    expect(simplify([[0, 0], [2, 0], [4, 0], [4, 3], [0, 3]]).length).toBe(4);
  });
  it('union of adjacent squares', () => {
    const u = union([sq, [[4, 0], [6, 0], [6, 3], [4, 3]]]);
    expect(u.length).toBe(1);
    expect(multiPolyArea(u)).toBeCloseTo(18);
  });
  it('hull and min-area rect of a rotated box', () => {
    const a = 0.5, c = Math.cos(a), s = Math.sin(a);
    const box: Pt[] = [[-1, -0.25], [1, -0.25], [1, 0.25], [-1, 0.25]].map(([x, z]) => [x * c - z * s + 3, x * s + z * c + 2]);
    expect(convexHull(box).length).toBe(4);
    const r = minAreaRect([...box, [3, 2]]);
    expect(r.length).toBeCloseTo(2);
    expect(r.width).toBeCloseTo(0.5);
    expect(r.center[0]).toBeCloseTo(3);
    expect(Math.abs(Math.cos(r.angle - a))).toBeCloseTo(1);
  });
  it('half-plane clip', () => {
    const c = clipHalfPlane(sq, [1, 0], [1, 0]);
    expect(polygonArea(c)).toBeCloseTo(9);
  });
});

describe('segments', () => {
  it('intersection', () => {
    const x = segmentIntersection([0, 0], [2, 2], [0, 2], [2, 0]);
    expect(x?.point).toEqual([1, 1]);
    expect(segmentIntersection([0, 0], [1, 0], [0, 1], [1, 1])).toBeNull();
    expect(segmentIntersection([0, 0], [1, 0], [2, -1], [2, 1])).toBeNull();
  });
  it('projection', () => {
    const p = projectToSegment([1, 1], [0, 0], [2, 0]);
    expect(p.point).toEqual([1, 0]);
    expect(p.dist).toBeCloseTo(1);
  });
});

describe('snapping', () => {
  const ctx = { segments: [{ a: [0, 0] as Pt, b: [4, 0] as Pt, id: 'w1' }], points: [], grid: 0.1, tolerance: 0.2 };
  it('snaps to endpoints first', () => {
    expect(snapPoint([3.9, 0.1], ctx).point).toEqual([4, 0]);
    expect(snapPoint([3.9, 0.1], ctx).kind).toBe('endpoint');
  });
  it('snaps to midpoints', () => {
    expect(snapPoint([2.05, 0.08], ctx)).toMatchObject({ kind: 'midpoint', point: [2, 0] });
  });
  it('snaps perpendicular / angle from previous point', () => {
    const r = snapPoint([4.07, 2.03], { ...ctx, from: [4, 0] });
    expect(r.point[0]).toBeCloseTo(4);
    expect(r.point[1]).toBeCloseTo(2);
  });
  it('falls back to grid', () => {
    const r = snapPoint([1.234, 1.567], ctx);
    expect(r.point[0]).toBeCloseTo(1.2);
    expect(r.point[1]).toBeCloseTo(1.6);
  });
  it('adaptive grid and angle snap', () => {
    expect(adaptiveGrid(100).minor).toBe(0.25);
    expect(adaptiveGrid(1000).minor).toBe(0.05);
    expect(snapAngle(0.27)).toBeCloseTo(Math.PI / 12);
  });
});

describe('floor slab outline', () => {
  it('keeps only the top face of a thick slab', () => {
    // a 3×2 box slab from y=-0.1 to y=0, as 12 triangles (non-indexed)
    const v = (x: number, y: number, z: number) => [x, y, z];
    const quads: number[][][] = [
      [v(0, 0, 0), v(0, 0, 2), v(3, 0, 2), v(3, 0, 0)], // top (normal +y with this winding)
      [v(0, -0.1, 0), v(3, -0.1, 0), v(3, -0.1, 2), v(0, -0.1, 2)], // bottom
      [v(0, -0.1, 0), v(0, 0, 0), v(3, 0, 0), v(3, -0.1, 0)], // side
    ];
    const pos: number[] = [];
    for (const q of quads) pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    const out = slabTopOutline(pos)!;
    expect(out.topY).toBeCloseTo(0);
    expect(polygonArea(out.poly)).toBeCloseTo(6);
    expect(out.poly.length).toBe(4);
  });
});

describe('wall graph', () => {
  function box() {
    const d = emptyDoc();
    const p: Pt[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
    for (let i = 0; i < 4; i++) addWall(d, p[i], p[(i + 1) % 4], { thickness: 0.2 });
    return d;
  }
  it('shares nodes between connected walls', () => {
    const d = box();
    expect(d.nodes.length).toBe(4);
    expect(d.walls.length).toBe(4);
  });
  it('detects a room and offsets it to the inside', () => {
    const faces = detectRooms(box());
    expect(faces.length).toBe(1);
    expect(polygonArea(faces[0].interior)).toBeCloseTo(3.8 * 2.8);
    expect(polygonArea(faces[0].centre)).toBeCloseTo(12);
  });
  it('detects two rooms after adding a partition (T-junctions split walls)', () => {
    const d = box();
    addWall(d, [2, 0], [2, 3], { thickness: 0.1 });
    expect(d.walls.length).toBe(7);
    const faces = detectRooms(d);
    expect(faces.length).toBe(2);
    const areas = faces.map((f) => polygonArea(f.interior)).sort();
    expect(areas[0]).toBeCloseTo(1.85 * 2.8);
  });
  it('interior vs gross area', () => {
    const d = box();
    addWall(d, [2, 0], [2, 3], { thickness: 0.1 });
    for (const f of detectRooms(d)) d.rooms.push({ id: Math.random() + '', name: 'R', type: 'other', poly: f.interior });
    const a = areaSummary(d);
    expect(a.interior).toBeCloseTo(2 * 1.85 * 2.8);
    expect(a.gross).toBeCloseTo(12, 1);
  });
  it('split and merge walls keep openings', () => {
    const d = box();
    const w = d.walls[0];
    d.openings.push({ id: 'o1', wallId: w.id, kind: 'door', offset: 3, width: 0.8, bottom: 0, top: 2, hinge: 'start', swing: 'left' });
    const n = splitWall(d, w.id, 2);
    expect(d.walls.length).toBe(5);
    expect(d.openings[0].wallId).not.toBe(w.id);
    expect(d.openings[0].offset).toBeCloseTo(1);
    expect(mergeAtNode(d, n)).toBe(true);
    expect(d.walls.length).toBe(4);
    expect(d.openings[0].offset).toBeCloseTo(3);
  });
  it('mitred footprint has the right area and openings are cut', () => {
    const d = box();
    const idx = indexDoc(d);
    const p = wallPolygon(d.walls[0], idx)!;
    expect(polygonArea(p)).toBeCloseTo(4 * 0.2); // mitred: trapezoid 4.2/3.8
    expect(multiPolyArea(wallFootprint(d))).toBeCloseTo(4.2 * 3.2 - 3.8 * 2.8);
    d.openings.push({ id: 'o1', wallId: d.walls[0].id, kind: 'door', offset: 2, width: 1, bottom: 0, top: 2, hinge: 'start', swing: 'left' });
    expect(multiPolyArea(wallFootprint(d))).toBeCloseTo(4.2 * 3.2 - 3.8 * 2.8 - 0.2);
    const pcs = wallPieces(d.walls[0], indexDoc(d));
    expect(pcs.pieces.filter((x) => x.kind === 'solid').length).toBe(2);
    expect(pcs.pieces.filter((x) => x.kind === 'head').length).toBe(1);
  });
});
