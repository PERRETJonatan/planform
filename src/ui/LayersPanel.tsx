import { LAYERS, prefs, setLayer, setPrefs, doc, rawScanUrl } from '../state/store';
import { Icon } from './icons';
import { Section, Segmented } from './fields';

export function LayersPanel() {
  const L = prefs.value.layers;
  const d = doc.value;
  const counts: Record<string, number> = {
    walls: d.walls.length, rooms: d.rooms.length, openings: d.openings.length, furniture: d.furniture.length,
    devices: d.devices.length, labels: d.labels.length + d.dimensions.length, underlay: d.underlay ? 1 : 0,
    scan: d.scan ? d.scan.walls.length + d.scan.furniture.length : 0,
  };
  return (
    <>
      <Section title="Layers">
        <ul class="layer-list">
          {LAYERS.map((l) => (
            <li key={l.id} class={L[l.id].visible ? '' : 'hidden-layer'}>
              <button class="icon-btn" aria-pressed={L[l.id].visible} aria-label={`${L[l.id].visible ? 'Hide' : 'Show'} ${l.label}`} title={L[l.id].visible ? 'Hide' : 'Show'} onClick={() => setLayer(l.id, { visible: !L[l.id].visible })}>
                <Icon name={L[l.id].visible ? 'eye' : 'eyeOff'} size={16} />
              </button>
              <button class="icon-btn" aria-pressed={L[l.id].locked} aria-label={`${L[l.id].locked ? 'Unlock' : 'Lock'} ${l.label}`} title={L[l.id].locked ? 'Unlock' : 'Lock'} onClick={() => setLayer(l.id, { locked: !L[l.id].locked })}>
                <Icon name={L[l.id].locked ? 'lock' : 'unlock'} size={16} />
              </button>
              <span class="layer-name">{l.label}</span>
              <span class="badge">{counts[l.id]}</span>
            </li>
          ))}
        </ul>
        <p class="muted small">Hidden layers are not drawn; locked layers can't be selected or edited. "Raw scan" shows the scanner's original footprints.</p>
      </Section>
      <Section title="3D furniture source">
        <Segmented label="3D furniture" value={prefs.value.furnitureMode} onChange={(v) => setPrefs({ furnitureMode: v })} options={[
          { id: 'library', label: 'Library models' }, { id: 'scan', label: 'Raw scan mesh' },
        ]} />
        <p class="muted small">{rawScanUrl.value ? 'Switch to the raw scan mesh to check the fit of the library models.' : 'No scan file attached to this project.'}</p>
      </Section>
    </>
  );
}
