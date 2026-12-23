// Pure plan renderer: draws a document in world units (metres). Used by the
// interactive editor and, rendered into a detached node, by the SVG/PNG export.
import { memo } from 'preact/compat';
import type { Device, Dimension, Furniture, Opening, PlanDoc, Pt, Room, RoomType, Wall } from '../model/types';
import { isLightKind } from '../model/types';
import { footprint, furnitureSymbol, mpPath, polyPath, wallIndex, fmtArea, areas } from './derived';
import { wallGeo, wallPolygon, openingSpan, pointAlong, type WallIndex } from '../geometry/walls';
import { interiorPoint, polygonArea, bbox } from '../geometry/polygon';
import { iconPath, DEVICE_ICON } from '../ui/icons';
import type { LayerId } from '../state/store';

export const ROOM_TINT: Record<RoomType, string> = {
  living: '#e0b973', bedroom: '#8fb3e0', kitchen: '#e3a07a', dining: '#d9b38c', bathroom: '#7cc6c9', wc: '#7cc6c9',
  hallway: '#b9b2a7', office: '#a99ad6', closet: '#9aa3ad', laundry: '#86c3b0', storage: '#9aa3ad', balcony: '#9ccf8a', other: '#b0b6bf',
};

export interface PlanRenderOpts {
  ppm: number; // pixels per metre (for screen-constant sizes)
  print?: boolean;
  interactive?: boolean;
  layers: Record<LayerId, { visible: boolean }>;
  autoDim?: boolean;
  /** Ids of lights that are currently on (by device id) — for glow. */
}

const deg = (r: number) => (r * 180) / Math.PI;

export function PlanLayers({ doc, opts }: { doc: PlanDoc; opts: PlanRenderOpts }) {
  const idx = wallIndex(doc);
  const px = 1 / opts.ppm; // one screen pixel in metres
  const L = opts.layers;
  return (
    <g class={opts.print ? 'plan-print' : ''}>
      {L.underlay.visible && doc.underlay && (
        <image class="underlay" href={doc.underlay.src} x={doc.underlay.x} y={doc.underlay.z}
          width={doc.underlay.widthPx * doc.underlay.metersPerPixel} height={doc.underlay.heightPx * doc.underlay.metersPerPixel}
          opacity={doc.underlay.opacity} preserveAspectRatio="none" style="pointer-events:none" />
      )}
      {L.rooms.visible && <Rooms rooms={doc.rooms} />}
      {L.scan.visible && doc.scan && <ScanOverlay doc={doc} />}
      {L.furniture.visible && <g class="furniture">{doc.furniture.map((f) => <FurnitureSym key={f.id} f={f} />)}</g>}
      {L.walls.visible && <Walls doc={doc} idx={idx} interactive={!!opts.interactive} />}
      {L.openings.visible && <g class="openings">{doc.openings.map((o) => <OpeningSym key={o.id} o={o} idx={idx} interactive={!!opts.interactive} px={px} />)}</g>}
      {L.devices.visible && <Devices doc={doc} px={px} />}
      {L.labels.visible && (
        <g class="annotations">
          {doc.dimensions.map((d) => <DimensionSym key={d.id} d={d} px={px} />)}
          {opts.autoDim && <AutoDims doc={doc} idx={idx} px={px} />}
          {doc.labels.map((l) => (
            <text key={l.id} data-sel={`label:${l.id}`} class="text-label" x={l.position.x} y={l.position.z} font-size={l.size} stroke-width={Math.min(l.size * 0.15, 3 * px)} text-anchor="middle" dominant-baseline="central">{l.text}</text>
          ))}
        </g>
      )}
      {L.rooms.visible && <RoomLabels doc={doc} px={px} />}
    </g>
  );
}

const Rooms = memo(({ rooms }: { rooms: Room[] }) => (
  <g class="rooms">
    {rooms.map((r) => (
      <path key={r.id} data-sel={`room:${r.id}`} class={`room room-${r.type}`} d={polyPath(r.poly)} style={`--room-tint:${r.color ?? ROOM_TINT[r.type]}`} />
    ))}
  </g>
));

function RoomLabels({ doc, px }: { doc: PlanDoc; px: number }) {
  const a = areas(doc);
  return (
    <g class="room-labels">
      {doc.rooms.map((r) => {
        const area = a.perRoom.find((x) => x.id === r.id)?.interior ?? polygonArea(r.poly);
        if (area < 0.5) return null; // tiny closets: no automatic label
        const ip = interiorPoint(r.poly);
        const x = ip[0] + (r.labelOffset?.x ?? 0), z = ip[1] + (r.labelOffset?.z ?? 0);
        const b = bbox(r.poly);
        const narrow = (b.maxX - b.minX) / px < 70;
        const fs = 12.5 * px;
        return (
          <g key={r.id} class="room-label" data-h={`rl:${r.id}`} transform={`translate(${x} ${z})`}>
            <text class="room-name" y={narrow ? 0 : -fs * 0.15} font-size={fs} stroke-width={3 * px} text-anchor="middle">{r.name}</text>
            {!narrow && <text class="room-area" y={fs * 1.1} font-size={fs * 0.88} stroke-width={3 * px} text-anchor="middle">{fmtArea(area)}</text>}
          </g>
        );
      })}
    </g>
  );
}

const FurnitureSym = memo(({ f }: { f: Furniture }) => {
  const shapes = furnitureSymbol(f);
  const tf = `translate(${f.position.x} ${f.position.z}) rotate(${-deg(f.rotationY)})${f.flipX ? ' scale(-1 1)' : ''}`;
  return (
    <g data-sel={`furniture:${f.id}`} class="furn" transform={tf} style={f.color ? `--furn-fill:${f.color}` : undefined}>
      {shapes.map((s, i) => <path key={i} class={`fs-${s.s}`} d={s.d} />)}
    </g>
  );
}, (a, b) => a.f === b.f);

function Walls({ doc, idx, interactive }: { doc: PlanDoc; idx: WallIndex; interactive: boolean }) {
  const fp = footprint(doc);
  return (
    <g class="walls">
      <path class="poche" d={mpPath(fp)} fill-rule="evenodd" />
      {interactive && doc.walls.map((w) => <WallHit key={w.id} w={w} idx={idx} />)}
    </g>
  );
}

function WallHit({ w, idx }: { w: Wall; idx: WallIndex }) {
  const p = wallPolygon(w, idx);
  return p ? <path class="wall-hit" data-sel={`wall:${w.id}`} d={polyPath(p)} /> : null;
}

export function OpeningSym({ o, idx, interactive, px, ghost }: { o: Opening; idx: WallIndex; interactive?: boolean; px: number; ghost?: boolean }) {
  const w = idx.walls.get(o.wallId);
  if (!w) return null;
  const g = wallGeo(w, idx);
  if (!g) return null;
  const [s0, s1] = openingSpan(o, g);
  const t = w.thickness / 2;
  const tf = `translate(${g.a[0]} ${g.a[1]}) rotate(${deg(Math.atan2(g.dir[1], g.dir[0]))})`;
  const side = o.swing === 'left' ? 1 : -1;
  const width = s1 - s0;
  let sym;
  if (o.kind === 'door') {
    const hs = o.hinge === 'start' ? s0 : s1;
    const other = o.hinge === 'start' ? s1 : s0;
    const y = side * t;
    const tipY = y + side * width;
    const sweep = (o.hinge === 'start') === (side > 0) ? 1 : 0;
    sym = (
      <>
        <path class="door-arc" d={`M${other} ${y}A${width} ${width} 0 0 ${sweep} ${hs} ${tipY}`} />
        <path class="door-leaf" d={`M${hs} ${y}L${hs} ${tipY}`} />
        <path class="jamb" d={`M${s0} ${-t}V${t}M${s1} ${-t}V${t}`} />
      </>
    );
  } else if (o.kind === 'window') {
    sym = (
      <>
        <rect class="window-glass" x={s0} y={-t} width={width} height={2 * t} />
        <path class="window-frame" d={`M${s0} ${-t}H${s1}M${s0} ${t}H${s1}M${s0} ${-t * 0.25}H${s1}M${s0} ${t * 0.25}H${s1}M${s0} ${-t}V${t}M${s1} ${-t}V${t}`} />
      </>
    );
  } else if (o.kind === 'sliding') {
    const m = (s0 + s1) / 2;
    sym = (
      <>
        <rect class="slide-panel" x={s0} y={-t * 0.5} width={width / 2 + 0.03} height={t * 0.4} />
        <rect class="slide-panel" x={m - 0.03} y={t * 0.1} width={width / 2 + 0.03} height={t * 0.4} />
        <path class="jamb" d={`M${s0} ${-t}V${t}M${s1} ${-t}V${t}`} />
      </>
    );
  } else {
    sym = <path class="opening-line" d={`M${s0} ${-t}V${t}M${s1} ${-t}V${t}M${s0} 0H${s1}`} />;
  }
  return (
    <g class={`opening ${ghost ? 'ghost' : ''}`} transform={tf}>
      {sym}
      {interactive && <rect class="opening-hit" data-sel={`opening:${o.id}`} x={s0} y={-t - 3 * px} width={width} height={2 * t + 6 * px} />}
    </g>
  );
}

function Devices({ doc, px }: { doc: PlanDoc; px: number }) {
  const groups = new Map<string, Device[]>();
  for (const d of doc.devices) if (d.groupId) {
    if (!groups.has(d.groupId)) groups.set(d.groupId, []);
    groups.get(d.groupId)!.push(d);
  }
  return (
    <g class="devices">
      {doc.devices.filter((d) => d.kind === 'led_strip' && d.points?.length).map((d) => (
        <g key={d.id} data-sel={`device:${d.id}`}>
          <polyline class="led-glow" points={d.points!.map((p) => `${p.x},${p.z}`).join(' ')} style={`stroke:${d.color ?? '#ffd29a'};opacity:${d.on === false ? 0.15 : 0.55}`} />
          <polyline class="led-line" points={d.points!.map((p) => `${p.x},${p.z}`).join(' ')} />
        </g>
      ))}
      {doc.devices.filter((d) => !d.groupId && d.kind !== 'led_strip').map((d) => <DeviceMarker key={d.id} d={d} px={px} />)}
      {[...groups.entries()].map(([gid, members]) => {
        const x = members.reduce((s, m) => s + m.position.x, 0) / members.length;
        const z = members.reduce((s, m) => s + m.position.z, 0) / members.length;
        const lead = members[0];
        return <DeviceMarker key={gid} d={{ ...lead, position: { ...lead.position, x, z } }} px={px} count={members.length} groupId={gid} on={members.some((m) => m.on !== false)} />;
      })}
    </g>
  );
}

export function DeviceMarker({ d, px, count, groupId, on, ghost }: { d: Device; px: number; count?: number; groupId?: string; on?: boolean; ghost?: boolean }) {
  const r = 10 * px;
  const light = isLightKind(d.kind);
  const lit = light && (on ?? d.on !== false);
  const s = (r * 1.25) / 24;
  return (
    <g class={`device dev-${d.kind} ${lit ? 'lit' : ''} ${ghost ? 'ghost' : ''}`} data-sel={groupId ? `group:${groupId}` : `device:${d.id}`} transform={`translate(${d.position.x} ${d.position.z})`}>
      {lit && <circle class="dev-glow" r={r * 2.1} style={`fill:${d.color ?? '#ffd29a'}`} />}
      <circle class="dev-bg" r={r} style={light ? `--dev-color:${d.color ?? '#ffd29a'}` : undefined} />
      <path class="dev-icon" d={iconPath(DEVICE_ICON[d.kind])} transform={`translate(${-12 * s} ${-12 * s}) scale(${s})`} />
      {count && (
        <g transform={`translate(${r * 0.85} ${-r * 0.85})`}>
          <circle class="dev-badge" r={r * 0.62} />
          <text class="dev-badge-text" font-size={r * 0.85} text-anchor="middle" dominant-baseline="central">{count}</text>
        </g>
      )}
    </g>
  );
}

export function DimensionSym({ d, px, auto }: { d: Pick<Dimension, 'a' | 'b' | 'offset'> & { id?: string }; px: number; auto?: boolean }) {
  const ax = d.a.x, az = d.a.z, bx = d.b.x, bz = d.b.z;
  const L = Math.hypot(bx - ax, bz - az);
  if (L < 1e-4) return null;
  const ux = (bx - ax) / L, uz = (bz - az) / L;
  const nx = -uz, nz = ux;
  const o = d.offset;
  const A: Pt = [ax + nx * o, az + nz * o], B: Pt = [bx + nx * o, bz + nz * o];
  let ang = deg(Math.atan2(uz, ux));
  if (ang > 90) ang -= 180;
  if (ang <= -90) ang += 180;
  const tick = 4 * px;
  const mid: Pt = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  const ext = (P: Pt, Q: Pt) => `M${P[0]} ${P[1]}L${Q[0] + nx * Math.sign(o || 1) * 3 * px} ${Q[1] + nz * Math.sign(o || 1) * 3 * px}`;
  const fs = 10.5 * px;
  const label = L < 10 ? L.toFixed(2) : L.toFixed(1);
  const lx = mid[0], lz = mid[1];
  return (
    <g class={`dim ${auto ? 'auto' : ''}`} data-sel={d.id ? `dimension:${d.id}` : undefined}>
      {Math.abs(o) > 1e-6 && <path class="dim-ext" d={ext([ax, az], A) + ext([bx, bz], B)} />}
      <path class="dim-line" d={`M${A[0]} ${A[1]}L${B[0]} ${B[1]}`} />
      <path class="dim-tick" d={[A, B].map((P) => `M${P[0] - (ux + nx) * tick} ${P[1] - (uz + nz) * tick}L${P[0] + (ux + nx) * tick} ${P[1] + (uz + nz) * tick}`).join('')} />
      <text class="dim-text" font-size={fs} stroke-width={3 * px} text-anchor="middle" transform={`translate(${lx} ${lz}) rotate(${ang}) translate(0 ${-3 * px})`}>{label}</text>
    </g>
  );
}

/** Exterior dimension chains along the four sides of the wall graph. */
function AutoDims({ doc, px }: { doc: PlanDoc; idx: WallIndex; px: number }) {
  if (doc.nodes.length < 2) return null;
  const xs = doc.nodes.map((n) => n.x), zs = doc.nodes.map((n) => n.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const maxT = Math.max(0.1, ...doc.walls.map((w) => w.thickness));
  const near = 0.35;
  const uniq = (v: number[]) => {
    const s = v.slice().sort((a, b) => a - b);
    return s.filter((x, i) => i === 0 || x - s[i - 1] > 0.02);
  };
  const out: preact.JSX.Element[] = [];
  const gap1 = maxT / 2 + 26 * px, gap2 = gap1 + 20 * px;
  const chain = (vals: number[], fixed: number, horiz: boolean, sign: number, key: string) => {
    const v = uniq(vals);
    for (let i = 0; i + 1 < v.length; i++) {
      const a = horiz ? { x: v[i], z: fixed } : { x: fixed, z: v[i] };
      const b = horiz ? { x: v[i + 1], z: fixed } : { x: fixed, z: v[i + 1] };
      // offset sign: normal of a→b is (-uz, ux)
      const n = horiz ? 1 : -1;
      out.push(<DimensionSym key={`${key}${i}`} d={{ a, b, offset: gap1 * sign * n }} px={px} auto />);
    }
    if (v.length > 2) {
      const a = horiz ? { x: v[0], z: fixed } : { x: fixed, z: v[0] };
      const b = horiz ? { x: v[v.length - 1], z: fixed } : { x: fixed, z: v[v.length - 1] };
      const n = horiz ? 1 : -1;
      out.push(<DimensionSym key={`${key}T`} d={{ a, b, offset: gap2 * sign * n }} px={px} auto />);
    }
  };
  chain(doc.nodes.filter((n) => n.z - minZ < near).map((n) => n.x), minZ, true, -1, 't');
  chain(doc.nodes.filter((n) => maxZ - n.z < near).map((n) => n.x), maxZ, true, 1, 'b');
  chain(doc.nodes.filter((n) => n.x - minX < near).map((n) => n.z), minX, false, -1, 'l');
  chain(doc.nodes.filter((n) => maxX - n.x < near).map((n) => n.z), maxX, false, 1, 'r');
  return <g class="auto-dims">{out}</g>;
}

function ScanOverlay({ doc }: { doc: PlanDoc }) {
  const s = doc.scan!;
  return (
    <g class="scan-overlay" style="pointer-events:none">
      {s.floors.map((f, i) => <path key={'f' + i} class="scan-floor" d={polyPath(f.poly)} />)}
      {s.walls.map((w, i) => <path key={'w' + i} class="scan-wall" d={polyPath(w)} />)}
      {s.furniture.map((f, i) => <path key={'u' + i} class="scan-furn" d={polyPath(f.corners)} />)}
    </g>
  );
}

/** Centre point of an opening (for hit tests and labels). */
export function openingCenter(o: Opening, idx: WallIndex): Pt | null {
  const w = idx.walls.get(o.wallId);
  const g = w && wallGeo(w, idx);
  return g ? pointAlong(g, o.offset) : null;
}
