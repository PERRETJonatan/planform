import { apply, doc, tool, setLayer, toast, prefs } from '../state/store';
import { Section, Toggle } from './fields';
import { Icon } from './icons';
import { docBounds, fitToDoc } from '../editor2d/viewport';

export async function importUnderlay(file: File) {
  const src = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('This image could not be read.'));
    i.src = src;
  });
  const b = docBounds(doc.value);
  const widthM = b ? Math.max(4, b.maxX - b.minX) : 12;
  apply('Add underlay image', (d) => {
    d.underlay = { src, x: b?.minX ?? 0, z: b?.minZ ?? 0, metersPerPixel: widthM / img.naturalWidth, widthPx: img.naturalWidth, heightPx: img.naturalHeight, opacity: 0.5 };
  });
  setLayer('underlay', { visible: true });
  fitToDoc(doc.value);
  toast('Underlay added. Calibrate it: click two points of a known length.', 'success', 5000);
  tool.value = 'calibrate';
}

export function UnderlayPanel() {
  const u = doc.value.underlay;
  const pick = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/png,image/jpeg,image/webp';
    inp.onchange = () => { const f = inp.files?.[0]; if (f) importUnderlay(f).catch((e) => toast(String(e.message ?? e), 'error')); };
    inp.click();
  };
  return (
    <Section title="Underlay image">
      {!u ? (
        <>
          <p class="muted small">Trace over an existing floor plan (PNG or JPG). Calibrate its scale with two points.</p>
          <button class="btn" onClick={pick}><Icon name="image" />Add underlay…</button>
        </>
      ) : (
        <>
          <label class="field wide">
            <span class="field-label">Opacity</span>
            <input type="range" min={0.05} max={1} step={0.05} value={u.opacity}
              onChange={(e) => apply('Underlay opacity', (d) => { d.underlay!.opacity = +(e.target as HTMLInputElement).value; })} />
          </label>
          <p class="muted small">{(u.widthPx * u.metersPerPixel).toFixed(2)} × {(u.heightPx * u.metersPerPixel).toFixed(2)} m</p>
          <Toggle label="Visible" checked={prefs.value.layers.underlay.visible} onChange={(v) => setLayer('underlay', { visible: v })} />
          <div class="btn-row wrap">
            <button class="btn" onClick={() => { tool.value = 'calibrate'; setLayer('underlay', { visible: true }); }}><Icon name="measure" />Calibrate scale</button>
            <button class="btn danger" onClick={() => apply('Remove underlay', (d) => { delete d.underlay; })}><Icon name="trash" />Remove</button>
          </div>
        </>
      )}
    </Section>
  );
}
