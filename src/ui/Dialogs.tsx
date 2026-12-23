import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { dialog, doc, toasts, numericEntry, busy, apply, selection, prefs } from '../state/store';
import { Icon } from './icons';
import { exportPlanformJson, exportLegacyJson, exportSvg, exportPng2d, exportPng3d, exportGlb, exportCsv } from '../export';
import { setWallLength } from '../model/ops';
import { chainTypedLength, applyCalibration } from '../editor2d/interaction';
import { ImportReportDialog } from './ImportReport';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('button, input, select, [tabindex]');
    first?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div class="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <header><h2>{title}</h2><button class="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Dialogs() {
  const dlg = dialog.value;
  const close = () => { dialog.value = null; };
  return (
    <>
      {dlg?.kind === 'shortcuts' && <Shortcuts onClose={close} />}
      {dlg?.kind === 'error' && (
        <Modal title={dlg.title} onClose={close}>
          <div class="error-box" role="alert"><Icon name="alert" size={22} /><p>{dlg.message}</p></div>
          {dlg.details && dlg.details.length > 0 && <ul class="error-details">{dlg.details.map((x, i) => <li key={i}><code>{x}</code></li>)}</ul>}
          <div class="modal-actions"><button class="btn primary" onClick={close}>OK</button></div>
        </Modal>
      )}
      {dlg?.kind === 'export' && <ExportDialog onClose={close} />}
      {dlg?.kind === 'importReport' && <ImportReportDialog report={dlg.report} onClose={close} />}
      <NumericEntry />
      <Toasts />
      {busy.value && <div class="busy" role="status" aria-live="assertive"><div class="spinner" />{busy.value}</div>}
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ['V', 'Select / move'], ['W', 'Draw wall'], ['R', 'Draw room'], ['D', 'Door'], ['N', 'Window'], ['O', 'Opening'],
  ['F', 'Furniture'], ['L', 'Device'], ['M', 'Measure'], ['T', 'Text label'],
  ['Del / ⌫', 'Delete selection'], ['Ctrl+D', 'Duplicate'], ['Ctrl+G', 'Group devices into a fixture'], ['Ctrl+A', 'Select all'],
  ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z / Ctrl+Y', 'Redo'], ['Ctrl+S', 'Save as file'],
  ['Arrows', 'Nudge 1 cm (Shift: 10 cm)'], ['Q / E', 'Rotate furniture 15°'], ['Space + drag', 'Pan'], ['Wheel / pinch', 'Zoom'],
  ['Alt (hold)', 'Disable snapping'], ['Shift + click', 'Add to selection'], ['Esc', 'Finish / cancel / deselect'], ['Enter', 'Finish polyline'],
  ['type a number', 'With a wall selected: set its length'], ['Double-click wall', 'Split it there'], ['1 / 2 / 3', '2D / split / 3D view'], ['Home', 'Fit plan'],
  ['WASD (walk mode)', 'Walk through in 3D'], ['?', 'This cheat sheet'],
];

function Shortcuts({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <dl class="shortcut-grid">
        {SHORTCUTS.map(([k, v]) => (<div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>))}
      </dl>
    </Modal>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const d = doc.value;
  const [mult, setMult] = useState(2);
  const [scale, setScale] = useState(50);
  const [dims, setDims] = useState(true);
  const run = async (fn: () => unknown, label: string) => {
    busy.value = `Exporting ${label}…`;
    try { await fn(); } finally { busy.value = null; }
  };
  const view3d = prefs.value.viewMode !== '2d';
  return (
    <Modal title="Export" onClose={onClose} wide>
      <div class="export-grid">
        <div class="export-card">
          <h3><Icon name="file" />Plan data</h3>
          <button class="btn primary" onClick={() => exportPlanformJson(d)}>Planform JSON</button>
          <button class="btn" onClick={() => exportLegacyJson(d)} title="rooms / walls / doors / windows / furniture — the original compact format">Legacy compact JSON</button>
          <button class="btn" onClick={() => exportCsv(d)}>Room schedule (CSV)</button>
        </div>
        <div class="export-card">
          <h3><Icon name="plan2d" />2D plan</h3>
          <label class="field wide"><span class="field-label">Scale</span>
            <select value={scale} onChange={(e) => setScale(+(e.target as HTMLSelectElement).value)}>
              {[20, 50, 100, 200].map((s) => <option key={s} value={s}>1:{s}</option>)}
            </select>
          </label>
          <label class="check"><input type="checkbox" checked={dims} onChange={(e) => setDims((e.target as HTMLInputElement).checked)} /> Exterior dimensions</label>
          <button class="btn primary" onClick={() => exportSvg(d, scale, dims)}>SVG (print)</button>
          <button class="btn" onClick={() => run(() => exportPng2d(d, mult), 'PNG')}>PNG of plan @{mult}×</button>
        </div>
        <div class="export-card">
          <h3><Icon name="cube" />3D</h3>
          <button class="btn primary" disabled={!view3d} onClick={() => run(() => exportGlb(d), 'GLB')}>GLB model</button>
          <button class="btn" disabled={!view3d} onClick={() => run(() => exportPng3d(d, mult), 'PNG')}>PNG of 3D view @{mult}×</button>
          {!view3d && <p class="muted small">Switch to Split or 3D view to export 3D.</p>}
        </div>
      </div>
      <div class="row gap center">
        <span class="muted">PNG resolution</span>
        {[1, 2, 4].map((m) => <button key={m} class={`chip ${mult === m ? 'on' : ''}`} aria-pressed={mult === m} onClick={() => setMult(m)}>{m}×</button>)}
      </div>
    </Modal>
  );
}

function NumericEntry() {
  const ne = numericEntry.value;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ne && ref.current) { ref.current.focus(); const n = ref.current.value.length; ref.current.setSelectionRange(n, n); }
  }, [!!ne]);
  if (!ne) return null;
  const submit = () => {
    const v = parseFloat((ref.current?.value ?? '').replace(',', '.'));
    numericEntry.value = null;
    if (!(v > 0)) return;
    if (ne.mode === 'wall') {
      const s = selection.value[0];
      if (s?.kind === 'wall') apply('Set wall length', (d) => setWallLength(d, s.id, v));
    } else if (ne.mode === 'chain') chainTypedLength(v);
    else if (ne.mode === 'calibrate') applyCalibration(v);
  };
  return (
    <div class="numeric-entry" role="dialog" aria-label={ne.label}>
      <label>
        <span>{ne.label}</span>
        <input ref={ref} type="text" inputMode="decimal" defaultValue={ne.value}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') submit(); if (e.key === 'Escape') numericEntry.value = null; }}
          onBlur={() => { numericEntry.value = null; }} />
        <span class="unit">m</span>
      </label>
      <small>Enter to apply · Esc to cancel</small>
    </div>
  );
}

function Toasts() {
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.value.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'success' ? 'check' : 'info'} size={16} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
