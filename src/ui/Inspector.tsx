import type { Device, Furniture, Opening, PlanDoc, Room, RoomType, SelItem, Wall, WallNode } from '../model/types';
import { DEVICE_KINDS, FLOOR_MATERIALS, ROOM_TYPES, defaultRoomMaterial, isLightKind } from '../model/types';
import { apply, doc, selection, select, tool, toast } from '../state/store';
import { assignDeviceRooms, cleanupGroups, clampOpenings, deleteItems, duplicateItems, mergeAtNode, moveNode, setWallLength, splitWall, uid, wallLength } from '../model/ops';
import { NumField, TextField, SelectField, ColorField, Toggle, Section } from './fields';
import { Icon } from './icons';
import { areas, fmtArea, wallIndex } from '../editor2d/derived';
import { wallGeo } from '../geometry/walls';
import { detectRooms, matchRooms } from '../geometry/rooms';
import { polygonArea, perimeter } from '../geometry/polygon';
import { CATALOG, CATEGORIES, getItem, customCatalog } from '../library/catalog';
import { ROOM_TINT } from '../editor2d/PlanLayers';
import { UnderlayPanel } from './Underlay';

const deg = (r: number) => (((r * 180) / Math.PI) % 360 + 360) % 360;

export function Inspector() {
  const sel = selection.value;
  const d = doc.value;
  if (!sel.length) return <PlanSummary d={d} />;
  if (sel.length > 1) return <MultiInspector d={d} sel={sel} />;
  const s = sel[0];
  switch (s.kind) {
    case 'wall': { const w = d.walls.find((x) => x.id === s.id); return w ? <WallInspector w={w} d={d} /> : null; }
    case 'node': { const n = d.nodes.find((x) => x.id === s.id); return n ? <NodeInspector n={n} d={d} /> : null; }
    case 'opening': { const o = d.openings.find((x) => x.id === s.id); return o ? <OpeningInspector o={o} d={d} /> : null; }
    case 'room': { const r = d.rooms.find((x) => x.id === s.id); return r ? <RoomInspector r={r} d={d} /> : null; }
    case 'furniture': { const f = d.furniture.find((x) => x.id === s.id); return f ? <FurnitureInspector f={f} /> : null; }
    case 'device': { const x = d.devices.find((y) => y.id === s.id); return x ? <DeviceInspector dev={x} d={d} /> : null; }
    case 'label': {
      const l = d.labels.find((x) => x.id === s.id);
      if (!l) return null;
      return (
        <Section title="Text label" actions={<DeleteBtn />}>
          <TextField id="insp-label-text" label="Text" value={l.text} onCommit={(v) => apply('Edit label', (dd) => { dd.labels.find((x) => x.id === l.id)!.text = v; })} />
          <NumField label="Size" unit="m" value={l.size} min={0.05} max={3} onCommit={(v) => apply('Edit label', (dd) => { dd.labels.find((x) => x.id === l.id)!.size = v; })} />
        </Section>
      );
    }
    case 'dimension': {
      const m = d.dimensions.find((x) => x.id === s.id);
      if (!m) return null;
      return (
        <Section title="Dimension" actions={<DeleteBtn />}>
          <p class="readout big">{Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z).toFixed(3)} m</p>
          <NumField label="Offset" unit="m" value={m.offset} onCommit={(v) => apply('Edit dimension', (dd) => { dd.dimensions.find((x) => x.id === m.id)!.offset = v; })} />
        </Section>
      );
    }
  }
}

function DeleteBtn() {
  return <button class="icon-btn danger" title="Delete (Del)" aria-label="Delete selection" onClick={deleteSelection}><Icon name="trash" /></button>;
}

export function deleteSelection() {
  const sel = selection.value;
  if (!sel.length) return;
  apply(sel.length > 1 ? `Delete ${sel.length} items` : 'Delete', (d) => deleteItems(d, sel));
  select([]);
}

export function duplicateSelection() {
  const sel = selection.value;
  if (!sel.length) return;
  const out = apply('Duplicate', (d) => duplicateItems(d, sel));
  if (out.length) select(out);
  else toast('Only furniture, devices, labels and openings can be duplicated');
}

function WallInspector({ w, d }: { w: Wall; d: PlanDoc }) {
  const L = wallLength(d, w);
  const set = (label: string, fn: (x: Wall) => void) => apply(label, (dd) => { fn(dd.walls.find((x) => x.id === w.id)!); clampOpenings(dd); });
  const openings = d.openings.filter((o) => o.wallId === w.id);
  return (
    <>
      <Section title="Wall" actions={<DeleteBtn />}>
        <NumField id="insp-wall-length" label="Length" unit="m" value={L} min={0.05} max={100} onCommit={(v) => apply('Set wall length', (dd) => setWallLength(dd, w.id, v))} title="Moves the end corner. Tip: select a wall and just type a number." />
        <NumField label="Thickness" unit="m" value={w.thickness} min={0.02} max={1} onCommit={(v) => set('Set wall thickness', (x) => { x.thickness = v; })} />
        <NumField label="Height" unit="m" value={w.height} min={0.3} max={10} onCommit={(v) => set('Set wall height', (x) => { x.height = v; })} />
        <div class="btn-row">
          <button class="btn" onClick={() => { const id = apply('Split wall', (dd) => splitWall(dd, w.id, L / 2)); select([{ kind: 'node', id }]); }}><Icon name="plus" />Split in middle</button>
          <button class="btn" onClick={() => select([{ kind: 'wall', id: w.id }, ...connected(d, w)], false)}>Select connected</button>
        </div>
        <p class="muted small">Drag the wall to move it parallel to itself; drag a corner dot to move every wall connected to it. Double-click a wall to split it there.</p>
      </Section>
      {openings.length > 0 && (
        <Section title={`On this wall (${openings.length})`}>
          <ul class="mini-list">
            {openings.map((o) => <li key={o.id}><button class="link" onClick={() => select([{ kind: 'opening', id: o.id }])}>{o.kind} · {o.width.toFixed(2)} m</button></li>)}
          </ul>
        </Section>
      )}
      {w.sourceScanNode && <p class="muted small pad">From scan: <code>{w.sourceScanNode}</code></p>}
    </>
  );
}

function connected(d: PlanDoc, w: Wall): SelItem[] {
  return d.walls.filter((x) => x.id !== w.id && (x.a === w.a || x.b === w.a || x.a === w.b || x.b === w.b)).map((x) => ({ kind: 'wall' as const, id: x.id }));
}

function NodeInspector({ n, d }: { n: WallNode; d: PlanDoc }) {
  const walls = d.walls.filter((w) => w.a === n.id || w.b === n.id);
  return (
    <Section title="Corner" actions={<DeleteBtn />}>
      <div class="grid2">
        <NumField label="X" unit="m" value={n.x} onCommit={(v) => apply('Move corner', (dd) => moveNode(dd, n.id, [v, n.z]))} />
        <NumField label="Z" unit="m" value={n.z} onCommit={(v) => apply('Move corner', (dd) => moveNode(dd, n.id, [n.x, v]))} />
      </div>
      <p class="muted small">{walls.length} wall{walls.length === 1 ? '' : 's'} meet here. Deleting a corner deletes its walls.</p>
      {walls.length === 2 && (
        <button class="btn" onClick={() => {
          const ok = apply('Merge walls', (dd) => mergeAtNode(dd, n.id));
          if (ok) select([]); else toast('The two walls are not in line, so they cannot be merged', 'error');
        }}>Merge the two walls</button>
      )}
    </Section>
  );
}

function OpeningInspector({ o, d }: { o: Opening; d: PlanDoc }) {
  const w = d.walls.find((x) => x.id === o.wallId);
  const g = w && wallGeo(w, wallIndex(d));
  const set = (label: string, fn: (x: Opening) => void) => apply(label, (dd) => { fn(dd.openings.find((x) => x.id === o.id)!); clampOpenings(dd); });
  const kinds = [{ id: 'door', label: 'Door' }, { id: 'sliding', label: 'Sliding door' }, { id: 'opening', label: 'Opening (no door)' }, { id: 'window', label: 'Window' }] as const;
  return (
    <Section title={kinds.find((k) => k.id === o.kind)?.label ?? 'Opening'} actions={<DeleteBtn />}>
      <SelectField label="Type" value={o.kind} options={kinds as any} onChange={(v) => set('Change opening type', (x) => {
        x.kind = v as Opening['kind'];
        if (v === 'window' && x.bottom < 0.3) { x.bottom = 0.9; x.top = Math.max(x.top, 2.1); }
        if (v !== 'window') x.bottom = 0;
      })} />
      <div class="grid2">
        <NumField label="Width" unit="m" value={o.width} min={0.2} max={g?.length ?? 10} onCommit={(v) => set('Set opening width', (x) => { x.width = v; })} />
        <NumField label="From corner" unit="m" value={o.offset - o.width / 2} min={0} max={g ? g.length - o.width : 10} onCommit={(v) => set('Move opening', (x) => { x.offset = v + x.width / 2; })} />
        <NumField label={o.kind === 'window' ? 'Sill' : 'Bottom'} unit="m" value={o.bottom} min={0} max={o.top - 0.1} onCommit={(v) => set('Set sill', (x) => { x.bottom = v; })} />
        <NumField label="Head" unit="m" value={o.top} min={o.bottom + 0.1} max={w?.height ?? 5} onCommit={(v) => set('Set head', (x) => { x.top = v; })} />
      </div>
      {(o.kind === 'door') && (
        <div class="btn-row">
          <button class="btn" onClick={() => set('Flip hinge', (x) => { x.hinge = x.hinge === 'start' ? 'end' : 'start'; })} title="Move the hinge to the other jamb"><Icon name="flip" />Flip hinge</button>
          <button class="btn" onClick={() => set('Flip swing', (x) => { x.swing = x.swing === 'left' ? 'right' : 'left'; })} title="Open to the other side of the wall"><Icon name="rotate" />Flip side</button>
        </div>
      )}
      <p class="muted small">Drag it along its wall; drag the square handles to resize.</p>
      {o.sourceScanNode && <p class="muted small">From scan: <code>{o.sourceScanNode}</code></p>}
    </Section>
  );
}

function RoomInspector({ r, d }: { r: Room; d: PlanDoc }) {
  const set = (label: string, fn: (x: Room) => void) => apply(label, (dd) => fn(dd.rooms.find((x) => x.id === r.id)!));
  const a = areas(d).perRoom.find((x) => x.id === r.id);
  return (
    <>
      <Section title="Room" actions={<DeleteBtn />}>
        <TextField label="Name" value={r.name} onCommit={(v) => set('Rename room', (x) => { x.name = v || 'Room'; })} />
        <SelectField label="Type" value={r.type} options={ROOM_TYPES} onChange={(v) => set('Change room type', (x) => {
          const wasDefault = !x.floorMaterial || x.floorMaterial === defaultRoomMaterial(x.type);
          x.type = v as RoomType;
          if (wasDefault) x.floorMaterial = defaultRoomMaterial(x.type);
        })} />
        <SelectField label="Floor" value={r.floorMaterial ?? defaultRoomMaterial(r.type)} options={FLOOR_MATERIALS} onChange={(v) => set('Change floor', (x) => { x.floorMaterial = v as Room['floorMaterial']; })} />
        <div class="row gap">
          <ColorField label="Colour" value={r.color ?? ROOM_TINT[r.type]} onChange={(v) => set('Room colour', (x) => { x.color = v; })} />
          {r.color && <button class="btn small" onClick={() => set('Reset room colour', (x) => { delete x.color; })}>Reset</button>}
        </div>
        <dl class="stats">
          <dt>Interior area</dt><dd>{fmtArea(a?.interior ?? polygonArea(r.poly))}</dd>
          <dt>Perimeter</dt><dd>{perimeter(r.poly).toFixed(2)} m</dd>
          <dt>Corners</dt><dd>{r.poly.length}</dd>
        </dl>
        <p class="muted small">Drag the square handles to edit the outline; double-click an edge to add a point, double-click a point to remove it. Drag the label to move it.</p>
        {r.labelOffset && <button class="btn small" onClick={() => set('Reset label', (x) => { delete x.labelOffset; })}>Re-centre label</button>}
      </Section>
    </>
  );
}

function FurnitureInspector({ f }: { f: Furniture }) {
  const it = getItem(f.libraryId);
  const set = (label: string, fn: (x: Furniture) => void) => apply(label, (dd) => fn(dd.furniture.find((x) => x.id === f.id)!));
  const options = [...CATEGORIES.flatMap((c) => CATALOG.filter((x) => x.category === c)), ...customCatalog()].map((x) => ({ id: x.id, label: `${x.category} · ${x.name}` }));
  if (!options.some((o) => o.id === f.libraryId)) options.unshift({ id: f.libraryId, label: it.name });
  return (
    <>
      <Section title={it.name} actions={<DeleteBtn />}>
        <SelectField label="Model" value={f.libraryId} options={options} onChange={(v) => set('Swap furniture', (x) => {
          const n = getItem(v);
          x.libraryId = v;
          // keep the footprint when it is plausible for the new model, else use its default
          const fits = x.size.w >= n.min.w && x.size.w <= n.max.w && x.size.d >= n.min.d && x.size.d <= n.max.d;
          if (!fits) x.size = { ...n.size };
          if (x.size.h < n.min.h || x.size.h > n.max.h) x.size.h = n.size.h;
          x.position.y = n.elevation ?? 0;
        })} />
        <div class="grid3">
          <NumField label="W" unit="m" value={f.size.w} min={0.02} max={10} onCommit={(v) => set('Resize', (x) => { x.size.w = v; })} />
          <NumField label="D" unit="m" value={f.size.d} min={0.01} max={10} onCommit={(v) => set('Resize', (x) => { x.size.d = v; })} />
          <NumField label="H" unit="m" value={f.size.h} min={0.005} max={6} onCommit={(v) => set('Resize', (x) => { x.size.h = v; })} />
        </div>
        <div class="grid3">
          <NumField label="X" unit="m" value={f.position.x} onCommit={(v) => set('Move', (x) => { x.position.x = v; })} />
          <NumField label="Z" unit="m" value={f.position.z} onCommit={(v) => set('Move', (x) => { x.position.z = v; })} />
          <NumField label="Elev." unit="m" value={f.position.y} min={0} max={5} onCommit={(v) => set('Set elevation', (x) => { x.position.y = v; })} />
        </div>
        <NumField label="Rotation" unit="°" digits={0} step={15} value={Math.round(deg(f.rotationY))} onCommit={(v) => set('Rotate', (x) => { x.rotationY = (v * Math.PI) / 180; })} />
        <div class="row gap">
          <ColorField label="Colour" value={f.color ?? it.color ?? '#b8b2a7'} onChange={(v) => set('Furniture colour', (x) => { x.color = v; })} />
          {f.color && <button class="btn small" onClick={() => set('Reset colour', (x) => { delete x.color; })}>Reset</button>}
        </div>
        <div class="btn-row">
          <button class="btn" onClick={() => set('Rotate 90°', (x) => { x.rotationY += Math.PI / 2; })}><Icon name="rotate" />90°</button>
          <button class="btn" onClick={() => set('Flip', (x) => { x.flipX = !x.flipX; })}><Icon name="flip" />Flip</button>
          <button class="btn" onClick={duplicateSelection}><Icon name="copy" />Duplicate</button>
        </div>
        <button class="btn ghost small" onClick={() => set('Reset size', (x) => { x.size = { ...it.size }; })}>Reset to default size</button>
      </Section>
      {f.sourceScanNode && <p class="muted small pad">Replaces scanned <code>{f.sourceScanNode}</code>, fitted to its bounding box.</p>}
    </>
  );
}

function DeviceInspector({ dev, d }: { dev: Device; d: PlanDoc }) {
  const set = (label: string, fn: (x: Device) => void) => apply(label, (dd) => { fn(dd.devices.find((x) => x.id === dev.id)!); assignDeviceRooms(dd); });
  const group = dev.groupId ? d.deviceGroups.find((g) => g.id === dev.groupId) : undefined;
  const members = group ? d.devices.filter((x) => x.groupId === group.id) : [];
  const light = isLightKind(dev.kind);
  return (
    <>
      {group && (
        <Section title="Fixture group" actions={<button class="btn small" onClick={() => ungroup(group.id)}><Icon name="ungroup" />Ungroup</button>}>
          <TextField label="Fixture name" value={group.name} onCommit={(v) => apply('Rename group', (dd) => { dd.deviceGroups.find((g) => g.id === group.id)!.name = v; })} />
          <ul class="mini-list">
            {members.map((m) => (
              <li key={m.id} class={m.id === dev.id ? 'current' : ''}>
                <button class="link" onClick={() => select([{ kind: 'device', id: m.id }])}>{m.name}</button>
              </li>
            ))}
          </ul>
          <button class="btn small" onClick={() => select(members.map((m) => ({ kind: 'device' as const, id: m.id })))}>Select whole fixture</button>
        </Section>
      )}
      <Section title={DEVICE_KINDS.find((k) => k.id === dev.kind)?.label ?? 'Device'} actions={<DeleteBtn />}>
        <TextField label="Name" value={dev.name} onCommit={(v) => set('Rename device', (x) => { x.name = v; })} />
        <SelectField label="Kind" value={dev.kind} options={DEVICE_KINDS} onChange={(v) => set('Change device kind', (x) => { x.kind = v as Device['kind']; if (isLightKind(x.kind)) { x.color ??= '#ffd29a'; x.intensity ??= 1; x.on ??= true; } })} />
        <div class="grid3">
          <NumField label="X" unit="m" value={dev.position.x} onCommit={(v) => set('Move device', (x) => { x.position.x = v; })} />
          <NumField label="Z" unit="m" value={dev.position.z} onCommit={(v) => set('Move device', (x) => { x.position.z = v; })} />
          <NumField label="Height" unit="m" value={dev.position.y} min={0} max={6} onCommit={(v) => set('Set height', (x) => { x.position.y = v; })} />
        </div>
        <SelectField label="Room" value={dev.roomLocked ? dev.roomId ?? '' : '__auto'} options={[{ id: '__auto', label: `Automatic${dev.roomId && !dev.roomLocked ? ` (${d.rooms.find((r) => r.id === dev.roomId)?.name ?? '—'})` : ''}` }, { id: '', label: 'No room' }, ...d.rooms.map((r) => ({ id: r.id, label: r.name }))]}
          onChange={(v) => set('Assign room', (x) => {
            if (v === '__auto') { delete x.roomLocked; return; }
            x.roomLocked = true;
            if (v) x.roomId = v; else delete x.roomId;
          })} />
        {light && (
          <>
            <Toggle label={dev.on === false ? 'Off' : 'On'} checked={dev.on !== false} onChange={(v) => set(v ? 'Light on' : 'Light off', (x) => { x.on = v; })} />
            <ColorField label="Light colour" value={dev.color ?? '#ffd29a'} onChange={(v) => set('Light colour', (x) => { x.color = v; })} />
            <NumField label="Intensity" value={dev.intensity ?? 1} min={0} max={3} step={0.1} digits={1} onCommit={(v) => set('Light intensity', (x) => { x.intensity = v; })} />
          </>
        )}
        {dev.points && <p class="muted small">LED strip, {dev.points.length} points, {dev.points.reduce((s, p, i) => (i ? s + Math.hypot(p.x - dev.points![i - 1].x, p.z - dev.points![i - 1].z) : 0), 0).toFixed(2)} m long.</p>}
        <div class="btn-row"><button class="btn" onClick={duplicateSelection}><Icon name="copy" />Duplicate</button></div>
      </Section>
    </>
  );
}

export function groupSelection() {
  const devs = selection.value.filter((s) => s.kind === 'device');
  if (devs.length < 2) { toast('Select two or more devices to group them into one fixture'); return; }
  const id = uid('grp');
  apply('Group devices', (d) => {
    d.deviceGroups.push({ id, name: `Fixture ${d.deviceGroups.length + 1}` });
    for (const s of devs) { const x = d.devices.find((y) => y.id === s.id); if (x) x.groupId = id; }
    cleanupGroups(d);
  });
  toast(`Grouped ${devs.length} devices into one fixture`, 'success');
}

function ungroup(gid: string) {
  apply('Ungroup', (d) => {
    for (const x of d.devices) if (x.groupId === gid) delete x.groupId;
    d.deviceGroups = d.deviceGroups.filter((g) => g.id !== gid);
  });
}

function MultiInspector({ d, sel }: { d: PlanDoc; sel: SelItem[] }) {
  const counts = new Map<string, number>();
  for (const s of sel) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
  const movable = sel.filter((s) => s.kind === 'furniture' || s.kind === 'device');
  const devices = sel.filter((s) => s.kind === 'device');
  const align = (mode: 'left' | 'cx' | 'right' | 'top' | 'cz' | 'bottom') => {
    apply('Align', (dd) => {
      const items = movable.map((s) => (s.kind === 'furniture' ? dd.furniture.find((x) => x.id === s.id) : dd.devices.find((x) => x.id === s.id))).filter(Boolean) as { position: { x: number; z: number } }[];
      const xs = items.map((i) => i.position.x), zs = items.map((i) => i.position.z);
      const v = mode === 'left' ? Math.min(...xs) : mode === 'right' ? Math.max(...xs) : mode === 'cx' ? (Math.min(...xs) + Math.max(...xs)) / 2
        : mode === 'top' ? Math.min(...zs) : mode === 'bottom' ? Math.max(...zs) : (Math.min(...zs) + Math.max(...zs)) / 2;
      for (const i of items) { if (mode === 'left' || mode === 'right' || mode === 'cx') i.position.x = v; else i.position.z = v; }
      assignDeviceRooms(dd);
    });
  };
  return (
    <Section title={`${sel.length} items selected`} actions={<DeleteBtn />}>
      <p class="muted">{[...counts.entries()].map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(' · ')}</p>
      {movable.length > 1 && (
        <>
          <h4 class="sub">Align centres</h4>
          <div class="btn-row wrap">
            <button class="btn small" onClick={() => align('left')}>Left</button>
            <button class="btn small" onClick={() => align('cx')}>Centre</button>
            <button class="btn small" onClick={() => align('right')}>Right</button>
            <button class="btn small" onClick={() => align('top')}>Top</button>
            <button class="btn small" onClick={() => align('cz')}>Middle</button>
            <button class="btn small" onClick={() => align('bottom')}>Bottom</button>
          </div>
        </>
      )}
      {devices.length > 1 && <button class="btn primary" onClick={groupSelection}><Icon name="group" />Group into one fixture (Ctrl+G)</button>}
      <div class="btn-row"><button class="btn" onClick={duplicateSelection}><Icon name="copy" />Duplicate</button></div>
      <p class="muted small">Arrow keys nudge by 1 cm (Shift: 10 cm).</p>
      {void d}
    </Section>
  );
}

export function rebuildRooms() {
  const d = doc.value;
  const faces = detectRooms(d);
  if (!faces.length) { toast('No closed rooms found in the walls', 'error'); return; }
  const matched = matchRooms(faces, d.rooms);
  apply('Rebuild rooms from walls', (dd) => {
    let n = dd.rooms.length;
    dd.rooms = faces.map((f, i) => {
      const m = matched[i];
      return m ? { ...m, poly: f.interior } : { id: uid('r'), name: `Room ${++n}`, type: 'other' as RoomType, poly: f.interior, floorMaterial: 'oak' as const };
    });
    assignDeviceRooms(dd);
  });
  toast(`${faces.length} rooms rebuilt from walls`, 'success');
}

function PlanSummary({ d }: { d: PlanDoc }) {
  const a = areas(d);
  const rooms = d.rooms.map((r) => ({ r, area: a.perRoom.find((x) => x.id === r.id)?.interior ?? 0 })).sort((x, y) => y.area - x.area);
  return (
    <>
      <Section title="Plan">
        <TextField label="Name" value={d.meta.name} onCommit={(v) => apply('Rename plan', (dd) => { dd.meta.name = v || 'Untitled plan'; })} />
        <dl class="stats area-stats">
          <dt title="Sum of room polygons, measured inside the walls">Interior area<small>inside the walls</small></dt><dd>{fmtArea(a.interior)}</dd>
          <dt title="Footprint measured to the wall centrelines">Gross area<small>to wall centrelines</small></dt><dd>{fmtArea(a.gross)}</dd>
        </dl>
        <p class="muted small">{d.rooms.length} rooms · {d.walls.length} walls · {d.openings.filter((o) => o.kind !== 'window').length} doors/openings · {d.openings.filter((o) => o.kind === 'window').length} windows · {d.furniture.length} furniture · {d.devices.length} devices</p>
        {d.meta.sourceFile && <p class="muted small">Source: <code>{d.meta.sourceFile}</code>{d.meta.scannerApp ? ` (${d.meta.scannerApp})` : ''}</p>}
      </Section>
      {rooms.length > 0 && (
        <Section title="Rooms">
          <table class="room-table">
            <tbody>
              {rooms.map(({ r, area }) => (
                <tr key={r.id} onClick={() => select([{ kind: 'room', id: r.id }])} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && select([{ kind: 'room', id: r.id }])}>
                  <td><span class="swatch" style={{ background: r.color ?? ROOM_TINT[r.type] }} />{r.name}</td>
                  <td class="num">{area.toFixed(1)} m²</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      <Section title="Tools">
        <div class="btn-row wrap">
          <button class="btn" onClick={rebuildRooms} disabled={!d.walls.length} title="Detect closed areas in the wall graph; keeps names of matching rooms">Rebuild rooms from walls</button>
          <button class="btn" onClick={() => { tool.value = 'wall'; }}>Draw walls</button>
        </div>
      </Section>
      <UnderlayPanel />
    </>
  );
}
