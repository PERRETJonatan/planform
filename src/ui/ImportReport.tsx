import { useState } from 'preact/hooks';
import type { ImportReport } from '../importer/types';
import type { RoomType } from '../model/types';
import { ROOM_TYPES, defaultRoomMaterial } from '../model/types';
import { apply, doc } from '../state/store';
import { Modal } from './Dialogs';
import { Icon } from './icons';
import { getItem } from '../library/catalog';

const label = (t: RoomType) => ROOM_TYPES.find((x) => x.id === t)?.label ?? t;

export function ImportReportDialog({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const toName = report.rooms.filter((r) => r.unnamed && !r.tiny);
  const [step, setStep] = useState<'report' | 'naming'>('report');
  const [names, setNames] = useState(() => Object.fromEntries(toName.map((r) => [r.id, { name: r.suggestion ? label(r.suggestion) : r.name, type: (r.suggestion ?? 'other') as RoomType }])));
  const finish = () => {
    if (toName.length) {
      apply('Name rooms', (d) => {
        const used = new Map<string, number>();
        for (const r of d.rooms) if (!names[r.id]) used.set(r.name, (used.get(r.name) ?? 0) + 1);
        for (const r of d.rooms) {
          const n = names[r.id];
          if (!n) continue;
          let nm = n.name.trim() || label(n.type);
          const k = (used.get(nm) ?? 0) + 1;
          used.set(nm, k);
          if (k > 1) nm = `${nm} ${k}`;
          r.name = nm;
          r.type = n.type;
          r.floorMaterial = defaultRoomMaterial(n.type);
        }
      });
    }
    onClose();
  };
  if (step === 'naming') {
    return (
      <Modal title="Name the unnamed rooms" onClose={finish} wide>
        <p class="muted">The scanner could not classify these rooms. Suggestions are based on size, windows and the furniture inside.</p>
        <table class="naming-table">
          <thead><tr><th>Scanned as</th><th>Area</th><th>Name</th><th>Type</th><th>Why</th></tr></thead>
          <tbody>
            {toName.map((r) => (
              <tr key={r.id}>
                <td><code>{r.name}</code></td>
                <td class="num">{r.area.toFixed(1)} m²</td>
                <td><input aria-label={`Name for ${r.name}`} value={names[r.id].name} onInput={(e) => setNames({ ...names, [r.id]: { ...names[r.id], name: (e.target as HTMLInputElement).value } })} onKeyDown={(e) => e.stopPropagation()} /></td>
                <td>
                  <select aria-label={`Type for ${r.name}`} value={names[r.id].type} onChange={(e) => {
                    const t = (e.target as HTMLSelectElement).value as RoomType;
                    const cur = names[r.id];
                    const auto = ROOM_TYPES.some((x) => x.label === cur.name) || cur.name === r.name;
                    setNames({ ...names, [r.id]: { name: auto ? label(t) : cur.name, type: t } });
                  }}>
                    {ROOM_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </td>
                <td class="muted small">{r.reason ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div class="modal-actions">
          <button class="btn" onClick={onClose}>Skip</button>
          <button class="btn primary" onClick={finish}><Icon name="check" />Apply names</button>
        </div>
      </Modal>
    );
  }
  const furnTotal = report.furniture.reduce((s, f) => s + f.count, 0);
  return (
    <Modal title="Scan imported" onClose={toName.length ? () => setStep('naming') : onClose} wide>
      <p class="muted">{report.fileName} · {report.scannerApp} · converted in {(report.durationMs / 1000).toFixed(1)} s</p>
      <div class="report-grid">
        <div class="report-card">
          <h3>Rooms <span class="badge">{report.rooms.length}</span></h3>
          <table class="report-table">
            <tbody>
              {report.rooms.map((r) => (
                <tr key={r.id} class={r.tiny ? 'muted' : ''}>
                  <td>{r.name}{r.unnamed && !r.tiny && <span class="tag warn">unnamed</span>}{r.tiny && <span class="tag">tiny</span>}</td>
                  <td class="num">{r.area.toFixed(1)} m²</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl class="stats area-stats">
            <dt>Interior area<small>inside the walls</small></dt><dd>{report.areaInterior.toFixed(1)} m²</dd>
            <dt>Gross area<small>to wall centrelines</small></dt><dd>{report.areaGross.toFixed(1)} m²</dd>
          </dl>
        </div>
        <div class="report-card">
          <h3>Structure</h3>
          <dl class="stats">
            <dt>Walls</dt><dd>{report.walls}</dd>
            <dt>Doors</dt><dd>{report.doors}</dd>
            <dt>Openings</dt><dd>{report.openings}</dd>
            <dt>Windows</dt><dd>{report.windows}</dd>
          </dl>
          <h3>Furniture <span class="badge">{furnTotal}</span></h3>
          <ul class="mini-list">
            {report.furniture.map((f) => <li key={f.category}>{f.count} × {f.category} <span class="muted">→ {getItem(f.libraryId).name}</span></li>)}
          </ul>
        </div>
      </div>
      {report.warnings.length > 0 && (
        <div class="warnings" role="note">
          <h3><Icon name="alert" size={16} />Check these</h3>
          <ul>{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
      <div class="modal-actions">
        {toName.length ? (
          <button class="btn primary" onClick={() => setStep('naming')}>Next: name {toName.length} room{toName.length > 1 ? 's' : ''}</button>
        ) : (
          <button class="btn primary" onClick={onClose}>Start editing</button>
        )}
      </div>
      {void doc}
    </Modal>
  );
}
