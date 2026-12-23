import { useRef } from 'preact/hooks';
import { Fragment } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import {
  doc, tool, prefs, setPrefs, canUndo, canRedo, undo, redo, undoLabel, redoLabel, selection, dialog, apply,
  roomToolMode, deviceKind, wallDefaults, furnitureToPlace, screen, type ToolId,
} from '../state/store';
import { DEVICE_KINDS } from '../model/types';
import { Icon, DEVICE_ICON } from './icons';
import { Segmented, Toggle, NumField } from './fields';
import { PlanView } from '../editor2d/PlanView';
import { Inspector } from './Inspector';
import { LayersPanel } from './LayersPanel';
import { areas, fmtArea } from '../editor2d/derived';
import { viewport } from '../editor2d/viewport';
import { openFilePicker } from '../app/files';
import { flushSave } from '../persistence/project';
import { getItem } from '../library/catalog';
import { cancelGesture, finishChain } from '../editor2d/interaction';

const View3D = lazy(() => import('../view3d/View3D').then((m) => ({ default: m.View3D })));
const LibraryPanel = lazy(() => import('../library/LibraryPanel').then((m) => ({ default: m.LibraryPanel })));

export const TOOLS: { id: ToolId; label: string; icon: string; key: string }[] = [
  { id: 'select', label: 'Select / move', icon: 'select', key: 'V' },
  { id: 'wall', label: 'Draw wall', icon: 'wall', key: 'W' },
  { id: 'room', label: 'Draw room', icon: 'room', key: 'R' },
  { id: 'door', label: 'Door', icon: 'door', key: 'D' },
  { id: 'window', label: 'Window', icon: 'window', key: 'N' },
  { id: 'opening', label: 'Opening', icon: 'opening', key: 'O' },
  { id: 'furniture', label: 'Furniture', icon: 'furniture', key: 'F' },
  { id: 'device', label: 'Device', icon: 'device', key: 'L' },
  { id: 'measure', label: 'Measure', icon: 'measure', key: 'M' },
  { id: 'text', label: 'Text label', icon: 'text', key: 'T' },
];

export function setTool(t: ToolId) {
  if (tool.value === t) return;
  finishChain();
  cancelGesture();
  tool.value = t;
  if (t === 'furniture') setPrefs({ rightPanel: 'library' });
}

export function Editor() {
  const p = prefs.value;
  const mode = p.viewMode;
  const split = useRef<HTMLDivElement>(null);
  const onDivider = (e: PointerEvent) => {
    const el = split.current!;
    const rect = el.getBoundingClientRect();
    (e.target as Element).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setPrefs({ splitRatio: Math.max(0.2, Math.min(0.8, (ev.clientX - rect.left) / rect.width)) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div class="editor">
      <TopBar />
      <div class="editor-body">
        <Toolbar />
        <main class="workspace">
          <OptionsBar />
          <div class={`views mode-${mode}`} ref={split} style={{ '--split': `${p.splitRatio * 100}%` } as any}>
            {mode !== '3d' && <section class="view view-2d" aria-label="2D plan"><PlanView /></section>}
            {mode === 'split' && (
              <div class="divider" role="separator" aria-orientation="vertical" aria-label="Resize views" tabIndex={0} onPointerDown={onDivider}
                onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPrefs({ splitRatio: Math.max(0.2, p.splitRatio - 0.05) }); if (e.key === 'ArrowRight') setPrefs({ splitRatio: Math.min(0.8, p.splitRatio + 0.05) }); }} />
            )}
            {mode !== '2d' && (
              <section class="view view-3d" aria-label="3D preview">
                <Suspense fallback={<div class="loading">Loading 3D…</div>}><View3D /></Suspense>
              </section>
            )}
          </div>
          <StatusBar />
        </main>
        <RightPanel />
      </div>
    </div>
  );
}

function TopBar() {
  const d = doc.value;
  const p = prefs.value;
  return (
    <header class="topbar">
      <button class="brand" title="Projects" aria-label="Back to projects" onClick={async () => { await flushSave(); screen.value = 'start'; }}>
        <span class="logo" aria-hidden="true"><Icon name="room" size={16} /></span>
        <span class="brand-name">Planform</span>
      </button>
      <input class="project-name" aria-label="Project name" value={d.meta.name}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        onBlur={(e) => { const v = (e.target as HTMLInputElement).value.trim(); if (v && v !== d.meta.name) apply('Rename plan', (dd) => { dd.meta.name = v; }); }} />
      <div class="tb-group">
        <button class="icon-btn" disabled={!canUndo.value} onClick={undo} title={`Undo ${undoLabel.value} (Ctrl+Z)`} aria-label="Undo"><Icon name="undo" /></button>
        <button class="icon-btn" disabled={!canRedo.value} onClick={redo} title={`Redo ${redoLabel.value} (Ctrl+Shift+Z)`} aria-label="Redo"><Icon name="redo" /></button>
      </div>
      <div class="spacer" />
      <Segmented label="View mode" value={p.viewMode} onChange={(v) => setPrefs({ viewMode: v })} options={[
        { id: '2d', label: '2D', icon: <Icon name="plan2d" size={16} />, title: '2D only (1)' },
        { id: 'split', label: 'Split', icon: <Icon name="split" size={16} />, title: 'Split view (2)' },
        { id: '3d', label: '3D', icon: <Icon name="cube" size={16} />, title: '3D only (3)' },
      ]} />
      <div class="spacer" />
      <button class="btn" onClick={openFilePicker} title="Import a scan (.glb/.gltf/.zip), a plan (.json) or an underlay image"><Icon name="upload" />Import</button>
      <button class="btn primary" onClick={() => { dialog.value = { kind: 'export' }; }}><Icon name="download" />Export</button>
      <button class="icon-btn" onClick={() => { const t = p.theme === 'dark' ? 'light' : 'dark'; setPrefs({ theme: t }); document.documentElement.dataset.theme = t; }} title="Toggle light/dark theme" aria-label="Toggle theme">
        <Icon name={p.theme === 'dark' ? 'sun' : 'moon'} />
      </button>
      <button class="icon-btn" onClick={() => { dialog.value = { kind: 'shortcuts' }; }} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts"><Icon name="help" /></button>
    </header>
  );
}

function Toolbar() {
  const t = tool.value;
  return (
    <nav class="toolbar" aria-label="Tools">
      {TOOLS.map((x, i) => (
        <Fragment key={x.id}>
          {(i === 3 || i === 6 || i === 8) && <hr />}
          <button class={`tool ${t === x.id ? 'on' : ''}`} aria-pressed={t === x.id} aria-label={`${x.label} (${x.key})`} title={`${x.label} (${x.key})`} onClick={() => setTool(x.id)}>
            <Icon name={x.icon} size={20} />
            <span class="tool-key" aria-hidden="true">{x.key}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

function OptionsBar() {
  const t = tool.value;
  const p = prefs.value;
  const wd = wallDefaults.value;
  return (
    <div class="options-bar" role="toolbar" aria-label="Tool options">
      <span class="opt-title">{TOOLS.find((x) => x.id === t)?.label ?? (t === 'calibrate' ? 'Calibrate underlay' : '')}</span>
      {t === 'wall' && (
        <>
          <NumField label="Thickness" unit="m" value={wd.thickness} min={0.02} max={1} onCommit={(v) => { wallDefaults.value = { ...wd, thickness: v }; }} />
          <NumField label="Height" unit="m" value={wd.height} min={0.5} max={8} onCommit={(v) => { wallDefaults.value = { ...wd, height: v }; }} />
        </>
      )}
      {t === 'room' && (
        <Segmented label="Room tool mode" value={roomToolMode.value} onChange={(v) => { roomToolMode.value = v; }} options={[
          { id: 'polygon', label: 'Draw polygon' }, { id: 'detect', label: 'Detect from walls (click inside)' },
        ]} />
      )}
      {t === 'device' && (
        <div class="device-picker" role="radiogroup" aria-label="Device kind">
          {DEVICE_KINDS.map((k) => (
            <button key={k.id} role="radio" aria-checked={deviceKind.value === k.id} class={`chip ${deviceKind.value === k.id ? 'on' : ''}`} onClick={() => { deviceKind.value = k.id; }} title={k.label}>
              <Icon name={DEVICE_ICON[k.id]} size={15} /><span>{k.label}</span>
            </button>
          ))}
        </div>
      )}
      {t === 'furniture' && <span class="muted">Placing: <b>{getItem(furnitureToPlace.value).name}</b> — pick another in the library, or drag items from it onto the plan.</span>}
      <div class="spacer" />
      <Toggle label="Snap" checked={p.snapping} onChange={(v) => setPrefs({ snapping: v })} hint="Snapping (hold Alt to disable temporarily)" />
      <Toggle label="Grid" checked={p.grid} onChange={(v) => setPrefs({ grid: v })} />
      <Toggle label="Auto-dimension" checked={p.autoDim} onChange={(v) => setPrefs({ autoDim: v })} hint="Exterior dimension chains" />
    </div>
  );
}

function StatusBar() {
  const d = doc.value;
  const a = areas(d);
  const sel = selection.value;
  return (
    <footer class="statusbar" aria-live="polite">
      <span class="area-pill" title="Sum of the room polygons, measured inside the walls"><b>Interior</b> {fmtArea(a.interior)} <small>inside walls</small></span>
      <span class="area-pill" title="Footprint measured to the wall centrelines"><b>Gross</b> {fmtArea(a.gross)} <small>to wall centrelines</small></span>
      <span class="muted">{d.rooms.length} rooms</span>
      <div class="spacer" />
      {sel.length > 0 && <span class="muted">{sel.length} selected</span>}
      <span class="muted">{Math.round(viewport.value.ppm)} px/m</span>
    </footer>
  );
}

function RightPanel() {
  const panel = prefs.value.rightPanel;
  return (
    <aside class="rightpanel" aria-label="Side panel">
      <div class="tabs" role="tablist">
        {([['inspector', 'Inspector', 'inspector'], ['library', 'Library', 'library'], ['layers', 'Layers', 'layers']] as const).map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={panel === id} class={panel === id ? 'on' : ''} onClick={() => setPrefs({ rightPanel: id })}>
            <Icon name={icon} size={16} />{label}
          </button>
        ))}
      </div>
      <div class="panel-body" role="tabpanel">
        {panel === 'inspector' && <Inspector />}
        {panel === 'library' && <Suspense fallback={<div class="loading">Loading library…</div>}><LibraryPanel /></Suspense>}
        {panel === 'layers' && <LayersPanel />}
      </div>
    </aside>
  );
}
