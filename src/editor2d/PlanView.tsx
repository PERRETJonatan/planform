import { useEffect, useRef } from 'preact/hooks';
import type { Opening, PlanDoc, Pt, SelItem } from '../model/types';
import { doc, selection, tool, prefs, hovered, layerLocked } from '../state/store';
import { viewport, viewSize, toWorld, zoomAt, fitToDoc, autoFit } from './viewport';
import { PlanLayers, OpeningSym, DeviceMarker, DimensionSym } from './PlanLayers';
import { preview, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onWheel, placeFurnitureAt } from './interaction';
import { wallIndex, furnitureSymbol, polyPath, furnitureCorners, furnitureAxes, fmtLen } from './derived';
import { wallGeo, wallPolygon, openingSpan, pointAlong } from '../geometry/walls';
import { adaptiveGrid } from '../geometry/snap';
import { Icon } from '../ui/icons';
import { getItem } from '../library/catalog';

export function PlanView() {
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = wrap.current!;
    let first = true;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      viewSize.value = { w: Math.max(50, r.width), h: Math.max(50, r.height) };
      if (first || autoFit.on) { first = false; fitToDoc(doc.value); }
    });
    ro.observe(el);
    const s = svg.current!;
    const wheel = (e: WheelEvent) => onWheel(e);
    s.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); s.removeEventListener('wheel', wheel); };
  }, []);

  const d = doc.value;
  const v = viewport.value;
  const size = viewSize.value;
  const p = prefs.value;
  const tf = `translate(${size.w / 2} ${size.h / 2}) scale(${v.ppm}) translate(${-v.cx} ${-v.cz})`;
  const empty = d.walls.length === 0 && d.rooms.length === 0 && d.furniture.length === 0 && !d.underlay;

  const onDrop = (e: DragEvent) => {
    const id = e.dataTransfer?.getData('application/x-planform-item');
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const r = svg.current!.getBoundingClientRect();
    placeFurnitureAt(id, toWorld(e.clientX - r.left, e.clientY - r.top));
  };

  return (
    <div class="plan-wrap" ref={wrap} onDragOver={(e) => { if (e.dataTransfer?.types.includes('application/x-planform-item')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onDrop}>
      <svg
        ref={svg}
        class={`plan tool-${tool.value}`}
        width={size.w}
        height={size.h}
        role="application"
        aria-label="Floor plan editor"
        onPointerDown={(e) => onPointerDown(e, svg.current!)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => { if (tool.value !== 'select') preview.value = { ...preview.value, cursor: undefined, ghostFurniture: undefined, ghostOpening: undefined, ghostDevice: undefined }; }}
        onContextMenu={(e) => e.preventDefault()}
        onMouseOver={(e) => {
          const el = (e.target as Element).closest('[data-sel]');
          const s = el?.getAttribute('data-sel');
          const next = s ? ({ kind: s.split(':')[0], id: s.split(':')[1] } as SelItem) : null;
          if (hovered.value?.id !== next?.id) hovered.value = next;
        }}
      >
        {p.grid && <Grid />}
        <g transform={tf}>
          <PlanLayers doc={d} opts={{ ppm: v.ppm, interactive: true, layers: p.layers, autoDim: p.autoDim }} />
          <Overlay d={d} ppm={v.ppm} />
        </g>
        <ScaleBar ppm={v.ppm} h={size.h} />
      </svg>
      <ToolHint />
      <div class="zoom-controls" role="group" aria-label="Zoom">
        <button class="icon-btn" title="Zoom in" aria-label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)}><Icon name="zoomIn" /></button>
        <button class="icon-btn" title="Zoom out" aria-label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, 0.8)}><Icon name="zoomOut" /></button>
        <button class="icon-btn" title="Fit plan (Home)" aria-label="Fit plan to view" onClick={() => fitToDoc(doc.value)}><Icon name="fit" /></button>
      </div>
      {empty && tool.value === 'select' && <EmptyPlanHint />}
    </div>
  );
}

function EmptyPlanHint() {
  return (
    <div class="plan-empty">
      <div class="plan-empty-card">
        <Icon name="scan" size={34} />
        <h2>Drop a 3D scan (.glb) here, or start drawing</h2>
        <p>Press <kbd>W</kbd> to draw walls, <kbd>R</kbd> for a room — or try the sample.</p>
        <div class="row">
          <button class="btn primary" onClick={() => window.dispatchEvent(new CustomEvent('planform:sample'))}>Load sample apartment</button>
          <button class="btn" onClick={() => window.dispatchEvent(new CustomEvent('planform:open'))}>Open a file…</button>
        </div>
      </div>
    </div>
  );
}

function Grid() {
  const v = viewport.value, s = viewSize.value;
  const { minor, major } = adaptiveGrid(v.ppm, 16);
  const [x0, z0] = toWorld(0, 0), [x1, z1] = toWorld(s.w, s.h);
  const lines: preact.JSX.Element[] = [];
  const draw = (step: number, cls: string, skip?: number) => {
    const sx = Math.floor(x0 / step) * step, sz = Math.floor(z0 / step) * step;
    let dd = '';
    for (let x = sx; x <= x1; x += step) {
      if (skip && Math.abs(x / skip - Math.round(x / skip)) < 1e-6) continue;
      const X = (x - v.cx) * v.ppm + s.w / 2;
      dd += `M${X.toFixed(1)} 0V${s.h}`;
    }
    for (let z = sz; z <= z1; z += step) {
      if (skip && Math.abs(z / skip - Math.round(z / skip)) < 1e-6) continue;
      const Z = (z - v.cz) * v.ppm + s.h / 2;
      dd += `M0 ${Z.toFixed(1)}H${s.w}`;
    }
    lines.push(<path key={cls} class={cls} d={dd} />);
  };
  if ((x1 - x0) / minor < 400) draw(minor, 'grid-minor', major);
  draw(major, 'grid-major');
  return <g class="grid" style="pointer-events:none">{lines}</g>;
}

function ScaleBar({ ppm, h }: { ppm: number; h: number }) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
  const m = steps.find((x) => x * ppm >= 70) ?? 50;
  const w = m * ppm;
  return (
    <g class="scale-bar" transform={`translate(16 ${h - 22})`} style="pointer-events:none">
      <path d={`M0 0V6H${w}V0`} />
      <text x={w + 6} y={7}>{m >= 1 ? `${m} m` : `${m * 100} cm`}</text>
    </g>
  );
}

function ToolHint() {
  const pv = preview.value;
  const t = tool.value;
  const hints: Record<string, string> = {
    wall: pv.chain?.length ? 'Click to add · type a length + Enter · double-click / Esc to finish · Alt: no snap' : 'Click to start a wall',
    room: pv.chain?.length ? 'Click to add points · click the first point or Enter to close' : 'Click points to outline a room (or switch to "detect")',
    door: 'Hover a wall and click to add a door', window: 'Hover a wall and click to add a window', opening: 'Hover a wall and click to add an opening',
    measure: pv.measure ? 'Click the end point' : 'Click two points to add a dimension',
    calibrate: pv.measure ? 'Click the second point of a known length' : 'Click two points on the underlay whose real distance you know',
    text: 'Click to place a text label', device: 'Click to place the device',
  };
  const txt = pv.hint ?? hints[t];
  if (!txt) return null;
  return <div class="tool-hint" role="status">{txt}</div>;
}

// ---------- selection, handles, previews ----------
function Overlay({ d, ppm }: { d: PlanDoc; ppm: number }) {
  const px = 1 / ppm;
  const sel = selection.value;
  const idx = wallIndex(d);
  const out: preact.JSX.Element[] = [];
  const hs = 4.5 * px; // handle half size
  const pv = preview.value;
  const hv = hovered.value;
  const sel1 = sel.length === 1 ? sel[0] : null;

  // hover highlight
  if (hv && tool.value === 'select' && !sel.some((s) => s.id === hv.id)) {
    if (hv.kind === 'wall') { const w = idx.walls.get(hv.id); const p = w && wallPolygon(w, idx); if (p) out.push(<path key="hv" class="hover-outline" d={polyPath(p)} />); }
    if (hv.kind === 'furniture') { const f = d.furniture.find((x) => x.id === hv.id); if (f) out.push(<path key="hv" class="hover-outline" d={polyPath(furnitureCorners(f, 0.02))} />); }
    if (hv.kind === 'room') { const r = d.rooms.find((x) => x.id === hv.id); if (r) out.push(<path key="hv" class="hover-outline room" d={polyPath(r.poly)} />); }
  }

  for (const s of sel) {
    if (s.kind === 'wall') {
      const w = idx.walls.get(s.id);
      const p = w && wallPolygon(w, idx);
      const g = w && wallGeo(w, idx);
      if (p && g) {
        out.push(<path key={'s' + s.id} class="sel-outline" d={polyPath(p)} />);
        // length label
        const mid = pointAlong(g, g.length / 2);
        const off = w!.thickness / 2 + 12 * px;
        let ang = (Math.atan2(g.dir[1], g.dir[0]) * 180) / Math.PI;
        if (ang > 90) ang -= 180;
        if (ang <= -90) ang += 180;
        out.push(<text key={'l' + s.id} class="len-label" font-size={11 * px} stroke-width={3 * px} text-anchor="middle" transform={`translate(${mid[0] + g.left[0] * off} ${mid[1] + g.left[1] * off}) rotate(${ang})`} dominant-baseline="central">{fmtLen(g.length)}</text>);
      }
    } else if (s.kind === 'room') {
      const r = d.rooms.find((x) => x.id === s.id);
      if (r) {
        out.push(<path key={'s' + s.id} class="sel-outline room" d={polyPath(r.poly)} />);
        if (sel1 && !layerLocked('rooms')) r.poly.forEach((q, i) => out.push(<rect key={`rv${i}`} class="handle" data-h={`rv:${r.id}:${i}`} x={q[0] - hs} y={q[1] - hs} width={hs * 2} height={hs * 2} />));
      }
    } else if (s.kind === 'furniture') {
      const f = d.furniture.find((x) => x.id === s.id);
      if (f) {
        out.push(<path key={'s' + s.id} class="sel-outline dashed" d={polyPath(furnitureCorners(f))} />);
        if (sel1 && !layerLocked('furniture')) {
          const { ex, ez } = furnitureAxes(f.rotationY);
          const c: Pt = [f.position.x, f.position.z];
          for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const q: Pt = [c[0] + ex[0] * su * f.size.w / 2 + ez[0] * sv * f.size.d / 2, c[1] + ex[1] * su * f.size.w / 2 + ez[1] * sv * f.size.d / 2];
            out.push(<rect key={`fr${su}${sv}`} class="handle" data-h={`fres:${f.id}:${su}:${sv}`} x={q[0] - hs} y={q[1] - hs} width={hs * 2} height={hs * 2} />);
          }
          const back: Pt = [c[0] - ez[0] * (f.size.d / 2), c[1] - ez[1] * (f.size.d / 2)];
          const rh: Pt = [back[0] - ez[0] * 22 * px, back[1] - ez[1] * 22 * px];
          out.push(<path key="frl" class="handle-line" d={`M${back[0]} ${back[1]}L${rh[0]} ${rh[1]}`} />);
          out.push(<circle key="frh" class="handle rot" data-h={`frot:${f.id}`} cx={rh[0]} cy={rh[1]} r={hs * 1.2} />);
        }
      }
    } else if (s.kind === 'opening') {
      const o = d.openings.find((x) => x.id === s.id);
      const w = o && idx.walls.get(o.wallId);
      const g = w && wallGeo(w, idx);
      if (o && w && g) {
        const [s0, s1] = openingSpan(o, g);
        const a = pointAlong(g, s0), b = pointAlong(g, s1);
        const t = w.thickness / 2 + 3 * px;
        const quad: Pt[] = [[a[0] + g.left[0] * t, a[1] + g.left[1] * t], [b[0] + g.left[0] * t, b[1] + g.left[1] * t], [b[0] - g.left[0] * t, b[1] - g.left[1] * t], [a[0] - g.left[0] * t, a[1] - g.left[1] * t]];
        out.push(<path key={'s' + s.id} class="sel-outline" d={polyPath(quad)} />);
        if (sel1 && !layerLocked('openings')) {
          out.push(<rect key="os" class="handle" data-h={`ostart:${o.id}`} x={a[0] - hs} y={a[1] - hs} width={hs * 2} height={hs * 2} />);
          out.push(<rect key="oe" class="handle" data-h={`oend:${o.id}`} x={b[0] - hs} y={b[1] - hs} width={hs * 2} height={hs * 2} />);
          // distances to the wall ends
          out.push(<DimensionSym key="od1" d={{ a: { x: g.a[0], z: g.a[1] }, b: { x: a[0], z: a[1] }, offset: w.thickness / 2 + 16 * px }} px={px} auto />);
          out.push(<DimensionSym key="od2" d={{ a: { x: b[0], z: b[1] }, b: { x: g.b[0], z: g.b[1] }, offset: w.thickness / 2 + 16 * px }} px={px} auto />);
        }
      }
    } else if (s.kind === 'device') {
      const x = d.devices.find((y) => y.id === s.id);
      if (x) {
        if (x.points?.length) out.push(<polyline key={'s' + s.id} class="sel-outline" points={x.points.map((q) => `${q.x},${q.z}`).join(' ')} />);
        else out.push(<circle key={'s' + s.id} class="sel-ring" cx={x.position.x} cy={x.position.z} r={14 * px} />);
      }
    } else if (s.kind === 'label') {
      const l = d.labels.find((x) => x.id === s.id);
      if (l) {
        const w = l.text.length * l.size * 0.3 + 0.05;
        out.push(<rect key={'s' + s.id} class="sel-outline dashed" x={l.position.x - w} y={l.position.z - l.size * 0.65} width={w * 2} height={l.size * 1.3} />);
      }
    } else if (s.kind === 'dimension') {
      const m = d.dimensions.find((x) => x.id === s.id);
      if (m) {
        out.push(<path key={'s' + s.id} class="sel-outline" d={`M${m.a.x} ${m.a.z}L${m.b.x} ${m.b.z}`} />);
        for (const e of ['a', 'b'] as const) out.push(<rect key={'dh' + e} class="handle" data-h={`dim:${m.id}:${e}`} x={m[e].x - hs} y={m[e].z - hs} width={hs * 2} height={hs * 2} />);
        const L = Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z) || 1;
        const n: Pt = [-(m.b.z - m.a.z) / L, (m.b.x - m.a.x) / L];
        const mid: Pt = [(m.a.x + m.b.x) / 2 + n[0] * m.offset, (m.a.z + m.b.z) / 2 + n[1] * m.offset];
        out.push(<circle key="dho" class="handle rot" data-h={`dim:${m.id}:offset`} cx={mid[0]} cy={mid[1]} r={hs} />);
      }
    }
  }

  // corner nodes (drag any corner: every connected wall follows)
  if (tool.value === 'select' && prefs.value.layers.walls.visible && !layerLocked('walls')) {
    const selNodes = new Set(sel.filter((s) => s.kind === 'node').map((s) => s.id));
    const selWallNodes = new Set<string>();
    for (const s of sel) if (s.kind === 'wall') { const w = idx.walls.get(s.id); if (w) { selWallNodes.add(w.a); selWallNodes.add(w.b); } }
    for (const n of d.nodes) {
      const active = selNodes.has(n.id) || selWallNodes.has(n.id);
      out.push(<circle key={'n' + n.id} class={`node-handle ${active ? 'active' : ''}`} data-h={`node:${n.id}`} cx={n.x} cy={n.z} r={(active ? 5 : 3.5) * px} />);
    }
  }

  // previews
  if (pv.chain?.length || ((tool.value === 'wall' || tool.value === 'room') && pv.cursor)) {
    const pts = [...(pv.chain ?? []), ...(pv.cursor ? [pv.cursor] : [])];
    if (tool.value === 'room' && pts.length >= 2) out.push(<path key="pvfill" class="preview-room" d={polyPath(pts)} />);
    if (pts.length >= 2) out.push(<polyline key="pvl" class={`preview-line ${tool.value === 'wall' ? 'wall' : ''}`} points={pts.map((q) => q.join(',')).join(' ')} style={tool.value === 'wall' ? `stroke-width:${Math.max(2, 0.12 * ppm)}px` : undefined} />);
    for (const [i, q] of (pv.chain ?? []).entries()) out.push(<circle key={'pc' + i} class="preview-pt" cx={q[0]} cy={q[1]} r={3.5 * px} />);
    if (pv.chain?.length && pv.cursor) {
      const a = pv.chain[pv.chain.length - 1], b = pv.cursor;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > 0.01) out.push(<text key="pvlen" class="len-label live" font-size={12 * px} stroke-width={3 * px} x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - 10 * px} text-anchor="middle">{fmtLen(L)}</text>);
    }
  }
  if (pv.cursor && tool.value !== 'select') out.push(<circle key="cur" class="cursor-pt" cx={pv.cursor[0]} cy={pv.cursor[1]} r={3 * px} />);
  if (pv.ghostOpening) {
    const go = pv.ghostOpening;
    const o: Opening = { id: 'ghost', wallId: go.wallId, kind: go.kind, offset: go.offset, width: go.width, bottom: 0, top: 2, hinge: 'start', swing: go.swing };
    out.push(<OpeningSym key="go" o={o} idx={idx} px={px} ghost />);
  }
  if (pv.ghostFurniture) {
    const gf = pv.ghostFurniture;
    const it = { libraryId: gf.libraryId, size: getItem(gf.libraryId).size };
    const shapes = furnitureSymbol(it);
    out.push(<g key="gf" class="furn ghost" transform={`translate(${gf.x} ${gf.z}) rotate(${(-gf.rot * 180) / Math.PI})`}>{shapes.map((s, i) => <path key={i} class={`fs-${s.s}`} d={s.d} />)}</g>);
  }
  if (pv.ghostDevice) {
    out.push(<DeviceMarker key="gd" d={{ id: 'ghost', kind: pv.ghostDevice.kind, name: '', position: { x: pv.ghostDevice.x, y: 0, z: pv.ghostDevice.z } }} px={px} ghost />);
  }
  if (pv.measure) out.push(<DimensionSym key="ms" d={{ a: { x: pv.measure.a[0], z: pv.measure.a[1] }, b: { x: pv.measure.b[0], z: pv.measure.b[1] }, offset: 0 }} px={px} />);
  for (const [i, g] of (pv.guides ?? []).entries()) {
    if (g.b) out.push(<path key={'g' + i} class={`guide guide-${g.kind}`} d={`M${g.a[0]} ${g.a[1]}L${g.b[0]} ${g.b[1]}`} />);
    else out.push(<rect key={'g' + i} class={`guide-pt guide-${g.kind}`} x={g.a[0] - 5 * px} y={g.a[1] - 5 * px} width={10 * px} height={10 * px} transform={g.kind === 'midpoint' ? `rotate(45 ${g.a[0]} ${g.a[1]})` : undefined} />);
  }
  if (pv.marquee) {
    const { a, b } = pv.marquee;
    out.push(<rect key="mq" class="marquee" x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(b[0] - a[0])} height={Math.abs(b[1] - a[1])} />);
  }
  return <g class="overlay">{out}</g>;
}

