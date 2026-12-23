// Routes any dropped / picked file to the right importer.
import { busy, doc, loadDoc, screen, toast, dialog } from '../state/store';
import { loadPlan } from '../model/schema';
import { openDocAsProject, showError } from '../persistence/project';
import { importUnderlay } from '../ui/Underlay';

const ext = (f: File) => f.name.toLowerCase().split('.').pop() ?? '';

export async function handleFiles(files: FileList | File[]) {
  const list = [...files];
  if (!list.length) return;
  const f = list[0];
  const e = ext(f);
  try {
    if (e === 'json') {
      const text = await f.text();
      let raw: unknown;
      try { raw = JSON.parse(text); } catch { throw new Error(`"${f.name}" is not valid JSON.`); }
      const d = loadPlan(raw, f.name);
      await openDocAsProject(d);
      toast(`Opened ${f.name}`, 'success');
    } else if (e === 'glb' || e === 'gltf' || e === 'zip') {
      const { runScanImport } = await import('../importer/run');
      await runScanImport(f);
    } else if (['png', 'jpg', 'jpeg', 'webp'].includes(e)) {
      if (screen.value !== 'editor') await openDocAsProject((await import('../model/ops')).emptyDoc(f.name.replace(/\.[^.]+$/, '')));
      await importUnderlay(f);
    } else {
      throw new Error(`Planform can't open ".${e}" files. Drop a scan (.glb, .gltf, Polycam .zip), a plan (.json) or an image (.png/.jpg).`);
    }
  } catch (err) {
    showError(err, `Could not open ${f.name}`);
  } finally {
    busy.value = null;
  }
  void doc; void loadDoc; void dialog;
}

export function openFilePicker() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.glb,.gltf,.zip,.json,.png,.jpg,.jpeg,.webp';
  inp.onchange = () => inp.files && handleFiles(inp.files);
  inp.click();
}
